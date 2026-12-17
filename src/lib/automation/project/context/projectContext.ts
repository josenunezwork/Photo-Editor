import {
  CONTEXT_OUTCOME_KINDS, isContextOutcomeKind, normalizeHoldReason,
  type ContextHoldReason, type ContextOutcomeKind, type ProjectContextReasonV1, type ProjectContextV1,
} from './contextTypes';

/** One decision about one held photo: a group decision, a Review override, a Fix, a Keep, a discard or an Undo. */
export interface ProjectContextEvent {
  readonly jobId: string;
  readonly ordinal: number;
  /** Raw hold reason; normalised with `normalizeHoldReason`. */
  readonly reason: string;
  readonly outcome: ContextOutcomeKind;
  readonly at: number;
}

/** Only the newest events count, so the record stays small and recent decisions outweigh old ones. */
export const MAX_CONTEXT_EVENTS = 200;
/** Reasons kept, newest first; bounds the record under 8 KB whatever the events hold. */
export const MAX_CONTEXT_REASONS = 16;

const JOB_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/;
const count = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

interface Valid {
  readonly jobId: string;
  readonly ordinal: number;
  readonly reason: ContextHoldReason;
  readonly outcome: ContextOutcomeKind;
  readonly at: number;
}

/** Newest first, then a total order on the remaining fields, so input order never shows in the result. */
function newestFirst(a: Valid, b: Valid): number {
  return b.at - a.at || cmp(a.jobId, b.jobId) || a.ordinal - b.ordinal || cmp(a.reason, b.reason)
    || CONTEXT_OUTCOME_KINDS.indexOf(a.outcome) - CONTEXT_OUTCOME_KINDS.indexOf(b.outcome);
}

/** The project's context record from its decision events. Malformed and future-dated events are left out. */
export function buildProjectContext(events: readonly ProjectContextEvent[], now: number): ProjectContextV1 {
  const valid: Valid[] = [];
  if (!count(now)) return { version: 1, builtAt: 0, events: 0, reasons: [] };
  for (const event of events) {
    if (!event || typeof event.jobId !== 'string' || !JOB_ID.test(event.jobId) || !count(event.ordinal)
      || !count(event.at) || event.at > now || !isContextOutcomeKind(event.outcome)) continue;
    valid.push({ jobId: event.jobId, ordinal: event.ordinal, reason: normalizeHoldReason(event.reason),
      outcome: event.outcome, at: event.at });
  }
  const window = valid.sort(newestFirst).slice(0, MAX_CONTEXT_EVENTS);
  const groups = new Map<ContextHoldReason, Valid[]>();
  for (const event of window) {
    const group = groups.get(event.reason);
    if (group) group.push(event);
    else if (groups.size < MAX_CONTEXT_REASONS) groups.set(event.reason, [event]);
  }
  const reasons: ProjectContextReasonV1[] = [...groups].map(([reason, group]) => {
    const tally = new Map<ContextOutcomeKind, number>();
    for (const event of group) tally.set(event.outcome, (tally.get(event.outcome) ?? 0) + 1);
    const outcomes: Partial<Record<ContextOutcomeKind, number>> = {};
    for (const outcome of CONTEXT_OUTCOME_KINDS) {
      const n = tally.get(outcome);
      if (n) outcomes[outcome] = n;
    }
    return {
      reason,
      outcomes,
      runs: new Set(group.map(event => event.jobId)).size,
      photos: new Set(group.map(event => `${event.jobId}\u0000${event.ordinal}`)).size,
      newest: group[0]!.outcome,
      newestAt: group[0]!.at,
    };
  }).sort((a, b) => cmp(a.reason, b.reason));
  return {
    version: 1,
    builtAt: now,
    events: reasons.reduce((sum, entry) => sum + Object.values(entry.outcomes).reduce((s, n) => s + (n ?? 0), 0), 0),
    reasons,
  };
}
