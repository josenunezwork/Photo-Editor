import type { RetainedDirectionsWorkspaceHostV1 } from '@/ui/automation/agentRun/creative/instruments/retainedDirectionsWorkspaceController';
import { createId } from '@/model/Layer';
import type {
  CreativeCandidateIdentityV1, CreativeDisplayedCandidateHandleV1,
  CreativeDraftBindingV1, CreativeCandidateRecordV1, CreativeSourceStampV1, CreativeTypedCandidateV1, CreativeCorrectionCompileContextV1, CreativeCorrectionIntentV1, CreativePlanningImagePartV1,
  CreativeCanvasSessionControllerV1, CreativeLightBalanceIntentV1,
  CreativePublicationOutcomeV1,
  CreativeSessionViewV1,
  CreativePreparedCandidateV1, CreativeSessionCoordinatorPortsV1, CreativeSessionCoordinatorV1, CreativePreparedAcceptanceV1,
} from '@/lib/automation/agent/creative/creativeSessionTypes';
import { reduceCreativeSessionV1 } from '@/lib/automation/agent/creative/creativeSessionReducer';

export type { CreativePreparedCandidateV1, CreativeCoordinatorHostV1, CreativeSessionCoordinatorPortsV1,
  CreativeSessionCoordinatorV1, CreativeCanvasSessionControllerV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';

/** Inert presentation data and bounded local captures for the existing workspace adapters. */
export interface CreativeWorkspaceSessionContextV1 {
  readonly sessionId: string;
  readonly intentRevision: number;
  readonly sequence: number;
  readonly source: CreativeSourceStampV1;
  readonly assignmentId: string;
  readonly sourceDigest: string;
  readonly candidate: CreativeCandidateRecordV1 | null;
  readonly reference: CreativeCandidateRecordV1 | null;
  readonly retainedCandidates: readonly CreativeCandidateRecordV1[];
  readonly treatment: CreativeTypedCandidateV1 | null;
  readonly lightBalance: CreativeLightBalanceIntentV1 | null;
  readonly comparing?: boolean;
  readonly displayedCandidateAvailable?: boolean;
  readonly lastSettlement: Readonly<{ candidate: CreativeCandidateRecordV1; outcome: Extract<CreativePublicationOutcomeV1, { code: 'committed' }>; sourceDigest: string; createdAt: number }> | null;
  readonly correctionContext: CreativeCorrectionCompileContextV1 | null;
}
export interface CreativeWorkspaceSessionControllerV1 extends CreativeCanvasSessionControllerV1 {
  getContext(): CreativeWorkspaceSessionContextV1;
  createDirectionsHost(): RetainedDirectionsWorkspaceHostV1 | null;
  captureImage(role: CreativePlanningImagePartV1['role']): Promise<Readonly<{ blob: Blob; part: CreativePlanningImagePartV1 }> | null>;
  observeSettlementUndo(commandId: string, onUndo: () => void): boolean;
  previewTreatment(treatment: CreativeTypedCandidateV1): Promise<boolean>;
  previewCorrection(intent: CreativeCorrectionIntentV1): Promise<boolean>;
}

/** Equality is local view binding, never an execution proof. */
export function creativeDraftBindingsMatchV1(left: CreativeDraftBindingV1 | null, right: CreativeDraftBindingV1 | null): boolean {
  return left !== null && right !== null && left.candidateId === right.candidateId
    && left.referenceCandidateId === right.referenceCandidateId && left.intentSequence === right.intentSequence
    && left.regionAcceptanceId === right.regionAcceptanceId
    && left.source.documentId === right.source.documentId && left.source.revision === right.source.revision
    && left.source.generation === right.source.generation && left.source.resourceGeneration === right.source.resourceGeneration
    && left.source.snapshotId === right.source.snapshotId;
}

/**
 * Serial intent ownership around CC1's reducer. Rendering/measurement never
 * publishes. Every Keep is a separate method reached by a labelled UI gesture.
 */
export function createCreativeSessionCoordinatorV1(ports: CreativeSessionCoordinatorPortsV1): CreativeSessionCoordinatorV1 {
  let state = ports.initialState;
  let controller: AbortController | null = null;
  let prepared: CreativePreparedCandidateV1 | null = null;
  let frame: CreativeDisplayedCandidateHandleV1 | null = null;
  let proof: CreativePreparedAcceptanceV1 | null = null;
  let disposed = false;
  let restoring = false;
  const listeners = new Set<() => void>();
  const emit = (): void => { for (const listener of listeners) { try { listener(); } catch { /* Observers cannot authorize a transition. */ } } };
  const event = (next: Parameters<typeof reduceCreativeSessionV1>[1]): void => { state = reduceCreativeSessionV1(state, next); emit(); };
  const displayedBinding = (): CreativeDraftBindingV1 | null => {
    const candidate = state.currentCandidate;
    if (!candidate) return null;
    return Object.freeze({ candidateId: candidate.identity.candidateId,
      referenceCandidateId: candidate.identity.referenceCandidateId, source: state.source,
      intentSequence: candidate.identity.sequence, regionAcceptanceId: state.region?.acceptanceId ?? null });
  };
  const currentFrame = (): boolean => prepared !== null && frame !== null
    && ports.host.displayedCandidateIsCurrent(frame, prepared.head, prepared.candidate.identity.candidateId, prepared.candidate.identity.sequence);
  const getView = (): CreativeSessionViewV1 => {
    const busy = restoring || state.phase === 'computing' || state.phase === 'accepting';
    const blocked = disposed || state.phase === 'stopped' || state.phase === 'stale' || state.phase === 'recovery-required' || ports.host.recoveryRequired();
    const visible = !blocked && (currentFrame() || state.phase === 'kept');
    const action = (enabled: boolean) => Object.freeze({ enabled, reason: enabled ? null : state.refusal });
    return Object.freeze({ phase: state.phase,
      displayedBinding: displayedBinding(), draftBinding: null,
      regionStatus: state.region ? 'accepted' : 'none',
      proofKind: !state.pending && proof ? proof.evidence.kind : state.intent?.intent.kind === 'light-balance' || (state.intent?.intent.kind === 'correction' && state.ownership?.operation === 'light-balance') ? 'two-region-composition' : state.intent?.intent.kind === 'correction' ? 'preserve-complement' : state.intent ? 'whole-photo-exact' : null,
      preservationStatus: proof && !state.pending ? 'proven' : state.currentCandidate?.intent.kind === 'correction' || state.currentCandidate?.intent.kind === 'light-balance' ? 'pending' : 'not-requested',
      refusal: state.refusal,
      actions: Object.freeze({
        'submit-initial': action(!busy && !blocked),
        'submit-correction': action(visible && !busy && state.region !== null),
        less: action(visible && !busy && state.region !== null), more: action(visible && !busy && state.region !== null),
        'request-region': action(visible && !busy && state.region === null),
        'accept-region': action(visible && !busy), 'remove-region': action(visible && !busy && state.region !== null),
        compare: action(false), cancel: action(!busy && !disposed), stop: action(busy && !disposed),
        keep: action(!busy && !blocked && state.phase === 'preview-ready' && currentFrame() && proof !== null),
      }),
    });
  };
  const stop = (): void => {
    controller?.abort(); restoring = false;
    ports.host.clear();
    event({ type: 'stop' });
  };
  return {
    getState: () => state,
    getView,
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    async request(intent, text) {
      if (disposed || restoring || state.phase === 'accepting' || state.phase === 'recovery-required' || state.phase === 'stopped') return false;
      controller?.abort();
      const requestController = new AbortController();
      controller = requestController;
      const id = createId('creative-candidate');
      const sequence = state.sequence + 1;
      const identity: CreativeCandidateIdentityV1 = Object.freeze({ sessionId: state.identity.sessionId,
        candidateId: id, parentCandidateId: state.currentCandidate?.identity.candidateId ?? null,
        referenceCandidateId: state.referenceCandidateId ?? id, source: state.source,
        intentRevision: (state.intent?.revision ?? 0) + 1, sequence });
      event({ type: 'request', intent: { revision: identity.intentRevision,
        previousRevision: state.intent?.revision ?? null, userText: text, intent }, candidate: identity });
      if (state.pending?.candidateId !== id) return false;
      prepared = null; frame = null; proof = null;
      const current = () => !disposed && controller === requestController && !requestController.signal.aborted && state.pending?.candidateId === id;
      try {
        const result = await ports.prepare(state, identity, intent, requestController.signal);
        if (!current()) return false;
        if (typeof result === 'string') { event({ type: 'candidate-refused', candidate: identity, reason: result }); return false; }
        const shown = await ports.host.showCandidate({ head: result.head, candidateId: id, intentSequence: sequence,
          previewDocument: result.document, resources: result.resources, affectedEffectNodeIds: result.affectedEffectNodeIds,
          preservationProof: null, signal: requestController.signal });
        if (!current()) return false;
        if (!shown) { event({ type: 'candidate-refused', candidate: identity, reason: 'preview-mismatch' }); return false; }
        const evidence = await ports.prove(result, shown, requestController.signal);
        if (!current()) return false;
        const bound = evidence?.evidence.kind === 'whole-photo-exact'
          ? ports.host.displayedCandidateIsCurrent(shown, result.head, id, sequence)
          : evidence?.evidence.kind === 'preserve-complement' && evidence.handle?.kind === 'creative-preservation-proof-v1'
            ? ports.host.bindPreservationProof(shown, evidence.handle)
            : evidence?.evidence.kind === 'two-region-composition' && evidence.handle?.kind === 'creative-two-region-composition-v1'
              ? ports.host.bindCompositionProof(shown, evidence.handle) : false;
        if (!evidence || !bound) {
          ports.host.clear(); event({ type: 'candidate-refused', candidate: identity, reason: 'preservation-unverifiable' }); return false;
        }
        prepared = result; frame = shown; proof = evidence;
        event({ type: 'candidate-ready', candidate: result.candidate });
        if (state.phase !== 'preview-ready') {
          if (current()) { ports.host.clear(); prepared = null; frame = null; proof = null; event({ type: 'candidate-refused', candidate: identity, reason: 'ownership-changed' }); }
          return false;
        }
        return true;
      } catch {
        if (current()) { ports.host.clear(); event({ type: 'candidate-refused', candidate: identity, reason: 'atomic-commit-unavailable' }); }
        return false;
      }
    },
    acceptRegion(binding) {
      if ((!currentFrame() && state.phase !== 'kept') || !['preview-ready', 'kept'].includes(state.phase) || binding.referenceCandidateId !== state.referenceCandidateId) return false;
      event({ type: 'region-accepted', binding });
      return state.region?.acceptanceId === binding.acceptanceId;
    },
    removeRegion() {
      if (state.region && state.phase !== 'accepting') {
        const acceptanceId = state.region.acceptanceId;
        proof = null; event({ type: 'region-invalidated', acceptanceId });
      }
    },
    async redisplay() {
      if (disposed || restoring || state.phase !== 'preview-ready' || !prepared || !proof || !ports.host.sourceHeadIsCurrent(prepared.head)) return false;
      const retained = prepared, evidence = proof;
      controller?.abort(); const local = new AbortController(); controller = local;
      const current = () => !disposed && controller === local && !local.signal.aborted && prepared === retained && state.phase === 'preview-ready' && ports.host.sourceHeadIsCurrent(retained.head);
      restoring = true; frame = null; emit();
      try {
        const shown = await ports.host.showCandidate({ head: retained.head, candidateId: retained.candidate.identity.candidateId, intentSequence: retained.candidate.identity.sequence,
          previewDocument: retained.document, resources: retained.resources, affectedEffectNodeIds: retained.affectedEffectNodeIds, preservationProof: null, signal: local.signal });
        if (!shown || !current()) return false;
        const bound = evidence.evidence.kind === 'whole-photo-exact' ? ports.host.bindWholePhotoEvidence(shown, evidence.evidence)
          : evidence.evidence.kind === 'preserve-complement' && evidence.handle?.kind === 'creative-preservation-proof-v1' ? ports.host.bindPreservationProof(shown, evidence.handle)
            : evidence.evidence.kind === 'two-region-composition' && evidence.handle?.kind === 'creative-two-region-composition-v1' ? ports.host.bindCompositionProof(shown, evidence.handle) : false;
        if (!bound || !current()) { if (controller === local) ports.host.clear(); return false; }
        frame = shown; return true;
      } catch { if (controller === local) ports.host.clear(); return false; }
      finally { if (controller === local) { restoring = false; emit(); } }
    },
    async keep(binding) {
      if (disposed || restoring || state.phase !== 'preview-ready' || !creativeDraftBindingsMatchV1(binding, displayedBinding())
        || !prepared || !frame || !proof || !currentFrame() || !controller) return false;
      const accepted = prepared; const acceptedFrame = frame; const acceptedProof = proof;
      const signal = controller.signal;
      event({ type: 'accept-started', candidate: accepted.candidate.identity, evidence: acceptedProof.evidence });
      if (getView().phase !== 'accepting') return false;
      let outcome: CreativePublicationOutcomeV1;
      try { outcome = await ports.publish(accepted, acceptedFrame, acceptedProof, signal); }
      catch { outcome = { code: 'uncertain' }; }
      // Stop cannot erase a synchronous publication that has already happened.
      event({ type: 'accept-finished', candidate: accepted.candidate.identity, outcome });
      if (outcome.code === 'committed') { proof = null; frame = null; emit(); }
      return outcome.code === 'committed';
    },
    invalidateSource(source) { controller?.abort(); ports.host.clear(); event({ type: 'source-changed', source }); },
    stop,
    dispose() { stop(); disposed = true; listeners.clear(); },
  };
}
