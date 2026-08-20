import { describe, expect, it } from 'vitest';
import {
  EMPTY_RECEIPT_DIGEST,
  consumeAgentProcedureMilestoneExecutionPermitForInterpreterV3,
  consumeAgentProcedureMilestoneExecutionPermitV3,
  consumeAgentProcedureReviewActivationV3,
  digestAgentProcedureReceiptV3,
  digestAgentProcedureReviewPlanV3,
  mintAgentProcedureReviewActivationV3,
  parseAgentProcedureCheckpointV3,
  parseAgentProcedureCursorV3,
  parseAgentProcedureReviewPlanV3,
  parseAgentProcedureReviewWitnessV3,
  validateAgentProcedureCheckpointV3,
  verifyAgentProcedureReviewPlanV3,
  verifyAgentProcedureReviewWitnessV3,
  type AgentProcedureReceiptV3,
} from './agentProcedureExecutionContractV3';

const d = (letter = 'a') => letter.repeat(64);
const cursor = () => ({
  version: 'agent-procedure-execution-contract-v3',
  sourceDigest: d(),
  executionDigest: d('b'),
  bindingDigest: d('c'),
  profileId: 'procedure-m',
  frames: [
    { kind: 'block', block: 'root', nodeId: 'root', index: 1 },
    { kind: 'block', block: 'then', nodeId: 'condition', index: 0 },
    { kind: 'foreach', nodeId: 'items', iteration: 2, role: 'subject' },
    { kind: 'block', block: 'foreach-body', nodeId: 'items', index: 1 },
  ],
  revision: 1,
  milestone: 0,
  terminalRevision: 1,
});
const semantic = (overrides = {}) => ({
  revision: 1,
  expectedSourceDigest: d(),
  expectedExecutionDigest: d('b'),
  expectedBindingDigest: d('c'),
  expectedInitialReceiptDigest: EMPTY_RECEIPT_DIGEST,
  isCursorLegal: () => true,
  isReceiptLegal: () => true,
  ...overrides,
});
type ReceiptInput =
  | Omit<
      Extract<AgentProcedureReceiptV3, { kind: 'inspection' }>,
      'resultDigest'
    >
  | Omit<Extract<AgentProcedureReceiptV3, { kind: 'branch' }>, 'resultDigest'>
  | Omit<Extract<AgentProcedureReceiptV3, { kind: 'mutation' }>, 'resultDigest'>
  | Omit<
      Extract<AgentProcedureReceiptV3, { kind: 'assertion' }>,
      'resultDigest'
    >;
async function receipt(content: ReceiptInput) {
  return {
    ...content,
    resultDigest: await digestAgentProcedureReceiptV3(content),
  };
}
async function checkpoint() {
  const inspect = await receipt({
    kind: 'inspection',
    nodeId: 'inspect',
    revisionBefore: 0,
    revisionAfter: 0,
    priorReceiptDigest: EMPTY_RECEIPT_DIGEST,
    bind: 'sample',
    scopeDigest: d('2'),
  });
  const mutate = await receipt({
    kind: 'mutation',
    nodeId: 'mutate',
    revisionBefore: 0,
    revisionAfter: 1,
    priorReceiptDigest: inspect.resultDigest,
    targetRole: 'subject',
    commandWitnessDigest: d('4'),
    invariantKind: 'revision-pair',
    invariantObservedDigest: d('5'),
  });
  return { cursor: cursor(), receipts: [inspect, mutate] };
}

describe('V3 execution contract', () => {
  it('parses structured root, branch, and foreach frames', () =>
    expect(parseAgentProcedureCursorV3(cursor())?.frames).toHaveLength(4));
  it('rejects accessor, symbol, hidden, and extra data', () => {
    const accessor = cursor();
    Object.defineProperty(accessor, 'sourceDigest', {
      enumerable: true,
      get: () => d(),
    });
    expect(parseAgentProcedureCursorV3(accessor)).toBeNull();
    const symbol = cursor();
    Object.defineProperty(symbol, Symbol('x'), { value: 1 });
    expect(parseAgentProcedureCursorV3(symbol)).toBeNull();
    const hidden = cursor();
    Object.defineProperty(hidden, 'hidden', { value: 1 });
    expect(parseAgentProcedureCursorV3(hidden)).toBeNull();
    expect(
      parseAgentProcedureCursorV3({ ...cursor(), extra: true }),
    ).toBeNull();
  });
  it('uses proxy descriptor snapshots instead of proxy reads', () => {
    const target = cursor();
    expect(
      parseAgentProcedureCursorV3(
        new Proxy(target, {
          get(targetValue, key, receiver) {
            if (key === 'sourceDigest') return d('f');
            return Reflect.get(targetValue, key, receiver);
          },
        }),
      )?.sourceDigest,
    ).toBe(d());
  });
  it('parses receipts structurally before trusted validation', async () =>
    expect(parseAgentProcedureCheckpointV3(await checkpoint())).not.toBeNull());
  it('accepts a digest-bound contiguous receipt chain', async () => {
    const parsed = parseAgentProcedureCheckpointV3(await checkpoint())!;
    await expect(
      validateAgentProcedureCheckpointV3(parsed, semantic()),
    ).resolves.toBe(true);
  });
  it('rejects fabricated receipt result digests', async () => {
    const raw = await checkpoint();
    raw.receipts[1]!.resultDigest = d('f');
    const parsed = parseAgentProcedureCheckpointV3(raw)!;
    await expect(
      validateAgentProcedureCheckpointV3(parsed, semantic()),
    ).resolves.toBe(false);
  });
  it('rejects disconnected, reordered, duplicate, negative, and plus-two chains', async () => {
    const raw = await checkpoint();
    const cases = [
      {
        ...raw,
        receipts: [
          { ...raw.receipts[0]!, priorReceiptDigest: d('9') },
          raw.receipts[1]!,
        ],
      },
      { ...raw, receipts: [raw.receipts[1]!, raw.receipts[0]!] },
      {
        ...raw,
        receipts: [
          raw.receipts[0]!,
          { ...raw.receipts[1]!, resultDigest: raw.receipts[0]!.resultDigest },
        ],
      },
      {
        ...raw,
        receipts: [
          { ...raw.receipts[0]!, revisionBefore: -1, revisionAfter: -1 },
          raw.receipts[1]!,
        ],
      },
      {
        ...raw,
        receipts: [raw.receipts[0]!, { ...raw.receipts[1]!, revisionAfter: 2 }],
      },
    ];
    for (const value of cases) {
      const parsed = parseAgentProcedureCheckpointV3(value);
      expect(
        Boolean(
          parsed &&
          (await validateAgentProcedureCheckpointV3(parsed, semantic())),
        ),
      ).toBe(false);
    }
  });
  it('rejects a wrong initial digest and cursor identity binding', async () => {
    const parsed = parseAgentProcedureCheckpointV3(await checkpoint())!;
    await expect(
      validateAgentProcedureCheckpointV3(
        parsed,
        semantic({ expectedInitialReceiptDigest: d('9') }),
      ),
    ).resolves.toBe(false);
    await expect(
      validateAgentProcedureCheckpointV3(
        parsed,
        semantic({ expectedSourceDigest: d('9') }),
      ),
    ).resolves.toBe(false);
    await expect(
      validateAgentProcedureCheckpointV3(
        parsed,
        semantic({ expectedBindingDigest: d('9') }),
      ),
    ).resolves.toBe(false);
  });
  it('rejects empty attacker cursors unless trusted initial mode and legal', async () => {
    const empty = parseAgentProcedureCheckpointV3({
      cursor: { ...cursor(), revision: 0, terminalRevision: 0 },
      receipts: [],
    })!;
    await expect(
      validateAgentProcedureCheckpointV3(empty, semantic({ revision: 0 })),
    ).resolves.toBe(false);
    await expect(
      validateAgentProcedureCheckpointV3(
        empty,
        semantic({
          revision: 0,
          allowInitialCursor: 'trusted-initial',
          isCursorLegal: () => false,
        }),
      ),
    ).resolves.toBe(false);
  });
  it('requires authoritative cursor and receipt IR callbacks', async () => {
    const parsed = parseAgentProcedureCheckpointV3(await checkpoint())!;
    await expect(
      validateAgentProcedureCheckpointV3(
        parsed,
        semantic({ isCursorLegal: () => false }),
      ),
    ).resolves.toBe(false);
    await expect(
      validateAgentProcedureCheckpointV3(
        parsed,
        semantic({
          isReceiptLegal: (value: AgentProcedureReceiptV3) =>
            value.nodeId === 'inspect',
        }),
      ),
    ).resolves.toBe(false);
  });
  it('deep freezes parsed DTOs against post-parse mutation', async () => {
    const raw = await checkpoint();
    const parsed = parseAgentProcedureCheckpointV3(raw)!;
    raw.cursor.frames[0]!.nodeId = 'changed';
    expect(parsed.cursor.frames[0]!.nodeId).toBe('root');
    expect(Object.isFrozen(parsed.receipts[0])).toBe(true);
  });
  it('rejects review-plan extras and raw goals', () => {
    const raw = {
      version: 'agent-procedure-review-plan-v3',
      sourceDigest: d(),
      executionDigest: d('b'),
      bindingDigest: d('c'),
      profileId: 'procedure-m',
      maxUncheckedMutations: 1,
      invariantKinds: ['revision-pair'],
      milestones: [
        { nodeId: 'mutate', label: 'Review', maxUncheckedMutations: 1 },
      ],
      planDigest: d('0'),
      humanApproved: false,
    };
    expect(
      parseAgentProcedureReviewPlanV3({ ...raw, rawGoal: 'edit' }),
    ).toBeNull();
  });
  it('verifies review-plan digest', async () => {
    const input = {
      version: 'agent-procedure-review-plan-v3' as const,
      sourceDigest: d(),
      executionDigest: d('b'),
      bindingDigest: d('c'),
      profileId: 'procedure-m' as const,
      reviewPolicy: 'after-every-mutation' as const,
      maxUncheckedMutations: 1,
      checkedLocalInvariantKinds: [] as const,
      invariantKinds: ['revision-pair'] as const,
      milestones: [
        { nodeId: 'mutate', label: 'Review', maxUncheckedMutations: 1 },
      ],
      humanApproved: false as const,
    };
    const planDigest = await digestAgentProcedureReviewPlanV3(input);
    const parsed = parseAgentProcedureReviewPlanV3({ ...input, planDigest })!;
    expect(await verifyAgentProcedureReviewPlanV3(parsed)).toBe(true);
    expect(
      await verifyAgentProcedureReviewPlanV3({ ...parsed, planDigest: d('f') }),
    ).toBe(false);
  });
  it('rejects relaxed plans without the checked-local allowlist and detects schedule tampering', async () => {
    const input = {
      version: 'agent-procedure-review-plan-v3' as const,
      sourceDigest: d(),
      executionDigest: d('b'),
      bindingDigest: d('c'),
      profileId: 'procedure-m' as const,
      reviewPolicy: 'human-approved-checked-local-milestones' as const,
      maxUncheckedMutations: 4,
      checkedLocalInvariantKinds: ['opacity', 'visibility'] as const,
      invariantKinds: ['revision-pair', 'native-commit'] as const,
      milestones: [
        { nodeId: 'opacity', label: 'Review changes', maxUncheckedMutations: 4 },
      ],
      humanApproved: false as const,
    };
    const planDigest = await digestAgentProcedureReviewPlanV3(input);
    const plan = parseAgentProcedureReviewPlanV3({ ...input, planDigest });
    expect(plan?.checkedLocalInvariantKinds).toEqual(['opacity', 'visibility']);
    await expect(verifyAgentProcedureReviewPlanV3(plan!)).resolves.toBe(true);
    await expect(
      verifyAgentProcedureReviewPlanV3({ ...plan!, maxUncheckedMutations: 3 }),
    ).resolves.toBe(false);
    expect(
      parseAgentProcedureReviewPlanV3({
        ...input,
        checkedLocalInvariantKinds: [],
        planDigest,
      }),
    ).toBeNull();
  });
  it('binds review witnesses across revision, cursor, preview, epoch, and generation', () => {
    const raw = {
      version: 'agent-procedure-review-witness-v3',
      reviewPlanDigest: d(),
      checkpointDigest: d('b'),
      cursorDigest: d('c'),
      documentRevision: 1,
      documentEpoch: 2,
      documentGeneration: 3,
      milestoneOrdinal: 4,
      milestoneNodeId: 'mutate',
      previewDigest: d('d'),
      approvedAt: '2026-07-31T12:34:56.789Z',
    };
    const witness = parseAgentProcedureReviewWitnessV3(raw)!;
    const trusted = {
      humanApprovedReviewPlanDigest: d(),
      checkpointDigest: d('b'),
      cursorDigest: d('c'),
      documentRevision: 1,
      documentEpoch: 2,
      documentGeneration: 3,
      milestoneOrdinal: 4,
      milestoneNodeId: 'mutate',
      previewDigest: d('d'),
    };
    expect(verifyAgentProcedureReviewWitnessV3(witness, trusted)).toBe(true);
    for (const key of [
      'documentRevision',
      'cursorDigest',
      'previewDigest',
      'documentEpoch',
      'documentGeneration',
    ] as const)
      expect(
        verifyAgentProcedureReviewWitnessV3(witness, {
          ...trusted,
          [key]: typeof trusted[key] === 'number' ? trusted[key] + 1 : d('e'),
        }),
      ).toBe(false);
  });
  it('rejects non-canonical witness timestamps', () =>
    expect(
      parseAgentProcedureReviewWitnessV3({
        version: 'agent-procedure-review-witness-v3',
        reviewPlanDigest: d(),
        checkpointDigest: d('b'),
        cursorDigest: d('c'),
        documentRevision: 1,
        documentEpoch: 2,
        documentGeneration: 3,
        milestoneOrdinal: 4,
        milestoneNodeId: 'mutate',
        previewDigest: d('d'),
        approvedAt: '2026-07-31T12:34:56Z',
      }),
    ).toBeNull());
  it('mints and atomically consumes an owner-bound review activation', async () => {
    const input = {
      version: 'agent-procedure-review-plan-v3' as const,
      sourceDigest: d(),
      executionDigest: d('b'),
      bindingDigest: d('c'),
      profileId: 'procedure-m' as const,
      reviewPolicy: 'after-every-mutation' as const,
      maxUncheckedMutations: 1,
      checkedLocalInvariantKinds: [] as const,
      invariantKinds: ['revision-pair'] as const,
      milestones: [
        { nodeId: 'mutate', label: 'Review', maxUncheckedMutations: 1 },
      ],
      humanApproved: false as const,
    };
    const plan = parseAgentProcedureReviewPlanV3({
      ...input,
      planDigest: await digestAgentProcedureReviewPlanV3(input),
    })!;
    const witness = parseAgentProcedureReviewWitnessV3({
      version: 'agent-procedure-review-witness-v3',
      reviewPlanDigest: plan.planDigest,
      checkpointDigest: d('b'),
      cursorDigest: d('c'),
      documentRevision: 1,
      documentEpoch: 2,
      documentGeneration: 3,
      milestoneOrdinal: 4,
      milestoneNodeId: 'mutate',
      previewDigest: d('d'),
      approvedAt: '2026-07-31T12:34:56.789Z',
    })!;
    const trusted = {
      humanApprovedReviewPlanDigest: plan.planDigest,
      checkpointDigest: d('b'),
      cursorDigest: d('c'),
      documentRevision: 1,
      documentEpoch: 2,
      documentGeneration: 3,
      milestoneOrdinal: 4,
      milestoneNodeId: 'mutate',
      previewDigest: d('d'),
    };
    const owner = {};
    const capability = await mintAgentProcedureReviewActivationV3(
      owner,
      plan,
      witness,
      trusted,
      {},
    );
    expect(capability).not.toBeNull();
    expect(
      consumeAgentProcedureReviewActivationV3(capability!, {}, trusted),
    ).toBe(false);
    expect(
      consumeAgentProcedureReviewActivationV3(capability!, owner, trusted),
    ).toBe(false);
    const fresh = await mintAgentProcedureReviewActivationV3(
      owner,
      plan,
      witness,
      trusted,
      {},
    );
    expect(
      consumeAgentProcedureReviewActivationV3(fresh!, owner, trusted),
    ).toBe(true);
    expect(
      consumeAgentProcedureReviewActivationV3(fresh!, owner, trusted),
    ).toBe(false);

    const reviewedProgram = {};
    const substitutedProgram = {};
    const reviewedActivation = await mintAgentProcedureReviewActivationV3(
      owner, plan, witness, trusted, reviewedProgram,
    );
    await expect(consumeAgentProcedureMilestoneExecutionPermitV3(
      reviewedActivation!, owner, trusted, plan, substitutedProgram,
    )).resolves.toBeNull();
    await expect(consumeAgentProcedureMilestoneExecutionPermitV3(
      reviewedActivation!, owner, trusted, plan, reviewedProgram,
    )).resolves.toBeNull();
    const exactActivation = await mintAgentProcedureReviewActivationV3(
      owner, plan, witness, trusted, reviewedProgram,
    );
    const permit = await consumeAgentProcedureMilestoneExecutionPermitV3(
      exactActivation!, owner, trusted, plan, reviewedProgram,
    );
    expect(consumeAgentProcedureMilestoneExecutionPermitForInterpreterV3(permit, {
      sourceDigest: plan.sourceDigest,
      executionDigest: plan.executionDigest,
      bindingDigest: plan.bindingDigest,
      program: substitutedProgram,
    })).toBeNull();
    const finalActivation = await mintAgentProcedureReviewActivationV3(
      owner, plan, witness, trusted, reviewedProgram,
    );
    const exactPermit = await consumeAgentProcedureMilestoneExecutionPermitV3(
      finalActivation!, owner, trusted, plan, reviewedProgram,
    );
    const expected = {
      sourceDigest: plan.sourceDigest,
      executionDigest: plan.executionDigest,
      bindingDigest: plan.bindingDigest,
      program: reviewedProgram,
    };
    expect(consumeAgentProcedureMilestoneExecutionPermitForInterpreterV3(exactPermit, expected)).toBe(1);
    expect(consumeAgentProcedureMilestoneExecutionPermitForInterpreterV3(exactPermit, expected)).toBeNull();
  });
});
