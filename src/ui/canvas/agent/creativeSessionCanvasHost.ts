import { buildCreativeInstrumentDocumentV1, buildCreativeInstrumentOracleDocumentV1 } from '@/lib/automation/agent/creative/instrumentDerivationV1';
import { createCreativeTwoRegionCompositionRegistryV1 } from '@/lib/automation/agent/creative/regions/regionalCompositionProof';
import { parseCreativeProvisionalInstrumentV1 } from '@/lib/automation/agent/creative/creativeProvisionalInstrument';
import { buildCreativeTypedCandidateDocumentV1 } from '@/lib/automation/agent/creative/candidateDerivationDirectionsV1';
import { buildCreativeWholePhotoContinuationDocumentV1 } from '@/lib/automation/agent/creative/candidateDerivationWholePhotoContinuationV1';
import { parseCreativeTypedCandidateV1 } from '@/lib/automation/agent/creative/creativeCandidateProposal';
import { createCreativeCatalogHdrPreservationProofRegistryV1 } from '@/lib/automation/agent/creative/regions/regionalCatalogHdrPreservationProof';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type {
  CreativeCandidateHostPortV1,
  CreativeDisplayedCandidateHandleV1,
  CreativeKeepFrameReleaseV1,
  CreativeShowCandidateInputV1,
  CreativeSourceHeadHandleV1,
  CreativePreservationProofHandleV1, CreativeWholePhotoExactEvidenceV1, CreativeTwoRegionCompositionHandleV1,
} from '@/lib/automation/agent/creative/creativeSessionTypes';
import type { Command } from '@/state/history';
import type { Document } from '@/model/Document';
import type { TransientDocumentPreviewPresentation } from '@/lib/shell/transientDocumentPreview';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import {
  displayedTransientFrameIsLiveV1,
  type DisplayedTransientFrameV1,
} from './agentDisplayedTransientFrameInspection';
import type { Compositor, DocumentResourceResidencyWitnessV1, LayerResourceResidencyWitnessV1 } from '@/engine/Compositor';
import type { LayerResourceBridge } from '@/state/editorStore';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';
import { createId } from '@/model/Layer';
import { createSelectionFromMask, rasterizePolygon, type PointShape, type Selection } from '@/model/Selection';
import { sha256Text, sha256Bytes, sha256Blob } from '@/lib/automation/core';
import { createAgentAssignmentRecordV1 } from '@/lib/automation/agent/delegation/agentAssignmentRecord';
import { createCreativeSessionV1 } from '@/lib/automation/agent/creative/creativeSessionReducer';
import { compileCreativeInitialIntentV1, compileCreativeCorrectionIntentV1 } from '@/lib/automation/agent/creative/creativeCorrectionCompiler';
import { buildCreativeInitialDocumentV1 } from '@/lib/automation/agent/creative/candidateInitialDocumentV1';
import { buildCreativeCorrectionDocumentV1, buildCreativeCorrectionOracleDocumentV1, creativeCorrectionCommitMatchesPreviewV1 } from '@/lib/automation/agent/creative/candidateCorrectionDocumentV1';
import { getCreativeCandidateTemperaturePermilleV1, getCreativeTreatmentStartingTemperaturePermilleV1, resolveCreativeCorrectionPhraseV1 } from '@/lib/automation/agent/creative/instrumentCorrectionMappingV1';
import { createCreativeRegionRegistryV1 } from '@/lib/automation/agent/creative/regions/reviewedRegion';
import { admitCreativeInitialSourceV1, creativeInitialSourceShapeIsEligibleV1, creativeRegionalCorrectionShapeIsEligibleV1 } from '@/lib/automation/agent/creative/regions/regionalCorrectionAdmission';
import { buildCreativeRegionMaskResourceV1 } from '@/lib/automation/agent/creative/regions/regionalMaskResources';
import { createCreativePreservationProofRegistryV1 } from '@/lib/automation/agent/creative/regions/regionalPreservationProof';
import { creativePreservationAllocationBudgetV1 } from '@/lib/automation/agent/creative/regions/regionalPreservationBudget';
import { reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import { executeCreativeCandidateKeepV1 } from '@/lib/automation/agent/creative/creativeCandidateKeepExecution';
import { executeCreativeCorrectionKeepV1 } from '@/lib/automation/agent/creative/creativeCorrectionKeepExecution';
import {
  createCreativeSessionCoordinatorV1, creativeDraftBindingsMatchV1,
  type CreativeWorkspaceSessionControllerV1, type CreativePreparedCandidateV1,
} from '@/automationRuntime/creativeSessionCoordinator';
import type {
  CreativePublicationOutcomeV1, CreativeInstrumentDocumentInputV1, CreativeLightBalanceIntentV1, CreativeLightBalanceOwnedEffectsV1, CreativeCompositionFrameV1, CreativeProvisionalInstrumentParentHandleV1, CreativeProvisionalInstrumentV1,
  CreativeAcceptedRegionSnapshotV1, CreativeCandidateRecordV1, CreativeCorrectionDocumentInputV1,
  CreativeOwnedPairV1, CreativeRegionProofHandleV1, CreativeSourceStampV1, CreativeWholePhotoTreatmentV1, CreativeWholePhotoContinuationDocumentInputV1, CreativeTypedCandidateDocumentInputV1, CreativeOwnedEffectSlotV1, CreativeSessionCoordinatorPortsV1,
  CreativePreservationFrameV1, CreativeSemanticEditOwnershipV1, CreativeRefusalCodeV1,
} from '@/lib/automation/agent/creative/creativeSessionTypes';
import { CREATIVE_SESSION_COPY } from '@/ui/automation/agentRun/creative/creativeSessionCopy';

/** Exact, runtime-only identities. A saved source stamp cannot reconstruct these. */
export interface CreativeCanvasEnvironmentV1 {
  readonly document: Document;
  readonly history: object;
  readonly bridge: object;
  readonly renderer: object;
  readonly documentEpoch: number;
  readonly contextGeneration: number;
}

export interface CreativeCanvasHostDependenciesV1 {
  readonly ownerToken: string;
  readonly readEnvironment: () => CreativeCanvasEnvironmentV1 | null;
  readonly runtimeIsCurrent?: (environment: CreativeCanvasEnvironmentV1) => boolean;
  readonly captureSourceResources: (document: Document) => object | null;
  readonly sourceResourcesAreCurrent: (witness: object) => boolean;
  readonly resourceAbsent: (layerId: string) => boolean;
  readonly liveFrame: () => DisplayedTransientFrameV1 | null;
  readonly previewTransientDocument: CanvasActions['previewTransientDocument'];
  readonly previewTransientResources: CanvasActions['previewTransientResources'];
  readonly awaitDisplayedTransientFrame: CanvasActions['awaitDisplayedTransientFrame'];
  /** CC2 resolves its minted identity and binds it to this exact candidate. */
  readonly wholePhotoEvidenceIsCurrent?: (input: CreativeShowCandidateInputV1, evidence: CreativeWholePhotoExactEvidenceV1) => boolean;
  readonly compositionIsCurrent?: (input: CreativeShowCandidateInputV1, proof: CreativeTwoRegionCompositionHandleV1) => boolean;
  readonly preservationIsCurrent: (input: CreativeShowCandidateInputV1) => boolean;
  readonly presentation: TransientDocumentPreviewPresentation;
  readonly onRecovery: (reason: 'preview-cleanup-unproven') => void;
}

export interface CreativeCanvasHostV1 extends CreativeCandidateHostPortV1 {
  bindWholePhotoEvidence(handle: CreativeDisplayedCandidateHandleV1, evidence: CreativeWholePhotoExactEvidenceV1): boolean;
  bindCompositionProof(handle: CreativeDisplayedCandidateHandleV1, proof: CreativeTwoRegionCompositionHandleV1): boolean;
  bindPreservationProof(handle: CreativeDisplayedCandidateHandleV1, proof: CreativePreservationProofHandleV1): boolean;
  /** Cancels presentation only; no History or document mutation. */
  clear(): boolean;
  dispose(): void;
  recoveryRequired(): boolean;
}

interface SourceHead {
  readonly environment: CreativeCanvasEnvironmentV1;
  readonly revision: number;
  readonly sourceResources: object;
  readonly model: string;
}

interface CandidateFrame {
  wholePhotoEvidence: CreativeWholePhotoExactEvidenceV1 | null;
  compositionProof: CreativeTwoRegionCompositionHandleV1 | null;
  input: CreativeShowCandidateInputV1;
  readonly source: SourceHead;
  readonly leaseToken: string;
  readonly resourceIds: readonly string[];
  readonly version: number;
  readonly model: string;
  frame: DisplayedTransientFrameV1 | null;
  cleanup: boolean | null;
  detachAbort: () => void;
}

interface FrameRelease {
  readonly candidate: CandidateFrame;
  readonly version: number;
  consumed: boolean;
}

/**
 * CC9: adapt the existing single transient slot to opaque source/frame proofs.
 * Show admission is never presentation proof. Clearing a lease is never cleanup
 * proof. No method publishes a Document, consumes editor consent, or calls Undo.
 */
export function createCreativeSessionCanvasHostV1(
  ports: CreativeCanvasHostDependenciesV1,
): CreativeCanvasHostV1 {
  const heads = new WeakMap<object, SourceHead>();
  const frames = new WeakMap<object, CandidateFrame>();
  const releases = new WeakMap<object, FrameRelease>();
  let active: CandidateFrame | null = null;
  let version = 0;
  let disposed = false;
  let recovery = false;

  const read = (): CreativeCanvasEnvironmentV1 | null => {
    try { return ports.readEnvironment(); } catch { return null; }
  };
  const recover = (): void => {
    recovery = true;
    try { ports.onRecovery('preview-cleanup-unproven'); } catch { /* Observer cannot reopen a failed proof. */ }
  };
  const sameRuntime = (source: SourceHead): boolean => {
    if (ports.runtimeIsCurrent) { try { return ports.runtimeIsCurrent(source.environment); } catch { return false; } }
    const live = read();
    return live !== null
      && live.bridge === source.environment.bridge
      && live.renderer === source.environment.renderer
      && live.contextGeneration === source.environment.contextGeneration;
  };
  const sourceCurrent = (source: SourceHead): boolean => {
    const live = read();
    if (disposed || recovery || !live || !sameRuntime(source)
      || live.document !== source.environment.document
      || live.document.revision !== source.revision
      || live.history !== source.environment.history
      || live.documentEpoch !== source.environment.documentEpoch) return false;
    try { return JSON.stringify(live.document) === source.model && ports.sourceResourcesAreCurrent(source.sourceResources); } catch { return false; }
  };
  const cleanResources = (candidate: CandidateFrame): boolean => {
    try {
      return sameRuntime(candidate.source)
        && candidate.resourceIds.every((id) => ports.resourceAbsent(id));
    } catch { return false; }
  };
  const preservationCurrent = (candidate: CandidateFrame): boolean => {
    try {
      if (candidate.wholePhotoEvidence) return ports.wholePhotoEvidenceIsCurrent?.(candidate.input, candidate.wholePhotoEvidence) === true;
      if (candidate.compositionProof) return ports.compositionIsCurrent?.(candidate.input, candidate.compositionProof) === true;
      return candidate.input.preservationProof !== null && ports.preservationIsCurrent(candidate.input);
    } catch { return false; }
  };
  const clearCandidate = (candidate: CandidateFrame): boolean => {
    // A later preview may legitimately reuse these now-released IDs. Never
    // re-adjudicate retired ownership from a late awaiting continuation.
    if (candidate.cleanup !== null) return candidate.cleanup;
    if (active === candidate) active = null;
    candidate.detachAbort();
    candidate.frame = null;
    try {
      ports.previewTransientDocument({ kind: 'clear', ownerToken: ports.ownerToken, leaseToken: candidate.leaseToken });
    } catch { /* The independent absence proof below adjudicates cleanup. */ }
    const clean = cleanResources(candidate);
    candidate.cleanup = clean;
    if (!clean) recover();
    return clean;
  };
  const clear = (): boolean => {
    version += 1;
    return active ? clearCandidate(active) : !recovery;
  };
  const matching = (
    candidate: CandidateFrame | undefined,
    head: CreativeSourceHeadHandleV1,
    candidateId: string,
    intentSequence: number,
  ): candidate is CandidateFrame => candidate !== undefined
    && heads.get(head.token) === candidate.source
    && candidate.input.head === head
    && candidate.input.candidateId === candidateId
    && candidate.input.intentSequence === intentSequence;
  const displayedCurrent: CreativeCandidateHostPortV1['displayedCandidateIsCurrent'] = (handle, head, id, sequence) => {
    const candidate = frames.get(handle.token);
    if (!matching(candidate, head, id, sequence) || active !== candidate
      || candidate.version !== version || candidate.input.signal.aborted
      || !sourceCurrent(candidate.source)) return false;
    try { return JSON.stringify(candidate.input.previewDocument) === candidate.model
      && displayedTransientFrameIsLiveV1(candidate.frame, ports.liveFrame()); } catch { return false; }
  };

  return {
    captureSourceHead(expectedDocument) {
      const environment = read();
      if (disposed || recovery || !environment || environment.document !== expectedDocument) return null;
      try {
        const witness = ports.captureSourceResources(expectedDocument);
        if (!witness) return null;
        const source = { environment: Object.freeze({ ...environment }), revision: expectedDocument.revision,
          sourceResources: witness, model: JSON.stringify(expectedDocument) };
        if (!sourceCurrent(source)) return null;
        const handle: CreativeSourceHeadHandleV1 = Object.freeze({ kind: 'creative-source-head-v1', token: Object.freeze({}) });
        heads.set(handle.token, source);
        return handle;
      } catch { return null; }
    },
    sourceHeadIsCurrent(head) {
      const source = heads.get(head.token);
      return source !== undefined && sourceCurrent(source);
    },
    async showCandidate(request) {
      // Own correlation and resource bytes before any callback/await. A caller
      // editing its request object cannot rename an already displayed candidate.
      const input: CreativeShowCandidateInputV1 = Object.freeze({
        ...request,
        affectedEffectNodeIds: Object.freeze([...request.affectedEffectNodeIds]),
        resources: Object.freeze(request.resources.map((entry) => Object.freeze(entry.kind === 'mask'
          ? { ...entry, data: entry.data.slice() } : { ...entry }))),
      });
      const source = heads.get(input.head.token);
      if (!source || !sourceCurrent(source) || input.signal.aborted
        || !Number.isSafeInteger(input.intentSequence) || input.intentSequence < 0
        || input.candidateId.length === 0) return null;
      if (!clear() || !sourceCurrent(source)) return null;
      const requestedVersion = version;
      const resourceIds = [...new Set(input.resources.map((entry) => entry.layerId))];
      // Refuse occupied GPU IDs before the preview plane can allocate anything.
      try {
        if (resourceIds.some((id) => !ports.resourceAbsent(id))) return null;
      } catch { return null; }
      let candidate: CandidateFrame | null = null;
      try {
        const shown = ports.previewTransientDocument({
          kind: 'show', ownerToken: ports.ownerToken,
          sourceDocument: source.environment.document,
          previewDocument: input.previewDocument,
          affectedEffectNodeIds: input.affectedEffectNodeIds,
          presentation: ports.presentation,
          onCleared: () => {
            if (!candidate || active !== candidate) return;
            active = null;
            candidate.frame = null;
            candidate.detachAbort();
            version += 1;
            candidate.cleanup = cleanResources(candidate);
            if (!candidate.cleanup) recover();
          },
        });
        if (shown.code !== 'shown') return null;
        candidate = { input, source, wholePhotoEvidence: null, compositionProof: null, leaseToken: shown.leaseToken, resourceIds,
          version: requestedVersion, model: JSON.stringify(input.previewDocument), frame: null, cleanup: null, detachAbort: () => undefined };
        active = candidate;
        // Deliberately no await between model admission and resource installation.
        if (input.resources.length > 0) {
          const installed = ports.previewTransientResources({ ownerToken: ports.ownerToken,
            leaseToken: shown.leaseToken, resources: input.resources });
          if (installed.code !== 'installed') { clearCandidate(candidate); return null; }
        }
        const pending = candidate;
        const abort = (): void => { if (active === pending) { version += 1; clearCandidate(pending); } };
        input.signal.addEventListener('abort', abort, { once: true });
        candidate.detachAbort = () => input.signal.removeEventListener('abort', abort);
        if (input.signal.aborted || !sourceCurrent(source) || version !== requestedVersion) {
          clearCandidate(candidate); return null;
        }
        const displayed = await ports.awaitDisplayedTransientFrame(ports.ownerToken, shown.leaseToken);
        if (active !== candidate || version !== requestedVersion || input.signal.aborted
          || !sourceCurrent(source) || !displayed
          || displayed.ownerToken !== ports.ownerToken || displayed.leaseToken !== shown.leaseToken
          || displayed.documentId !== source.environment.document.id || displayed.sourceRevision !== source.revision
          || !displayedTransientFrameIsLiveV1(displayed, ports.liveFrame())) {
          clearCandidate(candidate); return null;
        }
        candidate.frame = displayed;
        const handle: CreativeDisplayedCandidateHandleV1 = Object.freeze({ kind: 'creative-displayed-candidate-v1', token: Object.freeze({}) });
        frames.set(handle.token, candidate);
        return handle;
      } catch {
        if (candidate) clearCandidate(candidate);
        return null;
      }
    },
    displayedCandidateIsCurrent: displayedCurrent,
    displayedCandidateMatchesDocument(handle, document) {
      const candidate = frames.get(handle.token);
      return candidate !== undefined && candidate.input.previewDocument === document
        && displayedCurrent(handle, candidate.input.head, candidate.input.candidateId, candidate.input.intentSequence);
    },
    bindWholePhotoEvidence(handle, evidence) {
      const candidate = frames.get(handle.token);
      if (!candidate || candidate.resourceIds.length !== 0
        || !displayedCurrent(handle, candidate.input.head, candidate.input.candidateId, candidate.input.intentSequence)) return false;
      const owned = Object.freeze({ ...evidence, source: Object.freeze({ ...evidence.source }),
        candidate: Object.freeze({ ...evidence.candidate, source: Object.freeze({ ...evidence.candidate.source }) }) });
      try { if (ports.wholePhotoEvidenceIsCurrent?.(candidate.input, owned) !== true) return false; } catch { return false; }
      candidate.wholePhotoEvidence = owned; candidate.compositionProof = null;
      return true;
    },
    bindCompositionProof(handle, proof) {
      const candidate = frames.get(handle.token);
      if (!candidate || !displayedCurrent(handle, candidate.input.head, candidate.input.candidateId, candidate.input.intentSequence)) return false;
      try { if (ports.compositionIsCurrent?.(candidate.input, proof) !== true) return false; } catch { return false; }
      candidate.compositionProof = proof; candidate.wholePhotoEvidence = null;
      return true;
    },
    bindPreservationProof(handle, proof) {
      const candidate = frames.get(handle.token);
      if (!candidate || !displayedCurrent(handle, candidate.input.head, candidate.input.candidateId, candidate.input.intentSequence)) return false;
      const input = Object.freeze({ ...candidate.input, preservationProof: proof });
      try { if (!ports.preservationIsCurrent(input)) return false; } catch { return false; }
      candidate.input = input; candidate.wholePhotoEvidence = null; candidate.compositionProof = null;
      return true;
    },
    releaseForKeep(handle, head, id, sequence) {
      if (!displayedCurrent(handle, head, id, sequence)) return null;
      const candidate = frames.get(handle.token)!;
      if (!preservationCurrent(candidate)) return null;
      version += 1;
      if (!clearCandidate(candidate) || !sourceCurrent(candidate.source)) return null;
      const release: CreativeKeepFrameReleaseV1 = Object.freeze({ kind: 'creative-keep-frame-release-v1', token: Object.freeze({}) });
      releases.set(release.token, { candidate, version, consumed: false });
      return release;
    },
    consumeKeepRelease(handle, head, id, sequence) {
      const release = releases.get(handle.token);
      if (!release || release.consumed) return false;
      // Attempt consumes, including a mismatching attempt. Failure never refunds.
      release.consumed = true;
      return release.version === version && active === null
        && matching(release.candidate, head, id, sequence)
        && !release.candidate.input.signal.aborted
        && sourceCurrent(release.candidate.source)
        && preservationCurrent(release.candidate)
        && cleanResources(release.candidate);
    },
    clear,
    dispose() { clear(); disposed = true; },
    recoveryRequired: () => recovery,
  };
}

export interface CreativeLiveCanvasEnvironmentV1 extends CreativeCanvasEnvironmentV1 {
  readonly bridge: LayerResourceBridge;
  readonly renderer: Compositor;
}
export interface CreativeCanvasSessionDependenciesV1 {
  readonly readEnvironment: () => CreativeLiveCanvasEnvironmentV1 | null;
  readonly previewTransientDocument: CanvasActions['previewTransientDocument'];
  readonly previewTransientResources: CanvasActions['previewTransientResources'];
  readonly awaitDisplayedTransientFrame: CanvasActions['awaitDisplayedTransientFrame'];
  readonly liveFrame: () => DisplayedTransientFrameV1 | null;
  /** Resource identity only; valid inside checked history resource replay. */
  readonly subscribeRuntimeInvalidation: (listener: () => void) => () => void;
  readonly sourceResourceEnvironmentIsCurrent: (environment: CreativeLiveCanvasEnvironmentV1) => boolean;
  readonly requestRegion: (signal: AbortSignal) => Promise<readonly PointShape[] | null>;
  readonly previewRegion: (selection: Selection | null) => void;
  readonly markDirty: () => void;
}

/** Lazy composition only. All GL reads are native, full resolution, and local. */
export async function createCreativeCanvasSessionV1(
  ports: CreativeCanvasSessionDependenciesV1,
  input: Readonly<{ expectedDocument: Document; initialText: string }>,
): Promise<CreativeWorkspaceSessionControllerV1 | null> {
  const environment = ports.readEnvironment();
  const initialIntent = compileCreativeInitialIntentV1(input.initialText);
  if (!environment || environment.document !== input.expectedDocument || initialIntent.code !== 'compiled' || initialIntent.request.kind !== 'initial') return null;
  const sourceDocument = environment.document;
  if (!creativeInitialSourceShapeIsEligibleV1(sourceDocument)) return null;
  const baseLayerId = sourceDocument.activeLayerId;
  if (!baseLayerId) return null;
  let baseEffectId = createId('creative-base-effect');
  const initial = buildCreativeInitialDocumentV1({ sourceDocument, intent: initialIntent.request, sourceLayerId: baseLayerId, ownedEffectId: baseEffectId });
  if (!initial.ok) return null;
  const renderer = environment.renderer;
  const sourceTexture = renderer.resources.getTexture(baseLayerId);
  if (!sourceTexture) return null;
  const storage = renderer.deepColorReadbackSupported() ? 'rgba16f-float32' : 'rgba8';
  // The CC2 envelope includes incoming/proof-owned copies, source alpha and
  // mask scratch. No source pixels are read until the full envelope is admitted.
  // Session-level admission, deliberately conservative: it stands in front of every registry proof
  // this host can later reach, and each of those re-checks its own measured term before cloning.
  if (!creativePreservationAllocationBudgetV1(sourceDocument.width, sourceDocument.height, storage,
    sourceDocument.width * sourceDocument.height * 4 + 32 * 1024 * 1024, 'conservative-default').allowed) return null;
  const raw = renderer.captureCreativeNativeSnapshot(sourceDocument, baseLayerId);
  if (admitCreativeInitialSourceV1(sourceDocument, raw) !== null) return null;
  const sourceDigest = await sha256Bytes(new Uint8Array(raw!.data.buffer, raw!.data.byteOffset, raw!.data.byteLength));
  const baseWitness = renderer.captureLayerResourceWitness(baseLayerId, sourceDocument.width, sourceDocument.height);
  if (!baseWitness) return null;
  const assignment = await createAgentAssignmentRecordV1({ title: input.initialText.slice(0, 80), brief: input.initialText,
    constraints: [], successChecks: [], scope: { kind: 'active-document' } }, { now: Date.now() });
  if (!assignment.ok || ports.readEnvironment()?.document !== sourceDocument) return null;
  const sessionId = createId('creative-session');
  let sourceSequence = 0;
  const sourceStamp = (document: Document): CreativeSourceStampV1 => Object.freeze({ documentId: document.id, revision: document.revision,
    generation: ++sourceSequence, resourceGeneration: environment.contextGeneration, snapshotId: createId('creative-source') });
  const source = sourceStamp(sourceDocument);
  const state = createCreativeSessionV1({ sessionId, assignmentId: assignment.record.id, documentId: source.documentId, generation: environment.documentEpoch }, source);
  if (!state) return null;
  const regions = createCreativeRegionRegistryV1();
  let preservation = createCreativePreservationProofRegistryV1();
  let regionHandle: CreativeRegionProofHandleV1 | null = null;
  let region: CreativeAcceptedRegionSnapshotV1 | null = null;
  let regionCandidate: CreativeAcceptedRegionSnapshotV1 | null = null;
  let regionController: AbortController | null = null;
  let reference: { candidate: CreativeCandidateRecordV1; document: Document } | null = null;
  let parentDocument = sourceDocument;
  let currentPrepared: CreativePreparedCandidateV1 | null = null;
  let currentFrameHandle: CreativeDisplayedCandidateHandleV1 | null = null;
  let activeDirectionOwner: string | null = null;
  let mainComparisonOwner: string | null = null;
  let comparisonShowingReference = false;
  const retainedCandidates = new Map<string, CreativeCandidateRecordV1>();
  const retainCandidate = (candidate: CreativeCandidateRecordV1) => {
    // One frozen reference plus at most three inspected alternatives. Evict
    // before insertion so even the transient record count respects the cap.
    while (!retainedCandidates.has(candidate.identity.candidateId) && retainedCandidates.size >= 4) {
      const oldest = [...retainedCandidates.keys()].find(id => id !== reference?.candidate.identity.candidateId);
      if (!oldest) break;
      retainedCandidates.delete(oldest);
    }
    retainedCandidates.set(candidate.identity.candidateId, candidate);
  };


  let displayedInstrumentIntent: CreativeLightBalanceIntentV1 | null = null;
  let exposureIds: CreativeLightBalanceOwnedEffectsV1 = { insideExposureEffectId: createId('creative-inside-exposure'), outsideExposureEffectId: createId('creative-outside-exposure') };
  const composition = createCreativeTwoRegionCompositionRegistryV1();
  let provisionalParents = new WeakMap<CreativeProvisionalInstrumentParentHandleV1, { descriptor: CreativeProvisionalInstrumentV1; head: CreativeSourceHeadHandleV1 }>();
  const preparedDetails = new WeakMap<CreativePreparedCandidateV1, Readonly<{ correction: CreativeCorrectionDocumentInputV1 | null; instrument: CreativeInstrumentDocumentInputV1 | null; instrumentIntent: CreativeLightBalanceIntentV1 | null; provisional: CreativeProvisionalInstrumentParentHandleV1 | null }>>();
  let latestProvisional: CreativeProvisionalInstrumentParentHandleV1 | null = null;

  let committedPair: CreativeOwnedPairV1 | null = null;
  let previewPair: CreativeOwnedPairV1 = Object.freeze({ baseLayerId, baseEffectId,
    correctionLayerId: createId('creative-preview-layer'), correctionEffectId: createId('creative-preview-effect') });
  let semanticEditId = createId('creative-edit');
  let referenceTreatment: CreativeWholePhotoTreatmentV1 = { templateId: 'warm-color' };
  let referenceEffectIds: readonly string[] = [baseEffectId];
  let correctionInheritedIds: readonly string[] = [];
  let wholeDerivation: CreativeTypedCandidateDocumentInputV1 | CreativeWholePhotoContinuationDocumentInputV1 | null = null;
  let priorWhole: { document: Document; treatment: CreativeWholePhotoTreatmentV1; ids: readonly string[] } | null = null;
  let lastSettlement: { candidateId: string; outcome: Extract<CreativePublicationOutcomeV1, { code: 'committed' }>; createdAt: number } | null = null;
  const settlementCommands = new Map<string, Command>();
  const watchedSettlements = new Set<string>();
  const recordKeep = (outcome: Extract<CreativePublicationOutcomeV1, { code: 'committed' }>, candidate: CreativeCandidateRecordV1, published: Document): CreativePublicationOutcomeV1 => {
    const command = commandPublishedForDocument(published);
    if (!command || !useEditorStore.getState().history.undoStack.includes(command) || useEditorStore.getState().document !== published) return { code: 'uncertain' };
    for (const id of settlementCommands.keys()) if (!watchedSettlements.has(id)) settlementCommands.delete(id);
    settlementCommands.set(outcome.commandId, command);
    lastSettlement = { candidateId: candidate.identity.candidateId, outcome, createdAt: Date.now() };
    return outcome;
  };
  let recovery = false;
  let localRefusal: CreativeRefusalCodeV1 | null = null;
  let disposed = false;
  const listeners = new Set<() => void>();
  const emit = () => { for (const listener of listeners) { try { listener(); } catch { /* UI observer only. */ } } };
  const baseCurrent = () => ports.sourceResourceEnvironmentIsCurrent(environment)
    && renderer.layerResourceWitnessMatches(baseWitness);
  const host = createCreativeSessionCanvasHostV1({ ...ports, ownerToken: sessionId,
    wholePhotoEvidenceIsCurrent: (request, evidence) => currentPrepared !== null
      && currentPrepared.document === request.previewDocument && currentPrepared.candidate.identity.candidateId === request.candidateId
      && currentPrepared.candidate.identity.sequence === request.intentSequence
      && evidence.recipeDigest === currentPrepared.candidate.recipeDigest
      && JSON.stringify(evidence.candidate) === JSON.stringify(currentPrepared.candidate.identity)
      && evidence.rendererGeneration === environment.contextGeneration && baseCurrent(),
    compositionIsCurrent: (request, handle) => {
      const proof = composition.resolveCompositionProof(handle);
      return !!proof && composition.compositionProofIsCurrent(handle, proof) && proof.candidate.candidateId === request.candidateId
        && proof.candidate.sequence === request.intentSequence && proof.recipeDigest === currentPrepared?.candidate.recipeDigest
        && request.previewDocument === currentPrepared?.document && region?.binding.maskDigest === proof.maskDigest && baseCurrent();
    },
    runtimeIsCurrent: () => ports.sourceResourceEnvironmentIsCurrent(environment),
    captureSourceResources: (document) => renderer.captureDocumentResourceWitness(document),
    sourceResourcesAreCurrent: (witness) => renderer.documentResourceWitnessMatches(witness as DocumentResourceResidencyWitnessV1),
    resourceAbsent: (id) => baseCurrent() && renderer.layerResourceAbsent(id),
    preservationIsCurrent: (request) => {
      const proof = request.preservationProof && preservation.resolvePreservationProof(request.preservationProof);
      return proof !== null && proof.candidate.candidateId === request.candidateId
        && proof.candidate.sequence === request.intentSequence && region !== null
        && proof.maskDigest === region.binding.maskDigest && baseCurrent();
    },
    presentation: { visualLabel: CREATIVE_SESSION_COPY.title, announceShown: CREATIVE_SESSION_COPY.title, announceCleared: CREATIVE_SESSION_COPY.cancel },
    onRecovery: () => { recovery = true; emit(); },
  });
  const capture = (document: Document) => {
    if (!baseCurrent()) throw new Error('creative-source-changed');
    renderer.invalidate();
    return renderer.captureCreativeNativeSnapshot(document);
  };
  const coordinatorPorts: CreativeSessionCoordinatorPortsV1 = { initialState: state, host: { ...host, showCandidate: async request => {
    const shown = await host.showCandidate(request);
    if (shown && request.candidateId === currentPrepared?.candidate.identity.candidateId && request.previewDocument === currentPrepared.document) currentFrameHandle = shown;
    return shown;
  } },
    prepare: async (session, identity, intent, signal) => {
      let currentDerivation: CreativeCorrectionDocumentInputV1 | null = null;
      let instrumentDerivation: CreativeInstrumentDocumentInputV1 | null = null;
      let preparedProvisional: CreativeProvisionalInstrumentParentHandleV1 | null = null;
      let instrumentIntent = displayedInstrumentIntent;
      const live = ports.readEnvironment();
      if (!live || !baseCurrent() || signal.aborted) return 'stale-document';
      const head = host.captureSourceHead(live.document);
      if (!head) return 'stale-document';
      let document: Document;
      let affectedEffectNodeIds: readonly string[];
      let resources: CreativeShowCandidateInputV1['resources'] = [];
      let ownership: CreativeSemanticEditOwnershipV1;
      if (intent.kind === 'initial') {
        document = initial.document;
        affectedEffectNodeIds = initial.affectedEffectNodeIds;
        ownership = { semanticEditId, referenceCandidateId: identity.referenceCandidateId, operation: 'color-temperature',
          baseLayerId, baseEffectId, correctionLayerId: null, correctionEffectId: null, regionAcceptanceId: null,
          nodeFingerprint: await sha256Text(JSON.stringify(document.layers[0]!.effects)), status: 'candidate' };
      } else if (intent.kind === 'whole-photo') {
        const ids = [createId('creative-whole-effect'), ...(intent.treatment.templateId === 'exposure-temperature-v1' ? [createId('creative-whole-effect')] : [])];
        const derivation: CreativeTypedCandidateDocumentInputV1 | CreativeWholePhotoContinuationDocumentInputV1 = priorWhole ? { sourceDocument, currentDocument: live.document, expectedCurrentDocument: priorWhole.document, priorTreatment: priorWhole.treatment, priorOwnedEffectIds: priorWhole.ids, treatment: intent.treatment, sourceLayerId: baseLayerId, ownedEffectIds: ids } : { sourceDocument, treatment: intent.treatment, sourceLayerId: baseLayerId, ownedEffectIds: ids };
        const built = 'currentDocument' in derivation ? buildCreativeWholePhotoContinuationDocumentV1(derivation) : buildCreativeTypedCandidateDocumentV1(derivation);
        if (!built.ok) return built.code;
        document = built.document; affectedEffectNodeIds = built.affectedEffectNodeIds; wholeDerivation = derivation;
        baseEffectId = ids[0]!; referenceEffectIds = ids; referenceTreatment = intent.treatment;
        previewPair = { baseLayerId, baseEffectId, correctionLayerId: createId('creative-preview-layer'), correctionEffectId: createId('creative-preview-effect') };
        correctionInheritedIds = document.layers[0]!.effects.filter(effect => effect.type !== 'color-temperature').map(() => createId('creative-inherited-effect'));
        const ownedEffects: CreativeOwnedEffectSlotV1[] = document.layers[0]!.effects.map(effect => ({ layerId: baseLayerId, effectId: effect.id, role: effect.type === 'exposure' ? 'whole-photo-exposure' : effect.type === 'color-temperature' ? 'whole-photo-temperature' : effect.type === 'brightness-contrast' ? 'whole-photo-contrast' : 'whole-photo-clarity' }));
        ownership = { semanticEditId, referenceCandidateId: identity.referenceCandidateId, operation: 'whole-photo-catalog', baseLayerId, baseEffectId, correctionLayerId: null, correctionEffectId: null, regionAcceptanceId: null, ownedEffects, nodeFingerprint: await sha256Text(JSON.stringify(document.layers[0]!.effects)), status: 'candidate' };
        if (signal.aborted || !baseCurrent() || !host.sourceHeadIsCurrent(head)) return 'stale-document';
        preservation.clear(); preservation = intent.treatment.templateId === 'exposure-v1' || intent.treatment.templateId === 'exposure-temperature-v1' ? createCreativeCatalogHdrPreservationProofRegistryV1() : createCreativePreservationProofRegistryV1();
      } else {
        if (intent.kind !== 'correction' && intent.kind !== 'light-balance') return 'unsupported-intent';
        if (!reference || !region || !regionHandle || !regions.regionIsCurrent(regionHandle, region.binding)) return 'stale-region';
        const pair = committedPair ?? previewPair;
        const common = { referenceDocument: reference.document, currentDocument: live.document, ownership: pair, region: region.binding,
          referenceTreatment, referenceOwnedEffectIds: referenceEffectIds, correctionInheritedEffectIds: correctionInheritedIds };
        let built;
        instrumentDerivation = null; preparedProvisional = null;
        if (intent.kind === 'light-balance') {
          const temperaturePermille = session.currentCandidate ? getCreativeCandidateTemperaturePermilleV1(session.currentCandidate) ?? getCreativeTreatmentStartingTemperaturePermilleV1(referenceTreatment) : null;
          if (temperaturePermille === null) return 'unsupported-intent';
          instrumentDerivation = { ...common, intent, ...exposureIds, temperaturePermille };
          built = buildCreativeInstrumentDocumentV1(instrumentDerivation); currentDerivation = null;
        } else {
          const parent = latestProvisional ? provisionalParents.get(latestProvisional) : null;
          currentDerivation = { ...common, intent,
            ...(instrumentIntent && committedPair && !parent ? { retainedInstrument: { intent: instrumentIntent, ...exposureIds } } : {}),
            ...(parent ? { provisionalInstrument: parent.descriptor } : {}) };
          preparedProvisional = parent ? latestProvisional : null;
          built = buildCreativeCorrectionDocumentV1(currentDerivation);
        }
        if (!built.ok) return built.code;
        document = built.document; affectedEffectNodeIds = built.affectedEffectNodeIds;
        if (!committedPair) {
          const mask = buildCreativeRegionMaskResourceV1(region, pair.correctionLayerId);
          if (!mask) return 'stale-region';
          resources = [{ kind: 'duplicate-raster', layerId: pair.correctionLayerId, sourceLayerId: baseLayerId }, mask];
        }
        ownership = { semanticEditId, referenceCandidateId: identity.referenceCandidateId, operation: intent.kind === 'light-balance' || instrumentIntent ? 'light-balance' : 'color-temperature',
          ...pair, regionAcceptanceId: region.binding.acceptanceId,
          nodeFingerprint: await sha256Text(JSON.stringify(document.layers.map((layer) => layer.effects))), status: 'candidate' };
        ownership = { ...ownership, ownedEffects: document.layers.flatMap(layer => layer.effects.map(effect => ({ layerId: layer.id, effectId: effect.id,
          role: effect.id === exposureIds.insideExposureEffectId ? 'inside-exposure' as const : effect.id === exposureIds.outsideExposureEffectId ? 'outside-exposure' as const : effect.id === pair.correctionEffectId ? 'region-temperature' as const : effect.type === 'exposure' ? 'whole-photo-exposure' as const : effect.type === 'color-temperature' ? 'whole-photo-temperature' as const : effect.type === 'brightness-contrast' ? 'whole-photo-contrast' as const : 'whole-photo-clarity' as const }))) };
        if (intent.kind === 'light-balance') instrumentIntent = intent;
      }
      if (signal.aborted || !baseCurrent() || !host.sourceHeadIsCurrent(head)) return 'stale-document';
      const recipeDigest = await sha256Text(JSON.stringify({ intent, region: intent.kind === 'correction' || intent.kind === 'light-balance' ? region?.binding.maskDigest : null }));
      if (signal.aborted || !baseCurrent() || !host.sourceHeadIsCurrent(head)) return 'stale-document';
      const candidate: CreativeCandidateRecordV1 = Object.freeze({ identity, intent, recipeDigest, ownership: Object.freeze(ownership), region: intent.kind === 'correction' || intent.kind === 'light-balance' ? region!.binding : null, ...(intent.kind === 'light-balance' ? { regionalTemperaturePermille: instrumentDerivation!.temperaturePermille } : {}) });
      if (intent.kind === 'initial' || intent.kind === 'whole-photo') reference = { candidate, document };
      const prepared = { candidate, document, head, affectedEffectNodeIds, resources };
      preparedDetails.set(prepared, Object.freeze({ correction: currentDerivation, instrument: instrumentDerivation, instrumentIntent, provisional: preparedProvisional }));
      currentPrepared = prepared;
      parentDocument = session.currentCandidate ? parentDocument : document;
      return prepared;
    },
    prove: async (prepared, frame, signal) => {
      const metadata = preparedDetails.get(prepared);
      if (!metadata || signal.aborted || currentPrepared !== prepared) return null;
      const { correction: currentDerivation, instrument: instrumentDerivation, instrumentIntent } = metadata;
      currentFrameHandle = frame;
      if (prepared.candidate.intent.kind === 'initial' || prepared.candidate.intent.kind === 'whole-photo') {
        const evidence: CreativeWholePhotoExactEvidenceV1 = { kind: 'whole-photo-exact', candidate: prepared.candidate.identity,
          recipeDigest: prepared.candidate.recipeDigest, source: prepared.candidate.identity.source, rendererGeneration: environment.contextGeneration };
        if (signal.aborted || !host.bindWholePhotoEvidence(frame, evidence)) return null;
        retainCandidate(prepared.candidate);
        return { evidence, handle: null };
      }
      if (prepared.candidate.ownership.operation === 'light-balance') {
        if (!reference || !region || !instrumentIntent || signal.aborted || !host.displayedCandidateMatchesDocument(frame, prepared.document)) return null;
        if (!creativePreservationAllocationBudgetV1(sourceDocument.width, sourceDocument.height, storage, sourceDocument.width * sourceDocument.height * 4 + 32 * 1024 * 1024, 'region-registry-proof').allowed) return null;
        const inside = instrumentDerivation ? buildCreativeInstrumentOracleDocumentV1(instrumentDerivation, 'inside') : currentDerivation ? buildCreativeCorrectionOracleDocumentV1(currentDerivation, 'inside') : null;
        const outside = instrumentDerivation ? buildCreativeInstrumentOracleDocumentV1(instrumentDerivation, 'outside') : currentDerivation ? buildCreativeCorrectionOracleDocumentV1(currentDerivation, 'outside') : null;
        if (!inside?.ok || !outside?.ok) return null;
        const insideRecipeDigest = await sha256Text(JSON.stringify(inside.document.layers));
        const outsideRecipeDigest = await sha256Text(JSON.stringify(outside.document.layers));
        const identity = prepared.candidate.identity;
        if (signal.aborted || !identity.parentCandidateId || !host.sourceHeadIsCurrent(prepared.head)) return null;
        const makeFrame = (role: CreativeCompositionFrameV1['role'], document: Document, candidateId: string, recipeDigest: string, stamp = identity.source): CreativeCompositionFrameV1 => ({ role, candidateId, recipeDigest, source: stamp, rendererGeneration: environment.contextGeneration, pixels: capture(document)! });
        try {
          const handle = composition.proveComposition({ reference: makeFrame('reference', reference.document, reference.candidate.identity.candidateId, reference.candidate.recipeDigest, reference.candidate.identity.source),
            inside: makeFrame('inside', inside.document, identity.candidateId, insideRecipeDigest), outside: makeFrame('outside', outside.document, identity.candidateId, outsideRecipeDigest), candidate: makeFrame('candidate', prepared.document, identity.candidateId, prepared.candidate.recipeDigest), region,
            binding: { candidate: identity, recipeDigest: prepared.candidate.recipeDigest, referenceCandidateId: identity.referenceCandidateId, referenceRecipeDigest: reference.candidate.recipeDigest, parentCandidateId: identity.parentCandidateId, regionAcceptanceId: region.binding.acceptanceId, maskDigest: region.binding.maskDigest, insideRecipeDigest, outsideRecipeDigest, rendererGeneration: environment.contextGeneration, proofDigest: 'pending' } });
          const binding = handle && composition.resolveCompositionProof(handle);
          if (!handle || !binding || signal.aborted || !host.displayedCandidateMatchesDocument(frame, prepared.document)) return null;
          {
            const descriptor = parseCreativeProvisionalInstrumentV1({ parentCandidate: identity, parentRecipeDigest: prepared.candidate.recipeDigest, intent: instrumentIntent,
              temperaturePermille: getCreativeCandidateTemperaturePermilleV1(prepared.candidate), ownership: committedPair ?? previewPair, ...exposureIds, inheritedEffectIds: correctionInheritedIds });
            if (!descriptor) return null;
            latestProvisional = Object.freeze({ kind: 'creative-provisional-instrument-parent-v1', token: Object.freeze({}) });
            provisionalParents.set(latestProvisional, { descriptor, head: prepared.head });
          }
          displayedInstrumentIntent = instrumentIntent; parentDocument = prepared.document; retainCandidate(prepared.candidate);
          return { handle, evidence: { kind: 'two-region-composition', proof: binding } };
        } finally { renderer.invalidate(); ports.markDirty(); }
      }
      if (!reference || !region || !currentDerivation || signal.aborted || !host.displayedCandidateMatchesDocument(frame, prepared.document)) return null;
      if (!creativePreservationAllocationBudgetV1(sourceDocument.width, sourceDocument.height, storage, sourceDocument.width * sourceDocument.height * 4 + 32 * 1024 * 1024, 'region-registry-proof').allowed) return null;
      const oracle = buildCreativeCorrectionOracleDocumentV1(currentDerivation);
      if (!oracle.ok) return null;
      const identity = prepared.candidate.identity;
      const parent = coordinator.getState().currentCandidate;
      if (!parent || !identity.parentCandidateId) return null;
      const makeFrame = (role: CreativePreservationFrameV1['role'], document: Document, candidateId: string, recipeDigest: string,
        stamp = identity.source): CreativePreservationFrameV1 => ({ role, candidateId, recipeDigest, source: stamp,
          rendererGeneration: environment.contextGeneration, pixels: capture(document)! });
      try {
        const handle = preservation.provePreservation({
          reference: makeFrame('reference', reference.document, reference.candidate.identity.candidateId, reference.candidate.recipeDigest, reference.candidate.identity.source),
          parent: makeFrame('parent', parentDocument, parent.identity.candidateId, parent.recipeDigest),
          revised: makeFrame('revised', oracle.document, identity.candidateId, prepared.candidate.recipeDigest),
          candidate: makeFrame('candidate', prepared.document, identity.candidateId, prepared.candidate.recipeDigest), region,
          binding: { candidate: identity, recipeDigest: prepared.candidate.recipeDigest, referenceRecipeDigest: reference.candidate.recipeDigest,
            referenceCandidateId: identity.referenceCandidateId, parentCandidateId: identity.parentCandidateId,
            regionAcceptanceId: region.binding.acceptanceId, maskDigest: region.binding.maskDigest,
            rendererGeneration: environment.contextGeneration, proofDigest: 'pending' },
        });
        if (signal.aborted || !handle || !host.displayedCandidateMatchesDocument(frame, prepared.document)) return null;
        const binding = preservation.resolvePreservationProof(handle);
        parentDocument = prepared.document;
        if (binding) retainCandidate(prepared.candidate);
        return binding ? { handle, evidence: { kind: 'preserve-complement', proof: binding } } : null;
      } finally { renderer.invalidate(); ports.markDirty(); }
    },
    publish: async (prepared, frame, acceptance, signal) => {
      const metadata = preparedDetails.get(prepared);
      if (!metadata || currentPrepared !== prepared || signal.aborted) return { code: 'refused', reason: 'stale-candidate' };
      const { correction: currentDerivation, instrument: instrumentDerivation, instrumentIntent, provisional: preparedProvisional } = metadata;
      if ((prepared.candidate.intent.kind === 'initial' || prepared.candidate.intent.kind === 'whole-photo') && acceptance.evidence.kind === 'whole-photo-exact') {
        const common = { head: prepared.head, frame, candidate: prepared.candidate, previewDocument: prepared.document, actionDigest: prepared.candidate.recipeDigest, signal, evidence: acceptance.evidence };
        const execution = prepared.candidate.intent.kind === 'initial' ? { ...common, kind: 'initial' as const, derivation: { sourceDocument, sourceLayerId: baseLayerId, ownedEffectId: baseEffectId, intent: prepared.candidate.intent } } : wholeDerivation && 'currentDocument' in wholeDerivation ? { ...common, kind: 'whole-photo-continuation' as const, derivation: wholeDerivation } : wholeDerivation ? { ...common, kind: 'whole-photo' as const, derivation: wholeDerivation } : null;
        if (!execution) return { code: 'refused', reason: 'stale-candidate' };
        const result = await executeCreativeCandidateKeepV1(execution, {
          host, admissionIsCurrent: () => !disposed && !recovery && baseCurrent() && currentPrepared === prepared,
          onRecovery: () => { recovery = true; emit(); },
        });
        if (result.code !== 'committed') return result.code === 'uncertain' ? { code: 'uncertain' } : result;
        parentDocument = result.publication.published;
        priorWhole = { document: parentDocument, treatment: referenceTreatment, ids: referenceEffectIds };
        if (result.recoveryRequired) return { code: 'uncertain' };
        return recordKeep({ code: 'committed', source: sourceStamp(result.publication.published),
          ownership: { ...prepared.candidate.ownership, status: 'committed' }, commandId: createId('creative-command') }, prepared.candidate, result.publication.published);
      }
      if (acceptance.evidence.kind === 'two-region-composition' && acceptance.handle?.kind === 'creative-two-region-composition-v1') {
        if (!regionHandle || !region || !instrumentIntent) return { code: 'refused', reason: 'stale-region' };
        const first = committedPair === null;
        const from = committedPair ?? previewPair;
        const pair = committedPair ?? { baseLayerId, baseEffectId, correctionLayerId: createId('creative-layer'), correctionEffectId: createId('creative-effect') };
        const nextExposure = first ? { ...exposureIds, insideExposureEffectId: createId('creative-inside-exposure') } : exposureIds;
        const nextInherited = first ? correctionInheritedIds.map(() => createId('creative-inherited-effect')) : correctionInheritedIds;
        const common = { head: prepared.head, frame, candidate: prepared.candidate, previewDocument: prepared.document, actionDigest: prepared.candidate.recipeDigest, signal, previewOwnership: from,
          previewExposure: exposureIds, previewInheritedEffectIds: correctionInheritedIds, region: regionHandle, compositionProof: acceptance.handle };
        const correction = currentDerivation && { ...currentDerivation, ownership: pair, correctionInheritedEffectIds: nextInherited,
          ...(currentDerivation.retainedInstrument ? { retainedInstrument: { ...currentDerivation.retainedInstrument, ...nextExposure } } : {}),
          ...(currentDerivation.provisionalInstrument ? { provisionalInstrumentOutputEffects: nextExposure } : {}) };
        const execution = instrumentDerivation ? { ...common, kind: 'light-balance' as const, derivation: { ...instrumentDerivation, ownership: pair, ...nextExposure, correctionInheritedEffectIds: nextInherited } }
          : correction && preparedProvisional ? { ...common, kind: 'provisional-instrument-correction' as const, derivation: correction, provisionalParent: preparedProvisional }
            : correction ? { ...common, kind: 'instrument-correction' as const, derivation: correction } : null;
        if (!execution) return { code: 'refused', reason: 'stale-candidate' };
        const result = await executeCreativeCandidateKeepV1(execution, { host,
          admissionIsCurrent: () => !disposed && !recovery && baseCurrent() && currentPrepared === prepared
            && creativePreservationAllocationBudgetV1(sourceDocument.width, sourceDocument.height, storage, sourceDocument.width * sourceDocument.height * 4 + 32 * 1024 * 1024, 'region-registry-proof').allowed,
          onRecovery: () => { recovery = true; emit(); }, regional: { regions, composition,
            provisionalParents: { resolveProvisionalInstrumentParent: handle => provisionalParents.get(handle)?.descriptor ?? null,
              provisionalInstrumentParentIsCurrent: (handle, descriptor, head) => { const value = provisionalParents.get(handle); return !!value && value.descriptor === descriptor && baseCurrent() && host.sourceHeadIsCurrent(value.head) && host.sourceHeadIsCurrent(head); } },
            resources: { getBridge: () => baseCurrent() ? environment.bridge : null, sourceResourcesAreCurrent: baseCurrent, resourceAbsent: id => baseCurrent() && renderer.layerResourceAbsent(id),
              captureCorrectionWitness: (id, width, height) => renderer.captureLayerResourceWitness(id, width, height), correctionWitnessIsCurrent: witness => baseCurrent() && renderer.layerResourceWitnessMatches(witness as LayerResourceResidencyWitnessV1), onRecovery: () => { recovery = true; emit(); } } } });
        if (result.code !== 'committed') return result.code === 'uncertain' ? { code: 'uncertain' } : result;
        const ownedEffects = prepared.candidate.ownership.ownedEffects!.map(slot => ({ ...slot,
          layerId: slot.layerId === from.correctionLayerId ? pair.correctionLayerId : slot.layerId,
          effectId: slot.effectId === from.correctionEffectId ? pair.correctionEffectId : slot.effectId === exposureIds.insideExposureEffectId ? nextExposure.insideExposureEffectId : correctionInheritedIds.includes(slot.effectId) ? nextInherited[correctionInheritedIds.indexOf(slot.effectId)]! : slot.effectId }));
        const ownership = { ...prepared.candidate.ownership, ...pair, ownedEffects, status: 'committed' as const };
        committedPair = pair; exposureIds = nextExposure; correctionInheritedIds = nextInherited; parentDocument = result.publication.published;
        latestProvisional = null; provisionalParents = new WeakMap();
        if (result.recoveryRequired) return { code: 'uncertain' };
        return recordKeep({ code: 'committed', source: sourceStamp(parentDocument), ownership, commandId: createId('creative-command'),
          ...(first ? { identityRemap: { candidateId: prepared.candidate.identity.candidateId, from, to: pair, ownedEffects: { from: prepared.candidate.ownership.ownedEffects!, to: ownedEffects } } } : {}) }, prepared.candidate, result.publication.published);
      }
      if (acceptance.evidence.kind !== 'preserve-complement' || acceptance.handle?.kind !== 'creative-preservation-proof-v1') return { code: 'refused', reason: 'unsupported-intent' };
      const proof = acceptance.handle;
      if (!currentDerivation || !regionHandle || !region) return { code: 'refused', reason: 'stale-region' };
      const first = committedPair === null;
      const pair = committedPair ?? { baseLayerId, baseEffectId,
        correctionLayerId: createId('creative-layer'), correctionEffectId: createId('creative-effect') };
      const committedInheritedIds = first ? correctionInheritedIds.map(() => createId('creative-inherited-effect')) : correctionInheritedIds;
      const derivation = { ...currentDerivation, ownership: pair, correctionInheritedEffectIds: committedInheritedIds };
      const result = await executeCreativeCorrectionKeepV1({ head: prepared.head, frame, candidate: prepared.candidate,
        previewDocument: prepared.document, previewOwnership: committedPair ?? previewPair, derivation,
        region: regionHandle, preservationProof: proof, actionDigest: prepared.candidate.recipeDigest, signal }, {
        host, regions, preservation, buildCorrectionDocument: buildCreativeCorrectionDocumentV1, commitMatchesPreview: (preview, committed, from, to) => creativeCorrectionCommitMatchesPreviewV1(preview, committed, from, to, correctionInheritedIds, committedInheritedIds),
        admissionIsCurrent: () => !disposed && !recovery && baseCurrent() && currentPrepared === prepared
          && creativeRegionalCorrectionShapeIsEligibleV1(derivation)
          && creativePreservationAllocationBudgetV1(sourceDocument.width, sourceDocument.height, storage, sourceDocument.width * sourceDocument.height * 4 + 32 * 1024 * 1024, 'region-registry-proof').allowed,
        resources: { getBridge: () => baseCurrent() ? environment.bridge : null,
          sourceResourcesAreCurrent: baseCurrent, resourceAbsent: (id) => baseCurrent() && renderer.layerResourceAbsent(id),
          captureCorrectionWitness: (id, width, height) => renderer.captureLayerResourceWitness(id, width, height),
          correctionWitnessIsCurrent: (witness) => baseCurrent() && renderer.layerResourceWitnessMatches(witness as LayerResourceResidencyWitnessV1),
          onRecovery: () => { recovery = true; emit(); } },
        onRecovery: () => { recovery = true; emit(); },
      });
      if (result.code !== 'committed') return result.code === 'uncertain' ? { code: 'uncertain' } : result;
      const from = committedPair ?? previewPair;
      const ownedEffects = prepared.candidate.ownership.ownedEffects!.map(slot => ({ ...slot,
        layerId: slot.layerId === from.correctionLayerId ? pair.correctionLayerId : slot.layerId,
        effectId: slot.effectId === from.correctionEffectId ? pair.correctionEffectId : correctionInheritedIds.includes(slot.effectId) ? committedInheritedIds[correctionInheritedIds.indexOf(slot.effectId)]! : slot.effectId }));
      committedPair = pair; correctionInheritedIds = committedInheritedIds;
      parentDocument = result.publication.published;
      const ownership = { ...prepared.candidate.ownership, ...pair, ownedEffects, status: 'committed' as const };
      if (result.recoveryRequired || !commandPublishedForDocument(result.publication.published)) return { code: 'uncertain' };
      return recordKeep({ code: 'committed', source: sourceStamp(result.publication.published), ownership,
        commandId: createId('creative-command'), ...(first ? { identityRemap: { candidateId: prepared.candidate.identity.candidateId, from, to: pair, ownedEffects: { from: prepared.candidate.ownership.ownedEffects!, to: ownedEffects } } } : {}) }, prepared.candidate, result.publication.published);
    },
  };
  let coordinator = createCreativeSessionCoordinatorV1(coordinatorPorts);
  coordinator.subscribe(emit);
  const unsubscribeRuntime = ports.subscribeRuntimeInvalidation(() => { regionController?.abort(); ports.previewRegion(null); coordinator.stop(); emit(); });
  const unsubscribeStore = useEditorStore.subscribe((next, previous) => {
    if (disposed || next.document === previous.document) return;
    // Exact publication is synchronous; accepting owns that transition. Every
    // manual edit or Undo invalidates the retained frame and region authority.
    if (coordinator.getState().phase !== 'accepting') { regionController?.abort(); ports.previewRegion(null); if (next.document) coordinator.invalidateSource(sourceStamp(next.document)); else coordinator.stop(); }
  });
  const getView = () => {
    const original = coordinator.getView();
    const liveView = { ...original, actions: { ...original.actions, compare: { enabled: !disposed && !recovery && baseCurrent() && !!reference && (!activeDirectionOwner || activeDirectionOwner === mainComparisonOwner) && ['preview-ready', 'kept'].includes(original.phase), reason: null } } };
    const view = localRefusal ? { ...liveView, refusal: localRefusal } : liveView;
    if (recovery) return { ...view, phase: 'recovery-required' as const, refusal: 'commit-uncertain' as const,
      actions: Object.fromEntries(Object.entries(view.actions).map(([key, value]) => [key, { ...value, enabled: false }])) as typeof view.actions };
    if (activeDirectionOwner) return { ...view, proofKind: null, preservationStatus: 'not-requested' as const,
      actions: Object.fromEntries(Object.entries(view.actions).map(([key, value]) => [key, ['compare', 'cancel', 'stop'].includes(key) ? value : { ...value, enabled: false }])) as typeof view.actions };
    return regionCandidate ? { ...view, regionStatus: 'candidate' as const } : view;
  };
  const controller: CreativeWorkspaceSessionControllerV1 = {
    getView,
    getContext() {
      const state = coordinator.getState();
      const candidate = state.currentCandidate;
      const temperature = candidate ? getCreativeCandidateTemperaturePermilleV1(candidate) : null;
      return { sessionId: state.identity.sessionId, intentRevision: state.intent?.revision ?? 0, sequence: state.sequence, source: state.source, assignmentId: state.identity.assignmentId, sourceDigest, candidate,
        reference: reference?.candidate ?? null, retainedCandidates: [...retainedCandidates.values()],
        lightBalance: displayedInstrumentIntent, comparing: comparisonShowingReference,
        displayedCandidateAvailable: !disposed && !activeDirectionOwner && baseCurrent() && (state.phase === 'kept' || (state.phase === 'preview-ready' && !!currentPrepared && !!currentFrameHandle && host.displayedCandidateMatchesDocument(currentFrameHandle, currentPrepared.document))),
        lastSettlement: !activeDirectionOwner && state.phase === 'kept' && candidate && lastSettlement?.candidateId === candidate.identity.candidateId ? { candidate, outcome: lastSettlement.outcome, createdAt: lastSettlement.createdAt, sourceDigest } : null,
        treatment: temperature === null ? null : { templateId: 'temperature-v1', temperaturePermille: temperature },
        correctionContext: candidate && state.ownership && state.region ? { parent: candidate, ownership: state.ownership, region: state.region, source: state.source } : null };
    },
    createDirectionsHost() {
      if (!reference || committedPair || disposed || recovery) return null;
      const boundReference = reference;
      const source = coordinator.getState().source;
      const owner = createId('creative-direction-owner');
      const isCurrent = () => !disposed && !recovery && baseCurrent() && !committedPair && reference === boundReference
        && coordinator.getState().source === source && !['stale', 'stopped', 'recovery-required'].includes(coordinator.getState().phase);
      const build = (treatment: CreativeWholePhotoTreatmentV1) => {
        const live = ports.readEnvironment();
        if (!live || !isCurrent()) return null;
        const ownedEffectIds = [createId('creative-direction-effect'), ...(treatment.templateId === 'exposure-temperature-v1' ? [createId('creative-direction-effect')] : [])];
        return priorWhole ? buildCreativeWholePhotoContinuationDocumentV1({ sourceDocument, currentDocument: live.document, expectedCurrentDocument: priorWhole.document,
          priorTreatment: priorWhole.treatment, priorOwnedEffectIds: priorWhole.ids, treatment, sourceLayerId: baseLayerId, ownedEffectIds })
          : buildCreativeTypedCandidateDocumentV1({ sourceDocument, sourceLayerId: baseLayerId, treatment, ownedEffectIds });
      };
      const show = async (document: Document, candidateId: string, signal: AbortSignal) => {
        const live = ports.readEnvironment();
        if (!live || !isCurrent() || signal.aborted || !['preview-ready', 'kept'].includes(coordinator.getState().phase)) return false;
        const head = host.captureSourceHead(live.document);
        if (!head) return false;
        activeDirectionOwner = owner; emit();
        const shown = await host.showCandidate({ head, candidateId, intentSequence: 1, previewDocument: document, resources: [], affectedEffectNodeIds: document.layers.flatMap(layer => layer.effects.map(effect => effect.id)), preservationProof: null, signal });
        if (!shown || !isCurrent() || signal.aborted || activeDirectionOwner !== owner) return false;
        emit(); return true;
      };
      return { contextKey: `${source.snapshotId}:${boundReference.candidate.identity.candidateId}`, referenceCandidateId: boundReference.candidate.identity.candidateId, isCurrent,
        async captureDirectionFrame(treatment, signal, retainedBytes) {
          if (!isCurrent() || signal.aborted || !Number.isSafeInteger(retainedBytes) || retainedBytes < 0
            || !creativePreservationAllocationBudgetV1(sourceDocument.width, sourceDocument.height, storage,
              32 * 1024 * 1024 + retainedBytes, 'bounded-sample-capture').allowed) return null;
          const result = treatment ? build(treatment) : null;
          const document = treatment ? result?.ok ? result.document : null : boundReference.document;
          if (!document) return null;
          try { renderer.invalidate(); const pixels = renderer.captureCompositeSample(document, Math.max(document.width, document.height)); return isCurrent() && !signal.aborted ? pixels : null; }
          finally { renderer.invalidate(); ports.markDirty(); }
        },
        async auditionDirection(direction, signal) {
          if (direction.referenceCandidateId !== boundReference.candidate.identity.candidateId || direction.parentCandidateId !== direction.referenceCandidateId) return false;
          const built = build({ templateId: direction.directionId });
          comparisonShowingReference = false;
          return built?.ok ? show(built.document, direction.candidateId, signal) : false;
        },
        async compare(showReference, signal) {
          if (!isCurrent() || signal.aborted) return false;
          if (showReference) { comparisonShowingReference = true; return show(boundReference.document, createId('creative-reference-view'), signal); }
          if (activeDirectionOwner !== owner) return false;
          activeDirectionOwner = null; comparisonShowingReference = false;
          if (coordinator.getState().phase === 'kept') { const cleared = host.clear(); renderer.invalidate(); ports.markDirty(); emit(); return cleared; }
          const restored = await coordinator.redisplay(); emit(); return restored;
        },
        async useDirectionAsReference(direction, signal) {
          if (!isCurrent() || signal.aborted || direction.referenceCandidateId !== boundReference.candidate.identity.candidateId || activeDirectionOwner !== owner) return false;
          activeDirectionOwner = null; comparisonShowingReference = false;
          return controller.previewTreatment({ templateId: direction.directionId });
        },
        release() {
          if (activeDirectionOwner !== owner) return;
          activeDirectionOwner = null; comparisonShowingReference = false;
          if (!isCurrent()) { host.clear(); return; }
          if (coordinator.getState().phase === 'kept') { host.clear(); renderer.invalidate(); ports.markDirty(); emit(); }
          else void coordinator.redisplay();
        },
      };
    },
    async captureImage(role) {
      const state = coordinator.getState();
      if (disposed || activeDirectionOwner || !baseCurrent() || !['preview-ready', 'kept'].includes(state.phase) || !currentPrepared || !reference) return null;
      if (state.phase === 'preview-ready' && (!currentFrameHandle || !host.displayedCandidateMatchesDocument(currentFrameHandle, currentPrepared.document))) return null;
      const capturedCandidate = state.currentCandidate;
      const document = role === 'current' ? ports.readEnvironment()?.document : role === 'reference' ? reference.document : state.phase === 'kept' ? parentDocument : currentPrepared.document;
      if (!document || !capturedCandidate) return null;
      try {
        const pixels = renderer.captureCompositeSample(document, 512);
        const bytes = encodeRgba8Png(pixels);
        const blob = new Blob([new Uint8Array(bytes).buffer], { type: 'image/png' });
        const digest = await sha256Blob(blob);
        if (disposed || !baseCurrent() || coordinator.getState() !== state) return null;
        return { blob, part: { partId: createId('creative-image'), role,
          candidateId: role === 'current' ? null : role === 'reference' ? reference.candidate.identity.candidateId : capturedCandidate.identity.candidateId,
          digest, width: pixels.width, height: pixels.height } };
      } finally { renderer.invalidate(); ports.markDirty(); }
    },
    observeSettlementUndo(commandId, onUndo) {
      const command = settlementCommands.get(commandId);
      if (!command || !useEditorStore.getState().history.undoStack.includes(command)) return false;
      if (watchedSettlements.has(commandId)) return true;
      watchedSettlements.add(commandId);
      // This listener belongs to the explicitly recorded settlement, so closing
      // the workspace does not detach its exact native Undo evidence.
      const unsubscribe = useEditorStore.subscribe((next, previous) => {
        if (previous.history.undoStack.includes(command) && next.history.redoStack.includes(command)) {
          unsubscribe(); settlementCommands.delete(commandId); watchedSettlements.delete(commandId); try { onUndo(); } catch { /* Withdrawal callback cannot change native Undo. */ }
        } else if (!next.history.undoStack.includes(command) && !next.history.redoStack.includes(command)) {
          unsubscribe(); settlementCommands.delete(commandId); watchedSettlements.delete(commandId); // Eviction is not Undo.
        }
      });
      return true;
    },
    async previewTreatment(inputTreatment) {
      const treatment = parseCreativeTypedCandidateV1(inputTreatment);
      const live = ports.readEnvironment();
      const previous = coordinator.getState();
      if (!treatment || treatment.templateId === 'light-balance-v1' || disposed || recovery || !live || !baseCurrent() || committedPair || !['preview-ready', 'kept'].includes(previous.phase)) return false;
      const next = createCreativeSessionV1({ ...previous.identity, sessionId: createId('creative-session') }, previous.source);
      if (!next) return false;
      activeDirectionOwner = null; comparisonShowingReference = false; coordinator.dispose(); regions.clear(); preservation.clear(); region = null; regionHandle = null; regionCandidate = null; reference = null; currentPrepared = null; currentFrameHandle = null; wholeDerivation = null; retainedCandidates.clear(); composition.clear(); provisionalParents = new WeakMap(); latestProvisional = null; displayedInstrumentIntent = null; exposureIds = { insideExposureEffectId: createId('creative-inside-exposure'), outsideExposureEffectId: createId('creative-outside-exposure') };
      semanticEditId = createId('creative-edit'); ports.previewRegion(null);
      coordinator = createCreativeSessionCoordinatorV1({ ...coordinatorPorts, initialState: next }); coordinator.subscribe(emit);
      return coordinator.request({ kind: 'whole-photo', treatment }, CREATIVE_SESSION_COPY.title);
    },
    previewCorrection: (intent) => coordinator.request(intent, 'temperature'),
    selectLocalReference: async () => false,
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    async dispatch(intent) {
      if (disposed) return false;
      localRefusal = null;
      if (intent.type === 'cancel' || intent.type === 'stop') { regionController?.abort(); ports.previewRegion(null); coordinator.stop(); return true; }
      if (intent.type === 'submit-initial') {
        const parsed = compileCreativeInitialIntentV1(intent.text);
        return parsed.code === 'compiled' && parsed.request.kind === 'initial' ? coordinator.request(parsed.request, intent.text) : false;
      }
      if (!('binding' in intent) || !creativeDraftBindingsMatchV1(intent.binding, coordinator.getView().displayedBinding)) return false;
      if (intent.type === 'request-region') {
        regionController?.abort(); const controller = new AbortController(); regionController = controller;
        const points = await ports.requestRegion(controller.signal);
        if (!points || controller.signal.aborted || !reference || !creativeDraftBindingsMatchV1(intent.binding, coordinator.getView().displayedBinding)) { localRefusal = 'cancelled'; emit(); return false; }
        const selection = rasterizePolygon([...points], { width: sourceDocument.width, height: sourceDocument.height, antialias: true });
        const approvedAlpha8 = Uint8Array.from(selection.data, value => Math.round(Math.max(0, Math.min(1, value)) * 255));
        const maskDigest = reviewedSelectionAlpha8DigestV1(selection.width, selection.height, approvedAlpha8);
        if (!maskDigest) return false;
        regionCandidate = { binding: { acceptanceId: createId('creative-region'), referenceCandidateId: reference.candidate.identity.candidateId,
          source: reference.candidate.identity.source, width: selection.width, height: selection.height, maskDigest, sourceGridMapping: 'identity-v1' }, approvedAlpha8,
          resourceGeneration: environment.contextGeneration };
        ports.previewRegion(createSelectionFromMask(selection.width, selection.height, Float32Array.from(approvedAlpha8, value => value / 255))); emit(); return true;
      }
      if (intent.type === 'accept-region') {
        if (!regionCandidate) return false;
        const handle = regions.registerRegion(regionCandidate);
        if (!handle || !coordinator.acceptRegion(regionCandidate.binding)) {
          if (handle) regions.revokeRegion(handle);
          regionCandidate = null; ports.previewRegion(null); localRefusal = 'unsupported-target'; emit(); return false;
        }
        region = regions.resolveRegion(handle); regionHandle = handle; regionCandidate = null;
        ports.previewRegion(null); emit(); return true;
      }
      if (intent.type === 'remove-region') { if (regionHandle) regions.revokeRegion(regionHandle); region = null; regionHandle = null; coordinator.removeRegion(); return true; }
      if (intent.type === 'keep') return coordinator.keep(intent.binding);
      if (intent.type === 'compare') {
        if (!reference || (activeDirectionOwner && activeDirectionOwner !== mainComparisonOwner)) return false;
        if (comparisonShowingReference) { activeDirectionOwner = null; comparisonShowingReference = false; if (coordinator.getState().phase === 'kept') { const cleared = host.clear(); renderer.invalidate(); ports.markDirty(); emit(); return cleared; } return coordinator.redisplay(); }
        const live = ports.readEnvironment();
        const head = live && host.captureSourceHead(live.document);
        if (!head || !baseCurrent()) return false;
        mainComparisonOwner = createId('creative-compare-owner'); activeDirectionOwner = mainComparisonOwner; comparisonShowingReference = true; emit();
        const shown = await host.showCandidate({ head, candidateId: createId('creative-reference-view'), intentSequence: 1, previewDocument: reference.document, resources: [], affectedEffectNodeIds: reference.document.layers.flatMap(layer => layer.effects.map(effect => effect.id)), preservationProof: null, signal: new AbortController().signal });
        emit(); return shown !== null;
      }
      const state = coordinator.getState();
      if (!state.currentCandidate || !state.ownership || !state.region) return false;
      if (intent.type === 'change-light-balance') return coordinator.request({ kind: 'light-balance', target: 'both-regions', balanceMillistops: intent.balanceMillistops, liftMillistops: intent.liftMillistops,
        semanticEditId: state.ownership.semanticEditId, regionAcceptanceId: state.region.acceptanceId, parentCandidateId: state.currentCandidate.identity.candidateId, referenceCandidateId: state.currentCandidate.identity.referenceCandidateId }, CREATIVE_SESSION_COPY.title);
      const text = intent.type === 'submit-correction' ? intent.text : intent.type;
      let compiled = compileCreativeCorrectionIntentV1(text, { parent: state.currentCandidate, ownership: state.ownership, region: state.region, source: state.source });
      if (compiled.code === 'compiled' && compiled.request.kind === 'correction-phrase') {
        const value = getCreativeCandidateTemperaturePermilleV1(state.currentCandidate) ?? getCreativeTreatmentStartingTemperaturePermilleV1(referenceTreatment);
        if (value === null) return false;
        compiled = resolveCreativeCorrectionPhraseV1(compiled.request, value);
      }
      if (compiled.code === 'refused') { localRefusal = compiled.reason; emit(); return false; }
      return compiled.request.kind === 'correction' ? coordinator.request(compiled.request, text) : false;
    },
    dispose() { disposed = true; unsubscribeRuntime(); unsubscribeStore(); regionController?.abort(); ports.previewRegion(null); coordinator.dispose(); host.dispose(); regions.clear(); preservation.clear(); composition.clear(); provisionalParents = new WeakMap(); listeners.clear(); },
  };
  return controller;
}
