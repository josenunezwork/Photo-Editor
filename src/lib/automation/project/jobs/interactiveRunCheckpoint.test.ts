import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { AutomationJobsDatabase } from './database';
import {
  INTERACTIVE_RUN_CHECKPOINT_VERSION,
  MAX_INTERACTIVE_RUN_CHECKPOINT_BYTES,
  deriveInteractiveRunMutationAccountingV1,
  parseInteractiveRunCheckpointV1,
  serializeInteractiveRunCheckpointV1,
  type InteractiveRunJournalProjectionV1,
} from './interactiveRunCheckpoint';
import {
  buildTestInteractiveRunCheckpointV1,
  signTestInteractiveRunJournalProjectionV1,
  type TestInteractiveRunCheckpointInput,
  type TestInteractiveRunJournalProjectionInput,
} from './interactiveRunCheckpointTestFixtures';

const digest = (digit: string): string => digit.repeat(64);

function receiptInput(overrides: Partial<TestInteractiveRunJournalProjectionInput> = {}): TestInteractiveRunJournalProjectionInput {
  return {
    sequence: 0,
    turn: 1,
    kind: 'execution',
    operationCode: 'gimpshop.inspect_image',
    outcome: 'ok',
    sideEffect: 'none',
    revisionBefore: 4,
    revisionAfter: 4,
    summaryCode: 'executed',
    errorCode: null,
    settlement: 'not-applicable',
    ...overrides,
  };
}

async function receipt(overrides: Partial<TestInteractiveRunJournalProjectionInput> = {}): Promise<InteractiveRunJournalProjectionV1> {
  return signTestInteractiveRunJournalProjectionV1(receiptInput(overrides));
}

async function checkpoint(
  journal: readonly InteractiveRunJournalProjectionV1[] = [],
  overrides: Partial<TestInteractiveRunCheckpointInput> = {},
) {
  return buildTestInteractiveRunCheckpointV1({
    digests: { plan: digest('1'), source: digest('2'), catalog: digest('3'), engine: digest('4') },
    cursor: { nextTurn: journal.length === 0 ? 1 : 2, nextPlanStep: 0 },
    counters: {
      turns: journal.length === 0 ? 0 : 1,
      mutationAuthorityConsumed: journal.filter((entry) => entry.sideEffect === 'mutation').length,
      visualObservations: journal.filter((entry) => entry.sideEffect === 'visual-observation' && entry.outcome === 'ok').length,
      externalEffectsInitiated: journal.filter((entry) => entry.sideEffect === 'external').length,
    },
    reloadPhase: journal.some((entry) => entry.outcome === 'uncertain') ? 'recovery-required' : 'needs-source-reopen',
    journal,
    ...overrides,
  });
}

async function repairedJournal(
  pairCount = 1,
  resourceRestorePair = -1,
): Promise<readonly InteractiveRunJournalProjectionV1[]> {
  const journal: InteractiveRunJournalProjectionV1[] = [];
  let revision = 4;
  for (let index = 0; index < pairCount; index += 1) {
    journal.push(
      await receipt({
        sequence: journal.length,
        operationCode: 'gimpshop.set_layer_properties',
        sideEffect: 'mutation',
        revisionBefore: revision,
        revisionAfter: revision + 1,
        summaryCode: 'executed',
        settlement: 'proven-settled',
      }),
    );
    const revisionAfter =
      index === resourceRestorePair ? revision + 2 : revision;
    journal.push(
      await receipt({
        sequence: journal.length,
        operationCode: 'gimpshop.revert_last_agent_change',
        sideEffect: 'mutation',
        revisionBefore: revision + 1,
        revisionAfter,
        summaryCode: 'repair-attempt-reverted',
        settlement: 'proven-settled',
      }),
    );
    revision = revisionAfter;
  }
  return journal;
}

describe('durable interactive Agent Run checkpoint', () => {
  it('builds and parses a frozen, identity-free checkpoint with four binding digests', async () => {
    const inspect = await receipt();
    const mutate = await receipt({
      sequence: 1,
      operationCode: 'gimpshop.set_layer_properties',
      sideEffect: 'mutation',
      revisionAfter: 5,
      settlement: 'proven-settled',
    });
    const value = await checkpoint([inspect, mutate], {
      cursor: { nextTurn: 2, nextPlanStep: 1 },
      counters: { turns: 1, mutationAuthorityConsumed: 1, visualObservations: 0, externalEffectsInitiated: 0 },
      reloadPhase: 'needs-role-rebind',
    });
    expect(value).toMatchObject({
      version: INTERACTIVE_RUN_CHECKPOINT_VERSION,
      digests: { plan: digest('1'), source: digest('2'), catalog: digest('3'), engine: digest('4') },
      cursor: { nextTurn: 2, nextPlanStep: 1, nextJournalSequence: 2 },
      counters: { provenMutations: 1, mutationAuthorityConsumed: 1 },
      mutationSettlement: { proofClass: 'revision-chain-proven', settledMutations: 1, lastKnownRevision: 5 },
      reload: { phase: 'needs-role-rebind', executionAuthority: 'none', uncertainQuarantine: false },
    });
    expect(value?.mutationSettlement.proofDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(Object.isFrozen(value)).toBe(true);
    expect(Object.isFrozen(value?.journal)).toBe(true);
    await expect(parseInteractiveRunCheckpointV1(JSON.parse(serializeInteractiveRunCheckpointV1(value!)))).resolves.toEqual(value);
  });

  it('forces uncertain mutation and external-effect attempts into terminal recovery quarantine', async () => {
    const uncertainMutation = await receipt({
      sideEffect: 'mutation',
      outcome: 'uncertain',
      errorCode: 'commit-state-uncertain',
      settlement: 'outcome-uncertain',
    });
    const quarantined = await checkpoint([uncertainMutation], {
      reloadPhase: 'recovery-required',
      // The journal proves only one uncertain row. The runtime may have burned
      // the whole live grant after a reentrant commit, so preserve that
      // conservative floor rather than deriving it downward.
      counters: { turns: 1, mutationAuthorityConsumed: 4, visualObservations: 0, externalEffectsInitiated: 0 },
    });
    expect(quarantined).toMatchObject({
      mutationSettlement: { proofClass: 'mutation-outcome-uncertain', settledMutations: 0 },
      reload: { phase: 'recovery-required', executionAuthority: 'none', uncertainQuarantine: true },
    });
    await expect(checkpoint([uncertainMutation], {
      reloadPhase: 'needs-source-reopen',
      counters: { turns: 1, mutationAuthorityConsumed: 4, visualObservations: 0, externalEffectsInitiated: 0 },
    })).resolves.toBeNull();

    const external = await receipt({
      operationCode: 'gimpshop.export',
      sideEffect: 'external',
      outcome: 'uncertain',
      errorCode: 'download-state-uncertain',
      settlement: 'outcome-uncertain',
    });
    await expect(checkpoint([external], {
      reloadPhase: 'recovery-required',
      counters: { turns: 1, mutationAuthorityConsumed: 0, visualObservations: 0, externalEffectsInitiated: 1 },
    })).resolves.toMatchObject({ reload: { uncertainQuarantine: true } });
  });

  it('rejects uncertainty anywhere except the final receipt and rejects incoherent settlements', async () => {
    const uncertain = await receipt({
      sideEffect: 'mutation', outcome: 'uncertain', errorCode: 'unknown', settlement: 'outcome-uncertain',
    });
    const later = await receipt({ sequence: 1 });
    await expect(checkpoint([uncertain, later], {
      reloadPhase: 'recovery-required',
      counters: { turns: 1, mutationAuthorityConsumed: 1, visualObservations: 0, externalEffectsInitiated: 0 },
    })).resolves.toBeNull();
    await expect(checkpoint([await receipt({ sideEffect: 'none', settlement: 'proven-settled' })])).resolves.toBeNull();
    await expect(checkpoint([await receipt({ sideEffect: 'mutation', settlement: 'not-applicable' })])).resolves.toBeNull();
    await expect(checkpoint([await receipt({ sideEffect: 'none', outcome: 'uncertain', errorCode: 'unknown' })])).resolves.toBeNull();
  });

  it('rejects forged receipt/checkpoint digests and non-contiguous mutation revisions', async () => {
    const first = await receipt({ sideEffect: 'mutation', revisionAfter: 5, settlement: 'proven-settled' });
    const second = await receipt({ sequence: 1, sideEffect: 'mutation', revisionBefore: 9, revisionAfter: 10, settlement: 'proven-settled' });
    await expect(checkpoint([first, second], {
      counters: { turns: 1, mutationAuthorityConsumed: 2, visualObservations: 0, externalEffectsInitiated: 0 },
    })).resolves.toBeNull();
    const valid = await checkpoint([first]);
    const forgedReceipt = structuredClone(valid!) as unknown as { journal: Array<Record<string, unknown>> };
    forgedReceipt.journal[0]!.summaryCode = 'validated';
    await expect(parseInteractiveRunCheckpointV1(forgedReceipt)).resolves.toBeNull();
    const forgedCheckpoint = structuredClone(valid!) as unknown as Record<string, unknown>;
    forgedCheckpoint.checkpointDigest = digest('f');
    await expect(parseInteractiveRunCheckpointV1(forgedCheckpoint)).resolves.toBeNull();
  });

  it('fails closed on authority, identity, provider, path, binary, and secret-shaped additions', async () => {
    const clean = await checkpoint();
    for (const extra of [
      { document: { revision: 1 } },
      { history: { undo: [] } },
      { actionId: 'provider-call-1' },
      { runId: 'run-1' },
      { roleId: 'base' },
      { layerId: 'layer-1' },
      { path: '/private/source.psd' },
      { fileHandle: {} },
      { exportGrant: 'approved' },
      { goal: 'private goal' },
      { prompt: 'private prompt' },
      { rawProviderOutput: 'private output' },
      { reasoning: 'private reasoning' },
      { credentials: 'Bearer abc' },
      { preview: 'data:image/png;base64,AAAA' },
      { pixels: new Uint8Array([1]) },
      { blob: new Blob(['x']) },
    ]) {
      await expect(parseInteractiveRunCheckpointV1({ ...clean, ...extra })).resolves.toBeNull();
    }
    const json = serializeInteractiveRunCheckpointV1(clean!);
    for (const forbidden of ['private goal', 'provider-call', 'roleId', 'layerId', '/private', 'base64', 'Bearer']) expect(json).not.toContain(forbidden);
  });

  it('rejects getters, custom prototypes, sparse arrays, unknown reload phases, and authority markers', async () => {
    const valid = await checkpoint();
    let invoked = false;
    const accessor = Object.defineProperty({ ...valid }, 'digests', { enumerable: true, get: () => { invoked = true; return valid!.digests; } });
    await expect(parseInteractiveRunCheckpointV1(accessor)).resolves.toBeNull();
    expect(invoked).toBe(false);
    await expect(parseInteractiveRunCheckpointV1(Object.assign(Object.create({}), valid))).resolves.toBeNull();
    const sparse = Array(2) as InteractiveRunJournalProjectionV1[]; sparse[0] = await receipt();
    await expect(parseInteractiveRunCheckpointV1({ ...valid, journal: sparse })).resolves.toBeNull();
    await expect(parseInteractiveRunCheckpointV1({ ...valid, reload: { ...valid!.reload, phase: 'ready-to-execute' } })).resolves.toBeNull();
    await expect(parseInteractiveRunCheckpointV1({ ...valid, reload: { ...valid!.reload, executionAuthority: 'granted' } })).resolves.toBeNull();
  });

  it('enforces receipt, turn, mutation, observation, external-effect, and byte budgets', async () => {
    // ADR 0025 raises the turn and visual cost ceilings; journal sequence remains 48.
    await expect(checkpoint([await receipt({ sequence: 48 })])).resolves.toBeNull();
    await expect(checkpoint([await receipt({ turn: 33 })], {
      cursor: { nextTurn: 33, nextPlanStep: 0 },
      counters: { turns: 33, mutationAuthorityConsumed: 0, visualObservations: 0, externalEffectsInitiated: 0 },
    })).resolves.toBeNull();
    const valid = await checkpoint();
    await expect(buildTestInteractiveRunCheckpointV1({
      digests: valid!.digests,
      cursor: { nextTurn: 1, nextPlanStep: 0 },
      counters: { turns: 0, mutationAuthorityConsumed: 9, visualObservations: 0, externalEffectsInitiated: 0 },
      reloadPhase: 'needs-source-reopen',
      journal: [],
    })).resolves.toBeNull();
    await expect(buildTestInteractiveRunCheckpointV1({
      digests: valid!.digests,
      cursor: { nextTurn: 1, nextPlanStep: 0 },
      counters: { turns: 0, mutationAuthorityConsumed: 0, visualObservations: 25, externalEffectsInitiated: 0 },
      reloadPhase: 'needs-source-reopen',
      journal: [],
    })).resolves.toBeNull();
    await expect(buildTestInteractiveRunCheckpointV1({
      digests: valid!.digests,
      cursor: { nextTurn: 1, nextPlanStep: 0 },
      counters: { turns: 0, mutationAuthorityConsumed: 0, visualObservations: 0, externalEffectsInitiated: 9 },
      reloadPhase: 'needs-source-reopen',
      journal: [],
    })).resolves.toBeNull();
    expect(new TextEncoder().encode(serializeInteractiveRunCheckpointV1(valid!)).byteLength).toBeLessThan(MAX_INTERACTIVE_RUN_CHECKPOINT_BYTES);
  });

  it('stores the exact prefix peak while deriving a repaired current use of zero', async () => {
    const journal = await repairedJournal();
    const accounting = deriveInteractiveRunMutationAccountingV1(journal);
    expect(accounting).toMatchObject({
      mutationReceipts: 2,
      provenMutationReceipts: 2,
      repairRefunds: 1,
      mutationAuthorityCurrent: 0,
      mutationAuthorityPeak: 1,
    });
    const value = await checkpoint(journal, {
      counters: {
        turns: 1,
        mutationAuthorityConsumed: 1,
        visualObservations: 0,
        externalEffectsInitiated: 0,
      },
    });
    expect(value).toMatchObject({
      counters: { mutationAuthorityConsumed: 1, provenMutations: 2 },
      mutationSettlement: { settledMutations: 2 },
    });
  });

  it('derives durable repair accounting without ambient array helpers', async () => {
    const journal = await repairedJournal();
    const originals = new Map<PropertyKey, PropertyDescriptor | undefined>();
    const poison = (key: PropertyKey) => {
      originals.set(key, Object.getOwnPropertyDescriptor(Array.prototype, key));
      Object.defineProperty(Array.prototype, key, {
        configurable: true,
        value: () => { throw new Error(`must not call Array.${String(key)}`); },
        writable: true,
      });
    };
    let accounting: ReturnType<typeof deriveInteractiveRunMutationAccountingV1> = null;
    try {
      poison('map');
      poison('includes');
      accounting = deriveInteractiveRunMutationAccountingV1(journal);
    } finally {
      for (const [key, descriptor] of originals) {
        if (descriptor) Object.defineProperty(Array.prototype, key, descriptor);
        else Reflect.deleteProperty(Array.prototype, key);
      }
    }
    expect(accounting).toMatchObject({
      mutationAuthorityCurrent: 0,
      mutationAuthorityPeak: 1,
    });
  });

  it('rejects both deflated and inflated settled peak assertions', async () => {
    const journal = await repairedJournal();
    for (const mutationAuthorityConsumed of [0, 2]) {
      await expect(
        checkpoint(journal, {
          counters: {
            turns: 1,
            mutationAuthorityConsumed,
            visualObservations: 0,
            externalEffectsInitiated: 0,
          },
        }),
      ).resolves.toBeNull();
    }
  });

  it('charges ordinary and orphan reverts but rejects malformed repair markers', async () => {
    const attempt = await receipt({
      operationCode: 'gimpshop.set_layer_properties',
      sideEffect: 'mutation',
      revisionAfter: 5,
      settlement: 'proven-settled',
    });
    const operatorRevert = await receipt({
      sequence: 1,
      operationCode: 'gimpshop.revert_last_agent_change',
      sideEffect: 'mutation',
      revisionBefore: 5,
      revisionAfter: 4,
      summaryCode: 'executed',
      settlement: 'proven-settled',
    });
    await expect(
      checkpoint([attempt, operatorRevert], {
        counters: {
          turns: 1,
          mutationAuthorityConsumed: 1,
          visualObservations: 0,
          externalEffectsInitiated: 0,
        },
      }),
    ).resolves.toBeNull();
    await expect(
      checkpoint([attempt, operatorRevert], {
        counters: {
          turns: 1,
          mutationAuthorityConsumed: 2,
          visualObservations: 0,
          externalEffectsInitiated: 0,
        },
      }),
    ).resolves.not.toBeNull();

    const orphan = await receipt({
      operationCode: 'gimpshop.revert_last_agent_change',
      sideEffect: 'mutation',
      revisionBefore: 4,
      revisionAfter: 3,
      summaryCode: 'repair-attempt-reverted',
      settlement: 'proven-settled',
    });
    expect(deriveInteractiveRunMutationAccountingV1([orphan])).toMatchObject({
      repairRefunds: 0,
      unpairedRepairReverts: 1,
      mutationAuthorityCurrent: 1,
    });
    await expect(
      checkpoint([orphan], {
        counters: {
          turns: 1,
          mutationAuthorityConsumed: 1,
          visualObservations: 0,
          externalEffectsInitiated: 0,
        },
      }),
    ).resolves.not.toBeNull();

    const wrongTool = await receipt({
      operationCode: 'gimpshop.set_layer_properties',
      sideEffect: 'mutation',
      revisionAfter: 5,
      summaryCode: 'repair-attempt-reverted',
      settlement: 'proven-settled',
    });
    await expect(checkpoint([wrongTool])).resolves.toBeNull();
  });

  it('admits forward resource restoration only as an exact repair pair', async () => {
    const journal = await repairedJournal(1, 0);
    expect(deriveInteractiveRunMutationAccountingV1(journal)).toMatchObject({
      repairRefunds: 1,
      mutationAuthorityCurrent: 0,
      mutationAuthorityPeak: 1,
    });
    await expect(
      checkpoint(journal, {
        counters: {
          turns: 1,
          mutationAuthorityConsumed: 1,
          visualObservations: 0,
          externalEffectsInitiated: 0,
        },
      }),
    ).resolves.not.toBeNull();
  });

  it('keeps gross proven evidence beyond eight while preserving net authority', async () => {
    const journal = await repairedJournal(5);
    const value = await checkpoint(journal, {
      counters: {
        turns: 1,
        mutationAuthorityConsumed: 1,
        visualObservations: 0,
        externalEffectsInitiated: 0,
      },
    });
    expect(value).toMatchObject({
      counters: { provenMutations: 10, mutationAuthorityConsumed: 1 },
      mutationSettlement: { settledMutations: 10 },
    });
  });

  it('exempts every proven revert but refunds only eight failed attempts', async () => {
    const eight = await repairedJournal(8);
    const nine = await repairedJournal(9);
    expect(deriveInteractiveRunMutationAccountingV1(eight)).toMatchObject({
      provenRepairReverts: 8,
      repairRefunds: 8,
      mutationAuthorityCurrent: 0,
      mutationAuthorityPeak: 1,
    });
    expect(deriveInteractiveRunMutationAccountingV1(nine)).toMatchObject({
      provenRepairReverts: 9,
      repairRefunds: 8,
      mutationAuthorityCurrent: 1,
      mutationAuthorityPeak: 1,
    });
    await expect(
      checkpoint(nine, {
        counters: {
          turns: 1,
          mutationAuthorityConsumed: 1,
          visualObservations: 0,
          externalEffectsInitiated: 0,
        },
      }),
    ).resolves.not.toBeNull();
  });

  it('updates the durable database monotonically after a proven repair', async () => {
    const repaired = await repairedJournal();
    const attempted = await checkpoint([repaired[0]!], {
      counters: {
        turns: 1,
        mutationAuthorityConsumed: 1,
        visualObservations: 0,
        externalEffectsInitiated: 0,
      },
    });
    const reverted = await checkpoint(repaired, {
      counters: {
        turns: 1,
        mutationAuthorityConsumed: 1,
        visualObservations: 0,
        externalEffectsInitiated: 0,
      },
    });
    expect(attempted).not.toBeNull();
    expect(reverted).not.toBeNull();
    const database = new AutomationJobsDatabase({
      databaseName: `imp61c-repair-${Math.random().toString(36).slice(2)}`,
      indexedDb: new IDBFactory(),
      now: () => 1_000,
    });
    const created = await database.createInteractiveRunJob(attempted!);
    expect(created.status).toBe('created');
    if (created.status !== 'created') throw new Error('Expected created job.');
    await expect(
      database.updateInteractiveRunCheckpoint(
        created.run.job.id,
        attempted!.checkpointDigest,
        reverted!,
      ),
    ).resolves.toMatchObject({ status: 'updated' });
  });
});
