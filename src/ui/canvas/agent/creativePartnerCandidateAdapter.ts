import type { Compositor, LayerResourceResidencyWitnessV1 } from '@/engine/Compositor';
import type { RawTextureSnapshot } from '@/engine/gl/rawTextureSnapshot';
import type { Document } from '@/model/Document';
import { createId } from '@/model/Layer';
import type { LayerResourceBridge } from '@/state/editorStore';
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
export interface CreativePartnerCandidateAdapterV1 {
  readonly native: CreativeAssignmentNativePortV1;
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
}
interface Mask extends CreativePartnerAcceptedMaskV1 { readonly reference: RawTextureSnapshot; }
const refused = (reason: CreativeAssignmentRefusedV1['reason']): CreativeAssignmentRefusedV1 => ({ code: 'refused', reason });
const same = (left: unknown, right: unknown) => {
  try { const budget = { maxDepth: 24, maxNodes: 8192, maxStringCodeUnits: 131072, maxUtf8Bytes: 262144 };
    return canonicalStableJson(left, budget) === canonicalStableJson(right, budget); } catch { return false; }
};

/** W1 S0 native adapter. The immutable source, live anchor and reviewed region reference have independent lifetimes. */
export async function createCreativePartnerCandidateAdapterV1(ports: CreativePartnerCandidateAdapterDependenciesV1): Promise<CreativePartnerCandidateAdapterV1 | null> {
  const initial = ports.readEnvironment();
  if (!initial || initial.document !== ports.expectedDocument || !creativeInitialSourceShapeIsEligibleV1(initial.document)) return null;
  const original = initial.document;
  const sourceDocument = structuredClone(original);
  const sourceModel = JSON.stringify(original);
  const renderer = initial.renderer;
  const initialContextGeneration = initial.contextGeneration;
  const baseId = original.layers[0]!.id;
  const storage = renderer.deepColorReadbackSupported() ? 'rgba16f-float32' : 'rgba8';
  if (!creativePreservationAllocationBudgetV1(original.width, original.height, storage, original.width * original.height * 4 + 32 * 1024 * 1024).allowed) return null;
  const witness = renderer.captureLayerResourceWitness(baseId, original.width, original.height);
  const raw = renderer.captureCreativeNativeSnapshot(original, baseId);
  if (!witness || admitCreativeInitialSourceV1(original, raw) !== null || !raw) return null;
  const sourceDigest = await sha256Bytes(new Uint8Array(raw.data.buffer, raw.data.byteOffset, raw.data.byteLength).slice());
  const stableInitial = ports.readEnvironment();
  if (!stableInitial || stableInitial.document !== original || stableInitial.history !== initial.history || stableInitial.renderer !== renderer
    || stableInitial.bridge !== initial.bridge || stableInitial.documentEpoch !== initial.documentEpoch || stableInitial.contextGeneration !== initial.contextGeneration
    || JSON.stringify(original) !== sourceModel || !renderer.layerResourceWitnessMatches(witness)) return null;
  let anchor: CreativePartnerNativeEnvironmentV1 = stableInitial;
  let anchorModel = sourceModel;
  let source: CreativeAssignmentSourceV1 = Object.freeze({ documentId: original.id, revision: original.revision,
    replacementEpoch: initial.documentEpoch, historyEpoch: 0, resourceGeneration: initial.contextGeneration, rendererGeneration: initial.contextGeneration,
    width: original.width, height: original.height, sourceDigest, sourceDigestAlgorithm: 'sha256-native-source-v1', sourceTier: 'S0' });
  let disposed = false;
  let recovery = false;
  let epoch = 0;
  let preparationEpoch = 0;
  let active: Candidate | null = null;
  let committedIds: CreativeAssignmentNativeIdsV1 | null = null;
  let committedMask: Mask | null = null;
  let committedWitness: LayerResourceResidencyWitnessV1 | null = null;
  const candidates = new Map<string, Candidate>();
  const attempts = new WeakMap<object, Candidate>();
  const frames = new WeakMap<object, Candidate>();
  const masks = new Map<string, Mask>();
  const reviews = new WeakMap<object, CreativePartnerKeepTicketV1>();
  const claims = new WeakMap<object, CreativePartnerKeepPreparationV1>();
  const claimCandidates = new WeakMap<object, Candidate>();
  const block = () => { recovery = true; try { ports.onRecovery(); } catch { /* Notification cannot reopen the owner. */ } };
  // Native History outlives the workspace. Its owner uses this source lease without UI liveness.
  const immutableResourceCurrent = () => JSON.stringify(original) === sourceModel
    && renderer.layerResourceWitnessMatches(witness) && !renderer.isContextLost();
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
    if (!c.lease) return true;
    const lease = c.lease; c.lease = null; c.displayed = null;
    if (active === c) active = null;
    try { ports.previewTransientDocument({ kind: 'clear', ownerToken: ports.ownerToken, leaseToken: lease }); } catch { /* Absence is checked below. */ }
    if (!runtimeCurrent() || !absent(c)) { block(); return false; }
    return true;
  };
  const displayedCurrent = (c: Candidate) => current(c) && active === c && c.displayed !== null
    && displayedTransientFrameIsLiveV1(c.displayed, ports.liveFrame());
  const release = (c: Candidate) => { c.controller.abort(); c.detach(); clear(c); };
  function ids(graph: CreativeAssignmentGraphV1, commit: boolean): CreativeAssignmentNativeIdsV1 {
    const prior = commit ? committedIds : null;
    const globals = graph.operations.filter(op => op.scope.kind === 'whole-photo');
    const regions = graph.regions.filter(r => graph.operations.some(op => op.scope.kind === 'region' && op.scope.regionId === r.regionId));
    return { adjustmentLayerId: null, baseLayerId: baseId, globalEffects: globals.map(op => ({ instanceId: op.instanceId,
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
  async function show(c: Candidate): Promise<CreativeAssignmentNativeResultV1> {
    if (!current(c)) return refused('stale-attempt');
    if (active && !clear(active)) return refused('recovery-required');
    if (!absent(c)) return refused('ownership-changed');
    try {
      const shown = ports.previewTransientDocument({ kind: 'show', ownerToken: ports.ownerToken, sourceDocument: anchor.document,
        previewDocument: c.compiled.document, affectedEffectNodeIds: c.compiled.affectedEffectIds, presentation: ports.presentation,
        onCleared() { if (active === c) { active = null; c.lease = null; c.displayed = null; if (!absent(c)) block(); } } });
      if (shown.code !== 'shown') return refused('stale-frame');
      c.lease = shown.leaseToken; active = c;
      const resourceRequests = c.compiled.resourcePlan.flatMap(r => {
        const mask = c.masks.find(m => m.region.regionId === r.regionId);
        const resource = mask && buildCreativeRegionMaskResourceV1(creativePartnerRegionSnapshotV1(mask), r.targetLayerId);
        if (!resource) throw new Error('cp-region-resource-unavailable');
        return [{ kind: 'duplicate-raster' as const, layerId: r.targetLayerId, sourceLayerId: r.sourceLayerId }, resource];
      });
      if (resourceRequests.length && ports.previewTransientResources({ ownerToken: ports.ownerToken, leaseToken: shown.leaseToken, resources: resourceRequests }).code !== 'installed') {
        clear(c); return refused('publication-refused');
      }
      if (!current(c)) { clear(c); return refused('cancelled'); }
      const displayed = await ports.awaitDisplayedTransientFrame(ports.ownerToken, shown.leaseToken);
      if (!current(c) || active !== c || !displayed || displayed.ownerToken !== ports.ownerToken || displayed.leaseToken !== shown.leaseToken
        || displayed.documentId !== anchor.document.id || displayed.sourceRevision !== anchor.document.revision
        || !displayedTransientFrameIsLiveV1(displayed, ports.liveFrame())) { clear(c); return refused('stale-frame'); }
      c.displayed = displayed;
      c.frame = Object.freeze({ frameId: createId('cp-frame'), branchId: c.draft.branchId, graphDigest: c.draft.graphDigest,
        attempt: c.attempt, renderGeneration: initialContextGeneration, quality: 'exact' });
      c.proof = await proveCreativePartnerNativeGraphV1({ renderer, sourceDocument, compiled: c.compiled, draft: c.draft,
        mask: c.masks[0] ?? null, reference: c.masks[0]?.reference ?? null, isCurrent: () => displayedCurrent(c) });
      if (!c.proof || !displayedCurrent(c)) { clear(c); return refused('proof-unavailable'); }
      frames.set(c.frame, c); return output(c);
    } catch { clear(c); return refused(recovery ? 'recovery-required' : 'proof-unavailable'); }
    finally { ports.markDirty(); }
  }
  const executeKeep = createCreativePartnerNativeKeepV1({ compiler: ports.compiler,
    claim(ticket) { const value = claims.get(ticket.token); claims.delete(ticket.token); return value ?? null; },
    isCurrent(p) { const c = claimCandidates.get(p); return !!c && current(c) && !!c.proof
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
  const adapter: CreativePartnerCandidateAdapterV1 = {
    native: {
      async prepare(inputAttempt, inputDraft, signal) {
        const invocation = ++preparationEpoch;
        const attempt = parseCreativeAssignmentAttemptV1(inputAttempt);
        const draft = await verifyCreativeAssignmentDraftV1(inputDraft);
        if (signal.aborted || invocation !== preparationEpoch) return refused('cancelled');
        if (!attempt || !draft || !anchorCurrent() || !same(attempt.source, source) || draft.sourceDigest !== sourceDigest
          || draft.assignmentId !== attempt.assignmentId || draft.intentRevision !== attempt.intentRevision || draft.parentBranchId !== attempt.parentBranchId) return refused('stale-attempt');
        if (draft.graph.protection || draft.graph.regions.length > 1) return refused('unsupported');
        const accepted = draft.graph.regions.map(r => masks.get(r.acceptanceId));
        if (accepted.some((m, i) => !m || !same(m.region, draft.graph.regions[i]))) return refused('stale-region');
        if (committedMask && (!accepted[0] || !same(accepted[0].region, committedMask.region))) return refused('unsupported');
        const nativeIds = ids(draft.graph, false);
        const compiled = ports.compiler.compile({ sourceDocument, anchorDocument: anchor.document, graph: draft.graph, ownedIds: nativeIds, regions: draft.graph.regions });
        if (compiled.code !== 'compiled') return compiled;
        if (!anchorCurrent() || signal.aborted || invocation !== preparationEpoch) return refused('stale-attempt');
        // Admission failures retain the previous checked draft. Only a valid replacement revokes its frame.
        epoch++;
        for (const retained of candidates.values()) release(retained);
        const controller = new AbortController();
        const c: Candidate = { inputAttempt, attempt, draft, ids: nativeIds, compiled, anchor, masks: accepted as Mask[], controller,
          detach: () => signal.removeEventListener('abort', abort), epoch, model: JSON.stringify(compiled.document),
          lease: null, displayed: null, frame: null, proof: null, releasedForKeep: false };
        const abort = () => { controller.abort(); clear(c); };
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) abort();
        candidates.set(draft.branchId, c); attempts.set(inputAttempt, c);
        while (candidates.size > 3) candidates.delete(candidates.keys().next().value!);
        return show(c);
      },
      dismissPreview() { return !active || clear(active); },
      async show(attempt, branchId, signal) { const c = attempts.get(attempt); if (!c || c.draft.branchId !== branchId || signal.aborted) return refused('stale-attempt'); return show(c); },
      release(attempt) { const c = attempts.get(attempt); if (c) release(c); },
      isCurrent(attempt) { const c = attempts.get(attempt); return !!c && current(c); },
    },
    getSource: () => source,
    isFrameCurrent(frame) { const c = frames.get(frame); return !!c && c.frame === frame && displayedCurrent(c); },
    async adoptRegion(input, signal) {
      const c = frames.get(input.frame);
      const region = parseCreativeAssignmentRegionV1(input.region);
      if (!c || !region || !adapter.isFrameCurrent(input.frame) || signal.aborted || !same(region.source, c.attempt.source)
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
      const c = attempts.get(attempt);
      if (!c || c.draft.branchId !== branchId || !c.frame || !c.proof || !displayedCurrent(c)) return refused('stale-frame');
      const review = Object.freeze({ reviewId: createId('cp-review'), branchId, graphDigest: c.draft.graphDigest, source,
        finalFrameId: c.frame.frameId, proofDigests: Object.freeze([c.proof.proofDigest]), destination: 'active-document' as const, count: 1 as const });
      const ticket = Object.freeze({ token: Object.freeze({}) });
      const preparation: CreativePartnerKeepPreparationV1 = { review, attempt: c.attempt, draft: c.draft,
        compileInput: { sourceDocument, anchorDocument: anchor.document, graph: c.draft.graph, ownedIds: c.ids, regions: c.draft.graph.regions },
        preview: c.compiled, previewIds: c.ids, commitIds: ids(c.draft.graph, true), anchor, masks: c.masks, signal: c.controller.signal };
      claims.set(ticket.token, preparation); claimCandidates.set(preparation, c); reviews.set(review, ticket);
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
