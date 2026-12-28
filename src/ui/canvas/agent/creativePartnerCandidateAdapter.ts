// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
// 1. Adapter Contracts — host ports, draft witnesses, and retained resources.
// 2. Source Admission and Ownership — native source binding and candidate lifetimes.
// 3. Draft Display and Proof — resource IDs, preview presentation, and evidence.
// 4. Publication Resources — adjustment publication and History resource ownership.
// 5. Host Routes and Masks — native preparation, captures, and accepted regions.
// 6. Keep Review and Publication — review claims and full-size document changes.
// 7. Preview Cleanup — audition leases, dismissal, and disposal.
// Search for "── N." to jump. Readers that parse this file as text: none.

import { FRAME_FREE_EFFECTS } from './partner/frameFreeEffects';
import { ASK_RISK_EDIT, ASK_RISK_PROTECTED, askMarkRepairWritesAt, centerAskRiskWindow, computePeakRiskWindows, type AskSpotlightImage } from '@/lib/automation/agent/creativePartner/askSpotlight';
import { computePhotoPhysicsProfile } from '@/lib/automation/generalImage/photoPhysicsProfile';
import {
  prepareCreativePartnerProductPreviewV1, shopEditsInGraphV1,
} from '@/ui/canvas/agent/partner/creativePartnerProductDraft';
import { creativeAssignmentOperationStagesV1, usesOrderedAdjustmentStagesV1 } from '@/lib/automation/agent/creativePartner/orderedOperations';
import { type LightBackgroundMask } from '@/lib/automation/agent/creativePartner/lightBackground';
import { expandLightBackgroundMask } from '@/lib/automation/agent/creativePartner/lightBackgroundProduct';
import { creativeAssignmentGraphsLookAlikeV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { compileAskLightBackgroundGraphDocumentV1 } from '@/ui/canvas/agent/partner/askStarterThumbnails';
import { askPreparationWorkerClient } from '@/ui/canvas/agent/partner/askPreparationWorkerClient';
import { noteAskAreaFill } from '@/ui/automation/agentRun/creative/partner/area/askAreaFill';
import type { MarkRemovalPatch } from '@/lib/automation/agent/creativePartner/markRemovalPatch';
import type { MarkRemovalRequest } from '@/lib/automation/agent/creativePartner/markRemovalRequest';
import { fillMarkedAreaV1 } from './creativePartnerAreaFill';
import { layMarkRemovalUnderLooks, markRemovalLayer, withEarlierRemoval } from './creativePartnerMarkRemoval';
import { creativePartnerRawSourceIsOpaqueV1 } from './creativePartnerSourceOpacity';
import { createCreativePartnerKeptLookCompilerV1, createCreativePartnerKeptLookMemoryV1, idsInPlaceV1, keptLookFitsV1, keptLookModelV1, keptLooksAfterV1, type CreativePartnerKeptLookV1 } from './partner/creativePartnerKeptLooks';
import { keptProductLayerIdV1 } from '@/lib/automation/agent/creativePartner/keptLookMemory';
import { publishLayerFromAreaRefusalV1 } from './layerFromAreaRefusal';
import type { Compositor, LayerResourceResidencyWitnessV1 } from '@/engine/Compositor';
import type { RawTextureSnapshot } from '@/engine/gl/rawTextureSnapshot';
import type { Document } from '@/model/Document';
import { selectDemonstrationSuffixV1, classifyDemonstrationSpanV1, type DemonstrationSelectionV1, type DemonstrationSourceSnapshotV1 } from '@/lib/automation/agent/creativePartner/demonstration/demonstrationSpanClassifier';
import { interpretDemonstrationV1, reconcileDemonstrationGraphV1 } from '@/lib/automation/agent/creativePartner/demonstration/demonstrationInterpretation';
import { readHistoryRecipeMintTransitionV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import { classifyCreativePartnerExistingGraphV1 } from '@/lib/automation/agent/creativePartner/existingGraphAdmission';
import type { FloorShadowParams } from '@/lib/selection/floorShadowMap';
import { combineSubjectBackgroundCapabilitiesV1, floorShadowOfRegionV1, issueSubjectBackgroundCapabilityV1, type SubjectBackgroundCapabilityV1 } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundCapability';
import { regionMaskIsAdmittedV1 } from '@/lib/automation/agent/creativePartner/regions/regionAdmission';
import type { DraftScopeRegionTargetV1 } from '@/lib/automation/agent/creativePartner/regions/draftScopeFollowUp';
import { creativeSourcePixelsAreOpaqueV1 } from '@/lib/automation/agent/creative/regions/regionalCandidateAdmission';
import type { CreativePartnerProviderImageV1, CreativePartnerProviderCaptureV1 } from '@/lib/automation/agent/creativePartner/providerTypes';
import { CREATIVE_PARTNER_PROVIDER_LIMITS_V1 } from '@/lib/automation/agent/creativePartner/providerTypes';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { creativeAssignmentDraftCropFrameV1, orderedCreativeAssignmentFrameV1 } from '@/lib/automation/agent/creativePartner/geometryAndNoise';
import { createId } from '@/model/Layer';
import { useEditorStore, commandPublishedForDocument, type DocumentCommitWitness, type LayerResourceBridge } from '@/state/editorStore';
import type { Command } from '@/state/history';
import type { CreativePartnerKeepOutcomeV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { TransientDocumentPreviewPresentation } from '@/lib/shell/transientDocumentPreview';
import type { CreativeAssignmentCompilerPortV1, CreativeAssignmentCompiledV1, CreativeAssignmentNativeIdsV1, CreativeAssignmentNativePortV1, CreativeAssignmentNativeResultV1, CreativeAssignmentNativeStrategyV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentAttemptV1, CreativeAssignmentDraftV1, CreativeAssignmentEvidenceV1, CreativeAssignmentFrameV1, CreativeAssignmentGraphV1, CreativeAssignmentPublicationReviewV1, CreativeAssignmentRefusedV1, CreativeAssignmentRegionV1, CreativeAssignmentSourceV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { parseCreativeAssignmentAttemptV1, parseCreativeAssignmentGraphV1, parseCreativeAssignmentRegionV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import { createCreativeAssignmentDraftV1, verifyCreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import type { CreativePartnerResourceOwnerV1, CreativePartnerAcceptedMaskV1, CreativePartnerKeepPreparationV1, CreativePartnerKeepTicketV1, CreativePartnerNativeEnvironmentV1 } from '@/lib/automation/agent/creative/creativePartnerNativePorts';
import type { CreativePartnerAdapterKeepV1, CreativePartnerRetainedResourceV1 } from './creativePartnerKeepCommits';
import { createCreativePartnerFrozenReferenceResourceOwnerV1, createCreativePartnerNativeResourceRegistryV1, creativePartnerRegionSnapshotV1 } from '@/lib/automation/agent/creative/creativePartnerNativeResources';
import { buildCreativeRegionMaskResourceV1 } from '@/lib/automation/agent/creative/regions/regionalMaskResources';
import { creativeInitialSourceShapeIsEligibleV1 } from '@/lib/automation/agent/creative/regions/regionalCorrectionAdmission';
import { creativePreservationAllocationBudgetV1, CREATIVE_MAX_SOURCE_PIXELS_V1 } from '@/lib/automation/agent/creative/regions/regionalPreservationBudget';
import { reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import { sha256Bytes, canonicalStableJson } from '@/lib/automation/core';
import { displayedTransientFrameIsLiveV1, type DisplayedTransientFrameV1 } from './agentDisplayedTransientFrameInspection';
import { digestCreativePartnerNativeFrameV1, proveCreativePartnerMaskedGraphV1, type CreativePartnerNativeProofV1 } from './creativePartnerNativeProof';
import { createReviewedRegionInspectionV1, type MeasurableRegionInspectionV1 } from './creativePartnerReviewedRegionInspection';
import { createCreativePartnerSelectionNeutralCompilerV1, creativePartnerDocumentModelV1, creativePartnerDocumentWithoutSelectionV1 } from './creativePartnerSelectionContext';
import { admitPredictedDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { materializeDocumentGeometryPlan, planDocumentGeometry, type DocumentGeometryOperation } from '@/lib/document/documentGeometry';
import {
  applyStraightenPreviewTransformV1,
  buildGeometryKeepOperationV1,
  createSessionDenoiseRunnerV1,
  cutAreaMaskOnFrameV1,
  cutLookMasksOnFrameV1,
  installOrderedFrameEffectsV1,
  prepareDenoisePreviewDocumentV1,
  prepareSubjectFrameOrShadowPreviewDocumentV1,
  splitCreativeAssignmentGraphV1,
  straightenTipAllowedV1,
  type DenoiseKernelRunnerV1,
  type FrameMaskRequestV1,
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
  /** The photo is unchanged but kept being redrawn while it was read, so the null this returns is not about the photo. */
  readonly onSourceReadInterrupted?: () => void;
  /** False once the person stopped the request this read is for; the read then ends without another try. */
  readonly sourceReadWanted?: () => boolean;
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
  /** `markedArea` is the person's marked area as source-size alpha (0–255); with it the area names the mark.
   * `earlier`: the removal the draft has already, by its instance. The new patch covers both places. */
  prepareMarkRemoval?(attempt: CreativeAssignmentAttemptV1, target: MarkRemovalRequest, signal: AbortSignal, markedArea?: Uint8Array | null, earlier?: string | null, joinsLooks?: boolean):
    Promise<'ready' | 'not-isolated' | 'unavailable'>;
  inspectAcceptedRegion(region: CreativeAssignmentRegionV1, expectedSource: CreativeAssignmentSourceV1): MeasurableRegionInspectionV1 | CreativeAssignmentRefusedV1;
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
    /** Ask chose the product by itself; the person did not name, mark or select an area. */
    automatic?: true;
    forKeep?: (signal: AbortSignal) => Promise<Uint8Array | null>;
    precomputed?: Readonly<{ digest: string; flippedFloatMask?: Float32Array | null; ownedAlpha8?: boolean }>;
    floorShadow?: FloorShadowParams | null;
  }>, signal: AbortSignal): Promise<Readonly<{ code: 'accepted'; region: CreativeAssignmentRegionV1; capability: SubjectBackgroundCapabilityV1 }> | CreativeAssignmentRefusedV1>;
  adoptLocalMarkedRegion?(input: Readonly<{ attempt: CreativeAssignmentAttemptV1; alpha8: Uint8Array }>, signal: AbortSignal): Promise<Readonly<{ code: 'accepted'; region: CreativeAssignmentRegionV1; capability: SubjectBackgroundCapabilityV1 }> | CreativeAssignmentRefusedV1>;
  /** Last whole-photo 8×8 JPEG grid measurement for the active denoise draft, or null when unmeasured. */
  hasDetectedJpegGrid?(): boolean | null;
  /** Measures the photo's native 8×8 JPEG grid off the main thread before Ask drafts a JPEG repair. */
  measureJpegRepair?(signal: AbortSignal): Promise<boolean | null>;
  /** Sets whether Ask's active denoise draft is running in JPEG-artifact repair mode. */
  setJpegRepairMode?(active: boolean): void;
  getSubjectBackgroundCapability(): SubjectBackgroundCapabilityV1 | undefined;
  /** The photo's own mask hides part of it: only looks, cropping and turning can be drafted. */
  readonly maskHidesPhoto: boolean;
  /**
   * Whether a draft joining a frame change and looks must keep the order they were asked in to be drafted: sorted by
   * kind, a vignette, grain or pattern lies on the old frame, which a crop or turn of a layered photo cannot carry.
   * Never for a look kept to the product: in the order asked it would lie over the whole photo.
   */
  frameNeedsRequestOrder?(graph: CreativeAssignmentGraphV1): boolean;
  /**
   * Whether a crop or turn with looks alone can keep those looks to the product: the frame change only moves the
   * photo's own layers, and Keep cuts each look's mask with the frame. False once a look in the graph is not.
   */
  frameCarriesProductLook?(graph: CreativeAssignmentGraphV1): boolean;
  /**
   * Why the centring or floor shadow in this graph cannot be drafted: `photo`, the photo is not one flat layer that
   * fills the canvas, or `beside`, another edit in the graph cannot go with it. Null when nothing blocks it. Drafting
   * refuses on this same answer, so a host that asks first never sends a request down whole for this one part.
   */
  productEditBlock?(graph: CreativeAssignmentGraphV1): 'photo' | 'beside' | null;
  releaseRegion(region: CreativeAssignmentRegionV1): void;
  freezeProtection(input: Readonly<{ region: CreativeAssignmentRegionV1; frame?: CreativeAssignmentFrameV1; committedBranchId?: string }>, signal: AbortSignal): Promise<Readonly<{ code: 'frozen'; protection: NonNullable<CreativeAssignmentGraphV1['protection']> }> | CreativeAssignmentRefusedV1>;
  /** The looks inside the photo that Ask may change where they are. */
  readKeptLooks?(): readonly CreativePartnerKeptLookV1[];
  /** Whether operation `at` of `graph` goes exactly where `look` was kept, so it can change that look there. */
  keptLookFits?(look: CreativePartnerKeptLookV1, graph: CreativeAssignmentGraphV1, at: number): boolean;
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
/** For the lazy Keep module's native Keep ports (`creativePartnerKeepCommits.ts`). */
export type { Candidate as CreativePartnerAdapterCandidateV1, Mask as CreativePartnerAdapterMaskV1 };
/**
 * `referenceDigest` is taken at freeze time, over the bytes the freeze actually inspected, and is
 * retained independently of the snapshot itself. The proof re-derives it from the retained pixels
 * before believing them, so bytes altered after the freeze's own digest check cannot pass as the
 * frozen appearance simply because the installed carrier was built from the same altered bytes.
 */
interface FrozenProtection { readonly binding: NonNullable<CreativeAssignmentGraphV1['protection']>; readonly pixels: RawTextureSnapshot; readonly referenceDigest: string; }
const refused = (reason: CreativeAssignmentRefusedV1['reason']): CreativeAssignmentRefusedV1 => ({ code: 'refused', reason });
/** Looks laid out from the frame's own edges: a crop would move their pattern, so the kept photo would not match the draft. */
const FRAME_ANCHORED_KINDS: ReadonlySet<string> = new Set(['pixelate', 'film-grain', 'vignette']);

const same = (left: unknown, right: unknown) => {
  try { const budget = { maxDepth: 24, maxNodes: 8192, maxStringCodeUnits: 131072, maxUtf8Bytes: 262144 };
    return canonicalStableJson(left, budget) === canonicalStableJson(right, budget); } catch { return false; }
};

/** Native S0 and whole-photo S2/S3/S4 adapter. The immutable source, live anchor and reviewed region reference have independent lifetimes. */
// ── 2. Source Admission and Ownership ───────────────────────────────────────

/** How often a photo that keeps being redrawn is read before Ask says the check failed, and the pause that lets a redraw finish. */
const SOURCE_READ_LIMIT = 6;
const SOURCE_READ_SETTLE_MS = 50;

export async function createCreativePartnerCandidateAdapterV1(ports: CreativePartnerCandidateAdapterDependenciesV1): Promise<CreativePartnerCandidateAdapterV1 | null> {
  const initial = ports.readEnvironment();
  if (!initial || initial.document !== ports.expectedDocument) return null;
  // MAGIC1 T. The person's selection is context, not photo: shape is judged without it, and it rides
  // along by reference through compile, proof and Keep (see `creativePartnerSelectionContext.ts`).
  const shape = creativePartnerDocumentWithoutSelectionV1(initial.document);
  /** Looks an earlier session or a Keep left inside the photo, and what of it Ask may change (`partner/creativePartnerKeptLooks.ts`). */
  const keptLooks = createCreativePartnerKeptLookMemoryV1(layer => initial.bridge.readMaskPixels?.(layer) ?? null);
  /** Areas Ask chose by itself to hold a look to the product. Their layers can be known again after a reload. */
  const automaticProducts = new Set<string>();
  const isAutomaticProduct = (region: CreativeAssignmentRegionV1) => automaticProducts.has(region.acceptanceId);
  const compiler = createCreativePartnerKeptLookCompilerV1(createCreativePartnerSelectionNeutralCompilerV1(ports.compiler), keptLooks, isAutomaticProduct);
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

  // A hidden layer below everything shown: what a set Keep leaves when it removes a background (the photo hidden under
  // its Cutout), whatever has been done to the Cutout or put above it since. Ask reads the composite, and on layers it
  // only adds adjustments on top or lets the editor's own geometry move every layer, so see-through pixels keep as shown.
  // Work that would read the bottom layer itself refuses this stack (`layerFromAreaDocumentRefusalV1` wants it visible).
  const cutoutOverHiddenPhoto = (() => {
    const roots = shape.layers.filter(layer => layer.parentId === null);
    return roots.length > 1 && !roots[0]!.visible && roots.some(layer => layer.visible);
  })();
  // One photo whose own mask is on, with nothing but adjustment layers above it: what the mask hides may be see-through.
  // Any other layered photo must still be opaque.
  const photoWithOwnMask = (() => {
    const [photo, ...above] = shape.layers;
    return !!photo && photo.type === 'raster' && !photo.locked && photo.visible && photo.opacity === 1 && photo.blendMode === 'normal'
      && photo.hasMask && photo.maskEnabled && above.every(layer => layer.type === 'adjustment');
  })();
  const admittedTier = streamedSourceShape ? 'S1' as const : topology?.code === 'topology-supported' ? topology.tier : 'S0';
  const refusesLayeredPhoto = (split: SplitCreativeAssignmentGraphV1) => admittedTier === 'S4'
    && !split.layerFromArea && !split.crop && !split.straighten && !split.markRemoval;
  // What the photo is now. A Keep that replaces its pixels can leave a look, or a layer larger than the canvas, where there was one plain photo.
  let tier: CreativeAssignmentSourceV1['sourceTier'] = admittedTier;
  // The immutable source is the photo without the selection; `sourceModel` still binds the live one.
  let sourceDocument = structuredClone(shape);
  let sourceModel = creativePartnerDocumentModelV1(original);
  const renderer = initial.renderer; const initialBridge = initial.bridge;
  const denoiseRunner = createSessionDenoiseRunnerV1(ports.runDenoiseKernel, () => `${source.revision}:${source.sourceDigest}`);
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
  /** The live photo, when its document, history, layers, masks and stored pixels are all the ones this session began with. */
  const unchangedPhoto = (): CreativePartnerNativeEnvironmentV1 | null => {
    const live = ports.readEnvironment();
    return live && live.document === original && live.history === initial.history && live.renderer === renderer
      && live.bridge === initial.bridge && live.documentEpoch === initial.documentEpoch && live.contextGeneration === initial.contextGeneration
      && creativePartnerDocumentModelV1(original) === sourceModel && witnesses.every(witness => renderer.layerResourceWitnessMatches(witness))
      && baselineMasksCurrent() && !renderer.isContextLost() ? live : null;
  };
  const wanted = ports.sourceReadWanted ?? (() => true);
  let streamedSource: Awaited<ReturnType<typeof digestCreativePartnerNativeFrameV1>> = null;
  // A redraw (a preview leaving the photo, a thumbnail being made) takes back the copy being read. That says nothing
  // about the photo, so a photo proven unchanged is read again once the redraw is over; anything else is refused at once.
  for (let read = 1; streamedSource === null; read += 1) {
    let interrupted = false;
    streamedSource = await digestCreativePartnerNativeFrameV1({ renderer, document: original,
      width: original.width, height: original.height, storage, localPreview: true,
      allowTranslucent: singleLayerCutoutCandidate || keptTransparentBackdrop || photoWithOwnMask || cutoutOverHiddenPhoto,
      requireVisibleAlpha: singleLayerCutoutCandidate || keptTransparentBackdrop || photoWithOwnMask || cutoutOverHiddenPhoto,
      isCurrent: () => wanted() && ports.readEnvironment()?.document === original, onCaptureLost: () => { interrupted = true; } });
    if (streamedSource) break;
    if (!wanted() || !interrupted || !unchangedPhoto()) return null;
    if (read >= SOURCE_READ_LIMIT) { ports.onSourceReadInterrupted?.(); return null; }
    await new Promise<void>(resolve => { setTimeout(resolve, SOURCE_READ_SETTLE_MS); });
    if (!wanted()) return null;
  }
  let sourceDigest = streamedSource.nativeDigest;
  const ownMaskHides = photoWithOwnMask && !keptTransparentBackdrop && streamedSource.seeThrough;
  /** Work that rewrites the photo's pixels or fills behind the product would bake in, or cover, what its mask hides. */
  const maskHidesWork = (split: SplitCreativeAssignmentGraphV1) => ownMaskHides
    && (split.changesDocumentPixelsOrGeometry && !split.crop && !split.straighten || split.denoise !== null || split.frameSubject !== null
      || split.floorShadow !== null || split.mappedGraph.operations.some(operation => operation.kind === 'color-fill'));
  const stableInitial = unchangedPhoto();
  if (!stableInitial) return null;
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
  type RetainedResource = CreativePartnerRetainedResourceV1;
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
  /** A shadow or a re-framing rewrites the photo layer pixel for pixel; after a crop that layer is larger than the canvas and offset. */
  const photoFillsCanvas = () => {
    const { width, height, layers: [photo] } = sourceDocument;
    return !!photo && photo.offset.x === 0 && photo.offset.y === 0
      && [photo.size, photo.sourceSize].every(size => size.w === width && size.h === height);
  };
  const productEditBlock = (split: SplitCreativeAssignmentGraphV1): 'photo' | 'beside' | null =>
    split.frameSubject === null && split.floorShadow === null ? null
      : admittedTier === 'S4' || tier === 'S4' || !photoFillsCanvas() ? 'photo'
        : split.crop !== null || split.straighten !== null || split.denoise !== null || split.mappedGraph.regions.length > 0 ? 'beside' : null;
  /**
   * A turn on a photo with a see-through background: the compositor draws that background in place wherever its layer
   * lies, so a draft whose preview is the cropped photo itself cannot show it turned, and a sorted draft cannot carry a
   * vignette, grain or pattern on its layered photo either.
   */
  const turnHidesBackdrop = (split: SplitCreativeAssignmentGraphV1) => split.straighten !== null
    && anchor.document.layers.some(layer => layer.visible && layer.type === 'adjustment'
      && layer.effects.some(effect => effect.enabled && effect.type === 'color-fill' && effect.params.transparent === true));
  /** The crop or turn of this draft over the source, when it only moves the source's own layers; otherwise null. */
  function frameOverSource(split: SplitCreativeAssignmentGraphV1) {
    if (!split.crop && !split.straighten || split.denoise || split.frameSubject || split.floorShadow) return null;
    // Plan on the immutable source, not the live anchor: the anchor also holds the masked layers of
    // earlier Keeps in this session, which this draft re-mints from its graph (and cuts through
    // keepMasks). Planning on the anchor refused "crop to square" after a kept transparent background.
    const operation = buildGeometryKeepOperationV1(sourceDocument, split.crop, split.straighten);
    const plan = planDocumentGeometry(sourceDocument, operation);
    // The crop or turn may move, turn or scale the source layer without rewriting its pixels. Only newly minted masks need resources.
    return plan.kind === 'planned' && plan.resourceEntries.every(entry => !entry.source && !entry.mask) ? operation : null;
  }
  /**
   * A crop or turn with looks kept to areas: Keep cuts their masks with the frame (`materializeForKeep`). A look over the
   * whole photo has no mask to cut and looks the same on any frame, so it goes along.
   * A turn comes here only while no layer has a mask yet. This Keep takes a kept look's mask away before it is
   * published, and its proof of a turned photo just under 3 MP reads long enough for the recovery copy to put that
   * mask back, which leaves the Keep unable to roll back. A turn over masked layers keeps through the geometry Keep.
   */
  function localMaskedCrop(split: SplitCreativeAssignmentGraphV1) {
    if (!split.mappedGraph.regions.length
      || split.mappedGraph.operations.some(op => FRAME_ANCHORED_KINDS.has(op.kind))
      || split.straighten && (anchor.document.layers.some(layer => layer.hasMask) || (split.straighten.tipMillidegrees ?? 0) !== 0)) return null;
    return frameOverSource(split);
  }
  /**
   * The crop this draft's Keep will make, or why it cannot: the one check that both drafting and Keep use, so a draft
   * that could not be kept is refused before it is shown. Null for a draft that does not change the frame.
   * `shownOnNewFrame`: the draft is a frame and looks in the order asked, whose preview is the cropped photo itself
   * (see `show`), so what a crop lays out again is what the draft shows; only layers with a mask keep their old layout
   * there, cut onto the new frame by `cutLookMasksOnFrameV1`.
   */
  function geometryKeepPlan(split: SplitCreativeAssignmentGraphV1, compiled: Document, live: Pick<CreativePartnerNativeEnvironmentV1, 'document' | 'history'>,
    shownOnNewFrame = false) {
    if (!split.crop && !split.straighten) return null;
    const refusal = { code: 'refused' as const, reason: 'unsupported' as const };
    if (!straightenTipAllowedV1(live.document, split.straighten)) return refusal;
    const masked = localMaskedCrop(split);
    const plan = planDocumentGeometry(masked ? compiled : live.document, masked ?? buildGeometryKeepOperationV1(live.document, split.crop, split.straighten));
    if (plan.kind === 'no-op') return null;
    // Dissolve lays its speckle out from the frame's edges too, on any layer.
    if (plan.kind !== 'planned') return refusal;
    if (admittedTier === 'S4' && compiled.layers.some(layer => (!shownOnNewFrame || masked !== null || layer.hasMask)
      && (layer.visible && (layer.blendMode === 'dissolve' || layer.blendMode === 'legacy-dissolve')
      || layer.type !== 'raster' && layer.effects.some(effect => effect.enabled && !FRAME_FREE_EFFECTS.has(effect.type))))) return { ...refusal, laidOut: true };
    const { w, h } = plan.outputSize;
    return Math.max(w, h) <= (renderer.caps?.maxTextureSize ?? Infinity) && admitPredictedDocumentByteGrowth({
      beforeDocument: live.document, predictedAfterRetainedBytes: plan.predictedRetainedBytes, historyBytes: live.history.estimatedMemoryBytes,
      additionalCommandHistoryBytes: masked ? w * h * split.mappedGraph.regions.length : 0,
    }).admitted ? { code: 'planned' as const, plan, masked } : refusal;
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
  const areaLayerId = (region: CreativeAssignmentRegionV1, prefix: string) =>
    isAutomaticProduct(region) ? keptProductLayerIdV1(region.maskDigest) : createId(prefix);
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
        layerId: reusableLayer ? previous.layerId : region ? areaLayerId(region, 'cp-ordered-area') : createId('cp-ordered-adjustment'),
        effects: stage.operations.map(op => ({
          instanceId: op.instanceId,
          effectId: previous?.effects.find(effect => effect.instanceId === op.instanceId)?.effectId ?? createId('cp-effect'),
        })),
      };
    }) : undefined;
    const globals = graph.operations.filter(op => op.scope.kind === 'whole-photo');
    const regions = graph.regions.filter(r => graph.operations.some(op => op.scope.kind === 'region' && op.scope.regionId === r.regionId));
    return idsInPlaceV1({ strategy: 'masked-adjustment-v1',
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
        return { regionId: region.regionId, layerId: retained?.acceptanceId === region.acceptanceId ? previous!.layerId : areaLayerId(region, 'cp-region-adjustment'),
          effects: graph.operations.filter(op => op.scope.kind === 'region' && op.scope.regionId === region.regionId)
            .map(op => ({ instanceId: op.instanceId, effectId: previous?.effects.find(e => e.instanceId === op.instanceId)?.effectId ?? createId('cp-local') })) };
      }) }, graph, keptLooks.looksIn(sourceDocument));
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
      let framedMasks: readonly FrameMaskRequestV1[] = [];
      // Ask draws a crop frame over the draft exactly when this is not null (`creativeAssignmentDraftCropFrameV1`).
      // Without one, a crop or turn is shown as Keep makes it: the ordered frame below, or the looks kept to areas cut
      // with the frame. With one, the whole photo is shown under the frame.
      const cropFrame = creativeAssignmentDraftCropFrameV1(c.draft.graph);
      const areaFrame = !c.frameEffectLayerId && cropFrame === null && (c.split.crop || c.split.straighten) ? localMaskedCrop(c.split) : null;
      if (c.split.crop && cropFrame === null && !c.frameEffectLayerId && !areaFrame) return refused('unsupported');
      const areaMasks = new Map<string, Readonly<{ width: number; height: number; alpha8: Uint8Array }>>();
      let patchLayer: ReturnType<typeof markRemovalLayer> | null = null;
      if (c.markRepair) {
        patchLayer = markRemovalLayer(c.markRepair.patch);
        preparedLayerIds.push(patchLayer.id);
        renderer.uploadPixelsToLayer(patchLayer.id, c.markRepair.patch.width, c.markRepair.patch.height, c.markRepair.pixels);
        const laid = layMarkRemovalUnderLooks(previewDocument, sourceDocument, patchLayer);
        if (!laid) return refused('unsupported');
        previewDocument = laid;
      }
      if (c.split.denoise) {
        const denoisedPreview = await prepareDenoisePreviewDocumentV1({
          compiledDocument: previewDocument,
          sourceDocument,
          renderer,
          denoisePermille: c.split.denoise.denoisePermille,
          deblur: c.split.denoise.deblur,
          signal,
          runDenoise: denoiseRunner.run,
          preparePreview: denoiseRunner.preparePreview,
          takeNativePixels: denoiseRunner.takePendingNative,
          sourceKey: `${source.revision}:${source.sourceDigest}`,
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
            transparentBackdrop: c.split.transparentBackdrop,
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
        const framed = installOrderedFrameEffectsV1(after, c.compiled.document, c.draft.graph, c.ids.globalEffects, c.frameEffectLayerId);
        // The masks of earlier looks the draft shows are cut onto the new frame as Keep cuts them, on copies the preview may own.
        const cut = plan.kind === 'planned' ? await cutLookMasksOnFrameV1(plan, framed, renderer) : null;
        if (!cut || !visitCurrent()) return refused(cut ? 'cancelled' : 'proof-unavailable');
        framedMasks = cut.masks;
        previewDocument = cut.rename(framed);
      } else if (areaFrame) {
        // Looks kept to areas, cropped or turned, show the photo Keep makes (`materializeForKeep`): framed anew, each
        // area's mask cut by the same code. A preview cannot place a mask on a layer it only enlarges.
        const plan = planDocumentGeometry(previewDocument, areaFrame);
        const after = plan.kind === 'planned' ? materializeDocumentGeometryPlan(plan, previewDocument) : null;
        if (!after) return refused('proof-unavailable');
        for (const mask of c.masks) {
          const cut = cutAreaMaskOnFrameV1(mask.alpha8, mask.region.width, mask.region.height, areaFrame, after.width, after.height);
          if (!cut) return refused('proof-unavailable');
          areaMasks.set(mask.region.regionId, { width: after.width, height: after.height, alpha8: cut });
        }
        previewDocument = after;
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
        const turned = areaMasks.get(r.regionId);
        if (turned) {
          // Canonical upper-left rows to the renderer's lower-left rows, as for any area's mask.
          const data = new Float32Array(turned.width * turned.height);
          for (let y = 0; y < turned.height; y += 1) for (let x = 0; x < turned.width; x += 1) data[y * turned.width + x] = turned.alpha8[(turned.height - 1 - y) * turned.width + x]! / 255;
          return [Object.freeze({ kind: 'mask' as const, layerId: r.targetLayerId, width: turned.width, height: turned.height, data })];
        }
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
      }).concat(framedMasks);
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
      const resourceWitnesses = c.compiled.resourcePlan.map(resource => {
        const turned = areaMasks.get(resource.regionId);
        return renderer.captureLayerResourceWitness(resource.targetLayerId, turned?.width ?? sourceDocument.width, turned?.height ?? sourceDocument.height);
      });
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
    commitIds: CreativeAssignmentNativeIdsV1,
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
    const refreshedMasks: typeof baselineMasks = [];
    for (const layer of published.layers) {
      if (!layer.hasMask) continue;
      const mask = renderer.resources.getMask(layer.id);
      if (!mask || mask.width !== layer.sourceSize.w || mask.height !== layer.sourceSize.h) return null;
      refreshedMasks.push({ id: layer.id, mask, generation: mask.storageMutationGeneration });
    }
    baselineMasks.splice(0, baselineMasks.length, ...refreshedMasks);
    for (const value of committedResources.values()) registry.release(value.handle);
    committedResources.clear();
    for (const retained of candidates.values()) if (retained !== c) release(retained);
    candidates.clear();
    markPatches.clear();
    masks.clear();
    subjectBackgroundRegions = [];
    subjectBackgroundCapability = undefined;
    epoch += 1;
    keptLooks.rebase(sourceDocument, creativePartnerDocumentWithoutSelectionV1(published), prior => keptLooksAfterV1({ prior, graph: c.split.mappedGraph, ids: commitIds,
      masks: [...c.masks, ...c.keepMasks ?? []], source: sourceDocument, automatic: isAutomaticProduct }));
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
    const keptTopology = creativeInitialSourceShapeIsEligibleV1(sourceDocument) ? null : classifyCreativePartnerExistingGraphV1(sourceDocument);
    if (!keptTopology) tier = 'S0';
    else if (keptTopology.code === 'topology-supported') {
      tier = keptTopology.tier === 'S2' && published.width * published.height > CREATIVE_MAX_SOURCE_PIXELS_V1
        && keptTopology.existingEffectCount === 0 && keptTopology.requiredMaskLayerIds.length === 0 && published.layers.length === 1 ? 'S1' : keptTopology.tier;
    }
    source = Object.freeze({
      ...source,
      sourceTier: tier,
      width: published.width,
      height: published.height,
      revision: published.revision,
      historyEpoch: source.historyEpoch + 1,
      sourceDigest: keptDigest,
    });
    denoiseRunner.setJpegRepairMode(false);
    denoiseRunner.clearPendingNative?.();
    return historyCommand;
  }

  // Keep, the native Keep and its ports are in `creativePartnerKeepCommits.ts`, in Ask's own chunk. They read the adapter through this object; what a Keep rebases is read and
  // written through its accessors.
  const keepAdapter: CreativePartnerAdapterKeepV1 = { compiler, claims, claimCandidates, current, absent, displayedCurrent, clear,
    localMaskedCrop, geometryKeepPlan, renderer, registry, block, readHistoryEnvironment, initialBridge: initial.bridge, storage, photoSeeThrough: singleLayerCutoutCandidate || ownMaskHides || cutoutOverHiddenPhoto,
    reviews, refinedMasks, keptTransparentBackdrop, ports, denoiseRunner, initialDocumentEpoch: initial.documentEpoch, initialContextGeneration,
    rebaseGeometryKeep, get sourceDocument() { return sourceDocument; }, get source() { return source; }, get recovery() { return recovery; },
    get committedResources() { return committedResources; },
    get pendingResources() { return pendingResources; }, set pendingResources(value) { pendingResources = value; },
    get pendingOwner() { return pendingOwner; }, set pendingOwner(value) { pendingOwner = value; },
    get original() { return original; }, get sourceModel() { return sourceModel; },
    onPublication(p, publication) {
      const c = claimCandidates.get(p)!;
      // Every Keep that published, a crop included: until told so, its History step refuses to be undone.
      if (pendingResources) for (const value of pendingResources.values()) value.onPublished();
      if (c.split.changesDocumentPixelsOrGeometry) {
        if (!rebaseGeometryKeep(c, publication.published, publication.historyAfter, p.review, c.proof?.nativeDigest ?? null, p.anchor, p.commitIds)) block();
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
  };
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
    floorShadow: FloorShadowParams | null = null,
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
    const freshCapability = issueSubjectBackgroundCapabilityV1(attempt, [region], () => floorShadow);
    let capability = freshCapability && subjectBackgroundCapability
      ? combineSubjectBackgroundCapabilitiesV1([subjectBackgroundCapability, freshCapability]) : freshCapability;
    if (!capability && freshCapability && prior.every(value => same(value.source, attempt.source))) {
      capability = issueSubjectBackgroundCapabilityV1(attempt, [...prior.slice(-7), region],
        value => value === region ? floorShadow : floorShadowOfRegionV1(subjectBackgroundCapability, value));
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
    async prepareMarkRemoval(attempt, target, signal, markedArea = null, earlier = null, joinsLooks = false) {
      if (!target.supported || attempt.origin !== 'local' || !anchorCurrent() || signal.aborted
        || !same(attempt.source, source)
        // Without a marked area one plain photo is searched for the mark. An area says where it is, and the patch, made
        // from the picture as it shows, goes on top of whatever layers and kept looks there are.
        || markedArea === null && (anchor.document.selection !== null || anchor.document.layers.length !== 1 || !(simpleSource || streamedSourceShape))) return 'unavailable';
      const expectedSource = source;
      const expectedDocument = anchor.document;
      const sample = await renderer.readCompositePixelsSrgbAsync(expectedDocument, signal);
      if (!sample || signal.aborted || !anchorCurrent() || source !== expectedSource) return 'unavailable';
      if (sample.width < 32 || sample.height < 32) return 'unavailable';
      // The marked area must cover the exact pixels the patch is built from.
      if (markedArea && markedArea.length !== sample.width * sample.height) return 'unavailable';
      const before = earlier === null ? null : markPatches.get(earlier)?.patch ?? null;
      if (earlier !== null && (!before || !markedArea)) return 'unavailable';
      // The worker keeps the pixels and the area it is handed; a fill needs the area once more.
      const areaToFill = before ? withEarlierRemoval(markedArea!, sample.width, before) : target.red || target.corner ? null : markedArea?.slice() ?? null;
      let patch = before ? null : await askPreparationWorkerClient.prepareMarkRemoval(
        { width: sample.width, height: sample.height, rgba: sample.data }, target, signal, markedArea,
      );
      if (patch === undefined || signal.aborted || !anchorCurrent() || source !== expectedSource) return 'unavailable';
      // A thing in the marked area that cannot be told from its ground: fill the area. Words that name a red mark or a
      // corner say what should be there, and it is not.
      const fills = patch === null && areaToFill !== null;
      if (fills) {
        const photo = await renderer.readCompositePixelsSrgbAsync(expectedDocument, signal);
        patch = photo && !signal.aborted ? await fillMarkedAreaV1(photo, areaToFill, signal, joinsLooks ? 'if-here' : 'ask') : null;
        if (signal.aborted || !anchorCurrent() || source !== expectedSource) return 'unavailable';
      }
      if (patch === null) return 'not-isolated';
      // Only the graph instance minted for this observation may use the patch. New observations
      // cannot replace the bytes owned by a displayed or retained draft.
      const instanceId = `owned-${attempt.intentRevision}-0`;
      if (markPatches.has(instanceId)) return 'unavailable';
      markPatches.set(instanceId, { source, patch });
      if (fills) noteAskAreaFill(attempt.assignmentId, instanceId);
      for (const [id] of markPatches) {
        // A step back in the draft shows the removal before this one again.
        if (id !== instanceId && id !== earlier && ![...candidates.values()].some(candidate => candidate.split.markRemoval?.instanceId === id)) markPatches.delete(id);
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
        if (maskHidesWork(split)) return refused('mask-hides-photo');
        if (split.markRemoval && (!markPatch || split.mappedGraph.operations.length !== draft.graph.operations.length - 1)) return refused('unsupported');
        if (split.layerFromArea && (draft.graph.operations.length !== 1 || draft.graph.protection !== null)) return refused('unsupported');
        const hasSubjectFrame = split.frameSubject !== null || split.floorShadow !== null;
        const subjectFrameContext = hasSubjectFrame ? ports.resolveSubjectFrameContext?.(draft.graph) ?? null : null;
        // A new layer from the area reads only the bottom photo layer, so a layered source (a kept transparent
        // background) may lift from it. A crop or a straighten is the editor's own document geometry, which carries every
        // layer and mask along or refuses (`geometryKeepPlan`). A removal only adds its patch on top (`prepareMarkRemoval`
        // says when it may). Every other destructive edit still refuses S4.
        if (split.changesDocumentPixelsOrGeometry && (attempt.origin !== 'local' || refusesLayeredPhoto(split) || draft.graph.protection !== null
          || ((split.crop !== null || split.straighten !== null) && split.mappedGraph.regions.length > 0 && !localMaskedCrop(split))
          || (hasSubjectFrame && (!subjectFrameContext || productEditBlock(split) !== null))
          || (split.denoise !== null && (split.crop !== null || split.straighten !== null)))) {
          return refused('unsupported');
        }
        const nativeIds = ids(split.mappedGraph, false);
        const documentUnitInstanceIds = unitIds(split.mappedGraph, attempt.origin);
        const compiled = compiler.compile({ sourceDocument, anchorDocument: anchor.document, graph: split.mappedGraph, ownedIds: nativeIds, regions: split.mappedGraph.regions, subjectBackgroundCapability, attemptOrigin: attempt.origin, documentUnitInstanceIds });
        if (compiled.code !== 'compiled') return compiled;
        const shownOnNewFrame = orderedCreativeAssignmentFrameV1(draft.graph);
        const keepPlan = geometryKeepPlan(split, compiled.document, anchor, shownOnNewFrame);
        // Only a frame-anchored look laid out again around a turned see-through background gets the plain reason.
        const hidden = turnHidesBackdrop(split) && split.mappedGraph.operations.some(look => FRAME_ANCHORED_KINDS.has(look.kind));
        if (keepPlan?.code === 'refused') return refused(hidden && 'laidOut' in keepPlan ? 'turn-hides-backdrop' : keepPlan.reason);
        // A preview on the new frame cannot show the turned backdrop, so this stays refused as the full layer check refused it.
        if (keepPlan && hidden && shownOnNewFrame && admittedTier === 'S4') return refused('turn-hides-backdrop');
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
      dismissPreview() { dropAudition(); if (!pendingResources) { denoiseRunner.setJpegRepairMode(false); denoiseRunner.clearPendingNative?.(); } return !active || clear(active); },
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
        if (compiled.code !== 'compiled' || keptLookModelV1(compiled.document) !== keptLookModelV1(environment.document) || !isCurrent()) return refused('ownership-changed');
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
        if (compiled.code !== 'compiled' || keptLookModelV1(compiled.document) !== keptLookModelV1(held.environment.document)) return refused('ownership-changed');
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
      if (maskHidesWork(split)) return refused('mask-hides-photo');
      if (split.markRemoval && (!resolveMarkPatch(split.markRemoval) || split.mappedGraph.operations.length !== draft.graph.operations.length - 1)) return refused('unsupported');
      if (split.layerFromArea && (draft.graph.operations.length !== 1 || draft.graph.protection !== null)) return refused('unsupported');
      const hasSubjectFrame = split.frameSubject !== null || split.floorShadow !== null;
      if (split.changesDocumentPixelsOrGeometry && (attempt.origin !== 'local' || refusesLayeredPhoto(split) || draft.graph.protection !== null
        || ((split.crop !== null || split.straighten !== null) && split.mappedGraph.regions.length > 0 && !localMaskedCrop(split))
        || (hasSubjectFrame && (productEditBlock(split) !== null || !ports.resolveSubjectFrameContext?.(draft.graph)))
        || (split.denoise !== null && (split.crop !== null || split.straighten !== null)))) {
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
      const admittedTargets: readonly DraftScopeRegionTargetV1[] = ['subject', 'background', 'face', 'hair', 'sky', 'non-sky', 'non-face', 'left', 'right', 'top', 'bottom'];
      if (!admittedTargets.includes(input.target)) return refused('invalid-input');
      if (!input.within) {
        const adopted = await adoptSourceBoundLocalRegion(input.attempt, input.alpha8, 'local-match', input.forKeep, signal, input.precomputed, input.floorShadow);
        if (input.automatic && adopted.code === 'accepted') automaticProducts.add(adopted.region.acceptanceId);
        return adopted;
      }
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
    maskHidesPhoto: ownMaskHides,
    productEditBlock: graph => productEditBlock(splitCreativeAssignmentGraphV1(graph)),
    frameNeedsRequestOrder(graph) {
      const split = splitCreativeAssignmentGraphV1(graph), looks = split.mappedGraph.operations;
      if (!split.crop && !split.straighten || turnHidesBackdrop(split) || looks.some(look => look.scope.kind === 'region')) return false;
      return admittedTier === 'S4' && looks.some(look => FRAME_ANCHORED_KINDS.has(look.kind));
    },
    frameCarriesProductLook(graph) {
      const split = splitCreativeAssignmentGraphV1(graph), looks = split.mappedGraph.operations;
      return looks.length > 0 && looks.length + Number(split.crop !== null) + Number(split.straighten !== null) === graph.operations.length
        && looks.every(look => !FRAME_ANCHORED_KINDS.has(look.kind) && (graph.regions.length === 0 || look.scope.kind === 'region'))
        && frameOverSource(split) !== null;
    },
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
    readKeptLooks: () => keptLooks.looksIn(sourceDocument),
    keptLookFits: (look, graph, at) => keptLookFitsV1(look, graph, at, anchor.document.selection !== null, isAutomaticProduct),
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
      // Keep-only code (this Keep, the native Keep and its ports) is evaluated here, from Ask's own chunk, before
      // the review is consumed or anything claimed, released or written. A failed load refuses with the draft and
      // document untouched, and drops this review's ticket and claim as any refused Keep does.
      let keepCommits: typeof import('./creativePartnerKeepCommits');
      try { keepCommits = await import('./creativePartnerKeepCommits'); }
      catch {
        const ticket = reviews.get(review); reviews.delete(review); if (ticket) claims.delete(ticket.token);
        return { code: 'refused', reviewId: review.reviewId, reason: 'publication-refused' };
      }
      return keepCommits.keepCreativePartnerCandidateV1(keepAdapter, review, signal);
    },
    // ── 7. Preview Cleanup ───────────────────────────────────────────────────

    dismissPreview() { dropAudition(); if (!pendingResources) { denoiseRunner.setJpegRepairMode(false); denoiseRunner.clearPendingNative?.(); } return !active || clear(active); },
    hasDetectedJpegGrid: () => denoiseRunner.hasDetectedJpegGrid(),
    setJpegRepairMode: (activeMode) => denoiseRunner.setJpegRepairMode(activeMode),
    async measureJpegRepair(signal) {
      if (!denoiseRunner.measureNative || signal.aborted || !anchorCurrent()) return null;
      const baseLayer = sourceDocument.layers[0];
      if (!baseLayer || baseLayer.type !== 'raster') return null;
      const key = `${source.revision}:${source.sourceDigest}`;
      const cached = denoiseRunner.peekMeasuredJpeg?.(key);
      if (cached !== null && cached !== undefined) return cached;
      const nativePixels = typeof renderer.readLayerPixelsSrgbAsync === 'function'
        ? await renderer.readLayerPixelsSrgbAsync(baseLayer, signal)
        : typeof renderer.readLayerPixelsSrgb === 'function'
          ? renderer.readLayerPixelsSrgb(baseLayer)
          : null;
      if (!nativePixels || signal.aborted || !anchorCurrent()) return null;
      if (nativePixels.width < 16 || nativePixels.height < 16 || nativePixels.data.length !== nativePixels.width * nativePixels.height * 4) {
        return null;
      }
      return denoiseRunner.measureNative({
        sourceKey: key,
        nativePixels: nativePixels.data,
        nativeWidth: nativePixels.width,
        nativeHeight: nativePixels.height,
        signal,
        transferOwned: true,
      });
    },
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
