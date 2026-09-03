import { describe, expect, it } from 'vitest';

import {
  agentRunEditAccountingV1,
  agentRunReceiptMarkdownV1,
  buildAgentRunReceiptV1,
} from './agentRunReceipt';
import { MAX_AGENT_REFUNDED_ATTEMPTS } from '@/lib/automation/agent/review/agentRepairLoop';
import {
  AGENT_RUN_PROTOCOL_VERSION,
  MAX_AGENT_ACCOUNTED_REPAIR_REFUNDS,
  parseAgentTurnRequestV1,
} from '@/lib/automation/agent/agentRunProtocol';

const digest = 'a'.repeat(64);

const inspection = {
  turn: 1,
  actionId: 'inspection-action-id',
  kind: 'execution',
  tool: 'gimpshop.inspect_image',
  outcome: 'ok',
  sideEffect: 'none',
  revisionBefore: 3,
  revisionAfter: 3,
  summaryCode: 'executed',
  errorCode: null,
};

const readResults = [
  {
    actionId: 'inspection-action-id',
    observationDigest: digest,
    documentRevision: 3,
    result: {
      version: 'agent-image-inspection-v1',
      scope: 'document',
      sampleCount: 12,
      metrics: { contrast: { p01ToP99: 5000 } },
      digest,
    },
  },
];

/**
 * One failed repair attempt and its proven revert, followed by the attempt that
 * stuck. Revisions walk 3 -> 4 -> 3 -> 4 because the receipt parser requires
 * each successful mutation to begin where the previous one ended.
 */
const repairedRun = () => ({
  model: 'gemini-3.6-flash',
  profile: 'agentic-reasoning-v1',
  budget: { maxTurns: 20, maxMutations: 4, maxVisualObservations: 12 },
  // One net authority unit: the reverted attempt was refunded.
  counts: { turns: 2, mutations: 1, visualObservations: 0 },
  terminal: { stage: 'finished', status: 'agent-completed' },
  journal: [
    inspection,
    {
      turn: 1,
      actionId: 'attempt-1',
      kind: 'execution',
      tool: 'gimpshop.add_adjustment',
      outcome: 'ok',
      sideEffect: 'mutation',
      revisionBefore: 3,
      revisionAfter: 4,
      summaryCode: 'executed',
      errorCode: null,
    },
    {
      turn: 1,
      actionId: 'attempt-1-revert',
      kind: 'execution',
      tool: 'gimpshop.revert_last_agent_change',
      outcome: 'ok',
      sideEffect: 'mutation',
      revisionBefore: 4,
      revisionAfter: 3,
      summaryCode: 'repair-attempt-reverted',
      errorCode: null,
    },
    {
      turn: 2,
      actionId: 'attempt-2',
      kind: 'execution',
      tool: 'gimpshop.add_adjustment',
      outcome: 'ok',
      sideEffect: 'mutation',
      revisionBefore: 3,
      revisionAfter: 4,
      summaryCode: 'executed',
      errorCode: null,
    },
  ],
  readResults,
});

const unrepairedRun = () => ({
  ...repairedRun(),
  counts: { turns: 1, mutations: 1, visualObservations: 0 },
  journal: [repairedRun().journal[0]!, repairedRun().journal[1]!],
});

const mutation = (
  turn: number,
  actionId: string,
  revisionBefore: number,
  revisionAfter: number,
) => ({
  turn,
  actionId,
  kind: 'execution',
  tool: 'gimpshop.add_adjustment',
  outcome: 'ok',
  sideEffect: 'mutation',
  revisionBefore,
  revisionAfter,
  summaryCode: 'executed',
  errorCode: null,
});

/**
 * The shape of a forged refund. Every field here is individually legal:
 * `rejected` is an admitted outcome, `none` is an admitted side effect and
 * tool, and `repair-attempt-reverted` is an admitted summary code. Only the
 * combination is a lie — nothing was reverted, so nothing was proven, so
 * nothing is owed back. The entry costs an attacker nothing to add.
 */
const forgedRefund = (turn: number, actionId: string, outcome: string) => ({
  turn,
  actionId,
  kind: 'observation',
  tool: 'none',
  outcome,
  sideEffect: 'none',
  revisionBefore: 7,
  revisionAfter: 7,
  summaryCode: 'repair-attempt-reverted',
  errorCode: null,
});

/** Four proven mutations under a receipt that declares it consumed none. */
const forgedRun = (outcome = 'rejected') => ({
  model: 'gemini-3.6-flash',
  profile: 'agentic-reasoning-v1',
  budget: { maxTurns: 20, maxMutations: 4, maxVisualObservations: 12 },
  counts: { turns: 4, mutations: 0, visualObservations: 0 },
  terminal: { stage: 'finished', status: 'agent-completed' },
  journal: [
    inspection,
    mutation(1, 'edit-1', 3, 4),
    mutation(2, 'edit-2', 4, 5),
    mutation(3, 'edit-3', 5, 6),
    mutation(4, 'edit-4', 6, 7),
    forgedRefund(4, 'forged-1', outcome),
    forgedRefund(4, 'forged-2', outcome),
  ],
  readResults,
});

describe('Agent Run receipt refund forgery (ADR 0020 / ADR 0026)', () => {
  // Two forged entries subtract 2 each from the mutation-authority comparison.
  // Before this guard, `4 - 2 * 2 > 0` was false and the receipt parsed: a run
  // that edited the document four times read as having consumed no authority,
  // and then rendered "2 reverted attempts, 2 mutation-authority units
  // refunded" — minting the exact evidence the refund is supposed to rest on.
  it.each(['rejected', 'failed', 'skipped'])(
    'refuses a %s entry carrying the revert summary code',
    (outcome) => {
      expect(buildAgentRunReceiptV1(forgedRun(outcome))).toBeNull();
    },
  );

  it('refuses a successful non-mutation entry carrying the revert summary code', () => {
    // The `ok` path is reached by a different branch, so it needs its own case.
    expect(buildAgentRunReceiptV1(forgedRun('ok'))).toBeNull();
  });

  it('parses the same journal once it declares the authority it actually spent', () => {
    // The control. Without this, the rejections above would prove only that
    // something in the fixture is malformed, not that the forgery is the lever.
    const honest = forgedRun();
    honest.counts = { turns: 4, mutations: 4, visualObservations: 0 };
    honest.journal = honest.journal.slice(0, 5);
    expect(buildAgentRunReceiptV1(honest)).not.toBeNull();
  });
});

describe('Agent Run receipt repair accounting (ADR 0026)', () => {
  it('derives reverted attempts and refunds from the journal', () => {
    const receipt = buildAgentRunReceiptV1(repairedRun());
    expect(receipt).not.toBeNull();
    expect(receipt!.counts.attemptsReverted).toBe(1);
    expect(receipt!.counts.mutationAuthorityRefunded).toBe(1);
    // The refund is what keeps consumed authority at one despite two attempts.
    expect(receipt!.counts.mutationAuthorityConsumed).toBe(1);
  });

  it('reports zero for a run that never repaired, so old receipts are unchanged', () => {
    const receipt = buildAgentRunReceiptV1(unrepairedRun());
    expect(receipt).not.toBeNull();
    expect(receipt!.counts.attemptsReverted).toBe(0);
    expect(receipt!.counts.mutationAuthorityRefunded).toBe(0);
  });

  it('admits more mutation receipts than authority only because of the reverts', () => {
    // Three mutation entries against one authority unit parses...
    expect(buildAgentRunReceiptV1(repairedRun())).not.toBeNull();
    // ...but the same journal without the revert's summary code does not,
    // which is the pre-ADR-0026 invariant still doing its job.
    const forged = repairedRun();
    forged.journal[2] = { ...forged.journal[2]!, summaryCode: 'executed' };
    expect(buildAgentRunReceiptV1(forged)).toBeNull();
  });

  it('refuses a refund claimed by anything but the revert tool', () => {
    const forged = repairedRun();
    // An ordinary edit trying to mint itself a refund.
    forged.journal[1] = {
      ...forged.journal[1]!,
      summaryCode: 'repair-attempt-reverted',
    };
    expect(buildAgentRunReceiptV1(forged)).toBeNull();
  });

  it('states reverted attempts in the summary so a repaired run cannot read as a first-try success', () => {
    const repaired = agentRunReceiptMarkdownV1(buildAgentRunReceiptV1(repairedRun())!);
    expect(repaired).toContain('1 reverted attempt,');
    expect(repaired).toContain('1 mutation-authority unit refunded');

    const clean = agentRunReceiptMarkdownV1(buildAgentRunReceiptV1(unrepairedRun())!);
    expect(clean).toContain('0 reverted attempts');
  });
});

const revert = (
  turn: number,
  actionId: string,
  revisionBefore: number,
  revisionAfter: number,
  summaryCode = 'repair-attempt-reverted',
) => ({
  turn,
  actionId,
  kind: 'execution',
  tool: 'gimpshop.revert_last_agent_change',
  outcome: 'ok',
  sideEffect: 'mutation',
  revisionBefore,
  revisionAfter,
  summaryCode,
  errorCode: null,
});

const run = (
  journal: readonly unknown[],
  counts: Readonly<{ turns: number; mutations: number }>,
) => ({
  model: 'gemini-3.6-flash',
  profile: 'agentic-reasoning-v1',
  budget: { maxTurns: 20, maxMutations: 4, maxVisualObservations: 12 },
  counts: { ...counts, visualObservations: 0 },
  terminal: { stage: 'finished', status: 'agent-completed' },
  journal: [inspection, ...journal],
  readResults,
});

describe('Agent Run receipt edit accounting (ADR 0026)', () => {
  it("reads ADR 0026's sentence for a three-attempt repair", () => {
    // Exactly the run the ADR describes: three attempts, two of them proven
    // undone. `provenMutations` reports 5 because it counts the reverts too.
    const receipt = buildAgentRunReceiptV1(
      run(
        [
          mutation(1, 'attempt-1', 3, 4),
          revert(1, 'revert-1', 4, 3),
          mutation(2, 'attempt-2', 3, 4),
          revert(2, 'revert-2', 4, 3),
          mutation(3, 'attempt-3', 3, 4),
        ],
        { turns: 3, mutations: 1 },
      ),
    );
    expect(receipt).not.toBeNull();
    expect(receipt!.counts.provenMutations).toBe(5);
    expect(agentRunEditAccountingV1(receipt!)).toEqual({
      attempts: 3,
      reverted: 2,
      committed: 1,
    });
    expect(agentRunReceiptMarkdownV1(receipt!)).toContain(
      '- Edits: 3 attempts, 2 reverted, 1 committed',
    );
  });

  it('counts a resource-restore revert as cancelling, though it moves the revision forward', () => {
    // `revisionAfter === revisionBefore + 1` — the restore is itself a forward
    // revision. Revision arithmetic reads 3 surviving edits across 3 -> 6 here;
    // only one edit actually survives.
    const receipt = buildAgentRunReceiptV1(
      run(
        [
          mutation(1, 'attempt-1', 3, 4),
          revert(1, 'revert-1', 4, 5),
          mutation(2, 'attempt-2', 5, 6),
        ],
        { turns: 2, mutations: 1 },
      ),
    );
    expect(receipt).not.toBeNull();
    expect(receipt!.journal[receipt!.journal.length - 1]!.revisionAfter).toBe(6);
    expect(agentRunEditAccountingV1(receipt!)).toEqual({
      attempts: 2,
      reverted: 1,
      committed: 1,
    });
  });

  it('never goes negative when a journal opens on a revert it did not record the attempt for', () => {
    // A continuation segment undoing the previous segment's edit. Subtracting
    // two per revert would report -1 committed edits for a run that committed
    // one.
    // The orphan marker is charged, so claiming only one consumed unit is a
    // fail-closed mismatch rather than a marker-only refund.
    expect(
      buildAgentRunReceiptV1(
        run([revert(1, 'revert-1', 3, 2), mutation(2, 'attempt-1', 2, 3)], {
          turns: 2,
          mutations: 1,
        }),
      ),
    ).toBeNull();
    const receipt = buildAgentRunReceiptV1(
      run([revert(1, 'revert-1', 3, 2), mutation(2, 'attempt-1', 2, 3)], {
        turns: 2,
        mutations: 2,
      }),
    );
    expect(receipt).not.toBeNull();
    expect(receipt!.counts.attemptsReverted).toBe(0);
    expect(agentRunEditAccountingV1(receipt!)).toEqual({
      attempts: 1,
      reverted: 0,
      committed: 1,
    });
  });

  it('counts an outright revert too, not only the refunded repair kind', () => {
    // `executed`, not `repair-attempt-reverted`: an operator-requested revert
    // refunds no authority, but the edit it removed is just as gone.
    const receipt = buildAgentRunReceiptV1(
      run([mutation(1, 'attempt-1', 3, 4), revert(2, 'revert-1', 4, 3, 'executed')], {
        turns: 2,
        mutations: 2,
      }),
    );
    expect(receipt).not.toBeNull();
    expect(receipt!.counts.attemptsReverted).toBe(0);
    expect(agentRunEditAccountingV1(receipt!)).toEqual({
      attempts: 1,
      reverted: 1,
      committed: 0,
    });
  });

  it('reports every proven mutation as committed for a run that never reverted', () => {
    const receipt = buildAgentRunReceiptV1(unrepairedRun());
    expect(receipt).not.toBeNull();
    expect(agentRunEditAccountingV1(receipt!)).toEqual({
      attempts: 1,
      reverted: 0,
      committed: 1,
    });
  });
});

const protocolObservation = {
  localBinding: {
    documentId: 'local-doc-1',
    revision: 3,
    width: 640,
    height: 480,
  },
  observationDigest: digest,
  commandCatalogGeneration: 'b'.repeat(64),
  summary: {
    document: { width: 640, height: 480, revision: 3 },
    activeLayer: {
      type: 'raster',
      visible: true,
      locked: false,
      effectCount: 0,
      maskCount: 0,
      styleCount: 0,
    },
    selection: null,
    structure: { layerCount: 1, groupCount: 0, visibleLayerCount: 1 },
  },
};

function protocolRequest(
  journal: readonly unknown[],
  maxMutations: number,
  turn = 2,
) {
  return {
    version: AGENT_RUN_PROTOCOL_VERSION,
    runId: 'run-repair-accounting',
    turn,
    goal: 'Repair the measured edit.',
    budget: {
      maxTurns: 20,
      maxMutations,
      maxVisualObservations: 12,
    },
    observation: protocolObservation,
    journal,
    allowRemoteContent: true,
  };
}

function repairPairs(count: number): readonly unknown[] {
  const journal: unknown[] = [];
  const revision = 3;
  for (let index = 0; index < count; index += 1) {
    journal.push(
      mutation(1, `attempt-${index.toString()}`, revision, revision + 1),
      revert(
        1,
        `revert-${index.toString()}`,
        revision + 1,
        revision,
      ),
    );
  }
  return journal;
}

describe('Agent Run request repair accounting (ADR 0026)', () => {
  it('compile-pins the journal relief cap to the accepted live repair cap', () => {
    expect(MAX_AGENT_ACCOUNTED_REPAIR_REFUNDS).toBe(
      MAX_AGENT_REFUNDED_ATTEMPTS,
    );
  });

  it('admits an exact same-turn repair pair at the mutation ceiling', () => {
    expect(
      parseAgentTurnRequestV1(protocolRequest(repairPairs(1), 1)),
    ).not.toBeNull();
  });

  it('derives repair accounting without trusting ambient Array.map', () => {
    const original = Object.getOwnPropertyDescriptor(Array.prototype, 'map');
    let parsed: ReturnType<typeof parseAgentTurnRequestV1> = null;
    try {
      Object.defineProperty(Array.prototype, 'map', {
        configurable: true,
        value: () => { throw new Error('must not call Array.map'); },
        writable: true,
      });
      parsed = parseAgentTurnRequestV1(protocolRequest(repairPairs(1), 1));
    } finally {
      if (original) Object.defineProperty(Array.prototype, 'map', original);
      else Reflect.deleteProperty(Array.prototype, 'map');
    }
    expect(parsed).not.toBeNull();
  });

  it('charges operator reverts, orphan markers, and cross-turn repair claims', () => {
    const attempt = mutation(1, 'attempt', 3, 4);
    expect(
      parseAgentTurnRequestV1(
        protocolRequest([attempt, revert(1, 'operator-revert', 4, 3, 'executed')], 1),
      ),
    ).toBeNull();
    expect(
      parseAgentTurnRequestV1(
        protocolRequest([revert(1, 'orphan-revert', 3, 2)], 0),
      ),
    ).toBeNull();
    expect(
      parseAgentTurnRequestV1(
        protocolRequest([attempt, revert(2, 'late-revert', 4, 3)], 1, 3),
      ),
    ).toBeNull();
    expect(
      parseAgentTurnRequestV1(
        protocolRequest([attempt, revert(1, 'wrong-revision', 5, 4)], 1),
      ),
    ).toBeNull();
  });

  it('rejects a repair marker on the wrong tool or failed execution', () => {
    const wrongTool = {
      ...mutation(1, 'wrong-tool', 3, 4),
      summaryCode: 'repair-attempt-reverted',
    };
    const failed = {
      ...revert(1, 'failed-revert', 4, 3),
      outcome: 'failed',
      errorCode: 'execution-failed',
    };
    expect(
      parseAgentTurnRequestV1(protocolRequest([wrongTool], 1)),
    ).toBeNull();
    expect(
      parseAgentTurnRequestV1(
        protocolRequest([mutation(1, 'attempt', 3, 4), failed], 1),
      ),
    ).toBeNull();
    expect(
      parseAgentTurnRequestV1(
        protocolRequest(
          [{ ...mutation(1, 'mislabelled-attempt', 3, 4), sideEffect: 'none' }],
          0,
        ),
      ),
    ).toBeNull();
  });

  it('rejects a prefix that exceeded its grant before a later repair', () => {
    const journal = [
      mutation(1, 'standing', 3, 4),
      mutation(2, 'attempt', 4, 5),
      revert(2, 'repair', 5, 4),
    ];
    expect(
      parseAgentTurnRequestV1(protocolRequest(journal, 1, 3)),
    ).toBeNull();
    expect(
      parseAgentTurnRequestV1(protocolRequest(journal, 2, 3)),
    ).not.toBeNull();
  });

  it('admits the opaque-checkpoint resource-restore revision shape', () => {
    const journal = [
      mutation(1, 'resource-attempt', 3, 4),
      revert(1, 'resource-revert', 4, 5),
    ];
    expect(
      parseAgentTurnRequestV1(protocolRequest(journal, 1)),
    ).not.toBeNull();
  });

  it('exempts every exact revert but refunds only eight failed attempts', () => {
    expect(
      parseAgentTurnRequestV1(
        protocolRequest(repairPairs(MAX_AGENT_REFUNDED_ATTEMPTS), 1),
      ),
    ).not.toBeNull();
    expect(
      parseAgentTurnRequestV1(
        protocolRequest(repairPairs(MAX_AGENT_REFUNDED_ATTEMPTS + 1), 1),
      ),
    ).not.toBeNull();

    const receipt = buildAgentRunReceiptV1(
      run(repairPairs(MAX_AGENT_REFUNDED_ATTEMPTS + 1), {
        turns: 1,
        mutations: 1,
      }),
    );
    expect(receipt).not.toBeNull();
    expect(receipt!.counts.attemptsReverted).toBe(9);
    expect(receipt!.counts.mutationAuthorityRefunded).toBe(8);
    expect(receipt!.counts.mutationAuthorityConsumed).toBe(1);
  });
});
