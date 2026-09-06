import { createId } from '@/model/Layer';
import type { Document } from '@/model/Document';
import type {
  CreativeCandidateIdentityV1, CreativeCandidateRecordV1, CreativeDisplayedCandidateHandleV1,
  CreativeDraftBindingV1, CreativeIntentV1, CreativePreservationProofBindingV1,
  CreativePreservationProofHandleV1, CreativePublicationOutcomeV1, CreativeRefusalCodeV1,
  CreativeRegionBindingRefV1, CreativeSessionStateV1, CreativeSessionViewV1,
  CreativeShowCandidateInputV1, CreativeSourceHeadHandleV1,
  CreativePresentationIntentV1,
} from '@/lib/automation/agent/creative/creativeSessionTypes';
import { reduceCreativeSessionV1 } from '@/lib/automation/agent/creative/creativeSessionReducer';

/** Prepared model and proofs stay local, outside the serializable session view. */
export interface CreativePreparedCandidateV1 {
  readonly candidate: CreativeCandidateRecordV1;
  readonly document: Document;
  readonly head: CreativeSourceHeadHandleV1;
  readonly affectedEffectNodeIds: readonly string[];
  readonly resources: CreativeShowCandidateInputV1['resources'];
}
export interface CreativeCoordinatorHostV1 {
  sourceHeadIsCurrent(head: CreativeSourceHeadHandleV1): boolean;
  showCandidate(input: CreativeShowCandidateInputV1): Promise<CreativeDisplayedCandidateHandleV1 | null>;
  displayedCandidateIsCurrent(frame: CreativeDisplayedCandidateHandleV1, head: CreativeSourceHeadHandleV1, id: string, sequence: number): boolean;
  bindPreservationProof(frame: CreativeDisplayedCandidateHandleV1, proof: CreativePreservationProofHandleV1): boolean;
  clear(): boolean;
  recoveryRequired(): boolean;
}
export interface CreativeSessionCoordinatorPortsV1 {
  readonly initialState: CreativeSessionStateV1;
  readonly host: CreativeCoordinatorHostV1;
  readonly prepare: (state: CreativeSessionStateV1, identity: CreativeCandidateIdentityV1, intent: CreativeIntentV1, signal: AbortSignal) => Promise<CreativePreparedCandidateV1 | CreativeRefusalCodeV1>;
  readonly prove: (prepared: CreativePreparedCandidateV1, frame: CreativeDisplayedCandidateHandleV1, signal: AbortSignal) => Promise<Readonly<{ handle: CreativePreservationProofHandleV1; binding: CreativePreservationProofBindingV1 }> | null>;
  readonly publish: (prepared: CreativePreparedCandidateV1, frame: CreativeDisplayedCandidateHandleV1, proof: CreativePreservationProofHandleV1, signal: AbortSignal) => Promise<CreativePublicationOutcomeV1>;
}
export interface CreativeSessionCoordinatorV1 {
  getState(): CreativeSessionStateV1;
  getView(): CreativeSessionViewV1;
  subscribe(listener: () => void): () => void;
  request(intent: CreativeIntentV1, text: string): Promise<boolean>;
  acceptRegion(binding: CreativeRegionBindingRefV1): boolean;
  removeRegion(): void;
  keep(binding: CreativeDraftBindingV1): Promise<boolean>;
  stop(): void;
  dispose(): void;
}

/** Narrow local controller exposed by the Canvas host to the existing workspace. */
export interface CreativeCanvasSessionControllerV1 {
  getView(): CreativeSessionViewV1;
  subscribe(listener: () => void): () => void;
  dispatch(intent: CreativePresentationIntentV1): Promise<boolean>;
  dispose(): void;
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
  let proof: Readonly<{ handle: CreativePreservationProofHandleV1; binding: CreativePreservationProofBindingV1 }> | null = null;
  let disposed = false;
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
    const busy = state.phase === 'computing' || state.phase === 'accepting';
    const blocked = disposed || state.phase === 'stopped' || state.phase === 'stale' || state.phase === 'recovery-required' || ports.host.recoveryRequired();
    const visible = !blocked && (currentFrame() || state.phase === 'kept');
    const action = (enabled: boolean) => Object.freeze({ enabled, reason: enabled ? null : state.refusal });
    return Object.freeze({ phase: state.phase,
      displayedBinding: displayedBinding(), draftBinding: null,
      regionStatus: state.region ? 'accepted' : 'none',
      preservationStatus: proof ? 'proven' : state.currentCandidate?.intent.kind === 'correction' ? 'pending' : 'not-requested',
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
    controller?.abort();
    ports.host.clear();
    event({ type: 'stop' });
  };
  return {
    getState: () => state,
    getView,
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    async request(intent, text) {
      if (disposed || state.phase === 'accepting' || state.phase === 'recovery-required' || state.phase === 'stopped') return false;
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
        let evidence: Readonly<{ handle: CreativePreservationProofHandleV1; binding: CreativePreservationProofBindingV1 }> | null = null;
        if (intent.kind === 'correction') {
          evidence = await ports.prove(result, shown, requestController.signal);
          if (!current()) return false;
          if (!evidence || !ports.host.bindPreservationProof(shown, evidence.handle)) {
            ports.host.clear(); event({ type: 'candidate-refused', candidate: identity, reason: 'preservation-unverifiable' }); return false;
          }
        }
        prepared = result; frame = shown; proof = evidence;
        event({ type: 'candidate-ready', candidate: result.candidate });
        return state.phase === 'preview-ready';
      } catch {
        if (current()) { ports.host.clear(); event({ type: 'candidate-refused', candidate: identity, reason: 'atomic-commit-unavailable' }); }
        return false;
      }
    },
    acceptRegion(binding) {
      if (!currentFrame() || state.phase !== 'preview-ready' || binding.referenceCandidateId !== state.referenceCandidateId) return false;
      event({ type: 'region-accepted', binding });
      return state.region?.acceptanceId === binding.acceptanceId;
    },
    removeRegion() {
      if (state.region && state.phase !== 'accepting') {
        const acceptanceId = state.region.acceptanceId;
        proof = null; event({ type: 'region-invalidated', acceptanceId });
      }
    },
    async keep(binding) {
      if (disposed || state.phase !== 'preview-ready' || !creativeDraftBindingsMatchV1(binding, displayedBinding())
        || !prepared || !frame || !proof || !currentFrame() || !controller) return false;
      const accepted = prepared; const acceptedFrame = frame; const acceptedProof = proof;
      const signal = controller.signal;
      event({ type: 'accept-started', candidate: accepted.candidate.identity, proof: acceptedProof.binding });
      if (getView().phase !== 'accepting') return false;
      let outcome: CreativePublicationOutcomeV1;
      try { outcome = await ports.publish(accepted, acceptedFrame, acceptedProof.handle, signal); }
      catch { outcome = { code: 'uncertain' }; }
      // Stop cannot erase a synchronous publication that has already happened.
      event({ type: 'accept-finished', candidate: accepted.candidate.identity, outcome });
      if (outcome.code === 'committed') { proof = null; frame = null; emit(); }
      return outcome.code === 'committed';
    },
    stop,
    dispose() { stop(); disposed = true; listeners.clear(); },
  };
}
