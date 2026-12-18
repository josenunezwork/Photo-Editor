/**
 * The order and stop rule of one approved group (ADR draft-ps-m6-approval): the first member alone, then, after the
 * person releases them, the rest two at a time. Two failures in a row, the first one failing, or the person stopping
 * ends the run. A pure reducer: the driver sends only what `nextSend` returns and reports back as events.
 */
import type { GroupApprovalVoid, GroupEngineApproval } from './groupApproval';

export const GROUP_BATCH_SIZE = 2;
export const GROUP_FAILURES_IN_A_ROW_TO_STOP = 2;

export type GroupRunPhase = 'offered' | 'first-sending' | 'first-shown' | 'rest-sending' | 'done' | 'stopped';
/** 'refused': the set's `startEngine` did not dispatch a member it was asked to send; nothing of that batch left. */
export type GroupStopCause = 'person' | 'not-right' | 'two-failures' | 'first-failed' | 'approval-void' | 'refused';

export interface GroupRunState {
  readonly phase: GroupRunPhase;
  readonly approval: GroupEngineApproval | null;
  readonly first: string | null;
  /** refIds: first, then the rest in member order. */
  readonly order: readonly string[];
  readonly inFlight: readonly string[];
  readonly outcomes: ReadonlyMap<string, 'came-back' | 'failed'>;
  readonly failuresInARow: number;
  readonly stop: { readonly cause: GroupStopCause; readonly why?: GroupApprovalVoid } | null;
}

export type GroupRunEvent =
  | { readonly type: 'approved'; readonly approval: GroupEngineApproval; readonly first: string }
  | { readonly type: 'sent'; readonly refIds: readonly string[] }
  | { readonly type: 'came-back'; readonly refId: string }
  | { readonly type: 'failed'; readonly refId: string }
  /** The person pressed "Send the Other N". */
  | { readonly type: 'release' }
  | { readonly type: 'stop'; readonly cause: GroupStopCause; readonly why?: GroupApprovalVoid };

export const GROUP_RUN_START: GroupRunState = Object.freeze({
  phase: 'offered',
  approval: null,
  first: null,
  order: Object.freeze([]) as readonly string[],
  inFlight: Object.freeze([]) as readonly string[],
  outcomes: new Map<string, 'came-back' | 'failed'>(),
  failuresInARow: 0,
  stop: null,
});

function stopped(state: GroupRunState, cause: GroupStopCause, why?: GroupApprovalVoid): GroupRunState {
  return { ...state, phase: 'stopped', stop: why === undefined ? { cause } : { cause, why } };
}

function withOutcome(state: GroupRunState, refId: string, outcome: 'came-back' | 'failed'): GroupRunState {
  const outcomes = new Map(state.outcomes);
  outcomes.set(refId, outcome);
  return { ...state, outcomes, inFlight: state.inFlight.filter(id => id !== refId) };
}

function onApproved(state: GroupRunState, approval: GroupEngineApproval, first: string): GroupRunState {
  const refIds = approval.facts.members.map(member => member.refId);
  if (!refIds.includes(first)) return state;
  return { ...state, phase: 'first-sending', approval, first, order: [first, ...refIds.filter(id => id !== first)] };
}

/**
 * An outcome counts only for a member that was reported sent and has none yet. Outcomes of a batch arrive in either
 * order and are counted as they arrive.
 */
function onOutcome(state: GroupRunState, refId: string, outcome: 'came-back' | 'failed'): GroupRunState {
  if (!state.order.includes(refId) || state.outcomes.has(refId) || !state.inFlight.includes(refId)) return state;
  if (state.phase === 'first-sending') {
    if (refId !== state.first) return state;
    if (outcome === 'failed') return stopped({ ...withOutcome(state, refId, outcome), failuresInARow: 1 }, 'first-failed');
    const next = withOutcome(state, refId, outcome);
    return next.order.length === 1 ? { ...next, phase: 'done' } : { ...next, phase: 'first-shown' };
  }
  if (state.phase !== 'rest-sending') return state;
  const failuresInARow = outcome === 'failed' ? state.failuresInARow + 1 : 0;
  const next = { ...withOutcome(state, refId, outcome), failuresInARow };
  if (failuresInARow >= GROUP_FAILURES_IN_A_ROW_TO_STOP) return stopped(next, 'two-failures');
  return next.order.every(id => next.outcomes.has(id)) ? { ...next, phase: 'done' } : next;
}

export function groupRunReducer(state: GroupRunState, event: GroupRunEvent): GroupRunState {
  if (state.phase === 'stopped' || state.phase === 'done') return state;
  if (state.phase === 'offered') return event.type === 'approved' ? onApproved(state, event.approval, event.first) : state;
  switch (event.type) {
    case 'approved':
      return state;
    case 'sent': {
      // Only what `nextSend` allows right now may be recorded as sent; anything else is a driver error and ignored.
      const allowed = new Set(nextSend(state));
      if (event.refIds.length === 0 || !event.refIds.every(id => allowed.has(id))) return state;
      return { ...state, inFlight: [...state.inFlight, ...event.refIds.filter((id, index) => event.refIds.indexOf(id) === index)] };
    }
    case 'came-back':
    case 'failed':
      return onOutcome(state, event.refId, event.type);
    case 'release':
      return state.phase === 'first-shown' ? { ...state, phase: 'rest-sending' } : state;
    case 'stop':
      return stopped(state, event.cause, event.why);
  }
}

/** The refIds that may be sent now. Empty unless every rule allows a send. */
export function nextSend(state: GroupRunState): readonly string[] {
  if (state.approval === null || state.inFlight.length > 0 || state.failuresInARow >= GROUP_FAILURES_IN_A_ROW_TO_STOP) return [];
  const approved = new Set(state.approval.facts.members.map(member => member.refId));
  if (state.phase === 'first-sending') {
    const first = state.first;
    return first !== null && approved.has(first) && !state.outcomes.has(first) ? [first] : [];
  }
  if (state.phase !== 'rest-sending') return [];
  return state.order.filter(id => approved.has(id) && !state.outcomes.has(id)).slice(0, GROUP_BATCH_SIZE);
}

/** Members never sent: no outcome and not in flight. */
export function notSent(state: GroupRunState): readonly string[] {
  return state.order.filter(id => !state.outcomes.has(id) && !state.inFlight.includes(id));
}
