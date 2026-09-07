import type { Compositor, LayerResourceResidencyWitnessV1 } from '@/engine/Compositor';
import type { RawTextureSnapshot } from '@/engine/gl/rawTextureSnapshot';
import type { Document } from '@/model/Document';
import { classifyCreativePartnerExistingGraphV1 } from '@/lib/automation/agent/creativePartner/existingGraphAdmission';
import { creativeSourcePixelsAreOpaqueV1 } from '@/lib/automation/agent/creative/regions/regionalCandidateAdmission';
import type { CreativePartnerProviderImageV1, CreativePartnerProviderCaptureV1 } from '@/lib/automation/agent/creativePartner/providerTypes';
import { CREATIVE_PARTNER_PROVIDER_LIMITS_V1 } from '@/lib/automation/agent/creativePartner/providerTypes';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { createId } from '@/model/Layer';
import { commandPublishedForDocument, type LayerResourceBridge } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { TransientDocumentPreviewPresentation } from '@/lib/shell/transientDocumentPreview';
import type { CreativeAssignmentCompilerPortV1, CreativeAssignmentCompiledV1, CreativeAssignmentNativeIdsV1, CreativeAssignmentNativePortV1, CreativeAssignmentNativeResultV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentAttemptV1, CreativeAssignmentDraftV1, CreativeAssignmentEvidenceV1, CreativeAssignmentFrameV1, CreativeAssignmentGraphV1, CreativeAssignmentPublicationOutcomeV1, CreativeAssignmentPublicationReviewV1, CreativeAssignmentRefusedV1, CreativeAssignmentRegionV1, CreativeAssignmentSourceV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { parseCreativeAssignmentAttemptV1, parseCreativeAssignmentRegionV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import { verifyCreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import type { CreativePartnerAcceptedMaskV1, CreativePartnerKeepPreparationV1, CreativePartnerKeepTicketV1, CreativePartnerNativeEnvironmentV1 } from '@/lib/automation/agent/creative/creativePartnerNativePorts';
import { createCreativePartnerNativeKeepV1 } from '@/lib/automation/agent/creative/creativePartnerNativeKeep';
import { createCreativePartnerRegionResourceOwnerV1, creativePartnerRegionSnapshotV1 } from '@/lib/automation/agent/creative/creativePartnerNativeResources';
import { buildCreativeRegionMaskResourceV1 } from '@/lib/automation/agent/creative/regions/regionalMaskResources';
import { admitCreativeInitialSourceV1, creativeInitialSourceShapeIsEligibleV1 } from '@/lib/automation/agent/creative/regions/regionalCorrectionAdmission';
import { creativePreservationAllocationBudgetV1 } from '@/lib/automation/agent/creative/regions/regionalPreservationBudget';
import { reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import { sha256Bytes, canonicalStableJson } from '@/lib/automation/core';
import { displayedTransientFrameIsLiveV1, type DisplayedTransientFrameV1 } from './agentDisplayedTransientFrameInspection';
import { proveCreativePartnerNativeGraphV1, type CreativePartnerNativeProofV1 } from './creativePartnerNativeProof';

export interface CreativePartnerCandidateAdapterDependenciesV1 {
  readonly expectedDocument: Document;
  readonly readEnvironment: () => (CreativePartnerNativeEnvironmentV1 & Readonly<{ renderer: Compositor; bridge: LayerResourceBridge }>) | null;
  readonly compiler: CreativeAssignmentCompilerPortV1;
  readonly ownerToken: string;
  readonly presentation: TransientDocumentPreviewPresentation;
  readonly previewTransientDocument: CanvasActions['previewTransientDocument'];
  readonly previewTransientResources: CanvasActions['previewTransientResources'];
  readonly awaitDisplayedTransientFrame: CanvasActions['awaitDisplayedTransientFrame'];
  readonly liveFrame: () => DisplayedTransientFrameV1 | null;
  readonly markDirty: () => void;
  readonly onRecovery: () => void;
}
export interface CreativePartnerComparisonCaptureV1 {
  readonly code: 'captured';
  readonly frame: CreativeAssignmentFrameV1;
  /** Detached, top-left sRGB RGBA8; historical inspection only, never publication authority. */
  readonly pixels: Readonly<{ width: number; height: number; data: Uint8Array }>;
  readonly thumbnail: Readonly<{ imageUrl: string; width: number; height: number; coordinate: 'top-left' }>;
}
export interface CreativePartnerKeptGraphSnapshotV1 {
  readonly draft: CreativeAssignmentDraftV1;
  readonly currentSource: CreativeAssignmentSourceV1;
  /** Locally minted receipt IDs; the exact native command identity remains private. */
  readonly publicationId: string;
  readonly commandId: string;
  readonly isCurrent: () => boolean;
}
export interface CreativePartnerNativeProviderCaptureV1 {
  readonly code: 'captured';
  readonly part: CreativePartnerProviderImageV1;
  readonly capture: CreativePartnerProviderCaptureV1;
  readonly isCurrent: () => boolean;
}
export interface CreativePartnerCandidateAdapterV1 {
  readonly native: CreativeAssignmentNativePortV1;
  /** Original/reference both mean the immutable admitted original, not a regional protection reference. */
  captureProviderImage(input: Readonly<{ attempt: CreativeAssignmentAttemptV1; role: 'original' | 'reference' | 'derived'; frame?: CreativeAssignmentFrameV1; committedBranchId?: string }>, signal: AbortSignal): Promise<CreativePartnerNativeProviderCaptureV1 | CreativeAssignmentRefusedV1>;
  captureComparison(frame: CreativeAssignmentFrameV1, signal: AbortSignal, retainedBytes: number): Promise<CreativePartnerComparisonCaptureV1 | CreativeAssignmentRefusedV1>;
  admitDraftGraph(input: Readonly<{ attempt: CreativeAssignmentAttemptV1; draft: CreativeAssignmentDraftV1 }>, signal: AbortSignal): Promise<Readonly<{ code: 'admitted'; capability: 'admitted'; protection: 'compatible' }> | CreativeAssignmentRefusedV1>;
  readOnlyKeptGraph(): CreativePartnerKeptGraphSnapshotV1 | null;
  getSource(): CreativeAssignmentSourceV1;
  isFrameCurrent(frame: CreativeAssignmentFrameV1): boolean;
  adoptRegion(input: Readonly<{ region: CreativeAssignmentRegionV1; alpha8: Uint8Array; frame: CreativeAssignmentFrameV1 }>, signal: AbortSignal): Promise<Readonly<{ code: 'accepted'; region: CreativeAssignmentRegionV1 }> | CreativeAssignmentRefusedV1>;
  releaseRegion(region: CreativeAssignmentRegionV1): void;
  preparePublicationReview(attempt: CreativeAssignmentAttemptV1, branchId: string): CreativeAssignmentPublicationReviewV1 | CreativeAssignmentRefusedV1;
  /** Only the exact locally returned review identity is accepted; every attempt consumes it. */
  keep(review: CreativeAssignmentPublicationReviewV1, signal?: AbortSignal): Promise<CreativeAssignmentPublicationOutcomeV1>;
  dismissPreview(): boolean;
  recoveryRequired(): boolean;
  dispose(): void;
}
interface Candidate {
  readonly inputAttempt: CreativeAssignmentAttemptV1;
  readonly attempt: CreativeAssignmentAttemptV1;
  readonly draft: CreativeAssignmentDraftV1;
  readonly ids: CreativeAssignmentNativeIdsV1;
  readonly compiled: CreativeAssignmentCompiledV1;
  readonly anchor: CreativePartnerNativeEnvironmentV1;
  readonly masks: readonly Mask[];
  readonly controller: AbortController;
  readonly detach: () => void;
  readonly epoch: number;
  readonly model: string;
  lease: string | null;
  displayed: DisplayedTransientFrameV1 | null;
  frame: CreativeAssignmentFrameV1 | null;
  proof: CreativePartnerNativeProofV1 | null;
  releasedForKeep: boolean;
  visit: number;
}
interface Mask extends CreativePartnerAcceptedMaskV1 { readonly reference: RawTextureSnapshot; }
const refused = (reason: CreativeAssignmentRefusedV1['reason']): CreativeAssignmentRefusedV1 => ({ code: 'refused', reason });
const same = (left: unknown, right: unknown) => {
  try { const budget = { maxDepth: 24, maxNodes: 8192, maxStringCodeUnits: 131072, maxUtf8Bytes: 262144 };
    return canonicalStableJson(left, budget) === canonicalStableJson(right, budget); } catch { return false; }
};

/** Native S0 and whole-photo S2/S3 adapter. The immutable source, live anchor and reviewed region reference have independent lifetimes. */
export async function createCreativePartnerCandidateAdapterV1(ports: CreativePartnerCandidateAdapterDependenciesV1): Promise<CreativePartnerCandidateAdapterV1 | null> {
  const initial = ports.readEnvironment();
  if (!initial || initial.document !== ports.expectedDocument) return null;
  const simpleSource = creativeInitialSourceShapeIsEligibleV1(initial.document);
  const topology = simpleSource ? null : classifyCreativePartnerExistingGraphV1(initial.document);
  if (!simpleSource && (!topology || topology.code !== 'topology-supported'
    || topology.tier === 'S2' && initial.document.layers[0]!.locked)) return null;
  const tier = topology?.code === 'topology-supported' ? topology.tier : 'S0';
  const original = initial.document;
  const sourceDocument = structuredClone(original);
  const sourceModel = JSON.stringify(original);
  const renderer = initial.renderer;
  const initialContextGeneration = initial.contextGeneration;
  const baseId = original.layers[0]!.id;
  const storage = renderer.deepColorReadbackSupported() ? 'rgba16f-float32' : 'rgba8';
  if (!creativePreservationAllocationBudgetV1(original.width, original.height, storage, original.width * original.height * 4 + 32 * 1024 * 1024).allowed) return null;
  const witnesses: LayerResourceResidencyWitnessV1[] = [];
  const requiredLayers = topology?.code === 'topology-supported' ? topology.requiredRasterLayerIds : [baseId];
  for (const id of requiredLayers) {
    const witness = renderer.captureLayerResourceWitness(id, original.width, original.height);
    if (!witness) return null;
    witnesses.push(witness);
  }
  if (topology?.code === 'topology-supported') {
    for (const id of topology.requiredMaskLayerIds) {
      const mask = renderer.resources.getMask(id);
      if (!mask || mask.width !== original.width || mask.height !== original.height) return null;
    }
    for (const id of topology.opaqueRasterLayerIds) {
      if (!creativeSourcePixelsAreOpaqueV1(renderer.captureCreativeNativeSnapshot(original, id))) return null;
    }
  }
  renderer.invalidate();
  const raw = renderer.captureCreativeNativeSnapshot(original, simpleSource ? baseId : undefined);
  if (!raw || (simpleSource ? admitCreativeInitialSourceV1(original, raw) !== null : !creativeSourcePixelsAreOpaqueV1(raw))) return null;
  const sourceDigest = await sha256Bytes(new Uint8Array(raw.data.buffer, raw.data.byteOffset, raw.data.byteLength).slice());
  const stableInitial = ports.readEnvironment();
  if (!stableInitial || stableInitial.document !== original || stableInitial.history !== initial.history || stableInitial.renderer !== renderer
    || stableInitial.bridge !== initial.bridge || stableInitial.documentEpoch !== initial.documentEpoch || stableInitial.contextGeneration !== initial.contextGeneration
    || JSON.stringify(original) !== sourceModel || !witnesses.every(witness => renderer.layerResourceWitnessMatches(witness))) return null;
  let anchor: CreativePartnerNativeEnvironmentV1 = stableInitial;
  let anchorModel = sourceModel;
  let source: CreativeAssignmentSourceV1 = Object.freeze({ documentId: original.id, revision: original.revision,
    replacementEpoch: initial.documentEpoch, historyEpoch: 0, resourceGeneration: initial.contextGeneration, rendererGeneration: initial.contextGeneration,
    width: original.width, height: original.height, sourceDigest, sourceDigestAlgorithm: 'sha256-native-source-v1', sourceTier: tier });
  const immutableSource = source;
  const sourceFrameId = createId('cp-source-frame'); const sourceBranchId = createId('cp-source-branch');
  let disposed = false;
  let recovery = false;
  let epoch = 0;
  let preparationEpoch = 0;
  let active: Candidate | null = null;
  let committedDraft: CreativeAssignmentDraftV1 | null = null;
  let committedPublicationId: string | null = null;
  let committedCommand: object | null = null;
  let committedBranchId: string | null = null;
  let committedCaptureFrameId: string | null = null;
  let committedIds: CreativeAssignmentNativeIdsV1 | null = null;
  let committedMask: Mask | null = null;
  let committedWitness: LayerResourceResidencyWitnessV1 | null = null;
  const candidates = new Map<string, Candidate>();
  let retainedScope: CreativeAssignmentAttemptV1 | null = null;
  const sameWorkScope = (attempt: CreativeAssignmentAttemptV1) => !!retainedScope
    && attempt.sessionId === retainedScope.sessionId && attempt.assignmentId === retainedScope.assignmentId
    && attempt.intentRevision === retainedScope.intentRevision && attempt.workEpoch === retainedScope.workEpoch
    && same(attempt.source, retainedScope.source);
  const frames = new WeakMap<object, Candidate>();
  const masks = new Map<string, Mask>();
  const reviews = new WeakMap<object, CreativePartnerKeepTicketV1>();
  const candidateReviews = new Map<Candidate, Set<CreativeAssignmentPublicationReviewV1>>();
  const claims = new WeakMap<object, CreativePartnerKeepPreparationV1>();
  const claimCandidates = new WeakMap<object, Candidate>();
  const block = () => { recovery = true; try { ports.onRecovery(); } catch { /* Notification cannot reopen the owner. */ } };
  // Native History outlives the workspace. Its owner uses this source lease without UI liveness.
  const immutableResourceCurrent = () => JSON.stringify(original) === sourceModel
    && witnesses.every(witness => renderer.layerResourceWitnessMatches(witness)) && !renderer.isContextLost();
  const sourceCurrent = () => !disposed && !recovery && immutableResourceCurrent();
  const runtimeCurrent = () => {
    const live = ports.readEnvironment();
    return !!live && sourceCurrent() && live.renderer === renderer && live.bridge === initial.bridge
      && live.contextGeneration === initial.contextGeneration && live.documentEpoch === anchor.documentEpoch;
  };
  const anchorCurrent = () => {
    const live = ports.readEnvironment();
    return !!live && runtimeCurrent() && live.document === anchor.document && live.history === anchor.history
      && JSON.stringify(live.document) === anchorModel && (!committedWitness || renderer.layerResourceWitnessMatches(committedWitness));
  };
  const current = (c: Candidate) => anchorCurrent() && !c.controller.signal.aborted && c.epoch === epoch
    && c.anchor.document === anchor.document && c.anchor.history === anchor.history && JSON.stringify(c.compiled.document) === c.model
    && c.masks.every(m => masks.get(m.region.acceptanceId) === m);
  const absent = (c: Candidate) => c.compiled.resourcePlan.every(r => renderer.layerResourceAbsent(r.targetLayerId));
  const clear = (c: Candidate): boolean => {
    if (c.frame) frames.delete(c.frame);
    for (const review of candidateReviews.get(c) ?? []) {
      const ticket = reviews.get(review); if (ticket) claims.delete(ticket.token); reviews.delete(review);
    }
    candidateReviews.delete(c);
    if (!c.lease) return true;
    const lease = c.lease; c.lease = null; c.displayed = null;
    if (active === c) active = null;
    try { ports.previewTransientDocument({ kind: 'clear', ownerToken: ports.ownerToken, leaseToken: lease }); } catch { /* Absence is checked below. */ }
    if (!absent(c)) { block(); return false; }
    return true;
  };
  const displayedCurrent = (c: Candidate) => current(c) && active === c && c.displayed !== null
    && displayedTransientFrameIsLiveV1(c.displayed, ports.liveFrame());
  const release = (c: Candidate) => { c.controller.abort(); c.detach(); clear(c); };
  function ids(graph: CreativeAssignmentGraphV1, commit: boolean): CreativeAssignmentNativeIdsV1 {
    const prior = commit ? committedIds : null;
    const globals = graph.operations.filter(op => op.scope.kind === 'whole-photo');
    const regions = graph.regions.filter(r => graph.operations.some(op => op.scope.kind === 'region' && op.scope.regionId === r.regionId));
    return { strategy: 'raster-carrier-v1', regionAdjustments: [], protectionLayerId: null, adjustmentLayerId: tier === 'S3' ? prior?.adjustmentLayerId ?? createId('cp-adjustment') : null, baseLayerId: baseId, globalEffects: globals.map(op => ({ instanceId: op.instanceId,
      effectId: prior?.globalEffects.find(e => e.instanceId === op.instanceId)?.effectId ?? createId('cp-global') })),
    regionCarriers: regions.map(r => {
      const priorCarrier = prior?.regionCarriers.find(carrier => carrier.regionId === r.regionId);
      return { regionId: r.regionId, layerId: priorCarrier?.layerId ?? createId('cp-region'),
        inheritedEffects: globals.map(op => ({ instanceId: op.instanceId, effectId: priorCarrier?.inheritedEffects.find(e => e.instanceId === op.instanceId)?.effectId ?? createId('cp-inherited') })),
        localEffects: graph.operations.filter(op => op.scope.kind === 'region' && op.scope.regionId === r.regionId).map(op => ({ instanceId: op.instanceId,
          effectId: priorCarrier?.localEffects.find(e => e.instanceId === op.instanceId)?.effectId ?? createId('cp-local') })) };
    }) };
  }
  function output(c: Candidate): CreativeAssignmentNativeResultV1 {
    if (!c.frame || !c.proof || !displayedCurrent(c)) return refused('stale-frame');
    const evidence: CreativeAssignmentEvidenceV1[] = c.proof.kinds.map(kind => ({ evidenceId: createId('cp-evidence'),
      binding: { attempt: c.attempt, branchId: c.draft.branchId, graphDigest: c.draft.graphDigest, frameId: c.frame!.frameId,
        renderGeneration: c.frame!.renderGeneration, quality: 'exact', contextManifestDigest: null }, clauseIds: [], channel: 'mechanical',
      kind, status: 'proven', proofDigest: c.proof!.proofDigest, reason: null }));
    return Object.freeze({ code: 'draft-ready', draft: c.draft, frame: c.frame, evidence: Object.freeze(evidence) });
  }
  async function show(c: Candidate, signal: AbortSignal): Promise<CreativeAssignmentNativeResultV1> {
    if (!current(c) || signal.aborted) return refused('stale-attempt');
    const visit = ++c.visit;
    let ownLease: string | null = null;
    const clearVisit = () => { if (ownLease !== null && c.lease === ownLease) clear(c); };
    const visitCurrent = () => !signal.aborted && c.visit === visit && current(c);
    const abortVisit = () => { if (c.visit === visit) c.visit++; clearVisit(); };
    signal.addEventListener('abort', abortVisit, { once: true });
    if (active && !clear(active)) { signal.removeEventListener('abort', abortVisit); return refused('recovery-required'); }
    if (!absent(c)) { signal.removeEventListener('abort', abortVisit); return refused('ownership-changed'); }
    c.frame = null; c.proof = null; c.releasedForKeep = false;
    try {
      const shown = ports.previewTransientDocument({ kind: 'show', ownerToken: ports.ownerToken, sourceDocument: anchor.document,
        previewDocument: c.compiled.document, affectedEffectNodeIds: c.compiled.affectedEffectIds, presentation: ports.presentation,
        onCleared() { if (active === c && c.lease === ownLease) { active = null; c.lease = null; c.displayed = null; if (!absent(c)) block(); } } });
      if (shown.code !== 'shown') return refused('stale-frame');
      c.lease = shown.leaseToken; ownLease = shown.leaseToken; active = c;
      const resourceRequests = c.compiled.resourcePlan.flatMap(r => {
        if (r.kind !== 'copy-region') throw new Error('cp-resource-strategy-unavailable');
        const mask = c.masks.find(m => m.region.regionId === r.regionId);
        const resource = mask && buildCreativeRegionMaskResourceV1(creativePartnerRegionSnapshotV1(mask), r.targetLayerId);
        if (!resource) throw new Error('cp-region-resource-unavailable');
        return [{ kind: 'duplicate-raster' as const, layerId: r.targetLayerId, sourceLayerId: r.sourceLayerId }, resource];
      });
      if (resourceRequests.length && ports.previewTransientResources({ ownerToken: ports.ownerToken, leaseToken: shown.leaseToken, resources: resourceRequests }).code !== 'installed') {
        clear(c); return refused('publication-refused');
      }
      if (!visitCurrent()) { clearVisit(); return refused('cancelled'); }
      const displayed = await ports.awaitDisplayedTransientFrame(ports.ownerToken, shown.leaseToken);
      if (!visitCurrent() || active !== c || !displayed || displayed.ownerToken !== ports.ownerToken || displayed.leaseToken !== shown.leaseToken
        || displayed.documentId !== anchor.document.id || displayed.sourceRevision !== anchor.document.revision
        || !displayedTransientFrameIsLiveV1(displayed, ports.liveFrame())) { clearVisit(); return refused('stale-frame'); }
      c.displayed = displayed;
      c.frame = Object.freeze({ frameId: createId('cp-frame'), branchId: c.draft.branchId, graphDigest: c.draft.graphDigest,
        attempt: c.attempt, renderGeneration: initialContextGeneration, quality: 'exact' });
      const proof = await proveCreativePartnerNativeGraphV1({ renderer, sourceDocument, compiled: c.compiled, draft: c.draft,
        mask: c.masks[0] ?? null, reference: c.masks[0]?.reference ?? null, isCurrent: () => visitCurrent() && displayedCurrent(c) });
      if (!proof || !visitCurrent() || !displayedCurrent(c)) { clearVisit(); return refused('proof-unavailable'); }
      c.proof = proof; frames.set(c.frame, c); return output(c);
    } catch { clearVisit(); return refused(recovery ? 'recovery-required' : 'proof-unavailable'); }
    finally { signal.removeEventListener('abort', abortVisit); ports.markDirty(); }
  }
  const executeKeep = createCreativePartnerNativeKeepV1({ compiler: ports.compiler,
    claim(ticket) { const value = claims.get(ticket.token); claims.delete(ticket.token); return value ?? null; },
    isCurrent(p) { const c = claimCandidates.get(p); return !!c && current(c) && !!c.proof && p.review.finalFrameId === c.frame?.frameId
      && p.review.proofDigests.length === 1 && p.review.proofDigests[0] === c.proof.proofDigest
      && (c.releasedForKeep ? absent(c) : displayedCurrent(c)); },
    releasePreview(p) { const c = claimCandidates.get(p); if (!c || !displayedCurrent(c)) return false; c.releasedForKeep = true; return clear(c); },
    resources(p, built) {
      if (committedIds?.regionCarriers.length) {
        if (!committedMask || p.masks.length !== 1 || !same(p.masks[0]!.region, committedMask.region)
          || !same(committedIds.regionCarriers.map(r => r.layerId), p.commitIds.regionCarriers.map(r => r.layerId))
          || !committedWitness || !renderer.layerResourceWitnessMatches(committedWitness)) throw new Error('cp-resource-transition-not-qualified');
        return null;
      }
      if (built.resourcePlan.length === 0) return null;
      if (built.resourcePlan.length !== 1 || p.masks.length !== 1) throw new Error('cp-resource-transition-not-qualified');
      const resource = built.resourcePlan[0]!;
      const layer = built.document.layers.find(l => l.id === resource.targetLayerId);
      if (!layer) throw new Error('cp-resource-layer-missing');
      const owner = createCreativePartnerRegionResourceOwnerV1({ sourceLayerId: baseId, layer, mask: p.masks[0]!, renderer,
        bridge: initial.bridge, sourceIsCurrent: immutableResourceCurrent, bridgeIsCurrent: immutableResourceCurrent, onRecovery: block });
      if (!owner) throw new Error('cp-resource-owner-unavailable');
      return owner;
    }, onRecovery: block,
    onPublication(p, publication) {
      const c = claimCandidates.get(p)!;
      committedIds = p.commitIds;
      committedDraft = c.draft; committedPublicationId = p.review.reviewId; committedCommand = commandPublishedForDocument(publication.published) ?? null;
      if (!committedCommand) block();
      committedBranchId = c.draft.branchId; committedCaptureFrameId = createId('cp-kept-frame');
      committedMask = c.masks[0] ?? null;
      const carrier = committedIds.regionCarriers[0];
      committedWitness = carrier ? renderer.captureLayerResourceWitness(carrier.layerId, sourceDocument.width, sourceDocument.height) : null;
      if (carrier && !committedWitness) block();
      // Publication is already proven. Never replace this settlement with a late cancellation.
      anchor = { ...p.anchor, document: publication.published, history: publication.historyAfter };
      anchorModel = JSON.stringify(publication.published);
      source = Object.freeze({ ...source, revision: publication.published.revision, historyEpoch: source.historyEpoch + 1, sourceDigest: c.proof!.nativeDigest });
    },
  });
  function capturePixels(document: Document, edge: number) {
    renderer.invalidate();
    const captured = renderer.captureCompositeSample(document, edge);
    if (!Number.isSafeInteger(captured.width) || !Number.isSafeInteger(captured.height) || captured.width < 1 || captured.height < 1
      || Math.max(captured.width, captured.height) > edge || captured.data.length !== captured.width * captured.height * 4) throw new Error('cp-capture-invalid');
    // Compositor's sRGB readback shader has already converted native lower-left rows to top-left.
    const data = captured.data.slice();
    return { width: captured.width, height: captured.height, data };
  }
  function pngDataUrl(png: Uint8Array) {
    let binary = '';
    for (let offset = 0; offset < png.length; offset += 8192) binary += String.fromCharCode(...png.subarray(offset, offset + 8192));
    return `data:image/png;base64,${btoa(binary)}`;
  }
  const adapter: CreativePartnerCandidateAdapterV1 = {
    native: {
      async prepare(inputAttempt, inputDraft, signal) {
        const invocation = ++preparationEpoch;
        const attempt = parseCreativeAssignmentAttemptV1(inputAttempt);
        const draft = await verifyCreativeAssignmentDraftV1(inputDraft);
        if (signal.aborted || invocation !== preparationEpoch) return refused('cancelled');
        if (!attempt || !draft || !anchorCurrent() || !same(attempt.source, source) || draft.sourceDigest !== sourceDigest
          || draft.assignmentId !== attempt.assignmentId || draft.intentRevision !== attempt.intentRevision || draft.parentBranchId !== attempt.parentBranchId) return refused('stale-attempt');
        if (draft.graph.protection || draft.graph.regions.length > 1 || tier !== 'S0' && draft.graph.regions.length > 0) return refused('unsupported');
        const accepted = draft.graph.regions.map(r => masks.get(r.acceptanceId));
        if (accepted.some((m, i) => !m || !same(m.region, draft.graph.regions[i]))) return refused('stale-region');
        if (committedMask && (!accepted[0] || !same(accepted[0].region, committedMask.region))) return refused('unsupported');
        const nativeIds = ids(draft.graph, false);
        const compiled = ports.compiler.compile({ sourceDocument, anchorDocument: anchor.document, graph: draft.graph, ownedIds: nativeIds, regions: draft.graph.regions });
        if (compiled.code !== 'compiled') return compiled;
        if (!anchorCurrent() || signal.aborted || invocation !== preparationEpoch) return refused('stale-attempt');
        // Admission failures retain the previous checked draft. Only a valid replacement revokes its frame.
        if (!sameWorkScope(attempt)) {
          epoch++;
          for (const retained of candidates.values()) release(retained);
          candidates.clear(); retainedScope = attempt;
        } else if (!candidates.has(draft.branchId) && candidates.size >= 3) return refused('unsupported');
        const replaced = candidates.get(draft.branchId);
        if (replaced) release(replaced);
        const controller = new AbortController();
        const c: Candidate = { inputAttempt, attempt, draft, ids: nativeIds, compiled, anchor, masks: accepted as Mask[], controller,
          detach: () => signal.removeEventListener('abort', abort), epoch, model: JSON.stringify(compiled.document),
          lease: null, displayed: null, frame: null, proof: null, releasedForKeep: false, visit: 0 };
        const abort = () => { controller.abort(); clear(c); if (candidates.get(c.draft.branchId) === c) candidates.delete(c.draft.branchId); };
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) abort();
        candidates.set(draft.branchId, c);
        return show(c, signal);
      },
      dismissPreview() { return !active || clear(active); },
      async show(attempt, branchId, signal) { const c = candidates.get(branchId); if (!c || c.inputAttempt !== attempt || signal.aborted) return refused('stale-attempt'); return show(c, signal); },
      release(attempt) { for (const [id, c] of candidates) if (c.inputAttempt === attempt) { release(c); candidates.delete(id); } },
      isCurrent(attempt) { return [...candidates.values()].some(c => c.inputAttempt === attempt && current(c)); },
    },
    async captureProviderImage(input, signal) {
      const attempt = parseCreativeAssignmentAttemptV1(input.attempt);
      const role = input.role; const frame = input.frame;
      const fromCommit = role === 'derived' && input.committedBranchId !== undefined;
      const capturedBranchId = committedBranchId; const capturedAnchorFrameId = committedCaptureFrameId;
      const c = frame ? frames.get(frame) : undefined;
      if (!attempt || !['original', 'reference', 'derived'].includes(role) || !same(attempt.source, source)
        || role === 'derived' && (fromCommit
          ? frame !== undefined || !capturedBranchId || input.committedBranchId !== capturedBranchId || !capturedAnchorFrameId
          : !frame || !c || !same(attempt, c.attempt))
        || role !== 'derived' && (frame !== undefined || input.committedBranchId !== undefined)) return refused('invalid-input');
      const captureSource = source;
      const isCurrent = () => !signal.aborted && anchorCurrent() && source === captureSource
        && (role !== 'derived' || (fromCommit ? committedBranchId === capturedBranchId && committedCaptureFrameId === capturedAnchorFrameId
          : !!frame && adapter.isFrameCurrent(frame)));
      if (!isCurrent() || !creativePreservationAllocationBudgetV1(sourceDocument.width, sourceDocument.height, storage,
        sourceDocument.width * sourceDocument.height * 4 + 32 * 1024 * 1024).allowed) return refused('stale-frame');
      try {
        const document = role === 'derived' ? fromCommit ? anchor.document : c!.compiled.document : sourceDocument;
        if (fromCommit) {
          renderer.invalidate(); const native = renderer.captureCreativeNativeSnapshot(document);
          if (!native || !creativeSourcePixelsAreOpaqueV1(native)) return refused('proof-unavailable');
          const bytes = new Uint8Array(native.data.buffer, native.data.byteOffset, native.data.byteLength).slice();
          if (await sha256Bytes(bytes) !== captureSource.sourceDigest || !isCurrent()) return refused('stale-source');
        }
        let edge: number = CREATIVE_PARTNER_PROVIDER_LIMITS_V1.imageEdge;
        let pixels = capturePixels(document, edge); let png = encodeRgba8Png(pixels);
        while (png.length > CREATIVE_PARTNER_PROVIDER_LIMITS_V1.imageBytes && edge > 256) {
          edge = Math.floor(edge / 2); pixels = capturePixels(document, edge); png = encodeRgba8Png(pixels);
        }
        if (png.length > CREATIVE_PARTNER_PROVIDER_LIMITS_V1.imageBytes || !isCurrent()) return refused('proof-unavailable');
        const digest = await sha256Bytes(png);
        if (!isCurrent()) return refused('stale-frame');
        const partId = createId('cp-image');
        const part: CreativePartnerProviderImageV1 = Object.freeze({ partId, role, source: role === 'derived' ? captureSource : immutableSource,
          branchId: role === 'derived' ? fromCommit ? capturedBranchId : c!.draft.branchId : role === 'reference' ? sourceBranchId : null,
          frameId: role === 'derived' ? fromCommit ? capturedAnchorFrameId : frame!.frameId : role === 'reference' ? sourceFrameId : null,
          digest, width: pixels.width, height: pixels.height, bytes: png.length });
        return Object.freeze({ code: 'captured', part, capture: Object.freeze({ partId, dataUrl: pngDataUrl(png) }), isCurrent });
      } catch { return refused('proof-unavailable'); }
    },
    async captureComparison(frame, signal, retainedBytes) {
      const c = frames.get(frame);
      const width = sourceDocument.width; const height = sourceDocument.height;
      // Full capture + detached pixels, bounded thumbnail/PNG/base64 scratch, and retained caller captures.
      const scratch = retainedBytes + width * height * 8 + 4 * 1024 * 1024;
      if (!Number.isSafeInteger(retainedBytes) || retainedBytes < 0
        || !creativePreservationAllocationBudgetV1(width, height, storage, scratch).allowed) return refused('unsupported');
      if (!c || signal.aborted || !adapter.isFrameCurrent(frame)) return refused('stale-frame');
      try {
        const pixels = capturePixels(c.compiled.document, Math.max(width, height));
        if (pixels.width !== width || pixels.height !== height) return refused('proof-unavailable');
        const thumb = capturePixels(c.compiled.document, 256);
        const png = encodeRgba8Png(thumb);
        if (signal.aborted || !adapter.isFrameCurrent(frame)) return refused('stale-frame');
        return Object.freeze({ code: 'captured', frame, pixels: Object.freeze(pixels),
          thumbnail: Object.freeze({ imageUrl: pngDataUrl(png), width: thumb.width, height: thumb.height, coordinate: 'top-left' }) });
      } catch { return refused('proof-unavailable'); }
    },
    async admitDraftGraph(input, signal) {
      const attempt = parseCreativeAssignmentAttemptV1(input.attempt);
      const draft = await verifyCreativeAssignmentDraftV1(input.draft);
      if (!attempt || !draft || signal.aborted || !anchorCurrent() || !same(attempt.source, source)
        || draft.sourceDigest !== sourceDigest || draft.assignmentId !== attempt.assignmentId
        || draft.intentRevision !== attempt.intentRevision || draft.parentBranchId !== attempt.parentBranchId) return refused('stale-attempt');
      if (draft.graph.protection) return refused('proof-unavailable');
      if (draft.graph.regions.some(region => !same(masks.get(region.acceptanceId)?.region, region))) return refused('stale-region');
      const result = ports.compiler.compile({ sourceDocument, anchorDocument: anchor.document, graph: draft.graph,
        ownedIds: ids(draft.graph, false), regions: draft.graph.regions });
      if (result.code !== 'compiled') return result;
      if (signal.aborted || !anchorCurrent()) return refused('stale-source');
      return Object.freeze({ code: 'admitted', capability: 'admitted', protection: 'compatible' });
    },
    readOnlyKeptGraph() {
      if (!anchorCurrent() || !committedDraft || !committedPublicationId || !committedCommand) return null;
      const draft = committedDraft; const currentSource = source; const command = committedCommand;
      const publicationId = committedPublicationId;
      return Object.freeze({ draft, currentSource, publicationId, commandId: publicationId,
        isCurrent: () => anchorCurrent() && source === currentSource && committedDraft === draft
          && committedPublicationId === publicationId && commandPublishedForDocument(anchor.document) === command });
    },
    getSource: () => source,
    isFrameCurrent(frame) { const c = frames.get(frame); return !!c && c.frame === frame && displayedCurrent(c); },
    async adoptRegion(input, signal) {
      const c = frames.get(input.frame);
      const region = parseCreativeAssignmentRegionV1(input.region);
      if (tier !== 'S0' || !c || !region || !adapter.isFrameCurrent(input.frame) || signal.aborted || !same(region.source, c.attempt.source)
        || region.referenceBranchId !== c.draft.branchId || region.referenceFrameId !== input.frame.frameId
        || region.width !== sourceDocument.width || region.height !== sourceDocument.height || region.polarity !== 'edit-inside'
        || committedMask !== null || masks.size >= 1) return refused('stale-region');
      if (!(input.alpha8 instanceof Uint8Array) || !(input.alpha8.buffer instanceof ArrayBuffer)
        || masks.has(region.acceptanceId)) return refused('invalid-input');
      const bytes = new Uint8Array(input.alpha8.length); bytes.set(input.alpha8);
      if (reviewedSelectionAlpha8DigestV1(region.width, region.height, bytes) !== region.maskDigest) return refused('invalid-input');
      renderer.invalidate(); const reference = renderer.captureCreativeNativeSnapshot(c.compiled.document);
      if (!reference || signal.aborted || !adapter.isFrameCurrent(input.frame)) return refused('stale-frame');
      const mask: Mask = Object.freeze({ region, alpha8: bytes, reference });
      masks.set(region.acceptanceId, mask);
      return Object.freeze({ code: 'accepted', region });
    },
    releaseRegion(region) { const mask = masks.get(region.acceptanceId); if (mask && same(mask.region, region) && mask !== committedMask) masks.delete(region.acceptanceId); },
    preparePublicationReview(attempt, branchId) {
      const c = candidates.get(branchId);
      if (!c || c.inputAttempt !== attempt || !c.frame || !c.proof || !displayedCurrent(c)) return refused('stale-frame');
      const review = Object.freeze({ reviewId: createId('cp-review'), branchId, graphDigest: c.draft.graphDigest, source,
        finalFrameId: c.frame.frameId, proofDigests: Object.freeze([c.proof.proofDigest]), destination: 'active-document' as const, count: 1 as const });
      const ticket = Object.freeze({ token: Object.freeze({}) });
      const preparation: CreativePartnerKeepPreparationV1 = { review, attempt: c.attempt, draft: c.draft,
        compileInput: { sourceDocument, anchorDocument: anchor.document, graph: c.draft.graph, ownedIds: c.ids, regions: c.draft.graph.regions },
        preview: c.compiled, previewIds: c.ids, commitIds: ids(c.draft.graph, true), anchor, masks: c.masks, signal: c.controller.signal };
      claims.set(ticket.token, preparation); claimCandidates.set(preparation, c); reviews.set(review, ticket);
      const retained = candidateReviews.get(c) ?? new Set<CreativeAssignmentPublicationReviewV1>();
      retained.add(review); candidateReviews.set(c, retained);
      return review;
    },
    async keep(review, signal) {
      const ticket = reviews.get(review); reviews.delete(review);
      if (!ticket) return { code: 'refused', reviewId: review.reviewId, reason: 'publication-refused' };
      const p = claims.get(ticket.token); const c = p && claimCandidates.get(p);
      const abort = () => c?.controller.abort(); signal?.addEventListener('abort', abort, { once: true }); if (signal?.aborted) abort();
      try {
        const result = await executeKeep(ticket);
        if (result.code === 'refused') return { ...result, reviewId: review.reviewId };
        if (result.code === 'uncertain' || result.recoveryRequired) return { code: 'uncertain', reviewId: review.reviewId };
        return { code: 'committed', reviewId: review.reviewId, branchId: review.branchId,
          anchor: { currentSource: source, publicationId: review.reviewId, commandId: review.reviewId, ownedGraphDigest: review.graphDigest } };
      } finally { signal?.removeEventListener('abort', abort); }
    },
    dismissPreview() { return !active || clear(active); },
    recoveryRequired: () => recovery,
    dispose() { for (const c of candidates.values()) release(c); disposed = true; candidates.clear(); masks.clear(); },
  };
  return Object.freeze(adapter);
}
