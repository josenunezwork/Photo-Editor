import { AGENT_RUN_DEFAULT_BUDGET_V1 } from '@/lib/automation/agent/agentRunProtocol';

export interface LiveReceiptScore {
  clean: boolean;
  mutationCount: number;
  mutationAuthority: number;
  visualCount: number;
}

const MODEL = 'gemini-3.6-flash';
const PROFILE = 'agentic-reasoning-v1';
const EVALUATED_MUTATION_TOOLS = new Set([
  'gimpshop.set_layer_properties',
  'gimpshop.transform_raster_layer',
  'gimpshop.manage_effect',
]);
const PROVEN_REVIEW_STATUSES = new Set([
  'exact-preview-prepared',
  'paused-after-bounded-action',
  'visual-check-required',
]);
const LEAKAGE =
  /(?:api[_-]?key|credential|secret|provider(?:[_-]?id)?|thought|request|response|data:image|\/(?:Users|home)\/|[a-f0-9]{64})/i;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function exactRecord(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> | null {
  const candidate = record(value);
  if (!candidate) return null;
  const candidateKeys = Object.keys(candidate);
  return candidateKeys.length === keys.length &&
    keys.every((key) => Object.hasOwn(candidate, key))
    ? candidate
    : null;
}

function boundedInteger(
  value: unknown,
  minimum: number,
  maximum: number,
): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}

/** Parses the local receipt and returns only compact, provider-safe metrics. */
export function scoreLiveAgentReceipt(value: unknown): LiveReceiptScore | null {
  const receipt = exactRecord(value, [
    'version',
    'model',
    'profile',
    'budget',
    'counts',
    'terminal',
    'journal',
    'inspections',
  ]);
  if (
    !receipt ||
    receipt.version !== 'agent-run-receipt-v1' ||
    receipt.model !== MODEL ||
    receipt.profile !== PROFILE ||
    !Array.isArray(receipt.journal) ||
    !Array.isArray(receipt.inspections) ||
    receipt.inspections.length !== 0
  )
    return null;
  const budget = exactRecord(receipt.budget, [
      'maxTurns',
      'maxMutations',
      'maxVisualObservations',
    ]),
    counts = exactRecord(receipt.counts, [
      'turns',
      'provenMutations',
      'mutationAuthorityConsumed',
      'visualObservations',
      // ADR 0026: repair telemetry, derived from the journal. This evaluator
      // performs one clean mutation, so both must read zero below.
      'attemptsReverted',
      'mutationAuthorityRefunded',
    ]),
    terminal = exactRecord(receipt.terminal, ['stage', 'status']);
  if (
    !budget ||
    !counts ||
    !terminal ||
    terminal.stage !== 'paused' ||
    typeof terminal.status !== 'string' ||
    !PROVEN_REVIEW_STATUSES.has(terminal.status)
  )
    return null;
  // Bounds ride the shared operational budget (ADR 0025 raised the cost
  // budgets to 20 turns / 12 observations) instead of frozen literals, so a
  // future budget change fails the pinned protocol constants, not this
  // scorer silently refusing every real receipt.
  if (
    !boundedInteger(budget.maxTurns, 1, AGENT_RUN_DEFAULT_BUDGET_V1.maxTurns) ||
    !boundedInteger(
      budget.maxMutations,
      1,
      AGENT_RUN_DEFAULT_BUDGET_V1.maxMutations,
    ) ||
    !boundedInteger(
      budget.maxVisualObservations,
      2,
      AGENT_RUN_DEFAULT_BUDGET_V1.maxVisualObservations,
    )
  )
    return null;
  if (
    !boundedInteger(counts.turns, 1, budget.maxTurns) ||
    !boundedInteger(counts.provenMutations, 1, budget.maxMutations) ||
    !boundedInteger(counts.mutationAuthorityConsumed, 1, budget.maxMutations) ||
    !boundedInteger(counts.visualObservations, 2, budget.maxVisualObservations)
  )
    return null;
  // This evaluator performs one companion turn and one reversible mutation,
  // with no repair attempts.
  if (
    counts.turns !== 1 ||
    counts.provenMutations !== 1 ||
    counts.mutationAuthorityConsumed !== 1 ||
    counts.visualObservations !== 2 ||
    counts.attemptsReverted !== 0 ||
    counts.mutationAuthorityRefunded !== 0
  )
    return null;
  const journal = receipt.journal.map((entry) =>
    exactRecord(entry, [
      'turn',
      'kind',
      'tool',
      'outcome',
      'sideEffect',
      'revisionBefore',
      'revisionAfter',
      'summaryCode',
      'errorCode',
    ]),
  );
  if (journal.length !== 2 || journal.some((entry) => !entry)) return null;
  const mutation = journal[0]!;
  if (
    mutation.kind !== 'execution' ||
    mutation.turn !== 1 ||
    mutation.sideEffect !== 'mutation' ||
    mutation.outcome !== 'ok' ||
    mutation.summaryCode !== 'executed' ||
    mutation.errorCode !== null ||
    typeof mutation.tool !== 'string' ||
    !EVALUATED_MUTATION_TOOLS.has(mutation.tool) ||
    !boundedInteger(mutation.revisionBefore, 1, 2 ** 31 - 1) ||
    !boundedInteger(mutation.revisionAfter, 1, 2 ** 31 - 1) ||
    mutation.revisionAfter !== mutation.revisionBefore + 1
  )
    return null;
  // The only permitted second row is a local visual review of the committed revision.
  const visual = journal[1]!;
  if (
    visual.kind !== 'validation' ||
    visual.turn !== 1 ||
    visual.sideEffect !== 'visual-observation' ||
    visual.outcome !== 'ok' ||
    visual.summaryCode !== 'review-required' ||
    visual.tool !== mutation.tool ||
    visual.errorCode !== null ||
    visual.revisionBefore !== mutation.revisionAfter ||
    visual.revisionAfter !== mutation.revisionAfter
  )
    return null;
  const text = JSON.stringify(receipt);
  if (LEAKAGE.test(text)) return null;
  return {
    clean: true,
    mutationCount: counts.provenMutations,
    mutationAuthority: counts.mutationAuthorityConsumed,
    visualCount: counts.visualObservations,
  };
}
