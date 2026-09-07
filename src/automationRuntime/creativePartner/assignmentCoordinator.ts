import {
  parseCreativeAssignmentAttemptV1, parseCreativeAssignmentBriefV1,
  parseCreativeAssignmentFrameV1, parseCreativeAssignmentGraphV1, parseCreativeAssignmentInputV1,
  parseCreativeAssignmentSourceV1, parseCreativeAssignmentEvidenceV1, parseCreativeAssignmentEvaluationV1,
  parseCreativeAssignmentPublicationReviewV1,
} from '@/lib/automation/agent/creativePartner/assignmentValidation';
import { verifyCreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import type { CreativeAssignmentHostEventV1, CreativeAssignmentInputV1 } from '@/lib/automation/agent/creativePartner/assignmentEvents';
import type {
  CreativeAssignmentControllerV1, CreativeAssignmentCoveragePortV1, CreativeAssignmentDispatchResultV1,
  CreativeAssignmentStagePortsV1, CreativeAssignmentStageRequestV1,
} from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type {
  CreativeAssignmentAttemptV1, CreativeAssignmentBriefV1, CreativeAssignmentDraftV1,
  CreativeAssignmentEvidenceV1, CreativeAssignmentFrameV1, CreativeAssignmentGraphV1,
  CreativeAssignmentRefusalV1, CreativeAssignmentSourceV1,
} from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { assignmentAttemptsMatchV1, assignmentSourcesMatchV1, createAssignmentInterruptionV1 } from './assignmentInterruption';
import {
  assignmentInputContextsMatchV1, createAssignmentLifecycleV1, refreshAssignmentLifecycleV1,
  type AssignmentLifecycleV1, type AssignmentWorkInputV1,
} from './assignmentLifecycle';
import { assignmentModeWaitsForBoundaryV1, canDelegateAssignmentDecisionV1 } from './assignmentScheduling';
import { projectCreativeAssignmentEvidenceV1 } from '@/lib/automation/agent/creativePartner/assignmentEvidence';
import { projectCreativeAssignmentCompletenessV1 } from '@/lib/automation/agent/creativePartner/assignmentCompleteness';

export interface CreativeAssignmentCoordinatorOptionsV1 {
  readonly sessionId: string;
  readonly assignmentId: string;
  readonly source: CreativeAssignmentSourceV1 | null;
  readonly graph: CreativeAssignmentGraphV1 | null;
  readonly stages: CreativeAssignmentStagePortsV1;
  readonly coverage: CreativeAssignmentCoveragePortV1;
  /** Chosen by explicit host routing, never inferred from allowance or local failure. */
  readonly getOrigin?: () => CreativeAssignmentAttemptV1['origin'];
}

interface RetainedCandidate {
  readonly attempt: CreativeAssignmentAttemptV1;
  readonly draft: CreativeAssignmentDraftV1;
  readonly frame: CreativeAssignmentFrameV1;
  readonly evidence: readonly CreativeAssignmentEvidenceV1[];
}

/**
 * W1 local lifecycle. The ports never receive a publication capability. Model stages and
 * automatic refinement stay unqualified until the CP07/08 join; no local refusal falls back.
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
    involvement: 'collaborate', allowance: options.coverage.getSnapshot(),
  });
  const interruption = createAssignmentInterruptionV1();
  const listeners = new Set<() => void>();
  const retained = new Map<string, RetainedCandidate>();
  let resumeStage: ((resume: boolean) => void) | null = null;
  let publicationSourceChange: CreativeAssignmentSourceV1 | null | undefined;
  let publicationInvalidation: boolean | null = null;
  let sourceAdmissionFresh = source !== null;
  let presentationDismissed = false;
  let attemptSerial = 0;

  const refused = (reason: CreativeAssignmentRefusalV1): CreativeAssignmentDispatchResultV1 => Object.freeze({ code: 'refused', reason });
  const announce = (code: NonNullable<CreativeAssignmentViewV1['announcement']>['code']) =>
    Object.freeze({ id: `${state.view.sessionId}:${state.view.viewRevision + 1}`, code });
  function update(view: Partial<CreativeAssignmentViewV1>, internal: Partial<Omit<AssignmentLifecycleV1, 'view'>> = {}): void {
    state = refreshAssignmentLifecycleV1({
      ...state, ...internal,
      view: Object.freeze({ ...state.view, ...view, viewRevision: state.view.viewRevision + 1 }),
    });
    // A listener may issue a new intent. No subsequent stage may rely on the pre-notification state.
    for (const listener of [...listeners]) { try { listener(); } catch { /* Presentation cannot prevent state settlement. */ } }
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
  function dismiss(): void {
    presentationDismissed = true;
    options.stages.dismissPreview();
    update({ presentation: 'live-document', publicationReview: null });
  }
  function current(attempt: CreativeAssignmentAttemptV1): boolean {
    return !state.disposed && state.workEpoch === attempt.workEpoch
      && state.view.sourceStatus === 'current' && state.view.source !== null
      && assignmentSourcesMatchV1(state.view.source, attempt.source)
      && state.view.publication !== 'uncertain' && interruption.isCurrent(attempt);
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
  function stageRefused(reason: CreativeAssignmentRefusalV1): void {
    const rendered = state.view.execution === 'rendering' || state.view.execution === 'evaluating';
    const sourceInvalid = reason === 'stale-source' || reason === 'ownership-changed';
    if (rendered || sourceInvalid) options.stages.dismissPreview();
    if (sourceInvalid) { sourceAdmissionFresh = false; options.coverage.revoke(); }
    update({ execution: 'idle', decision: null, refusal: reason,
      ...(rendered || sourceInvalid ? { presentation: 'live-document' as const, displayedFrame: null, publicationReview: null } : {}),
      ...(sourceInvalid ? { sourceStatus: 'changed' as const, allowance: options.coverage.getSnapshot() } : {}),
      announcement: announce(reason === 'stale-source' ? 'source-changed' : 'idle') });
  }
  function covered(attempt: CreativeAssignmentAttemptV1, stage: 'interpret' | 'propose' | 'evaluate'): boolean {
    if (attempt.origin === 'local') return true;
    const admission = options.coverage.admit(attempt, stage);
    syncAllowance();
    if (admission.code === 'refused') { stageRefused(admission.reason); return false; }
    return current(attempt);
  }
  function candidateMatches(attempt: CreativeAssignmentAttemptV1, draft: CreativeAssignmentDraftV1): boolean {
    return draft.assignmentId === attempt.assignmentId && draft.intentRevision === attempt.intentRevision
      && draft.parentBranchId === attempt.parentBranchId && draft.sourceDigest === state.graph?.sourceDigest
      && draft.graph.sourceDigest === state.graph?.sourceDigest;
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
        && (item.kind === 'whole-photo-exact' || item.kind === 'preserve-complement'))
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
  async function run(input: AssignmentWorkInputV1, attempt: CreativeAssignmentAttemptV1, signal: AbortSignal): Promise<void> {
    let keptResources = false;
    try {
      if (!state.graph) return;
      const initialBrief: CreativeAssignmentBriefV1 = Object.freeze({ version: 'creative-assignment-v1',
        assignmentId: attempt.assignmentId, originalText: state.view.brief?.originalText ?? input.text, intentRevision: attempt.intentRevision,
        clauses: state.view.brief?.clauses ?? [], context: state.view.brief?.context ?? null,
        involvement: state.view.involvement.effective });
      let request: CreativeAssignmentStageRequestV1 = { attempt, brief: initialBrief, graph: state.graph, currentDraft: state.view.currentDraft, scope: state.view.scope };
      if (!await boundary(attempt)) return;
      const observed = await options.stages.observe(request, signal);
      if (!await boundary(attempt)) return;
      if (observed.code === 'refused') { stageRefused(observed.reason); return; }
      const observedSource = parseCreativeAssignmentSourceV1(observed.source);
      if (!observedSource || !assignmentSourcesMatchV1(observedSource, attempt.source)) {
        sourceChanged(observedSource); return;
      }
      update({ execution: 'interpreting' });
      if (!current(attempt) || !covered(attempt, 'interpret')) return;
      const interpreted = await options.stages.interpret({ ...request, text: input.text }, signal);
      if (!await boundary(attempt)) return;
      if (interpreted.code === 'refused') { stageRefused(interpreted.reason); return; }
      const brief = parseCreativeAssignmentBriefV1(interpreted.brief);
      const interpretedGraph = parseCreativeAssignmentGraphV1(interpreted.graph);
      if (!brief || !interpretedGraph || brief.assignmentId !== attempt.assignmentId
        || brief.intentRevision !== attempt.intentRevision || interpretedGraph.sourceDigest !== request.graph.sourceDigest) {
        stageRefused('invalid-input'); return;
      }
      request = { ...request, brief, graph: interpretedGraph };
      update({ brief, execution: 'proposing' });
      if (!current(attempt) || !covered(attempt, 'propose')) return;
      const proposed = await options.stages.propose(request, signal);
      if (!await boundary(attempt)) return;
      if (proposed.code === 'refused') { stageRefused(proposed.reason); return; }
      // W1 renders one explicitly requested local direction. Model alternatives join in W3.
      if (proposed.drafts.length !== 1) { stageRefused('unsupported'); return; }
      const draft = await verifyCreativeAssignmentDraftV1(proposed.drafts[0]);
      if (!await boundary(attempt)) return;
      if (!draft || !candidateMatches(attempt, draft)) { stageRefused('invalid-input'); return; }
      update({ execution: 'rendering' });
      if (!current(attempt)) return;
      const rendered = await options.stages.render({ ...request, draft }, signal);
      if (!await boundary(attempt)) return;
      if (rendered.code === 'refused') { stageRefused(rendered.reason); return; }
      const shownDraft = await verifyCreativeAssignmentDraftV1(rendered.draft);
      if (!await boundary(attempt)) return;
      const frame = parseCreativeAssignmentFrameV1(rendered.frame);
      const evidence = rendered.evidence.map((item) => parseCreativeAssignmentEvidenceV1(item));
      if (!shownDraft || !frame || !candidateMatches(attempt, shownDraft)
        || shownDraft.branchId !== draft.branchId || shownDraft.graphDigest !== draft.graphDigest
        || !frameMatches(attempt, draft, frame) || evidence.some((item) => item === null)
        || !evidenceMatches(draft, frame, evidence as CreativeAssignmentEvidenceV1[])) {
        stageRefused('proof-unavailable'); return;
      }
      const checkedEvidence = Object.freeze(evidence as CreativeAssignmentEvidenceV1[]);
      update({ execution: 'evaluating' });
      if (!current(attempt) || !covered(attempt, 'evaluate')) return;
      const evaluated = await options.stages.evaluate({ ...request, draft, frame, evidence: checkedEvidence }, signal);
      if (!await boundary(attempt)) return;
      if (evaluated.code === 'refused') { stageRefused(evaluated.reason); return; }
      const evaluation = parseCreativeAssignmentEvaluationV1(evaluated.evaluation);
      if (!evaluation) { stageRefused('invalid-input'); return; }
      if (evaluation.disposition === 'revise') { stageRefused('unsupported'); return; }
      if (evaluation.disposition === 'stop') { stageRefused('proof-unavailable'); return; }
      if (evaluation.disposition === 'ask' && !assignmentAttemptsMatchV1(evaluation.decision.attempt, attempt)) {
        stageRefused('stale-attempt'); return;
      }
      if (evaluation.disposition !== 'ask' && evaluation.branchId !== draft.branchId && evaluation.branchId !== null) {
        stageRefused('stale-frame'); return;
      }
      const mergedEvidence = Object.freeze([...new Map([...checkedEvidence, ...evaluation.evidence].map((item) => [item.evidenceId, item])).values()]);
      const projection = projectCreativeAssignmentEvidenceV1({ draft, frame, currentAttempt: attempt,
        contextManifestDigest: brief.context?.manifestDigest ?? null, evidence: mergedEvidence });
      if (projection.status !== 'checked') { stageRefused('proof-unavailable'); return; }
      const completeness = projectCreativeAssignmentCompletenessV1(brief, projection);
      const assessedBrief = Object.freeze({ ...brief, clauses: Object.freeze(brief.clauses.map((clause) =>
        Object.freeze({ ...clause, assessment: completeness.clauses.find((row) => row.clauseId === clause.clauseId)!.assessment }))) });
      const candidate = Object.freeze({ attempt, draft, frame, evidence: mergedEvidence });
      retain(candidate); keptResources = true;
      const decision = evaluation.disposition === 'ask'
        ? canDelegateAssignmentDecisionV1(evaluation.decision, state.view.involvement.effective) ? null : evaluation.decision : evaluation.disposition === 'no-change'
        ? Object.freeze({ decisionId: `${attempt.attemptId}:no-change`, kind: 'no-change' as const, attempt,
          branchIds: Object.freeze([draft.branchId]), clauseIds: evaluation.clauseIds, delegatedResolutionAllowed: false }) : null;
      update({ brief: assessedBrief, currentDraft: draft, displayedFrame: frame, retainedDrafts: Object.freeze([...retained.values()].map((item) => item.draft)),
        decision, execution: decision ? 'awaiting-choice' : 'idle',
        presentation: presentationDismissed ? 'live-document' : 'exact-draft',
        publication: 'none', publicationReview: null,
        inputContext: Object.freeze({ ...context(), parentBranchId: draft.branchId, decisionId: decision?.decisionId ?? null }),
        announcement: announce(decision ? 'choice-required' : completeness.status === 'partial' ? 'partial' : 'draft-ready') }, { graph: draft.graph });
      if (presentationDismissed && current(attempt)) options.stages.dismissPreview();
    } catch {
      if (current(attempt)) stageRefused('proof-unavailable');
    } finally {
      if (!keptResources) release(attempt);
      if (interruption.settle(attempt)) {
        resumeStage = null;
        if (!state.disposed) {
          if (state.view.execution === 'stopping') update({ execution: state.publicationAttempt ? 'stopping' : 'stopped', announcement: announce('stopped') });
          drain();
        }
      }
    }
  }
  function start(input: AssignmentWorkInputV1): void {
    if (state.disposed || interruption.hasPending() || state.publicationAttempt || !state.view.source || !state.graph) return;
    const nextEpoch = state.workEpoch + 1;
    const attempt = parseCreativeAssignmentAttemptV1({ sessionId: state.view.sessionId, assignmentId: state.view.assignmentId,
      intentRevision: state.intentRevision + 1, workEpoch: nextEpoch, attemptId: `attempt-${++attemptSerial}`,
      source: state.view.source, parentBranchId: state.view.currentDraft?.branchId ?? null, origin: options.getOrigin?.() ?? 'local' });
    if (!attempt) { stageRefused('invalid-input'); return; }
    const signal = interruption.begin(attempt);
    if (!signal) return;
    presentationDismissed = false;
    update({ execution: 'interpreting', successor: null, decision: null, publicationReview: null, refusal: null,
      publication: 'none', announcement: announce('working'),
      inputContext: Object.freeze({ sourceDigest: attempt.source.sourceDigest, intentRevision: attempt.intentRevision,
        workEpoch: nextEpoch, parentBranchId: attempt.parentBranchId, decisionId: null }) },
    { workEpoch: nextEpoch, intentRevision: attempt.intentRevision, lastInput: input, pendingInput: null });
    void run(input, attempt, signal);
  }
  function drain(): void {
    if (state.disposed || interruption.hasPending() || state.publicationAttempt || state.view.sourceStatus !== 'current'
      || state.view.publication === 'uncertain' || state.view.execution === 'stopped'
      || state.view.execution === 'stopping' || state.view.execution === 'paused') return;
    const pending = state.pendingInput;
    if (pending) start({ ...pending, context: context() });
  }
  function submit(input: AssignmentWorkInputV1): CreativeAssignmentDispatchResultV1 {
    if (input.context !== null && !assignmentInputContextsMatchV1(input.context, state.view.inputContext)) return refused('stale-attempt');
    if (input.context === null && state.view.inputContext !== null) return refused('stale-attempt');
    if (state.publicationAttempt || interruption.hasPending()) {
      const successorContext = input.context ?? context();
      update({ successor: Object.freeze({ text: input.text, context: successorContext, status: 'queued' }) }, { pendingInput: input });
      if (!state.publicationAttempt) { interruption.abort(); resumeStage?.(false); resumeStage = null; }
      return Object.freeze({ code: 'queued' });
    }
    start(input);
    return Object.freeze({ code: 'accepted' });
  }
  function sourceChanged(next: CreativeAssignmentSourceV1 | null): void {
    if (state.publicationAttempt) {
      // Expected publication changes and unrelated human changes are reconciled against its proven outcome.
      publicationSourceChange = next;
      return;
    }
    sourceAdmissionFresh = next !== null;
    if (next && state.view.source && state.view.sourceStatus === 'current' && assignmentSourcesMatchV1(next, state.view.source)) return;
    interruption.abort(); resumeStage?.(false); resumeStage = null;
    options.coverage.revoke();
    options.stages.dismissPreview();
    update({ source: next, sourceStatus: next ? 'changed' : 'unavailable', presentation: 'live-document',
      displayedFrame: null, publicationReview: null, decision: null, execution: 'idle',
      successor: state.view.successor ? Object.freeze({ ...state.view.successor, status: 'blocked' }) : null,
      allowance: options.coverage.getSnapshot(), refusal: next ? 'stale-source' : 'needs-source', announcement: announce('source-changed') }, { workEpoch: state.workEpoch + 1 });
  }
  function invalidateSource(available: boolean): void {
    if (state.publicationAttempt) { publicationInvalidation = available; return; }
    sourceAdmissionFresh = false;
    interruption.abort(); resumeStage?.(false); resumeStage = null;
    options.coverage.revoke(); options.stages.dismissPreview();
    update({ sourceStatus: available ? 'changed' : 'unavailable', presentation: 'live-document',
      displayedFrame: null, publicationReview: null, decision: null, execution: 'idle',
      successor: state.view.successor ? Object.freeze({ ...state.view.successor, status: 'blocked' }) : null,
      allowance: options.coverage.getSnapshot(), refusal: available ? 'stale-source' : 'needs-source',
      announcement: announce('source-changed') }, { workEpoch: state.workEpoch + 1 });
  }
  function stop(): void {
    interruption.abort(); resumeStage?.(false); resumeStage = null;
    options.coverage.revoke();
    update({ execution: interruption.hasPending() || state.publicationAttempt ? 'stopping' : 'stopped',
      successor: null, decision: null, publicationReview: null, allowance: options.coverage.getSnapshot(),
      refusal: 'cancelled', announcement: announce('stopped') }, { workEpoch: state.workEpoch + 1, pendingInput: null });
  }
  function dispatch(raw: CreativeAssignmentInputV1): CreativeAssignmentDispatchResultV1 {
    const input = parseCreativeAssignmentInputV1(raw);
    if (!input) return refused('invalid-input');
    const availability = state.view.actions[input.type];
    if (!availability.enabled) return refused(availability.reason);
    switch (input.type) {
      case 'submit': case 'steer': return submit(input);
      case 'answer-taste': return refused('unsupported');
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
        }
        break;
      }
      case 'continue': {
        if (!state.view.source) return refused('needs-source');
        if (state.view.allowance.allowanceId !== null) {
          const admitted = options.coverage.continue(state.view.source);
          syncAllowance();
          if (admitted.code === 'refused') return admitted;
        }
        if (resumeStage) {
          const resume = resumeStage; resumeStage = null;
          update({ execution: 'interpreting', refusal: null, announcement: announce('working') }); resume(true);
        } else {
          const unfinished = state.lastInput && state.view.currentDraft?.intentRevision !== state.intentRevision;
          update({ execution: 'idle', refusal: null, announcement: announce(state.view.currentDraft ? 'draft-ready' : 'idle') });
          // Explicit Continue may retry interrupted work against fresh bindings. A settled draft is not rerun.
          if (unfinished && state.lastInput) start({ ...state.lastInput, context: context() });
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
        update({ sourceStatus: 'current', currentDraft: null, retainedDrafts: [], displayedFrame: null,
          publication: 'none', publicationReview: null, successor: null, decision: null, scope: Object.freeze({ kind: 'whole-photo' }),
          brief: state.view.brief ? Object.freeze({ ...state.view.brief, clauses: Object.freeze([]) }) : null,
          inputContext: null, execution: 'idle', refusal: null, announcement: announce('idle') }, { graph: nextGraph, pendingInput: null });
        break;
      }
      case 'choose-direction': {
        if (!assignmentInputContextsMatchV1(input.context, state.view.inputContext) || state.view.decision?.decisionId !== input.decisionId) return refused('stale-attempt');
        // A direction answer is a detached local choice, never a Keep or sharing gesture.
        if (input.branchId !== state.view.currentDraft?.branchId || !state.view.decision.branchIds.includes(input.branchId)) return refused('stale-frame');
        update({ decision: null, execution: 'idle', inputContext: Object.freeze({ ...context(), decisionId: null }), announcement: announce('draft-ready') });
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
        const nextGraph = parseCreativeAssignmentGraphV1({ ...state.graph, regions });
        if (!nextGraph) return refused('capacity');
        update({ scope: Object.freeze({ kind: 'region', regionId: input.region.regionId }), decision: null, execution: 'idle',
          inputContext: Object.freeze({ ...context(), decisionId: null }) }, { graph: nextGraph });
        break;
      }
      default: { const unhandled: never = input; void unhandled; return refused('unsupported'); }
    }
    return Object.freeze({ code: 'accepted' });
  }
  function notify(event: CreativeAssignmentHostEventV1): void {
    if (state.disposed && !(event.type === 'publication-settled' && state.publicationAttempt)) return;
    switch (event.type) {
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
        update({ decision: evaluation.decision, execution: 'awaiting-choice', publicationReview: null,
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
        update({ publicationReview: review, publication: 'preparing-review' });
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
        const stopped = state.view.execution === 'stopping' || state.view.execution === 'stopped';
        if (outcome.code === 'uncertain') {
          update({ publication: 'uncertain', execution: stopped ? 'stopped' : 'idle', publicationReview: null,
            successor: state.view.successor ? Object.freeze({ ...state.view.successor, status: 'blocked' }) : null,
            announcement: announce('recovery-required') }, { publicationAttempt: null });
          break;
        }
        if (outcome.code === 'committed') {
          const anchor = parseCreativeAssignmentSourceV1(outcome.anchor.currentSource);
          if (!anchor || outcome.branchId !== active.branchId || outcome.anchor.ownedGraphDigest !== state.view.currentDraft?.graphDigest) {
            update({ publication: 'uncertain', publicationReview: null, announcement: announce('recovery-required') }, { publicationAttempt: null });
            break;
          }
          update({ source: anchor, sourceStatus: 'current', publication: 'committed', publicationReview: null,
            presentation: 'live-document', displayedFrame: null, execution: stopped ? 'stopped' : 'idle',
            inputContext: Object.freeze({ ...context(), sourceDigest: anchor.sourceDigest }),
            allowance: options.coverage.getSnapshot(), announcement: announce(state.view.brief?.clauses.some((clause) => clause.required
              && !['mechanically-verified', 'visually-supported', 'human-confirmed'].includes(clause.assessment)) ? 'partial' : 'committed') }, { publicationAttempt: null });
          sourceAdmissionFresh = true;
          if (publicationSourceChange !== undefined && (!publicationSourceChange || !assignmentSourcesMatchV1(publicationSourceChange, anchor))) {
            sourceChanged(publicationSourceChange);
          }
        } else {
          update({ publication: 'refused', publicationReview: null, execution: stopped ? 'stopped' : 'idle' }, { publicationAttempt: null });
          if (state.pendingInput) update({ successor: state.view.successor ? Object.freeze({ ...state.view.successor, status: 'blocked' }) : null }, { pendingInput: null });
          if (publicationSourceChange !== undefined) sourceChanged(publicationSourceChange);
        }
        if (publicationInvalidation !== null) invalidateSource(publicationInvalidation);
        publicationSourceChange = undefined;
        publicationInvalidation = null;
        applyPendingMode();
        drain();
        break;
      }
      default: { const unhandled: never = event; void unhandled; }
    }
  }
  return Object.freeze({
    client: Object.freeze({ getView: () => state.view, subscribe(listener: () => void) {
      if (state.disposed) return () => undefined;
      listeners.add(listener); return () => { listeners.delete(listener); };
    }, dispatch }),
    host: Object.freeze({ notify, dispose() {
      if (state.disposed) return;
      stop();
      update({}, { disposed: true });
      for (const candidate of retained.values()) release(candidate.attempt);
      retained.clear(); listeners.clear();
    } }),
  });
}
