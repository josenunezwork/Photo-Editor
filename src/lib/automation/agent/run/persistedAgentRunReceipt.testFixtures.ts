import {
  agentRunReceiptJsonV1,
  buildAgentRunReceiptV1,
  type AgentRunReceiptV1,
} from './agentRunReceipt';

const DIGEST = 'a'.repeat(64);

export const LEGACY_FOUR_GOLDEN = `{"budget":{"maxMutations":4,"maxTurns":8,"maxVisualObservations":5},"counts":{"mutationAuthorityConsumed":1,"provenMutations":1,"turns":1,"visualObservations":2},"inspections":[{"documentRevision":3,"metrics":{"contrast":{"p01ToP99":5000}},"sampleCount":12,"scope":"document"}],"journal":[{"errorCode":null,"kind":"execution","outcome":"ok","revisionAfter":3,"revisionBefore":3,"sideEffect":"none","summaryCode":"executed","tool":"gimpshop.inspect_image","turn":1},{"errorCode":null,"kind":"execution","outcome":"ok","revisionAfter":4,"revisionBefore":3,"sideEffect":"mutation","summaryCode":"executed","tool":"gimpshop.add_adjustment","turn":1}],"model":"gemini-3.6-flash","profile":"agentic-reasoning-v1","terminal":{"stage":"paused","status":"visual-check-required"},"version":"agent-run-receipt-v1"}`;

export const CURRENT_SIX_GOLDEN = `{"budget":{"maxMutations":4,"maxTurns":8,"maxVisualObservations":5},"counts":{"attemptsReverted":0,"mutationAuthorityConsumed":1,"mutationAuthorityRefunded":0,"provenMutations":1,"turns":1,"visualObservations":2},"inspections":[{"documentRevision":3,"metrics":{"contrast":{"p01ToP99":5000}},"sampleCount":12,"scope":"document"}],"journal":[{"errorCode":null,"kind":"execution","outcome":"ok","revisionAfter":3,"revisionBefore":3,"sideEffect":"none","summaryCode":"executed","tool":"gimpshop.inspect_image","turn":1},{"errorCode":null,"kind":"execution","outcome":"ok","revisionAfter":4,"revisionBefore":3,"sideEffect":"mutation","summaryCode":"executed","tool":"gimpshop.add_adjustment","turn":1}],"model":"gemini-3.6-flash","profile":"agentic-reasoning-v1","terminal":{"stage":"finished","status":"agent-completed"},"version":"agent-run-receipt-v1"}`;

function baseInput() {
  return {
    model: 'gemini-3.6-flash',
    profile: 'agentic-reasoning-v1',
    budget: { maxTurns: 8, maxMutations: 4, maxVisualObservations: 5 },
    counts: { turns: 1, mutations: 1, visualObservations: 2 },
    terminal: { stage: 'finished', status: 'agent-completed' },
    journal: [
      {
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
      },
      mutation(1, 'ordinary-mutation', 3, 4),
    ],
    readResults: [
      {
        actionId: 'inspection-action-id',
        observationDigest: DIGEST,
        documentRevision: 3,
        result: {
          version: 'agent-image-inspection-v1',
          scope: 'document',
          sampleCount: 12,
          metrics: { contrast: { p01ToP99: 5_000 } },
          digest: DIGEST,
        },
      },
    ],
  };
}

function mutation(
  turn: number,
  actionId: string,
  revisionBefore: number,
  revisionAfter: number,
) {
  return {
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
  };
}

function revert(
  turn: number,
  actionId: string,
  revisionBefore: number,
  revisionAfter: number,
) {
  return {
    ...mutation(turn, actionId, revisionBefore, revisionAfter),
    tool: 'gimpshop.revert_last_agent_change',
    summaryCode: 'repair-attempt-reverted',
  };
}

function build(value: unknown): AgentRunReceiptV1 {
  const receipt = buildAgentRunReceiptV1(value);
  if (!receipt) throw new Error('persisted receipt corpus fixture did not pass the current builder');
  return receipt;
}

export function legacyFourReceipt(): Record<string, unknown> {
  return JSON.parse(LEGACY_FOUR_GOLDEN) as Record<string, unknown>;
}

export function currentSixGoldenReceipt(): Record<string, unknown> {
  return JSON.parse(CURRENT_SIX_GOLDEN) as Record<string, unknown>;
}

export function currentSixReceiptCorpus(): readonly Readonly<{
  name: string;
  receipt: AgentRunReceiptV1;
}>[] {
  const ordinary = build(baseInput());
  if (agentRunReceiptJsonV1(ordinary) !== CURRENT_SIX_GOLDEN)
    throw new Error('current persisted receipt golden drifted from the current builder');

  const repaired = baseInput();
  repaired.counts = { turns: 2, mutations: 1, visualObservations: 0 };
  repaired.readResults = [];
  repaired.journal = [
    mutation(1, 'repair-attempt', 3, 4),
    revert(1, 'repair-revert', 4, 3),
    mutation(2, 'repair-result', 3, 4),
  ];

  const ninePairJournal = [];
  const revision = 3;
  for (let index = 0; index < 9; index += 1) {
    ninePairJournal.push(mutation(index + 1, `attempt-${index}`, revision, revision + 1));
    ninePairJournal.push(revert(index + 1, `revert-${index}`, revision + 1, revision));
  }

  const turnZero = baseInput();
  turnZero.journal = [
    {
      turn: 0,
      actionId: 'approved-plan',
      kind: 'proposal',
      tool: 'none',
      outcome: 'ok',
      sideEffect: 'none',
      revisionBefore: 3,
      revisionAfter: 3,
      summaryCode: 'proposed',
      errorCode: null,
    },
    ...turnZero.journal,
  ];

  const fortyEightReads = Array.from({ length: 48 }, (_unused, index) => ({
    turn: Math.min(index + 1, 32),
    actionId: `status-${index.toString()}`,
    kind: 'execution',
    tool: 'gimpshop.get_status',
    outcome: 'ok',
    sideEffect: 'none',
    revisionBefore: 3,
    revisionAfter: 3,
    summaryCode: 'executed',
    errorCode: null,
  }));

  return Object.freeze([
    Object.freeze({ name: 'ordinary', receipt: ordinary }),
    Object.freeze({
      name: 'zero repair',
      receipt: build({ ...baseInput(), readResults: [], journal: [mutation(1, 'only', 3, 4)] }),
    }),
    Object.freeze({ name: 'one repair pair', receipt: build(repaired) }),
    Object.freeze({
      name: 'nine repair pairs with eight refunds',
      receipt: build({
        ...baseInput(),
        budget: { maxTurns: 32, maxMutations: 8, maxVisualObservations: 24 },
        counts: { turns: 9, mutations: 1, visualObservations: 0 },
        readResults: [],
        journal: ninePairJournal,
      }),
    }),
    Object.freeze({ name: 'turn zero plan marker', receipt: build(turnZero) }),
    Object.freeze({
      name: 'unserved clauses',
      receipt: build({
        ...baseInput(),
        unservedClauses: [{ text: 'Retouch the background', reason: 'unmatched' }],
      }),
    }),
    Object.freeze({
      name: '48 row journal',
      receipt: build({
        ...baseInput(),
        budget: { maxTurns: 32, maxMutations: 8, maxVisualObservations: 24 },
        counts: { turns: 32, mutations: 0, visualObservations: 0 },
        readResults: [],
        journal: fortyEightReads,
      }),
    }),
  ]);
}
