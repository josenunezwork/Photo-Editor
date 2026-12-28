import type { SubjectBackgroundCapabilityV1 } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundCapability'; import { hasJpegRepairClause } from '@/lib/command/commandAliases';
import { isExactDataRecord } from '@/lib/automation/guards';
import { blurToUndo } from '@/lib/automation/agent/creativePartner/photoSharpness';
import { recordCreativeAssignmentRefusalV1 } from '@/lib/automation/agent/creativePartner/refusalDiagnostics';
import { useEditorStore } from '@/state/editorStore';
import type { Selection } from '@/model/Selection';
import {
  parseCreativeAssignmentAttemptV1, parseCreativeAssignmentBriefV1,
  parseCreativeAssignmentFrameV1, parseCreativeAssignmentGraphV1, parseCreativeAssignmentInputV1,
  parseCreativeAssignmentSourceV1, parseCreativeAssignmentEvidenceV1, parseCreativeAssignmentEvaluationV1,
  parseCreativeAssignmentPublicationReviewV1, parseCreativeAssignmentDemonstrationV1, creativeAssignmentGraphWithinCp2BoundsV1,
  parseProjectContextManifestV1, parseProjectContextMaterialV1, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1,
} from '@/lib/automation/agent/creativePartner/assignmentValidation';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { readCreativeAssignmentProgramV1, retainCreativeAssignmentProgramV1, writeCreativeAssignmentGraphV1, type CreativeAssignmentLayerProgramV1 } from '@/lib/automation/agent/creativePartner/assignmentProgram';
import { createCreativeAssignmentDraftV1, verifyCreativeAssignmentDraftV1, verifyProjectContextMaterialV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import type { CreativeAssignmentHostEventV1, CreativeAssignmentInputV1 } from '@/lib/automation/agent/creativePartner/assignmentEvents';
import type {
  CreativeAssignmentControllerV1, CreativeAssignmentCoveragePortV1, CreativeAssignmentDispatchResultV1,
  CreativeAssignmentRestorableKeepV1, CreativeAssignmentRestorableStepV1, CreativeAssignmentStagePortsV1, CreativeAssignmentStageRequestV1,
  CreativeAssignmentContextInstallationRefusalV1, CreativeAssignmentContextInstallationResultV1,
} from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type {
  CreativeAssignmentAttemptV1, CreativeAssignmentBriefV1, CreativeAssignmentClauseV1, CreativeAssignmentDraftV1, CreativeAssignmentDecisionV1, CreativeAssignmentDemonstrationV1,
  CreativeAssignmentEvidenceV1, CreativeAssignmentFrameV1, CreativeAssignmentGraphV1,
  CreativeAssignmentRefusalV1, CreativeAssignmentSourceV1, ProjectContextManifestV1, ProjectContextMaterialV1,
} from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentPresentationV1, CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { createTasteActivityV1, offerTasteQuestionV1, answerTasteQuestionV1, widenTasteActivityV1, finishTasteActivityV1, type TasteAnswerV1, type TasteActivityV1 } from '@/lib/automation/agent/creativePartner/taste/tasteDecision';
import { createTasteExperimentV1, eligibleTasteCoordinatesV1, refineTasteExperimentV1, tasteProbesInSlotOrderV1, widenTasteExperimentV1 } from '@/lib/automation/agent/creativePartner/taste/tasteExperiment';
import { refineCreativeAssignmentTasteClauseV1 } from '@/lib/automation/agent/creativePartner/taste/tasteClauseRefinement';
import { assignmentAttemptsMatchV1, assignmentSourcesMatchV1, createAssignmentInterruptionV1 } from './assignmentInterruption';
import { describePrunedCompoundStepV1, interpretDirectDraftV1, onlyTakesBackV1, pruneCompoundDraftStepV1 } from './draftUndoStep';
import {
  assignmentInputContextsMatchV1, createAssignmentLifecycleV1, refreshAssignmentLifecycleV1, withdrawAssignmentPublicationReviewV1,
  type AssignmentLifecycleV1, type AssignmentWorkInputV1,
} from './assignmentLifecycle';
import { assignmentModeWaitsForBoundaryV1, assignmentUnservedBriefRefusalV1, canDelegateAssignmentDecisionV1, isAssignmentStageActiveV1 } from './assignmentScheduling';
import { creativeAssignmentContextConflictClauseIdsV1 } from '@/lib/automation/agent/creativePartner/contextInfluence';
import { readDraftScopeFollowUpV1, type DraftScopeRegionTargetV1 } from '@/lib/automation/agent/creativePartner/regions/draftScopeFollowUp';
import { resolveAskBackReference } from './askBackReference';
import type { CropOperationValueV1 } from '@/lib/automation/agent/creativePartner/geometryAndNoise';
import { readComparativeSteeringV1, readSteeringFollowUpPhraseV1 } from '@/lib/automation/agent/creativePartner/steeringPhrases';
import {
  creativeAssignmentClauseBudgetOverflowV1, creativeAssignmentFieldChangesV1, creativeAssignmentStrengthChangesV1, creativeAssignmentFollowUpV1, creativeAssignmentContextualFollowUpV1, creativeAssignmentGraphsLookAlikeV1,
  creativeAssignmentSubmittedClauseIdsV1, creativeAssignmentUndoWordsV1, interpretCreativeAssignmentLocallyV1, isCreativeAssignmentExplorationRequestV1, isCreativeAssignmentInspectionQuestionV1, scaleCreativeAssignmentChangeV1,
  type CreativeAssignmentConversationV1, type CreativeAssignmentEarlierKeepV1, type CreativeAssignmentFieldChangeV1,
} from '@/lib/automation/agent/creativePartner/intentCompiler';
import {
  describeAlreadySatisfiedReplyV1, describeCreativeAssignmentBackToPhotoReplyV1, describeCreativeAssignmentKeptUndoneReplyV1, describeCreativeAssignmentClauseBudgetHintV1, describeCreativeAssignmentDraftReplyV1, describeCreativeAssignmentFallbackHintV1,
  describeCreativeAssignmentHintV1, describeCreativeAssignmentInspectionV1, describeCreativeAssignmentUnchangedHintV1, retainedReplyTargetV1,
} from '@/lib/automation/agent/creativePartner/replyLine';
import { projectCreativeAssignmentEvidenceV1 } from '@/lib/automation/agent/creativePartner/assignmentEvidence';
import { projectCreativeAssignmentCompletenessV1 } from '@/lib/automation/agent/creativePartner/assignmentCompleteness';
import { decideCreativeAssignmentRevisionV1, selectCreativeAssignmentRetainedDraftV1, seekCreativeAssignmentRevisionV1 } from '@/lib/automation/agent/creativePartner/assignmentRevisionPolicy';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Options and internal types — Coordinator options, run modes, draft steps and retained candidates.
//   2. Coordinator state — Parsed inputs, lifecycle state and the mutable run, taste and context fields.
//   3. View updates and stage boundaries — View updates, attempt currency, coverage and the sharing boundary.
//   4. Candidate matching and retention — Draft, frame and evidence matching; retained candidates.
//   5. Assignment run — One attempt from interpretation through proposal, evaluation and the decision.
//   6. Taste activity — The taste experiment run, its views and its start.
//   7. Starting work — Text, strength, region transfer and queued submissions.
//   8. Source, context and stop — Source changes, context installation and cancellation.
//   9. Input dispatch — Person-facing actions parsed and routed.
//   10. Host events — Host notifications applied to the current attempt.
//   11. Public controller — Client and host surfaces and disposal.
// Search for "── N." to jump. Readers that parse this file as text: none.

export function preserveScopedUndoReplyV1(before: CreativeAssignmentGraphV1, after: CreativeAssignmentGraphV1,
  resolve?: CreativeAssignmentCoordinatorOptionsV1['targetForSubjectBackgroundRegion']): boolean {
  return retainedReplyTargetV1(before, after, resolve) !== null;
}

// ── 1. Options and internal types ─────────────────────────────────────
export interface CreativeAssignmentCoordinatorOptionsV1 {
  readonly sessionId: string;
  readonly assignmentId: string;
  readonly source: CreativeAssignmentSourceV1 | null;
  readonly graph: CreativeAssignmentGraphV1 | null;
  readonly stages: CreativeAssignmentStagePortsV1;
  /** Redisplays a previously checked local branch during a failed replacement on the same source. */
  readonly restoreLocalDraft?: NonNullable<CreativeAssignmentStagePortsV1['showRetained']>;
  /**
   * CP2 §5: `coversRequest` reports whether the reviewed agreement already covers the material this
   * submission would send. It is optional so a host predating the signal keeps the earlier
   * behaviour, where uncovered material is refused at dispatch instead of reviewed again.
   */
  readonly coverage: CreativeAssignmentCoveragePortV1 & Readonly<{
    coversRequest?(request: CreativeAssignmentStageRequestV1): boolean;
  }>;
  /** Chosen by explicit host routing, never inferred from allowance or local failure. */
  readonly getOrigin?: (text: string, graph: CreativeAssignmentGraphV1) => CreativeAssignmentAttemptV1['origin'];
  readonly targetForSubjectBackgroundRegion?: (region: import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentRegionV1) => DraftScopeRegionTargetV1 | null;
  readonly isSubjectBackgroundFeatureless?: () => boolean; readonly isPhotoJpegBlocked?: () => boolean | null;
  /** True for a region the person marked themselves: only then may a reply speak of the object their words name. */
  readonly isMarkedObjectRegion?: (region: import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentRegionV1) => boolean;
  /** Whether centring or a floor shadow would have to wait for a flat photo, before anything is drafted on it. */
  readonly photoNeedsFlattening?: (graph: CreativeAssignmentGraphV1) => boolean;
  /** Why a clause of the latest request was left out of the draft, when a specific reason was recorded. */
  readonly reasonForSkippedClause?: (wording: string) => string | null;
  /**
   * `graph` with the looks a Keep left inside the photo that `like` changes, at the values they were kept with. Those
   * looks are in no graph until they are asked for again, so going back from there means going back to them.
   */
  readonly withKeptLooks?: (graph: CreativeAssignmentGraphV1, like: CreativeAssignmentGraphV1) => CreativeAssignmentGraphV1;
  readonly getSubjectBackgroundCapability?: () => SubjectBackgroundCapabilityV1 | undefined;
  /** Local prepared request only. Opens the exact host sharing review and sends nothing. */
  readonly onSharingNeeded?: (request: CreativeAssignmentStageRequestV1) => void;
  readonly renderRevision?: CreativeAssignmentStagePortsV1['render'];
  readonly proposeRevision?: CreativeAssignmentStagePortsV1['propose'];
  readonly hasDispatchedRevision?: (draft: CreativeAssignmentDraftV1, attempt: CreativeAssignmentAttemptV1) => Promise<boolean>;
  readonly now?: () => number;
  /** Supplies the live selection for non-editor hosts; null means no selection clips the draft. */
  readonly selectionContext?: () => Selection | null;
  readonly taste?: Readonly<{
    /** Explicit local native renderer, independent of the selected provider route. */
    render: CreativeAssignmentStagePortsV1['render'];
    screen: (decision: CreativeAssignmentDecisionV1, frames: readonly CreativeAssignmentFrameV1[], signal: AbortSignal) => Promise<'distinct' | 'no-difference' | 'unavailable'>;
  }>;
  /** Trusted CP06 admission; a model-authored or merely parsed graph is insufficient. */
  readonly admitRevision?: (request: CreativeAssignmentStageRequestV1 & Readonly<{ draft: CreativeAssignmentDraftV1; clauseId: string }>, signal: AbortSignal) => CreativeAssignmentRevisionAdmissionV1 | Promise<CreativeAssignmentRevisionAdmissionV1>;
  /**
   * CP02's displayed-preview channel, read only (R71). The host reports the settled progressive
   * preview it is actually showing, so the view can say `progressive-draft` instead of asserting a
   * checked draft it does not have. Reading it mints no frame, review or Keep authority: the
   * coordinator's own exact settlement remains the only thing that can report `exact-draft`.
   */
  readonly progressiveDisplay?: Readonly<{
    get(): Readonly<{ attemptId: string; branchId: string; graphDigest: string }> | null;
    subscribe(listener: () => void): () => void;
  }>;
}

type CreativeAssignmentRevisionAdmissionV1 = Readonly<{
  capability: 'admitted' | 'refused'; protection: 'compatible' | 'conflict' | 'unavailable';
}>;

type AssignmentContextSnapshotV1 = Readonly<{ manifest: ProjectContextManifestV1; material: ProjectContextMaterialV1 }> | null;

type DraftStep = CreativeAssignmentRestorableStepV1<CreativeAssignmentLayerProgramV1>;

const stepProgram = (graph: CreativeAssignmentGraphV1) => {
  const program = readCreativeAssignmentProgramV1(graph);
  if (!program) throw new TypeError('Unadmitted Ask step');
  return program;
};

/** The photo already carries kept edits (a Keep in this session, or the kept look it opened on). */
const hasKeptEdits = (graph: CreativeAssignmentGraphV1 | null) => graph !== null && (graph.operations.length > 0 || graph.regions.length > 0);

function mapDraftStep<From, To>(
  step: CreativeAssignmentRestorableStepV1<From>, convert: (snapshot: From) => To,
): CreativeAssignmentRestorableStepV1<To> {
  return Object.freeze({
    ...step, before: convert(step.before), reference: convert(step.reference), after: convert(step.after),
    basis: Object.freeze({ ...step.basis, before: convert(step.basis.before), after: convert(step.basis.after) }),
  });
}

/**
 * A run renders words, a strength change, an accepted area transfer, a demonstration, or the kept
 * edit put back as the draft after Ask undoes its Keep.
 */
type RunModeV1 = Readonly<{ kind: 'text' }> | Readonly<{ kind: 'strength'; percent: number; step?: DraftStep }> | Readonly<{ kind: 'demonstration' }> | Readonly<{ kind: 'region' }>
  | Readonly<{ kind: 'restore'; steps: readonly DraftStep[]; brief: CreativeAssignmentBriefV1 }>;
const TEXT_RUN: RunModeV1 = Object.freeze({ kind: 'text' });
/** Steps remembered for "less", "more" and "undo that"; older ones are forgotten, never undone. */
const DRAFT_STEP_LIMIT = 16;

/** What a run changes on the view before its draft is on the photo. */
type BeforeRunV1 = Readonly<Pick<CreativeAssignmentViewV1, 'brief' | 'reply'>>;

interface SelectionContext {
  readonly selection: Selection;
  readonly plane: Float32Array;
  readonly metadata: string;
}

interface RetainedCandidate {
  readonly attempt: CreativeAssignmentAttemptV1;
  readonly draft: CreativeAssignmentDraftV1;
  readonly frame: CreativeAssignmentFrameV1;
  readonly evidence: readonly CreativeAssignmentEvidenceV1[];
}

// ── 2. Coordinator state ──────────────────────────────────────────────
/**
 * Bounded assignment scheduler. Native publication stays outside these ports; explicit host
 * routing chooses model work, and a local refusal never changes that routing.
 */
export function createCreativeAssignmentCoordinatorV1(options: CreativeAssignmentCoordinatorOptionsV1): CreativeAssignmentControllerV1 {
  const source = parseCreativeAssignmentSourceV1(options.source);
  const graph = parseCreativeAssignmentGraphV1(options.graph);
  const initialAttempt = source && parseCreativeAssignmentAttemptV1({
    sessionId: options.sessionId, assignmentId: options.assignmentId, intentRevision: 0,
    workEpoch: 0, attemptId: `${options.sessionId}:0`, source, parentBranchId: null, origin: 'local',
  });
  const unbound = options.source === null && options.graph === null;
  if ((!unbound && (!source || !graph || !initialAttempt || graph.sourceDigest !== source.sourceDigest))
    || !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/.test(options.sessionId)
    || !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/.test(options.assignmentId)) {
    throw new Error('invalid-input');
  }
  let state = createAssignmentLifecycleV1({
    sessionId: options.sessionId, assignmentId: options.assignmentId, source, graph,
    involvement: 'collaborate', allowance: options.coverage.getSnapshot(), tasteAvailable: Boolean(options.taste && options.stages.showRetained),
  });
  const interruption = createAssignmentInterruptionV1();
  const listeners = new Set<() => void>();
  const retained = new Map<string, RetainedCandidate>();
  const draftSelections = new WeakMap<CreativeAssignmentDraftV1, ReadonlyMap<string, SelectionContext>>();
  const selectionContext = (): SelectionContext | null => {
    const document = useEditorStore.getState().document;
    const selection = options.selectionContext ? options.selectionContext()
      : document && document.id === state.view.source?.documentId ? document.selection : null;
    return selection ? { selection, plane: selection.data,
      metadata: JSON.stringify({ id: selection.id, width: selection.width, height: selection.height,
        bounds: selection.bounds, feather: selection.feather }) } : null;
  };
  let tasteActivity: TasteActivityV1 | null = null;
  let resumeTaste: ((answer: TasteAnswerV1 | 'done' | null) => void) | null = null;
  let tasteLease: Readonly<{ attempt: CreativeAssignmentAttemptV1; signal: AbortSignal }> | null = null;
  let resumeChoice: ((branchId: string | null) => void) | null = null;
  let resumeStage: ((resume: boolean) => void) | null = null;
  let publicationSourceChange: CreativeAssignmentSourceV1 | null | undefined;
  let publicationInvalidation: boolean | null = null;
  let selectedContext: AssignmentContextSnapshotV1 = null;
  let acceptedContext: AssignmentContextSnapshotV1 = null;
  let publicationContextChange: Extract<CreativeAssignmentHostEventV1, { type: 'context-installed' | 'context-invalidated' }> | null = null;
  let baselineGraph = graph;
  let keptBrief: Readonly<{ graph: CreativeAssignmentGraphV1; brief: CreativeAssignmentBriefV1 | null }> | null = null;
  /**
   * The photo Ask is drafting on already holds a Keep from this source session. Read apart from the baseline
   * graph, because a Keep that changes pixels (a crop, say) rebases the baseline to an empty graph. Cleared
   * only where the photo is admitted afresh (reconcile, an undone Keep); a Discard leaves the Keep in place.
   */
  let keptInSession = false;
  const withKeptLooks = options.withKeptLooks ?? ((graph: CreativeAssignmentGraphV1) => graph);
  const keptBeneath = () => keptInSession || hasKeptEdits(baselineGraph);
  let sourceAdmissionFresh = source !== null;
  let pendingDemonstration: CreativeAssignmentDemonstrationV1 | null = null;
  let lastDirectGraph: CreativeAssignmentGraphV1 | null = null;
  let lastDirectParent: string | null = null;
  let presentationDismissed = false;
  let attemptSerial = 0;
  /**
   * R71: what the coordinator itself last reported, kept apart from the host's preview so that
   * clearing the preview restores the coordinator's own truth rather than inventing a draft state.
   */
  let ownPresentation: CreativeAssignmentPresentationV1 = state.view.presentation;
  /**
   * CP1 §5 / R70: clauses the current submission inherited from an earlier one and did not
   * re-address. They stay listed with the unmet state they already had, and only explicit
   * withdrawal removes them, but they are not part of what this submission asked for.
   */
  let carriedUnmetClauseIds: ReadonlySet<string> = new Set<string>();
  /**
   * MAGIC1 L1: the changes requests made, newest last. The first `keptDepth` have been kept: "undo
   * that" never steps back past them (History owns a kept change), though "less" and "more" still
   * read the newest one, so after a Keep "a bit less" starts a new draft from the kept value.
   */
  let steps: DraftStep[] = [];
  let keptDepth = 0;
  let triedDirections: string[] = [];
  /**
   * "Undo that" refers to the newest Keep: no unkept step stands over it, and no Discard or new photo
   * has forgotten the conversation since. Ask's host then undoes the Keep through History.
   */
  let keptIsNewest = false;
  /**
   * What the newest Keep put on the photo, offered to Ask's host so that after it undoes the Keep the same edit
   * can come back as the draft. Only a Keep made over an empty baseline graph is offered: after the Undo the
   * photo is admitted afresh, and a graph is exact only against the photo it was drafted on. Whether an earlier
   * Keep (a crop, say, which empties the baseline again) sits beneath is the host's to read from History.
   */
  let undoableKeep: CreativeAssignmentRestorableKeepV1 | null = null;
  /** What an earlier visit kept on this photo; the interpreter consults it only while this visit has changed nothing. */
  let readEarlierKeep: (() => CreativeAssignmentEarlierKeepV1 | null) | null = null;
  const earlierKeep = (): CreativeAssignmentEarlierKeepV1 | null => {
    try { return readEarlierKeep?.() ?? null; } catch { return null; }
  };
  /** MAGIC1 L2: the newest strength asked for while other work ran; only the latest is ever rendered. */
  let pendingStrength: number | null = null;
  let pendingCropReposition: Extract<import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentOperationValueV1, { kind: 'crop' }> | null = null;
  let beforeRun: BeforeRunV1 | null = null;
  /** The person's sharing permission was given to the request in hand. */
  let approved = false;
  /** Set while a run's draft is on the photo but not yet settled: records it as the finished answer to its request. */
  let finishShown: (() => void) | null = null;
  /**
   * The work Stop cut short; null when nothing is waiting for Continue. `before` is null once the draft had reached the
   * photo: that draft is finished, so Continue has nothing to run again and new words build on it.
   */
  let interrupted: Readonly<{ before: BeforeRunV1 | null; approved: boolean }> | null = null;
  let keepStopped = false;
  let activeMode: RunModeV1 = TEXT_RUN;
  let lastMode: RunModeV1 = TEXT_RUN;
  /**
   * MAGIC1 L2 item 2: the prepared Keep review that stood when the current typed request began. A
   * request that changes nothing gives it back, so the draft on the photo stays keepable: the host
   * still holds that exact review for that exact frame and does not prepare one twice.
   */
  let reviewBeforeWork: Readonly<{ review: NonNullable<CreativeAssignmentViewV1['publicationReview']>; publication: CreativeAssignmentViewV1['publication'] }> | null = null;
  // ── 3. View updates and stage boundaries ───────────────────────────
  const sameAssignmentScope = (a: CreativeAssignmentFieldChangeV1['scope'], b: CreativeAssignmentFieldChangeV1['scope']): boolean =>
    a.kind === b.kind && (a.kind === 'whole-photo' || (b.kind === 'region' && a.regionId === b.regionId));
  const unkeptStep = (): DraftStep | null => steps.length > keptDepth ? steps[steps.length - 1]! : null;
  /** Where the newest change of look in the draft is, or -1. A later crop or straighten leaves that look, and its strength, in place. */
  const lookStepIndex = (): number => {
    for (let index = steps.length - 1; index >= keptDepth; index--) {
      const step = steps[index]!;
      if (creativeAssignmentStrengthChangesV1(step.before, step.reference).length === 0) continue;
      // A change taken back is no look: at a lower strength it would put part of that change back.
      return step.takesBack ? -1 : index;
    }
    return -1;
  };
  const strengthView = (): CreativeAssignmentViewV1['strength'] => {
    const index = lookStepIndex(), step = steps[index];
    if (!step) return null;
    if (index === steps.length - 1) return Object.freeze({ percent: step.percent });
    const described = describeCreativeAssignmentDraftReplyV1({ text: step.text, before: writeCreativeAssignmentGraphV1(step.before),
      after: writeCreativeAssignmentGraphV1(step.reference), targetForRegion: options.targetForSubjectBackgroundRegion, markedRegion: options.isMarkedObjectRegion });
    return Object.freeze({ percent: step.percent, earlierLook: described?.text ?? step.text });
  };
  function conversation(): CreativeAssignmentConversationV1 {
    const last = steps[steps.length - 1], unkept = unkeptStep();
    const first = steps.length > keptDepth ? steps[keptDepth]! : null;
    const snapshot = (step: DraftStep) => Object.freeze({
      before: writeCreativeAssignmentGraphV1(step.before), after: writeCreativeAssignmentGraphV1(step.after),
    });
    const steeringTrail = [];
    for (let index = steps.length - 1; index >= keptDepth; index--) {
      const step = steps[index]!;
      if (step.percent !== 100 || !readComparativeSteeringV1(step.text)) break;
      steeringTrail.unshift({ ...snapshot(step), text: step.text });
    }
    return Object.freeze({
      steeringTrail,
      lastChange: last ? Object.freeze({
        before: writeCreativeAssignmentGraphV1(last.basis.before), after: writeCreativeAssignmentGraphV1(last.basis.after), wordings: last.basis.wordings,
      }) : null,
      lastStep: unkept ? snapshot(unkept) : null,
      firstStep: first ? snapshot(first) : null,
      draftSteps: steps.slice(keptDepth).map(snapshot),
      baselineGraph: baselineGraph && state.graph ? withKeptLooks(baselineGraph, state.graph) : baselineGraph,
      triedDirections: Object.freeze([...triedDirections]),
      earlierKeep: last ? null : earlierKeep(),
    });
  }
  /** Drops the run in hand, and whatever Stop left for Continue: that request's parts and its answer go with it. */
  function forgetRun(): void {
    const stopped = interrupted;
    beforeRun = null; finishShown = null; interrupted = null;
    if (stopped?.before) write(stopped.before);
  }
  /** A draft already on the photo counts as finished when its run is cut short. */
  function finishShownDraft(): boolean {
    const finish = finishShown; finishShown = null;
    finish?.();
    return finish !== null;
  }
  /** Only Stop's own refusal goes when nothing was cut short: why an earlier request failed is still true. */
  const withoutCancelled = () => state.view.refusal === 'cancelled' ? { refusal: null } : {};
  /** The cut-short run has ended: stopped if Continue has something to go back to, at rest if not. */
  function settleStop(): void {
    if (state.view.execution !== 'stopping') return;
    update(interrupted ? { execution: 'stopped', announcement: announce('stopped') }
      : { execution: 'idle', ...withoutCancelled() });
  }
  function forgetSteps(): void { steps = []; keptDepth = 0; pendingStrength = null; pendingCropReposition = null; triedDirections = []; keptIsNewest = false; }

  const refused = (reason: CreativeAssignmentRefusalV1): CreativeAssignmentDispatchResultV1 => Object.freeze({ code: 'refused', reason });
  // Acknowledged installation refusals are a narrower closed set than dispatch refusals; the host
  // channel must not be able to hand a caller a reason outside the four the contract admits.
  const contextRefused = (reason: CreativeAssignmentContextInstallationRefusalV1): CreativeAssignmentContextInstallationResultV1 => Object.freeze({ code: 'refused', reason });
  const announce = (code: NonNullable<CreativeAssignmentViewV1['announcement']>['code']) =>
    Object.freeze({ id: `${state.view.sessionId}:${state.view.viewRevision + 1}`, code });
  /** Changes the state without telling anyone; only for a change the caller's next `update` completes. */
  function write(view: Partial<CreativeAssignmentViewV1>, internal: Partial<Omit<AssignmentLifecycleV1, 'view' | 'program'>> = {}): void {
    if (view.presentation !== undefined) ownPresentation = view.presentation;
    const { graph, ...lifecycle } = internal;
    const program = graph === undefined ? state.program : graph && readCreativeAssignmentProgramV1(graph);
    state = refreshAssignmentLifecycleV1({
      ...state, ...lifecycle, program, keptGraph: baselineGraph && state.view.currentDraft ? withKeptLooks(baselineGraph, state.view.currentDraft.graph) : baselineGraph,
      view: Object.freeze({ ...state.view, ...('refusal' in view || view.currentDraft === null ? { retainedDraftAfterRefusal: undefined } : {}), ...view, viewRevision: state.view.viewRevision + 1 }),
    });
  }
  function update(view: Partial<CreativeAssignmentViewV1>, internal: Partial<Omit<AssignmentLifecycleV1, 'view' | 'program'>> = {}): void {
    write(view, internal);
    // A listener may issue a new intent. No subsequent stage may rely on the pre-notification state.
    for (const listener of [...listeners]) { try { listener(); } catch { /* Presentation cannot prevent state settlement. */ } }
  }
  /**
   * R71: whether CP02's host preview — not a checked draft — is the thing on screen. The exact
   * frame is the flip: the same draft, displayed at exact quality, has stopped being a preview.
   * This mirrors the rule the Ask surface already applies, so the runtime view and the displayed
   * label cannot disagree about what a person is looking at.
   */
  function progressiveShown(): boolean {
    const shown = options.progressiveDisplay?.get() ?? null;
    if (shown === null || presentationDismissed) return false;
    const frame = state.view.displayedFrame;
    return !(frame !== null && frame.quality === 'exact'
      && frame.branchId === shown.branchId && frame.graphDigest === shown.graphDigest);
  }
  /** The host's preview never survives the coordinator's own next report of what it is showing. */
  function refreshProgressivePresentation(): void {
    if (state.disposed) return;
    const own = ownPresentation;
    const effective = progressiveShown() ? 'progressive-draft' : own;
    if (effective === state.view.presentation) return;
    update({ presentation: effective });
    // A listener may dismiss the preview or start new work while this notification runs. Restore
    // the coordinator's own presentation only if nothing newer replaced it, or clearing the host
    // preview would put a dismissed live document back to reporting a checked draft.
    if (ownPresentation === effective) ownPresentation = own;
  }
  /**
   * CP1 §5 / R70. A clause carried in from an earlier submission keeps its unmet state and stays
   * listed, but it is not part of what this submission asked for: it may not refuse the request,
   * raise its question, or demote the result to Partial. Explicit withdrawal remains the only way
   * to remove one. A clause the current submission re-addressed is no longer carried — the
   * interpreter replaced it, so what came back differs from what went in.
   */
  function carriedUnmetIds(carried: readonly CreativeAssignmentClauseV1[], interpreted: readonly CreativeAssignmentClauseV1[]): ReadonlySet<string> {
    const ids = new Set<string>();
    for (const clause of carried) {
      if (clause.support === 'executable' || clause.support === 'already-satisfied') continue;
      const now = interpreted.find((row) => row.clauseId === clause.clauseId);
      if (!now || canonicalStableJson(now, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1)
        !== canonicalStableJson(clause, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1)) continue;
      ids.add(clause.clauseId);
    }
    return ids;
  }
  /** The unresolved work this submission is actually answerable for; carried clauses are not it. */
  function unresolvedNow(unresolved: readonly string[]): readonly string[] {
    return Object.freeze(unresolved.filter((id) => !carriedUnmetClauseIds.has(id)));
  }
  function applyPendingMode(): void {
    const involvement = state.view.involvement;
    if (involvement.pending) update({ involvement: Object.freeze({ ...involvement, effective: involvement.pending, pending: null }) });
  }
  function syncAllowance(): void {
    update({ allowance: Object.freeze({ ...options.coverage.getSnapshot() }) });
  }
  function release(attempt: CreativeAssignmentAttemptV1): void {
    try { options.stages.release(attempt); } catch { /* Disposal errors never authorize a retry or publication. */ }
  }
  function discardUnkeptDraft(nextInput: AssignmentWorkInputV1 | null = null): void {
    // Discard restores the kept graph as a whole; step undo belongs to the conversation.
    forgetSteps();
    reviewBeforeWork = null; forgetRun();
    lastDirectGraph = null; lastDirectParent = null;
    for (const item of retained.values()) release(item.attempt);
    retained.clear();
    const clauses = keptBrief?.graph === baselineGraph ? [...(keptBrief?.brief?.clauses ?? [])] : [];
    const dismissingQuestion = state.view.decision?.kind === 'clarification' || state.view.decision?.kind === 'constraint';
    update({ presentation: 'live-document', currentDraft: null, retainedDrafts: [], displayedFrame: null,
      publication: state.view.publication === 'committed' ? 'committed' : 'none', publicationReview: null,
      decision: null, reply: null, strength: null, successor: nextInput ? state.view.successor : null,
      ...(dismissingQuestion || state.view.execution === 'stopped' ? { execution: 'idle' as const, refusal: null, announcement: announce('idle') } : {}),
      brief: state.view.brief ? Object.freeze({ ...state.view.brief, clauses: Object.freeze(clauses) }) : null,
      inputContext: state.view.source ? Object.freeze({ ...context(), parentBranchId: null, decisionId: null }) : null,
    }, { graph: baselineGraph, pendingInput: nextInput, lastInput: null });
  }
  function dismiss(): void {
    presentationDismissed = true;
    options.stages.dismissPreview();
    // An in-flight Keep must settle against its exact draft, even if its preview is hidden.
    if (state.publicationAttempt) update({ presentation: 'live-document', ...withdrawAssignmentPublicationReviewV1(state.view.publication) });
    else discardUnkeptDraft();
  }
  function current(attempt: CreativeAssignmentAttemptV1): boolean {
    return !state.disposed && state.workEpoch === attempt.workEpoch
      && state.view.sourceStatus === 'current' && state.view.source !== null
      && assignmentSourcesMatchV1(state.view.source, attempt.source)
      && state.contextCurrent && state.view.publication !== 'uncertain' && interruption.isCurrent(attempt);
  }
  function context() {
    return Object.freeze({ sourceDigest: state.view.source!.sourceDigest, intentRevision: state.intentRevision,
      workEpoch: state.workEpoch, parentBranchId: state.view.currentDraft?.branchId ?? null,
      decisionId: state.view.decision?.decisionId ?? null });
  }
  async function boundary(attempt: CreativeAssignmentAttemptV1): Promise<boolean> {
    if (!current(attempt)) return false;
    applyPendingMode();
    if (!current(attempt)) return false;
    if (state.view.execution === 'pause-requested') {
      const resumed = new Promise<boolean>((resolve) => { resumeStage = resolve; });
      update({ execution: 'paused', announcement: announce('paused') });
      if (!current(attempt)) { resumeStage?.(false); resumeStage = null; }
      if (!await resumed) return false;
    }
    return current(attempt);
  }
  function restoredReview(): Partial<CreativeAssignmentViewV1> {
    const held = reviewBeforeWork; reviewBeforeWork = null;
    const draft = state.view.currentDraft, frame = state.view.displayedFrame, live = state.view.source;
    return held && draft && frame && live && state.view.presentation === 'exact-draft'
      && held.review.branchId === draft.branchId && held.review.graphDigest === draft.graphDigest && held.review.finalFrameId === frame.frameId
      && assignmentSourcesMatchV1(held.review.source, live) ? { publicationReview: held.review, publication: held.publication } : {};
  }
  function stageRefused(reason: CreativeAssignmentRefusalV1): void {
    const rendered = state.view.execution === 'rendering' || state.view.execution === 'evaluating';
    const sourceInvalid = reason === 'stale-source' || reason === 'ownership-changed';
    if (rendered || sourceInvalid) { reviewBeforeWork = null; options.stages.dismissPreview(); }
    if (sourceInvalid) { sourceAdmissionFresh = false; options.coverage.revoke(); }
    update({ execution: 'idle', decision: null, refusal: reason,
      ...(rendered || sourceInvalid ? { presentation: 'live-document' as const, displayedFrame: null,
        ...withdrawAssignmentPublicationReviewV1(state.view.publication) } : restoredReview()),
      ...(sourceInvalid ? { sourceStatus: 'changed' as const, allowance: options.coverage.getSnapshot() } : {}),
      announcement: announce(reason === 'stale-source' ? 'source-changed' : 'idle') });
  }
  /**
   * MAGIC1 L2 item 2: a typed request that changes nothing — none of it could be done, or what was
   * understood would not move the draft — is answered with a reply hint and is otherwise a no-op. The
   * draft stays on the photo with its Keep review, nothing is rendered and no decision is raised.
   * `refusal` still carries the reason ('needs-target' offers Mark Area, 'unsupported' the engine).
   */
  function answerWithoutChange(
    reply: NonNullable<CreativeAssignmentViewV1['reply']>,
    reason: CreativeAssignmentRefusalV1 | null,
    restoreBrief?: CreativeAssignmentBriefV1 | null,
  ): void {
    update({
      execution: 'idle', decision: null, refusal: reason, reply, ...restoredReview(),
      ...(restoreBrief !== undefined ? { brief: restoreBrief } : {}),
      announcement: announce('idle'),
    });
  }
  function covered(attempt: CreativeAssignmentAttemptV1, stage: 'interpret' | 'propose' | 'evaluate'): boolean {
    if (attempt.origin === 'local') return true;
    const admission = options.coverage.admit(attempt, stage);
    syncAllowance();
    if (admission.code === 'refused') { stageRefused(admission.reason); return false; }
    return !state.disposed && state.workEpoch === attempt.workEpoch && state.view.sourceStatus === 'current';
  }
  /**
   * CP2 §5: an admitted attempt whose words, clauses or treatments the reviewed agreement never
   * selected is not covered work. Reported before any request is prepared, so the person sees a
   * revised sharing review rather than a refusal for a review they were never offered.
   */
  function coverageGap(request: CreativeAssignmentStageRequestV1): boolean {
    if (request.attempt.origin === 'local' || !options.coverage.coversRequest) return false;
    try { return options.coverage.coversRequest(request) !== true; } catch { return true; }
  }
  async function sharingBoundary(request: CreativeAssignmentStageRequestV1): Promise<boolean> {
    if (request.attempt.origin === 'local') return current(request.attempt);
    const admitted = options.coverage.admit(request.attempt, 'propose');
    syncAllowance();
    if (!current(request.attempt)) return false;
    const gap = admitted.code === 'admitted' && coverageGap(request);
    if (admitted.code === 'admitted' && !gap) return true;
    // A revised review keeps the spent counters and the earlier reviewed scope; only the selected
    // material changes, and approving it renews no allowance.
    const reason: CreativeAssignmentRefusalV1 = admitted.code === 'refused' ? admitted.reason : 'permission-required';
    if (reason !== 'permission-required' || !options.onSharingNeeded) { stageRefused(reason); return false; }
    const decision: CreativeAssignmentDecisionV1 = Object.freeze({ decisionId: `${request.attempt.attemptId}:sharing`, kind: 'permission',
      attempt: request.attempt, branchIds: Object.freeze([]), clauseIds: Object.freeze(request.brief.clauses.map((clause) => clause.clauseId)),
      delegatedResolutionAllowed: false });
    const continuation = new Promise<boolean>((resolve) => { resumeStage = resolve; });
    update({ execution: 'awaiting-choice', decision, publicationReview: null, refusal: 'permission-required',
      inputContext: Object.freeze({ ...context(), decisionId: decision.decisionId }), announcement: announce('choice-required') });
    if (!current(request.attempt)) { resumeStage?.(false); resumeStage = null; return false; }
    options.onSharingNeeded(Object.freeze({ ...request }));
    if (!await continuation || !await boundary(request.attempt)) return false;
    if (!covered(request.attempt, 'propose') || !current(request.attempt)) return false;
    if (!coverageGap(request)) return true;
    stageRefused('permission-required'); return false;
  }
  // ── 4. Candidate matching and retention ────────────────────────────
  function candidateMatches(attempt: CreativeAssignmentAttemptV1, draft: CreativeAssignmentDraftV1): boolean {
    return draft.assignmentId === attempt.assignmentId && draft.intentRevision === attempt.intentRevision
      && draft.parentBranchId === attempt.parentBranchId && draft.sourceDigest === state.graph?.sourceDigest
      && draft.graph.sourceDigest === state.graph?.sourceDigest
      // ADR 0099: the native ranges are for what a person types on the device. A model-backed draft
      // is held to CP2 § 2 for every value it proposes; only values carried in unchanged are exempt.
      && (attempt.origin !== 'model' || !!state.graph && creativeAssignmentGraphWithinCp2BoundsV1(draft.graph, state.graph));
  }
  function frameMatches(attempt: CreativeAssignmentAttemptV1, draft: CreativeAssignmentDraftV1, frame: CreativeAssignmentFrameV1): boolean {
    return frame.quality === 'exact' && frame.branchId === draft.branchId && frame.graphDigest === draft.graphDigest
      && assignmentAttemptsMatchV1(attempt, frame.attempt);
  }
  function evidenceMatches(draft: CreativeAssignmentDraftV1, frame: CreativeAssignmentFrameV1, evidence: readonly CreativeAssignmentEvidenceV1[]): boolean {
    return evidence.length > 0 && evidence.every((item) => item.binding.branchId === draft.branchId
      && item.binding.frameId === frame.frameId && item.binding.graphDigest === draft.graphDigest
      && item.binding.quality === 'exact' && item.binding.renderGeneration === frame.renderGeneration
      && assignmentAttemptsMatchV1(item.binding.attempt, frame.attempt)
      && item.binding.contextManifestDigest === (state.view.brief?.context?.manifestDigest ?? null))
      && evidence.some((item) => item.channel === 'mechanical' && item.status === 'proven'
        && (item.kind === 'whole-photo-exact' || item.kind === 'preserve-complement' || frame.attempt.origin === 'local' && item.kind === 'native-operations'))
      && !evidence.some((item) => item.channel === 'mechanical' && item.status !== 'proven')
      && (!draft.graph.protection || evidence.some((item) => item.channel === 'mechanical' && item.kind === 'protected-reference' && item.status === 'proven'));
  }
  function retain(candidate: RetainedCandidate): void {
    retained.set(candidate.draft.branchId, candidate);
    while (retained.size > 3) {
      const oldest = [...retained.values()].find((item) => item.draft.branchId !== state.view.currentDraft?.branchId
        && item.draft.branchId !== candidate.draft.branchId);
      if (!oldest) break;
      retained.delete(oldest.draft.branchId);
      release(oldest.attempt);
    }
  }
  function markFavorite(candidate: RetainedCandidate, decisionId: string): RetainedCandidate {
    // Explicit branch preference is assignment-local evidence, never a verdict for every clause.
    for (const [branchId, item] of retained) retained.set(branchId, Object.freeze({ ...item,
      evidence: Object.freeze(item.evidence.filter((row) => !(row.channel === 'human' && row.kind === 'selected' && row.clauseIds.length === 0))) }));
    const human = parseCreativeAssignmentEvidenceV1({ evidenceId: `human-${state.view.viewRevision}`, channel: 'human',
      decisionId, kind: 'selected', scope: 'assignment', clauseIds: [], binding: { attempt: candidate.attempt,
        branchId: candidate.draft.branchId, graphDigest: candidate.draft.graphDigest, frameId: candidate.frame.frameId,
        renderGeneration: candidate.frame.renderGeneration, quality: 'exact', contextManifestDigest: state.view.brief?.context?.manifestDigest ?? null } });
    const selected = Object.freeze({ ...candidate, evidence: Object.freeze([
      ...candidate.evidence.filter((row) => !(row.channel === 'human' && row.kind === 'selected' && row.clauseIds.length === 0)), ...human ? [human] : [],
    ]) });
    retained.set(candidate.draft.branchId, selected);
    return selected;
  }
  async function showRetained(candidate: RetainedCandidate, signal: AbortSignal, replacement?: CreativeAssignmentAttemptV1): Promise<RetainedCandidate | null> {
    const show = replacement ? options.restoreLocalDraft ?? options.stages.showRetained : options.stages.showRetained;
    if (!show || !state.view.brief) return null;
    const workEpoch = replacement?.workEpoch ?? candidate.attempt.workEpoch;
    const result = await show({ attempt: candidate.attempt, brief: state.view.brief,
      graph: candidate.draft.graph, currentDraft: state.view.currentDraft, scope: state.view.scope, subjectBackgroundCapability: options.getSubjectBackgroundCapability?.(), contextMaterial: acceptedContext?.material ?? null,
      draft: candidate.draft, frame: candidate.frame }, signal);
    if (signal.aborted || state.disposed || state.workEpoch !== workEpoch
      || state.view.sourceStatus !== 'current' || !state.view.source
      || !assignmentSourcesMatchV1(candidate.attempt.source, state.view.source) || result.code === 'refused') return null;
    const draft = await verifyCreativeAssignmentDraftV1(result.draft);
    const frame = parseCreativeAssignmentFrameV1(result.frame);
    const evidence = result.evidence.map(parseCreativeAssignmentEvidenceV1);
    if (signal.aborted || state.workEpoch !== workEpoch || !draft || !frame
      || draft.branchId !== candidate.draft.branchId || draft.graphDigest !== candidate.draft.graphDigest
      || !frameMatches(candidate.attempt, draft, frame) || evidence.some((item) => item === null)
      || !evidenceMatches(draft, frame, evidence as CreativeAssignmentEvidenceV1[])) return null;
    // A reminted frame needs a fresh semantic review; never retarget old observations to it.
    const sameFrame = frame.frameId === candidate.frame.frameId && frame.renderGeneration === candidate.frame.renderGeneration;
    const restored = Object.freeze({ ...candidate, draft, frame, evidence: Object.freeze([
      ...evidence as CreativeAssignmentEvidenceV1[], ...sameFrame ? candidate.evidence.filter((item) => item.channel !== 'mechanical') : [],
    ]) });
    retained.set(draft.branchId, restored);
    return restored;
  }
  async function selectRetained(candidate: RetainedCandidate): Promise<void> {
    const signal = interruption.begin(candidate.attempt);
    if (!signal) return;
    update({ execution: 'rendering', publicationReview: null, decision: null, announcement: announce('working') });
    try {
      if (!current(candidate.attempt)) return;
      const shown = await showRetained(candidate, signal);
      if (!await boundary(candidate.attempt)) return;
      if (!shown) { stageRefused('stale-frame'); return; }
      const completeness = state.view.brief && projectCreativeAssignmentCompletenessV1(state.view.brief,
        projectCreativeAssignmentEvidenceV1({ ...shown, currentAttempt: candidate.attempt,
          contextManifestDigest: state.view.brief.context?.manifestDigest ?? null }));
      update({ currentDraft: shown.draft, displayedFrame: shown.frame, execution: 'idle',
        brief: state.view.brief && completeness ? Object.freeze({ ...state.view.brief,
          clauses: Object.freeze(state.view.brief.clauses.map((clause) => Object.freeze({ ...clause,
            assessment: completeness.clauses.find((row) => row.clauseId === clause.clauseId)!.assessment }))) }) : state.view.brief,
        presentation: presentationDismissed ? 'live-document' : 'exact-draft', publication: 'none',
        inputContext: Object.freeze({ ...context(), parentBranchId: shown.draft.branchId, decisionId: null }),
        announcement: announce(completeness?.status === 'partial'
          && unresolvedNow(completeness.unresolvedRequiredClauseIds).length > 0 ? 'partial' : 'draft-ready') },
      { graph: shown.draft.graph });
      if (presentationDismissed && current(candidate.attempt)) options.stages.dismissPreview();
    } catch { if (current(candidate.attempt)) stageRefused('proof-unavailable'); }
    finally { if (interruption.settle(candidate.attempt)) settleStop(); drain(); }
  }
  // ── 5. Assignment run ──────────────────────────────────────────────
  async function run(input: AssignmentWorkInputV1, attempt: CreativeAssignmentAttemptV1, signal: AbortSignal, directGraph: CreativeAssignmentGraphV1 | null, contextSnapshot: AssignmentContextSnapshotV1, mode: RunModeV1 = TEXT_RUN, liveSelection: SelectionContext | null = null, incumbentView: CreativeAssignmentViewV1 | null = null): Promise<void> {
    let backReferenced = false;
    if (mode.kind === 'text' && !directGraph && attempt.origin === 'local') {
      const asked = resolveAskBackReference(input.text, steps.map(step => step.text).reverse(), { unkeptCount: steps.length - keptDepth });
      if (asked !== input.text) { input = { ...input, text: asked }; backReferenced = true; }
    }
    const parentSelections = state.view.currentDraft && draftSelections.get(state.view.currentDraft);
    const workAttempts: CreativeAssignmentAttemptV1[] = [attempt];
    let keptResources = false;
    const incumbent = incumbentView?.currentDraft && retained.get(incumbentView.currentDraft.branchId);
    const recovery: { restored: { shown: RetainedCandidate; reason: CreativeAssignmentRefusalV1 } | null } = { restored: null };
    async function refuseReplacement(reason: CreativeAssignmentRefusalV1): Promise<void> {
      if (!current(attempt)) return;
      if (!incumbentView || !incumbent || presentationDismissed
        || reason === 'stale-source' || reason === 'ownership-changed' || reason === 'stale-context'
        || reason === 'recovery-required' || reason === 'cancelled') {
        stageRefused(reason); return;
      }
      let shown: RetainedCandidate | null = null;
      try { shown = await showRetained(incumbent, signal, attempt); } catch { /* Restoration must prove the same draft again. */ }
      if (!await boundary(attempt) || presentationDismissed) return;
      if (!shown) { stageRefused(reason); return; }
      for (const candidate of retained.values()) {
        if (workAttempts.includes(candidate.attempt)) retained.delete(candidate.draft.branchId);
      }
      recovery.restored = { shown, reason };
    }
    try {
      if (!state.graph) return;
      const startGraph = state.graph;
      // MAGIC1 L1: what "less", "more" and "undo that" refer to, read once as this submission starts.
      const talk = mode.kind === 'text' ? conversation() : null;
      if (contextSnapshot && !await verifyProjectContextMaterialV1(contextSnapshot.material, contextSnapshot.manifest)) {
        if (current(attempt)) stageRefused('stale-context');
        return;
      }
      if (!current(attempt)) return;
      // CP1 §5: an unmet clause stays listed across submissions, so this submission's brief starts
      // from the ones already there. R70 keeps track of which those were: they are what the person
      // still wants, not what they just asked for.
      const carriedClauses = state.view.brief?.clauses ?? [];
      const initialBrief: CreativeAssignmentBriefV1 = Object.freeze({ version: 'creative-assignment-v1',
        assignmentId: attempt.assignmentId, originalText: state.view.brief?.originalText ?? input.text, intentRevision: attempt.intentRevision,
        clauses: carriedClauses, context: contextSnapshot?.manifest ?? null,
        involvement: state.view.involvement.effective });
      // CP1 §5: `originalText` stays the assignment's first request. The words this submission is
      // actually making travel beside it, so a correction is never sent as the original instruction.
      let request: CreativeAssignmentStageRequestV1 & Readonly<{ text: string; carriedUnmetClauseIds?: readonly string[]; submittedClauseIds?: readonly string[]; conversation?: CreativeAssignmentConversationV1 | null }> = { attempt, brief: initialBrief, graph: state.graph,
        currentDraft: state.view.currentDraft, scope: state.view.scope, subjectBackgroundCapability: options.getSubjectBackgroundCapability?.(), contextMaterial: contextSnapshot?.material ?? null, text: input.text,
        ...talk ? { conversation: talk } : {} };
      if (!await boundary(attempt)) return;
      const observed = await options.stages.observe(request, signal);
      if (!await boundary(attempt)) return;
      if (observed.code === 'refused') { stageRefused(observed.reason); return; }
      const observedSource = parseCreativeAssignmentSourceV1(observed.source);
      if (!observedSource || !assignmentSourcesMatchV1(observedSource, attempt.source)) {
        sourceChanged(observedSource); return;
      }
      if (talk && attempt.origin === 'local' && !directGraph && isCreativeAssignmentInspectionQuestionV1(input.text)) {
        answerWithoutChange(describeCreativeAssignmentInspectionV1(baselineGraph, startGraph, options.targetForSubjectBackgroundRegion), null);
        return;
      }
      const previousBrief = state.view.brief;
      update({ execution: 'interpreting' });
      if (!current(attempt)) return;
      const prunedCompound = backReferenced && !directGraph && attempt.origin === 'local' && unkeptStep()
        ? pruneCompoundDraftStepV1(input.text, writeCreativeAssignmentGraphV1(unkeptStep()!.before), startGraph, initialBrief) : null;
      const interpreted = interpretDirectDraftV1(directGraph, prunedCompound, initialBrief) ?? await options.stages.interpret(request, signal);
      if (!await boundary(attempt)) return;
      if (interpreted.code === 'refused') {
        if (interpreted.reason === 'clause-budget' && talk && attempt.origin === 'local') {
          const priorText = state.view.currentDraft !== null && state.view.reply?.kind === 'draft' ? state.view.reply.text : null;
          answerWithoutChange(describeCreativeAssignmentClauseBudgetHintV1(priorText), 'clause-budget');
          return;
        }
        if (incumbent) await refuseReplacement(interpreted.reason); else stageRefused(interpreted.reason);
        return;
      }
      const clauseBudgetOverflow = creativeAssignmentClauseBudgetOverflowV1(interpreted);
      const brief = parseCreativeAssignmentBriefV1(interpreted.brief);
      const interpretedGraph = parseCreativeAssignmentGraphV1(interpreted.graph);
      if (!brief || !interpretedGraph || brief.assignmentId !== attempt.assignmentId
        || attempt.origin === 'model' && !creativeAssignmentGraphWithinCp2BoundsV1(interpretedGraph, request.graph)
        || brief.intentRevision !== attempt.intentRevision || interpretedGraph.sourceDigest !== request.graph.sourceDigest
        || canonicalStableJson(brief.context, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1) !== canonicalStableJson(contextSnapshot?.manifest ?? null, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1)) {
        stageRefused('invalid-input'); return;
      }
      retainCreativeAssignmentProgramV1(interpreted.graph, interpretedGraph);
      request = { ...request, brief, graph: interpretedGraph };
      carriedUnmetClauseIds = carriedUnmetIds(carriedClauses, brief.clauses);
      // What this submission is answerable for. When it produced nothing the carried clauses can be
      // told apart from — an exact repeat of the same unmet wording — the whole brief decides, as
      // before: an indistinguishable submission may not be given a weaker gate than it had.
      const submitted = brief.clauses.filter((clause) => !carriedUnmetClauseIds.has(clause.clauseId));
      const decidingBrief = submitted.length > 0 ? Object.freeze({ ...brief, clauses: Object.freeze(submitted) }) : brief;
      if (submitted.length === 0) carriedUnmetClauseIds = new Set<string>();
      // R109: a dispatched request and its semantic review are about this submission's work too, and
      // a stage cannot tell a carried clause from a current one by reading the brief — both are
      // listed, both unmet, identical in shape. So the very set decided here travels beside this
      // submission's words rather than being re-derived downstream, and the clauses that go out and
      // the clauses a review may settle are the ones this submission is answerable for.
      // R112: which clauses those are is decided where the eight-clause budget is spent, so the
      // interpretation states them and this request carries the statement on unchanged. A request
      // that already carries one keeps it; an interpretation that states none — the demonstration
      // route builds its own — falls back to the subtraction above, which is what it had before.
      request = { ...request, carriedUnmetClauseIds: Object.freeze([...carriedUnmetClauseIds]),
        submittedClauseIds: request.submittedClauseIds
          ?? creativeAssignmentSubmittedClauseIdsV1(interpreted)
          ?? Object.freeze(decidingBrief.clauses.map((clause) => clause.clauseId)) };
      // MAGIC1 L5: when this submission asked for nothing the draft can do, Ask says what to ask
      // instead. Decided here, from this submission's own clauses, before any later stage refuses.
      const ownIds = new Set(request.submittedClauseIds);
      const ownClauses = brief.clauses.filter((clause) => ownIds.has(clause.clauseId));
      const ownExecutable = ownClauses.filter((clause) => clause.support === 'executable');
      const hint = talk && ownExecutable.length === 0 ? describeCreativeAssignmentHintV1({ conversation: talk, requestText: input.text,
        unserved: ownClauses.map((clause) => ({ wording: clause.wording, support: clause.support, operation: clause.operation, scope: clause.scope })) }) : null;
      // A strength draft's clause values are published with the draft they describe, never before:
      // a strength superseded mid-render must not leave the brief describing a graph that never landed.
      update({ ...mode.kind === 'strength' ? {} : { brief }, execution: 'proposing', ...talk ? { reply: hint } : {} });
      if (!current(attempt)) return;
      // A follow-up with nothing to refer to, a look Ask cannot draft, words it cannot read: when Ask
      // has its own answer, the draft on screen stays as it is — no re-render of an unchanged graph and
      // no "no change" question standing in front of Keep.
      const unmet = ownClauses.find((clause) => clause.support === 'needs-clarification' || clause.support === 'needs-target');
      const unmetReason = unmet ? unmet.support as 'needs-clarification' | 'needs-target' : 'unsupported';
      const alreadySatisfiedReply = attempt.origin === 'local' && ownClauses.length > 0
        && ownClauses.every(clause => clause.support === 'already-satisfied' && describeAlreadySatisfiedReplyV1(clause.wording) !== null)
        && canonicalStableJson(interpretedGraph, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1) === canonicalStableJson(startGraph, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1)
        ? describeAlreadySatisfiedReplyV1(input.text, ownClauses[0]!.scope)
          ?? describeAlreadySatisfiedReplyV1(ownClauses[0]!.wording, ownClauses[0]!.scope) : null;
      if (alreadySatisfiedReply) {
        answerWithoutChange(alreadySatisfiedReply, null, state.view.currentDraft ? previousBrief : undefined); return;
      }
      // Words nobody understood leave the brief as it was; an undo of what is not there was understood, and the brief says it was not done.
      const restorePreviousBrief = readSteeringFollowUpPhraseV1(input.text) !== null || creativeAssignmentFollowUpV1(input.text) !== null
        || creativeAssignmentContextualFollowUpV1(input.text, request) !== null || readDraftScopeFollowUpV1(input.text, attempt.origin) !== null
        || state.view.currentDraft !== null && ownExecutable.length === 0 && unmetReason === 'unsupported' && !ownClauses.some(clause => /^undo\b/iu.test(clause.wording));
      if (hint) {
        answerWithoutChange(hint, unmetReason, restorePreviousBrief ? previousBrief : undefined);
        return;
      }
      // MAGIC1 L2 items 2 and 4: on the device, a typed request that leaves the graph exactly as it was
      // never reaches propose, where re-rendering the unchanged draft raised a "no change" decision in
      // front of Keep. Either none of it could be done, or what was understood would not move the draft
      // ("more" at the edge of its range). Model-routed work keeps its own question stage.
      if (talk && attempt.origin === 'local' && !directGraph && ownClauses.length > 0
        && canonicalStableJson(interpretedGraph, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1) === canonicalStableJson(startGraph, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1)) {
        if (ownExecutable.length === 0) answerWithoutChange(describeCreativeAssignmentFallbackHintV1(ownClauses), unmetReason, restorePreviousBrief ? previousBrief : undefined);
        else answerWithoutChange(describeCreativeAssignmentUnchangedHintV1(ownExecutable.flatMap((clause) => clause.operation ? [clause.operation] : [])), null, previousBrief);
        return;
      }
      const contextConflicts = creativeAssignmentContextConflictClauseIdsV1(decidingBrief);
      if (contextConflicts.length > 0) {
        const decision: CreativeAssignmentDecisionV1 = Object.freeze({ decisionId: `${attempt.attemptId}:context-conflict`, kind: 'constraint',
          attempt, branchIds: Object.freeze([]), clauseIds: contextConflicts, delegatedResolutionAllowed: false });
        update({ decision, execution: 'awaiting-choice', publicationReview: null,
          inputContext: Object.freeze({ ...context(), decisionId: decision.decisionId }), announcement: announce('choice-required') });
        return;
      }
      const unserved = assignmentUnservedBriefRefusalV1(decidingBrief);
      if (unserved) { stageRefused(unserved); return; }
      if (!await sharingBoundary(request)) return;
      approved = attempt.origin === 'model';
      const directDraft = directGraph ? await createCreativeAssignmentDraftV1({ assignmentId: attempt.assignmentId,
        branchId: `${attempt.attemptId}:${mode.kind === 'strength' ? 'strength' : 'demonstrated'}`, parentBranchId: attempt.parentBranchId, intentRevision: attempt.intentRevision, graph: directGraph }) : null;
      if (!await boundary(attempt)) return;
      if (directGraph && !directDraft) { stageRefused('invalid-input'); return; }
      const proposed = directDraft ? { code: 'proposed' as const, drafts: [directDraft] } : await options.stages.propose(request, signal);
      if (!await boundary(attempt)) return;
      if (proposed.code === 'refused') {
        if (incumbent) await refuseReplacement(proposed.reason); else stageRefused(proposed.reason);
        return;
      }
      // A stage owes one draft, or two with a revision; any other count is a broken plan, not a full draft.
      if (proposed.drafts.length < 1 || proposed.drafts.length > 2) { stageRefused(recordCreativeAssignmentRefusalV1('draft-proposal', 'invalid-plan')); return; }
      // MAGIC1 L1/L2/L5: record what this unit of work changed, and describe it.
      const recordDraft = (settled: CreativeAssignmentDraftV1): CreativeAssignmentViewV1['reply'] => {
        let reply = state.view.reply;
        let scopedUndo = false;
        const settledGraph = settled.graph;
        const beforeGraph = withKeptLooks(startGraph, settledGraph);
        const selections = new Map<string, SelectionContext>();
        for (const operation of settledGraph.operations) {
          if (operation.scope.kind !== 'whole-photo') continue;
          const key = JSON.stringify(operation);
          const previous = parentSelections?.get(key);
          if (previous) selections.set(key, previous);
          else if (liveSelection && !startGraph.operations.some(item => JSON.stringify(item) === key)) selections.set(key, liveSelection);
        }
        draftSelections.set(settled, selections);
        if (mode.kind === 'text' && talk && ownExecutable.length > 0) {
          const followKind = creativeAssignmentContextualFollowUpV1(input.text, request)?.kind;
          if (followKind === 'undo' && steps.length > keptDepth) {
            const undone = steps.pop()!;
            scopedUndo = preserveScopedUndoReplyV1(writeCreativeAssignmentGraphV1(undone.after), settledGraph, options.targetForSubjectBackgroundRegion);
            reply = describeCreativeAssignmentDraftReplyV1({ text: undone.text, before: writeCreativeAssignmentGraphV1(undone.after), after: settledGraph, undone: true, targetForRegion: options.targetForSubjectBackgroundRegion, markedRegion: options.isMarkedObjectRegion });
          } else if (followKind === 'first' && steps.length > keptDepth) {
            const first = steps[keptDepth]!;
            steps.splice(keptDepth + 1);
            reply = describeCreativeAssignmentDraftReplyV1({ text: first.text, before: writeCreativeAssignmentGraphV1(first.before), after: settledGraph, targetForRegion: options.targetForSubjectBackgroundRegion, markedRegion: options.isMarkedObjectRegion });
          } else if (followKind === 'reset') {
            steps.splice(keptDepth);
            reply = describeCreativeAssignmentBackToPhotoReplyV1({ kept: keptBeneath() });
          } else if (attempt.origin === 'local' && isCreativeAssignmentExplorationRequestV1(input.text)) {
            const dir = ownExecutable[0]?.wording ?? input.text;
            if (!triedDirections.includes(dir)) triedDirections.push(dir);
            const base = baselineGraph ? withKeptLooks(baselineGraph, settledGraph) : beforeGraph;
            const wordings = Object.freeze([...new Set(ownExecutable.map((clause) => clause.wording))]);
            steps.push(mapDraftStep({ basis: Object.freeze({ before: base, after: settledGraph, wordings }), before: beforeGraph, reference: settledGraph, after: settledGraph, percent: 100, text: dir }, stepProgram));
            if (steps.length > DRAFT_STEP_LIMIT) { steps.shift(); keptDepth = Math.max(0, keptDepth - 1); }
            reply = describeCreativeAssignmentDraftReplyV1({ text: dir, before: base, after: settledGraph, targetForRegion: options.targetForSubjectBackgroundRegion, markedRegion: options.isMarkedObjectRegion });
          } else if (attempt.origin === 'local' && readDraftScopeFollowUpV1(input.text, 'local') !== null) {
            const photo = withKeptLooks(baselineGraph ?? { ...startGraph, operations: [], regions: [], protection: null }, settledGraph);
            // Looks that stayed where they were are not part of what this follow-up moved.
            const stayed = beforeGraph.operations.filter(operation => !photo.operations.some(item => item.instanceId === operation.instanceId)
              && settledGraph.operations.some(item => JSON.stringify(item) === JSON.stringify(operation)));
            const base = stayed.length > 0 && stayed.length < settledGraph.operations.length
              ? { ...settledGraph, operations: settledGraph.operations.filter(operation => stayed.some(item => item.instanceId === operation.instanceId)
                || photo.operations.some(item => item.instanceId === operation.instanceId)) } : photo;
            const priorText = unkeptStep()?.text ?? input.text;
            const wordings = Object.freeze([priorText]);
            steps.push(mapDraftStep({ basis: Object.freeze({ before: base, after: settledGraph, wordings }), before: beforeGraph, reference: settledGraph, after: settledGraph, percent: 100, text: input.text }, stepProgram));
            if (steps.length > DRAFT_STEP_LIMIT) { steps.shift(); keptDepth = Math.max(0, keptDepth - 1); }
            reply = describeCreativeAssignmentDraftReplyV1({ text: priorText, before: base, after: settledGraph, targetForRegion: options.targetForSubjectBackgroundRegion, markedRegion: options.isMarkedObjectRegion });
          } else if (prunedCompound && steps.length > keptDepth) {
            const described = describePrunedCompoundStepV1({ pruned: prunedCompound, resolvedText: input.text, beforeGraph, settledGraph, targetForRegion: options.targetForSubjectBackgroundRegion, markedRegion: options.isMarkedObjectRegion });
            steps[steps.length - 1] = mapDraftStep({ basis: Object.freeze({ before: described.basisBefore, after: settledGraph, wordings: Object.freeze([prunedCompound.keptWording]) }), before: prunedCompound.stepBefore, reference: settledGraph, after: settledGraph, percent: 100, text: input.text, ...(described.takesBack ? { takesBack: true } : {}) }, stepProgram);
            reply = described.reply;
          } else {
            const back = onlyTakesBackV1(input.text, beforeGraph, settledGraph, steps.slice(keptDepth).flatMap(step => [step.before, step.after]).map(writeCreativeAssignmentGraphV1));
            if (creativeAssignmentFieldChangesV1(beforeGraph, settledGraph).length > 0) {
              const wordings = Object.freeze([...new Set(ownExecutable.map((clause) => clause.wording))]);
              // "A bit less" corrects the request before it; "less" after it still means less of that quality.
              // A comparative ("warmer") inherits the last change only when it moved the same controls; after
              // "make it pop" then "and warmer", "more" means more warmth, not more pop.
              const lastFields = talk.lastChange ? creativeAssignmentFieldChangesV1(talk.lastChange.before, talk.lastChange.after) : [];
              const steersLastChange = creativeAssignmentFieldChangesV1(beforeGraph, settledGraph).every((change) => lastFields.some((prior) =>
                prior.kind === change.kind && prior.field === change.field && sameAssignmentScope(prior.scope, change.scope)));
              const followed = talk.lastChange !== null && (creativeAssignmentContextualFollowUpV1(input.text, request) !== null
                || (talk.lastStep !== null && readComparativeSteeringV1(input.text) !== null && steersLastChange));
              const basis = followed ? talk.lastChange! : Object.freeze({ before: beforeGraph, after: settledGraph, wordings });
              steps.push(mapDraftStep({ basis, before: beforeGraph, reference: settledGraph, after: settledGraph, percent: 100, text: input.text, ...(back ? { takesBack: true } : {}) }, stepProgram));
              if (steps.length > DRAFT_STEP_LIMIT) { steps.shift(); keptDepth = Math.max(0, keptDepth - 1); }
            }
            // MAGIC1 L2 item 2: a partly understood request names what it skipped.
            const skipped = ownClauses.filter((clause) => clause.support !== 'executable').map((clause) => clause.wording);
            const skippedProductEdits = ownClauses.flatMap(({ support, operation, wording }) => support === 'guided'
              && (operation?.kind === 'frame-subject' || operation?.kind === 'floor-shadow') ? [{ wording, kind: operation.kind }] : []);
            const skippedReasons: Record<string, string> = {};
            if (options.reasonForSkippedClause) {
              for (const clause of ownClauses) {
                if (clause.support === 'executable') continue;
                const reason = options.reasonForSkippedClause(clause.wording);
                if (reason) skippedReasons[clause.wording] = reason;
              }
            }
            reply = describeCreativeAssignmentDraftReplyV1({
              text: input.text, before: beforeGraph, after: settledGraph, takesBack: back, skipped, skippedProductEdits,
              ...(Object.keys(skippedReasons).length > 0 ? { skippedReasons } : {}),
              photoNeedsFlattening: options.photoNeedsFlattening?.(settledGraph) === true,
              ...(clauseBudgetOverflow ? { overflow: clauseBudgetOverflow } : {}),
              requestedScope: request.scope, targetForRegion: options.targetForSubjectBackgroundRegion, markedRegion: options.isMarkedObjectRegion,
              backgroundAlreadySoft: options.isSubjectBackgroundFeatureless?.() === true, jpegRepairDraft: steps.slice(keptDepth).some(step => hasJpegRepairClause(step.text)), jpegGridDetected: options.isPhotoJpegBlocked?.() ?? undefined,
            });
          }
        } else if (mode.kind === 'strength') {
          const index = mode.step ? steps.length - 1 : lookStepIndex();
          const step = mode.step ?? steps[index];
          if (step) {
            // A crop or straighten made since then was recorded over the look at its earlier strength.
            const change = { before: step.before, reference: step.reference };
            const atStrength = (program: CreativeAssignmentLayerProgramV1): CreativeAssignmentLayerProgramV1 => {
              const scaled = scaleCreativeAssignmentChangeV1({ ...request, graph: writeCreativeAssignmentGraphV1(program) }, change, mode.percent);
              return 'code' in scaled ? program : stepProgram(scaled);
            };
            const newest = index === steps.length - 1;
            const after = newest ? stepProgram(settledGraph) : atStrength(step.after);
            steps = steps.map((item, at) => at < index ? item : at === index ? Object.freeze({ ...step, after, percent: mode.percent }) : mapDraftStep(item, atStrength));
            const named = { text: step.text, before: writeCreativeAssignmentGraphV1(step.before), after: newest ? settledGraph : writeCreativeAssignmentGraphV1(after) };
            // At 0 % that look is gone, so the draft is named by the newest change still in it.
            const left = mode.percent !== 0 ? undefined : steps.slice(keptDepth)
              .map(item => ({ text: item.text, takesBack: item.takesBack, before: writeCreativeAssignmentGraphV1(item.before), after: writeCreativeAssignmentGraphV1(item.after) }))
              .filter(item => creativeAssignmentFieldChangesV1(item.before, item.after).length > 0).pop();
            reply = describeCreativeAssignmentDraftReplyV1({ ...left ?? named, targetForRegion: options.targetForSubjectBackgroundRegion, markedRegion: options.isMarkedObjectRegion, jpegRepairDraft: steps.slice(keptDepth).some(item => hasJpegRepairClause(item.text)), jpegGridDetected: options.isPhotoJpegBlocked?.() ?? undefined });
          }
        } else if (mode.kind === 'demonstration') { forgetSteps(); reply = null; }
        else if (mode.kind === 'restore') {
          steps = [...mode.steps]; keptDepth = 0; triedDirections = []; keptIsNewest = false;
          reply = describeCreativeAssignmentKeptUndoneReplyV1();
        }
        // MAGIC1 L2 item 3: a draft that makes the kept photo again says so; the actions map refuses Keep.
        if (mode.kind !== 'demonstration' && baselineGraph && creativeAssignmentGraphsLookAlikeV1(settledGraph, withKeptLooks(baselineGraph, settledGraph)) && !scopedUndo) {
          reply = describeCreativeAssignmentBackToPhotoReplyV1({ kept: keptBeneath(), ...(reply?.kind === 'draft' && reply.skipped?.length ? { skipped: reply.skipped } : {}) });
        }
        return reply;
      };
      const candidates: RetainedCandidate[] = [];
      const attemptedDigests: string[] = [];
      let selected: RetainedCandidate | null = null;
      let finalEvaluation: ReturnType<typeof parseCreativeAssignmentEvaluationV1> = null;
      const drafts = [...proposed.drafts];
      let revisionScheduled = false;
      let revisionAttempt: CreativeAssignmentAttemptV1 | null = null;
      let authoredRevision = false;
      let terminalRefusal: CreativeAssignmentRefusalV1 | null = null;
      for (let index = 0; index < drafts.length && index < 3; index += 1) {
        const draft = await verifyCreativeAssignmentDraftV1(drafts[index]);
        if (!await boundary(attempt)) return;
        const branchAttempt = index === 0 ? attempt : revisionScheduled && index === drafts.length - 1 ? revisionAttempt : parseCreativeAssignmentAttemptV1({ ...attempt,
          attemptId: `attempt-${++attemptSerial}`, source: { ...attempt.source }, parentBranchId: draft?.parentBranchId ?? null });
        if (!draft || !branchAttempt || !candidateMatches(branchAttempt, draft)
          || attemptedDigests.includes(draft.graphDigest) || candidates.some((candidate) => candidate.draft.branchId === draft.branchId)) {
          stageRefused('invalid-input'); return;
        }
        if (index > 0 && !workAttempts.includes(branchAttempt)) workAttempts.push(branchAttempt);
        attemptedDigests.push(draft.graphDigest);
        // Native resources are bounded before allocation, including across earlier turns.
        while (retained.size >= 3) {
          const evicted = [...retained.values()].find((item) => item.draft.branchId !== selected?.draft.branchId
            && item.draft.branchId !== state.view.currentDraft?.branchId
            && !candidates.some((candidate) => candidate.draft.branchId === item.draft.branchId));
          if (!evicted) { stageRefused(recordCreativeAssignmentRefusalV1('retained-drafts', 'capacity')); return; }
          retained.delete(evicted.draft.branchId); release(evicted.attempt);
        }
        const branchRequest = { ...request, attempt: branchAttempt, currentDraft: selected?.draft ?? request.currentDraft };
        update({ execution: 'rendering' });
        if (!current(attempt)) return;
        const render = revisionScheduled && !authoredRevision && index === drafts.length - 1 ? options.renderRevision : options.stages.render;
        if (!render) { stageRefused('unsupported'); return; }
        const rendered = await render({ ...branchRequest, draft }, signal);
        if (!await boundary(attempt)) return;
        if (rendered.code === 'refused') {
          if (incumbent) { await refuseReplacement(rendered.reason); return; }
          if (!selected) { stageRefused(rendered.reason); return; }
          terminalRefusal = rendered.reason; break;
        }
        const shownDraft = await verifyCreativeAssignmentDraftV1(rendered.draft);
        if (!await boundary(attempt)) return;
        const frame = parseCreativeAssignmentFrameV1(rendered.frame);
        const evidence = rendered.evidence.map((item) => parseCreativeAssignmentEvidenceV1(item));
        if (!shownDraft || !frame || !candidateMatches(branchAttempt, shownDraft)
          || shownDraft.branchId !== draft.branchId || shownDraft.graphDigest !== draft.graphDigest
          || !frameMatches(branchAttempt, draft, frame) || evidence.some((item) => item === null)
          || !evidenceMatches(draft, frame, evidence as CreativeAssignmentEvidenceV1[])) {
          if (incumbent) await refuseReplacement('proof-unavailable'); else stageRefused('proof-unavailable');
          return;
        }
        const checkedEvidence = Object.freeze(evidence as CreativeAssignmentEvidenceV1[]);
        const nativeCandidate = Object.freeze({ attempt: branchAttempt, draft, frame, evidence: checkedEvidence });
        if (!selected) {
          selected = nativeCandidate;
          finalEvaluation = Object.freeze({ disposition: 'stop', branchId: draft.branchId, clauseIds: [], evidence: [] });
        }
        retain(nativeCandidate); keptResources = true;
        const nativeCompleteness = projectCreativeAssignmentCompletenessV1(brief, projectCreativeAssignmentEvidenceV1({
          ...nativeCandidate, currentAttempt: attempt, contextManifestDigest: brief.context?.manifestDigest ?? null }));
        finishShown = presentationDismissed ? null : () => write({ reply: recordDraft(draft), strength: strengthView(), photoNeedsFlattening: options.photoNeedsFlattening?.(draft.graph) === true });
        update({ execution: 'evaluating', currentDraft: draft, displayedFrame: frame,
          retainedDrafts: Object.freeze([...retained.values()].map((item) => item.draft)),
          presentation: presentationDismissed ? 'live-document' : 'exact-draft',
          brief: Object.freeze({ ...brief, clauses: Object.freeze(brief.clauses.map((clause) => Object.freeze({ ...clause,
            assessment: nativeCompleteness.clauses.find((row) => row.clauseId === clause.clauseId)!.assessment }))) }) }, { graph: draft.graph });
        if (presentationDismissed && current(attempt)) options.stages.dismissPreview();
        if (!current(attempt)) return;
        if (!covered(branchAttempt, 'evaluate')) { terminalRefusal = state.view.refusal ?? 'proof-unavailable'; break; }
        if (!current(attempt)) return;
        const evaluated = await options.stages.evaluate({ ...branchRequest, draft, frame, evidence: checkedEvidence }, signal);
        if (!await boundary(attempt)) return;
        if (evaluated.code === 'refused') {
          if (incumbent) { await refuseReplacement(evaluated.reason); return; }
          terminalRefusal = evaluated.reason; break;
        }
        const evaluation = parseCreativeAssignmentEvaluationV1(evaluated.evaluation);
        if (!evaluation) {
          if (incumbent) await refuseReplacement('invalid-input'); else stageRefused('invalid-input');
          return;
        }
        if (evaluation.disposition === 'ask' && !assignmentAttemptsMatchV1(evaluation.decision.attempt, branchAttempt)) {
          stageRefused('stale-attempt'); return;
        }
        if (evaluation.disposition !== 'ask' && evaluation.branchId !== draft.branchId && evaluation.branchId !== null) {
          if (incumbent) await refuseReplacement('stale-frame'); else stageRefused('stale-frame');
          return;
        }
        // Provider advice cannot replace or mint the native mechanical proof channel.
        const mergedEvidence = Object.freeze([...checkedEvidence.filter((item) => item.channel === 'mechanical'),
          ...evaluation.evidence.filter((item) => item.channel === 'semantic')]);
        const projection = projectCreativeAssignmentEvidenceV1({ draft, frame, currentAttempt: attempt,
          contextManifestDigest: brief.context?.manifestDigest ?? null, evidence: mergedEvidence });
        if (projection.status !== 'checked') {
          if (incumbent) await refuseReplacement('proof-unavailable'); else stageRefused('proof-unavailable');
          return;
        }
        const candidate = Object.freeze({ attempt: branchAttempt, draft, frame, evidence: mergedEvidence });
        candidates.push(candidate); retain(candidate); keptResources = true;
        const selection = selectCreativeAssignmentRetainedDraftV1({ brief, currentAttempt: attempt,
          candidates, incumbentBranchId: selected?.draft.branchId ?? null });
        selected = candidates.find((item) => item.draft.branchId === selection.selected?.draft.branchId) ?? null;
        if (!selected) { stageRefused('proof-unavailable'); return; }
        finalEvaluation = evaluation;
        if (!revisionScheduled && drafts.length < 3 && index === drafts.length - 1
          && attempt.origin === 'model' && options.admitRevision) {
          const policyInput = { brief, currentAttempt: attempt, candidates, incumbentBranchId: selected.draft.branchId,
            allowance: options.coverage.getSnapshot(), now: options.now?.() ?? Date.now(),
            decisionId: `${attempt.attemptId}:revision-choice`, stopReason: null,
            attemptedGraphDigests: attemptedDigests, reviewHistory: [], unchangedFromGraphDigest: null };
          let revisionDraft: CreativeAssignmentDraftV1 | null = null;
          let clauseId: string | null = null;
          let evidenceIds: readonly string[] = [];
          let alreadyCharged = false;
          if (evaluation.disposition === 'revise' && options.renderRevision && evaluation.clauseIds.length === 1) {
            revisionDraft = await createCreativeAssignmentDraftV1({ assignmentId: attempt.assignmentId,
              branchId: `${attempt.attemptId}:revision`, parentBranchId: selected.draft.branchId,
              intentRevision: attempt.intentRevision, graph: evaluation.graph });
            clauseId = evaluation.clauseIds[0]!;
            evidenceIds = evaluation.evidence.filter((item) => item.channel === 'semantic' && item.clauseIds.includes(clauseId!)).map((item) => item.evidenceId);
          } else if (evaluation.disposition === 'present' && options.proposeRevision && options.hasDispatchedRevision) {
            const seek = seekCreativeAssignmentRevisionV1(policyInput);
            if (seek.code === 'seek-revision') {
              const authorAttempt = parseCreativeAssignmentAttemptV1({ ...attempt, source: { ...attempt.source },
                attemptId: `attempt-${++attemptSerial}`, parentBranchId: selected.draft.branchId });
              if (!authorAttempt) { terminalRefusal = 'invalid-input'; break; }
              workAttempts.push(authorAttempt);
              revisionAttempt = authorAttempt;
              const authorRequest = { ...request, attempt: authorAttempt, currentDraft: selected.draft, graph: selected.draft.graph };
              update({ execution: 'proposing', announcement: announce('working') });
              if (!current(attempt)) return;
              const authored = await options.proposeRevision(authorRequest, signal);
              if (!await boundary(attempt)) return;
              if (authored.code === 'refused' || authored.drafts.length !== 1) {
                terminalRefusal = authored.code === 'refused' ? authored.reason : 'invalid-input'; break;
              }
              revisionDraft = await verifyCreativeAssignmentDraftV1(authored.drafts[0]);
              if (!await boundary(attempt)) return;
              if (!revisionDraft || !candidateMatches(authorAttempt, revisionDraft)) { terminalRefusal = 'invalid-input'; break; }
              alreadyCharged = await options.hasDispatchedRevision(revisionDraft, authorAttempt);
              if (!await boundary(attempt)) return;
              if (!alreadyCharged) { terminalRefusal = 'permission-required'; break; }
              clauseId = seek.clauseId; evidenceIds = seek.evidenceIds;
            }
          }
          if (!await boundary(attempt)) return;
          if (revisionDraft && clauseId) {
            revisionAttempt ??= parseCreativeAssignmentAttemptV1({ ...attempt, source: { ...attempt.source },
              attemptId: `attempt-${++attemptSerial}`, parentBranchId: revisionDraft.parentBranchId });
            if (!revisionAttempt || !candidateMatches(revisionAttempt, revisionDraft)) { terminalRefusal = 'invalid-input'; break; }
            if (!workAttempts.includes(revisionAttempt)) workAttempts.push(revisionAttempt);
            const admission = await options.admitRevision({ ...branchRequest, attempt: revisionAttempt,
              currentDraft: selected.draft, graph: selected.draft.graph, draft: revisionDraft, clauseId }, signal);
            if (!await boundary(attempt)) return;
            const policy = decideCreativeAssignmentRevisionV1({ ...policyInput, allowance: options.coverage.getSnapshot(),
              now: options.now?.() ?? Date.now(), revision: { draft: revisionDraft, clauseId, evidenceIds,
                ...admission, expectedChange: 'semantic-support', remainingProviderRequests: 1, alreadyCharged } });
            if (policy.evaluation.disposition === 'revise') {
              if (state.view.involvement.effective === 'guide') {
                if (selected.draft.branchId !== draft.branchId) {
                  const restored = await showRetained(selected, signal);
                  if (!await boundary(attempt)) return;
                  if (!restored) { stageRefused('stale-frame'); return; }
                  selected = restored;
                }
                const decision = Object.freeze({ decisionId: `${attempt.attemptId}:revision-choice`, kind: 'revision-choice' as const,
                  attempt, branchIds: Object.freeze([selected.draft.branchId]), clauseIds: Object.freeze([clauseId]), delegatedResolutionAllowed: true });
                const choice = new Promise<string | null>((resolve) => { resumeChoice = resolve; });
                update({ currentDraft: selected.draft, displayedFrame: selected.frame, presentation: presentationDismissed ? 'live-document' : 'exact-draft',
                  retainedDrafts: Object.freeze([...retained.values()].map((item) => item.draft)), decision, execution: 'awaiting-choice',
                  inputContext: Object.freeze({ ...context(), parentBranchId: selected.draft.branchId, decisionId: decision.decisionId }), announcement: announce('choice-required') });
                if (!current(attempt)) { resumeChoice?.(null); resumeChoice = null; resumeTaste?.(null); resumeTaste = null; }
                const answer = await choice; resumeChoice = null;
                if (!answer || !await boundary(attempt)) return;
              }
              drafts.push(revisionDraft); revisionScheduled = true; authoredRevision = alreadyCharged;
            }
          }
        }
      }
      if (!selected || !finalEvaluation || !await boundary(attempt)) return;
      const last = candidates[candidates.length - 1];
      if (terminalRefusal || selected.draft.branchId !== last?.draft.branchId) {
        const restored = await showRetained(selected, signal);
        if (!await boundary(attempt)) return;
        if (!restored) { stageRefused('stale-frame'); return; }
        const needsReview = restored.attempt.origin === 'model' && (restored.frame.frameId !== selected.frame.frameId
          || restored.frame.renderGeneration !== selected.frame.renderGeneration);
        selected = restored;
        if (needsReview) {
          update({ execution: 'evaluating', currentDraft: selected.draft, displayedFrame: selected.frame });
          if (!current(attempt)) return;
          if (!covered(selected.attempt, 'evaluate')) terminalRefusal = state.view.refusal ?? 'proof-unavailable';
          else {
            const reviewed = await options.stages.evaluate({ ...request, attempt: selected.attempt, graph: selected.draft.graph,
              currentDraft: selected.draft, draft: selected.draft, frame: selected.frame, evidence: selected.evidence }, signal);
            if (!await boundary(attempt)) return;
            const evaluation = reviewed.code === 'evaluated' ? parseCreativeAssignmentEvaluationV1(reviewed.evaluation) : null;
            if (!evaluation || (evaluation.disposition === 'ask' ? !assignmentAttemptsMatchV1(evaluation.decision.attempt, selected.attempt)
              : evaluation.branchId !== selected.draft.branchId && evaluation.branchId !== null)) {
              terminalRefusal = reviewed.code === 'refused' ? reviewed.reason : 'proof-unavailable';
            } else {
              const evidence = Object.freeze([...selected.evidence.filter((item) => item.channel === 'mechanical'),
                ...evaluation.evidence.filter((item) => item.channel === 'semantic')]);
              const checked = projectCreativeAssignmentEvidenceV1({ ...selected, evidence, currentAttempt: attempt,
                contextManifestDigest: brief.context?.manifestDigest ?? null });
              if (checked.status !== 'checked') terminalRefusal = 'proof-unavailable';
              else { selected = Object.freeze({ ...selected, evidence }); retained.set(selected.draft.branchId, selected); finalEvaluation = evaluation; }
            }
          }
        }
      }
      const projection = projectCreativeAssignmentEvidenceV1({ ...selected, currentAttempt: attempt,
        contextManifestDigest: brief.context?.manifestDigest ?? null });
      const completeness = projectCreativeAssignmentCompletenessV1(brief, projection);
      const assessedBrief = Object.freeze({ ...brief, clauses: Object.freeze(brief.clauses.map((clause) =>
        Object.freeze({ ...clause, assessment: completeness.clauses.find((row) => row.clauseId === clause.clauseId)!.assessment }))) });
      const selection = selectCreativeAssignmentRetainedDraftV1({ brief, currentAttempt: attempt, candidates: candidates.length ? candidates : [selected], incumbentBranchId: selected.draft.branchId });
      // R70: a carried unmet clause is still listed and still unmet, but it is not unresolved work
      // this submission left behind, so it never turns this result into a Partial Draft.
      const unresolved = unresolvedNow(completeness.unresolvedRequiredClauseIds);
      if (directGraph && mode.kind !== 'strength' && mode.kind !== 'region' && mode.kind !== 'restore') finalEvaluation = Object.freeze({ disposition: 'no-change', branchId: selected.draft.branchId,
        clauseIds: unresolved, evidence: selected.evidence });
      // MAGIC1 L2: a strength draft is the same request at another strength, never a question.
      if (mode.kind === 'strength' && finalEvaluation.disposition === 'no-change') finalEvaluation = Object.freeze({ disposition: 'stop',
        branchId: selected.draft.branchId, clauseIds: [], evidence: [] });
      const advised = finalEvaluation.disposition === 'ask' ? finalEvaluation.decision : null;
      const decision = advised && !canDelegateAssignmentDecisionV1(advised, state.view.involvement.effective) ? advised
        : selection.status === 'needs-choice' && state.view.involvement.effective !== 'finish-draft'
          ? Object.freeze({ decisionId: `${attempt.attemptId}:alternatives`, kind: 'taste' as const, attempt,
            branchIds: selection.candidateBranchIds, clauseIds: unresolved, delegatedResolutionAllowed: true })
          : finalEvaluation.disposition === 'no-change' ? Object.freeze({ decisionId: `${attempt.attemptId}:no-change`, kind: 'no-change' as const,
            attempt, branchIds: Object.freeze([selected.draft.branchId]), clauseIds: finalEvaluation.clauseIds, delegatedResolutionAllowed: false })
            : completeness.status === 'partial' && unresolved.length > 0 ? Object.freeze({ decisionId: `${attempt.attemptId}:partial`, kind: 'partial' as const,
              attempt: selected.attempt, branchIds: Object.freeze([selected.draft.branchId]), clauseIds: unresolved, delegatedResolutionAllowed: false }) : null;
      const settledRefusal = terminalRefusal ?? (clauseBudgetOverflow ? 'clause-budget' : null);
      beforeRun = null; finishShown = null;
      const reply = recordDraft(selected.draft);
      update({ refusal: settledRefusal, brief: assessedBrief, currentDraft: selected.draft, displayedFrame: selected.frame,
        retainedDrafts: Object.freeze([...retained.values()].map((item) => item.draft)), decision, execution: decision ? 'awaiting-choice' : 'idle',
        presentation: presentationDismissed ? 'live-document' : 'exact-draft', publication: 'none', publicationReview: null,
        inputContext: Object.freeze({ ...context(), parentBranchId: selected.draft.branchId, decisionId: decision?.decisionId ?? null }),
        announcement: announce(decision?.kind === 'partial' || settledRefusal ? 'partial' : decision ? 'choice-required' : 'draft-ready'),
        reply, strength: strengthView(), photoNeedsFlattening: options.photoNeedsFlattening?.(selected.draft.graph) === true }, { graph: selected.draft.graph });
      if (presentationDismissed && current(attempt)) options.stages.dismissPreview();

    } catch {
      if (current(attempt)) {
        if (incumbent) await refuseReplacement('proof-unavailable'); else stageRefused('proof-unavailable');
      }
    } finally {
      for (const workAttempt of workAttempts) {
        if (!keptResources || ![...retained.values()].some((item) => item.attempt.attemptId === workAttempt.attemptId)) release(workAttempt);
      }
      if (interruption.settle(attempt)) {
        beforeRun = null; finishShown = null;
        if (presentationDismissed && !state.disposed && !state.publicationAttempt) discardUnkeptDraft(state.pendingInput);
        resumeStage = null;
        if (!state.disposed) {
          if (recovery.restored && incumbentView && !presentationDismissed && !signal.aborted) {
            const { shown, reason } = recovery.restored;
            reviewBeforeWork = null;
            update({ currentDraft: shown.draft, displayedFrame: shown.frame, presentation: 'exact-draft',
              retainedDrafts: Object.freeze([...retained.values()].map(item => item.draft)),
              brief: incumbentView.brief, reply: incumbentView.reply, strength: incumbentView.strength,
              execution: 'idle', decision: null, refusal: reason, retainedDraftAfterRefusal: true,
              publication: 'none', publicationReview: null, announcement: announce('idle'),
              inputContext: Object.freeze({ ...context(), parentBranchId: shown.draft.branchId, decisionId: null }),
            }, { graph: shown.draft.graph });
          }
          settleStop();
          drain();
        }
      }
    }
  }
  // ── 6. Taste activity ──────────────────────────────────────────────
  async function runTaste(base: RetainedCandidate, attempt: CreativeAssignmentAttemptV1, signal: AbortSignal, instanceId: string): Promise<void> {
    let favorite = base;
    let preferred = false;
    let tasteRefusal: CreativeAssignmentRefusalV1 | null = null;
    let noDistinctPair = false;
    const local = options.taste;
    const renderedAttempts: CreativeAssignmentAttemptV1[] = [];
    try {
      if (!local || !state.view.brief) return;
      let experiment = createTasteExperimentV1(base.draft, instanceId);
      let activity = createTasteActivityV1(`${attempt.attemptId}:taste`, base.draft.branchId);
      if (!experiment || !activity) { stageRefused('unsupported'); return; }
      const variedInstanceId = experiment.instanceId;
      const slotSeed = crypto.getRandomValues(new Uint32Array(1))[0]!;
      let questionsShown = 0;
      tasteActivity = activity;
      for (let questionIndex = 0; questionIndex < 3; questionIndex += 1) {
        if (!await boundary(attempt)) return;
        // Favorite plus two fresh probes is the complete native capacity for an activity.
        for (const candidate of [...retained.values()]) {
          if (candidate.draft.branchId !== favorite.draft.branchId) {
            retained.delete(candidate.draft.branchId); release(candidate.attempt);
          }
        }
        const pair: RetainedCandidate[] = [];
        const orderedProbes = tasteProbesInSlotOrderV1(experiment, slotSeed, questionsShown);
        const questionAttempt = parseCreativeAssignmentAttemptV1({ ...attempt, source: { ...attempt.source },
          attemptId: `attempt-${++attemptSerial}`, parentBranchId: experiment.base.branchId });
        if (!questionAttempt) { stageRefused('invalid-input'); return; }
        for (let index = 0; index < 2; index += 1) {
          const branchAttempt = index === 0 ? questionAttempt : parseCreativeAssignmentAttemptV1({ ...questionAttempt,
            source: { ...questionAttempt.source }, attemptId: `attempt-${++attemptSerial}` });
          const draft = await createCreativeAssignmentDraftV1({ assignmentId: attempt.assignmentId,
            branchId: `${attempt.attemptId}:taste-${questionIndex}-${index}`, parentBranchId: experiment.base.branchId,
            intentRevision: attempt.intentRevision, graph: orderedProbes[index]!.graph });
          if (!await boundary(attempt)) return;
          if (!branchAttempt || !draft) { stageRefused('invalid-input'); return; }
          renderedAttempts.push(branchAttempt);
          update({ execution: 'rendering', announcement: announce('working') });
          if (!current(attempt)) return;
          const result = await local.render({ attempt: branchAttempt, draft, brief: state.view.brief!, graph: draft.graph,
            currentDraft: favorite.draft, scope: state.view.scope, contextMaterial: acceptedContext?.material ?? null }, signal);
          if (!await boundary(attempt)) return;
          if (result.code === 'refused') { stageRefused(result.reason); return; }
          const renderedDraft = await verifyCreativeAssignmentDraftV1(result.draft);
          if (!await boundary(attempt)) return;
          const frame = parseCreativeAssignmentFrameV1(result.frame);
          const evidence = result.evidence.map(parseCreativeAssignmentEvidenceV1);
          if (!renderedDraft || !frame || renderedDraft.graphDigest !== draft.graphDigest || renderedDraft.branchId !== draft.branchId
            || !candidateMatches(branchAttempt, renderedDraft) || !frameMatches(branchAttempt, draft, frame)
            || evidence.some((item) => item === null) || !evidenceMatches(draft, frame, evidence as CreativeAssignmentEvidenceV1[])) {
            stageRefused('proof-unavailable'); return;
          }
          const candidate = Object.freeze({ attempt: branchAttempt, draft: renderedDraft, frame, evidence: Object.freeze(evidence as CreativeAssignmentEvidenceV1[]) });
          retained.set(draft.branchId, candidate); pair.push(candidate);
        }
        const decision: CreativeAssignmentDecisionV1 = Object.freeze({ decisionId: `${attempt.attemptId}:question-${questionIndex}`,
          kind: 'taste', attempt: questionAttempt, branchIds: Object.freeze(pair.map((candidate) => candidate.draft.branchId)),
          clauseIds: Object.freeze([]), delegatedResolutionAllowed: false });
        const screening = await local.screen(decision, pair.map((candidate) => candidate.frame), signal);
        if (!await boundary(attempt)) return;
        if (screening !== 'distinct') {
          if (screening === 'no-difference' && !activity.widened) {
            // An invisible engineering probe does not become a human question or consume an answer.
            const widened = widenTasteExperimentV1(experiment);
            if (widened) { experiment = widened; activity = Object.freeze({ ...activity, widened: true }); continue; }
          }
          tasteRefusal = screening === 'unavailable' ? 'proof-unavailable' : null;
          noDistinctPair = screening === 'no-difference';
          break;
        }
        const shown = await showRetained(pair[0]!, signal);
        if (!await boundary(attempt)) return;
        if (!shown) { stageRefused('stale-frame'); return; }
        pair[0] = shown;
        const questionContext = Object.freeze({ sourceDigest: attempt.source.sourceDigest, intentRevision: attempt.intentRevision,
          workEpoch: attempt.workEpoch, parentBranchId: questionAttempt.parentBranchId, decisionId: decision.decisionId });
        const offered = offerTasteQuestionV1(activity, { decision, context: questionContext });
        if (!offered) { stageRefused('invalid-input'); return; }
        questionsShown += 1;
        activity = offered; tasteActivity = activity;
        const answerPromise = new Promise<TasteAnswerV1 | 'done' | null>((resolve) => { resumeTaste = resolve; });
        update({ currentDraft: shown.draft, displayedFrame: shown.frame, presentation: presentationDismissed ? 'live-document' : 'exact-draft',
          retainedDrafts: Object.freeze([...retained.values()].map((candidate) => candidate.draft)), decision, inputContext: questionContext,
          execution: 'awaiting-choice', announcement: announce('choice-required') }, { graph: shown.draft.graph });
        if (presentationDismissed && current(attempt)) options.stages.dismissPreview();
        if (!current(attempt)) { resumeTaste?.(null); resumeTaste = null; }
        const answer = await answerPromise; resumeTaste = null;
        if (!answer || !await boundary(attempt)) return;
        if (answer === 'done') break;
        const answered = answerTasteQuestionV1(activity, answer, questionContext);
        if (!answered) { stageRefused('stale-attempt'); return; }
        activity = answered; tasteActivity = activity;
        if (answer === 'prefer-a' || answer === 'prefer-b') { preferred = true; favorite = markFavorite(retained.get(pair[answer === 'prefer-a' ? 0 : 1]!.draft.branchId) ?? pair[answer === 'prefer-a' ? 0 : 1]!, decision.decisionId); }
        if (activity.status === 'finished' || answer === 'neither') break;
        if (answer === 'too-similar') {
          const widened = widenTasteActivityV1(activity);
          const next = widenTasteExperimentV1(experiment);
          if (!widened || !next) break;
          activity = widened; experiment = next;
        } else {
          const refined = refineTasteExperimentV1(experiment, favorite.draft);
          if (!refined) break;
          experiment = refined;
        }
      }
      if (!await boundary(attempt)) return;
      const shown = await showRetained(favorite, signal);
      if (!await boundary(attempt)) return;
      if (!shown) { stageRefused('stale-frame'); return; }
      tasteActivity = finishTasteActivityV1(activity);
      // An answered comparison deliberately revises the one coordinate it varied. Without this the
      // clause would still propose the value the person rejected, and its own proven draft would
      // read as unattempted — demoting a complete draft to an unkeepable partial.
      const tasteBrief = (preferred ? refineCreativeAssignmentTasteClauseV1(state.view.brief!, base.draft.graph, shown.draft.graph, variedInstanceId) : null)
        ?? state.view.brief!;
      const projection = projectCreativeAssignmentEvidenceV1({ ...shown, currentAttempt: attempt,
        contextManifestDigest: tasteBrief.context?.manifestDigest ?? null });
      const completeness = projectCreativeAssignmentCompletenessV1(tasteBrief, projection);
      const unresolved = unresolvedNow(completeness.unresolvedRequiredClauseIds);
      const partial = completeness.status === 'partial' && unresolved.length > 0;
      const decision = noDistinctPair ? Object.freeze({ decisionId: `${attempt.attemptId}:no-distinct-pair`, kind: 'no-change' as const,
        attempt, branchIds: Object.freeze([shown.draft.branchId]), clauseIds: Object.freeze([]), delegatedResolutionAllowed: false })
        : partial ? Object.freeze({ decisionId: `${attempt.attemptId}:partial`, kind: 'partial' as const,
          attempt: shown.attempt, branchIds: Object.freeze([shown.draft.branchId]), clauseIds: unresolved, delegatedResolutionAllowed: false }) : null;
      update({ refusal: tasteRefusal, currentDraft: shown.draft, displayedFrame: shown.frame, decision, execution: decision ? 'awaiting-choice' : 'idle', publication: 'none',
        brief: Object.freeze({ ...tasteBrief, clauses: Object.freeze(tasteBrief.clauses.map((clause) => Object.freeze({ ...clause,
          assessment: completeness.clauses.find((row) => row.clauseId === clause.clauseId)!.assessment }))) }),
        inputContext: Object.freeze({ ...context(), parentBranchId: shown.draft.branchId, decisionId: decision?.decisionId ?? null }),
        presentation: presentationDismissed ? 'live-document' : 'exact-draft',
        announcement: announce(tasteRefusal || partial ? 'partial' : decision ? 'choice-required' : 'draft-ready') }, { graph: shown.draft.graph });
      if (presentationDismissed && current(attempt)) options.stages.dismissPreview();
    } catch { if (current(attempt)) stageRefused('proof-unavailable'); }
    finally {
      resumeTaste = null; tasteLease = null;
      if (tasteActivity && tasteActivity.status !== 'finished') tasteActivity = finishTasteActivityV1(tasteActivity, true);
      for (const item of renderedAttempts) {
        if (![...retained.values()].some((candidate) => candidate.attempt.attemptId === item.attemptId)) release(item);
      }
      if (interruption.settle(attempt)) {
        settleStop();
        drain();
      }
    }
  }
  async function viewTaste(candidate: RetainedCandidate): Promise<void> {
    const lease = tasteLease;
    const decision = state.view.decision;
    const questionContext = state.view.inputContext;
    if (!lease || !decision || !questionContext) return;
    update({ execution: 'rendering', publicationReview: null, announcement: announce('working') });
    try {
      if (!current(lease.attempt)) return;
      const shown = await showRetained(candidate, lease.signal);
      if (!await boundary(lease.attempt)) return;
      if (!shown) { stageRefused('stale-frame'); resumeTaste?.(null); resumeTaste = null; return; }
      update({ currentDraft: shown.draft, displayedFrame: shown.frame, execution: 'awaiting-choice', decision,
        inputContext: questionContext, presentation: presentationDismissed ? 'live-document' : 'exact-draft',
        announcement: announce('choice-required') }, { graph: shown.draft.graph });
      if (presentationDismissed && current(lease.attempt)) options.stages.dismissPreview();
    } catch {
      if (current(lease.attempt)) { stageRefused('proof-unavailable'); resumeTaste?.(null); resumeTaste = null; }
    }
  }
  function startTaste(instanceId?: string): CreativeAssignmentDispatchResultV1 {
    const base = state.view.currentDraft && retained.get(state.view.currentDraft.branchId);
    if (!base || !options.taste || !options.stages.showRetained || !state.view.source || interruption.hasPending()) return refused('proof-unavailable');
    const eligible = eligibleTasteCoordinatesV1(base.draft.graph);
    const operation = instanceId === undefined
      ? eligible.find(item => item.kind === 'temperature') ?? eligible[0]
      : eligible.find(item => item.instanceId === instanceId);
    if (!operation) return refused('unsupported');
    const attempt = parseCreativeAssignmentAttemptV1({ ...base.attempt, attemptId: `attempt-${++attemptSerial}`,
      source: { ...state.view.source }, workEpoch: state.workEpoch, intentRevision: state.intentRevision,
      parentBranchId: base.draft.branchId, origin: 'local' });
    if (!attempt) return refused('invalid-input');
    const signal = interruption.begin(attempt);
    if (!signal) return refused('busy');
    presentationDismissed = false;
    update({ execution: 'rendering', decision: null, publicationReview: null, publication: 'none', refusal: null, announcement: announce('working') });
    tasteLease = Object.freeze({ attempt, signal });
    void runTaste(base, attempt, signal, operation.instanceId);
    return Object.freeze({ code: 'accepted' });
  }
  // ── 7. Starting work ───────────────────────────────────────────────
  function start(input: AssignmentWorkInputV1, directGraph: CreativeAssignmentGraphV1 | null = null, directParent: string | null = null, mode: RunModeV1 = TEXT_RUN): void {
    if (state.disposed || interruption.hasPending() || state.publicationAttempt || !state.view.source || !state.graph) return;
    if (!state.contextCurrent) return;
    const afterStop = interrupted !== null;
    forgetRun();
    acceptedContext = selectedContext;
    const contextSnapshot = acceptedContext;
    const nextEpoch = state.workEpoch + 1;
    const attempt = parseCreativeAssignmentAttemptV1({ sessionId: state.view.sessionId, assignmentId: state.view.assignmentId,
      intentRevision: state.intentRevision + 1, workEpoch: nextEpoch, attemptId: `attempt-${++attemptSerial}`,
      source: state.view.source, parentBranchId: directGraph ? directParent : state.view.currentDraft?.branchId ?? null, origin: directGraph ? 'local' : options.getOrigin?.(input.text, state.graph) ?? 'local' });
    if (!attempt) { stageRefused('invalid-input'); return; }
    const signal = interruption.begin(attempt);
    if (!signal) return;
    // Stop withdrew the review of the draft on the photo, so after it that draft is taken as it stands.
    const incumbentView = attempt.origin === 'local' && mode.kind === 'text' && state.view.displayedFrame?.attempt.origin === 'local'
      && (state.view.actions.keep.enabled || afterStop && state.view.presentation === 'exact-draft') ? state.view : null;
    beforeRun = Object.freeze({ brief: state.view.brief, reply: state.view.reply });
    approved = false;
    if (mode.kind === 'restore') write({ brief: mode.brief });
    presentationDismissed = false;
    lastDirectGraph = directGraph; lastDirectParent = directParent; pendingDemonstration = null;
    activeMode = mode; lastMode = mode;
    reviewBeforeWork = mode.kind === 'text' && state.view.publicationReview ? Object.freeze({ review: state.view.publicationReview, publication: state.view.publication }) : null;
    update({ execution: 'interpreting', successor: null, decision: null, publicationReview: null, refusal: null,
      publication: 'none', announcement: announce('working'), ...mode.kind === 'strength' ? {} : { reply: null },
      inputContext: Object.freeze({ sourceDigest: attempt.source.sourceDigest, intentRevision: attempt.intentRevision,
        workEpoch: nextEpoch, parentBranchId: attempt.parentBranchId, decisionId: null }) },
    { workEpoch: nextEpoch, intentRevision: attempt.intentRevision, lastInput: input, pendingInput: null });
    void run(input, attempt, signal, directGraph, contextSnapshot, mode, selectionContext(), incumbentView);
  }
  /**
   * MAGIC1 L2: the newest unkept change of look at `percent` of its own values, through the same
   * direct-graph path an accepted demonstration takes — observe, propose, render, check — so the
   * draft it shows is checked before Keep exactly as a typed request's is. Always scaled from the
   * request's own 100 % graph, so strengths never compound.
   */
  function startStrength(percent: number): CreativeAssignmentDispatchResultV1 {
    const index = lookStepIndex(), step = steps[index];
    const draft = state.view.currentDraft;
    if (!step || !draft || !state.graph || !state.view.source || !state.view.brief) return refused('needs-target');
    const probe = parseCreativeAssignmentAttemptV1({ sessionId: state.view.sessionId, assignmentId: state.view.assignmentId,
      intentRevision: state.intentRevision + 1, workEpoch: state.workEpoch + 1, attemptId: `strength-${attemptSerial + 1}`,
      source: state.view.source, parentBranchId: draft.branchId, origin: 'local' });
    if (!probe) return refused('invalid-input');
    const scaled = scaleCreativeAssignmentChangeV1({ attempt: probe, brief: { ...state.view.brief, intentRevision: probe.intentRevision },
      graph: state.graph, currentDraft: draft, scope: state.view.scope, subjectBackgroundCapability: options.getSubjectBackgroundCapability?.() }, { before: step.before, reference: step.reference }, percent);
    if ('code' in scaled) return refused(scaled.reason);
    if (canonicalStableJson(scaled, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1) === canonicalStableJson(state.graph, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1)) {
      // The same graph at another percentage (a value already at its native limit): nothing to render.
      steps[index] = Object.freeze({ ...step, percent });
      update({ strength: strengthView() });
      return Object.freeze({ code: 'accepted' });
    }
    start({ type: 'submit', text: step.text, context: context() }, scaled, draft.branchId, Object.freeze({ kind: 'strength', percent }));
    return Object.freeze({ code: 'accepted' });
  }
  function startCropReposition(crop: Extract<import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentOperationValueV1, { kind: 'crop' }>): boolean {
    const draft = state.view.currentDraft;
    if (state.disposed || state.publicationAttempt || !draft || !state.graph || !state.view.source || !state.view.brief) return false;
    const slot = state.graph.operations.findIndex(op => op.kind === 'crop' && op.scope.kind === 'whole-photo');
    if (slot < 0) return false;
    const existing = state.graph.operations[slot]!;
    const operations = [...state.graph.operations];
    operations[slot] = { ...crop, instanceId: existing.instanceId, scope: { kind: 'whole-photo' } };
    const nextGraph = parseCreativeAssignmentGraphV1({ ...state.graph, operations });
    if (!nextGraph) return false;
    if (canonicalStableJson(nextGraph, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1) === canonicalStableJson(state.graph, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1)) {
      return true;
    }
    const step = unkeptStep();
    let moved: DraftStep | null = null;
    if (step) {
      const updateCrop = (g: CreativeAssignmentGraphV1): CreativeAssignmentGraphV1 => {
        const idx = g.operations.findIndex(op => op.kind === 'crop' && op.scope.kind === 'whole-photo');
        if (idx < 0) return g;
        const ops = [...g.operations];
        ops[idx] = { ...crop, instanceId: ops[idx]!.instanceId, scope: { kind: 'whole-photo' } };
        return parseCreativeAssignmentGraphV1({ ...g, operations: ops }) ?? g;
      };
      moved = Object.freeze({
        ...step,
        reference: stepProgram(updateCrop(writeCreativeAssignmentGraphV1(step.reference))),
        after: stepProgram(nextGraph),
        basis: Object.freeze({ ...step.basis, after: stepProgram(updateCrop(writeCreativeAssignmentGraphV1(step.basis.after))) }),
      });
    }
    start({ type: 'submit', text: step?.text ?? state.view.brief.originalText, context: context() }, nextGraph, draft.branchId, Object.freeze({ kind: 'strength', percent: step?.percent ?? 100, ...(moved ? { step: moved } : {}) }));
    return true;
  }
  function drain(): void {
    if (state.disposed || interruption.hasPending() || state.publicationAttempt || state.view.sourceStatus !== 'current'
      || state.view.publication === 'uncertain' || state.view.execution === 'stopped'
      || state.view.execution === 'stopping' || state.view.execution === 'paused' || !state.contextCurrent || state.view.successor?.status === 'blocked') return;
    const pending = state.pendingInput;
    if (pending) start({ ...pending, context: context() });
    else if (pendingCropReposition !== null) { const crop = pendingCropReposition; pendingCropReposition = null; startCropReposition(crop); }
    else if (pendingStrength !== null) { const percent = pendingStrength; pendingStrength = null; startStrength(percent); }
    // The run that was replaced left the view working for what comes next. When that needs no work, the draft stands as it is.
    if (!interruption.hasPending() && isAssignmentStageActiveV1(state.view.execution)) {
      update({ execution: 'idle', announcement: announce(state.view.currentDraft ? 'draft-ready' : 'idle') });
    }
  }
  function submit(input: AssignmentWorkInputV1): CreativeAssignmentDispatchResultV1 {
    if (input.context !== null && !assignmentInputContextsMatchV1(input.context, state.view.inputContext)) return refused('stale-attempt');
    if (input.context === null && state.view.inputContext !== null) return refused('stale-attempt');
    if (state.publicationAttempt || interruption.hasPending()) {
      // A typed request supersedes a strength change still waiting: the words make a new request.
      pendingStrength = null;
      const successorContext = input.context ?? context();
      update({ successor: Object.freeze({ text: input.text, context: successorContext, status: 'queued' }),
        ...(state.view.execution === 'paused' ? { execution: 'interpreting' as const } : {}),
        // These words answer the Stop: they start once the stopped run, or the Keep being saved, has settled.
        ...(state.view.execution === 'stopping' ? { execution: state.publicationAttempt ? 'idle' as const : 'interpreting' as const, refusal: null } : {}) }, { pendingInput: input });
      if (!state.publicationAttempt) { finishShownDraft(); interruption.abort(); resumeStage?.(false); resumeStage = null; resumeChoice?.(null); resumeChoice = null; resumeTaste?.(null); resumeTaste = null; }
      return Object.freeze({ code: 'queued' });
    }
    start(input);
    return Object.freeze({ code: 'accepted' });
  }
  // ── 8. Source, context and stop ────────────────────────────────────
  function sourceChanged(next: CreativeAssignmentSourceV1 | null): void {
    if (state.publicationAttempt) {
      // Expected publication changes and unrelated human changes are reconciled against its proven outcome.
      publicationSourceChange = next;
      return;
    }
    pendingDemonstration = null;
    sourceAdmissionFresh = next !== null;
    if (next && state.view.source && state.view.sourceStatus === 'current' && assignmentSourcesMatchV1(next, state.view.source)) return;
    forgetRun();
    interruption.abort(); resumeStage?.(false); resumeStage = null; resumeChoice?.(null); resumeChoice = null; resumeTaste?.(null); resumeTaste = null;
    options.coverage.revoke();
    options.stages.dismissPreview();
    update({ source: next, sourceStatus: next ? 'changed' : 'unavailable', presentation: 'live-document',
      displayedFrame: null, ...withdrawAssignmentPublicationReviewV1(state.view.publication), decision: null, execution: 'idle',
      successor: state.view.successor ? Object.freeze({ ...state.view.successor, status: 'blocked' }) : null,
      allowance: options.coverage.getSnapshot(), refusal: next ? 'stale-source' : 'needs-source', announcement: announce('source-changed') }, { workEpoch: state.workEpoch + 1 });
  }
  function invalidateSource(available: boolean): void {
    if (state.publicationAttempt) { publicationInvalidation = available; return; }
    pendingDemonstration = null; forgetRun();
    sourceAdmissionFresh = false;
    interruption.abort(); resumeStage?.(false); resumeStage = null; resumeChoice?.(null); resumeChoice = null; resumeTaste?.(null); resumeTaste = null;
    options.coverage.revoke(); options.stages.dismissPreview();
    update({ sourceStatus: available ? 'changed' : 'unavailable', presentation: 'live-document',
      displayedFrame: null, ...withdrawAssignmentPublicationReviewV1(state.view.publication), decision: null, execution: 'idle',
      successor: state.view.successor ? Object.freeze({ ...state.view.successor, status: 'blocked' }) : null,
      allowance: options.coverage.getSnapshot(), refusal: available ? 'stale-source' : 'needs-source',
      announcement: announce('source-changed') }, { workEpoch: state.workEpoch + 1 });
  }
  function contextsEqual(left: AssignmentContextSnapshotV1, right: AssignmentContextSnapshotV1): boolean {
    return canonicalStableJson(left, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1) === canonicalStableJson(right, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1);
  }
  function installContext(event: Extract<CreativeAssignmentHostEventV1, { type: 'context-installed' | 'context-invalidated' }>, afterPublication = false): CreativeAssignmentContextInstallationResultV1 | Readonly<{ code: 'deferred' }> {
    let next = selectedContext;
    if (event.type === 'context-invalidated') {
      if (event.manifestDigest !== selectedContext?.manifest.manifestDigest) return contextRefused('stale-context');
    } else if (event.manifest === null && event.material === null) next = null;
    else {
      const manifest = parseProjectContextManifestV1(event.manifest);
      const material = manifest && parseProjectContextMaterialV1(event.material, manifest);
      if (!manifest || !material) return contextRefused('invalid-input');
      next = Object.freeze({ manifest, material });
    }
    if (state.publicationAttempt) {
      selectedContext = next;
      publicationContextChange = event.type === 'context-invalidated' ? Object.freeze({ type: 'context-invalidated', manifestDigest: event.manifestDigest })
        : next ? Object.freeze({ type: 'context-installed', manifest: next.manifest, material: next.material })
          : Object.freeze({ type: 'context-installed', manifest: null, material: null });
      options.coverage.revoke(); syncAllowance(); return Object.freeze({ code: 'deferred' });
    }
    if (!afterPublication && event.type === 'context-installed' && state.contextCurrent
      && contextsEqual(next, selectedContext)) return Object.freeze({ code: 'unchanged' });
    const hadWork = state.view.brief !== null || interruption.hasPending();
    selectedContext = next;
    acceptedContext = null;
    pendingDemonstration = null; lastDirectGraph = null; lastDirectParent = null; forgetSteps(); forgetRun();
    interruption.abort(); resumeStage?.(false); resumeStage = null; resumeChoice?.(null); resumeChoice = null; resumeTaste?.(null); resumeTaste = null;
    options.coverage.revoke(); options.stages.dismissPreview();
    for (const candidate of retained.values()) release(candidate.attempt);
    retained.clear();
    carriedUnmetClauseIds = new Set<string>();
    const ordinaryClauses = state.view.brief?.clauses.filter(clause => !clause.contextDependencies?.length) ?? [];
    const ordinaryIds = new Set(ordinaryClauses.map(clause => clause.clauseId));
    const brief = state.view.brief ? Object.freeze({ ...state.view.brief, context: null,
      clauses: Object.freeze(ordinaryClauses.map(clause => Object.freeze({ ...clause,
        dependsOn: Object.freeze(clause.dependsOn.filter(id => ordinaryIds.has(id))),
        conflictsWith: Object.freeze(clause.conflictsWith.filter(id => ordinaryIds.has(id))), assessment: 'unattempted' as const }))) }) : null;
    const nextEpoch = state.workEpoch + 1;
    update({ brief, currentDraft: null, displayedFrame: null, retainedDrafts: [], ...withdrawAssignmentPublicationReviewV1(state.view.publication),
      presentation: 'live-document', decision: null, execution: state.view.execution === 'stopping' && interruption.hasPending() ? 'stopping' : 'idle',
      inputContext: state.view.inputContext && state.view.source ? Object.freeze({ ...context(), workEpoch: nextEpoch, parentBranchId: null, decisionId: null }) : null,
      successor: state.view.successor ? Object.freeze({ ...state.view.successor, status: 'blocked' }) : null,
      allowance: options.coverage.getSnapshot(), refusal: hadWork || event.type === 'context-invalidated' ? 'stale-context' : null,
      announcement: announce('idle'), reply: null, strength: null }, { graph: baselineGraph, workEpoch: nextEpoch, pendingInput: null, lastInput: null,
      contextCurrent: event.type === 'context-installed' });
    return contextsEqual(selectedContext, next) && (event.type === 'context-invalidated' || state.contextCurrent)
      ? Object.freeze({ code: 'installed' }) : contextRefused('stale-context');
  }
  function stop(): void {
    pendingDemonstration = null; pendingStrength = null; pendingCropReposition = null;
    const shown = finishShownDraft(), working = interruption.hasPending();
    // A second Stop, before the first has settled, must not lose what the first one cut short.
    if (working) interrupted ??= Object.freeze({ before: shown ? null : beforeRun, approved });
    if (state.publicationAttempt) keepStopped = true;
    interruption.abort(); resumeStage?.(false); resumeStage = null; resumeChoice?.(null); resumeChoice = null; resumeTaste?.(null); resumeTaste = null;
    options.coverage.revoke();
    const partial = state.view.decision?.kind === 'partial' ? state.view.decision : null;
    const stopped = { refusal: 'cancelled' as const, announcement: announce('stopped') };
    update({ successor: null, decision: partial, ...withdrawAssignmentPublicationReviewV1(state.view.publication), allowance: options.coverage.getSnapshot(),
      ...(working || state.publicationAttempt ? { ...stopped, execution: 'stopping' as const }
        // The photo changed under Ask: an edit made by hand may be being read as an example, which Stop ends too.
        : state.view.sourceStatus !== 'current' ? { ...stopped, execution: 'stopped' as const }
          : { execution: partial ? 'awaiting-choice' as const : 'idle' as const, ...withoutCancelled() }) },
    { workEpoch: state.workEpoch + 1, pendingInput: null });
  }
  // ── 9. Input dispatch ──────────────────────────────────────────────
  function dispatch(raw: CreativeAssignmentInputV1): CreativeAssignmentDispatchResultV1 {
    // The area-transfer choice is local presentation input, outside the persisted event grammar.
    if (!isExactDataRecord(raw)) return refused('invalid-input');
    const option = Object.getOwnPropertyDescriptor(raw, 'moveWholePhotoOperations');
    let moveWholePhotoOperations: boolean | undefined;
    let parsedRaw = raw;
    if (option) {
      if (raw.type !== 'accept-region'
        || typeof option.value !== 'boolean') return refused('invalid-input');
      moveWholePhotoOperations = option.value;
      const { moveWholePhotoOperations: _move, ...event } = raw;
      parsedRaw = event;
    }
    const input = parseCreativeAssignmentInputV1(parsedRaw);
    if (!input) return refused('invalid-input');
    const availability = state.view.actions[input.type];
    if (!availability.enabled) return refused(availability.reason);
    switch (input.type) {
      case 'submit': case 'steer': return submit(input);
      case 'set-strength': {
        if (!assignmentInputContextsMatchV1(input.context, state.view.inputContext)) return refused('stale-attempt');
        if (state.publicationAttempt) return refused('busy');
        if (lookStepIndex() < 0) return refused('needs-target');
        if (interruption.hasPending()) {
          // Coalesce: keep only the newest strength. A strength draft still rendering is superseded
          // (its abort settles, then `drain` starts this one); a typed request in flight finishes first.
          pendingStrength = input.percent;
          if (activeMode.kind === 'strength' && !state.pendingInput) { interruption.abort(); resumeStage?.(false); resumeStage = null; }
          return Object.freeze({ code: 'queued' });
        }
        return startStrength(input.percent);
      }
      case 'accept-demonstration': {
        const demonstration = pendingDemonstration;
        if (!demonstration || demonstration.reviewId !== input.reviewId
          || !assignmentInputContextsMatchV1(input.context, state.view.inputContext)) return refused('stale-attempt');
        if (interruption.hasPending() || state.publicationAttempt) return refused('busy');
        if (!state.view.brief) return refused('invalid-input');
        pendingDemonstration = null; sourceAdmissionFresh = true; baselineGraph = demonstration.graph; forgetSteps();
        for (const candidate of retained.values()) release(candidate.attempt);
        retained.clear();
        update({ source: demonstration.currentSource, sourceStatus: 'current', decision: null, currentDraft: null, displayedFrame: null, retainedDrafts: [],
          scope: Object.freeze({ kind: 'whole-photo' }), execution: 'idle', publication: 'none', publicationReview: null, refusal: null },
        { graph: demonstration.graph, pendingInput: null });
        start({ type: 'submit', text: state.view.brief.originalText, context: state.view.inputContext }, demonstration.graph, demonstration.baseBranchId, Object.freeze({ kind: 'demonstration' }));
        break;
      }
      case 'start-taste':
        if (!assignmentInputContextsMatchV1(input.context, state.view.inputContext)) return refused('stale-attempt');
        return startTaste(input.instanceId);
      case 'view-taste': {
        if (!resumeTaste || !tasteActivity?.question || state.view.decision?.decisionId !== input.decisionId
          || !assignmentInputContextsMatchV1(input.context, state.view.inputContext)) return refused('stale-attempt');
        const candidate = retained.get(input.branchId);
        if (!candidate || !state.view.decision.branchIds.includes(input.branchId)) return refused('stale-frame');
        void viewTaste(candidate);
        break;
      }
      case 'finish-taste': {
        if (!resumeTaste || state.view.decision?.decisionId !== input.decisionId
          || !assignmentInputContextsMatchV1(input.context, state.view.inputContext)) return refused('stale-attempt');
        const finish = resumeTaste; resumeTaste = null;
        update({ decision: null, execution: 'rendering', announcement: announce('working') }); finish('done');
        break;
      }
      case 'answer-taste': {
        if (!resumeTaste || !tasteActivity?.question || state.view.decision?.decisionId !== input.decisionId
          || !assignmentInputContextsMatchV1(input.context, state.view.inputContext)) return refused('stale-attempt');
        const answer = resumeTaste; resumeTaste = null;
        update({ decision: null, execution: 'rendering', publicationReview: null, announcement: announce('working') });
        answer(input.answer);
        break;
      }
      case 'stop': stop(); break;
      case 'dismiss-preview': dismiss(); break;
      case 'pause': update({ execution: 'pause-requested' }); break;
      case 'set-involvement': {
        if (!state.view.involvement.qualified.includes(input.involvement)) return refused('unsupported');
        const previous = state.view.involvement;
        const pending = assignmentModeWaitsForBoundaryV1(state.view.execution, state.view.publication);
        update({ involvement: Object.freeze({ ...previous, selected: input.involvement,
          effective: pending ? previous.effective : input.involvement, pending: pending ? input.involvement : null,
          revision: previous.revision + 1 }) });
        const decision = state.view.decision;
        if (!pending && decision && canDelegateAssignmentDecisionV1(decision, input.involvement)) {
          update({ decision: null, execution: 'idle', inputContext: Object.freeze({ ...context(), decisionId: null }),
            announcement: announce('draft-ready') });
          const resolve = resumeChoice; resumeChoice = null; resolve?.(state.view.currentDraft?.branchId ?? null);
        }
        break;
      }
      case 'continue': {
        if (!state.view.source) return refused('needs-source');
        // Continue answers a sharing review only once it is approved. Approval alone makes the allowance current, so a
        // review raised after Stop can never be passed by restoring the allowance Stop revoked.
        if (state.view.decision?.kind === 'permission' && options.coverage.getSnapshot().status !== 'current') return refused('permission-required');
        // A permission is restored only for the request it was given to, and only while it still fits the photo, the
        // provider and the model. Anything else runs without it, and the sharing boundary asks again.
        const reviewed = state.view.decision?.kind === 'permission', running = state.view.inputContext;
        const restored = !(reviewed || (interrupted?.approved ?? approved)) || options.coverage.continue(state.view.source).code === 'covered';
        syncAllowance();
        if (resumeStage) {
          if (!restored && reviewed) return refused('permission-required');
          if (!restored && state.lastInput && running) return submit({ ...state.lastInput, context: running });
          const resume = resumeStage; resumeStage = null;
          update({ execution: 'interpreting', decision: null, refusal: null,
            inputContext: Object.freeze({ ...context(), decisionId: null }), announcement: announce('working') }); resume(true);
        } else if (interrupted?.before && state.lastInput) {
          start({ ...state.lastInput, context: context() }, lastDirectGraph, lastDirectParent, lastMode);
        } else {
          interrupted = null;
          update({ execution: 'idle', refusal: null, announcement: announce(state.view.currentDraft ? 'draft-ready' : 'idle') });
        }
        break;
      }
      case 'reconcile-source': {
        if (!sourceAdmissionFresh || !state.view.source || !assignmentSourcesMatchV1(input.source, state.view.source)) return refused('stale-source');
        if (interruption.hasPending()) return refused('busy');
        for (const item of retained.values()) release(item.attempt);
        retained.clear();
        const nextGraph = parseCreativeAssignmentGraphV1({ version: 'creative-assignment-graph-v1', sourceDigest: input.source.sourceDigest,
          operations: [], regions: [], protection: null });
        if (!nextGraph) return refused('invalid-input');
        baselineGraph = nextGraph; keptInSession = false; forgetSteps();
        update({ sourceStatus: 'current', currentDraft: null, retainedDrafts: [], displayedFrame: null, reply: null, strength: null,
          publication: 'none', publicationReview: null, successor: null, decision: null, scope: Object.freeze({ kind: 'whole-photo' }),
          brief: state.view.brief ? Object.freeze({ ...state.view.brief, clauses: Object.freeze([]) }) : null,
          inputContext: null, execution: 'idle', refusal: null, announcement: announce('idle') }, { graph: nextGraph, pendingInput: null });
        break;
      }
      case 'choose-direction': {
        if (resumeTaste) return refused('needs-clarification');
        if (!assignmentInputContextsMatchV1(input.context, state.view.inputContext) || state.view.decision?.decisionId !== input.decisionId) return refused('stale-attempt');
        // A direction answer is a detached local choice, never a Keep or sharing gesture.
        const candidate = retained.get(input.branchId);
        if (!candidate || !state.view.decision.branchIds.includes(input.branchId) || candidate.attempt.workEpoch !== state.workEpoch) return refused('stale-frame');
        if (input.branchId !== state.view.currentDraft?.branchId) {
          if (!options.stages.showRetained || interruption.hasPending()) return refused('busy');
          void selectRetained(markFavorite(candidate, input.decisionId));
          break;
        }
        markFavorite(candidate, input.decisionId);
        update({ decision: null, execution: 'idle', inputContext: Object.freeze({ ...context(), decisionId: null }), announcement: announce('draft-ready') });
        const resolve = resumeChoice; resumeChoice = null; resolve?.(input.branchId);
        break;
      }
      case 'withdraw-clause': {
        if (!assignmentInputContextsMatchV1(input.context, state.view.inputContext)) return refused('stale-attempt');
        const brief = state.view.brief;
        const clause = brief?.clauses.find((row) => row.clauseId === input.clauseId);
        // CP1 §5: withdrawal removes an unmet clause, never work. A clause whose support is
        // executable owns an operation in the graph and may have been kept already; taking it out
        // of the brief would strand that node and rewrite what a person already has. Undo owns
        // that, not the brief, so only a clause this workflow never made is withdrawable.
        if (!brief || !clause || clause.support === 'executable' || clause.support === 'already-satisfied') return refused('invalid-input');
        const next = parseCreativeAssignmentBriefV1({ ...brief, clauses: brief.clauses.filter((row) => row.clauseId !== input.clauseId) });
        if (!next) return refused('invalid-input');
        // It stops being carried by being gone; the remaining carries keep their state.
        carriedUnmetClauseIds = new Set([...carriedUnmetClauseIds].filter((id) => id !== input.clauseId));
        // A standing clause-shaped refusal describes the unmet work a withdrawal is answering, so
        // it may not outlive it: keeping it would state a problem about a clause that is gone, and
        // it holds the one live region this withdrawal has to speak through. Refusals about the
        // source, the allowance or the provider say nothing about clauses and are left alone.
        const answered = state.view.refusal === 'unsupported' || state.view.refusal === 'mark-removal-not-isolated' || state.view.refusal === 'mask-hides-photo'
          || state.view.refusal === 'turn-hides-backdrop'
          || state.view.refusal === 'needs-clarification' || state.view.refusal === 'needs-target';
        update({ brief: next, refusal: answered ? null : state.view.refusal, announcement: announce('clause-withdrawn') });
        break;
      }
      case 'set-scope': {
        if (!assignmentInputContextsMatchV1(input.context, state.view.inputContext)) return refused('stale-attempt');
        const regionId = input.scope.kind === 'region' ? input.scope.regionId : null;
        if (regionId && !state.graph?.regions.some((region) => region.regionId === regionId)) return refused('stale-region');
        update({ scope: input.scope });
        break;
      }
      case 'accept-region': {
        if (!assignmentInputContextsMatchV1(input.context, state.view.inputContext)) return refused('stale-attempt');
        if (!state.view.source || !assignmentSourcesMatchV1(input.region.source, state.view.source)
          || input.region.referenceBranchId !== state.view.currentDraft?.branchId
          || input.region.referenceFrameId !== state.view.displayedFrame?.frameId) return refused('stale-region');
        if (!state.graph) return refused('needs-source');
        if (state.graph.regions.some((region) => region.regionId === input.region.regionId || region.acceptanceId === input.region.acceptanceId)) return refused('ownership-changed');
        const regions = [...state.graph.regions, input.region];
        const live = selectionContext();
        const origins = state.view.currentDraft && draftSelections.get(state.view.currentDraft);
        const moved = new Set(state.graph.operations.filter(operation => {
          const origin = origins?.get(JSON.stringify(operation));
          return moveWholePhotoOperations !== false && operation.scope.kind === 'whole-photo' && live && origin
            && !baselineGraph?.operations.some(kept => JSON.stringify(kept) === JSON.stringify(operation))
            && origin.selection === live.selection && origin.plane === live.plane && origin.metadata === live.metadata;
        }).map(operation => operation.instanceId));
        const scope = Object.freeze({ kind: 'region' as const, regionId: input.region.regionId });
        const relocate = (graph: CreativeAssignmentGraphV1): CreativeAssignmentGraphV1 => {
          const bindings = graph.regions.some(region => region.regionId === input.region.regionId) ? graph.regions : [...graph.regions, input.region];
          const rank = (target: CreativeAssignmentGraphV1['operations'][number]['scope']) => target.kind === 'whole-photo'
            ? -1 : bindings.findIndex(region => region.regionId === target.regionId);
          return { ...graph, regions: bindings,
            operations: graph.operations.map(operation => moved.has(operation.instanceId) ? { ...operation, scope } : operation)
              .sort((left, right) => rank(left.scope) - rank(right.scope)) };
        };
        const nextGraph = parseCreativeAssignmentGraphV1(moved.size ? relocate(state.graph) : { ...state.graph, regions });
        if (!nextGraph) return refused('capacity');
        update({ scope: Object.freeze({ kind: 'region', regionId: input.region.regionId }), decision: null, execution: 'idle',
          inputContext: Object.freeze({ ...context(), decisionId: null }) }, { graph: nextGraph });
        if (moved.size && state.lastInput && state.view.brief) {
          const kinds = new Set(nextGraph.operations.filter(operation => moved.has(operation.instanceId)).map(operation => operation.kind));
          update({ brief: Object.freeze({ ...state.view.brief, clauses: Object.freeze(state.view.brief.clauses.map(clause =>
            clause.scope.kind === 'whole-photo' && clause.operation && kinds.has(clause.operation.kind) ? Object.freeze({ ...clause, scope }) : clause)) }) });
          steps = steps.map(step => mapDraftStep(step, program => readCreativeAssignmentProgramV1(relocate(writeCreativeAssignmentGraphV1(program))) ?? program));
          start(state.lastInput, nextGraph, state.view.currentDraft?.branchId ?? null, { kind: 'region' });
        }
        break;
      }
      default: { const unhandled: never = input; void unhandled; return refused('unsupported'); }
    }
    return Object.freeze({ code: 'accepted' });
  }
  // ── 10. Host events ────────────────────────────────────────────────
  function notify(event: CreativeAssignmentHostEventV1): void {
    if (state.disposed && !(event.type === 'publication-settled' && state.publicationAttempt)) return;
    switch (event.type) {
      case 'demonstration-ready': {
        const demonstration = parseCreativeAssignmentDemonstrationV1(event.demonstration);
        const base = demonstration && retained.get(demonstration.baseBranchId);
        if (!demonstration || !base || !state.view.source || !state.view.brief || state.publicationAttempt || interruption.hasPending()
          || !assignmentSourcesMatchV1(demonstration.previousSource, state.view.source)
          || demonstration.graph.sourceDigest !== base.draft.sourceDigest) return;
        baselineGraph = demonstration.graph;
        pendingDemonstration = demonstration; sourceAdmissionFresh = false; options.coverage.revoke(); options.stages.dismissPreview();
        const decision: CreativeAssignmentDecisionV1 = Object.freeze({ decisionId: demonstration.reviewId, kind: 'demonstration',
          attempt: Object.freeze({ ...base.attempt, source: demonstration.currentSource }), branchIds: Object.freeze([demonstration.baseBranchId]),
          clauseIds: Object.freeze([]), delegatedResolutionAllowed: false });
        update({ source: demonstration.currentSource, sourceStatus: 'changed', presentation: 'live-document', displayedFrame: null,
          ...withdrawAssignmentPublicationReviewV1(state.view.publication), decision, execution: 'awaiting-choice', allowance: options.coverage.getSnapshot(), refusal: null,
          inputContext: Object.freeze({ sourceDigest: demonstration.currentSource.sourceDigest, intentRevision: state.intentRevision,
            workEpoch: state.workEpoch, parentBranchId: demonstration.baseBranchId, decisionId: demonstration.reviewId }), announcement: announce('choice-required') });
        break;
      }
      case 'context-installed': case 'context-invalidated': installContext(event); break;
      case 'source-changed': sourceChanged(event.source ? parseCreativeAssignmentSourceV1(event.source) : null); break;
      case 'source-invalidated': invalidateSource(event.available); break;
      case 'coverage-changed': syncAllowance(); break;
      case 'region-review-started': {
        const frame = parseCreativeAssignmentFrameV1(event.frame);
        const currentFrame = state.view.displayedFrame;
        if (!frame || !currentFrame || !state.view.currentDraft || !state.view.actions['accept-region'].enabled
          || frame.frameId !== currentFrame.frameId || frame.branchId !== currentFrame.branchId
          || frame.graphDigest !== currentFrame.graphDigest || frame.renderGeneration !== currentFrame.renderGeneration
          || !assignmentAttemptsMatchV1(frame.attempt, currentFrame.attempt)) return;
        const evaluation = parseCreativeAssignmentEvaluationV1({ disposition: 'ask', evidence: [],
          decision: { decisionId: event.decisionId, kind: 'target', attempt: frame.attempt,
            branchIds: [frame.branchId], clauseIds: [], delegatedResolutionAllowed: false } });
        if (!evaluation || evaluation.disposition !== 'ask') return;
        update({ decision: evaluation.decision, execution: 'awaiting-choice', ...withdrawAssignmentPublicationReviewV1(state.view.publication),
          inputContext: Object.freeze({ ...context(), decisionId: evaluation.decision.decisionId }),
          announcement: announce('choice-required') });
        break;
      }
      case 'region-review-cancelled': {
        if (state.view.decision?.kind !== 'target' || state.view.decision.decisionId !== event.decisionId) return;
        update({ decision: null, execution: 'idle', inputContext: Object.freeze({ ...context(), decisionId: null }),
          announcement: announce('draft-ready') });
        break;
      }
      case 'publication-review-prepared': {
        const review = parseCreativeAssignmentPublicationReviewV1(event.review);
        const frame = state.view.displayedFrame;
        const candidate = state.view.currentDraft;
        if (!review || !frame || !candidate || interruption.hasPending() || state.publicationAttempt
          || state.view.sourceStatus !== 'current' || !state.view.source || state.view.publication === 'uncertain'
          || review.branchId !== candidate.branchId || review.graphDigest !== candidate.graphDigest
          || review.finalFrameId !== frame.frameId || !assignmentSourcesMatchV1(review.source, state.view.source)) return;
        const retainedCandidate = retained.get(candidate.branchId);
        const proofDigests = retainedCandidate?.evidence.flatMap((item) => item.channel === 'mechanical' && item.status === 'proven' && item.proofDigest ? [item.proofDigest] : []) ?? [];
        if (proofDigests.length === 0 || proofDigests.some((digest) => !review.proofDigests.includes(digest))) return;
        update({ publicationReview: review, publication: 'preparing-review' }, { uncheckedFrameId: null });
        break;
      }
      case 'publication-review-unavailable': {
        if (state.view.publicationReview || state.view.displayedFrame?.frameId !== event.frameId) return;
        update({}, { uncheckedFrameId: event.frameId });
        break;
      }
      case 'publication-started': {
        if (state.publicationAttempt || interruption.hasPending() || !state.view.actions.keep.enabled
          || event.branchId !== state.view.currentDraft?.branchId || event.reviewId !== state.view.publicationReview?.reviewId) return;
        publicationSourceChange = undefined;
        publicationInvalidation = null;
        update({ publication: 'committing' }, { publicationAttempt: Object.freeze({ reviewId: event.reviewId, branchId: event.branchId }) });
        break;
      }
      case 'publication-settled': {
        const active = state.publicationAttempt;
        if (!active || active.reviewId !== event.outcome.reviewId) return;
        const outcome = event.outcome;
        // Stopping a Keep leaves nothing for Continue: the photo is kept, or the draft is still there to keep.
        const stopped = keepStopped ? { refusal: null } : {};
        keepStopped = false;
        if (outcome.code === 'uncertain') {
          update({ publication: 'uncertain', execution: 'idle', ...stopped, publicationReview: null,
            successor: state.view.successor ? Object.freeze({ ...state.view.successor, status: 'blocked' }) : null,
            announcement: announce('recovery-required') }, { publicationAttempt: null });
          break;
        }
        if (outcome.code === 'committed') {
          const anchor = parseCreativeAssignmentSourceV1(outcome.anchor.currentSource);
          if (!anchor || outcome.branchId !== active.branchId || outcome.anchor.ownedGraphDigest !== state.view.currentDraft?.graphDigest) {
            update({ publication: 'uncertain', execution: 'idle', ...stopped, publicationReview: null, announcement: announce('recovery-required') }, { publicationAttempt: null });
            break;
          }
          const keptNow = state.view.currentDraft!.graph;
          const markRemovalKept = keptNow.operations.some(op => op.kind === 'mark-removal');
          const destructiveKept = markRemovalKept || keptNow.operations.some(op =>
            op.kind === 'crop' || op.kind === 'straighten' || op.kind === 'denoise'
            || op.kind === 'frame-subject' || op.kind === 'floor-shadow' || op.kind === 'layer-from-area' || blurToUndo(op) !== null);
          const rebasedGraph = destructiveKept ? parseCreativeAssignmentGraphV1({
            version: 'creative-assignment-graph-v1', sourceDigest: anchor.sourceDigest, operations: [], regions: [], protection: null,
          }) : null;
          // A new pixel source retires the old operation and mask bindings. Unserved whole-photo wording can still
          // open its review after Keep, without carrying any effect, area, or provider authority to the new source.
          const remaining = state.view.brief?.clauses.filter(clause => clause.scope.kind === 'whole-photo'
            && (clause.support === 'unsupported' || clause.support === 'guided')) ?? [];
          const remainingIds = new Set(remaining.map(clause => clause.clauseId));
          const rebasedBrief = rebasedGraph && state.view.brief ? parseCreativeAssignmentBriefV1({
            ...state.view.brief,
            clauses: remaining.map(clause => ({
              ...clause, operation: null, dependsOn: clause.dependsOn.filter(id => remainingIds.has(id)),
              conflictsWith: clause.conflictsWith.filter(id => remainingIds.has(id)),
            })),
          }) : null;
          const executableClauses = (state.view.brief?.clauses ?? []).filter(
            clause => clause.support === 'executable' && !clause.contextDependencies?.length,
          );
          const executableIds = new Set(executableClauses.map(clause => clause.clauseId));
          const firstKeep = baselineGraph !== null
            && baselineGraph.operations.length === 0 && baselineGraph.regions.length === 0;
          const latestText = steps[steps.length - 1]?.text ?? state.view.brief?.originalText ?? '';
          // A kept repair owns a raster layer. The unkept patch belonged to the previous source session. A marked area's
          // binding is offered too; restoreUndoneKeep refuses it unless the host has re-bound it to the restored photo.
          undoableKeep = !markRemovalKept && state.view.source && firstKeep && keptNow.protection === null && latestText.trim().length > 0
            ? Object.freeze({
                width: state.view.source.width,
                height: state.view.source.height,
                graph: keptNow,
                steps: Object.freeze(steps.slice(keptDepth).map(step => mapDraftStep(step, writeCreativeAssignmentGraphV1))),
                clauses: Object.freeze(executableClauses.map(clause => Object.freeze({
                  ...clause,
                  dependsOn: Object.freeze(clause.dependsOn.filter(id => executableIds.has(id))),
                  conflictsWith: Object.freeze(clause.conflictsWith.filter(id => executableIds.has(id))),
                  assessment: 'unattempted' as const,
                }))),
                originalText: state.view.brief?.originalText ?? latestText,
                text: latestText,
              })
            : null;
          if (rebasedGraph) {
            baselineGraph = rebasedGraph;
            keptBrief = null;
            forgetSteps();
            for (const item of retained.values()) release(item.attempt);
            retained.clear();
          } else {
            baselineGraph = state.view.currentDraft!.graph;
            keptBrief = { graph: baselineGraph, brief: state.view.brief };
            // The interpreter never steps back past a kept change; Ask's host undoes the Keep itself.
            keptDepth = steps.length; pendingStrength = null; pendingCropReposition = null;
          }
          keptIsNewest = true; keptInSession = true;
          update({ source: anchor, sourceStatus: 'current', publication: 'committed', publicationReview: null, strength: null,
            ...(state.view.refusal === 'needs-clarification' ? { refusal: null } : stopped),
            ...(rebasedGraph ? { currentDraft: null, retainedDrafts: [], brief: rebasedBrief } : {}),
            presentation: 'live-document', displayedFrame: null, execution: 'idle',
            inputContext: Object.freeze({ ...context(), sourceDigest: anchor.sourceDigest, ...(rebasedGraph ? { parentBranchId: null } : {}) }),
            allowance: options.coverage.getSnapshot(), announcement: announce(state.view.brief?.clauses.some((clause) => clause.required
              && !carriedUnmetClauseIds.has(clause.clauseId)
              && !['mechanically-verified', 'visually-supported', 'human-confirmed'].includes(clause.assessment)) ? 'partial' : 'committed') }, { publicationAttempt: null, ...(rebasedGraph ? { graph: rebasedGraph } : {}) });
          sourceAdmissionFresh = true;
          if (publicationSourceChange !== undefined && (!publicationSourceChange || !assignmentSourcesMatchV1(publicationSourceChange, anchor))) {
            sourceChanged(publicationSourceChange);
          }
        } else {
          const byStop = 'refusal' in stopped;
          update({ publication: byStop ? 'none' : 'refused', publicationReview: null, execution: 'idle', ...stopped }, { publicationAttempt: null });
          // Words that were waiting for this Keep are held when it fails. Words typed after Stop were not waiting for it.
          if (state.pendingInput && !byStop) update({ successor: state.view.successor ? Object.freeze({ ...state.view.successor, status: 'blocked' }) : null }, { pendingInput: null });
          if (publicationSourceChange !== undefined) sourceChanged(publicationSourceChange);
        }
        if (publicationInvalidation !== null) invalidateSource(publicationInvalidation);
        publicationSourceChange = undefined;
        publicationInvalidation = null;
        if (publicationContextChange) {
          const change = publicationContextChange; publicationContextChange = null;
          installContext(change, true);
        }
        applyPendingMode();
        const hidden = event.draftHidden && state.view.sourceStatus === 'current' && state.view.execution === 'idle' && !state.pendingInput
          && state.view.presentation === 'exact-draft' && state.view.currentDraft ? retained.get(state.view.currentDraft.branchId) : undefined;
        if (hidden) void selectRetained(hidden); else drain();
        break;
      }
      default: { const unhandled: never = event; void unhandled; }
    }
  }
  // ── 11. Public controller ──────────────────────────────────────────
  // R71: join the host's displayed-preview channel so the runtime view knows when what a person is
  // looking at is a preview rather than a checked draft. Read-only; it confers no Keep authority.
  const unsubscribeProgressive = options.progressiveDisplay?.subscribe(refreshProgressivePresentation);
  return Object.freeze({
    client: Object.freeze({ getView: () => state.view, getReviewedRegions() {
      if (state.disposed) return null;
      return Object.freeze({ sessionId: state.view.sessionId, assignmentId: state.view.assignmentId,
        viewRevision: state.view.viewRevision,
        source: state.view.source ? Object.freeze({ ...state.view.source }) : null,
        context: state.view.inputContext ? Object.freeze({ ...state.view.inputContext }) : null,
        scope: Object.freeze({ ...state.view.scope }),
        regions: Object.freeze((state.graph?.regions ?? []).map(region => Object.freeze({ ...region,
          source: Object.freeze({ ...region.source }) }))),
      });
    }, subscribe(listener: () => void) {
      if (state.disposed) return () => undefined;
      listeners.add(listener); return () => { listeners.delete(listener); };
    }, dispatch }),
    host: Object.freeze({ notify, installContext(event: Extract<CreativeAssignmentHostEventV1, { type: 'context-installed' }>): CreativeAssignmentContextInstallationResultV1 {
      if (state.disposed) return contextRefused('cancelled');
      // Refuse before the inner install runs: a busy receipt must leave the unseen material
      // uninstalled and undeferred, not queued behind the publication attempt.
      if (state.publicationAttempt) return contextRefused('busy');
      const result = installContext(event);
      return result.code === 'deferred' ? contextRefused('busy') : result;
    }, repositionCrop(crop: CropOperationValueV1): boolean {
      if (state.disposed || state.publicationAttempt || !state.view.currentDraft || !state.graph) return false;
      if (interruption.hasPending()) {
        pendingCropReposition = crop;
        if (activeMode.kind === 'strength' && !state.pendingInput) { interruption.abort(); resumeStage?.(false); resumeStage = null; }
        return true;
      }
      return startCropReposition(crop);
    }, previewLocalWords(text: string): CreativeAssignmentGraphV1 | null {
      const { source, brief, currentDraft, scope } = state.view, graph = state.graph;
      if (state.disposed || state.publicationAttempt || interruption.hasPending() || !state.contextCurrent || !source || !graph || !brief || !currentDraft
        || (options.getOrigin?.(text, graph) ?? 'local') !== 'local') return null;
      const attempt = parseCreativeAssignmentAttemptV1({ sessionId: state.view.sessionId, assignmentId: state.view.assignmentId, intentRevision: state.intentRevision + 1,
        workEpoch: state.workEpoch + 1, attemptId: 'attempt-preview', source, parentBranchId: currentDraft.branchId, origin: 'local' });
      if (!attempt) return null;
      const read = interpretCreativeAssignmentLocallyV1({ attempt, brief: { ...brief, intentRevision: attempt.intentRevision }, graph, currentDraft, scope,
        subjectBackgroundCapability: options.getSubjectBackgroundCapability?.(), text, conversation: conversation() });
      return read.code === 'interpreted' ? read.graph : null;
    }, refersToKeep(text: string): boolean {
      return !state.disposed && keptIsNewest && unkeptStep() === null && !interruption.hasPending() && !state.publicationAttempt
        && creativeAssignmentUndoWordsV1(text, conversation());
    }, rememberEarlierKeep(read: (() => CreativeAssignmentEarlierKeepV1 | null) | null): void {
      readEarlierKeep = state.disposed ? null : read;
    }, peekRestorableKeep(): CreativeAssignmentRestorableKeepV1 | null {
      return state.disposed ? null : undoableKeep;
    }, restoreUndoneKeep(held: CreativeAssignmentRestorableKeepV1 | null): boolean {
      // Called once Ask's host has undone the Keep and admitted the restored photo afresh, which left an
      // empty graph and no steps. The kept edit returns as an unkept draft (no History) with the steps
      // that made it, so "warmer" builds on it and "undo that" walks back through it.
      undoableKeep = null; keptInSession = false;
      if (!held || state.disposed || interruption.hasPending() || state.publicationAttempt || !state.contextCurrent
        || !state.view.source || state.view.sourceStatus !== 'current'
        || state.view.source.width !== held.width || state.view.source.height !== held.height
        || !state.graph || state.graph.operations.length > 0 || state.graph.regions.length > 0 || state.view.currentDraft || steps.length > 0) return false;
      const sourceDigest = state.graph.sourceDigest;
      const rebase = (graph: CreativeAssignmentGraphV1) => parseCreativeAssignmentGraphV1({ ...graph, sourceDigest });
      const graph = rebase(held.graph);
      const restored: DraftStep[] = [];
      for (const step of held.steps) {
        const before = rebase(step.before), reference = rebase(step.reference), after = rebase(step.after);
        const basisBefore = rebase(step.basis.before), basisAfter = rebase(step.basis.after);
        if (!before || !reference || !after || !basisBefore || !basisAfter) return false;
        restored.push(mapDraftStep({ ...step, before, reference, after, basis: Object.freeze({ ...step.basis, before: basisBefore, after: basisAfter }) }, stepProgram));
      }
      const restoredSource = state.view.source;
      if (!graph || graph.regions.some(region => !assignmentSourcesMatchV1(region.source, restoredSource))) return false;
      const restoredBrief = parseCreativeAssignmentBriefV1({
        version: 'creative-assignment-v1',
        assignmentId: state.view.assignmentId,
        originalText: state.view.brief?.originalText ?? held.originalText,
        intentRevision: state.intentRevision,
        involvement: state.view.involvement.effective,
        context: selectedContext?.manifest ?? null,
        clauses: held.clauses,
      });
      if (!restoredBrief) return false;
      start({ type: 'submit', text: held.text, context: context() }, graph, null, Object.freeze({ kind: 'restore', steps: restored, brief: restoredBrief }));
      return interruption.hasPending();
    }, dispose() {
      if (state.disposed) return;
      stop();
      update({}, { disposed: true });
      unsubscribeProgressive?.();
      for (const candidate of retained.values()) release(candidate.attempt);
      retained.clear(); listeners.clear();
    } }),
  });
}
