import { readCreativeAssignmentProgramV1, writeCreativeAssignmentGraphV1, type CreativeAssignmentLayerProgramV1 } from '@/lib/automation/agent/creativePartner/assignmentProgram';
import type { CreativeAssignmentInputV1 } from '@/lib/automation/agent/creativePartner/assignmentEvents';
import type { CreativeAssignmentActionAvailabilityV1, CreativeAssignmentActionV1, CreativeAssignmentPublicationPhaseV1, CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import type {
  CreativeAssignmentAllowanceV1, CreativeAssignmentGraphV1, CreativeAssignmentInputContextV1,
  CreativeAssignmentInvolvementV1, CreativeAssignmentRefusalV1, CreativeAssignmentSourceV1,
} from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { isAssignmentStageActiveV1 } from './assignmentScheduling';
import { eligibleTasteCoordinatesV1 } from '@/lib/automation/agent/creativePartner/taste/tasteExperiment';
import { creativeAssignmentGraphsLookAlikeV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';

export type AssignmentWorkInputV1 = Extract<CreativeAssignmentInputV1, { type: 'submit' | 'steer' }>;

/** CP03-private execution bookkeeping around the canonical CP01 view. No live grants are stored here. */
export interface AssignmentLifecycleV1 {
  readonly view: CreativeAssignmentViewV1;
  readonly program: CreativeAssignmentLayerProgramV1 | null;
  /** Derived receipt for provider, evidence and publication ports. */
  readonly graph: CreativeAssignmentGraphV1 | null;
  readonly workEpoch: number;
  readonly intentRevision: number;
  readonly lastInput: AssignmentWorkInputV1 | null;
  readonly pendingInput: AssignmentWorkInputV1 | null;
  readonly publicationAttempt: Readonly<{ reviewId: string; branchId: string }> | null;
  readonly disposed: boolean;
  readonly tasteAvailable: boolean;
  readonly contextCurrent: boolean;
  /**
   * MAGIC1 L2 item 3: the graph of the photo as last kept (or admitted). A draft that makes the same
   * photo offers nothing to keep, so Keep is refused for it. Absent: no such rule (older callers).
   */
  readonly keptGraph?: CreativeAssignmentGraphV1 | null;
  /** The frame whose Keep check could not read the photo, so Keep says it is blocked rather than still checking. */
  readonly uncheckedFrameId?: string | null;
}

const ACTIONS: readonly CreativeAssignmentActionV1[] = [
  'submit', 'steer', 'set-strength', 'accept-demonstration', 'start-taste', 'view-taste', 'finish-taste', 'choose-direction', 'answer-taste', 'accept-region', 'set-scope', 'set-involvement', 'dismiss-preview',
  'withdraw-clause', 'pause', 'continue', 'stop', 'reconcile-source', 'keep',
];

export function assignmentInputContextsMatchV1(left: CreativeAssignmentInputContextV1 | null, right: CreativeAssignmentInputContextV1 | null): boolean {
  return left !== null && right !== null && left.sourceDigest === right.sourceDigest
    && left.intentRevision === right.intentRevision && left.workEpoch === right.workEpoch
    && left.parentBranchId === right.parentBranchId && left.decisionId === right.decisionId;
}

/**
 * A prepared review is only meaningful while its host-held review is present. Consumers that
 * withdraw it must return to the no-review phase, while an in-flight Keep remains settleable.
 */
export function withdrawAssignmentPublicationReviewV1(publication: CreativeAssignmentPublicationPhaseV1): Readonly<{
  publication: CreativeAssignmentPublicationPhaseV1;
  publicationReview: null;
}> {
  return Object.freeze({ publication: publication === 'preparing-review' ? 'none' : publication, publicationReview: null });
}

export function assignmentActionAvailabilityV1(state: Omit<AssignmentLifecycleV1, 'graph'>): CreativeAssignmentViewV1['actions'] {
  const { view } = state;
  const busy = isAssignmentStageActiveV1(view.execution);
  const committing = view.publication === 'committing';
  const stopped = view.execution === 'stopped' || view.execution === 'stopping';
  const unavailable: CreativeAssignmentRefusalV1 | null = state.disposed ? 'cancelled'
    : view.publication === 'uncertain' ? 'recovery-required'
      : !state.contextCurrent ? 'stale-context' : view.sourceStatus === 'unavailable' ? 'needs-source' : view.sourceStatus !== 'current' ? 'stale-source' : null;
  function action(id: CreativeAssignmentActionV1): CreativeAssignmentActionAvailabilityV1 {
    const refused = (reason: CreativeAssignmentRefusalV1): CreativeAssignmentActionAvailabilityV1 => ({ enabled: false, reason });
    if (state.disposed) return refused('cancelled');
    if ((id === 'start-taste' || id === 'answer-taste' || id === 'view-taste' || id === 'finish-taste') && !state.tasteAvailable) return refused('unsupported');
    if (id === 'set-involvement' || id === 'dismiss-preview') return { enabled: true };
    if (id === 'stop') return stopped ? refused('cancelled') : { enabled: true };
    if (id === 'reconcile-source') return committing ? refused('busy') : view.publication === 'uncertain'
      ? refused('recovery-required') : view.sourceStatus === 'current' ? refused('stale-source') : { enabled: true };
    if (id === 'accept-demonstration') return busy || committing ? refused('busy')
      : stopped ? refused('cancelled') : view.decision?.kind === 'demonstration' ? { enabled: true } : refused('stale-attempt');
    if (unavailable) return refused(unavailable);
    if (id === 'continue') return busy || committing ? refused('busy')
      : view.execution === 'paused' || view.execution === 'stopped' || view.decision?.kind === 'permission' ? { enabled: true } : refused('busy');
    // Stopping is how a person asks for something else, so new words need no Continue first. They get no permission
    // from it: Stop revoked the allowance, and the sharing boundary asks again before anything is sent.
    if (id === 'submit' || id === 'steer') return { enabled: true };
    if (stopped) return refused('cancelled');
    // MAGIC1 L2: like a typed follow-up, a strength change may arrive while a draft renders and
    // supersedes it; it needs an unkept change to scale and never runs during a Keep.
    if (id === 'set-strength') return committing ? refused('busy') : view.strength !== null ? { enabled: true } : refused('needs-target');
    if (id === 'pause') return busy && !committing && view.execution !== 'pause-requested'
      ? { enabled: true } : refused('busy');
    if (busy || committing || view.execution === 'paused') return refused('busy');
    // CP1 §5: withdrawing a clause the workflow never made corrects the brief. It needs no draft
    // and no frame — an unmet clause is listed from the first interpretation — but it is a
    // correction, so it waits for the current step exactly like the other typed inputs above.
    if (id === 'withdraw-clause') return view.brief && view.brief.clauses.length > 0 ? { enabled: true } : refused('invalid-input');
    if (id === 'answer-taste' || id === 'view-taste' || id === 'finish-taste') return view.decision?.kind === 'taste' && !view.decision.delegatedResolutionAllowed ? { enabled: true } : refused('needs-clarification');
    if (id === 'start-taste') return !view.decision && view.currentDraft && view.displayedFrame?.quality === 'exact' && view.presentation === 'exact-draft'
      && eligibleTasteCoordinatesV1(view.currentDraft.graph).length > 0 ? { enabled: true } : refused('proof-unavailable');
    if (id === 'keep') return view.publicationReview !== null && view.currentDraft !== null && view.displayedFrame?.quality === 'exact'
      && view.presentation === 'exact-draft' && view.publication !== 'committed'
      && (!view.decision || view.decision.kind === 'keep-review' || view.decision.kind === 'partial')
      // MAGIC1 L2 item 3: "undo that" back to the photo, or a strength of 0 %: the draft is the photo,
      // so there is nothing to keep. Checked last, so every earlier reason keeps its own word.
      ? state.keptGraph && creativeAssignmentGraphsLookAlikeV1(view.currentDraft!.graph, state.keptGraph) ? refused('invalid-input') : { enabled: true }
      : refused(view.displayedFrame && state.uncheckedFrameId === view.displayedFrame.frameId ? 'busy' : 'proof-unavailable');
    if (id === 'choose-direction' && state.tasteAvailable && view.decision?.kind === 'taste' && !view.decision.delegatedResolutionAllowed) return refused('needs-clarification');
    if (id === 'choose-direction') return view.decision && (view.decision.kind === 'meaningful-local' || view.decision.kind === 'revision-choice' || view.decision.kind === 'taste')
      ? { enabled: true } : refused('needs-clarification');
    if (id === 'accept-region') return view.currentDraft !== null && view.displayedFrame?.quality === 'exact'
      && view.presentation === 'exact-draft' ? { enabled: true } : refused('stale-frame');
    return view.currentDraft !== null ? { enabled: true } : refused('needs-target');
  }
  return Object.freeze(Object.fromEntries(ACTIONS.map((id) => [id, Object.freeze(action(id))])) as Record<CreativeAssignmentActionV1, CreativeAssignmentActionAvailabilityV1>);
}

export function refreshAssignmentLifecycleV1(state: Omit<AssignmentLifecycleV1, 'graph'>): AssignmentLifecycleV1 {
  const view = Object.freeze({ ...state.view, actions: assignmentActionAvailabilityV1(state) });
  const snapshot = { ...state, view };
  return Object.freeze(Object.defineProperty(snapshot, 'graph', {
    get: () => state.program ? writeCreativeAssignmentGraphV1(state.program) : null,
    enumerable: false,
  })) as AssignmentLifecycleV1;
}

export function createAssignmentLifecycleV1(input: Readonly<{
  sessionId: string; assignmentId: string; source: CreativeAssignmentSourceV1 | null;
  graph: CreativeAssignmentGraphV1 | null; allowance: CreativeAssignmentAllowanceV1;
  involvement: CreativeAssignmentInvolvementV1; tasteAvailable?: boolean;
}>): AssignmentLifecycleV1 {
  const state: Omit<AssignmentLifecycleV1, 'graph'> = {
    program: input.graph ? readCreativeAssignmentProgramV1(input.graph) : null, workEpoch: 0, intentRevision: 0, lastInput: null, pendingInput: null,
    publicationAttempt: null, disposed: false, contextCurrent: true, tasteAvailable: input.tasteAvailable ?? false,
    view: {
      sessionId: input.sessionId, assignmentId: input.assignmentId, viewRevision: 0,
      brief: null, source: input.source, sourceStatus: input.source ? 'current' : 'unavailable',
      scope: Object.freeze({ kind: 'whole-photo' }), execution: 'idle', publication: 'none', presentation: 'live-document',
      currentDraft: null, retainedDrafts: Object.freeze([]), displayedFrame: null, publicationReview: null, inputContext: null,
      decision: null, successor: null, allowance: Object.freeze({ ...input.allowance }),
      involvement: Object.freeze({ selected: input.involvement, effective: input.involvement, pending: null, revision: 0, qualified: Object.freeze(['guide', 'collaborate', 'finish-draft'] as const) }),
      actions: {} as CreativeAssignmentViewV1['actions'], announcement: null, refusal: null, reply: null, strength: null,
    },
  };
  return refreshAssignmentLifecycleV1(state);
}
