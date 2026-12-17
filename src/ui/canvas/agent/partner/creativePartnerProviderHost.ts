import type { CreativeAssignmentStageRequestV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentSourceV1, CreativeAssignmentRefusalV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import type { CreativePartnerProviderV1 } from '@/lib/automation/agent/creativePartner/providerTypes';
import { createCreativePartnerProviderStagesV1, type CreativePartnerProviderStageOptionsV1 } from '@/lib/automation/agent/creativePartner/providerStageComposition';
import { canonicalCreativePartnerProviderV1 } from '@/lib/automation/agent/creativePartner/providerValidation';
import { applyCreativeAssignmentOperationValuesV1, interpretCreativeAssignmentForModelV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { applyCreativeAssignmentContextV1 } from '@/lib/automation/agent/creativePartner/contextInfluence';
import { evaluateCreativeAssignmentModelV1 } from '@/lib/automation/agent/creativePartner/assignmentSemanticReview';
import { agentBrowserProviderTurnAvailable, AGENT_BROWSER_PROVIDER_MODELS_V1 } from '@/lib/automation/provider/agentBrowserProviderTurn';
import { runCreativePartnerBrowserTurnV1 } from '@/lib/automation/provider/creativePartnerBrowserTurn';
import type { CreativePartnerProviderControlsV1, CreativePartnerProviderViewV1 } from './creativePartnerCanvasTypes';

/** Private sharing tickets and source lineage stay beside the native host, outside presentation. */
export function createCreativePartnerProviderHostV1(options: Readonly<{
  localStages: CreativePartnerProviderStageOptionsV1['localStages'];
  capture: CreativePartnerProviderStageOptionsV1['capture'];
  contextIsCurrent?: CreativePartnerProviderStageOptionsV1['host']['contextIsCurrent'];
  contextDispatch?: CreativePartnerProviderStageOptionsV1['contextDispatch'];
  getAssignment: () => CreativeAssignmentViewV1;
  isCurrent: () => boolean;
  onCoverageChanged: () => void;
  continueReviewed: () => void;
}>) {
  let provider: CreativePartnerProviderV1 = 'openai';
  let disposed = false, sequence = 0;
  let pendingAbort: AbortController | null = null;
  let request: CreativeAssignmentStageRequestV1 | null = null;
  let reviewId: string | null = null;
  let status: CreativePartnerProviderViewV1['status'] = 'idle';
  let failure: CreativeAssignmentRefusalV1 | null = null;
  const sources: CreativeAssignmentSourceV1[] = [];
  const listeners = new Set<() => void>();
  const equal = (a: unknown, b: unknown) => canonicalCreativePartnerProviderV1(a) === canonicalCreativePartnerProviderV1(b);
  const cancelled = Object.freeze({ code: 'refused', reason: 'cancelled' } as const);
  const composition = createCreativePartnerProviderStagesV1({
    localStages: options.localStages, capture: options.capture,
    transport: runCreativePartnerBrowserTurnV1, contextDispatch: options.contextDispatch,
    applyOperations: applyCreativeAssignmentOperationValuesV1,
    evaluateModel: evaluateCreativeAssignmentModelV1,
    // The model route reads the same bounded photographic vocabulary and the same checked
    // Context projection as the local path. Interpretation stays inert: only a separately
    // reviewed provider proposal can enter the native graph.
    async interpretModel(request, signal) {
      if (signal.aborted) return cancelled;
      const interpreted = interpretCreativeAssignmentForModelV1(request);
      if (interpreted.code !== 'interpreted') return interpreted;
      return signal.aborted ? cancelled : applyCreativeAssignmentContextV1({ ...request, brief: interpreted.brief, graph: interpreted.graph });
    },
    host: {
      sourceIsCovered(source, roots) {
        return options.isCurrent() && sources.some(held => equal(held, source))
          && sources.length > 0 && roots.some(root => equal(root, sources[0]));
      },
      attemptIsCurrent(attempt) {
        const view = options.getAssignment(), context = view.inputContext;
        return !disposed && options.isCurrent() && view.sourceStatus === 'current' && !!context
          && view.sessionId === attempt.sessionId && view.assignmentId === attempt.assignmentId
          && context.workEpoch === attempt.workEpoch && context.intentRevision === attempt.intentRevision
          && equal(view.source, attempt.source);
      },
      recipientIsCurrent: (to, model) => to === provider && model === AGENT_BROWSER_PROVIDER_MODELS_V1[provider],
      contextIsCurrent: context => options.isCurrent() && (options.contextIsCurrent ? options.contextIsCurrent(context)
        : context === null && options.getAssignment().brief?.context == null),
    },
    onCoverageChanged() { options.onCoverageChanged(); refresh(); },
  });
  let snapshot: CreativePartnerProviderViewV1;
  function refresh() {
    if (disposed) return;
    const pending = composition.getSharingReview();
    snapshot = Object.freeze({ route: composition.getOrigin(), provider, model: AGENT_BROWSER_PROVIDER_MODELS_V1[provider],
      available: agentBrowserProviderTurnAvailable(), status, failure,
      review: pending && reviewId ? Object.freeze({ reviewId, scope: pending.review.scope,
        images: pending.images, allowance: composition.coverage.getSnapshot() }) : null });
    for (const listener of listeners) listener();
  }
  const cancel = () => {
    sequence++; pendingAbort?.abort(); pendingAbort = null; request = null; reviewId = null;
    composition.cancelSharing(); status = 'idle'; failure = null; refresh();
  };
  const controls = Object.freeze<CreativePartnerProviderControlsV1>({
    getView: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    setRoute(route) {
      const view = options.getAssignment();
      if (disposed || view.publication === 'committing' || !['idle', 'stopped', 'paused'].includes(view.execution)
        || route === 'model' && !agentBrowserProviderTurnAvailable()) return;
      cancel(); composition.coverage.revoke(); composition.setRoute(route); refresh();
    },
    setProvider(value) {
      const view = options.getAssignment();
      if (disposed || view.publication === 'committing' || !['idle', 'stopped', 'paused'].includes(view.execution)) return;
      cancel(); composition.coverage.revoke(); provider = value; refresh();
    },
    approve(id) {
      const view = options.getAssignment(), pending = composition.getSharingReview();
      if (disposed || id !== reviewId || status !== 'ready' || !pending || !request
        || view.decision?.kind !== 'permission' || !equal(view.decision.attempt, request.attempt)) return false;
      if (!composition.approveSharing(pending.review.token)) { status = 'failed'; failure = 'permission-required'; refresh(); return false; }
      reviewId = null; request = null; status = 'idle'; refresh();
      options.continueReviewed();
      return true;
    },
    cancel,
  });
  refresh();
  return Object.freeze({
    composition, controls,
    bindSource(source: CreativeAssignmentSourceV1) { cancel(); composition.coverage.revoke(); sources.splice(0, sources.length, source); },
    recordCommitted(source: CreativeAssignmentSourceV1) { sources.push(source); },
    async sharingNeeded(next: CreativeAssignmentStageRequestV1) {
      cancel(); const epoch = ++sequence; const abort = new AbortController(); pendingAbort = abort;
      request = next; status = 'preparing'; refresh();
      let result: Awaited<ReturnType<typeof composition.prepareSharing>>;
      try { result = await composition.prepareSharing(next, { provider, model: AGENT_BROWSER_PROVIDER_MODELS_V1[provider] }, abort.signal); }
      catch { result = { code: 'refused', reason: 'provider-unavailable' }; }
      if (disposed || abort.signal.aborted || epoch !== sequence) return;
      if ('code' in result) { status = 'failed'; failure = result.reason; }
      else { reviewId = `sharing-${epoch}`; status = 'ready'; }
      refresh();
    },
    assignmentChanged() {
      if (!request) return;
      const decision = options.getAssignment().decision;
      if (decision?.kind !== 'permission' || !equal(decision.attempt, request.attempt)) cancel();
    },
    invalidate() { cancel(); composition.coverage.revoke(); },
    dispose() { cancel(); disposed = true; composition.dispose(); sources.length = 0; listeners.clear(); },
  });
}
