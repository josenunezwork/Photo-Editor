// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
// 1. Adapter Contracts — host ports, draft witnesses, and retained resources.
// 2. Source Admission and Ownership — native source binding and candidate lifetimes.
// 3. Draft Display and Proof — resource IDs, preview presentation, and evidence.
// 4. Publication Resources — adjustment publication and History resource ownership.
// 5. Host Routes and Masks — native preparation, captures, and accepted regions.
// 6. Keep Review and Publication — review claims and full-size document changes.
// 7. Preview Cleanup — audition leases, dismissal, and disposal.
// Search for "── N." to jump. Readers that parse this file as text: none.

import { ASK_RISK_EDIT, ASK_RISK_PROTECTED, askMarkRepairWritesAt, centerAskRiskWindow, computePeakRiskWindows, type AskSpotlightImage } from '@/lib/automation/agent/creativePartner/askSpotlight';
import { computePhotoPhysicsProfile } from '@/lib/automation/generalImage/photoPhysicsProfile';
import {
  commitCreativePartnerProductDraftV1, prepareCreativePartnerProductPreviewV1, shopEditsInGraphV1,
} from '@/ui/canvas/agent/partner/creativePartnerProductDraft';
import { creativeAssignmentOperationStagesV1, usesOrderedAdjustmentStagesV1 } from '@/lib/automation/agent/creativePartner/orderedOperations';
import { expandLightBackgroundMask, type LightBackgroundMask } from '@/lib/automation/agent/creativePartner/lightBackground';
import { creativeAssignmentGraphsLookAlikeV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { compileAskLightBackgroundGraphDocumentV1 } from '@/ui/canvas/agent/partner/askStarterThumbnails';
import { askPreparationWorkerClient } from '@/ui/canvas/agent/partner/askPreparationWorkerClient';
import type { MarkRemovalPatch } from '@/lib/automation/agent/creativePartner/markRemovalPatch';
import type { MarkRemovalRequest } from '@/lib/automation/agent/creativePartner/markRemovalRequest';
import { addMarkRemovalLayer, markRemovalLayer } from './creativePartnerMarkRemoval';
import { creativePartnerRawSourceIsOpaqueV1 } from './creativePartnerSourceOpacity';
import { publishLayerFromAreaRefusalV1 } from './layerFromAreaRefusal';
import type { Compositor, LayerResourceResidencyWitnessV1 } from '@/engine/Compositor';
import type { RawTextureSnapshot } from '@/engine/gl/rawTextureSnapshot';
import type { Document } from '@/model/Document';
import { selectDemonstrationSuffixV1, classifyDemonstrationSpanV1, type DemonstrationSelectionV1, type DemonstrationSourceSnapshotV1 } from '@/lib/automation/agent/creativePartner/demonstration/demonstrationSpanClassifier';
import { interpretDemonstrationV1, reconcileDemonstrationGraphV1 } from '@/lib/automation/agent/creativePartner/demonstration/demonstrationInterpretation';
import { readHistoryRecipeMintTransitionV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import { classifyCreativePartnerExistingGraphV1 } from '@/lib/automation/agent/creativePartner/existingGraphAdmission';
import { combineSubjectBackgroundCapabilitiesV1, issueSubjectBackgroundCapabilityV1, type SubjectBackgroundCapabilityV1 } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundCapability';
import { regionMaskIsAdmittedV1 } from '@/lib/automation/agent/creativePartner/regions/regionAdmission';
import type { DraftScopeRegionTargetV1 } from '@/lib/automation/agent/creativePartner/regions/draftScopeFollowUp';
import { creativeSourcePixelsAreOpaqueV1 } from '@/lib/automation/agent/creative/regions/regionalCandidateAdmission';
import type { CreativePartnerProviderImageV1, CreativePartnerProviderCaptureV1 } from '@/lib/automation/agent/creativePartner/providerTypes';
import { CREATIVE_PARTNER_PROVIDER_LIMITS_V1 } from '@/lib/automation/agent/creativePartner/providerTypes';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { orderedCreativeAssignmentFrameV1 } from '@/lib/automation/agent/creativePartner/geometryAndNoise';
import { createId } from '@/model/Layer';
import { useEditorStore, commandPublishedForDocument, commandPublishedForWitness, type DocumentCommitWitness, type LayerResourceBridge } from '@/state/editorStore';
import type { Command } from '@/state/history';
import type { CreativePartnerKeepOutcomeV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { TransientDocumentPreviewPresentation } from '@/lib/shell/transientDocumentPreview';
import type { CreativeAssignmentCompilerPortV1, CreativeAssignmentCompiledV1, CreativeAssignmentNativeIdsV1, CreativeAssignmentNativePortV1, CreativeAssignmentNativeResultV1, CreativeAssignmentNativeStrategyV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentAttemptV1, CreativeAssignmentDraftV1, CreativeAssignmentEvidenceV1, CreativeAssignmentFrameV1, CreativeAssignmentGraphV1, CreativeAssignmentPublicationReviewV1, CreativeAssignmentRefusedV1, CreativeAssignmentRegionV1, CreativeAssignmentSourceV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { parseCreativeAssignmentAttemptV1, parseCreativeAssignmentGraphV1, parseCreativeAssignmentRegionV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import { createCreativeAssignmentDraftV1, verifyCreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import type { CreativePartnerResourceOwnerV1, CreativePartnerAcceptedMaskV1, CreativePartnerKeepPreparationV1, CreativePartnerKeepTicketV1, CreativePartnerNativeEnvironmentV1 } from '@/lib/automation/agent/creative/creativePartnerNativePorts';
import { createCreativePartnerNativeKeepV1 } from '@/lib/automation/agent/creative/creativePartnerNativeKeep';
import { createCreativePartnerFrozenReferenceResourceOwnerV1, createCreativePartnerNativeResourceRegistryV1, createCreativePartnerAdjustmentMaskResourceOwnerV1, type CreativePartnerNativeResourceHandleV1, creativePartnerRegionSnapshotV1 } from '@/lib/automation/agent/creative/creativePartnerNativeResources';
import { buildCreativeRegionMaskResourceV1 } from '@/lib/automation/agent/creative/regions/regionalMaskResources';
import { creativeInitialSourceShapeIsEligibleV1 } from '@/lib/automation/agent/creative/regions/regionalCorrectionAdmission';
import { creativePreservationAllocationBudgetV1, CREATIVE_MAX_SOURCE_PIXELS_V1 } from '@/lib/automation/agent/creative/regions/regionalPreservationBudget';
import { reviewedSelectionAlpha8DigestAsyncV1, reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import { sha256Bytes, canonicalStableJson } from '@/lib/automation/core';
import { displayedTransientFrameIsLiveV1, type DisplayedTransientFrameV1 } from './agentDisplayedTransientFrameInspection';
import { digestCreativePartnerNativeFrameV1, proveCreativePartnerMaskedGraphV1, type CreativePartnerNativeProofV1 } from './creativePartnerNativeProof';
import { createReviewedRegionInspectionV1, type AcceptedRegionInspectionV1 } from './creativePartnerReviewedRegionInspection';
import { createCreativePartnerSelectionNeutralCompilerV1, creativePartnerDocumentModelV1, creativePartnerDocumentWithoutSelectionV1 } from './creativePartnerSelectionContext';
import { automationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { materializeDocumentGeometryPlan, planDocumentGeometry, type DocumentGeometryOperation } from '@/lib/document/documentGeometry';
import { admitPredictedDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { upsampleAlpha8Bilinear } from '@/lib/selection/subjectMattePreparation';
import {
  applyStraightenPreviewTransformV1,
  buildGeometryKeepOperationV1,
  createSessionDenoiseRunnerV1,
  installOrderedFrameEffectsV1,
  prepareDenoisePreviewDocumentV1,
  prepareSubjectFrameOrShadowPreviewDocumentV1,
  splitCreativeAssignmentGraphV1,
  type DenoiseKernelRunnerV1,
  type SplitCreativeAssignmentGraphV1,
  type SubjectFrameRenderContextV1,
} from './creativePartnerGeometryAndDenoise';

// ── 1. Adapter Contracts ────────────────────────────────────────────────────

/** Host-only closure over the actual accepted project context ticket; never a serializable grant. */
export interface CreativePartnerPublicationContextV1 {
  readonly manifestDigest: string | null;
  readonly isCurrent: () => boolean;
  readonly withPublication: (action: () => unknown) => unknown | Promise<unknown>;
}
export interface CreativePartnerCandidateAdapterDependenciesV1 {
  readonly onBeforeNativeWork?: () => void;
  readonly expectedDocument: Document;
  /** Host-only qualification switch; canonical/provider input cannot select a native backend.
   *  `null` is the capability registry's refusal — no host-enabled, qualified row names a native
   *  shape — and refuses the adapter outright. Since `raster-carrier-v1` was retired (R90) there is
   *  no second shape to fall back to, so absent means the one strategy, never a weaker one. */
  readonly nativeStrategy?: CreativeAssignmentNativeStrategyV1 | null;
  /** Capture once during preparation. A configured binder returning null refuses admission. */
  readonly capturePublicationContext?: (attempt: CreativeAssignmentAttemptV1, draft: CreativeAssignmentDraftV1) => CreativePartnerPublicationContextV1 | null;
  /** The draft is visible; its final operation admission may still be pending. */
  readonly onDisplayedPreview?: (input: Readonly<{ attempt: CreativeAssignmentAttemptV1; draft: CreativeAssignmentDraftV1; frame: CreativeAssignmentFrameV1; isCurrent: () => boolean }>) => void;
  readonly readEnvironment: () => (CreativePartnerNativeEnvironmentV1 & Readonly<{ renderer: Compositor; bridge: LayerResourceBridge }>) | null;
  /** The resource owner also runs during History replay, when admission is paused. */
  readonly readHistoryEnvironment?: () => Readonly<{ document: Document | null; bridge: LayerResourceBridge | null }> | null;
  readonly compiler: CreativeAssignmentCompilerPortV1;
  readonly ownerToken: string;
  readonly presentation: TransientDocumentPreviewPresentation;
  readonly previewTransientDocument: CanvasActions['previewTransientDocument'];
  readonly previewTransientResources: CanvasActions['previewTransientResources'];
  readonly awaitDisplayedTransientFrame: CanvasActions['awaitDisplayedTransientFrame'];
  readonly commitDocumentGeometry?: (operation: DocumentGeometryOperation, afterTransform?: (after: Document) => Document,
    fitViewportOnAspectChange?: boolean, historyLabel?: string) => Promise<DocumentCommitWitness | undefined>;
  readonly runDenoiseKernel?: DenoiseKernelRunnerV1;
  readonly resolveSubjectFrameContext?: (graph: CreativeAssignmentGraphV1) => SubjectFrameRenderContextV1 | null;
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
  readonly nativeEffects?: readonly import('@/model/AdjustmentNode').AdjustmentNode[];
  readonly isCurrent: () => boolean;
}
export interface CreativePartnerNativeProviderCaptureV1 {
  readonly code: 'captured';
  readonly part: CreativePartnerProviderImageV1;
  readonly capture: CreativePartnerProviderCaptureV1;
  readonly isCurrent: () => boolean;
}
export interface CreativePartnerManualDemonstrationV1 {
  readonly code: 'prepared';
  readonly snapshot: DemonstrationSourceSnapshotV1;
  readonly previousSource: CreativeAssignmentSourceV1;
  readonly baseBranchId: string;
  /** Environment currentness remains true after acceptance; the private ticket is separately consumed. */
  readonly isCurrent: () => boolean;
}
export interface CreativePartnerCandidateAdapterV1 {
  /** `markedArea` is the person's marked area as source-size alpha (0–255); with it the area names the mark. */
  prepareMarkRemoval?(attempt: CreativeAssignmentAttemptV1, target: MarkRemovalRequest, signal: AbortSignal, markedArea?: Uint8Array | null):
    Promise<'ready' | 'not-isolated' | 'unavailable'>;
  inspectAcceptedRegion(region: CreativeAssignmentRegionV1, expectedSource: CreativeAssignmentSourceV1): AcceptedRegionInspectionV1 | CreativeAssignmentRefusedV1;
  prepareManualDemonstration(count: number, signal: AbortSignal): Promise<CreativePartnerManualDemonstrationV1 | CreativeAssignmentRefusedV1>;
  acceptManualDemonstration(prepared: CreativePartnerManualDemonstrationV1, signal: AbortSignal): Promise<Readonly<{ code: 'reconciled'; source: CreativeAssignmentSourceV1; graph: CreativeAssignmentGraphV1 }> | CreativeAssignmentRefusedV1>;
  readonly native: CreativeAssignmentNativePortV1;
  /** Original/reference both mean the immutable admitted original, not a regional protection reference. */
  captureProviderImage(input: Readonly<{ attempt: CreativeAssignmentAttemptV1; role: 'original' | 'reference' | 'derived'; frame?: CreativeAssignmentFrameV1; committedBranchId?: string }>, signal: AbortSignal): Promise<CreativePartnerNativeProviderCaptureV1 | CreativeAssignmentRefusedV1>;
  captureSpotlight?(frame: CreativeAssignmentFrameV1, signal: AbortSignal): Promise<AskSpotlightImage | null>;
  captureComparison(frame: CreativeAssignmentFrameV1, signal: AbortSignal, retainedBytes: number): Promise<CreativePartnerComparisonCaptureV1 | CreativeAssignmentRefusedV1>;
  admitDraftGraph(input: Readonly<{ attempt: CreativeAssignmentAttemptV1; draft: CreativeAssignmentDraftV1 }>, signal: AbortSignal): Promise<Readonly<{ code: 'admitted'; capability: 'admitted'; protection: 'compatible' }> | CreativeAssignmentRefusedV1>;
  readOnlyKeptGraph(): CreativePartnerKeptGraphSnapshotV1 | null;
  getSource(): CreativeAssignmentSourceV1;
  isFrameCurrent(frame: CreativeAssignmentFrameV1): boolean;
  adoptRegion(input: Readonly<{ region: CreativeAssignmentRegionV1; alpha8: Uint8Array; frame: CreativeAssignmentFrameV1 }>, signal: AbortSignal): Promise<Readonly<{ code: 'accepted'; region: CreativeAssignmentRegionV1 }> | CreativeAssignmentRefusedV1>;
  adoptLocalSubjectBackground(input: Readonly<{
    attempt: CreativeAssignmentAttemptV1;
    target: DraftScopeRegionTargetV1;
    alpha8: Uint8Array;
    within?: CreativeAssignmentRegionV1;
    forKeep?: (signal: AbortSignal) => Promise<Uint8Array | null>;
    precomputed?: Readonly<{ digest: string; flippedFloatMask?: Float32Array | null; ownedAlpha8?: boolean }>;
  }>, signal: AbortSignal): Promise<Readonly<{ code: 'accepted'; region: CreativeAssignmentRegionV1; capability: SubjectBackgroundCapabilityV1 }> | CreativeAssignmentRefusedV1>;
  adoptLocalMarkedRegion?(input: Readonly<{ attempt: CreativeAssignmentAttemptV1; alpha8: Uint8Array }>, signal: AbortSignal): Promise<Readonly<{ code: 'accepted'; region: CreativeAssignmentRegionV1; capability: SubjectBackgroundCapabilityV1 }> | CreativeAssignmentRefusedV1>;
  getSubjectBackgroundCapability(): SubjectBackgroundCapabilityV1 | undefined;
  releaseRegion(region: CreativeAssignmentRegionV1): void;
  freezeProtection(input: Readonly<{ region: CreativeAssignmentRegionV1; frame?: CreativeAssignmentFrameV1; committedBranchId?: string }>, signal: AbortSignal): Promise<Readonly<{ code: 'frozen'; protection: NonNullable<CreativeAssignmentGraphV1['protection']> }> | CreativeAssignmentRefusedV1>;
  releaseProtection(binding: NonNullable<CreativeAssignmentGraphV1['protection']>): boolean;
  preparePublicationReview(attempt: CreativeAssignmentAttemptV1, branchId: string): CreativeAssignmentPublicationReviewV1 | CreativeAssignmentRefusedV1;
  /** Only the exact locally returned review identity is accepted; every attempt consumes it. */
  keep(review: CreativeAssignmentPublicationReviewV1, signal?: AbortSignal): Promise<CreativePartnerKeepOutcomeV1>;
  dismissPreview(): boolean;
  recoveryRequired(): boolean;
  /** MAGIC1 S1. True while the admitted source, the live anchor and their resources are all current. */
  sourceIsCurrent(): boolean;
  /**
   * MAGIC1 S3. Render-only audition of a whole-photo graph in the canvas's speculative slot. See
   * `CreativePartnerAuditionV1` in `partner/creativePartnerCanvasTypes.ts` for the contract.
   */
  audition(graph: CreativeAssignmentGraphV1, presentation?: TransientDocumentPreviewPresentation, lightMask?: LightBackgroundMask | null): CreativePartnerAdapterAuditionV1 | CreativeAssignmentRefusedV1;
  dispose(): void;
}
/** The adapter-level audition handle the canvas host wraps; see `CreativePartnerAuditionV1`. */
export interface CreativePartnerAdapterAuditionV1 {
  readonly code: 'auditioning';
  /** True while this audition's pixels are the ones on the canvas. */
  isShowing(): boolean;
  /**
   * Ends the audition. `restored`: the draft that was showing is displayed again and its exhaustive
   * proof has been re-run on the new display with the identical proof digest, so its Keep review is
   * valid again. `cleared`: no draft was suspended; the canvas shows the photo. `superseded`: a newer
   * audition or a real draft took the slot first; nothing was done. `failed`: the draft could not be
   * restored and proven, and has been cleared — it cannot be kept.
   */
  clear(): Promise<'restored' | 'cleared' | 'superseded' | 'failed'>;
}
interface Candidate {
  readonly inputAttempt: CreativeAssignmentAttemptV1;
  readonly publicationContext: CreativePartnerPublicationContextV1 | null;
  readonly protection: FrozenProtection | null;
  readonly previewOwners: { id: string; owner: CreativePartnerResourceOwnerV1 }[];
  readonly attempt: CreativeAssignmentAttemptV1;
  readonly draft: CreativeAssignmentDraftV1;
  readonly split: SplitCreativeAssignmentGraphV1;
  readonly frameEffectLayerId: string | null;
  readonly subjectFrameContext: SubjectFrameRenderContextV1 | null;
  readonly markRepair: Readonly<{ patch: MarkRemovalPatch; pixels: Uint8Array; digest: string }> | null;
  readonly ids: CreativeAssignmentNativeIdsV1;
  readonly compiled: CreativeAssignmentCompiledV1;
  readonly documentUnitInstanceIds: readonly string[];
  readonly anchor: CreativePartnerNativeEnvironmentV1;
  readonly masks: readonly Mask[];
  keepMasks: readonly Mask[] | null;
  readonly controller: AbortController;
  readonly detach: () => void;
  readonly epoch: number;
  readonly model: string;
  lease: string | null;
  displayed: DisplayedTransientFrameV1 | null;
  spotlightDocument: Document | null;
  frame: CreativeAssignmentFrameV1 | null;
  proof: CreativePartnerNativeProofV1 | Readonly<{ nativeDigest: string | null; proofDigest: string; kinds: readonly ['native-operations'] }> | null;
  releasedForKeep: boolean;
  /** MAGIC1 S3: displaced by an audition; frame, reviews and claims retained, never displayed-current. */
  suspended: boolean;
  visit: number;
  resourceWitnesses: readonly LayerResourceResidencyWitnessV1[];
}
type Mask = CreativePartnerAcceptedMaskV1 & Readonly<{ forKeep?: (signal: AbortSignal) => Promise<Uint8Array | null> }>;
/**
 * `referenceDigest` is taken at freeze time, over the bytes the freeze actually inspected, and is
 * retained independently of the snapshot itself. The proof re-derives it from the retained pixels
 * before believing them, so bytes altered after the freeze's own digest check cannot pass as the
 * frozen appearance simply because the installed carrier was built from the same altered bytes.
 */
interface FrozenProtection { readonly binding: NonNullable<CreativeAssignmentGraphV1['protection']>; readonly pixels: RawTextureSnapshot; readonly referenceDigest: string; }
const refused = (reason: CreativeAssignmentRefusedV1['reason']): CreativeAssignmentRefusedV1 => ({ code: 'refused', reason });
const same = (left: unknown, right: unknown) => {
  try { const budget = { maxDepth: 24, maxNodes: 8192, maxStringCodeUnits: 131072, maxUtf8Bytes: 262144 };
    return canonicalStableJson(left, budget) === canonicalStableJson(right, budget); } catch { return false; }
};

/** Native S0 and whole-photo S2/S3/S4 adapter. The immutable source, live anchor and reviewed region reference have independent lifetimes. */
// ── 2. Source Admission and Ownership ───────────────────────────────────────

export async function createCreativePartnerCandidateAdapterV1(ports: CreativePartnerCandidateAdapterDependenciesV1): Promise<CreativePartnerCandidateAdapterV1 | null> {
  const initial = ports.readEnvironment();
  if (!initial || initial.document !== ports.expectedDocument) return null;
  // MAGIC1 T. The person's selection is context, not photo: shape is judged without it, and it rides
  // along by reference through compile, proof and Keep (see `creativePartnerSelectionContext.ts`).
  const shape = creativePartnerDocumentWithoutSelectionV1(initial.document);
  const compiler = createCreativePartnerSelectionNeutralCompilerV1(ports.compiler);
  const simpleSource = creativeInitialSourceShapeIsEligibleV1(shape);
  const topology = simpleSource ? null : classifyCreativePartnerExistingGraphV1(shape);
  if (!simpleSource && (!topology || topology.code !== 'topology-supported'
    || topology.tier === 'S2' && initial.document.layers[0]!.locked)) return null;
  // An explicitly absent strategy is a refusal, not a fallback: the registry names no qualified
  // native shape, and building one anyway would be a native document nothing has proved.
  if (ports.nativeStrategy === null) return null;
  let original = initial.document;
  // A pristine source above the legacy grid is S1. Its source identity streams over tiles;
  // local native drafts use a viewport grid while model attempts retain their release envelope.
  const streamedOnly = original.width * original.height > CREATIVE_MAX_SOURCE_PIXELS_V1;
  const streamedSourceShape = streamedOnly && topology?.code === 'topology-supported'
    && topology.tier === 'S2' && topology.existingEffectCount === 0
    && topology.requiredMaskLayerIds.length === 0 && original.layers.length === 1;
  // Single unlocked unmasked raster layers at full opacity and normal blend may be transparent cutout
  // PNGs; admit valid [0, 1] alpha with visible interior coverage while keeping multi-layer S4 opaque.
  const singleLayerCutoutCandidate = shape.layers.length === 1
    && (simpleSource || (topology?.code === 'topology-supported' && topology.tier === 'S2' && !shape.layers[0]!.locked));
  // A kept "transparent background" is an opaque photo under Ask's transparent subject-safe fill. Re-admitting it
  // (after a selection or any other change that ends the bound session) must accept the alpha that fill makes;
  // without this the continued session refused every later request on that photo.
  const keptTransparentBackdrop = shape.layers.some(layer => layer.visible && layer.type === 'adjustment'
    && layer.effects.length === 1 && layer.effects[0]!.type === 'color-fill'
    && layer.effects[0]!.params.subjectSafeMask === true && layer.effects[0]!.params.transparent === true);

  const tier = streamedSourceShape ? 'S1' as const : topology?.code === 'topology-supported' ? topology.tier : 'S0';
  // The immutable source is the photo without the selection; `sourceModel` still binds the live one.
  let sourceDocument = structuredClone(shape);
  let sourceModel = creativePartnerDocumentModelV1(original);
  const renderer = initial.renderer; const initialBridge = initial.bridge;
  const denoiseRunner = createSessionDenoiseRunnerV1(ports.runDenoiseKernel);
  const initialContextGeneration = initial.contextGeneration;
  let baseId = original.layers[0]!.id;
  const storage = renderer.deepColorReadbackSupported() ? 'rgba16f-float32' : 'rgba8';
  // Small sessions retain the conservative existing allocation charge. Large local sessions
  // stream source identity; model capture and protected-reference paths check their own budgets.
  if (!streamedOnly && !creativePreservationAllocationBudgetV1(original.width, original.height, storage,
    original.width * original.height * 4 + 32 * 1024 * 1024, 'conservative-default').allowed) return null;
  let witnesses: LayerResourceResidencyWitnessV1[] = [];
  const requiredLayers = topology?.code === 'topology-supported' ? topology.requiredRasterLayerIds : [baseId];
  for (const id of requiredLayers) {
    const layer = original.layers.find(value => value.id === id)!;
    const witness = renderer.captureLayerResourceWitness(id, layer.sourceSize.w, layer.sourceSize.h);
    if (!witness) return null;
    witnesses.push(witness);
  }
  const baselineMasks: { id: string; mask: NonNullable<ReturnType<typeof renderer.resources.getMask>>; generation: number }[] = [];
  if (topology?.code === 'topology-supported') {
    for (const id of topology.requiredMaskLayerIds) {
      const mask = renderer.resources.getMask(id);
      const layer = original.layers.find(value => value.id === id)!;
      if (!mask || mask.width !== layer.sourceSize.w || mask.height !== layer.sourceSize.h) return null;
      baselineMasks.push({ id, mask, generation: mask.storageMutationGeneration });
    }
    // The per-layer probe holds one full-resolution carrier, which is what an S1 admission exists to
    // avoid, and it is only needed where the composite is not the layer. The S1 shape is a single
    // opaque raster at opacity 1 with normal blend and no mask, so its composite IS that layer, and
    // the streamed digest below examines every alpha sample of exactly those pixels. Skipping the
    // probe there removes a carrier without removing the opacity requirement.
    if (!streamedSourceShape && !singleLayerCutoutCandidate) {
      for (const id of topology.opaqueRasterLayerIds) {
        if (streamedOnly) {
          const layer = original.layers.find(value => value.id === id)!;
          const witness = witnesses[requiredLayers.indexOf(id)];
          if (!witness || !await creativePartnerRawSourceIsOpaqueV1({ renderer, witness, layerId: id,
            width: layer.sourceSize.w, height: layer.sourceSize.h,
            isCurrent: () => ports.readEnvironment()?.document === original })) return null;
        } else if (!creativeSourcePixelsAreOpaqueV1(renderer.captureCreativeNativeSnapshot(original, id))) return null;
      }
    }
  }
  // Streamed admitted source: bounded tile reads and an incremental raw SHA over the composited
  // graph, with no full-resolution CPU carrier. Single-layer unmasked cutouts allow valid [0, 1]
  // alpha with visible interior pixels; empty rasters and non-cutout topologies still refuse here.
  const baselineMasksCurrent = () => baselineMasks.every(({ id, mask, generation }) => renderer.resources.getMask(id) === mask && mask.storageMutationGeneration === generation);
  const streamedSource = await digestCreativePartnerNativeFrameV1({ renderer, document: original,
    width: original.width, height: original.height, storage, localPreview: true,
    allowTranslucent: singleLayerCutoutCandidate || keptTransparentBackdrop,
    requireVisibleAlpha: singleLayerCutoutCandidate || keptTransparentBackdrop,
    isCurrent: () => ports.readEnvironment()?.document === original });
  if (!streamedSource) return null;
  let sourceDigest = streamedSource.nativeDigest;
  const stableInitial = ports.readEnvironment();
  if (!stableInitial || stableInitial.document !== original || stableInitial.history !== initial.history || stableInitial.renderer !== renderer
    || stableInitial.bridge !== initial.bridge || stableInitial.documentEpoch !== initial.documentEpoch || stableInitial.contextGeneration !== initial.contextGeneration
    || creativePartnerDocumentModelV1(original) !== sourceModel || !witnesses.every(witness => renderer.layerResourceWitnessMatches(witness)) || !baselineMasksCurrent()) return null;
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
  let frozenProtection: FrozenProtection | null = null;
  const candidates = new Map<string, Candidate>();
  const documentUnits = new Map<string, { relative: boolean; value: string }>();
  const unitIds = (graph: CreativeAssignmentGraphV1, origin: CreativeAssignmentAttemptV1['origin']) => graph.operations.filter(operation => {
    const value = JSON.stringify(operation), prior = documentUnits.get(operation.instanceId);
    const relative = prior ? origin === 'model' && value !== prior.value ? false : prior.relative : origin === 'local';
    return relative;
  }).map(operation => operation.instanceId);
  let retainedScope: CreativeAssignmentAttemptV1 | null = null;
  const sameWorkScope = (attempt: CreativeAssignmentAttemptV1) => !!retainedScope
    && attempt.sessionId === retainedScope.sessionId && attempt.assignmentId === retainedScope.assignmentId
    && attempt.intentRevision === retainedScope.intentRevision && attempt.workEpoch === retainedScope.workEpoch
    && same(attempt.source, retainedScope.source);
  const frames = new WeakMap<object, Candidate>();
  const markPatches = new Map<string, Readonly<{ source: CreativeAssignmentSourceV1; patch: MarkRemovalPatch }>>();
  const resolveMarkPatch = (operation: SplitCreativeAssignmentGraphV1['markRemoval']) => {
    const entry = operation ? markPatches.get(operation.instanceId) : undefined;
    return entry?.source === source ? entry.patch : null;
  };
  const demonstrations = new WeakMap<object, { selection: DemonstrationSelectionV1; graph: CreativeAssignmentGraphV1; beforeAnchor: CreativePartnerNativeEnvironmentV1; environment: CreativePartnerNativeEnvironmentV1 }>();
  const masks = new Map<string, Mask>();
  const refinedMasks = new WeakMap<Mask, Uint8Array>();
  const previewMaskData = new WeakMap<Mask, Float32Array>();
  let subjectBackgroundCapability: SubjectBackgroundCapabilityV1 | undefined;
  let subjectBackgroundRegions: CreativeAssignmentRegionV1[] = [];
  const reviews = new WeakMap<object, CreativePartnerKeepTicketV1>();
  const candidateReviews = new Map<Candidate, Set<CreativeAssignmentPublicationReviewV1>>();
  const claims = new WeakMap<object, CreativePartnerKeepPreparationV1>();
  const claimCandidates = new WeakMap<object, Candidate>();
  const block = () => { recovery = true; try { ports.onRecovery(); } catch { /* Notification cannot reopen the owner. */ } };
  const registry = createCreativePartnerNativeResourceRegistryV1(block);
  type RetainedResource = { handle: CreativePartnerNativeResourceHandleV1; acceptanceId: string; referenceKey: string | null };
  let committedResources = new Map<string, RetainedResource>();
  let pendingResources: Map<string, RetainedResource> | null = null;
  let pendingOwner: CreativePartnerResourceOwnerV1 | null = null;
  const readHistoryEnvironment = ports.readHistoryEnvironment ?? ports.readEnvironment;
  const immutableResourceCurrent = () => creativePartnerDocumentModelV1(original) === sourceModel
    && witnesses.every(witness => renderer.layerResourceWitnessMatches(witness))
    && baselineMasksCurrent()
    && !renderer.isContextLost();
  const sourceCurrent = () => !disposed && !recovery && immutableResourceCurrent();
  const runtimeCurrent = () => {
    const live = ports.readEnvironment();
    return !!live && sourceCurrent() && live.renderer === renderer && live.bridge === initial.bridge
      && live.contextGeneration === initial.contextGeneration && live.documentEpoch === anchor.documentEpoch;
  };
  const anchorCurrent = () => {
    const live = ports.readEnvironment();
    return !!live && runtimeCurrent() && live.document === anchor.document && live.history === anchor.history
      && creativePartnerDocumentModelV1(live.document) === anchorModel
      && (pendingOwner?.verifyInstalled() || [...committedResources.values()].every(value => registry.isInstalled(value.handle)));
  };
  const reviewedInspection = createReviewedRegionInspectionV1({
    beforeWork: () => ports.onBeforeNativeWork?.(),
    capture(region, expectedSource) {
      if (!anchorCurrent() || pendingResources || !same(expectedSource, source)) return null;
      const mask = masks.get(region.acceptanceId);
      if (!mask || !same(mask.region, region) || region.mapping !== 'identity-v1'
        || region.width !== source.width || region.height !== source.height
        || !Number.isSafeInteger(region.width) || !Number.isSafeInteger(region.height)
        || region.width < 1 || region.height < 1 || mask.alpha8.length !== region.width * region.height) return null;
      return { mask, source, anchor, storage };
    },
  });
  const contextCurrent = (c: Candidate) => { try { return !c.publicationContext || c.publicationContext.isCurrent(); } catch { return false; } };
  const current = (c: Candidate) => c.protection === frozenProtection && contextCurrent(c) && anchorCurrent() && !c.controller.signal.aborted && c.epoch === epoch
    && c.anchor.document === anchor.document && c.anchor.history === anchor.history && creativePartnerDocumentModelV1(c.compiled.document) === c.model
    && (c.lease === null || c.resourceWitnesses.every(witness => renderer.layerResourceWitnessMatches(witness)))
    && c.masks.every(m => masks.get(m.region.acceptanceId) === m);
  const absent = (c: Candidate) => c.compiled.resourcePlan.every(r => renderer.layerResourceAbsent(r.targetLayerId));
  function localMaskedCrop(split: SplitCreativeAssignmentGraphV1) {
    if (!split.crop || split.straighten || split.denoise || split.frameSubject || split.floorShadow
      || !split.mappedGraph.regions.length
      || !split.mappedGraph.operations.every(op => op.scope.kind === 'region' && (op.kind === 'color-fill' || op.kind === 'exposure'))) return null;
    // Plan on the immutable source, not the live anchor: the anchor also holds the masked layers of
    // earlier Keeps in this session, which this draft re-mints from its graph (and crops through
    // keepMasks). Planning on the anchor refused "crop to square" after a kept transparent background.
    const operation = buildGeometryKeepOperationV1(sourceDocument, split.crop, null);
    const plan = planDocumentGeometry(sourceDocument, operation);
    // The crop may move/scale the source layer without rewriting its pixels. Only newly minted masks need resources.
    return plan.kind === 'planned' && plan.resourceEntries.every(entry => !entry.source && !entry.mask) ? operation : null;
  }
  const releasePreviewOwners = (c: Candidate): boolean => {
    let absent = true;
    for (const { id, owner } of c.previewOwners.splice(0)) {
      try { renderer.disposeLayerResource(id); } catch { /* Exact absence below decides cleanup. */ }
      if (!renderer.layerResourceAbsent(id)) absent = false;
      owner.disposeRetainedData();
    }
    if (!absent) block(); return absent;
  };
  const clear = (c: Candidate): boolean => {
    if (c.frame) frames.delete(c.frame);
    for (const review of candidateReviews.get(c) ?? []) {
      const ticket = reviews.get(review); if (ticket) claims.delete(ticket.token); reviews.delete(review);
    }
    candidateReviews.delete(c);
    if (!releasePreviewOwners(c)) return false;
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
  /**
   * MAGIC1 S3. The one audition this adapter may have on the canvas, and the proven draft it
   * displaced, if any. An audition is never a candidate: it has no frame, review, claim or proof.
   */
  type AuditionState = { lease: string | null; resume: Readonly<{ c: Candidate; frame: CreativeAssignmentFrameV1; proofDigest: string }> | null };
  let audition: AuditionState | null = null;
  /** Clears the audition's lease, if it has one; the state itself is the caller's to drop. */
  const auditionLease = () => {
    const lease = audition?.lease ?? null;
    if (!audition || lease === null) return;
    audition.lease = null;
    try { ports.previewTransientDocument({ kind: 'clear', ownerToken: ports.ownerToken, leaseToken: lease }); } catch { /* The canvas's own clear path settles it. */ }
  };
  /** Ends any audition and forgets the draft it displaced: a draft that was replaced stays replaced. */
  const dropAudition = () => {
    const resume = audition?.resume ?? null;
    auditionLease(); audition = null;
    if (resume && active !== resume.c) clear(resume.c);
  };
  // ── 3. Draft Display and Proof ─────────────────────────────────────────────

  /**
   * `commit` reuses the kept layers' ids and mask resources. A masked crop passes false: its Keep
   * installs cropped masks, and a reused id would keep the earlier full-size mask resource.
   */
  function ids(graph: CreativeAssignmentGraphV1, commit: boolean): CreativeAssignmentNativeIdsV1 {
    const prior = commit ? committedIds : null;
    const ordered = usesOrderedAdjustmentStagesV1(graph);
    const orderedAdjustments = ordered ? creativeAssignmentOperationStagesV1(graph).map(stage => {
      const previous = prior?.orderedAdjustments?.find(value => value.regionId === stage.regionId
        && value.effects[0]?.instanceId === stage.operations[0]?.instanceId);
      const region = graph.regions.find(region => region.regionId === stage.regionId);
      const reusableLayer = previous && (!region || committedResources.get(previous.layerId)?.acceptanceId === region.acceptanceId);
      return {
        regionId: stage.regionId,
        layerId: reusableLayer ? previous.layerId : createId('cp-ordered-adjustment'),
        effects: stage.operations.map(op => ({
          instanceId: op.instanceId,
          effectId: previous?.effects.find(effect => effect.instanceId === op.instanceId)?.effectId ?? createId('cp-effect'),
        })),
      };
    }) : undefined;
    const globals = graph.operations.filter(op => op.scope.kind === 'whole-photo');
    const regions = graph.regions.filter(r => graph.operations.some(op => op.scope.kind === 'region' && op.scope.regionId === r.regionId));
    return { strategy: 'masked-adjustment-v1',
      protectionLayerId: graph.protection ? (() => {
        const priorLayerId = prior?.protectionLayerId; const retained = priorLayerId ? committedResources.get(priorLayerId) : null;
        const mask = graph.regions.find(region => region.regionId === graph.protection!.regionId);
        return retained && retained.acceptanceId === mask?.acceptanceId && retained.referenceKey === JSON.stringify(graph.protection)
          ? priorLayerId! : createId('cp-protection');
      })() : null,
      // Only whole-photo work gets the layered source's global adjustment layer; an area Keep adds no empty one.
      adjustmentLayerId: !ordered && (tier === 'S3' || tier === 'S4') && globals.length > 0 ? prior?.adjustmentLayerId ?? createId('cp-adjustment') : null, baseLayerId: baseId,
      globalEffects: (ordered ? [] : globals).map(op => ({ instanceId: op.instanceId, effectId: prior?.globalEffects.find(e => e.instanceId === op.instanceId)?.effectId ?? createId('cp-global') })),
      ...(orderedAdjustments ? { orderedAdjustments } : {}),
      regionAdjustments: (ordered ? [] : regions).map(region => {
        const previous = prior?.regionAdjustments.find(value => value.regionId === region.regionId);
        const retained = previous && committedResources.get(previous.layerId);
        return { regionId: region.regionId, layerId: retained?.acceptanceId === region.acceptanceId ? previous!.layerId : createId('cp-region-adjustment'),
          effects: graph.operations.filter(op => op.scope.kind === 'region' && op.scope.regionId === region.regionId)
            .map(op => ({ instanceId: op.instanceId, effectId: previous?.effects.find(e => e.instanceId === op.instanceId)?.effectId ?? createId('cp-local') })) };
      }) };
  }
  function output(c: Candidate): CreativeAssignmentNativeResultV1 {
    if (!c.frame || !c.proof || !displayedCurrent(c)) return refused('stale-frame');
    const evidence: CreativeAssignmentEvidenceV1[] = c.proof.kinds.map(kind => ({ evidenceId: createId('cp-evidence'),
      binding: { attempt: c.attempt, branchId: c.draft.branchId, graphDigest: c.draft.graphDigest, frameId: c.frame!.frameId,
        renderGeneration: c.frame!.renderGeneration, quality: 'exact', contextManifestDigest: c.publicationContext?.manifestDigest ?? null }, clauseIds: [], channel: 'mechanical',
      kind, status: 'proven', proofDigest: c.proof!.proofDigest, reason: null }));
    return Object.freeze({ code: 'draft-ready', draft: c.draft, frame: c.frame, evidence: Object.freeze(evidence) });
  }
  /**
   * `restore` (MAGIC1 S3) re-displays a candidate an audition displaced. It keeps the candidate's
   * frame identity — the same graph, attempt and render generation on the same anchor — but nothing
   * else: the new display gets its own lease, and Keep stays unavailable until the exhaustive proof
   * has run again on that display and produced the very proof digest the retained review names.
   * Any other outcome clears the candidate, review and all.
   */
  async function show(c: Candidate, signal: AbortSignal, restore: Readonly<{ frame: CreativeAssignmentFrameV1; proofDigest: string }> | null = null): Promise<CreativeAssignmentNativeResultV1> {
    if (!current(c) || signal.aborted) return refused('stale-attempt');
    const visit = ++c.visit;
    let ownLease: string | null = null;
    const clearVisit = () => { if (ownLease !== null && c.lease === ownLease) clear(c); };
    const visitCurrent = () => !signal.aborted && c.visit === visit && current(c);
    const abortVisit = () => { if (c.visit === visit) c.visit++; clearVisit(); };
    signal.addEventListener('abort', abortVisit, { once: true });
    try {
      for (const r of c.compiled.resourcePlan) {
        if (r.kind !== 'mask-only') continue;
        const mask = c.masks.find(m => m.region.regionId === r.regionId);
        if (mask && mask.localPreview && !previewMaskData.has(mask) && mask.region.width * mask.region.height >= 1_000_000) {
          const prepared = await askPreparationWorkerClient.digestAndFloatMask({
            alpha8: mask.alpha8,
            width: mask.region.width,
            height: mask.region.height,
            buildFlippedFloatMask: true,
            signal,
          });
          if (!visitCurrent()) return refused('cancelled');
          if (prepared?.admitted && prepared.digest === mask.region.maskDigest && prepared.flippedFloatMask) {
            previewMaskData.set(mask, prepared.flippedFloatMask);
          }
        }
      }
    } catch {
      signal.removeEventListener('abort', abortVisit);
      return refused('proof-unavailable');
    }
    if (!visitCurrent()) { signal.removeEventListener('abort', abortVisit); return refused('cancelled'); }
    if (active === c && !clear(c)) { signal.removeEventListener('abort', abortVisit); return refused('recovery-required'); }
    c.frame = null; c.proof = null; c.releasedForKeep = false; c.suspended = false;
    if (restore === null) { auditionLease(); audition = null; }
    const preparedLayerIds: string[] = [];
    try {
      let previewDocument = c.compiled.document;
      let patchLayer: ReturnType<typeof markRemovalLayer> | null = null;
      if (c.markRepair) {
        patchLayer = markRemovalLayer(c.markRepair.patch);
        preparedLayerIds.push(patchLayer.id);
        renderer.uploadPixelsToLayer(patchLayer.id, c.markRepair.patch.width, c.markRepair.patch.height, c.markRepair.pixels);
        previewDocument = addMarkRemovalLayer(previewDocument, patchLayer);
      }
      if (c.split.denoise) {
        const denoisedPreview = await prepareDenoisePreviewDocumentV1({
          compiledDocument: previewDocument,
          sourceDocument,
          renderer,
          denoisePermille: c.split.denoise.denoisePermille,
          signal,
          runDenoise: denoiseRunner.run,
        });
        if (!denoisedPreview) return refused(signal.aborted ? 'cancelled' : 'proof-unavailable');
        preparedLayerIds.push(denoisedPreview.previewLayerId);
        previewDocument = denoisedPreview.document;
      }
      if (c.split.frameSubject !== null || c.split.floorShadow !== null) {
        if (!c.subjectFrameContext) return refused('unsupported');
        const common = { compiledDocument: previewDocument, sourceDocument, renderer, context: c.subjectFrameContext, signal };
        const edits = shopEditsInGraphV1(c.draft.graph);
        if (edits) {
          const product = await prepareCreativePartnerProductPreviewV1({ ...common, edits });
          if (!product) return refused(signal.aborted ? 'cancelled' : 'proof-unavailable');
          preparedLayerIds.push(...product.previewLayerIds);
          product.install();
          previewDocument = product.document;
        } else {
          const framed = await prepareSubjectFrameOrShadowPreviewDocumentV1({
            ...common, frameSubject: c.split.frameSubject, floorShadow: c.split.floorShadow, backdropRgb: c.split.backdropRgb,
          });
          if (!framed) return refused(signal.aborted ? 'cancelled' : 'proof-unavailable');
          preparedLayerIds.push(framed.previewLayerId);
          previewDocument = framed.document;
        }
      }
      if (c.frameEffectLayerId) {
        const base = creativePartnerDocumentWithoutSelectionV1(anchor.document);
        const geometry = buildGeometryKeepOperationV1(base, c.split.crop, c.split.straighten);
        const plan = planDocumentGeometry(base, geometry);
        const after = plan.kind === 'planned' ? materializeDocumentGeometryPlan(plan, base) : null;
        if (!after) return refused('proof-unavailable');
        previewDocument = installOrderedFrameEffectsV1(after, c.compiled.document, c.draft.graph, c.ids.globalEffects, c.frameEffectLayerId);
      } else if (c.split.straighten) {
        previewDocument = applyStraightenPreviewTransformV1(previewDocument, c.split.straighten, c.split.crop !== null);
      }
      // Prepare the replacement document while the checked preview still owns the canvas.
      if (!visitCurrent()) return refused('cancelled');
      if (active && !clear(active)) return refused('recovery-required');
      if (!absent(c)) return refused('ownership-changed');
      const allowDimensionChange = previewDocument.width !== anchor.document.width || previewDocument.height !== anchor.document.height;
      // A draft that has returned to the live photo uses the same display sampling as that photo.
      const baselineGraph = committedDraft?.graph ?? { ...c.draft.graph, operations: [], regions: [], protection: null };
      // Composite a mark repair at native size so the original stroke cannot show through a sampled edge.
      const previewAtViewport = c.attempt.origin === 'local'
        && !c.markRepair
        && (previewDocument !== c.compiled.document || c.model !== anchorModel)
        && !creativeAssignmentGraphsLookAlikeV1(c.draft.graph, baselineGraph);
      const shown = ports.previewTransientDocument({ kind: 'show', ownerToken: ports.ownerToken, sourceDocument: anchor.document,
        previewDocument, affectedEffectNodeIds: c.compiled.affectedEffectIds, presentation: { ...ports.presentation, previewAtViewport, ...(allowDimensionChange ? { allowDimensionChange: true } : {}) },
        onCleared() { if (active === c && c.lease === ownLease) { active = null; c.lease = null; c.displayed = null; if (!releasePreviewOwners(c) || !absent(c)) block(); } } });
      if (shown.code !== 'shown') { releasePreviewOwners(c); return refused('stale-frame'); }
      c.lease = shown.leaseToken; ownLease = shown.leaseToken; active = c;
      const preparedLayers = new Set(preparedLayerIds);
      for (const id of preparedLayerIds.splice(0)) {
        c.previewOwners.push({
          id,
          owner: {
            prepare: () => true, redo: () => {}, undo: () => {}, isBlocked: () => false,
            verifyInstalled: () => true, rollbackUnpublished: () => true,
            disposeRetainedData: () => {}, retainedMemoryBytes: 0,
          },
        });
      }
      const resourceRequests = c.compiled.resourcePlan.flatMap(r => {
        if (r.kind === 'frozen-reference') return [];
        if (r.kind !== 'mask-only') throw new Error('cp-resource-strategy-unavailable');
        const mask = c.masks.find(m => m.region.regionId === r.regionId);
        if (!mask) throw new Error('cp-region-resource-unavailable');
        if (mask.localPreview) {
          const cachedData = previewMaskData.get(mask);
          if (cachedData) {
            return [Object.freeze({ kind: 'mask' as const, layerId: r.targetLayerId, width: mask.region.width, height: mask.region.height, data: cachedData })];
          }
        }
        const resource = buildCreativeRegionMaskResourceV1(creativePartnerRegionSnapshotV1(mask), r.targetLayerId, c.attempt.origin === 'local' ? Number.MAX_SAFE_INTEGER : undefined);
        if (!resource) throw new Error('cp-region-resource-unavailable');
        if (mask.localPreview) previewMaskData.set(mask, resource.data);
        return [resource];
      });
      if (resourceRequests.length && ports.previewTransientResources({ ownerToken: ports.ownerToken, leaseToken: shown.leaseToken, resources: resourceRequests }).code !== 'installed') {
        clear(c); return refused('publication-refused');
      }
      for (const resource of c.compiled.resourcePlan) if (resource.kind === 'frozen-reference') {
        const layer = c.compiled.document.layers.find(value => value.id === resource.targetLayerId);
        const mask = c.masks.find(value => value.region.regionId === resource.regionId);
        if (!layer || !mask || !c.protection) throw new Error('cp-protection-unavailable');
        const owner = createCreativePartnerFrozenReferenceResourceOwnerV1({ layer, mask, reference: c.protection.pixels, renderer, bridge: initialBridge,
          sourceIsCurrent: immutableResourceCurrent, bridgeIsCurrent: immutableResourceCurrent, onRecovery: block });
        if (!owner) throw new Error('cp-protection-owner-unavailable');
        c.previewOwners.push({ id: layer.id, owner });
        if (!owner.prepare()) throw new Error('cp-protection-install-unavailable');
      }
      const resourceWitnesses = c.compiled.resourcePlan.map(resource => renderer.captureLayerResourceWitness(resource.targetLayerId, sourceDocument.width, sourceDocument.height));
      if (patchLayer) resourceWitnesses.push(renderer.captureLayerResourceWitness(patchLayer.id, patchLayer.sourceSize.w, patchLayer.sourceSize.h));
      if (shopEditsInGraphV1(c.draft.graph)) {
        for (const layer of previewDocument.layers) if (preparedLayers.has(layer.id)) {
          resourceWitnesses.push(renderer.captureLayerResourceWitness(layer.id, layer.sourceSize.w, layer.sourceSize.h));
        }
      }
      if (resourceWitnesses.some(witness => !witness)) { clearVisit(); return refused('ownership-changed'); }
      c.resourceWitnesses = resourceWitnesses as LayerResourceResidencyWitnessV1[];
      if (!visitCurrent()) { clearVisit(); return refused('cancelled'); }
      const displayed = await ports.awaitDisplayedTransientFrame(ports.ownerToken, shown.leaseToken);
      if (!visitCurrent() || active !== c || !displayed || displayed.ownerToken !== ports.ownerToken || displayed.leaseToken !== shown.leaseToken
        || displayed.documentId !== anchor.document.id || displayed.sourceRevision !== anchor.document.revision
        || !displayedTransientFrameIsLiveV1(displayed, ports.liveFrame())) { clearVisit(); return refused('stale-frame'); }
      c.displayed = displayed;
      c.spotlightDocument = previewDocument;
      c.frame = restore ? restore.frame : Object.freeze({ frameId: createId('cp-frame'), branchId: c.draft.branchId, graphDigest: c.draft.graphDigest,
        attempt: c.attempt, renderGeneration: initialContextGeneration, quality: 'exact' });
      const proofCurrent = () => visitCurrent() && displayedCurrent(c);
      // A restored display is the same draft coming back, not a new one to announce.
      if (ports.onDisplayedPreview && !restore) {
        const progressiveFrame = Object.freeze({ ...c.frame, frameId: createId('cp-visible-frame'), quality: 'progressive' as const });
        try { ports.onDisplayedPreview(Object.freeze({ attempt: c.inputAttempt, draft: c.draft, frame: progressiveFrame, isCurrent: proofCurrent })); }
        catch { /* Presentation cannot mint a final frame or a publication grant. */ }
      }
      const proof = c.attempt.origin === 'local' && !c.protection
        ? { nativeDigest: null, proofDigest: await sha256Bytes(new TextEncoder().encode(JSON.stringify({
          graph: c.draft.graphDigest, document: c.model, masks: c.masks.map(mask => mask.region.maskDigest),
          ...(c.markRepair ? { patch: c.markRepair.digest } : {}),
        }))), kinds: ['native-operations'] as const }
        : await proveCreativePartnerMaskedGraphV1({ renderer, sourceDocument, compiled: c.compiled,
          draft: c.draft, masks: c.masks, protection: c.protection, isCurrent: proofCurrent });
      if (!proof || !visitCurrent() || !displayedCurrent(c) || restore && proof.proofDigest !== restore.proofDigest) { clearVisit(); return refused('proof-unavailable'); }
      c.proof = proof; frames.set(c.frame, c);
      for (const operation of c.draft.graph.operations) documentUnits.set(operation.instanceId, {
        relative: c.documentUnitInstanceIds.includes(operation.instanceId), value: JSON.stringify(operation),
      });
      return output(c);
    } catch { clearVisit(); return refused(recovery ? 'recovery-required' : 'proof-unavailable'); }
    finally {
      for (const id of preparedLayerIds) {
        try { renderer.disposeLayerResource(id); } catch { /* Exact absence below decides cleanup. */ }
        if (!renderer.layerResourceAbsent(id)) block();
      }
      signal.removeEventListener('abort', abortVisit);
      ports.markDirty();
    }
  }
  // ── 4. Publication Resources ──────────────────────────────────────────────

  function rebaseGeometryKeep(
    c: Candidate,
    published: Document,
    history: CreativePartnerNativeEnvironmentV1['history'],
    review: CreativeAssignmentPublicationReviewV1,
    keptDigest: string | null,
    environment: CreativePartnerNativeEnvironmentV1,
  ): Command | null {
    const historyCommand = commandPublishedForDocument(published);
    if (!keptDigest || !historyCommand || history.undoStack.at(-1) !== historyCommand) return null;
    const refreshedWitnesses: LayerResourceResidencyWitnessV1[] = [];
    for (const layer of published.layers) {
      if (layer.type !== 'raster') continue;
      const witness = renderer.captureLayerResourceWitness(layer.id, layer.sourceSize.w, layer.sourceSize.h);
      if (!witness) return null;
      refreshedWitnesses.push(witness);
    }
    for (const value of committedResources.values()) registry.release(value.handle);
    committedResources.clear();
    for (const retained of candidates.values()) if (retained !== c) release(retained);
    candidates.clear();
    markPatches.clear();
    masks.clear();
    subjectBackgroundRegions = [];
    subjectBackgroundCapability = undefined;
    epoch += 1;
    original = published;
    sourceDocument = structuredClone(creativePartnerDocumentWithoutSelectionV1(published));
    sourceModel = creativePartnerDocumentModelV1(published);
    baseId = published.layers[0]!.id;
    witnesses = refreshedWitnesses;
    sourceDigest = keptDigest;
    committedIds = null;
    committedDraft = null;
    committedPublicationId = review.reviewId;
    committedCommand = historyCommand;
    committedBranchId = null;
    committedCaptureFrameId = null;
    anchor = { ...environment, document: published, history };
    anchorModel = sourceModel;
    source = Object.freeze({
      ...source,
      width: published.width,
      height: published.height,
      revision: published.revision,
      historyEpoch: source.historyEpoch + 1,
      sourceDigest: keptDigest,
    });
    return historyCommand;
  }

  const executeKeep = createCreativePartnerNativeKeepV1({ compiler, documentModel: creativePartnerDocumentModelV1,
    withPublication(p, action) {
      const c = claimCandidates.get(p); if (!c) return undefined;
      return c.publicationContext ? c.publicationContext.withPublication(action) : action();
    },
    claim(ticket) { const value = claims.get(ticket.token); claims.delete(ticket.token); return value ?? null; },
    isCurrent(p) { const c = claimCandidates.get(p); return !!c && current(c) && !!c.proof && p.review.finalFrameId === c.frame?.frameId
      && p.review.proofDigests.length === 1 && p.review.proofDigests[0] === c.proof.proofDigest
      && (c.releasedForKeep ? absent(c) : displayedCurrent(c)); },
    releasePreview(p) { const c = claimCandidates.get(p); if (!c || !displayedCurrent(c)) return false; c.releasedForKeep = true; return clear(c); },
    materializeForKeep(p, built) {
      const c = claimCandidates.get(p);
      if (!c || !c.split.changesDocumentPixelsOrGeometry) return built.document;
      const crop = localMaskedCrop(c.split);
      if (!crop) return null;
      const plan = planDocumentGeometry(built.document, crop);
      if (plan.kind !== 'planned') return null;
      const { w: width, h: height } = plan.outputSize;
      if (Math.max(width, height) > renderer.caps.maxTextureSize
        || !admitPredictedDocumentByteGrowth({
          beforeDocument: p.anchor.document,
          predictedAfterRetainedBytes: plan.predictedRetainedBytes,
          historyBytes: p.anchor.history.estimatedMemoryBytes,
          additionalCommandHistoryBytes: width * height * built.resourcePlan.length,
        }).admitted) return null;
      const after = materializeDocumentGeometryPlan(plan, built.document);
      if (!after) return null;
      const outputMasks: Mask[] = [];
      for (const mask of c.keepMasks ?? c.masks) {
        const frame = new Uint8Array(crop.width * crop.height);
        for (let y = 0; y < crop.height; y += 1) {
          const start = (crop.y + y) * mask.region.width + crop.x;
          frame.set(mask.alpha8.subarray(start, start + crop.width), y * crop.width);
        }
        const alpha8 = width === crop.width && height === crop.height
          ? frame : upsampleAlpha8Bilinear(frame, crop.width, crop.height, width, height);
        const maskDigest = reviewedSelectionAlpha8DigestV1(width, height, alpha8);
        if (!maskDigest || !regionMaskIsAdmittedV1(alpha8, width, height, Number.MAX_SAFE_INTEGER)) return null;
        outputMasks.push({ region: { ...mask.region, width, height, maskDigest }, alpha8, localPreview: true });
      }
      c.keepMasks = outputMasks;
      return after;
    },
    resources(p, built) {
      {
        if (pendingResources || built.strategy !== 'masked-adjustment-v1') throw new Error('cp-resource-transition-busy');
        if (built.resourcePlan.length === 0 && committedResources.size === 0) return null;
        const after = new Map<string, RetainedResource>(); pendingResources = after;
        for (const resource of built.resourcePlan) {
          if (resource.kind !== 'mask-only' && resource.kind !== 'frozen-reference') throw new Error('cp-resource-strategy-unavailable');
          const mask = (claimCandidates.get(p)?.keepMasks ?? p.masks).find(value => value.region.regionId === resource.regionId);
          const layer = built.document.layers.find(value => value.id === resource.targetLayerId);
          if (!mask || !layer) throw new Error('cp-resource-region-unavailable');
          const referenceKey = resource.kind === 'frozen-reference' ? JSON.stringify(p.draft.graph.protection) : null;
          const previous = committedResources.get(resource.targetLayerId);
          if (previous) {
            if (previous.acceptanceId !== mask.region.acceptanceId || previous.referenceKey !== referenceKey || !registry.isInstalled(previous.handle)) throw new Error('cp-resource-alias');
            after.set(resource.targetLayerId, previous); continue;
          }
          // Capture the original used by this command. A later Keep can rebase the adapter,
          // and a tab switch replaces textures through checked local pages.
          const historySource = original;
          const historySourceModel = sourceModel;
          const sourceProofs = original.layers.filter(item => item.type === 'raster' || item.hasMask)
            .map(item => renderer.captureLayerHistoryResourceProof(item.id, item.sourceSize.w, item.sourceSize.h));
          const sourceIsCurrent = () => creativePartnerDocumentModelV1(historySource) === historySourceModel
            && sourceProofs.every(proof => proof?.() === true);
          const bridgeIsCurrent = () => {
            const live = readHistoryEnvironment();
            return live?.document?.id === historySource.id && live.bridge === initial.bridge;
          };
          const ownerInput = { layer, mask, renderer, bridge: initial.bridge, sourceIsCurrent, bridgeIsCurrent,
            retainAcrossPaging: true, onRecovery: block };
          const c = claimCandidates.get(p);
          const owner = resource.kind === 'frozen-reference'
            ? c?.protection && createCreativePartnerFrozenReferenceResourceOwnerV1({ ...ownerInput, reference: c.protection.pixels })
            : createCreativePartnerAdjustmentMaskResourceOwnerV1(ownerInput);
          if (!owner) throw new Error('cp-mask-owner-unavailable');
          const handle = registry.register(owner, () => bridgeIsCurrent() && renderer.layerResourceAbsent(resource.targetLayerId)
            && !renderer.resources.isLayerResourcePaged(resource.targetLayerId));
          if (!handle) { owner.disposeRetainedData(); throw new Error('cp-mask-registration-unavailable'); }
          after.set(resource.targetLayerId, { handle, acceptanceId: mask.region.acceptanceId, referenceKey });
        }
        pendingOwner = registry.transition([...committedResources.values()].map(value => value.handle), [...after.values()].map(value => value.handle));
        if (!pendingOwner) throw new Error('cp-mask-transition-unavailable');
        return pendingOwner;
      }
    }, onRecovery: block,
    async verifyKept(p, built) {
      const c = claimCandidates.get(p);
      if (!c || c.attempt.origin !== 'local' || c.protection) return !!c;
      let provenNativeDigest: string | null = null;
      // Lazy `agent-ask-draft` module: a failed fetch is an unproven Keep, so it refuses before anything is written.
      const keptProof = await import('./creativePartnerKeptProof').catch(() => null);
      if (!keptProof) return false;
      if (!await keptProof.proveCreativePartnerKeptComplementV1({ renderer, compiled: built, masks: c.keepMasks ?? c.masks, baselineDocument: p.anchor.document,
        sourceAllowsTranslucent: singleLayerCutoutCandidate,
        isCurrent: () => current(c) && c.releasedForKeep && absent(c), signal: c.controller.signal,
        onFinalNativeDigest: digest => { provenNativeDigest = digest; } })) return false;
      const allowTranslucent = singleLayerCutoutCandidate
        || built.document.layers.some(layer => layer.visible && layer.type === 'adjustment'
          && layer.effects.length === 1 && layer.effects[0]!.type === 'color-fill'
          && layer.effects[0]!.params.subjectSafeMask === true && layer.effects[0]!.params.transparent === true);
      const keptDigest = provenNativeDigest ?? (await digestCreativePartnerNativeFrameV1({ renderer, document: built.document,
        width: built.document.width, height: built.document.height, storage, localPreview: true, allowTranslucent,
        isCurrent: () => current(c) && c.releasedForKeep && absent(c) }))?.nativeDigest ?? null;
      if (!keptDigest || !c.proof) return false;
      c.proof = { ...c.proof, nativeDigest: keptDigest };
      return true;
    },
    onPublication(p, publication) {
      const c = claimCandidates.get(p)!;
      if (c.split.changesDocumentPixelsOrGeometry) {
        const document = publication.published;
        const newMasks: typeof baselineMasks = [];
        for (const layer of document.layers) {
          if (!layer.hasMask) continue;
          const mask = renderer.resources.getMask(layer.id);
          if (!mask || mask.width !== document.width || mask.height !== document.height) { block(); return; }
          newMasks.push({ id: layer.id, mask, generation: mask.storageMutationGeneration });
        }
        if (!rebaseGeometryKeep(c, document, publication.historyAfter, p.review, c.proof?.nativeDigest ?? null, p.anchor)) block();
        else baselineMasks.splice(0, baselineMasks.length, ...newMasks);
        return;
      }
      committedIds = p.commitIds;
      committedDraft = c.draft; committedPublicationId = p.review.reviewId; committedCommand = commandPublishedForDocument(publication.published) ?? null;
      if (!committedCommand) block();
      committedBranchId = c.draft.branchId; committedCaptureFrameId = createId('cp-kept-frame');
      if (pendingResources) {
        for (const [id, value] of committedResources) if (!pendingResources.has(id)) registry.release(value.handle);
        committedResources = pendingResources; pendingResources = null; pendingOwner = null;
      }
      // Publication is already proven. Never replace this settlement with a late cancellation.
      anchor = { ...p.anchor, document: publication.published, history: publication.historyAfter };
      anchorModel = creativePartnerDocumentModelV1(publication.published);
      source = Object.freeze({ ...source, revision: publication.published.revision, historyEpoch: source.historyEpoch + 1, sourceDigest: c.proof!.nativeDigest ?? source.sourceDigest });
    },
  });
  // ── 5. Host Routes and Masks ───────────────────────────────────────────────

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
  async function adoptSourceBoundLocalRegion(
    rawAttempt: CreativeAssignmentAttemptV1,
    alpha8: Uint8Array,
    provenance: 'local-match' | 'drawn',
    forKeep: ((signal: AbortSignal) => Promise<Uint8Array | null>) | undefined,
    signal: AbortSignal,
    precomputed?: Readonly<{ digest: string; flippedFloatMask?: Float32Array | null; ownedAlpha8?: boolean }>,
  ): Promise<Readonly<{ code: 'accepted'; region: CreativeAssignmentRegionV1; capability: SubjectBackgroundCapabilityV1 }> | CreativeAssignmentRefusedV1> {
    const attempt = parseCreativeAssignmentAttemptV1(rawAttempt);
    if (!attempt || attempt.origin !== 'local' || !same(attempt.source, source) || signal.aborted || !anchorCurrent()) return refused('stale-attempt');
    if (!regionMaskIsAdmittedV1(alpha8, sourceDocument.width, sourceDocument.height, Number.MAX_SAFE_INTEGER)) return refused('invalid-input');
    if (masks.size >= 8) {
      const referencedLocal = new Set<string>([
        ...(committedDraft?.graph.regions.map(item => item.acceptanceId) ?? []),
        ...[...candidates.values()].flatMap(item => item.draft.graph.regions.map(r => r.acceptanceId)),
      ]);
      for (const [accId, entry] of masks) {
        if (masks.size < 8) break;
        if ((entry.region.provenance === 'local-match' || entry.region.provenance === 'drawn')
          && !referencedLocal.has(accId)
          && frozenProtection?.binding.regionId !== entry.region.regionId) {
          masks.delete(accId);
        }
      }
    }
    if (masks.size >= 8) return refused('invalid-input');
    let bytes: Uint8Array;
    let digest: string | null = null;
    let prebuiltFloatMask: Float32Array | null = null;
    // An identifier, not copy: the ASCII x is part of the mask digest format.
    const expectedPrefix = `a8:${[sourceDocument.width, sourceDocument.height].join('x')}:${alpha8.length}:`;
    if (precomputed && precomputed.digest.startsWith(expectedPrefix)) {
      bytes = precomputed.ownedAlpha8 ? alpha8 : alpha8.slice();
      digest = precomputed.digest;
      if (precomputed.flippedFloatMask && precomputed.flippedFloatMask.length === bytes.length) prebuiltFloatMask = precomputed.flippedFloatMask;
    } else if (sourceDocument.width * sourceDocument.height >= 1_000_000) {
      // Large masks are digested and flipped off the main thread so typing never stalls behind them.
      const copied = alpha8.slice();
      const offThread = await askPreparationWorkerClient.digestAndFloatMask({
        alpha8: copied, width: sourceDocument.width, height: sourceDocument.height,
        buildFlippedFloatMask: true, transferAlpha8: true, signal,
      });
      bytes = offThread?.alpha8 ?? copied;
      digest = offThread?.admitted ? offThread.digest : null;
      prebuiltFloatMask = offThread?.flippedFloatMask ?? null;
    } else {
      bytes = alpha8.slice();
      digest = reviewedSelectionAlpha8DigestV1(sourceDocument.width, sourceDocument.height, bytes);
    }
    if (!digest || signal.aborted || !anchorCurrent() || !same(attempt.source, source)) return refused('stale-source');
    const region: CreativeAssignmentRegionV1 = Object.freeze({ regionId: createId('cp-region'), acceptanceId: createId('cp-acceptance'),
      source: Object.freeze({ ...source }), referenceBranchId: sourceBranchId, referenceFrameId: sourceFrameId, width: sourceDocument.width, height: sourceDocument.height,
      mapping: 'identity-v1', maskGeneration: 0, maskDigest: digest, provenance, polarity: 'edit-inside' });
    const prior = subjectBackgroundRegions.filter(value => masks.has(value.acceptanceId)
      && (same(value.source, attempt.source) || committedDraft?.graph.regions.some(kept => same(kept, value))));
    if (!prior.length) subjectBackgroundCapability = undefined;
    const freshCapability = issueSubjectBackgroundCapabilityV1(attempt, [region]);
    let capability = freshCapability && subjectBackgroundCapability
      ? combineSubjectBackgroundCapabilitiesV1([subjectBackgroundCapability, freshCapability]) : freshCapability;
    if (!capability && freshCapability && prior.every(value => same(value.source, attempt.source))) {
      capability = issueSubjectBackgroundCapabilityV1(attempt, [...prior.slice(-7), region]);
    }
    if (!capability || prior.length >= 8) return refused('unsupported');
    const regions = [...prior, region];
    const maskEntry: Mask = Object.freeze({ region, alpha8: bytes, localPreview: true, forKeep });
    if (prebuiltFloatMask) previewMaskData.set(maskEntry, prebuiltFloatMask);
    masks.set(region.acceptanceId, maskEntry);
    subjectBackgroundRegions = regions; subjectBackgroundCapability = capability;
    return Object.freeze({ code: 'accepted', region, capability });
  }
  const adapter: CreativePartnerCandidateAdapterV1 & Required<Pick<CreativePartnerCandidateAdapterV1, 'captureSpotlight'>> = {
    inspectAcceptedRegion: reviewedInspection.inspect,
    async prepareMarkRemoval(attempt, target, signal, markedArea = null) {
      if (!target.supported || attempt.origin !== 'local' || !anchorCurrent() || signal.aborted
        // An editor selection is refused unless it is the marked area itself: then the patch is built inside it.
        || !same(attempt.source, source) || anchor.document.selection !== null && markedArea === null || anchor.document.layers.length !== 1
        || !(simpleSource || streamedSourceShape)) return 'unavailable';
      const expectedSource = source;
      const expectedDocument = anchor.document;
      const sample = await renderer.readCompositePixelsSrgbAsync(expectedDocument, signal);
      if (!sample || signal.aborted || !anchorCurrent() || source !== expectedSource) return 'unavailable';
      if (sample.width < 32 || sample.height < 32) return 'unavailable';
      // The marked area must cover the exact pixels the patch is built from.
      if (markedArea && markedArea.length !== sample.width * sample.height) return 'unavailable';
      const patch = await askPreparationWorkerClient.prepareMarkRemoval(
        { width: sample.width, height: sample.height, rgba: sample.data }, target, signal, markedArea,
      );
      if (patch === undefined || signal.aborted || !anchorCurrent() || source !== expectedSource) return 'unavailable';
      if (patch === null) return 'not-isolated';
      // Only the graph instance minted for this observation may use the patch. New observations
      // cannot replace the bytes owned by a displayed or retained draft.
      const instanceId = `owned-${attempt.intentRevision}-0`;
      if (markPatches.has(instanceId)) return 'unavailable';
      markPatches.set(instanceId, { source, patch });
      for (const [id] of markPatches) {
        if (id !== instanceId && ![...candidates.values()].some(candidate => candidate.split.markRemoval?.instanceId === id)) markPatches.delete(id);
      }
      return 'ready';
    },
    native: {
      async prepare(inputAttempt, inputDraft, signal) {
        const invocation = ++preparationEpoch;
        const attempt = parseCreativeAssignmentAttemptV1(inputAttempt);
        const draft = await verifyCreativeAssignmentDraftV1(inputDraft);
        if (signal.aborted || invocation !== preparationEpoch) return refused('cancelled');
        if (!attempt || !draft || !anchorCurrent() || !same(attempt.source, source) || draft.sourceDigest !== sourceDigest
          || draft.assignmentId !== attempt.assignmentId || draft.intentRevision !== attempt.intentRevision || draft.parentBranchId !== attempt.parentBranchId) return refused('stale-attempt');
        if (pendingResources || draft.graph.regions.length > 3) return refused('unsupported');
        if (tier === 'S4' && attempt.origin !== 'local') return refused('unsupported');
        if (!same(draft.graph.protection, frozenProtection?.binding ?? null)) return refused('stale-region');
        const accepted = draft.graph.regions.map(r => masks.get(r.acceptanceId));
        if (accepted.some((m, i) => !m || !same(m.region, draft.graph.regions[i]))) return refused('stale-region');
        const split = splitCreativeAssignmentGraphV1(draft.graph);
        const markPatch = resolveMarkPatch(split.markRemoval);
        if (split.markRemoval && (!markPatch || draft.graph.operations.length !== 1)) return refused('unsupported');
        if (split.layerFromArea && (draft.graph.operations.length !== 1 || draft.graph.protection !== null)) return refused('unsupported');
        const hasSubjectFrame = split.frameSubject !== null || split.floorShadow !== null;
        const subjectFrameContext = hasSubjectFrame ? ports.resolveSubjectFrameContext?.(draft.graph) ?? null : null;
        // A new layer from the area reads only the bottom photo layer, so a layered source (a kept transparent
        // background) may lift from it; every other destructive edit still refuses S4.
        if (split.changesDocumentPixelsOrGeometry && (attempt.origin !== 'local' || tier === 'S4' && !split.layerFromArea || draft.graph.protection !== null
          || ((split.crop !== null || split.straighten !== null || hasSubjectFrame) && split.mappedGraph.regions.length > 0 && !localMaskedCrop(split))
          || (hasSubjectFrame && !subjectFrameContext)
          || (split.denoise !== null && (split.crop !== null || split.straighten !== null || hasSubjectFrame))
          || (hasSubjectFrame && (split.crop !== null || split.straighten !== null)))) {
          return refused('unsupported');
        }
        const nativeIds = ids(split.mappedGraph, false);
        const documentUnitInstanceIds = unitIds(split.mappedGraph, attempt.origin);
        const compiled = compiler.compile({ sourceDocument, anchorDocument: anchor.document, graph: split.mappedGraph, ownedIds: nativeIds, regions: split.mappedGraph.regions, subjectBackgroundCapability, attemptOrigin: attempt.origin, documentUnitInstanceIds });
        if (compiled.code !== 'compiled') return compiled;
        let markRepair: Candidate['markRepair'] = null;
        if (markPatch && split.markRemoval) {
          const { renderMarkRemovalPatch } = await import('@/lib/automation/agent/creativePartner/markRemovalPatch');
          const pixels = renderMarkRemovalPatch(markPatch, split.markRemoval.retouchPermille);
          const digest = await sha256Bytes(pixels);
          markRepair = { patch: markPatch, pixels, digest };
        }
        if (split.layerFromArea) {
          // Refused before any draft shows when the picture could not stay exactly as it looks (ADR 0231).
          const { cut, regionId } = split.layerFromArea;
          let reason: Awaited<ReturnType<typeof import('./creativePartnerLayerFromArea')['layerFromAreaPrepareRefusalV1']>>;
          try {
            reason = (await import('./creativePartnerLayerFromArea')).layerFromAreaPrepareRefusalV1({ document: anchor.document, renderer, cut,
              mask: accepted.find(value => value?.region.regionId === regionId)?.alpha8 ?? null });
          } catch { return refused('unsupported'); }
          publishLayerFromAreaRefusalV1(anchor.document, reason);
          if (reason) return refused('unsupported');
        }
        if (!anchorCurrent() || signal.aborted || invocation !== preparationEpoch) return refused('stale-attempt');
        let publicationContext: CreativePartnerPublicationContextV1 | null = null;
        if (ports.capturePublicationContext) {
          try {
            const context = ports.capturePublicationContext(inputAttempt, draft);
            if (!context || context.manifestDigest !== null && !/^[a-f0-9]{64}$/.test(context.manifestDigest)
              || typeof context.isCurrent !== 'function' || typeof context.withPublication !== 'function') return refused('stale-context');
            publicationContext = Object.freeze({ manifestDigest: context.manifestDigest, isCurrent: context.isCurrent, withPublication: context.withPublication });
            if (!publicationContext.isCurrent() || !anchorCurrent() || signal.aborted) return refused('stale-context');
          } catch { return refused('stale-context'); }
        }
        if (!sameWorkScope(attempt)) {
          // A local follow-up can put its checked parent back if preparing or proving the replacement fails.
          const parent = attempt.parentBranchId ? candidates.get(attempt.parentBranchId) : undefined;
          const fallback = attempt.origin === 'local' && parent?.attempt.origin === 'local' && parent.proof
            && same(parent.attempt.source, attempt.source) && current(parent) ? parent : null;
          if (!fallback) epoch++;
          for (const [id, retained] of candidates) {
            if (retained === fallback) continue;
            release(retained); candidates.delete(id);
          }
          retainedScope = attempt;
        } else if (!candidates.has(draft.branchId) && candidates.size >= 3) return refused('unsupported');
        const replaced = candidates.get(draft.branchId);
        if (replaced) release(replaced);
        const controller = new AbortController();
        const frameEffectLayerId = orderedCreativeAssignmentFrameV1(draft.graph) && !localMaskedCrop(split) ? createId('cp-frame-effects') : null;
        const c: Candidate = { inputAttempt, publicationContext, protection: frozenProtection, previewOwners: [], attempt, draft, split, frameEffectLayerId, subjectFrameContext, markRepair, ids: nativeIds, compiled, documentUnitInstanceIds, anchor, masks: accepted as Mask[], keepMasks: null, controller,
          detach: () => signal.removeEventListener('abort', abort), epoch, model: creativePartnerDocumentModelV1(compiled.document),
          lease: null, displayed: null, spotlightDocument: null, frame: null, proof: null, releasedForKeep: false, suspended: false, visit: 0, resourceWitnesses: [] };
        const abort = () => { controller.abort(); clear(c); if (candidates.get(c.draft.branchId) === c) candidates.delete(c.draft.branchId); };
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) abort();
        candidates.set(draft.branchId, c);
        return show(c, signal);
      },
      dismissPreview() { dropAudition(); return !active || clear(active); },
      async show(attempt, branchId, signal) {
        const c = candidates.get(branchId);
        if (!c || c.inputAttempt !== attempt || signal.aborted) return refused('stale-attempt');
        if (!sameWorkScope(c.attempt) && c.proof && displayedCurrent(c)) return output(c);
        return show(c, signal);
      },
      release(attempt) { for (const [id, c] of candidates) if (c.inputAttempt === attempt) { release(c); candidates.delete(id); } },
      isCurrent(attempt) { return [...candidates.values()].some(c => c.inputAttempt === attempt && current(c)); },
    },
    async prepareManualDemonstration(count, signal) {
      if (signal.aborted || !runtimeCurrent() || pendingResources || !committedDraft || !committedIds || !committedBranchId
        || committedDraft.graph.regions.length || committedDraft.graph.protection
        || committedIds.regionAdjustments.length || committedIds.orderedAdjustments || committedIds.protectionLayerId !== null) return refused('unsupported');
      // Both halves of the manual anchor capture a full native frame and hash a detached copy of it,
      // so both are charged `single-frame-capture` before anything is read.
      if (!creativePreservationAllocationBudgetV1(sourceDocument.width, sourceDocument.height, storage,
        32 * 1024 * 1024, 'single-frame-capture').allowed) return refused('capacity');
      const environment = ports.readEnvironment(); const beforeAnchor = anchor; const previousSource = source;
      const draft = committedDraft; const ownedIds = committedIds; const baseBranchId = committedBranchId;
      const state = useEditorStore.getState();
      if (!environment || state.effectDraft !== null || state.opacityDraft !== null || !Number.isInteger(count) || count < 1 || count > 8
        || environment.document.revision !== anchor.document.revision + count
        || environment.history.undoStack.length !== anchor.history.undoStack.length + count
        || anchor.history.undoStack.some((command, index) => environment.history.undoStack[index] !== command)) return refused('stale-source');
      const model = creativePartnerDocumentModelV1(environment.document);
      const isCurrent = () => {
        const current = ports.readEnvironment(); const state = useEditorStore.getState();
        return !signal.aborted && sourceCurrent() && !!current && current.document === environment.document && current.history === environment.history
          && current.renderer === renderer && current.bridge === initial.bridge && current.contextGeneration === initial.contextGeneration
          && current.documentEpoch === environment.documentEpoch && state.effectDraft === null && state.opacityDraft === null
          && creativePartnerDocumentModelV1(current.document) === model;
      };
      try {
        renderer.invalidate(); const pixels = renderer.captureCreativeNativeSnapshot(environment.document);
        if (!pixels || !creativeSourcePixelsAreOpaqueV1(pixels) || !isCurrent()) return refused('proof-unavailable');
        const digest = await sha256Bytes(new Uint8Array(pixels.data.buffer, pixels.data.byteOffset, pixels.data.byteLength).slice());
        if (!isCurrent()) return refused('stale-source');
        const manualSource = Object.freeze({ ...source, revision: environment.document.revision, historyEpoch: source.historyEpoch + count, sourceDigest: digest });
        const snapshot: DemonstrationSourceSnapshotV1 = Object.freeze({ document: environment.document, history: environment.history, source: manualSource,
          settled: true, graph: draft.graph, ownedIds });
        const selection = selectDemonstrationSuffixV1(snapshot, count);
        if ('code' in selection) return refused('unsupported');
        const first = selection.commands[0]!;
        if (readHistoryRecipeMintTransitionV1(first.recipeMintWitness, first)?.before !== beforeAnchor.document) return refused('ownership-changed');
        const classified = classifyDemonstrationSpanV1(selection, snapshot);
        if (classified.code !== 'classified' || classified.scope.kind !== 'whole-photo') return refused('unsupported');
        const interpretation = interpretDemonstrationV1(classified, '');
        const graph = interpretation && reconcileDemonstrationGraphV1(draft.graph, interpretation);
        if (!graph) return refused('unsupported');
        const compiled = compiler.compile({ sourceDocument, anchorDocument: environment.document, graph, ownedIds, regions: [] });
        if (compiled.code !== 'compiled' || creativePartnerDocumentModelV1(compiled.document) !== model || !isCurrent()) return refused('ownership-changed');
        const prepared: CreativePartnerManualDemonstrationV1 = Object.freeze({ code: 'prepared', snapshot, previousSource, baseBranchId, isCurrent });
        demonstrations.set(prepared, { selection, graph, beforeAnchor, environment }); return prepared;
      } catch { return refused('proof-unavailable'); }
    },
    async acceptManualDemonstration(prepared, signal) {
      const held = demonstrations.get(prepared); demonstrations.delete(prepared);
      if (!creativePreservationAllocationBudgetV1(sourceDocument.width, sourceDocument.height, storage,
        32 * 1024 * 1024, 'single-frame-capture').allowed) return refused('capacity');
      if (!held || signal.aborted || !prepared.isCurrent() || anchor !== held.beforeAnchor || source !== prepared.previousSource
        || !committedIds || !committedDraft || committedBranchId !== prepared.baseBranchId) return refused('stale-source');
      try {
        const classified = classifyDemonstrationSpanV1(held.selection, prepared.snapshot);
        const first = held.selection.commands[0]!;
        if (classified.code !== 'classified' || readHistoryRecipeMintTransitionV1(first.recipeMintWitness, first)?.before !== anchor.document) return refused('ownership-changed');
        const compiled = compiler.compile({ sourceDocument, anchorDocument: held.environment.document, graph: held.graph, ownedIds: committedIds, regions: [] });
        if (compiled.code !== 'compiled' || creativePartnerDocumentModelV1(compiled.document) !== creativePartnerDocumentModelV1(held.environment.document)) return refused('ownership-changed');
        renderer.invalidate(); const raw = renderer.captureCreativeNativeSnapshot(held.environment.document);
        if (!raw || !creativeSourcePixelsAreOpaqueV1(raw)) return refused('proof-unavailable');
        const digest = await sha256Bytes(new Uint8Array(raw.data.buffer, raw.data.byteOffset, raw.data.byteLength).slice());
        const draft = await createCreativeAssignmentDraftV1({ assignmentId: committedDraft.assignmentId, branchId: committedDraft.branchId,
          parentBranchId: committedDraft.parentBranchId, intentRevision: committedDraft.intentRevision, graph: held.graph });
        if (!draft || digest !== prepared.snapshot.source.sourceDigest || signal.aborted || !prepared.isCurrent() || anchor !== held.beforeAnchor) return refused('stale-source');
        epoch++; preparationEpoch++;
        for (const candidate of candidates.values()) release(candidate); candidates.clear();
        if (recovery || signal.aborted || !prepared.isCurrent()) return refused('stale-source');
        anchor = held.environment; anchorModel = creativePartnerDocumentModelV1(anchor.document); source = prepared.snapshot.source;
        committedDraft = draft; committedPublicationId = null; committedCommand = null; committedCaptureFrameId = createId('cp-manual-frame');
        return Object.freeze({ code: 'reconciled', source, graph: held.graph });
      } catch { return refused('proof-unavailable'); }
    },
    async captureProviderImage(input, signal) {
      if (tier === 'S4') return refused('unsupported');
      const attempt = parseCreativeAssignmentAttemptV1(input.attempt);
      const role = input.role; const frame = input.frame;
      const fromCommit = role === 'derived' && input.committedBranchId !== undefined;
      const capturedBranchId = committedBranchId; const capturedAnchorFrameId = committedCaptureFrameId;
      const c = frame ? frames.get(frame) : undefined;
      const candidateCaptureAttempt = !!attempt && !!c && (same(attempt, c.attempt)
        || attempt.sessionId === c.attempt.sessionId && attempt.assignmentId === c.attempt.assignmentId
          && attempt.parentBranchId === c.draft.branchId && attempt.attemptId !== c.attempt.attemptId
          && attempt.workEpoch >= c.attempt.workEpoch && attempt.intentRevision >= c.attempt.intentRevision && same(attempt.source, c.attempt.source));
      if (!attempt || !['original', 'reference', 'derived'].includes(role) || !same(attempt.source, source)
        || role === 'derived' && (fromCommit
          ? frame !== undefined || !capturedBranchId || input.committedBranchId !== capturedBranchId || !capturedAnchorFrameId
          : !frame || !c || !candidateCaptureAttempt)
        || role !== 'derived' && (frame !== undefined || input.committedBranchId !== undefined)) return refused('invalid-input');
      const captureSource = source;
      const isCurrent = () => !signal.aborted && anchorCurrent() && source === captureSource
        && (role !== 'derived' || (fromCommit ? committedBranchId === capturedBranchId && committedCaptureFrameId === capturedAnchorFrameId
          : !!frame && adapter.isFrameCurrent(frame)));
      // A budget refusal is not a stale frame: this path retains a full-resolution frame and its hash
      // copy, so above its unchanged 3 MP cap it has no room, and the caller is told exactly that.
      if (!creativePreservationAllocationBudgetV1(sourceDocument.width, sourceDocument.height, storage,
        32 * 1024 * 1024, 'single-frame-capture').allowed) return refused('capacity');
      if (!isCurrent()) return refused('stale-frame');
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
    async captureSpotlight(frame, signal) {
      const c = frames.get(frame);
      const draft = c?.spotlightDocument;
      const before = anchor.document;
      if (!c || !draft || signal.aborted || !adapter.isFrameCurrent(frame)
        || draft.width !== before.width || draft.height !== before.height || c.split.crop || c.split.straighten || c.split.frameSubject) return null;
      const { width, height } = before;
      const patch = c.markRepair?.patch;
      const patchWritesAt = c.markRepair ? askMarkRepairWritesAt(c.markRepair.patch, c.markRepair.pixels) : null;
      const protectedRegion = c.protection?.binding.regionId;
      const masks = c.masks.filter(({ region }) => region.width === width && region.height === height
        && (region.regionId === protectedRegion || c.draft.graph.operations.some(op => op.scope.kind === 'region' && op.scope.regionId === region.regionId)));
      if (!patch && masks.length === 0) return null;
      const scopeAt = (x: number, y: number) => {
        let flags = 0;
        for (const { alpha8, region } of masks) {
          if (alpha8[y * width + x]! >= 128) flags |= region.regionId === protectedRegion ? ASK_RISK_PROTECTED : ASK_RISK_EDIT;
        }
        if (patchWritesAt?.(x, y)) flags |= ASK_RISK_EDIT;
        return flags;
      };
      const currentFrame = () => !signal.aborted && adapter.isFrameCurrent(frame);
      const region = (document: Document, rect: { x: number; y: number; width: number; height: number }) => {
        if (!currentFrame()) return null;
        return renderer.readCompositeRegionPixelsSrgbAsync(document, { x: rect.x, y: rect.y, w: rect.width, h: rect.height }, signal);
      };
      const sample = (document: Document) => {
        renderer.invalidate();
        return renderer.captureCompositeSampleAsync(document, 768, signal, currentFrame);
      };
      try {
        const scout = await sample(before);
        if (!scout || !currentFrame()) return null;
        const noise = computePhotoPhysicsProfile(scout).sigmaFlat ?? 0;
        let top: { score: number; x: number; y: number } | null = null;
        if (patch && patch.width <= 768 && patch.height <= 768) {
          const x = Math.max(0, patch.x - 2), y = Math.max(0, patch.y - 2);
          const w = Math.min(width - x, patch.x + patch.width + 2 - x);
          const h = Math.min(height - y, patch.y + patch.height + 2 - y);
          const bounds = { x, y, width: w, height: h };
          const original = await region(before, bounds), edited = await region(draft, bounds);
          if (!original || !edited) return null;
          const risk = computePeakRiskWindows({ before: original, after: edited,
            sigmaFlat: computePhotoPhysicsProfile(original).sigmaFlat ?? noise,
            scopeAt: (px, py) => scopeAt(x + px, y + py) })[0];
          if (risk) top = { score: risk.score, x: x + risk.peak.x, y: y + risk.peak.y };
        } else {
          const edited = await sample(draft);
          if (!edited || !currentFrame()) return null;
          const nativeX = (x: number) => Math.min(width - 1, Math.floor((x + 0.5) * width / scout.width));
          const nativeY = (y: number) => Math.min(height - 1, Math.floor((y + 0.5) * height / scout.height));
          // A downsampled search nominates tiles. Native comparisons choose the final centre.
          const searches = computePeakRiskWindows({ before: scout, after: edited, sigmaFlat: noise, edge: 64,
            scopeAt: (x, y) => scopeAt(nativeX(x), nativeY(y)) }).slice(0, 4)
            .map(({ peak }) => centerAskRiskWindow(nativeX(peak.x), nativeY(peak.y), width, height, 64));
          const originals = [];
          for (const search of searches) originals.push(await region(before, search));
          for (const [index, search] of searches.entries()) {
            const original = originals[index];
            const edited = await region(draft, search);
            if (!original || !edited) continue;
            const risk = computePeakRiskWindows({ before: original, after: edited,
              sigmaFlat: computePhotoPhysicsProfile(original).sigmaFlat ?? noise,
              scopeAt: (x, y) => scopeAt(search.x + x, search.y + y) })[0];
            if (risk && risk.score > (top?.score ?? 0)) top = { score: risk.score, x: search.x + risk.peak.x, y: search.y + risk.peak.y };
          }
        }
        if (!top || !currentFrame()) return null;
        const window = centerAskRiskWindow(top.x, top.y, width, height);
        const original = await region(before, window);
        const edited = await region(draft, window);
        if (!original || !edited || !currentFrame()) return null;
        return { width: window.width, height: window.height,
          beforeUrl: pngDataUrl(encodeRgba8Png(original)), afterUrl: pngDataUrl(encodeRgba8Png(edited)) };
      } catch { return null; }
      finally { ports.markDirty(); }
    },
    async captureComparison(frame, signal, retainedBytes) {
      const c = frames.get(frame);
      const width = sourceDocument.width; const height = sourceDocument.height;
      // Bounded thumbnail/PNG/base64 scratch and retained caller captures; the sampled composite pair
      // itself is the `bounded-sample-capture` term rather than a hand-declared `width * height * 8`.
      const scratch = retainedBytes + 4 * 1024 * 1024;
      if (!Number.isSafeInteger(retainedBytes) || retainedBytes < 0) return refused('unsupported');
      // The sampled composite pair is a full-resolution array, so this path keeps the unchanged 3 MP
      // cap and reports a budget refusal as `capacity` rather than as an unsupported request.
      if (!creativePreservationAllocationBudgetV1(width, height, storage, scratch, 'bounded-sample-capture').allowed) return refused('capacity');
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
      if (tier === 'S4' && attempt.origin !== 'local') return refused('unsupported');
      if (!same(draft.graph.protection, frozenProtection?.binding ?? null)) return refused('proof-unavailable');
      if (draft.graph.regions.some(region => !same(masks.get(region.acceptanceId)?.region, region))) return refused('stale-region');
      const split = splitCreativeAssignmentGraphV1(draft.graph);
      if (split.markRemoval && (!resolveMarkPatch(split.markRemoval) || draft.graph.operations.length !== 1)) return refused('unsupported');
      if (split.layerFromArea && (draft.graph.operations.length !== 1 || draft.graph.protection !== null)) return refused('unsupported');
      const hasSubjectFrame = split.frameSubject !== null || split.floorShadow !== null;
      if (split.changesDocumentPixelsOrGeometry && (attempt.origin !== 'local' || tier === 'S4' && !split.layerFromArea || draft.graph.protection !== null
        || ((split.crop !== null || split.straighten !== null || hasSubjectFrame) && split.mappedGraph.regions.length > 0 && !localMaskedCrop(split))
        || (hasSubjectFrame && !ports.resolveSubjectFrameContext?.(draft.graph))
        || (split.denoise !== null && (split.crop !== null || split.straighten !== null || hasSubjectFrame))
        || (hasSubjectFrame && (split.crop !== null || split.straighten !== null)))) {
        return refused('unsupported');
      }
      const result = compiler.compile({ sourceDocument, anchorDocument: anchor.document, graph: split.mappedGraph,
        ownedIds: ids(split.mappedGraph, false), regions: split.mappedGraph.regions, subjectBackgroundCapability, attemptOrigin: attempt.origin, documentUnitInstanceIds: unitIds(split.mappedGraph, attempt.origin) });
      if (result.code !== 'compiled') return result;
      if (signal.aborted || !anchorCurrent()) return refused('stale-source');
      return Object.freeze({ code: 'admitted', capability: 'admitted', protection: 'compatible' });
    },
    readOnlyKeptGraph() {
      if (!anchorCurrent() || !committedDraft || !committedPublicationId || !committedCommand) return null;
      const draft = committedDraft; const currentSource = source; const command = committedCommand;
      const publicationId = committedPublicationId;
      const nativeEffects = (committedIds?.orderedAdjustments?.filter(adjustment => adjustment.regionId === null)
        .flatMap(adjustment => adjustment.effects) ?? committedIds?.globalEffects)?.map(({ effectId }) => anchor.document.layers.flatMap(layer => layer.effects).find(effect => effect.id === effectId));
      return Object.freeze({ draft, currentSource, publicationId, commandId: publicationId,
        nativeEffects: nativeEffects?.every(effect => effect !== undefined) ? structuredClone(nativeEffects) : undefined,
        isCurrent: () => anchorCurrent() && source === currentSource && committedDraft === draft
          && committedPublicationId === publicationId && commandPublishedForDocument(anchor.document) === command });
    },
    getSource: () => source,
    isFrameCurrent(frame) { const c = frames.get(frame); return !!c && c.frame === frame && displayedCurrent(c); },
    async adoptRegion(input, signal) {
      // Model region adoption retains its existing proof budget before allocating the alpha copy.
      if (input.frame.attempt.origin !== 'local' && !creativePreservationAllocationBudgetV1(sourceDocument.width, sourceDocument.height, storage,
        32 * 1024 * 1024, 'masked-stage-proof').allowed) return refused('capacity');
      const c = frames.get(input.frame);
      const region = parseCreativeAssignmentRegionV1(input.region);
      if (!c || !region || !adapter.isFrameCurrent(input.frame) || signal.aborted || !same(region.source, c.attempt.source)
        || region.referenceBranchId !== c.draft.branchId || region.referenceFrameId !== input.frame.frameId
        || region.width !== sourceDocument.width || region.height !== sourceDocument.height
        || new Set([...masks.values()].filter(value => value.region.provenance !== 'local-match').map(value => value.region.regionId)).size >= 3 && ![...masks.values()].some(value => value.region.regionId === region.regionId)) return refused('stale-region');
      if (!(input.alpha8 instanceof Uint8Array) || !(input.alpha8.buffer instanceof ArrayBuffer)
        || masks.has(region.acceptanceId)) return refused('invalid-input');
      const bytes = new Uint8Array(input.alpha8.length); bytes.set(input.alpha8);
      if (reviewedSelectionAlpha8DigestV1(region.width, region.height, bytes) !== region.maskDigest) return refused('invalid-input');
      if (signal.aborted || !adapter.isFrameCurrent(input.frame)) return refused('stale-frame');
      const mask: Mask = Object.freeze({ region, alpha8: bytes, localPreview: true });
      for (const [acceptanceId, previous] of masks) if (previous.region.regionId === region.regionId) masks.delete(acceptanceId);
      masks.set(region.acceptanceId, mask);
      return Object.freeze({ code: 'accepted', region });
    },
    async adoptLocalSubjectBackground(input, signal) {
      const admittedTargets: readonly DraftScopeRegionTargetV1[] = ['subject', 'background', 'face', 'sky', 'non-sky', 'left', 'right', 'top', 'bottom'];
      if (!admittedTargets.includes(input.target)) return refused('invalid-input');
      if (!input.within) return adoptSourceBoundLocalRegion(input.attempt, input.alpha8, 'local-match', input.forKeep, signal, input.precomputed);
      const prior = masks.get(input.within.acceptanceId);
      if (!prior || !same(prior.region, input.within) || prior.alpha8.length !== input.alpha8.length) return refused('stale-region');
      const intersect = (first: Uint8Array, second: Uint8Array): Uint8Array => {
        const alpha8 = new Uint8Array(first.length);
        for (let index = 0; index < alpha8.length; index++) alpha8[index] = Math.min(first[index]!, second[index]!);
        return alpha8;
      };
      // The source matte can be refined at publication. Narrow that matte too, so Keep preserves both boundaries.
      return adoptSourceBoundLocalRegion(input.attempt, intersect(prior.alpha8, input.alpha8), 'local-match', async keepSignal => {
        const first = refinedMasks.get(prior) ?? (prior.forKeep ? await prior.forKeep(keepSignal) : prior.alpha8);
        const second = input.forKeep ? await input.forKeep(keepSignal) : input.alpha8;
        return first && second && first.length === second.length ? intersect(first, second) : null;
      }, signal);
    },
    async adoptLocalMarkedRegion(input, signal) {
      return adoptSourceBoundLocalRegion(input.attempt, input.alpha8, 'drawn', undefined, signal);
    },
    getSubjectBackgroundCapability: () => subjectBackgroundCapability,
    async freezeProtection(input, signal) {
      if (signal.aborted || !anchorCurrent() || pendingResources) return refused('unsupported');
      const mask = masks.get(input.region.acceptanceId);
      if (!mask || !same(mask.region, input.region)) return refused('stale-region');
      const frame = input.frame; const fromCommit = input.committedBranchId !== undefined;
      const candidate = frame ? frames.get(frame) : undefined;
      if (fromCommit ? !!frame || input.committedBranchId !== committedBranchId || !committedDraft || !committedCaptureFrameId
        : !frame || !candidate || !adapter.isFrameCurrent(frame)) return refused('stale-frame');
      const document = fromCommit ? anchor.document : candidate!.compiled.document;
      const captureSource = source; const oldProtection = frozenProtection;
      const branchId = fromCommit ? committedBranchId! : candidate!.draft.branchId;
      const frameId = fromCommit ? committedCaptureFrameId! : frame!.frameId;
      const graphDigest = fromCommit ? committedDraft!.graphDigest : candidate!.draft.graphDigest;
      const current = () => !signal.aborted && anchorCurrent() && source === captureSource && frozenProtection === oldProtection
        && masks.get(mask.region.acceptanceId) === mask && (fromCommit ? committedBranchId === branchId && committedCaptureFrameId === frameId : adapter.isFrameCurrent(frame!));
      // The retained reference and its in-flight hash copy are inside the measured `frozen-protection`
      // term, so they are no longer added a second time as `nativeBytes * 2 + width * height * 7`.
      if (!creativePreservationAllocationBudgetV1(sourceDocument.width, sourceDocument.height, storage,
        32 * 1024 * 1024, 'frozen-protection').allowed) return refused('capacity');
      try {
        renderer.invalidate(); const pixels = renderer.captureCreativeNativeSnapshot(document);
        if (!pixels || !creativeSourcePixelsAreOpaqueV1(pixels) || !current()) return refused('proof-unavailable');
        const digest = await sha256Bytes(new Uint8Array(pixels.data.buffer, pixels.data.byteOffset, pixels.data.byteLength).slice());
        if (!current() || fromCommit && digest !== captureSource.sourceDigest) return refused('stale-source');
        const binding = Object.freeze({ regionId: mask.region.regionId, referenceBranchId: branchId, referenceFrameId: frameId, referenceGraphDigest: graphDigest });
        frozenProtection = Object.freeze({ binding, pixels, referenceDigest: digest });
        return Object.freeze({ code: 'frozen', protection: binding });
      } catch { return refused('proof-unavailable'); }
    },
    releaseProtection(binding) {
      if (!frozenProtection || !same(frozenProtection.binding, binding)) return false;
      frozenProtection = null; return true;
    },
    releaseRegion(region) {
      const mask = masks.get(region.acceptanceId);
      if (mask && same(mask.region, region)
        && !committedDraft?.graph.regions.some(value => value.acceptanceId === region.acceptanceId)
        && frozenProtection?.binding.regionId !== region.regionId) masks.delete(region.acceptanceId);
    },
    // ── 6. Keep Review and Publication ──────────────────────────────────────

    preparePublicationReview(attempt, branchId) {
      const c = candidates.get(branchId);
      if (!c || c.inputAttempt !== attempt || !c.frame || !c.proof || !displayedCurrent(c)) return refused('stale-frame');
      const review = Object.freeze({ reviewId: createId('cp-review'), branchId, graphDigest: c.draft.graphDigest, source,
        finalFrameId: c.frame.frameId, proofDigests: Object.freeze([c.proof.proofDigest]), destination: 'active-document' as const, count: 1 as const });
      const ticket = Object.freeze({ token: Object.freeze({}) });
      const preparation: CreativePartnerKeepPreparationV1 = { review, attempt: c.attempt, draft: c.draft,
        // Stripped twins keep the Keep's repeated model checks off the selection's pixel plane; the
        // selection-neutral compiler maps them back to the very selection object (see that module).
        compileInput: { sourceDocument, anchorDocument: creativePartnerDocumentWithoutSelectionV1(anchor.document), graph: c.split.mappedGraph, ownedIds: c.ids, regions: c.split.mappedGraph.regions, subjectBackgroundCapability, attemptOrigin: c.attempt.origin, documentUnitInstanceIds: c.documentUnitInstanceIds },
        preview: c.compiled.document.selection === null ? c.compiled : { ...c.compiled, document: creativePartnerDocumentWithoutSelectionV1(c.compiled.document) }, previewIds: c.ids, commitIds: ids(c.split.mappedGraph, !localMaskedCrop(c.split)), anchor, masks: c.masks, signal: c.controller.signal };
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
        if (c?.attempt.origin === 'local') {
          const keepMasks: Mask[] = [];
          for (const mask of c.masks) {
            const alpha8 = refinedMasks.get(mask) ?? (mask.forKeep ? await mask.forKeep(c.controller.signal) : mask.alpha8);
            if (!alpha8 || !current(c) || !regionMaskIsAdmittedV1(alpha8, sourceDocument.width, sourceDocument.height, Number.MAX_SAFE_INTEGER))
              return { code: 'refused', reviewId: review.reviewId, reason: 'stale-region' };
            const maskDigest = await reviewedSelectionAlpha8DigestAsyncV1(sourceDocument.width, sourceDocument.height, alpha8, c.controller.signal);
            if (!maskDigest || !current(c)) return { code: 'refused', reviewId: review.reviewId, reason: 'stale-region' };
            refinedMasks.set(mask, alpha8);
            keepMasks.push({ region: { ...mask.region, maskDigest }, alpha8, localPreview: true });
          }
          c.keepMasks = keepMasks;
          if (sourceDocument.width * sourceDocument.height >= 4_000_000) {
            await new Promise<void>(resolve => setTimeout(resolve, 0));
          }
        }
        if (c?.split.changesDocumentPixelsOrGeometry && !localMaskedCrop(c.split)) {
          const claimed = claims.get(ticket.token);
          claims.delete(ticket.token);
          if (!claimed || claimed.signal.aborted || !current(c) || !c.proof
            || claimed.review.finalFrameId !== c.frame?.frameId
            || claimed.review.proofDigests.length !== 1
            || claimed.review.proofDigests[0] !== c.proof.proofDigest
            || !displayedCurrent(c)
            || useEditorStore.getState().document !== claimed.anchor.document
            || useEditorStore.getState().history !== claimed.anchor.history) {
            return { code: 'refused', reviewId: review.reviewId, reason: claimed?.signal.aborted ? 'cancelled' : 'stale-source' };
          }
          // Keep-only code sits in the lazy `agent-ask-draft` chunk so opening Ask does not download it. Load it
          // before the draft is released: a failed fetch then refuses with the draft and document untouched.
          let keepCommits: typeof import('./creativePartnerKeepCommits');
          let layerFromArea: typeof import('./creativePartnerLayerFromArea');
          try {
            [keepCommits, layerFromArea] = await Promise.all([import('./creativePartnerKeepCommits'), import('./creativePartnerLayerFromArea')]);
          } catch {
            return { code: 'refused', reviewId: review.reviewId, reason: 'publication-refused' };
          }
          const destructiveResult = await automationExecutionGate.runExclusive(async () => {
            if (claimed.signal.aborted || !current(c) || !displayedCurrent(c)
              || useEditorStore.getState().document !== claimed.anchor.document
              || useEditorStore.getState().history !== claimed.anchor.history) {
              return { code: 'refused' as const, reason: claimed.signal.aborted ? 'cancelled' as const : 'stale-frame' as const };
            }
            const built = compiler.compile({ ...claimed.compileInput, ownedIds: claimed.commitIds });
            if (built.code !== 'compiled') return { code: 'refused' as const, reason: built.reason };
            if (!compiler.matchesPreparedGraph(claimed.preview, built, { from: claimed.previewIds, to: claimed.commitIds })) {
              return { code: 'refused' as const, reason: 'stale-frame' as const };
            }
            c.releasedForKeep = true;
            if (!clear(c)) return { code: 'refused' as const, reason: 'stale-frame' as const };

            const hasModelAdjustments = c.split.mappedGraph.operations.length > 0;
            let historyCommand: Command | null = null;
            let layerFromAreaCompositeBefore: string | null = null;
            if (c.split.crop !== null || c.split.straighten !== null) {
              if (!ports.commitDocumentGeometry) return { code: 'refused' as const, reason: 'unsupported' as const };
              const geomOp = buildGeometryKeepOperationV1(claimed.anchor.document, c.split.crop, c.split.straighten);
              const frameEffectLayerId = c.frameEffectLayerId;
              const afterTransform = frameEffectLayerId ? (after: Document) => installOrderedFrameEffectsV1(
                after, built.document, c.draft.graph, claimed.commitIds.globalEffects, frameEffectLayerId,
              ) : hasModelAdjustments ? (after: Document): Document => {
                const extraLayers = built.document.layers.slice(claimed.anchor.document.layers.length).map(layer => ({
                  ...layer,
                  size: { w: after.width, h: after.height },
                }));
                const baseEffects = built.document.layers[0]?.effects ?? after.layers[0]?.effects ?? [];
                return {
                  ...after,
                  layers: [
                    ...after.layers.map((layer, index) => (index === 0 ? { ...layer, effects: structuredClone(baseEffects) } : layer)),
                    ...structuredClone(extraLayers),
                  ],
                };
              } : undefined;
              const witness = await ports.commitDocumentGeometry(geomOp, afterTransform, false, keepCommits.creativeAssignmentHistoryLabelV1(c.draft.graph));
              const post = useEditorStore.getState();
              if (!witness || !post.document || post.document === claimed.anchor.document) {
                if (post.history !== claimed.anchor.history || post.automationIsolationQuarantine) return { code: 'uncertain' as const };
                return { code: 'refused' as const, reason: 'publication-refused' as const };
              }
              historyCommand = commandPublishedForWitness(witness);
            } else if (c.split.frameSubject !== null || c.split.floorShadow !== null) {
              if (!c.subjectFrameContext) return { code: 'refused' as const, reason: 'unsupported' as const };
              const edits = shopEditsInGraphV1(c.draft.graph);
              const frameOutcome = edits
                ? await commitCreativePartnerProductDraftV1({
                  sourceDocument: claimed.anchor.document, compiledDocument: built.document, graph: c.draft.graph,
                  history: claimed.anchor.history, renderer, bridge: initialBridge, context: c.subjectFrameContext, edits, signal: claimed.signal,
                })
                : await keepCommits.commitFullSizeSubjectFrameOrShadowKeepV1({
                  beforeDocument: claimed.anchor.document,
                  afterModelDocument: built.document,
                  graph: c.draft.graph,
                  initialHistory: claimed.anchor.history,
                  renderer,
                  bridge: initialBridge,
                  frameSubject: c.split.frameSubject,
                  floorShadow: c.split.floorShadow,
                  backdropRgb: c.split.backdropRgb,
                  context: c.subjectFrameContext,
                  hasModelAdjustments,
                  signal: claimed.signal,
                });
              if (frameOutcome.code === 'refused') return frameOutcome;
              if (frameOutcome.code === 'uncertain') return { code: 'uncertain' as const };
              historyCommand = frameOutcome.historyCommand;
            } else if (c.split.layerFromArea) {
              const { cut, regionId } = c.split.layerFromArea;
              const mask = (c.keepMasks ?? c.masks).find(value => value.region.regionId === regionId)?.alpha8;
              if (!mask) return { code: 'refused' as const, reason: 'stale-region' as const };
              const keepCurrent = () => !claimed.signal.aborted && current(c) && c.releasedForKeep && absent(c);
              const compositeBefore = (await digestCreativePartnerNativeFrameV1({ renderer, document: claimed.anchor.document,
                width: claimed.anchor.document.width, height: claimed.anchor.document.height, storage, localPreview: true,
                allowTranslucent: singleLayerCutoutCandidate || keptTransparentBackdrop, isCurrent: keepCurrent }))?.nativeDigest ?? null;
              if (!compositeBefore || !keepCurrent()) return { code: 'refused' as const, reason: 'stale-frame' as const };
              const made = layerFromArea.commitLayerFromAreaKeepV1({ document: claimed.anchor.document, history: claimed.anchor.history, graph: c.draft.graph,
                renderer, bridge: initialBridge, mask, cut, isCurrent: keepCurrent });
              if (made.code === 'refused') return { code: 'refused' as const, reason: 'publication-refused' as const };
              if (made.code === 'uncertain') return { code: 'uncertain' as const };
              historyCommand = made.historyCommand;
              layerFromAreaCompositeBefore = compositeBefore;
            } else if (c.markRepair) {
              const repair = keepCommits.commitMarkRemovalKeep({
                document: claimed.anchor.document, history: claimed.anchor.history, graph: c.draft.graph, renderer, bridge: initialBridge,
                ...c.markRepair, isCurrent: () => !claimed.signal.aborted && current(c) && c.releasedForKeep && absent(c),
              });
              if (repair.code === 'refused') return { code: 'refused' as const, reason: 'publication-refused' as const };
              if (repair.code === 'uncertain') return { code: 'uncertain' as const };
              historyCommand = repair.historyCommand;
            } else if (c.split.denoise !== null) {
              const denoiseOutcome = await keepCommits.commitFullSizeDenoiseKeepV1({
                beforeDocument: claimed.anchor.document,
                afterModelDocument: built.document,
                initialHistory: claimed.anchor.history,
                renderer,
                bridge: initialBridge,
                denoisePermille: c.split.denoise.denoisePermille,
                hasModelAdjustments,
                signal: claimed.signal,
                runDenoise: denoiseRunner.run,
              });
              if (denoiseOutcome.code === 'refused') return denoiseOutcome;
              if (denoiseOutcome.code === 'uncertain') return { code: 'uncertain' as const };
              historyCommand = denoiseOutcome.historyCommand;
            }

            const postState = useEditorStore.getState();
            const published = postState.document;
            if (!published || published.revision !== claimed.anchor.document.revision + 1
              || !historyCommand || commandPublishedForDocument(published) !== historyCommand
              || postState.history.undoStack.at(-1) !== historyCommand) return { code: 'uncertain' as const };
            const keptDigest = (await digestCreativePartnerNativeFrameV1({
              renderer,
              document: published,
              width: published.width,
              height: published.height,
              storage,
              localPreview: true,
              allowTranslucent: singleLayerCutoutCandidate || keptTransparentBackdrop,
              isCurrent: () => useEditorStore.getState().document === published,
            }))?.nativeDigest ?? null;
            // A lift or a copy leaves the composite exactly as it was, whatever lies above the photo layer. If it does not,
            // the Keep is taken back at once rather than left in History.
            if (layerFromAreaCompositeBefore !== null && keptDigest && keptDigest !== layerFromAreaCompositeBefore && historyCommand) {
              const undone = useEditorStore.getState().undoExpectedCommand(historyCommand);
              return undone.code === 'undone' ? { code: 'refused' as const, reason: 'publication-refused' as const } : { code: 'uncertain' as const };
            }
            // The tab mirror can lag the store publication until the next render. Use the
            // verified published document for the readback, then require the mirror to agree.
            const liveEnv = ports.readEnvironment();
            if (!keptDigest || !liveEnv || liveEnv.document !== published || liveEnv.history !== postState.history
              || liveEnv.bridge !== initialBridge || liveEnv.renderer !== renderer
              || liveEnv.documentEpoch !== initial.documentEpoch || liveEnv.contextGeneration !== initialContextGeneration) return { code: 'uncertain' as const };

            if (!rebaseGeometryKeep(c, published, postState.history, review, keptDigest, liveEnv)) return { code: 'uncertain' as const };
            return { code: 'committed' as const, historyCommand };
          }, { signal: claimed.signal });

          if (destructiveResult.code === 'refused') return { code: 'refused', reviewId: review.reviewId, reason: destructiveResult.reason };
          if (destructiveResult.code === 'uncertain') { block(); return { code: 'uncertain', reviewId: review.reviewId }; }
          return { code: 'committed', reviewId: review.reviewId, branchId: review.branchId, historyCommand: destructiveResult.historyCommand,
            anchor: { currentSource: source, publicationId: review.reviewId, commandId: review.reviewId, ownedGraphDigest: review.graphDigest } };
        }
        const result = await executeKeep(ticket);
        if (result.code === 'refused') return { ...result, reviewId: review.reviewId };
        if (result.code === 'uncertain' || result.recoveryRequired || recovery) return { code: 'uncertain', reviewId: review.reviewId };
        const historyCommand = result.publication.historyAfter.undoStack.at(-1);
        if (!historyCommand) { block(); return { code: 'uncertain', reviewId: review.reviewId }; }
        return { code: 'committed', reviewId: review.reviewId, branchId: review.branchId, historyCommand,
          anchor: { currentSource: source, publicationId: review.reviewId, commandId: review.reviewId, ownedGraphDigest: review.graphDigest } };
      } finally {
        signal?.removeEventListener('abort', abort);
        if (pendingResources) for (const [id, value] of pendingResources) if (!committedResources.has(id)) registry.release(value.handle);
        pendingResources = null; pendingOwner = null;
      }
    },
    // ── 7. Preview Cleanup ───────────────────────────────────────────────────

    dismissPreview() { dropAudition(); return !active || clear(active); },
    recoveryRequired: () => recovery,
    sourceIsCurrent: () => anchorCurrent(),
    audition(graph, presentation, lightMask) {
      if (disposed || recovery) return refused('recovery-required');
      if (pendingResources) return refused('busy');
      if (!anchorCurrent()) return refused('stale-source');
      const parsed = parseCreativeAssignmentGraphV1(graph);
      // Render only: a whole-photo graph needs no resource, mask or reference, so an audition can
      // never install, retain or prove anything.
      if (!parsed || parsed.regions.length || parsed.protection || parsed.operations.some(op => op.scope.kind !== 'whole-photo')) return refused('unsupported');
      // A draft still being displayed or proven cannot be displaced and restored consistently.
      const prior = active;
      if (prior && (!prior.frame || !prior.proof || !displayedCurrent(prior))) return refused('busy');
      let compiled: ReturnType<CreativeAssignmentCompilerPortV1['compile']>;
      try { compiled = compiler.compile({ sourceDocument, anchorDocument: anchor.document, graph: parsed, ownedIds: ids(parsed, false), regions: [], attemptOrigin: 'local', documentUnitInstanceIds: unitIds(parsed, 'local') }); }
      catch { return refused('unsupported'); }
      if (compiled.code !== 'compiled') return compiled;
      if (compiled.resourcePlan.length) return refused('unsupported');
      const protectedLook = lightMask ? compileAskLightBackgroundGraphDocumentV1(sourceDocument, parsed) : null;
      if (lightMask && !protectedLook) return refused('unsupported');
      const previous = audition;
      const state: AuditionState = { lease: null,
        resume: prior ? Object.freeze({ c: prior, frame: prior.frame!, proofDigest: prior.proof!.proofDigest }) : previous?.resume ?? null };
      audition = state;
      let shown: ReturnType<CreativePartnerCandidateAdapterDependenciesV1['previewTransientDocument']>;
      try {
        shown = ports.previewTransientDocument({ kind: 'show', ownerToken: ports.ownerToken, sourceDocument: anchor.document,
          previewDocument: protectedLook?.document ?? compiled.document, affectedEffectNodeIds: protectedLook ? protectedLook.document.layers.flatMap(layer => layer.effects.map(effect => effect.id)) : compiled.affectedEffectIds, presentation: presentation ?? ports.presentation,
          // Replaced by anything but this adapter's own next audition: the audition is over, and a
          // draft it displaced is not brought back over whatever took the slot.
          onCleared() { if (audition === state && state.lease !== null) { state.lease = null; audition = null; } } });
      } catch { shown = { code: 'unavailable' }; }
      if (shown.code !== 'shown') { audition = previous; return refused(shown.code === 'occupied' ? 'busy' : 'stale-frame'); }
      state.lease = shown.leaseToken;
      if (prior) {
        // The slot replaced the draft's lease. Its frame, reviews and claims stay, but it is not
        // displayed-current, so nothing can keep, capture or review it until it is restored and proven.
        prior.suspended = true;
        if (active === prior) { active = null; prior.lease = null; prior.displayed = null; if (!releasePreviewOwners(prior) || !absent(prior)) block(); }
      }
      if (protectedLook && lightMask && ports.previewTransientResources({ ownerToken: ports.ownerToken, leaseToken: shown.leaseToken,
        resources: [{ kind: 'mask', layerId: protectedLook.maskLayerId, width: sourceDocument.width, height: sourceDocument.height,
          data: Float32Array.from(expandLightBackgroundMask(lightMask, sourceDocument.width, sourceDocument.height, anchor.document.selection), value => value / 255) }] }).code !== 'installed') {
        dropAudition(); return refused('unsupported');
      }
      ports.markDirty();
      const handle: CreativePartnerAdapterAuditionV1 = {
        code: 'auditioning',
        isShowing: () => audition === state && state.lease !== null,
        async clear() {
          if (audition !== state || state.lease === null) return 'superseded' as const;
          auditionLease(); audition = null; ports.markDirty();
          const resume = state.resume;
          if (!resume) return 'cleared' as const;
          const restored = await show(resume.c, resume.c.controller.signal, resume);
          return restored.code === 'draft-ready' ? 'restored' as const : 'failed' as const;
        } };
      return Object.freeze(handle);
    },
    dispose() { dropAudition(); denoiseRunner.dispose(); reviewedInspection.retire(); for (const c of candidates.values()) release(c); disposed = true; candidates.clear(); markPatches.clear(); masks.clear(); frozenProtection = null;
      for (const value of committedResources.values()) registry.release(value.handle); committedResources.clear(); },
  };
  // Cleanup surrounds the existing algorithms, including direct private-adapter callers.
  // Pending asynchronous work also excludes new inspection allocations until its settlement.
  return Object.freeze({ ...adapter,
    native: Object.freeze({ ...adapter.native, prepare: reviewedInspection.work(adapter.native.prepare), show: reviewedInspection.work(adapter.native.show),
      dismissPreview: reviewedInspection.sync(adapter.native.dismissPreview), release: reviewedInspection.sync(adapter.native.release) }),
    prepareManualDemonstration: reviewedInspection.work(adapter.prepareManualDemonstration),
    acceptManualDemonstration: reviewedInspection.work(adapter.acceptManualDemonstration),
    captureProviderImage: reviewedInspection.work(adapter.captureProviderImage),
    captureComparison: reviewedInspection.work(adapter.captureComparison),
    captureSpotlight: reviewedInspection.work(adapter.captureSpotlight),
    admitDraftGraph: reviewedInspection.work(adapter.admitDraftGraph),
    adoptRegion: reviewedInspection.work(adapter.adoptRegion),
    adoptLocalSubjectBackground: reviewedInspection.work(adapter.adoptLocalSubjectBackground),
    adoptLocalMarkedRegion: reviewedInspection.work(adapter.adoptLocalMarkedRegion!),
    freezeProtection: reviewedInspection.work(adapter.freezeProtection),
    keep: reviewedInspection.work(adapter.keep),
    preparePublicationReview: reviewedInspection.sync(adapter.preparePublicationReview),
    releaseRegion: reviewedInspection.sync(adapter.releaseRegion),
    releaseProtection: reviewedInspection.sync(adapter.releaseProtection),
    dismissPreview: reviewedInspection.sync(adapter.dismissPreview),
  });
}
