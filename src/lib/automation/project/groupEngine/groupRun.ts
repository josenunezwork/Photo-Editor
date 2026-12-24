/**
 * The order and stop rule of one approved group (ADR 0305): the first member alone, then, after the person says yes
 * again, the rest two at a time. Before that yes the person may correct the first one. Two failures in a row, the
 * first one failing, or the person stopping ends the run. A pure reducer: the driver sends only what `nextSend`
 * returns, and a correction only once `correcting` is set, and reports back as events.
 */
import type { GroupApprovalVoid, GroupEngineApproval } from './groupApproval';

export const GROUP_BATCH_SIZE = 2;
export const GROUP_FAILURES_IN_A_ROW_TO_STOP = 2;

export type GroupRunPhase = 'offered' | 'first-sending' | 'first-shown' | 'rest-sending' | 'done' | 'stopped';
/**
 * 'refused': the set's `startEngine` did not dispatch a member it was asked to send, so that member never left.
 * 'no-money': the same, because what is left of the spending limit does not cover one more photo.
 */
export type GroupStopCause = 'person' | 'not-right' | 'two-failures' | 'first-failed' | 'approval-void' | 'refused' | 'no-money';

export interface GroupRunState {
  readonly phase: GroupRunPhase;
  /**
   * The person's last yes, and the only one held: it names the photos that may go now. A correction's names the first
   * photo alone, so from that press on nothing can send the rest until a new yes names them.
   */
  readonly approval: GroupEngineApproval | null;
  readonly first: string | null;
  /** refIds: first, then the rest in member order. */
  readonly order: readonly string[];
  readonly inFlight: readonly string[];
  readonly outcomes: ReadonlyMap<string, 'came-back' | 'failed'>;
  readonly failuresInARow: number;
  readonly stop: { readonly cause: GroupStopCause; readonly why?: GroupApprovalVoid } | null;
  /** The first photo is out again on its own open task, with the person's correction; `nextSend` did not send it. */
  readonly correcting: boolean;
}

export type GroupRunEvent =
  | { readonly type: 'approved'; readonly approval: GroupEngineApproval; readonly first: string }
  | { readonly type: 'sent'; readonly refIds: readonly string[] }
  | { readonly type: 'came-back'; readonly refId: string }
  | { readonly type: 'failed'; readonly refId: string }
  /** "Send the Other N": a yes given after the first result, for every photo not sent yet, with the words shown then. */
  | { readonly type: 'release'; readonly approval: GroupEngineApproval }
  /** "Send Correction": the first photo alone, about to be handed to its open task. */
  | { readonly type: 'correct'; readonly approval: GroupEngineApproval }
  /** That task did not take the correction, so nothing left: the result from before it stands. */
  | { readonly type: 'correction-not-sent' }
  /** The first photo alone, from the start: its task is over. `nextSend` then allows that one photo. */
  | { readonly type: 'resend'; readonly approval: GroupEngineApproval }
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
  correcting: false,
});

function stopped(state: GroupRunState, cause: GroupStopCause, why?: GroupApprovalVoid): GroupRunState {
  return { ...state, phase: 'stopped', correcting: false, stop: why === undefined ? { cause } : { cause, why } };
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

/** The yes that sent the first photo says nothing about the rest: they need another one, naming each of them and no stranger. */
function onRelease(state: GroupRunState, approval: GroupEngineApproval): GroupRunState {
  if (state.phase !== 'first-shown' || approval === state.approval) return state;
  const named = new Set(approval.facts.members.map(member => member.refId));
  if (!notSent(state).every(id => named.has(id)) || ![...named].every(id => state.order.includes(id))) return state;
  return { ...state, phase: 'rest-sending', approval };
}

/** The first photo goes out once more, under a yes that names it and nothing else. */
function onFirstAgain(state: GroupRunState, approval: GroupEngineApproval, correcting: boolean): GroupRunState {
  const { first } = state;
  const { members } = approval.facts;
  if (state.phase !== 'first-shown' || first === null || members.length !== 1 || members[0]!.refId !== first) return state;
  const outcomes = new Map(state.outcomes);
  outcomes.delete(first);
  return { ...state, phase: 'first-sending', approval, outcomes, correcting, inFlight: correcting ? [first] : [] };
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
    const next = { ...withOutcome(state, refId, outcome), correcting: false };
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
      return onRelease(state, event.approval);
    case 'correct':
      return onFirstAgain(state, event.approval, true);
    case 'resend':
      return onFirstAgain(state, event.approval, false);
    case 'correction-not-sent':
      return state.correcting ? onOutcome(state, state.first!, 'came-back') : state;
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
