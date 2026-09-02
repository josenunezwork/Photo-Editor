import { isExactDataRecord } from '@/lib/automation/guards';
import {
  AGENT_TOOL_NAMES,
  MAX_AGENT_JOURNAL_ENTRIES,
  MAX_AGENT_MUTATIONS,
  safeAgentRunGoalTextV1,
  type AgentRunContinuationContextV1,
  type AgentJournalEntryV1,
} from '@/lib/automation/agent/agentRunProtocol';

/** A deliberately local, code-only handoff into a fresh Agent Run. */
export const AGENT_RUN_CONTINUATION_VERSION = 'agent-run-continuation-v2' as const;
export const AGENT_RUN_CONTINUATION_MAX_CODE_COUNTS = 11;

const OUTCOME_CODES = ['budget-exhausted', 'needs-user-input'] as const;
const SUMMARY_CODES = ['observed', 'proposed', 'executed', 'validated', 'review-required', 'no-safe-action'] as const;
const ERROR_CODES = ['invalid-observation', 'budget-exhausted', 'validation-failed', 'execution-failed', 'capability-gap'] as const;

export type AgentRunContinuationOutcomeCodeV1 = typeof OUTCOME_CODES[number];
export type AgentRunContinuationSummaryCodeV1 = typeof SUMMARY_CODES[number];
export type AgentRunContinuationErrorCodeV1 = typeof ERROR_CODES[number];

export interface AgentRunContinuationCodeCountV1 {
  readonly code: AgentRunContinuationSummaryCodeV1 | AgentRunContinuationErrorCodeV1;
  readonly count: number;
}

/** One successful prior-segment edit, closed over the parsed journal vocabulary. */
export interface AgentRunContinuationMutationDigestEntryV1 {
  readonly tool: typeof AGENT_TOOL_NAMES[number];
  readonly summaryCode: AgentRunContinuationSummaryCodeV1;
  readonly outcome: 'ok';
}

/** Structured data for UI rendering; it intentionally contains no narration or identity. */
export interface AgentRunContinuationSeedV1 {
  readonly version: typeof AGENT_RUN_CONTINUATION_VERSION;
  /** Prior user-authored goal, preserved verbatim as the editable new-run draft. */
  readonly goal: string;
  readonly outcomeCode: AgentRunContinuationOutcomeCodeV1;
  readonly summaryCodes: readonly AgentRunContinuationCodeCountV1[];
  readonly errorCodes: readonly AgentRunContinuationCodeCountV1[];
  readonly mutationCount: number;
  /** The final parsed local revision, when the terminal journal observed one. */
  readonly finalRevision: number | null;
  /** Ordered successful mutations only; no arguments, handles, or narration. */
  readonly mutationDigest: readonly AgentRunContinuationMutationDigestEntryV1[];
}

/**
 * Narrowing wrapper so the three call sites below keep their `record ?? bail` shape.
 *
 * The predicate itself is `isExactDataRecord`. This file's former local copy was the 25th
 * hand-written record guard in the repo and — unlike its namesake in `agentProtocolJson.ts`, which
 * is deliberately built from primordials captured at module load — it read live `Object.*`, so it
 * was exactly the shared tier written out longhand.
 */
function asExactDataRecord(value: unknown): Record<string, unknown> | null {
  return isExactDataRecord(value) ? value : null;
}

function exact(record: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(record);
  return actual.length === keys.length && keys.every((key) => Object.prototype.hasOwnProperty.call(record, key));
}

function enumValue<T extends string>(value: unknown, choices: readonly T[]): T | null {
  return typeof value === 'string' && choices.includes(value as T) ? (value as T) : null;
}

function parseCodeCounts(
  value: unknown,
  choices: readonly string[],
): readonly AgentRunContinuationCodeCountV1[] | null {
  if (!Array.isArray(value) || value.length > AGENT_RUN_CONTINUATION_MAX_CODE_COUNTS) return null;
  const counts: AgentRunContinuationCodeCountV1[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const record = asExactDataRecord(item);
    if (!record || !exact(record, ['code', 'count'])) return null;
    const code = enumValue(record.code, choices);
    const count = record.count;
    if (!code || typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1 || count > MAX_AGENT_JOURNAL_ENTRIES || seen.has(code)) return null;
    seen.add(code);
    counts.push(Object.freeze({ code: code as AgentRunContinuationCodeCountV1['code'], count }));
  }
  return Object.freeze(counts);
}

function parseMutationDigest(
  value: unknown,
): readonly AgentRunContinuationMutationDigestEntryV1[] | null {
  if (!Array.isArray(value) || value.length > MAX_AGENT_MUTATIONS) return null;
  const entries: AgentRunContinuationMutationDigestEntryV1[] = [];
  for (const item of value) {
    const record = asExactDataRecord(item);
    if (!record || !exact(record, ['tool', 'summaryCode', 'outcome'])) return null;
    const tool = enumValue(record.tool, AGENT_TOOL_NAMES);
    const summaryCode = enumValue(record.summaryCode, SUMMARY_CODES);
    if (!tool || !summaryCode || record.outcome !== 'ok') return null;
    entries.push(Object.freeze({ tool, summaryCode, outcome: 'ok' }));
  }
  return Object.freeze(entries);
}

/** Returns true only for terminal outcomes where a fresh goal draft is useful. */
export function isAgentRunContinuationEligibleV1(value: unknown): value is AgentRunContinuationOutcomeCodeV1 {
  return enumValue(value, OUTCOME_CODES) !== null;
}

/** Strictly parses the local seed before it can reach UI state. */
export function parseAgentRunContinuationSeedV1(value: unknown): AgentRunContinuationSeedV1 | null {
  const record = asExactDataRecord(value);
  if (!record || !exact(record, ['version', 'goal', 'outcomeCode', 'summaryCodes', 'errorCodes', 'mutationCount', 'finalRevision', 'mutationDigest'])) return null;
  const goal = safeAgentRunGoalTextV1(record.goal, 1, 2000);
  const outcomeCode = enumValue(record.outcomeCode, OUTCOME_CODES);
  const summaryCodes = parseCodeCounts(record.summaryCodes, SUMMARY_CODES);
  const errorCodes = parseCodeCounts(record.errorCodes, ERROR_CODES);
  const mutationCount = record.mutationCount;
  const finalRevision = record.finalRevision;
  const mutationDigest = parseMutationDigest(record.mutationDigest);
  if (record.version !== AGENT_RUN_CONTINUATION_VERSION || !goal || !outcomeCode || !summaryCodes || !errorCodes || typeof mutationCount !== 'number' || !Number.isSafeInteger(mutationCount) || mutationCount < 0 || mutationCount > MAX_AGENT_MUTATIONS || !(finalRevision === null || (typeof finalRevision === 'number' && Number.isSafeInteger(finalRevision) && finalRevision >= 0 && finalRevision < 2 ** 31)) || !mutationDigest || mutationCount !== mutationDigest.length) return null;
  return Object.freeze({ version: AGENT_RUN_CONTINUATION_VERSION, goal, outcomeCode, summaryCodes, errorCodes, mutationCount, finalRevision, mutationDigest });
}

function codeCounts(codes: readonly string[], choices: readonly string[]): readonly AgentRunContinuationCodeCountV1[] {
  const counts = new Map<string, number>();
  for (const code of codes) {
    if (choices.includes(code)) counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  return Object.freeze(
    choices.flatMap((code) => {
      const count = counts.get(code);
      return count ? [Object.freeze({ code: code as AgentRunContinuationCodeCountV1['code'], count })] : [];
    }),
  );
}

/**
 * Projects a terminal journal to codes and counts only. The caller never gets
 * action ids, arguments, handles, coordinates, or provider narration. ADR 0020
 * admits only this closed prior-segment context; it grants no new authority.
 */
export function buildAgentRunContinuationSeedV1(input: Readonly<{
  goal: unknown;
  outcomeCode: unknown;
  journal: readonly Pick<AgentJournalEntryV1, 'summaryCode' | 'errorCode' | 'sideEffect' | 'outcome' | 'tool' | 'revisionAfter'>[];
}>): AgentRunContinuationSeedV1 | null {
  if (!isAgentRunContinuationEligibleV1(input.outcomeCode) || input.journal.length > MAX_AGENT_JOURNAL_ENTRIES) return null;
  const summaryCodes = codeCounts(input.journal.map((entry) => entry.summaryCode), SUMMARY_CODES);
  const errorCodes = codeCounts(input.journal.flatMap((entry) => entry.errorCode === null ? [] : [entry.errorCode]), ERROR_CODES);
  const mutationDigest = input.journal.flatMap((entry) => {
    if (entry.sideEffect !== 'mutation' || entry.outcome !== 'ok') return [];
    const tool = enumValue(entry.tool, AGENT_TOOL_NAMES);
    const summaryCode = enumValue(entry.summaryCode, SUMMARY_CODES);
    return tool && summaryCode ? [Object.freeze({ tool, summaryCode, outcome: 'ok' as const })] : [];
  });
  if (mutationDigest.length > MAX_AGENT_MUTATIONS) return null;
  const finalRevision = input.journal.length === 0 ? null : input.journal[input.journal.length - 1]?.revisionAfter ?? null;
  return parseAgentRunContinuationSeedV1({ version: AGENT_RUN_CONTINUATION_VERSION, goal: input.goal, outcomeCode: input.outcomeCode, summaryCodes, errorCodes, mutationCount: mutationDigest.length, finalRevision, mutationDigest });
}

/** The only seed material eligible for the first request of a fresh run. */
export function agentRunContinuationContextFromSeedV1(
  seed: AgentRunContinuationSeedV1,
): AgentRunContinuationContextV1 {
  return Object.freeze({
    version: AGENT_RUN_CONTINUATION_VERSION,
    finalRevision: seed.finalRevision,
    mutations: seed.mutationDigest,
  });
}

/** Maps workspace terminal status codes to the protocol outcome without broadening it. */
export function agentRunContinuationOutcomeFromStatusV1(statusCode: string): AgentRunContinuationOutcomeCodeV1 | null {
  if (statusCode === 'agent-needs-user-input' || statusCode === 'local-agent-needs-user-input') return 'needs-user-input';
  if (['agent-budget-exhausted', 'local-agent-budget-exhausted', 'turn-budget-exhausted', 'mutation-budget-exhausted', 'visual-budget-exhausted'].includes(statusCode)) return 'budget-exhausted';
  return null;
}
