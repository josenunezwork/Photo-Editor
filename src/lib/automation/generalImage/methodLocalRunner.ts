import { cornerGraphicRendered } from '@/lib/marketplace/cornerGraphic';
import { supportReachLimits, traceAlphaBaseSupports } from '@/lib/selection/groundedContactShadow';
import { canonicalStableJson as stableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Bytes, sha256Text } from '@/lib/automation/core/digest';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { brandMarkAnchorBox, brandMarkInkCorners, brandMarkInkLayer, brandMarkStampLayer, fitBrandMarkToSlot,
  prepareBrandMark, retainedBrandMarkBox, type BrandMarkPlacementKind } from './logoPlacement';
import { checkSourceCornerZonesEmpty, detectEdgeTextOrMarks, findRenderedDetachedIslands, matchReplacementMarkOnSource, type ReplacementMarkMatchInput } from '@/lib/marketplace/brandMarks';
import { cutoutBorderStatistics } from '@/lib/marketplace/cutoutDetails';
import { outlineAnswer, type OutlineAnswer, type OutlinePlace } from '@/lib/marketplace/outlineFromPhoto';
import { dropOutlineSpecks } from '@/lib/marketplace/outlineSpecks';
import { alphaBoundingBox, type LayoutTransform } from '@/lib/marketplace/layout';
import type { Rect, Size } from '@/lib/marketplace/types';
import { frameSubjectOnBackground, measureBackdropAtEdge, parseHexBackgroundColor, wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import { measureProductToneSample, toneAdjustmentToShaderControls } from '@/lib/marketplace/toneMatch';
import { mapCreativeAssignmentTreatmentV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { STUDIO_GLASS_MAX_BACKGROUND_RESIDUAL } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutQuality';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { parseStoredGeneralImageMethodDefinition, digestGeneralImageMethodDefinition } from './methodProtocol';
import { verifyMethodCapabilityBindingDigests } from './methodRecipeProtocol';
import { matchesLegacyLocalMethodCatalog } from './methodLocalCatalog';
import { computeInstalledCapabilityRuntimeDigest, localMethodCatalogForArtifact, SUPPORTED_METHOD_CAPABILITY_STD_REVISIONS } from './methodLocalCompatibility';
import { INTERNAL_METHOD_ERROR, reportBrowserMethodError } from './methodInvocation';
import {
  GENERAL_IMAGE_METHOD_MARK_LIMITS,
  isMethodCapabilityBindingEnabled,
  KEEP_SIZE_MIN_FILL,
  type GeneralImageMethodCapabilityBinding,
  type GeneralImageMethodCapabilityOutputKind,
  type GeneralImageMethodNumberBinding,
  type GeneralImageMethodProjectReferenceTone,
  type GeneralImageMethodRecipeCheck,
} from './methodRecipeTypes';
import type { CapabilityDefinition, CapabilitySelfTest, CapabilityValidatedResult } from './capability/capabilityProtocol';
import type { CapabilitySandboxFactory, CapabilitySandboxSession } from './capability/capabilityProof';
import type { RoleProgram } from './roleProgramTypes';
import { measureCornerMarkResidual, type CataloguePlacedMarkMeasurement } from './catalogueSetSummary';
import type { LayerProgram, PartAtlas, Raster as ProgramRaster, RgbCrop } from './layerProgramTypes';
import {
  buildLocalMethodMarkEvidence, LOCAL_METHOD_LOGO_CONTRAST_FLOOR, measureReplacementLogoVisibility,
  type BrandMarkSet, type ReplacementLogoVisibilityAdvisory,
} from './methodBrandMarks';
import {
  admittedMatteConfidence,
  analyzeLocalMethodPhotoMarks,
  applyCapabilityExclusionMask,
  applyCapabilityExclusionToMarkOutcome,
  assessCapabilitySubjectMatte,
  CAPABILITY_MAX_PRODUCT_SET_PIECES,
  CAPABILITY_SUBJECT_ROUTE,
  clearMarkFromAlpha,
  consolidateCapabilitySubjectMatte,
  deriveClassicalSubject,
  deriveLocalSubjectEvidence,
  estimateStudioSweepField,
  judgeGivenBackPlates,
  outlineWasSeen,
  PERSON_OUTLINE_ROUTE,
  localMethodWorkingSource,
  methodRequiresSubject,
  resampleAlphaArea,
  resampleSubjectExcludedMasks,
  setsAsideCornerMarks,
  STUDIO_GLASS_SUBJECT_ROUTE,
  validateLocalMethodMarkEvidence,
  type CapabilityExclusionMaskOutcome,
  type LocalMethodMarkEvidence,
  type LocalMethodMarkNotCheckedReason,
  type LocalSubjectEvidence,
  type PreparedClassicalReader,
  type LocalMethodPhotoAnalysis,
  type LocalSubjectExcludedMask,
  type ValidatedLocalMethodMark,
} from './methodLocalSubject';
import {
  alignApprovedBaseline,
  isLocalMethodMarginAdjusted,
  keepSizeMeetsMinimumFill,
  localMethodClippedEdges,
  measureLocalMethodLogoClearance,
  measureLocalMethodPlacement,
  measureProductContactY,
  measureProjectedLogoClearance,
  METHOD_CLIPPED_CONTACT,
  overlapsMarkClearance,
  planLocalMethodLayout,
  validBaselineFraction,
  type BaselineEvidence,
  type LocalMethodFramingOptions,
  type LocalMethodLogoClearance,
} from './methodLocalFraming';
import { cutoutDraftPixels, isSourceAlphaMatte, localMethodPixelOptions, renderLocalBackground } from './methodLocalPixels';
import { productBesideNativeShadow } from './methodLocalCastShadow';
import { applyOperationsPreviewRgba } from './methodLocalOperations';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Saved Look Inputs, Plans, and Receipts — Source evidence, reference tone, proof payloads, and run results.
//   2. Brand-Mark Evidence and Rendering — Retained and replacement marks, placement clearance, and preview compositing.
//   3. Editable Look Rendering — Grounding atlas, editable layer program, tone, and contact-shadow rendering.
//   4. Deferred Review and Raster Checks — Bounded review frames and completion of raster checks at application size.
//   5. Capability Binding — Reconstructs capability definitions and verifies their saved source digests.
//   6. Local Look Execution — Runs the recipe against measured source evidence and returns its result and receipt.
// Search for "── N." to jump. Readers that parse this file as text: methodLocalCatalog.test.ts.

// ── 1. Saved Look Inputs, Plans, and Receipts ──────────────────────────────────
const canonicalStableJson = (value: unknown) => stableJson(value, { maxDepth: 24, maxNodes: 12000, maxStringCodeUnits: 150000, maxUtf8Bytes: 200000 });

export interface LocalMethodSource {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly identity: string;
  readonly revision: string;
  readonly decoder: string;
  readonly orientation: number;
  readonly profile: 'srgb';
  readonly originalProfile?: string;
  readonly originalByteDigest?: string;
  readonly originalByteLength?: number;
  evidence?: {
    readonly width: number;
    readonly height: number;
    readonly pixelDigest: string;
    readonly alpha?: Uint8Array;
    readonly confidence?: number;
    readonly refusalReason?: string;
    /** Which local route produced the supplied matte, recorded in the receipt; defaults to `admitted-matte`. */
    readonly route?: string;
    /**
     * Person/animal exclusion masks from local SAM (`[]` means SAM ran and found none; `undefined`
     * means no person/animal detector ran). Forwarded to `post-subject` `subject-mask` admission.
     */
    readonly excludedMasks?: readonly LocalSubjectExcludedMask[];
    /** The matte holds only with given-back plates. Evidence is kept across backgrounds, so the run judges this against its own. */
    readonly platesGivenBack?: true;
    /** Specks of compression noise cleared from the matte, for the receipt. */
    readonly noiseCleared?: number;
    /** The outline check of this matte on the Look's background, when it was made to choose the matte. */
    readonly outline?: OutlineAnswer;
    /** Where a person who showed the outline was asked to look and kept it: the last check of the edge takes their word there. */
    readonly places?: readonly OutlinePlace[];
    /** Structured attribution when a capability step refused during `resolveMethodSubject`. */
    readonly failedCapability?: LocalMethodFailedCapability;
  };
  toneEvidence?: {
    readonly width: number;
    readonly height: number;
    readonly pixelDigest: string;
    readonly kind: 'same-product' | 'neutral-reference';
    readonly profileDigest: string;
  };
  markEvidence?: LocalMethodMarkEvidence;
}
export interface LocalMethodLogoLayer {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly box: Rect;
}
export interface LocalProjectReferenceTone {
  readonly profileDigest: string;
  readonly tone: GeneralImageMethodProjectReferenceTone;
}

/** Freeze a lighting target using the same subject and sweep measurements the runner makes on each photo. */
export async function measureLocalProjectReferenceTone(photoId: string, source: LocalMethodSource,
  markSet?: BrandMarkSet | null): Promise<LocalProjectReferenceTone | null> {
  const { width, height, rgba } = source;
  if (source.profile !== 'srgb' || !Number.isSafeInteger(width) || !Number.isSafeInteger(height)
    || width < 1 || height < 1 || rgba.length !== width * height * 4) return null;
  const digest = sha256Bytes(rgba);
  let measurementPixels = rgba;
  if (markSet?.templates.length) {
    const pixelDigest = await digest;
    const markEvidence = await buildLocalMethodMarkEvidence(source, markSet, pixelDigest);
    const checked = validateLocalMethodMarkEvidence(source, pixelDigest, markEvidence);
    if (checked.ok && checked.mark?.cleanedRgba) measurementPixels = checked.mark.cleanedRgba;
  }
  const { evidence, working } = deriveClassicalSubject({ width, height, rgba: measurementPixels }, true);
  if (!evidence.alpha) return null;
  const { subjectLuminance, neutralPoint, neutralSource } = measureProductToneSample({
    id: photoId, width, height, rgba: measurementPixels, subjectAlpha: evidence.alpha, sweep: estimateStudioSweepField(working),
  });
  if (subjectLuminance === null) return null;
  const max = Math.max(...neutralPoint);
  const tone: GeneralImageMethodProjectReferenceTone = {
    mode: 'reference', evidence: 'project-photo', photoId, luminance: subjectLuminance,
    linearRgb: neutralSource === 'identity' ? null : [neutralPoint[0] / max, neutralPoint[1] / max, neutralPoint[2] / max],
  };
  const profileDigest = await sha256Text(canonicalStableJson({ tone, width, height, pixelDigest: await digest }));
  return { profileDigest, tone };
}

export interface LocalMethodCandidate {
  readonly source: LocalMethodSource;
  readonly width: number;
  readonly height: number;
  readonly mask: Uint8Array;
  readonly transform: LayoutTransform;
  readonly background: readonly [number, number, number] | null;
  readonly shadow: 'keep' | 'none' | 'add';
  /** The shadow drawn in this picture, on the output grid. A retained one stored without `shadowOnOutput` is on the source grid. */
  readonly shadowAlpha: Uint8Array | null;
  readonly shadowOnOutput?: true;
  readonly effects: readonly AdjustmentNode[];
  readonly logo?: LocalMethodLogoLayer;
  /** Derived inspection pixels only; the editable candidate always retains source, mask, transform and nodes. */
  readonly preview: { readonly width: number; readonly height: number; readonly rgba: Uint8Array };
  /** Full-frame inspection still has to pass before a review draft can be published. */
  readonly deferredRaster?: LocalMethodDeferredRaster;
}

export const LOCAL_METHOD_REVIEW_EDGE = 640;
export const LOCAL_METHOD_DEFERRED_CHECK = 'full-size-check-at-keep';

export interface LocalMethodDeferredRaster {
  readonly removedMarkCorner?: ValidatedLocalMethodMark['corner'];
  /** The Look removes logos (or is the release's retry of one), so a corner badge still drawn in the frame holds the photo. */
  readonly logosRemoved?: true;
  readonly cleanedRgba?: Uint8Array;
  readonly margin: number;
  readonly clippedEdges?: ReturnType<typeof localMethodClippedEdges>;
  readonly framingOptions?: LocalMethodFramingOptions;
  readonly requiresSubject: boolean;
  readonly maxMainPieces: number;
}
export interface LocalMethodCheckResult {
  readonly metric: GeneralImageMethodRecipeCheck['metric'];
  readonly required: boolean;
  readonly status: 'pass' | 'fail' | 'unavailable';
  readonly value: number | null;
  readonly reason: string | null;
}
export interface LocalMethodDerivedSummary {
  readonly transform: LayoutTransform;
  readonly operations: readonly CreativeAssignmentOperationValueV1[];
  readonly enlargement: number;
  readonly marginAdjusted: boolean;
  readonly effectiveMargin?: number;
  readonly marginTextLeftOut?: true;
  readonly markAction: 'kept' | 'removed' | 'replaced' | 'not-checked' | 'none';
  readonly markNotCheckedReason?: LocalMethodMarkNotCheckedReason;
  readonly logoClearance?: { readonly native: LocalMethodLogoClearance; readonly review?: LocalMethodLogoClearance };
}
export function localMethodPlanPayload(input: {
  readonly methodDigest: string | null;
  readonly invocationDigest: string | null;
  readonly pixelDigest: string | null;
  readonly maskDigest: string | undefined;
  readonly transform: LayoutTransform;
  readonly background: readonly [number, number, number] | null;
  readonly shadow: 'keep' | 'none' | 'add';
  readonly effects: readonly AdjustmentNode[];
  readonly derived: Pick<LocalMethodDerivedSummary, 'enlargement' | 'marginAdjusted' | 'effectiveMargin' | 'marginTextLeftOut' | 'markAction' | 'markNotCheckedReason' | 'logoClearance'>;
  readonly logo?: { readonly width: number; readonly height: number; readonly box: Rect; readonly rgbaDigest: string };
}) {
  const { derived, logo, ...base } = input;
  return {
    ...base,
    enlargement: derived.enlargement,
    marginAdjusted: derived.marginAdjusted,
    ...(derived.effectiveMargin !== undefined ? { effectiveMargin: derived.effectiveMargin } : {}),
    ...(derived.marginTextLeftOut ? { marginTextLeftOut: true as const } : {}),
    markAction: derived.markAction,
    ...(derived.markNotCheckedReason !== undefined ? { markNotCheckedReason: derived.markNotCheckedReason } : {}),
    ...(derived.logoClearance ? { logoClearance: derived.logoClearance.native } : {}),
    ...(logo ? { logo } : {}),
  };
}
export interface LocalMethodCapabilitySessionHandle {
  readonly session: CapabilitySandboxSession;
  readonly setSummary?: Uint8Array;
}
export interface LocalMethodRunOptions {
  readonly roleProgram?: RoleProgram;
  /** Caller-approved line measured from the top of the canvas for this comparable view. */
  readonly baseline?: number;
  readonly onProgramRendered?: (program: LayerProgram, placement?: CataloguePlacedMarkMeasurement) => void;
  readonly photoAnalysis?: LocalMethodPhotoAnalysis;
  readonly readClassical?: PreparedClassicalReader;
  /** Pre-opened sandbox sessions keyed by `binding.capabilityId`; caller owns lifecycle. */
  readonly capabilitySessions?: ReadonlyMap<string, LocalMethodCapabilitySessionHandle>;
  /** Optional sandbox opener used when no pre-opened session was supplied; opened sessions close in `finally`. */
  readonly openCapabilitySandbox?: CapabilitySandboxFactory;
  /** Optional runtime digest override for staleness checks in tests. */
  readonly expectedCapabilityRuntimeDigest?: string;
  /** This keep-logo run is the catalogue's release retry of a remove Look, so corner marks are still set aside. */
  readonly releaseRetryOfRemoveLook?: boolean;
  /**
   * The caller guarantees `input.rgba` is not shared and is not written until the run settles, so the run reads it in
   * place instead of snapshotting it (one source-sized copy less). Only a caller that decoded the buffer itself and
   * holds the sole reference may set it (the CLI's `prepareCatalogueMethod`); an open document never does.
   */
  readonly sourceOwned?: boolean;
}
export interface LocalMethodCapabilityVerdictRecord {
  readonly capabilityId: string;
  readonly name: string;
  readonly pass: boolean;
  readonly reasonCode: number;
  readonly reasonText: string;
}
export interface LocalMethodAppliedCapability {
  readonly capabilityId: string;
  readonly name: string;
  readonly outputKind: GeneralImageMethodCapabilityOutputKind;
  /** True when an exclusion-mask erased >0 pixels, a subject-mask supplied the cutout, or a pre-check ran. */
  readonly acted: boolean;
}
export interface LocalMethodFailedCapability {
  readonly capabilityId: string;
  readonly name: string;
  readonly outputKind: GeneralImageMethodCapabilityOutputKind;
  /** Exact refusal token/code recorded for the holding step. */
  readonly code: string;
  /** Closed-table reason code (`1..15`) and plain sentence when `outputKind === 'verdict'`. */
  readonly reasonCode?: number;
  readonly reasonText?: string;
  /** Measured values and expected pass band when `outputKind === 'measurement'` failed its pass band. */
  readonly measuredValues?: readonly number[];
  readonly expectedMin?: readonly number[];
  readonly expectedMax?: readonly number[];
}
/** Subject routes whose matte this device's classical cutout produced: the only ones the speck step edits. */
const OUTLINE_SPECK_ROUTES: ReadonlySet<string> = new Set(['plain-background', 'contrast', STUDIO_GLASS_SUBJECT_ROUTE]);
/** Subject routes whose cutout a run without subject evidence makes again from the photo. */
const PHOTO_CUTOUT_ROUTES: ReadonlySet<string> = new Set([...OUTLINE_SPECK_ROUTES, 'source-alpha']);
export interface LocalMethodReceipt {
  readonly logoRemoval?: { readonly cornerResidual: number };
  readonly methodDigest: string | null;
  readonly invocationDigest: string | null;
  readonly catalogDigest: string | null;
  readonly pixelDigest: string | null;
  readonly source: Omit<LocalMethodSource, 'rgba' | 'evidence' | 'toneEvidence' | 'markEvidence'>;
  readonly failures: readonly string[];
  readonly baseline?: BaselineEvidence;
  readonly checks: readonly LocalMethodCheckResult[];
  readonly subject?: Omit<LocalSubjectEvidence, 'alpha'>;
  readonly markNotCheckedReason?: LocalMethodMarkNotCheckedReason;
  /** Detached outline specks dropped from a one-product matte before framing (`dropOutlineSpecks`); absent when none. */
  readonly specksDropped?: number;
  /** The Look keeps the shadow, but what could be kept was torn, so the result has none. */
  readonly shadowLeftOut?: true;
  /** Recorded on `source-enlargement-required` refusals: true when the product fills at least `keepSizeMinFill` at native size. */
  readonly keepSizeEligible?: boolean;
  /** Recorded on `source-enlargement-required` refusals: the scale the framing needs and the most the Look allows. */
  readonly requiredEnlargement?: number;
  readonly enlargementLimit?: number;
  readonly derived?: LocalMethodDerivedSummary;
  readonly outputPixelDigest?: string;
  readonly maskDigest?: string;
  readonly logoDigest?: string;
  readonly replacementLogoVisibility?: ReplacementLogoVisibilityAdvisory;
  readonly planDigest?: string;
  readonly capabilityVerdicts?: readonly LocalMethodCapabilityVerdictRecord[];
  readonly capabilityMeasurements?: Readonly<Record<string, readonly number[]>>;
  readonly appliedCapabilities?: readonly LocalMethodAppliedCapability[];
  readonly failedCapability?: LocalMethodFailedCapability;
  readonly measurements?: {
    readonly sourceBounds: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
    readonly backgroundRgb: readonly number[] | null;
    readonly tone: ReturnType<typeof measureProductToneSample>;
  };
}
export type LocalMethodResult =
  | { readonly status: 'checks-passed'; readonly candidate: LocalMethodCandidate; readonly receipt: LocalMethodReceipt }
  | { readonly status: 'needs-check'; readonly draft?: LocalMethodCandidate; readonly receipt: LocalMethodReceipt };

export interface LocalMethodReviewDraft {
  readonly status: 'review-draft';
  readonly candidate: LocalMethodCandidate;
  readonly receipt: LocalMethodReceipt;
}

// ── 2. Brand-Mark Evidence and Rendering ───────────────────────────────────────
function cloneMarkEvidence(raw: LocalMethodMarkEvidence | undefined): LocalMethodMarkEvidence | undefined {
  if (raw === undefined || !raw || typeof raw !== 'object') return raw;
  const mark = raw.mark && typeof raw.mark === 'object'
    ? {
        ...raw.mark,
        templateBox: raw.mark.templateBox && typeof raw.mark.templateBox === 'object' ? { ...raw.mark.templateBox } : raw.mark.templateBox,
        templatePatchRgba: raw.mark.templatePatchRgba instanceof Uint8Array ? raw.mark.templatePatchRgba.slice() : raw.mark.templatePatchRgba,
        templatePatchInk: raw.mark.templatePatchInk instanceof Uint8Array ? raw.mark.templatePatchInk.slice() : raw.mark.templatePatchInk,
        box: raw.mark.box && typeof raw.mark.box === 'object' ? { ...raw.mark.box } : raw.mark.box,
        ink: raw.mark.ink instanceof Uint8Array ? raw.mark.ink.slice() : raw.mark.ink,
      }
    : raw.mark;
  const overlayText = raw.overlayText && typeof raw.overlayText === 'object'
    ? {
        ...raw.overlayText,
        ...(Array.isArray(raw.overlayText.kinds) ? { kinds: [...raw.overlayText.kinds] } : {}),
        ...(Array.isArray(raw.overlayText.boxes)
          ? { boxes: raw.overlayText.boxes.map(b => (b && typeof b === 'object' ? { ...b } : b)) }
          : {}),
      }
    : raw.overlayText;
  return { ...raw, ...(raw.mark !== undefined ? { mark } : {}), ...(raw.overlayText !== undefined ? { overlayText } : {}) };
}

function resampleStraightRgbaLinear(src: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array {
  if (sw === dw && sh === dh) return src.slice();
  const out = new Uint8Array(dw * dh * 4);
  const scaleX = sw / dw, scaleY = sh / dh;
  const supportX = Math.max(1, scaleX), supportY = Math.max(1, scaleY);
  for (let dy = 0; dy < dh; dy++) {
    const cy = (dy + 0.5) * scaleY - 0.5;
    const y0 = Math.max(0, Math.floor(cy - supportY)), y1 = Math.min(sh - 1, Math.ceil(cy + supportY));
    for (let dx = 0; dx < dw; dx++) {
      const cx = (dx + 0.5) * scaleX - 0.5;
      const x0 = Math.max(0, Math.floor(cx - supportX)), x1 = Math.min(sw - 1, Math.ceil(cx + supportX));
      let wSum = 0, pr = 0, pg = 0, pb = 0, pa = 0;
      for (let sy = y0; sy <= y1; sy++) {
        const wy = Math.max(0, 1 - Math.abs(sy - cy) / supportY);
        if (wy <= 0) continue;
        for (let sx = x0; sx <= x1; sx++) {
          const wx = Math.max(0, 1 - Math.abs(sx - cx) / supportX);
          const w = wx * wy;
          if (w <= 0) continue;
          const p = (sy * sw + sx) * 4;
          const a = src[p + 3]! / 255;
          wSum += w;
          pa += w * a;
          if (a > 0) {
            pr += w * a * srgbToLinearChannel(src[p]! / 255);
            pg += w * a * srgbToLinearChannel(src[p + 1]! / 255);
            pb += w * a * srgbToLinearChannel(src[p + 2]! / 255);
          }
        }
      }
      const outOffset = (dy * dw + dx) * 4;
      const alpha = wSum > 0 ? Math.max(0, Math.min(1, pa / wSum)) : 0;
      const aByte = Math.round(alpha * 255);
      if (aByte === 0 || pa <= 1e-7) continue;
      out[outOffset] = Math.round(linearToSrgbChannel(pr / pa) * 255);
      out[outOffset + 1] = Math.round(linearToSrgbChannel(pg / pa) * 255);
      out[outOffset + 2] = Math.round(linearToSrgbChannel(pb / pa) * 255);
      out[outOffset + 3] = aByte;
    }
  }
  return out;
}

function prepareMeasuredLogoLayer(
  decoded: ReplacementMarkMatchInput, mode: BrandMarkPlacementKind,
  source: LocalMethodSource, target: Size, oldMark: ValidatedLocalMethodMark | null,
  backdrop: readonly [number, number, number],
): LocalMethodLogoLayer | 'logo-aspect-mismatch' | null {
  const asset = prepareBrandMark({ ...decoded, data: decoded.rgba });
  if (!asset) return null;
  if (mode === 'canvas-anchor') {
    const box = brandMarkAnchorBox(target, asset, { ...decoded, kind: mode });
    if (!box || box.width < 4 || box.height < 4 || box.height > target.height * 0.25) return null;
    return { width: box.width, height: box.height, box, rgba: brandMarkStampLayer(asset, box, backdrop).data };
  }
  if (!oldMark?.onPlainBackground) return null;
  const box = retainedBrandMarkBox(oldMark.box, oldMark.corner, source, target);
  const corners = brandMarkInkCorners(oldMark.box, oldMark.ink);
  if (!box || !corners) return null;
  if (fitBrandMarkToSlot(asset, corners).kind === 'aspect-mismatch') return 'logo-aspect-mismatch';
  const layer = brandMarkInkLayer({ ...source, data: source.rgba }, asset, { grid: source, box: oldMark.box, ink: oldMark.ink, corners }, box);
  return layer ? { width: box.width, height: box.height, box, rgba: layer.data } : null;
}

function prepareReplacementLogoLayer(
  decoded: ReplacementMarkMatchInput,
  target: Size,
): LocalMethodLogoLayer | null {
  const placedWidth = Math.max(4, Math.round(target.width * decoded.size));
  const placedHeight = Math.max(4, Math.round(placedWidth * (decoded.height / decoded.width)));
  if (placedWidth > Math.round(target.width * 0.40) || placedHeight > Math.round(target.height * 0.25)) return null;
  const shortEdge = Math.min(target.width, target.height);
  const insetX = Math.round(shortEdge * decoded.insetX);
  const insetY = Math.round(shortEdge * decoded.insetY);
  const x = decoded.corner.endsWith('right') ? target.width - insetX - placedWidth : insetX;
  const y = decoded.corner.startsWith('bottom') ? target.height - insetY - placedHeight : insetY;
  if (x < 0 || y < 0 || x + placedWidth > target.width || y + placedHeight > target.height) return null;
  const rgba = resampleStraightRgbaLinear(decoded.rgba, decoded.width, decoded.height, placedWidth, placedHeight);
  let visiblePixels = 0;
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i]! >= 32) visiblePixels++;
  if (visiblePixels < 4) return null;
  return { width: placedWidth, height: placedHeight, rgba, box: { x, y, width: placedWidth, height: placedHeight } };
}

function keptMarkTargetBox(mark: ValidatedLocalMethodMark, source: Size, target: Size, scale: number): Rect | null {
  const { x, y } = mark.box;
  const width = Math.round(mark.box.width * scale);
  const height = Math.round(mark.box.height * scale);
  const insetX = Math.round((mark.corner.endsWith('right') ? source.width - (x + mark.box.width) : x) * scale);
  const insetY = Math.round((mark.corner.startsWith('bottom') ? source.height - (y + mark.box.height) : y) * scale);
  const placedX = mark.corner.endsWith('right') ? target.width - insetX - width : insetX;
  const placedY = mark.corner.startsWith('bottom') ? target.height - insetY - height : insetY;
  if ((scale < 1 && (width < 4 || height < 4)) || placedX < 0 || placedY < 0 || placedX + width > target.width || placedY + height > target.height
    || width > target.width * 0.45 || height > target.height * 0.30) {
    return null;
  }
  return { x: placedX, y: placedY, width, height };
}

function extractKeptLogoLayer(
  source: { readonly width: number; readonly height: number; readonly rgba: Uint8Array },
  mark: ValidatedLocalMethodMark,
  targetBox: Rect,
  background: readonly [number, number, number],
): LocalMethodLogoLayer {
  const { x: sx, y: sy, width: bw, height: bh } = mark.box;
  const total = bw * bh;
  const exterior = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0, tail = 0;
  const isNearFill = (lx: number, ly: number) => {
    const idx = ly * bw + lx;
    if (!mark.ink[idx]) return true;
    const p = ((sy + ly) * source.width + (sx + lx)) * 4;
    return Math.max(
      Math.abs(source.rgba[p]! - mark.fillRgb[0]),
      Math.abs(source.rgba[p + 1]! - mark.fillRgb[1]),
      Math.abs(source.rgba[p + 2]! - mark.fillRgb[2]),
    ) <= 3;
  };
  const seed = (lx: number, ly: number) => {
    const idx = ly * bw + lx;
    if (exterior[idx] || !isNearFill(lx, ly)) return;
    exterior[idx] = 1;
    queue[tail++] = idx;
  };
  for (let lx = 0; lx < bw; lx++) { seed(lx, 0); seed(lx, bh - 1); }
  for (let ly = 0; ly < bh; ly++) { seed(0, ly); seed(bw - 1, ly); }
  while (head < tail) {
    const cur = queue[head++]!;
    const lx = cur % bw, ly = (cur - lx) / bw;
    if (lx > 0) seed(lx - 1, ly);
    if (lx + 1 < bw) seed(lx + 1, ly);
    if (ly > 0) seed(lx, ly - 1);
    if (ly + 1 < bh) seed(lx, ly + 1);
  }
  const sameBackdrop = Math.max(
    Math.abs(background[0] - mark.fillRgb[0]),
    Math.abs(background[1] - mark.fillRgb[1]),
    Math.abs(background[2] - mark.fillRgb[2]),
  ) <= 6;
  const bgLin = [
    srgbToLinearChannel(mark.fillRgb[0] / 255),
    srgbToLinearChannel(mark.fillRgb[1] / 255),
    srgbToLinearChannel(mark.fillRgb[2] / 255),
  ] as const;
  const rgba = new Uint8Array(total * 4);
  for (let ly = 0; ly < bh; ly++) {
    for (let lx = 0; lx < bw; lx++) {
      const idx = ly * bw + lx;
      if (exterior[idx]) continue;
      const sp = ((sy + ly) * source.width + (sx + lx)) * 4;
      const dp = idx * 4;
      const r = source.rgba[sp]!, g = source.rgba[sp + 1]!, b = source.rgba[sp + 2]!;
      const touchesExterior = (lx > 0 && exterior[idx - 1] === 1) || (lx + 1 < bw && exterior[idx + 1] === 1)
        || (ly > 0 && exterior[idx - bw] === 1) || (ly + 1 < bh && exterior[idx + bw] === 1);
      const diff = Math.max(Math.abs(r - mark.fillRgb[0]), Math.abs(g - mark.fillRgb[1]), Math.abs(b - mark.fillRgb[2]));
      if (sameBackdrop || !touchesExterior || diff >= 48) {
        rgba[dp] = r; rgba[dp + 1] = g; rgba[dp + 2] = b; rgba[dp + 3] = 255;
        continue;
      }
      const alpha = Math.max(0.1, Math.min(1, diff / 48));
      const unmix = (byte: number, bg: number) =>
        Math.round(linearToSrgbChannel(Math.max(0, Math.min(1, (srgbToLinearChannel(byte / 255) - (1 - alpha) * bg) / alpha))) * 255);
      rgba[dp] = unmix(r, bgLin[0]);
      rgba[dp + 1] = unmix(g, bgLin[1]);
      rgba[dp + 2] = unmix(b, bgLin[2]);
      rgba[dp + 3] = Math.round(alpha * 255);
    }
  }
  const { width, height } = targetBox;
  return { width, height, box: targetBox,
    rgba: width === bw && height === bh ? rgba : resampleStraightRgbaLinear(rgba, bw, bh, width, height) };
}

function logoVisibleOnBackground(logo: LocalMethodLogoLayer, background: readonly [number, number, number]): boolean {
  const bgLin = [
    srgbToLinearChannel(background[0] / 255),
    srgbToLinearChannel(background[1] / 255),
    srgbToLinearChannel(background[2] / 255),
  ] as const;
  let active = 0, contrasting = 0;
  for (let i = 0; i < logo.rgba.length; i += 4) {
    const aByte = logo.rgba[i + 3]!;
    if (aByte < 64) continue;
    active++;
    const a = aByte / 255;
    let maxDiff = 0;
    for (let c = 0; c < 3; c++) {
      const comp = Math.round(linearToSrgbChannel(srgbToLinearChannel(logo.rgba[i + c]! / 255) * a + bgLin[c]! * (1 - a)) * 255);
      maxDiff = Math.max(maxDiff, Math.abs(comp - background[c]!));
    }
    if (maxDiff >= LOCAL_METHOD_LOGO_CONTRAST_FLOOR) contrasting++;
  }
  return active >= 4 && contrasting >= Math.max(4, Math.ceil(active * 0.10));
}

function nativeLogoClearanceForeground(source: LocalMethodSource, route: LocalSubjectEvidence['route'] | undefined) {
  const { width, height, rgba } = source;
  if (route === 'source-alpha') return (i: number) => rgba[i * 4 + 3]! > 0;
  if (route !== 'plain-background') return null;
  const border = cutoutBorderStatistics({ width, height, data: rgba });
  if (!border || border.sigma > 1e-6) return null;
  const [r, g, b] = Array.from(border.mean, Math.round);
  // A downsampled cutout can lose a cable. On a uniform backdrop only exact native background bytes prove empty space.
  return (i: number) => rgba[i * 4] !== r || rgba[i * 4 + 1] !== g || rgba[i * 4 + 2] !== b || rgba[i * 4 + 3] !== 255;
}

function renderedSubjectOverlapsLogo(renderedAlpha: Float32Array, renderedWidth: number, renderedHeight: number, logo: LocalMethodLogoLayer): boolean {
  const { x: bx, y: by, width: bw, height: bh } = logo.box;
  for (let ly = 0; ly < bh; ly++) {
    for (let lx = 0; lx < bw; lx++) {
      if (logo.rgba[(ly * bw + lx) * 4 + 3]! < 32) continue;
      for (let dy = -2; dy <= 2; dy++) {
        const py = by + ly + dy;
        if (py < 0 || py >= renderedHeight) continue;
        for (let dx = -2; dx <= 2; dx++) {
          const px = bx + lx + dx;
          if (px < 0 || px >= renderedWidth) continue;
          if (renderedAlpha[py * renderedWidth + px]! >= 0.05) return true;
        }
      }
    }
  }
  return false;
}

function compositeLogoOverPreview(previewRgba: Uint8Array, previewWidth: number, logo: LocalMethodLogoLayer): Uint8Array {
  const out = previewRgba.slice();
  const { x: bx, y: by, width: bw, height: bh } = logo.box;
  for (let ly = 0; ly < bh; ly++) {
    for (let lx = 0; lx < bw; lx++) {
      const sp = (ly * bw + lx) * 4;
      const aByte = logo.rgba[sp + 3]!;
      if (aByte === 0) continue;
      const dp = ((by + ly) * previewWidth + (bx + lx)) * 4;
      if (aByte === 255) {
        out[dp] = logo.rgba[sp]!;
        out[dp + 1] = logo.rgba[sp + 1]!;
        out[dp + 2] = logo.rgba[sp + 2]!;
        out[dp + 3] = 255;
        continue;
      }
      const a = aByte / 255;
      for (let c = 0; c < 3; c++) {
        const lin = srgbToLinearChannel(logo.rgba[sp + c]! / 255) * a + srgbToLinearChannel(out[dp + c]! / 255) * (1 - a);
        out[dp + c] = Math.round(linearToSrgbChannel(lin) * 255);
      }
      out[dp + 3] = 255;
    }
  }
  return out;
}

// ── 3. Editable Look Rendering ─────────────────────────────────────────────────
function methodProgramAtlas(width: number, height: number, masks: ReadonlyMap<string, Uint8Array>): PartAtlas {
  const size = { width, height };
  const parts = [...masks.keys()];
  return {
    workingSize: size, nativeSize: size,
    getMask(ref, _grid, roi) {
      const mask = masks.get('part' in ref ? ref.part : parts[ref.pick - 1] ?? '');
      if (!mask || !roi) return mask ?? null;
      const cropped = new Uint8Array(roi.width * roi.height);
      for (let y = 0; y < roi.height; y++) {
        const start = (roi.y + y) * width + roi.x;
        cropped.set(mask.subarray(start, start + roi.width), y * roi.width);
      }
      return cropped;
    },
    isReliable: ref => masks.has('part' in ref ? ref.part : parts[ref.pick - 1] ?? ''),
    listPicks: () => parts.map((_, index) => index + 1),
    listParts: () => parts,
  };
}

async function renderLocalMethodProgram(input: {
  readonly template: RoleProgram;
  readonly source: LocalMethodSource;
  readonly cleanSource: LocalMethodSource;
  readonly candidate: LocalMethodRasterCandidate;
  readonly rasterPlan: LocalMethodDeferredRaster;
  readonly sweep: ReturnType<typeof estimateStudioSweepField>;
  readonly toneLuts: ReturnType<typeof localMethodToneLuts>;
  readonly refractiveTrimap: boolean;
  readonly outlineFound: boolean;
  readonly framed: boolean;
  readonly anchored: boolean;
  readonly borderContact: number;
  readonly margin: number;
  readonly backgroundHex: string;
  readonly pixelDigest: string;
}): Promise<{ raster: Raster; inspection: RasterInspection; preview: Uint8Array; program: LayerProgram;
  placement?: CataloguePlacedMarkMeasurement }> {
  const { createLayerRenderCache, executeLayerProgram } = await import('./layerProgramRunner');
  const { compileRoleProgramToLayerProgram } = await import('./roleProgram');
  const { resolveMatte } = await import('./matteExpr');
  const { source, cleanSource, candidate, template } = input;
  if (!template.reframe || template.reframe.kind !== 'frame') throw new Error('Method program requires a frame.');
  const changedMask = new Uint8Array(cleanSource.rgba === source.rgba ? 0 : source.width * source.height);
  let cleaned = false;
  for (let i = 0; i < changedMask.length; i++) {
    const p = i * 4;
    if (source.rgba[p] !== cleanSource.rgba[p] || source.rgba[p + 1] !== cleanSource.rgba[p + 1]
      || source.rgba[p + 2] !== cleanSource.rgba[p + 2] || source.rgba[p + 3] !== cleanSource.rgba[p + 3]) {
      changedMask[i] = 255;
      cleaned = true;
    }
  }
  const masks = new Map<string, Uint8Array>([['subject', candidate.mask]]);
  if (cleaned) masks.set('method-clean', changedMask);
  // Role compilation binds names on the source grid; postAtlas supplies the actual output-grid slot.
  if (candidate.logo) masks.set('method-logo', candidate.mask);
  const atlas = methodProgramAtlas(source.width, source.height, masks);
  const boundTemplate: RoleProgram = {
    ...template,
    pre: cleaned ? [{ id: 'method-clean', kind: 'patch', intent: 'Prepare the admitted source.',
      where: { part: 'method-clean' }, source: { asset: 'method-clean', fit: 'contain' }, detail: 'none' }] : [],
    reframe: { ...template.reframe, width: candidate.width, height: candidate.height, subject: { role: 'subject' } },
    post: candidate.logo ? [{ id: 'method-logo', kind: 'patch', intent: 'Place the admitted brand mark.',
      where: { part: 'method-logo' }, source: { asset: 'method-logo', fit: 'contain' }, detail: 'none' }] : [],
  };
  const compiled = compileRoleProgramToLayerProgram(boundTemplate, { sourceSha256: input.pixelDigest, atlas, tier: 'browser-only' });
  if (compiled.missingRequiredRoles.length) throw new Error('Method program is missing an admitted role.');
  // A fixed place that could not be placed (including one in `protect`) never runs as no edit or no protection.
  if (compiled.boxHolds?.length) throw new Error('Method program has a fixed place that cannot be placed on this photo.');
  let raster: Raster | undefined;
  let inspection: RasterInspection | undefined;
  const programSource: ProgramRaster = { width: source.width, height: source.height, data: source.rgba };
  const result = await executeLayerProgram({
    program: compiled.program, atlas, cache: createLayerRenderCache(), target: 'native-keep',
    workingSource: programSource, resolveMatte,
    async executeReframe(current, reframe) {
      if (reframe.kind !== 'frame' || reframe.width !== candidate.width || reframe.height !== candidate.height
        || reframe.margin !== input.margin || !Array.isArray(reframe.padding)
        || reframe.padding.some((channel, index) => channel !== candidate.background[index])) {
        throw new Error('Method frame does not match its admitted binding.');
      }
      const currentSource = { ...cleanSource, rgba: current.data }, pixelOptions = localMethodPixelOptions(currentSource.rgba, candidate.mask, input.outlineFound);
      raster = measureLocalMethodRaster('prepare.render-candidate', () => input.anchored || candidate.shadow === 'add' && input.framed
        ? renderLocalMethodFrame(candidate, currentSource, input.sweep, input.toneLuts, input.refractiveTrimap, pixelOptions) : null)
        ?? await renderLocalBackground({ ...currentSource, subjectAlpha: candidate.mask, refractiveTrimap: input.refractiveTrimap,
          fill: { rgb: candidate.background, hex: input.backgroundHex, label: 'Local method', transparent: false, frameSubject: true,
            margin: input.margin, shadow: candidate.shadow === 'add' ? 'none' : candidate.shadow },
          hasFace: false, sourceBorderContact: input.borderContact, matteConfidence: 'high', sweep: input.sweep, toneLuts: input.toneLuts,
          targetSize: { width: candidate.width, height: candidate.height }, transform: candidate.transform,
          filterStudioShadowStrokes: true, ...pixelOptions, includeResampledSource: false });
      inspection = inspectLocalMethodRaster(raster, input.rasterPlan, candidate, currentSource, input.sweep);
      compositeLocalContactShadow(raster, candidate.background);
      return { raster: { width: raster.width, height: raster.height, data: raster.rgba }, frame: null };
    },
    postAtlas() {
      const outputMask = new Uint8Array(candidate.width * candidate.height);
      if (candidate.logo) {
        const { x, y, width, height } = candidate.logo.box;
        for (let row = y; row < y + height; row++) outputMask.fill(255, row * candidate.width + x, row * candidate.width + x + width);
      }
      return methodProgramAtlas(candidate.width, candidate.height, new Map([['method-logo', outputMask]]));
    },
    async runSource(programSource, crop: RgbCrop) {
      if (!('asset' in programSource)) throw new Error('Unsupported local method source.');
      if (programSource.asset === 'method-logo' && candidate.logo) {
        if (inspection?.failure) return crop;
        return { ...crop, data: compositeLogoOverPreview(crop.data, crop.width, {
          ...candidate.logo, box: { ...candidate.logo.box, x: candidate.logo.box.x - crop.roi.x, y: candidate.logo.box.y - crop.roi.y },
        }) };
      }
      if (programSource.asset !== 'method-clean') throw new Error('Unknown local method source.');
      const data = new Uint8Array(crop.width * crop.height * 4);
      for (let y = 0; y < crop.height; y++) {
        const start = ((crop.roi.y + y) * source.width + crop.roi.x) * 4;
        data.set(cleanSource.rgba.subarray(start, start + crop.width * 4), y * crop.width * 4);
      }
      return { ...crop, data };
    },
  });
  if (!raster || !inspection || result.aborted) throw new Error('Method program did not finish.');
  const placement = candidate.logo && result.postReframeRaster
    && result.retainedPatches.some(patch => patch.layerId === 'method-logo')
    ? { placedMarkBoxes: [candidate.logo.box], beforeMarkPlacement: result.postReframeRaster }
    : undefined;
  return { raster, inspection, preview: result.raster.data, program: compiled.program, placement };
}

type LocalMethodRasterCandidate = Omit<LocalMethodCandidate, 'preview' | 'shadowAlpha' | 'background'> & {
  readonly background: NonNullable<LocalMethodCandidate['background']>;
  /** A person showed the outline. */
  readonly shown?: true;
};
const shownBy = (route: string | undefined): { readonly shown?: true } => (route === PERSON_OUTLINE_ROUTE ? { shown: true } : {});
type Raster = Pick<ReturnType<typeof frameSubjectOnBackground>, 'width' | 'height' | 'rgba' | 'alpha'>
  & Partial<Pick<ReturnType<typeof frameSubjectOnBackground>, 'shadowFootprint' | 'keptShadowAlpha' | 'shadowStrokeDetected' | 'shadowLeftOut' | 'bodyAltered' | 'backdropAtEdge'>>
  & { readonly addedShadowAlpha?: Uint8Array | null };
type RasterInspection = ReturnType<typeof inspectLocalMethodRaster>;

export function projectedLocalMethodMarkCorner(box: Rect, transform: LayoutTransform, target: Size): ValidatedLocalMethodMark['corner'] {
  const x = (box.x + box.width / 2) * transform.scale + transform.translateX;
  const y = (box.y + box.height / 2) * transform.scale + transform.translateY;
  return `${y < target.height / 2 ? 'top' : 'bottom'}-${x < target.width / 2 ? 'left' : 'right'}`;
}

/** Inspect only the removed corner; rendered product and shadow coverage cannot be leftover logo ink. */
export function measureLocalMethodCornerResidual(raster: Raster, background: readonly [number, number, number],
  corner: ValidatedLocalMethodMark['corner']): number {
  const width = Math.min(raster.width, Math.max(4, Math.floor(raster.width * 0.07)));
  const height = Math.min(raster.height, Math.max(4, Math.floor(raster.height * 0.07)));
  const x0 = corner.endsWith('right') ? raster.width - width : 0;
  const y0 = corner.startsWith('bottom') ? raster.height - height : 0;
  const data = raster.rgba.slice();
  // The metric selects its own 7% patches. Cropping first would sample 7% of 7% and miss interior residue.
  for (const cy of [0, raster.height - height]) for (const cx of [0, raster.width - width]) {
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const index = (cy + y) * raster.width + cx + x;
      const selected = cx === x0 && cy === y0;
      const covered = raster.alpha[index]! > 0 || raster.shadowFootprint?.[index] || raster.addedShadowAlpha?.[index];
      if (!selected || covered) {
        for (let c = 0; c < 3; c++) data[index * 4 + c] = background[c]!;
        data[index * 4 + 3] = 255;
      }
    }
  }
  return measureCornerMarkResidual({ width: raster.width, height: raster.height, data }, background);
}

function measureLocalMethodRaster<T>(name: string, run: () => T): T {
  if (!import.meta.env.DEV) return run();
  const start = performance.now();
  try { return run(); }
  finally { performance.measure(`project-method:${name}`, { start, end: performance.now() }); }
}

function localMethodToneLuts(operations: LocalMethodDerivedSummary['operations']): [Uint8Array, Uint8Array, Uint8Array] | null {
  if (!operations.length) return null;
  const ramp = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i++) ramp.set([i, i, i, 255], i * 4);
  const mapped = applyOperationsPreviewRgba(ramp, 256, 1, operations);
  return [0, 1, 2].map(c => Uint8Array.from({ length: 256 }, (_, i) => mapped[i * 4 + c]!)) as [Uint8Array, Uint8Array, Uint8Array];
}

/**
 * The shadow under a product a person showed: its columns run into each other, so nothing under a small foot ends in a
 * straight line. Every other picture keeps the shadow it always had.
 */
function shownProductShadow(raster: Raster, candidate: LocalMethodRasterCandidate, source: Size): Uint8Array | null {
  if (!candidate.shown) return synthesizeLocalContactShadow(raster, candidate, source, raster);
  const { width, height, alpha } = raster, { top, bottom } = candidate.transform.placedBox;
  // Drawn under the product too, so that running together does not thin it at the product's edge.
  const shadow = synthesizeLocalContactShadow(raster, candidate, source, { ...raster, alpha: new Float32Array(alpha.length) });
  const reach = Math.max(1, Math.round((bottom - top) * SHADOW_RUN)), sums = new Float64Array(width + 1);
  for (let pass = 0; shadow && pass < 3; pass++) for (let y = Math.max(0, Math.floor(top)); y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) sums[x + 1] = sums[x]! + shadow[row + x]!;
    if (sums[width]) for (let x = 0; x < width; x++) shadow[row + x] = Math.round((sums[Math.min(width, x + reach + 1)]! - sums[Math.max(0, x - reach)]!) / (2 * reach + 1));
  }
  shadow?.forEach((_, i) => { if (alpha[i]! >= 1) shadow[i] = 0; });
  return shadow;
}
/** How far neighboring columns run into each other, as a share of the product's height. */
const SHADOW_RUN = 0.009;

/** A lower silhouette column can cast a shadow only if it reaches the contact band; `onto` is what the shadow is drawn on. */
function synthesizeLocalContactShadow(raster: Raster, candidate: LocalMethodRasterCandidate, source: Size, onto: Raster): Uint8Array | null {
  const { width, height, alpha } = raster;
  const { placedBox } = candidate.transform;
  const subjectHeight = placedBox.bottom - placedBox.top;
  const left = Math.max(0, Math.floor(placedBox.left));
  const right = Math.min(width, Math.ceil(placedBox.right));
  const bottom = Math.min(height - 1, Math.ceil(placedBox.bottom));
  const supports = traceAlphaBaseSupports(alpha, width, height);
  const grounded = new Set<number>();
  for (const [id, trace] of supports.byComponentId) if (trace.multiSupport) grounded.add(id);
  const sigma = Math.max(1.5, Math.min(72, subjectHeight * 0.015));
  // Every part that is not standing on separate feet keeps the contact scan it always had.
  const top = Math.max(0, bottom - Math.max(2, Math.ceil(subjectHeight * 0.04)));
  const feet = new Int32Array(width).fill(-1);
  for (let x = left; x < right; x++) {
    for (let y = bottom; y >= top; y--) {
      const i = y * width + x;
      if (alpha[i]! >= 0.5 && !grounded.has(supports.labels[i]!)) { feet[x] = y; break; }
    }
  }
  const shadow = castLocalContactShadow(onto, candidate, source, {
    feet, sideFloor: feet, reachLeft: null, reachRight: null, sigma,
    horizontalReach: Math.ceil(sigma * 3.2), horizontalSigma: sigma * 1.25, upReach: Math.floor(sigma), rampUp: false,
  });
  if (!grounded.size) return shadow;
  // Receding legs stand higher in the frame, so the search band is deep enough to reach the back pair.
  const legTop = Math.max(0, bottom - Math.max(2, Math.ceil(subjectHeight * 0.18)));
  const legFeet = new Int32Array(width).fill(-1);
  const sideFloor = new Int32Array(width).fill(-1);
  const reachLeft = new Float64Array(width), reachRight = new Float64Array(width);
  for (const id of grounded) {
    const segments = supports.byComponentId.get(id)!.segments;
    segments.forEach((segment, index) => {
      const limit = supportReachLimits(segments, index);
      for (let x = Math.max(left, segment.start); x < Math.min(right, segment.end); x++) {
        const y = segment.columns[x - segment.start]!;
        if (y < legTop || y > bottom || y <= legFeet[x]!) continue;
        legFeet[x] = y;
        sideFloor[x] = segment.bottom;
        reachLeft[x] = limit.left + (x - segment.start);
        reachRight[x] = limit.right + (segment.end - 1 - x);
      }
    });
  }
  const legShadow = castLocalContactShadow(onto, candidate, source, {
    feet: legFeet, sideFloor, reachLeft, reachRight, sigma,
    horizontalReach: Math.ceil(sigma * 0.65 * 3), horizontalSigma: sigma * 0.65, upReach: Math.min(3, Math.floor(sigma * 0.25)), rampUp: true,
  });
  if (!shadow || !legShadow) return shadow ?? legShadow;
  for (let i = 0; i < shadow.length; i++) if (legShadow[i]! > shadow[i]!) shadow[i] = legShadow[i]!;
  return shadow;
}

interface LocalContactCast {
  readonly feet: Int32Array;
  /** The floor beside a contact column, where the shadow spreads sideways along the ground. */
  readonly sideFloor: Int32Array;
  /** Largest sideways distance from a contact column toward each neighbour, or null for no limit. */
  readonly reachLeft: Float64Array | null;
  readonly reachRight: Float64Array | null;
  readonly sigma: number;
  readonly horizontalReach: number;
  readonly horizontalSigma: number;
  readonly upReach: number;
  readonly rampUp: boolean;
}

/**
 * True where the kept subject layer's bilinear mask reaches an output pixel the area-filtered preview may leave at
 * zero coverage. Background checks keep skipping only the shadow pixels that lie off this footprint.
 */
function touchesLocalSourceMask(mask: Uint8Array, { scale, translateX, translateY }: LayoutTransform, source: Size, x: number, y: number): boolean {
  const sourceX = (x + 0.5 - translateX) / scale, sourceY = (y + 0.5 - translateY) / scale;
  if (sourceX < 0 || sourceX >= source.width || sourceY < 0 || sourceY >= source.height) return false;
  const u = Math.max(0, Math.min(source.width - 1, sourceX - 0.5));
  const v = Math.max(0, Math.min(source.height - 1, sourceY - 0.5));
  const x0 = Math.floor(u), x1 = Math.ceil(u);
  const row0 = Math.floor(v) * source.width, row1 = Math.ceil(v) * source.width;
  return !!(mask[row0 + x0] || mask[row0 + x1] || mask[row1 + x0] || mask[row1 + x1]);
}

/** Fades a cast shadow to nothing at the frame over a band that scales with its blur, so it never stops dead at the edge. */
function localShadowFrameFade(x: number, y: number, width: number, height: number, band: number): number {
  const distance = Math.min(x, y, width - 1 - x, height - 1 - y);
  if (distance >= band) return 1;
  const t = Math.max(0, distance / band);
  return t * t * (3 - 2 * t);
}

/**
 * Casts shade under every pixel the product does not fully cover, its soft edge included, so the backdrop share of
 * that edge is darkened like the floor beside it instead of leaving a light line between product and shadow.
 */
export function castLocalContactShadow(
  { width, height, alpha }: Raster, candidate: LocalMethodRasterCandidate, source: Size, cast: LocalContactCast,
): Uint8Array | null {
  const { transform: { placedBox } } = candidate;
  const { feet, sideFloor, reachLeft, reachRight, sigma, horizontalReach, horizontalSigma, upReach, rampUp } = cast;
  const frameBand = Math.max(3, Math.ceil(sigma * 2));
  const left = Math.max(0, Math.floor(placedBox.left));
  const right = Math.min(width, Math.ceil(placedBox.right));
  const nearestRight = new Int32Array(width);
  let next = width + horizontalReach;
  for (let x = width - 1; x >= 0; x--) {
    if (feet[x]! >= 0) next = x;
    nearestRight[x] = next;
  }
  let preceding = -horizontalReach - 1;
  let shadow: Uint8Array | null = null;
  for (let x = Math.max(0, left - horizontalReach); x < Math.min(width, right + horizontalReach); x++) {
    if (feet[x]! >= 0) preceding = x;
    const next = nearestRight[x]!;
    const contact = x - preceding <= next - x ? preceding : next;
    const distance = Math.abs(x - contact);
    if (distance >= horizontalReach) continue;
    if (reachLeft && reachRight && distance > (x < contact ? reachLeft[contact]! : reachRight[contact]!)) continue;
    const floor = distance ? sideFloor[contact]! : feet[contact]!;
    const horizontalFalloff = Math.exp(-0.5 * (distance / horizontalSigma) ** 2);
    for (let y = Math.max(0, floor - upReach); y < Math.min(height, floor + Math.ceil(sigma * 2.7)); y++) {
      const i = y * width + x;
      // The kept stack puts the same plane under the subject layer, so shade under a soft edge shows only through its gaps.
      if (alpha[i]! >= 1) continue;
      const dy = (y - floor) / sigma;
      const climb = rampUp ? (y < floor ? Math.max(0, 1 + (y - floor) / Math.max(1, upReach)) : 1) : Math.min(1, 1 + dy);
      const fade = localShadowFrameFade(x, y, width, height, frameBand);
      const opacity = Math.round(66 * horizontalFalloff * Math.exp(-0.5 * dy * dy) * climb * fade);
      if (opacity > 0) {
        shadow ??= new Uint8Array(width * height);
        shadow[i] = opacity;
      }
    }
  }
  return shadow;
}

export function compositeLocalContactShadow({ rgba, alpha, addedShadowAlpha }: Raster, background: LocalMethodRasterCandidate['background']) {
  if (!addedShadowAlpha) return;
  // A black layer with this opacity multiplies the backdrop in linear light when the result is kept.
  const channels = background.map(value => Uint8Array.from({ length: 256 }, (_, opacity) =>
    Math.round(255 * linearToSrgbChannel(srgbToLinearChannel(value / 255) * (1 - opacity / 255)))));
  const backgroundLinear = background.map(value => srgbToLinearChannel(value / 255));
  for (let i = 0; i < addedShadowAlpha.length; i++) {
    const opacity = addedShadowAlpha[i]!, a = alpha[i]!;
    if (!opacity || a >= 1) continue;
    if (a <= 0) {
      for (let c = 0; c < 3; c++) rgba[i * 4 + c] = channels[c]![opacity]!;
      continue;
    }
    // The pixel is already a·product + (1 − a)·backdrop; the subject over the darkened backdrop only loses backdrop share.
    for (let c = 0; c < 3; c++) {
      const p = i * 4 + c, shade = backgroundLinear[c]! * (1 - a) * (opacity / 255);
      rgba[p] = Math.round(255 * linearToSrgbChannel(Math.max(0, srgbToLinearChannel(rgba[p]! / 255) - shade)));
    }
  }
}

function renderLocalMethodFrame(candidate: LocalMethodRasterCandidate, cleanSource: LocalMethodSource,
  sweep: ReturnType<typeof estimateStudioSweepField>, toneLuts: ReturnType<typeof localMethodToneLuts>, refractiveTrimap: boolean,
  pixelOptions: ReturnType<typeof localMethodPixelOptions>): Raster {
  const { mask, width, height, transform, background, shadow } = candidate;
  const rendered = frameSubjectOnBackground({ ...cleanSource, subjectAlpha: mask, refractiveTrimap, background,
    shadow: shadow === 'add' ? 'none' : shadow, sweep,
    toneLuts, targetSize: { width, height }, transform, filterStudioShadowStrokes: true, ...pixelOptions }, false);
  return shadow === 'add' ? { ...rendered, addedShadowAlpha: shownProductShadow(rendered, candidate, cleanSource) } : rendered;
}

/** Keep layers the shadow the approved picture was drawn with. Finding it again in the photo gives another shadow. */
function localMethodShadowLayer({ addedShadowAlpha, keptShadowAlpha }: Raster): Pick<LocalMethodCandidate, 'shadowAlpha' | 'shadowOnOutput'> {
  if (addedShadowAlpha) return { shadowAlpha: addedShadowAlpha };
  return keptShadowAlpha?.some(value => value > 0) ? { shadowAlpha: keptShadowAlpha, shadowOnOutput: true } : { shadowAlpha: null };
}

// ── 4. Deferred Review and Raster Checks ───────────────────────────────────────
export function localMethodReviewSize({ width, height }: Size): Size {
  const scale = Math.min(1, LOCAL_METHOD_REVIEW_EDGE / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

function localMethodReviewFrame(candidate: LocalMethodRasterCandidate, cleanSource: Size, working: Size,
  approvedArtwork: ReplacementMarkMatchInput | null): LocalMethodRasterCandidate {
  const canvas = localMethodReviewSize(candidate);
  const scale = LOCAL_METHOD_REVIEW_EDGE / Math.max(candidate.width, candidate.height);
  const { transform, logo } = candidate;
  const { left, top, right, bottom } = transform.placedBox;
  const sourceScale = Math.max(working.width, working.height) / Math.max(cleanSource.width, cleanSource.height);
  const mask = sourceScale < 1
    ? resampleAlphaArea(candidate.mask, cleanSource.width, cleanSource.height, working.width, working.height) : candidate.mask;
  const frame = {
    ...candidate, ...canvas, mask,
    transform: { ...transform, canvas, scale: transform.scale * scale / sourceScale,
      translateX: transform.translateX * scale, translateY: transform.translateY * scale,
      placedBox: { left: left * scale, top: top * scale, right: right * scale, bottom: bottom * scale } },
  };
  if (!logo) return frame;
  const x = Math.min(canvas.width - 1, Math.round(logo.box.x * scale));
  const y = Math.min(canvas.height - 1, Math.round(logo.box.y * scale));
  const width = Math.max(1, Math.min(canvas.width - x, Math.round(logo.width * scale)));
  const height = Math.max(1, Math.min(canvas.height - y, Math.round(logo.height * scale)));
  // Use the native layer for placement and sample approved artwork once so fine strokes survive Review.
  const artwork = approvedArtwork ?? logo;
  return { ...frame, logo: { width, height, box: { x, y, width, height },
    rgba: resampleStraightRgbaLinear(artwork.rgba, artwork.width, artwork.height, width, height) } };
}

function renderLocalMethodReview(frame: LocalMethodRasterCandidate, cleanSource: LocalMethodSource,
  working: ReturnType<typeof localMethodWorkingSource>, sweep: ReturnType<typeof estimateStudioSweepField>,
  toneLuts: ReturnType<typeof localMethodToneLuts>, refractiveTrimap: boolean, newReplacement: boolean, mask: Uint8Array,
  pixelOptions: ReturnType<typeof localMethodPixelOptions>):
  Raster & { readonly replacementLogoVisibility?: ReplacementLogoVisibilityAdvisory } {
  // Asked of the full-size matte: the reduced one rounds away from the reduced alpha.
  const draftSource = working.data !== cleanSource.rgba && isSourceAlphaMatte(cleanSource.rgba, mask) ? cutoutDraftPixels(cleanSource, mask, working) : working.data;
  const rendered = renderLocalMethodFrame(frame, { ...cleanSource, width: working.width, height: working.height, rgba: draftSource },
    sweep, toneLuts, refractiveTrimap, pixelOptions);
  compositeLocalContactShadow(rendered, frame.background);
  if (!frame.logo) return rendered;
  const rgba = compositeLogoOverPreview(rendered.rgba, rendered.width, frame.logo);
  const replacementLogoVisibility = newReplacement
    ? measureReplacementLogoVisibility(frame.logo, rendered.rgba, rgba, rendered.width, frame.background) : undefined;
  return { ...rendered, rgba, ...(replacementLogoVisibility ? { replacementLogoVisibility } : {}) };
}

function inspectLocalMethodRaster(rendered: Raster, plan: LocalMethodDeferredRaster, candidate: LocalMethodRasterCandidate,
  cleanSource: Pick<LocalMethodSource, 'width' | 'height' | 'rgba'>, sweep: ReturnType<typeof estimateStudioSweepField>) {
  const { background, logo } = candidate;
  const { margin, clippedEdges, framingOptions, requiresSubject, maxMainPieces, logosRemoved } = plan;
  const values = new Map<GeneralImageMethodRecipeCheck['metric'], number | null>();
  const overlapsLogo = logo && (renderedSubjectOverlapsLogo(rendered.alpha, rendered.width, rendered.height, logo)
    || framingOptions?.useFullBand && measureLocalMethodLogoClearance(logo, rendered,
      (x, y) => rendered.alpha[y * rendered.width + x]! > 0).intersectingPixels > 0);
  const failure = overlapsLogo ? 'mark-overlap'
    // The render repainted part of the product's body: never release that, whatever caused it.
    : requiresSubject && rendered.bodyAltered ? 'product-body-altered'
    // A vendor badge still in the cleaned source and drawn in the frame would be released as part of the product;
    // only a Look that removes logos is checked.
    : requiresSubject && (rendered.shadowStrokeDetected || logosRemoved && cornerGraphicRendered(cleanSource, candidate.transform, rendered, background)) ? 'adjacent-text-or-marks'
    : requiresSubject && findRenderedDetachedIslands(rendered.rgba, rendered.alpha, rendered.width, rendered.height, background, maxMainPieces, sweep?.borderRgb)
      ? 'detached-ink-islands' : null;
  if (failure) return { values, failure, count: 0, localMax: 0 };

  const bounds = alphaBoundingBox(rendered.alpha, rendered, 0.12);
  const placement = bounds ? measureLocalMethodPlacement(bounds, candidate, margin, clippedEdges, framingOptions) : null;
  values.set('subject-position', placement?.positionError ?? null);
  values.set('subject-fill', placement?.fillError ?? null);
  values.set('output-size', rendered.width === candidate.width && rendered.height === candidate.height ? 0 : 1);
  let square = 0, count = 0, localMax = 0;
  const tileSquares = new Float64Array(64), tileCounts = new Uint32Array(64);
  const footprint = rendered.shadowFootprint;
  for (let y = 0; y < rendered.height; y++) for (let x = 0; x < rendered.width; x++) {
    const i = y * rendered.width + x;
    if (rendered.alpha[i]! > 0.005 || footprint?.[i] || rendered.addedShadowAlpha?.[i] && rendered.alpha[i] === 0
      && !touchesLocalSourceMask(candidate.mask, candidate.transform, cleanSource, x, y)) continue;
    const tile = Math.min(7, Math.floor(y * 8 / rendered.height)) * 8 + Math.min(7, Math.floor(x * 8 / rendered.width));
    for (let c = 0; c < 3; c++) { const d = rendered.rgba[i * 4 + c]! - background[c]!; square += d * d; tileSquares[tile]! += d * d; count++; tileCounts[tile]!++; }
  }
  for (let i = 0; i < 64; i++) if (tileCounts[i]! >= 12) localMax = Math.max(localMax, Math.sqrt(tileSquares[i]! / tileCounts[i]!));
  values.set('background-evenness', count ? Math.sqrt(square / count) : null);
  // Old backdrop left in the product's edge counts as background left over, when it would show on the new one.
  values.set('background-residual', count ? Math.max(localMax, rendered.backdropAtEdge ?? 0) : null);
  return { values, failure, count, localMax };
}

function readLocalMethodCheck(check: GeneralImageMethodRecipeCheck,
  values: ReadonlyMap<GeneralImageMethodRecipeCheck['metric'], number | null>,
  numeric: (value: GeneralImageMethodNumberBinding) => number, refractiveTrimap: boolean, deferred = false): LocalMethodCheckResult {
  const { metric, required } = check;
  const value = values.get(metric) ?? null;
  const declared = 'maximum' in check ? numeric(check.maximum) : 'tolerance' in check ? numeric(check.tolerance) : 0;
  const threshold = refractiveTrimap && metric === 'background-residual' ? Math.min(declared, STUDIO_GLASS_MAX_BACKGROUND_RESIDUAL) : declared;
  return { metric, required, value, status: value === null ? 'unavailable' : value <= threshold ? 'pass' : 'fail',
    reason: value === null ? deferred && isLocalMethodRasterCheck(metric) ? LOCAL_METHOD_DEFERRED_CHECK : 'measurement-unavailable'
      : value > threshold ? 'outside-method-threshold' : null };
}

export function isLocalMethodRasterCheck(metric: LocalMethodCheckResult['metric']): boolean {
  return metric !== 'source-preservation' && metric !== 'tone-clipping';
}

function localMethodRasterFailures(checks: readonly LocalMethodCheckResult[], refractiveTrimap: boolean, inspection: RasterInspection | null) {
  const failures = checks.filter(c => c.required && c.status !== 'pass' && c.reason !== LOCAL_METHOD_DEFERRED_CHECK)
    .map(c => `${c.metric}:${c.reason}`);
  if (refractiveTrimap && inspection && (!inspection.count || inspection.localMax > STUDIO_GLASS_MAX_BACKGROUND_RESIDUAL)
    && !checks.some(c => c.metric === 'background-residual' && c.required)) failures.push('background-residual:glass-sweep');
  return failures;
}

/** Replays only the exact full-size raster checks and shadow, using the already admitted editable plan. */
export async function finishLocalMethodReview(candidate: LocalMethodCandidate, receipt: LocalMethodReceipt,
  checks: readonly GeneralImageMethodRecipeCheck[], parameters: Readonly<Record<string, number | boolean | string>>): Promise<LocalMethodResult> {
  const { deferredRaster, background, ...staged } = candidate;
  if (!deferredRaster || !background || !receipt.derived) throw new Error('Invalid local method review draft.');
  const source = staged.source;
  const cleanSource = deferredRaster.cleanedRgba ? { ...source, rgba: deferredRaster.cleanedRgba } : source;
  const full = { ...staged, background, ...shownBy(receipt.subject?.route) };
  const sweep = isSourceAlphaMatte(cleanSource.rgba, full.mask) ? null : estimateStudioSweepField(localMethodWorkingSource(cleanSource));
  const refractiveTrimap = receipt.subject?.route === STUDIO_GLASS_SUBJECT_ROUTE;
  const toneLuts = localMethodToneLuts(receipt.derived.operations);
  const rendered = renderLocalMethodFrame(full, cleanSource, sweep, toneLuts, refractiveTrimap,
    localMethodPixelOptions(cleanSource.rgba, full.mask, outlineWasSeen(receipt.subject?.route)));
  const { outputPixelDigest: _reviewDigest, replacementLogoVisibility: _reviewVisibility, ...baseReceipt } = receipt;
  const cornerResidual = deferredRaster.removedMarkCorner
    ? measureLocalMethodCornerResidual(rendered, background, deferredRaster.removedMarkCorner) : undefined;
  if (cornerResidual !== undefined && cornerResidual > 0.015) {
    return { status: 'needs-check', receipt: { ...baseReceipt, logoRemoval: { cornerResidual }, failures: ['logo-residual'],
      checks: checks.map(check => ({ metric: check.metric, required: check.required, status: 'unavailable',
        value: null, reason: 'logo-residual' })) } };
  }
  const inspection = inspectLocalMethodRaster(rendered, deferredRaster, full, cleanSource, sweep);
  if (inspection.failure) {
    return { status: 'needs-check', receipt: { ...baseReceipt, failures: [inspection.failure],
      checks: checks.map(check => ({ metric: check.metric, required: check.required, status: 'unavailable',
        value: null, reason: inspection.failure })) } };
  }
  const numeric = (binding: GeneralImageMethodNumberBinding): number => typeof binding === 'number' ? binding : parameters[binding.parameter] as number;
  const finishedChecks = checks.map((check, index) => isLocalMethodRasterCheck(check.metric)
    ? readLocalMethodCheck(check, inspection.values, numeric, refractiveTrimap) : receipt.checks[index]!);
  const failures = localMethodRasterFailures(finishedChecks, refractiveTrimap, inspection);
  const finishedReceipt = { ...baseReceipt, checks: finishedChecks, failures,
    ...(cornerResidual !== undefined ? { logoRemoval: { cornerResidual } } : {}) };
  if (failures.length) return { status: 'needs-check', receipt: finishedReceipt };
  compositeLocalContactShadow(rendered, background);
  const rgba = full.logo ? compositeLogoOverPreview(rendered.rgba, rendered.width, full.logo) : rendered.rgba;
  const replacementLogoVisibility = full.logo && receipt.derived.markAction === 'replaced'
    ? measureReplacementLogoVisibility(full.logo, rendered.rgba, rgba, rendered.width, background) : undefined;
  return { status: 'checks-passed', receipt: { ...finishedReceipt, outputPixelDigest: await sha256Bytes(rgba),
    ...(replacementLogoVisibility ? { replacementLogoVisibility } : {}) }, candidate: {
    ...full, ...localMethodShadowLayer(rendered), preview: { width: rendered.width, height: rendered.height, rgba },
  } };
}
// ── 5. Capability Binding ──────────────────────────────────────────────────────

/**
 * Constructs a strict `CapabilityDefinition` from a saved look's capability binding so the browser
 * or Node sandbox can execute it without importing the capability runtime when no capability is bound.
 */
export async function buildCapabilityDefinitionFromBinding(
  binding: GeneralImageMethodCapabilityBinding,
): Promise<CapabilityDefinition> {
  const { buildCapabilityDefinition, CAPABILITY_RUNTIME_ID, PROJECT_CAPABILITY_SCHEMA } = await import('./capability/capabilityProtocol');
  const placeholderSelfTest: CapabilitySelfTest = binding.outputKind === 'measurement'
    ? {
        name: 'schema-placeholder',
        width: 1,
        height: 1,
        rgba: [255, 255, 255, 255],
        expectMin: new Array<number>(binding.measurementSpec?.count ?? 1).fill(binding.measurementSpec?.min ?? 0),
        expectMax: new Array<number>(binding.measurementSpec?.count ?? 1).fill(binding.measurementSpec?.max ?? 1),
      }
    : binding.outputKind === 'verdict'
      ? {
          name: 'schema-placeholder',
          width: 1,
          height: 1,
          rgba: [255, 255, 255, 255],
          expectPass: 1,
          expectReasonCode: 0,
        }
      : {
          name: 'schema-placeholder',
          width: 1,
          height: 1,
          rgba: [255, 255, 255, 255],
          expectNonZeroMin: 0,
          expectNonZeroMax: 1,
        };
  const definition = buildCapabilityDefinition({
    schema: PROJECT_CAPABILITY_SCHEMA,
    capabilityId: binding.capabilityId,
    version: 1,
    name: binding.name,
    description: binding.sentence.slice(0, 160),
    runtime: CAPABILITY_RUNTIME_ID,
    stdRevision: binding.stdRevision,
    stage: binding.stage,
    inputKind: binding.inputKind,
    outputKind: binding.outputKind,
    ...(binding.regionBound !== undefined ? { regionBound: { ...binding.regionBound } } : {}),
    ...(binding.measurementSpec !== undefined ? { measurementSpec: { ...binding.measurementSpec } } : {}),
    limits: { ...binding.limits },
    source: binding.source,
    ...(binding.setReducerSource !== undefined ? { setReducerSource: binding.setReducerSource } : {}),
    selfTests: [placeholderSelfTest],
  });
  if (definition.sourceDigest !== binding.sourceDigest) {
    throw new Error(`Capability '${binding.capabilityId}' source digest mismatch.`);
  }
  return definition;
}

// ── 6. Local Look Execution ────────────────────────────────────────────────────
type CapabilityExecResult =
  | { readonly ok: true; readonly result: CapabilityValidatedResult }
  | { readonly ok: false; readonly reason: string };

/** This API has no provider, export, storage or document-publication ports. */
export function runLocalMethod(raw: unknown, input: LocalMethodSource, parameters?: Readonly<Record<string, number | boolean | string>>,
  reportUnexpected?: typeof reportBrowserMethodError, options?: LocalMethodRunOptions): Promise<LocalMethodResult>;
export function runLocalMethod(raw: unknown, input: LocalMethodSource, parameters: Readonly<Record<string, number | boolean | string>>,
  reportUnexpected: typeof reportBrowserMethodError | undefined, options: LocalMethodRunOptions | undefined, output: 'review'): Promise<LocalMethodResult | LocalMethodReviewDraft>;
export async function runLocalMethod(raw: unknown, input: LocalMethodSource, parameters: Readonly<Record<string, number | boolean | string>> = {},
  reportUnexpected = reportBrowserMethodError, options?: LocalMethodRunOptions, output?: 'review'): Promise<LocalMethodResult | LocalMethodReviewDraft> {
  const { rgba: _pixels, evidence: _evidence, toneEvidence: _tone, markEvidence: _mark, ...sourceWitness } = input;
  let receipt: LocalMethodReceipt = { methodDigest: null, invocationDigest: null, catalogDigest: null, pixelDigest: null, source: sourceWitness, failures: [], checks: [] };
  let requestedChecks: readonly GeneralImageMethodRecipeCheck[] = [];
  let draft: LocalMethodCandidate | undefined;
  /** A hold found on the finished raster. It is refused only once the draft is built, so the held photo keeps its picture. */
  let rasterHold: string | null = null;
  const refuse = (...failures: string[]): LocalMethodResult => ({ status: 'needs-check', ...(draft ? { draft } : {}), receipt: { ...receipt, failures,
    checks: receipt.checks.length ? receipt.checks : requestedChecks.map(check => ({ metric: check.metric, required: check.required, value: null, status: 'unavailable', reason: failures.join('; ') })) } });
  const appliedCapabilities: LocalMethodAppliedCapability[] = [];
  const recordAppliedCapability = (entry: LocalMethodAppliedCapability): void => {
    appliedCapabilities.push(entry);
    receipt = { ...receipt, appliedCapabilities: [...appliedCapabilities] };
  };
  const refuseCapability = (
    binding: Pick<GeneralImageMethodCapabilityBinding, 'capabilityId' | 'name' | 'outputKind'>,
    code: string,
    failureToken: string,
    extra?: Omit<LocalMethodFailedCapability, 'capabilityId' | 'name' | 'outputKind' | 'code'>,
  ): LocalMethodResult => {
    receipt = {
      ...receipt,
      failedCapability: {
        capabilityId: binding.capabilityId,
        name: binding.name,
        outputKind: binding.outputKind,
        code,
        ...(extra ?? {}),
      },
    };
    return refuse(failureToken);
  };
  const start = performance.now();
  const ownedCapabilitySessions: CapabilitySandboxSession[] = [];
  const localCapabilitySessions = new Map<string, LocalMethodCapabilitySessionHandle>();
  const baseline = options?.baseline;
  if (baseline !== undefined && !validBaselineFraction(baseline)) return refuse('invalid-baseline');
  try {
    const markEvidenceSnapshot = options?.photoAnalysis ? input.markEvidence : cloneMarkEvidence(input.markEvidence);
    const clonedExcludedMasks = Array.isArray(input.evidence?.excludedMasks)
      ? input.evidence.excludedMasks.map(m => (m && typeof m === 'object'
          ? { width: m.width, height: m.height, alpha: m.alpha instanceof Uint8Array ? m.alpha.slice() : m.alpha }
          : m))
      : input.evidence?.excludedMasks;
    const clonedFailedCapability = input.evidence?.failedCapability && typeof input.evidence.failedCapability === 'object'
      ? {
          ...input.evidence.failedCapability,
          ...(Array.isArray(input.evidence.failedCapability.measuredValues) ? { measuredValues: [...input.evidence.failedCapability.measuredValues] } : {}),
          ...(Array.isArray(input.evidence.failedCapability.expectedMin) ? { expectedMin: [...input.evidence.failedCapability.expectedMin] } : {}),
          ...(Array.isArray(input.evidence.failedCapability.expectedMax) ? { expectedMax: [...input.evidence.failedCapability.expectedMax] } : {}),
        }
      : input.evidence?.failedCapability;
    input = {
      ...input,
      ...(input.evidence
        ? {
            evidence: {
              ...input.evidence,
              alpha: input.evidence.alpha?.slice(),
              ...(input.evidence.excludedMasks !== undefined ? { excludedMasks: clonedExcludedMasks } : {}),
              ...(clonedFailedCapability !== undefined ? { failedCapability: clonedFailedCapability } : {}),
            },
          }
        : {}),
      ...(input.toneEvidence ? { toneEvidence: { ...input.toneEvidence } } : {}),
    };
    const method = parseStoredGeneralImageMethodDefinition(raw);
    if (!method || method.schema !== 'general-image-method-v6') return refuse('invalid-local-method');
    requestedChecks = method.artifact.checks;
    const artifact = method.artifact;
    const n = input.width * input.height, outN = artifact.targetProfile.width * artifact.targetProfile.height;
    if (!Number.isSafeInteger(input.width) || !Number.isSafeInteger(input.height) || input.width < 1 || input.height < 1 || input.rgba.length !== n * 4
      || input.profile !== 'srgb' || !input.decoder || !input.identity || !input.revision || !Number.isSafeInteger(input.orientation) || input.orientation < 1 || input.orientation > 8) return refuse('unsupported-source-intake');
    if (n > artifact.limits.pixels || input.rgba.byteLength > artifact.limits.bytes || (input.originalByteLength ?? 0) > artifact.limits.bytes
      || n * 112 + outN * 32 > artifact.limits.memoryBytes) return refuse('source-resource-limit');
    // Snapshot before yielding; an open document may change while capability digests resolve. An owned source cannot.
    if (options?.sourceOwned !== true) input = { ...input, rgba: input.rgba.slice() };
    parameters = { ...parameters };
    const catalog = await localMethodCatalogForArtifact(artifact);
    const resolved: Record<string, number | boolean | string> = {};
    if (Object.keys(parameters).some(name => !method.parameters.some(p => p.name === name))) return refuse('unknown-parameter');
    for (const parameter of method.parameters) {
      const value = Object.hasOwn(parameters, parameter.name) ? parameters[parameter.name]! : parameter.default;
      if (parameter.type === 'number' ? typeof value !== 'number' || !Number.isFinite(value) || value < parameter.min || value > parameter.max
        : parameter.type === 'boolean' ? typeof value !== 'boolean' : typeof value !== 'string' || value.length > parameter.maxLength) return refuse('parameter-out-of-range');
      resolved[parameter.name] = value;
    }
    const numeric = (binding: GeneralImageMethodNumberBinding): number => typeof binding === 'number' ? binding : resolved[binding.parameter] as number;
    receipt = { ...receipt, methodDigest: await digestGeneralImageMethodDefinition(method), invocationDigest: await sha256Text(canonicalStableJson(resolved)), catalogDigest: catalog ? await sha256Text(canonicalStableJson(catalog)) : null };
    if (!catalog) return refuse('local-capability-mismatch');
    const boundCapabilities = artifact.capabilities ?? [];
    if (boundCapabilities.length > 0) {
      const expectedRuntimeDigest = options?.expectedCapabilityRuntimeDigest ?? await computeInstalledCapabilityRuntimeDigest();
      for (const binding of boundCapabilities) {
        if (binding.runtime !== 'capability-js-v1'
          || !(SUPPORTED_METHOD_CAPABILITY_STD_REVISIONS as readonly string[]).includes(binding.stdRevision)
          || binding.runtimeDigest !== expectedRuntimeDigest
          || !await verifyMethodCapabilityBindingDigests(binding)) {
          return refuse('local-capability-mismatch');
        }
      }
    }
    const activeCapabilities = boundCapabilities.filter(isMethodCapabilityBindingEnabled);
    const executeBoundCapability = async (
      binding: GeneralImageMethodCapabilityBinding,
      photo: { readonly width: number; readonly height: number; readonly rgba: Uint8Array },
    ): Promise<CapabilityExecResult> => {
      try {
        let handle = options?.capabilitySessions?.get(binding.capabilityId)
          ?? localCapabilitySessions.get(binding.capabilityId);
        if (!handle) {
          const def = await buildCapabilityDefinitionFromBinding(binding);
          let session: CapabilitySandboxSession | null = null;
          if (options?.openCapabilitySandbox) {
            session = await options.openCapabilitySandbox(def);
          } else if (typeof document !== 'undefined') {
            const { openBrowserCapabilitySandbox } = await import('./capability/capabilityBrowserSandbox');
            session = await openBrowserCapabilitySandbox(def);
          }
          if (!session) return { ok: false, reason: 'capability-sandbox-unavailable' };
          ownedCapabilitySessions.push(session);
          handle = { session };
          localCapabilitySessions.set(binding.capabilityId, handle);
        }
        if (binding.inputKind === 'photo-and-set-summary' && !handle.setSummary) {
          return { ok: false, reason: 'capability-invalid-set-summary' };
        }
        const { result } = await handle.session.executePhoto(
          { width: photo.width, height: photo.height, rgba: photo.rgba },
          handle.setSummary,
        );
        if (result.kind !== binding.outputKind) return { ok: false, reason: 'capability-output-invalid' };
        return { ok: true, result };
      } catch (error) {
        const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
          ? error.code
          : 'capability-execution-failed';
        return { ok: false, reason: code };
      }
    };
    // Fixed-step recipes are descriptive here. Only the installed view step is executable; export never enters a pixel port.
    if (artifact.recipe.steps.some(step => !catalog.recipeSteps.some(allowed => canonicalStableJson(step) === canonicalStableJson(allowed)))) return refuse('unsupported-fixed-step');
    const ops = artifact.helpers.map(h => h.op);
    if (new Set(ops.filter(op => op !== 'measure-source')).size !== ops.filter(op => op !== 'measure-source').length) return refuse('duplicate-helper');
    const source: LocalMethodSource = { ...sourceWitness, rgba: input.rgba };
    const pixelDigest = await sha256Bytes(source.rgba);
    receipt = { ...receipt, pixelDigest };

    // Slot 1: validate any pre-subject exclusion-mask against the untouched `source` before any pixel
    // use, but do NOT overwrite `source` before `validateLocalMethodMarkEvidence` — mark evidence was
    // computed against the uncleaned `source` and erasing a shared corner logo first would falsely
    // trigger `invalid-mark-evidence` and fail mark learning for the batch.
    let appliedExclusion: Extract<CapabilityExclusionMaskOutcome, { readonly ok: true; readonly applied: true }> | null = null;
    let capExclusionMask: Uint8Array | null = null;
    const preSubjectCap = activeCapabilities.find(cap => cap.stage === 'pre-subject' && cap.outputKind === 'exclusion-mask');
    if (preSubjectCap) {
      const exec = await executeBoundCapability(preSubjectCap, source);
      if (!exec.ok) return refuseCapability(preSubjectCap, exec.reason, exec.reason);
      if (exec.result.kind !== 'exclusion-mask') {
        return refuseCapability(preSubjectCap, 'capability-output-invalid', 'capability-output-invalid');
      }
      const exclusionOutcome = applyCapabilityExclusionMask(source, exec.result.mask);
      if (!exclusionOutcome.ok) return refuseCapability(preSubjectCap, exclusionOutcome.reason, exclusionOutcome.reason);
      recordAppliedCapability({
        capabilityId: preSubjectCap.capabilityId,
        name: preSubjectCap.name,
        outputKind: 'exclusion-mask',
        acted: exclusionOutcome.applied,
      });
      if (exclusionOutcome.applied) {
        appliedExclusion = exclusionOutcome;
        capExclusionMask = exclusionOutcome.mask;
      }
    }

    const target = artifact.targetProfile;
    const logosPolicy = artifact.logos?.policy ?? 'keep';
    const markAnalysis = await (options?.photoAnalysis?.marks(artifact, source, pixelDigest, markEvidenceSnapshot)
      ?? analyzeLocalMethodPhotoMarks(artifact, source, pixelDigest, markEvidenceSnapshot));
    if (!markAnalysis.ok) return refuse(markAnalysis.reason);
    const { replacement: decodedReplacementMark, validatedMark, marginTextOutcome } = markAnalysis;
    const placement = artifact.logos?.policy === 'replace' ? artifact.logos.mark.placement : undefined;
    const placementBackdrop = placement && parseHexBackgroundColor(target.background);
    const replacementLogo = decodedReplacementMark && (placement
      ? placementBackdrop && prepareMeasuredLogoLayer(decodedReplacementMark, placement, source, target, validatedMark.mark, placementBackdrop)
      : prepareReplacementLogoLayer(decodedReplacementMark, target)) || null;
    if (validatedMark.markNotCheckedReason) {
      receipt = { ...receipt, markNotCheckedReason: validatedMark.markNotCheckedReason };
    }
    const exclusionComposed = appliedExclusion
      ? applyCapabilityExclusionToMarkOutcome(source, marginTextOutcome, markEvidenceSnapshot?.overlayText, appliedExclusion)
      : null;
    const effectiveOverlayText = exclusionComposed ? exclusionComposed.overlayText : marginTextOutcome.overlayText;
    const effectiveOverlayPlacement = exclusionComposed ? exclusionComposed.overlayTextPlacement : marginTextOutcome.overlayTextPlacement;
    if (effectiveOverlayText === 'high') {
      return refuse(effectiveOverlayPlacement === 'beside' ? 'margin-text' : 'overlay-text');
    }
    if (effectiveOverlayText === 'low') return refuse('possible-overlay-text');
    if (validatedMark.replacementMarkDiffers) return refuse('logo-differs');
    if (validatedMark.mark && !validatedMark.mark.onPlainBackground && !validatedMark.mark.hasUnexplainedInk) {
      return refuse('mark-not-on-plain-background');
    }
    if (placement === 'surface-quad' && !validatedMark.mark) return refuse('logo-uncertain');
    if (replacementLogo === 'logo-aspect-mismatch') return refuse(replacementLogo);
    if (artifact.logos?.policy === 'replace' && !replacementLogo) return refuse('invalid-replacement-mark');
    const verifiedPlainMark = validatedMark.mark?.onPlainBackground ? validatedMark.mark : null;
    // Remove and replace require the run to have learned at least one shared logo from the set.
    if ((logosPolicy === 'remove' || logosPolicy === 'replace') && validatedMark.setLearnedLogos === false) {
      return refuse('logo-uncertain');
    }
    const markCleared = verifiedPlainMark !== null && (logosPolicy === 'remove' || logosPolicy === 'replace');
    const keptMark = logosPolicy === 'keep' ? verifiedPlainMark : null;
    const markFitScale = keptMark ? Math.min(1, target.width / source.width, target.height / source.height) : 1;
    // Keep native logo pixels when they fit. Otherwise keep its proportions and corner inset on the smaller frame.
    const keptMarkBox = keptMark && (keptMarkTargetBox(keptMark, source, target, 1)
      ?? (markFitScale < 1 ? keptMarkTargetBox(keptMark, source, target, markFitScale) : null));
    if (logosPolicy === 'keep' && verifiedPlainMark && !keptMarkBox) return refuse('mark-overlap');

    if (input.evidence && (input.evidence.pixelDigest !== pixelDigest || input.evidence.width !== source.width || input.evidence.height !== source.height)) return refuse('stale-subject-evidence');
    const cleanedPixels = exclusionComposed?.cleanedRgba ?? marginTextOutcome.cleanedRgba;
    const cleanSource = cleanedPixels ? { ...source, rgba: cleanedPixels } : source;

    // Pre-check measurement and verdict capabilities are strictly tighten-only: a passing verdict or
    // in-band measurement never waives any built-in refusal or post-render check.
    const preCheckCapabilities = activeCapabilities.filter(cap => cap.stage === 'pre-check');
    if (preCheckCapabilities.length > 0) {
      const recordedVerdicts: LocalMethodCapabilityVerdictRecord[] = [];
      const recordedMeasurements: Record<string, readonly number[]> = {};
      let hasMeasurements = false;
      for (const binding of preCheckCapabilities) {
        const exec = await executeBoundCapability(binding, cleanSource);
        if (!exec.ok) return refuseCapability(binding, exec.reason, exec.reason);
        if (binding.outputKind === 'measurement' && exec.result.kind === 'measurement') {
          const vals = Array.from(exec.result.values);
          recordedMeasurements[binding.capabilityId] = vals;
          hasMeasurements = true;
          receipt = { ...receipt, capabilityMeasurements: { ...recordedMeasurements } };
          if (binding.measurementPassBand) {
            const { passMin, passMax } = binding.measurementPassBand;
            for (let i = 0; i < vals.length; i++) {
              const v = vals[i]!;
              if (v < passMin[i]! || v > passMax[i]!) {
                return refuseCapability(
                  binding,
                  'capability-measurement-out-of-range',
                  'capability-measurement-out-of-range',
                  {
                    measuredValues: [...vals],
                    expectedMin: [...passMin],
                    expectedMax: [...passMax],
                  },
                );
              }
            }
          }
          recordAppliedCapability({
            capabilityId: binding.capabilityId,
            name: binding.name,
            outputKind: 'measurement',
            acted: true,
          });
        } else if (binding.outputKind === 'verdict' && exec.result.kind === 'verdict') {
          recordedVerdicts.push({
            capabilityId: binding.capabilityId,
            name: binding.name,
            pass: exec.result.pass,
            reasonCode: exec.result.reasonCode,
            reasonText: exec.result.reasonText,
          });
          receipt = { ...receipt, capabilityVerdicts: [...recordedVerdicts] };
          if (!exec.result.pass) {
            return refuseCapability(
              binding,
              'capability-verdict',
              `capability-verdict:${binding.name}`,
              {
                reasonCode: exec.result.reasonCode,
                reasonText: exec.result.reasonText,
              },
            );
          }
          recordAppliedCapability({
            capabilityId: binding.capabilityId,
            name: binding.name,
            outputKind: 'verdict',
            acted: true,
          });
        }
      }
      if (hasMeasurements) {
        receipt = { ...receipt, capabilityMeasurements: { ...recordedMeasurements } };
      }
    }
    let admitted: LocalSubjectEvidence | undefined;
    if (input.evidence) {
      // A pre-subject exclusion mask may only supersede mark/text refusals, never `more-than-one-product`.
      const preExclusionSuperseded = capExclusionMask !== null
        && !input.evidence.alpha
        && (input.evidence.refusalReason === 'margin-text'
          || input.evidence.refusalReason === 'edge-text-or-marks');
      if (!preExclusionSuperseded) {
        const admittedAlpha = input.evidence.alpha ? input.evidence.alpha.slice() : null;
        if (admittedAlpha && verifiedPlainMark) {
          const cleared = clearMarkFromAlpha(admittedAlpha, source.width, verifiedPlainMark, markCleared);
          if (!cleared.ok) return refuse(cleared.reason);
        }
        admitted = {
          alpha: admittedAlpha,
          confidence: input.evidence.confidence ?? 0,
          reason: input.evidence.refusalReason ?? null,
          route: input.evidence.route ?? 'admitted-matte',
          borderContact: 0,
          ...(input.evidence.platesGivenBack ? { platesGivenBack: true as const } : {}),
          ...(input.evidence.noiseCleared ? { noiseCleared: input.evidence.noiseCleared } : {}),
          ...(input.evidence.excludedMasks !== undefined ? { excludedMasks: input.evidence.excludedMasks } : {}),
        };
      }
    }
    const requiresSubject = methodRequiresSubject(artifact);
    const frame = artifact.helpers.find(h => h.op === 'frame-subject');
    const anchorClipped = frame?.edgeClipped === 'anchor-flush';
    const setAsideMarks = setsAsideCornerMarks(logosPolicy, options?.releaseRetryOfRemoveLook);
    // A prepared matte counts every piece, so it cannot stand in for a run that sets corner marks aside.
    const prepared = requiresSubject && !cleanedPixels && !admitted?.alpha && !admitted?.reason && !setAsideMarks
      ? await options?.readClassical?.(pixelDigest, anchorClipped) : undefined;
    let subject = requiresSubject ? prepared?.evidence ?? deriveLocalSubjectEvidence(
      cleanSource, admitted, anchorClipped, markCleared ? verifiedPlainMark : null, setAsideMarks,
    ) : null;
    if (subject?.platesGivenBack) {
      subject = judgeGivenBackPlates(subject, localMethodWorkingSource(cleanSource),
        artifact.helpers.some(helper => helper.op === 'background-fill') ? target.background : null);
    }

    // Slot 2: optional post-subject subject-mask replaces the finder's subject ONLY when non-empty AND
    // independent host checks agree (edge agreement >= 0.85, coverage 0.005..0.80, no frame contact, no person).
    const postSubjectCap = activeCapabilities.find(cap => cap.stage === 'post-subject' && cap.outputKind === 'subject-mask');
    if (requiresSubject && postSubjectCap && subject?.route === CAPABILITY_SUBJECT_ROUTE) {
      if (subject.alpha) {
        recordAppliedCapability({
          capabilityId: postSubjectCap.capabilityId,
          name: postSubjectCap.name,
          outputKind: 'subject-mask',
          acted: true,
        });
      } else {
        receipt = {
          ...receipt,
          failedCapability: input.evidence?.failedCapability ?? {
            capabilityId: postSubjectCap.capabilityId,
            name: postSubjectCap.name,
            outputKind: 'subject-mask',
            code: subject.reason ?? 'capability-execution-failed',
          },
        };
      }
    } else if (requiresSubject && postSubjectCap && subject?.route !== CAPABILITY_SUBJECT_ROUTE) {
      const personRefused = subject?.reason?.includes('person-or-animal') === true;
      // Fail-closed: if local SAM ran (`sam31*`) and did not attach its `excludedMasks`, never admit a
      // post-subject capability mask blind to SAM's person/animal detections.
      const samRanWithoutExclusions = input.evidence !== undefined
        && typeof input.evidence.route === 'string'
        && input.evidence.route.startsWith('sam31')
        && input.evidence.excludedMasks === undefined;
      if (!personRefused && !samRanWithoutExclusions) {
        const exec = await executeBoundCapability(postSubjectCap, cleanSource);
        if (!exec.ok) return refuseCapability(postSubjectCap, exec.reason, exec.reason);
        if (exec.result.kind !== 'subject-mask') {
          return refuseCapability(postSubjectCap, 'capability-output-invalid', 'capability-output-invalid');
        }
        if (exec.result.nonZeroPixels > 0) {
          const consolidated = consolidateCapabilitySubjectMatte(
            exec.result.mask,
            source.width,
            source.height,
            CAPABILITY_MAX_PRODUCT_SET_PIECES,
          );
          const capWorking = localMethodWorkingSource(cleanSource);
          const resampledExcluded = resampleSubjectExcludedMasks(
            input.evidence?.excludedMasks,
            capWorking.width,
            capWorking.height,
          );
          if (!resampledExcluded.ok) {
            return refuseCapability(
              postSubjectCap,
              'capability-subject-mask:invalid-excluded-masks',
              'capability-subject-mask:invalid-excluded-masks',
            );
          }
          const workingCapMask = resampleAlphaArea(
            consolidated.mask,
            source.width,
            source.height,
            capWorking.width,
            capWorking.height,
          );
          const assessed = assessCapabilitySubjectMatte(capWorking, workingCapMask, {
            pieces: consolidated.pieces,
            maxPieces: CAPABILITY_MAX_PRODUCT_SET_PIECES,
            anchorClipped,
            excluded: resampledExcluded.masks,
          });
          if (assessed.reason) {
            const code = `capability-subject-mask:${assessed.reason}`;
            receipt = {
              ...receipt,
              subject: {
                confidence: 0,
                reason: code,
                route: CAPABILITY_SUBJECT_ROUTE,
                borderContact: assessed.measures.frameContact,
              },
            };
            return refuseCapability(postSubjectCap, code, code);
          }
          subject = {
            alpha: consolidated.mask,
            confidence: admittedMatteConfidence(assessed.measures),
            reason: null,
            route: CAPABILITY_SUBJECT_ROUTE,
            borderContact: assessed.measures.frameContact,
            allowedPieces: consolidated.pieces,
          };
          recordAppliedCapability({
            capabilityId: postSubjectCap.capabilityId,
            name: postSubjectCap.name,
            outputKind: 'subject-mask',
            acted: true,
          });
        } else {
          recordAppliedCapability({
            capabilityId: postSubjectCap.capabilityId,
            name: postSubjectCap.name,
            outputKind: 'subject-mask',
            acted: false,
          });
        }
      }
    }
    if (subject) {
      const { alpha: _alpha, allowedPieces: _allowedPieces, excludedMasks: _excludedMasks, ...summary } = subject;
      receipt = { ...receipt, subject: summary };
    }
    if (requiresSubject && !subject?.alpha) {
      if (baseline !== undefined && subject?.reason === 'cropped-at-source-frame') {
        receipt = { ...receipt, baseline: { status: 'unavailable', requested: baseline, reason: 'source-clip', sourceContactY: null } };
      }
      if (input.evidence?.failedCapability && !receipt.failedCapability) {
        receipt = { ...receipt, failedCapability: input.evidence.failedCapability };
      }
      return refuse(subject?.reason ?? 'subject-evidence-unavailable');
    }
    if (validatedMark.mark && !validatedMark.mark.onPlainBackground) return refuse('mark-not-on-plain-background');
    for (const helper of artifact.helpers) {
      if ((helper.op === 'subject-evidence' || helper.op === 'cutout-subject') && helper.policy === 'admitted-matte' && !input.evidence?.alpha) return refuse('admitted-matte-required');
      if (helper.op === 'cutout-subject' && (subject?.confidence ?? 0) < numeric(helper.minimumConfidence)) return refuse('matte-confidence-too-low');
    }
    const mask = subject?.alpha ? subject.alpha.slice() : new Uint8Array(n).fill(255);
    if (capExclusionMask) {
      for (let i = 0; i < n; i++) if (capExclusionMask[i]) mask[i] = 0;
    }
    if (subject?.alpha && verifiedPlainMark) {
      const cleared = clearMarkFromAlpha(mask, source.width, verifiedPlainMark, markCleared);
      if (!cleared.ok) return refuse(cleared.reason);
    }
    if ((logosPolicy === 'remove' || logosPolicy === 'replace') && !verifiedPlainMark) {
      // Corner-emptiness excuses a non-matching photo only when the set actually learned at least one shared logo.
      if (validatedMark.setLearnedLogos !== true) return refuse('logo-uncertain');
      const corners = checkSourceCornerZonesEmpty((marginTextOutcome.marginTextLeftOut || capExclusionMask !== null) ? cleanSource : source, mask);
      if (!corners.empty) return refuse('logo-uncertain');
    }
    const maxMainPieces = subject?.route === CAPABILITY_SUBJECT_ROUTE
      ? Math.max(1, Math.min(CAPABILITY_MAX_PRODUCT_SET_PIECES, subject.allowedPieces ?? 1))
      : subject?.route === 'sam31-text' || subject?.route === 'sam31-text+source-contour' || subject?.route === PERSON_OUTLINE_ROUTE
        ? Math.max(2, subject.things ?? 1)
        : 1;
    // Base flecks this device's own cutout kept widen the framing box and hold the photo as ink islands. Only tiny pieces
    // within two wide gaps of the product go (the flecks measured on held photos); badges, far pieces and any matte a
    // model or caller supplied (its pieces are deliberate) stay.
    if (maxMainPieces === 1 && requiresSubject && subject && OUTLINE_SPECK_ROUTES.has(subject.route) && !subject.trimmedCutout) {
      const specks = dropOutlineSpecks(mask, source.width, source.height, { nearTinyOnly: 2 });
      if (specks.dropped > 0) {
        mask.set(specks.mask);
        receipt = { ...receipt, specksDropped: specks.dropped };
      }
    }
    // Clear glass shows the backdrop through itself, and a cut-out photo's outline is the vendor's own. The object model's
    // outline is a second witness beside the photo's colours. An answer kept with the matte is about the photo as it came.
    const outline = requiresSubject && subject && subject.route !== STUDIO_GLASS_SUBJECT_ROUTE && subject.route !== 'source-alpha' && !subject.trimmedCutout
      && artifact.helpers.some(h => h.op === 'background-fill')
      ? outlineAnswer(cleanSource, mask, parseHexBackgroundColor(target.background), outlineWasSeen(subject.route), cleanedPixels ? undefined : input.evidence?.outline, input.evidence?.places) : null;
    if (outline && outline.mask !== mask) mask.set(outline.mask);
    if (requiresSubject && detectEdgeTextOrMarks(cleanSource, mask, maxMainPieces)) return refuse('edge-text-or-marks');
    const margin = frame ? numeric(frame.margin) : 0;
    const box = frame ? wholeProductBounds(mask, cleanSource) : { x: 0, y: 0, width: source.width, height: source.height };
    if (!box) return refuse('empty-subject');
    // A cut-out trimmed to its own outline touches the frame only where the vendor trimmed: it is framed as a whole product.
    const edgeContact = subject?.trimmedCutout ? 0 : subject?.borderContact ?? 0;
    const anchored = frame?.edgeClipped === 'anchor-flush' && edgeContact > METHOD_CLIPPED_CONTACT;
    const clippedEdges = anchored ? localMethodClippedEdges(mask, source) : undefined;
    const maxEnlargement = artifact.maxEnlargement ?? GENERAL_IMAGE_METHOD_MARK_LIMITS.defaultEnlargement;
    const whenTooSmall = artifact.whenTooSmall ?? 'needs-check';
    const reservedMark = logosPolicy === 'replace' ? replacementLogo?.box ?? null : keptMarkBox;
    const working = options?.photoAnalysis?.working(cleanSource, pixelDigest, cleanedPixels ?? null) ?? localMethodWorkingSource(cleanSource);
    // A cutout photo has no backdrop of its own; one read from its hidden colours is nothing anyone saw.
    const sweep = isSourceAlphaMatte(cleanSource.rgba, mask) ? null : estimateStudioSweepField(working);
    const productBox = frame && !clippedEdges && baseline === undefined && subject?.alpha && subject.route !== 'source-alpha' && subject.route !== STUDIO_GLASS_SUBJECT_ROUTE
      ? productBesideNativeShadow(cleanSource, box, working, resampleAlphaArea(mask, source.width, source.height, working.width, working.height), sweep) : null;
    const sourceClipped = !subject?.trimmedCutout && (edgeContact > METHOD_CLIPPED_CONTACT || box.x === 0 || box.y === 0
      || box.x + box.width === source.width || box.y + box.height === source.height);
    const contactY = baseline !== undefined && frame && subject?.alpha && !sourceClipped && subject.confidence >= 0.95
      ? measureProductContactY(mask, source, box) : null;
    const contact = baseline !== undefined && contactY !== null ? { fraction: baseline, contactY } : undefined;
    const preferVerticalClearance = reservedMark !== null
      && (markCleared || (logosPolicy === 'keep' && !matchesLegacyLocalMethodCatalog(artifact)));
    let framingOptions: LocalMethodFramingOptions | undefined = reservedMark || whenTooSmall !== 'needs-check' || contact || productBox
      ? { reservedMark, maxEnlargement, whenTooSmall, sourceBox: box, ...(productBox ? { productBox } : {}), ...(preferVerticalClearance ? { preferVerticalClearance } : {}),
          ...(contact ? { baseline: contact } : {}) }
      : undefined;
    const originalTransform = framingOptions
      ? planLocalMethodLayout(box, source, target, margin, clippedEdges, framingOptions)
      : planLocalMethodLayout(box, source, target, margin, clippedEdges);
    if (!originalTransform) {
      if (baseline !== undefined) receipt = { ...receipt, baseline: { status: 'unavailable', requested: baseline, reason: 'source-clip', sourceContactY: null } };
      return refuse('cropped-at-source-frame');
    }
    const baselinePlacement = baseline === undefined ? null
      : alignApprovedBaseline(originalTransform, baseline, contactY, margin, reservedMark, sourceClipped);
    if (baselinePlacement) receipt = { ...receipt, baseline: baselinePlacement.evidence };
    const transform = baselinePlacement?.transform ?? originalTransform;
    const framed = anchored || edgeContact <= METHOD_CLIPPED_CONTACT;
    const outlineRoute = framed && !anchored && (subject?.route === 'source-alpha' || subject?.route === 'plain-background')
      ? subject.route : null;
    const rectangularMarkOverlap = reservedMark && overlapsMarkClearance(transform.placedBox, reservedMark, target);
    // Legacy Looks keep the rectangular clearance rule they qualified against.
    if (rectangularMarkOverlap && (!outlineRoute || matchesLegacyLocalMethodCatalog(artifact))) return refuse('mark-overlap');
    const keepSizeMinFill = artifact.keepSizeMinFill ?? KEEP_SIZE_MIN_FILL;
    if (transform.scale > maxEnlargement + 0.000001) {
      receipt = { ...receipt, keepSizeEligible: keepSizeMeetsMinimumFill(box, target, margin, clippedEdges, keepSizeMinFill),
        requiredEnlargement: Math.round(transform.scale * 100) / 100, enlargementLimit: maxEnlargement };
      return refuse('source-enlargement-required');
    }
    if (whenTooSmall === 'keep-size' && framingOptions
      && isLocalMethodMarginAdjusted(box, source, target, margin, clippedEdges, framingOptions)
      && !keepSizeMeetsMinimumFill(box, target, margin, clippedEdges, keepSizeMinFill)) {
      receipt = { ...receipt, keepSizeEligible: false };
      return refuse('source-enlargement-required');
    }

    const tone = measureProductToneSample({ id: source.identity, width: source.width, height: source.height, rgba: cleanSource.rgba, subjectAlpha: mask, sweep });
    receipt = { ...receipt, measurements: { sourceBounds: box, backgroundRgb: (() => { const border = cutoutBorderStatistics(working); return border ? Array.from(border.mean) : null; })(), tone } };
    const operations: CreativeAssignmentOperationValueV1[] = [];
    if (target.tone.mode === 'reference') {
      const helper = artifact.helpers.find(h => h.op === 'reference-tone');
      const projectPhoto = target.tone.evidence === 'project-photo';
      const boundEvidence = input.toneEvidence?.pixelDigest === pixelDigest && input.toneEvidence.width === source.width
        && input.toneEvidence.height === source.height && input.toneEvidence.kind === target.tone.evidence
        && input.toneEvidence.profileDigest === artifact.referenceProfileDigest;
      // Choosing a project photo authorizes comparison against the runner's own fresh measurements.
      if (!helper || (!projectPhoto && !boundEvidence)
        || tone.subjectLuminance === null || tone.subjectLuminance <= 0 || target.tone.luminance <= 0
        || (!projectPhoto && tone.neutralSource === 'identity')) return refuse('comparable-tone-evidence-unavailable');
      const ev = Math.log2(target.tone.luminance / tone.subjectLuminance);
      const targetWhite = target.tone.linearRgb;
      let gains: [number, number, number] = [1, 1, 1];
      // Exposure still has a measured target when a coloured product provides no neutral patch.
      if (targetWhite && tone.neutralSource !== 'identity') {
        const targetMean = targetWhite.reduce((sum, v) => sum + v, 0) / 3;
        if (targetMean <= 0) return refuse('reference-white-point-unavailable');
        gains = targetWhite.map((v, c) => (v / targetMean) / Math.max(1e-8, tone.neutralPoint[c]!)) as [number, number, number];
      }
      if (Math.abs(ev) > numeric(helper.maximumEv) || gains.some(g => g < 0.8 || g > 1.2)) return refuse('reference-tone-cap-exceeded');
      const controls = toneAdjustmentToShaderControls({ exposureEv: ev, wbGains: gains });
      if (controls.exposureMilliEv) operations.push({ kind: 'exposure', exposureMilliEv: controls.exposureMilliEv });
      if (controls.temperaturePermille || controls.tintPermille) operations.push({ kind: 'temperature', temperaturePermille: controls.temperaturePermille, tintPermille: controls.tintPermille });
      // Temperature clamps intermediate highlights, so apply brightening after correcting the cast.
      if (projectPhoto && controls.exposureMilliEv > 0) operations.reverse();
    } else if (artifact.helpers.some(h => h.op === 'reference-tone')) return refuse('reference-profile-required');
    const effects: AdjustmentNode[] = [];
    for (const [i, op] of operations.entries()) {
      const node = mapCreativeAssignmentTreatmentV1(op, `local-method-${i}`);
      if (!node) return refuse('native-tone-node-unavailable');
      effects.push(node);
    }
    const shadowHelper = artifact.helpers.find(h => h.op === 'shadow');
    const preserveShadow = shadowHelper ? typeof shadowHelper.preserve === 'boolean' ? shadowHelper.preserve : resolved[shadowHelper.preserve.parameter] === true : target.shadow === 'keep';
    if (shadowHelper && preserveShadow !== (target.shadow === 'keep')) return refuse('shadow-policy-conflict');
    const shadow = target.shadow === 'add' ? 'add' : preserveShadow ? 'keep' : 'none';
    const background = artifact.helpers.some(h => h.op === 'background-fill') ? parseHexBackgroundColor(target.background) : null;
    if (!background || !frame) return refuse('editing-plan-incomplete');

    const logo: LocalMethodLogoLayer | null = logosPolicy === 'replace'
      ? replacementLogo
      : keptMark && keptMarkBox
        ? extractKeptLogoLayer(source, keptMark, keptMarkBox, background)
        : null;
    const alreadyHadReplacementLogo = logosPolicy === 'replace' && verifiedPlainMark !== null && (
      verifiedPlainMark.template === 'replacement-logo'
      || (decodedReplacementMark !== null
        && verifiedPlainMark.corner === decodedReplacementMark.corner
        && matchReplacementMarkOnSource(source, decodedReplacementMark)?.status === 'matched')
    );
    const newReplacement = logosPolicy === 'replace' && !alreadyHadReplacementLogo;
    if (logo && !newReplacement && !logoVisibleOnBackground(logo, background)) return refuse('mark-not-visible');

    const toneLuts = localMethodToneLuts(operations);
    const refractiveTrimap = subject?.route === STUDIO_GLASS_SUBJECT_ROUTE, outlineFound = outlineWasSeen(subject?.route);
    const pixelOptions = localMethodPixelOptions(cleanSource.rgba, mask, outlineFound);
    let preflight: LocalMethodRasterCandidate = { source, width: target.width, height: target.height, mask, transform, background, shadow,
      effects, ...(logo ? { logo } : {}), ...shownBy(subject?.route) };
    const deferred = output === 'review' && framed && Math.max(target.width, target.height) > LOCAL_METHOD_REVIEW_EDGE;
    // Measured placement prepares the ink and geometry together in the logo layer.
    const reviewArtwork = placement ? null : decodedReplacementMark;
    let reviewFrame: LocalMethodRasterCandidate | undefined;
    let logoClearance: LocalMethodDerivedSummary['logoClearance'];
    if (logo && framingOptions && reservedMark && outlineRoute) {
      const fullBand = { ...framingOptions, useFullBand: true };
      const fullBandTransform = planLocalMethodLayout(box, source, target, margin, clippedEdges, fullBand);
      // The outline clearance proof covers the shifted transform, so a rectangular logo constraint is unnecessary here.
      const fullBaseline = fullBandTransform && baseline !== undefined
        ? alignApprovedBaseline(fullBandTransform, baseline, contactY, margin, null, sourceClipped) : null;
      const full = fullBaseline?.transform ?? fullBandTransform;
      const fullMeetsMinimum = whenTooSmall !== 'keep-size'
        || !isLocalMethodMarginAdjusted(box, source, target, margin, clippedEdges, fullBand)
        || keepSizeMeetsMinimumFill(box, target, margin, clippedEdges, keepSizeMinFill);
      const sourceForeground = full && fullMeetsMinimum && full.scale <= maxEnlargement + 1e-6
        && (overlapsMarkClearance(full.placedBox, reservedMark, target)
          || fullBandTransform && overlapsMarkClearance(fullBandTransform.placedBox, reservedMark, target))
        ? nativeLogoClearanceForeground(source, outlineRoute) : null;
      if (full && sourceForeground) {
        const native = measureLocalMethodRaster('prepare.logo-clearance', () => measureProjectedLogoClearance(
          logo, source, mask, full, sourceForeground));
        if (native.testedPixels && native.intersectingPixels === 0) {
          const proposed = { ...preflight, transform: full };
          const reduced = deferred ? localMethodReviewFrame(proposed, cleanSource, working, reviewArtwork) : undefined;
          const review = reduced?.logo ? measureProjectedLogoClearance(reduced.logo, working, reduced.mask, reduced.transform) : undefined;
          if (!review || review.testedPixels && review.intersectingPixels === 0) {
            if (fullBaseline) receipt = { ...receipt, baseline: fullBaseline.evidence };
            framingOptions = fullBand;
            preflight = proposed;
            reviewFrame = reduced;
            logoClearance = { native, ...(review ? { review } : {}) };
          }
        }
      }
    }
    // A full band that overlaps the mark's rectangle needs a positive outline proof before rasterization.
    if (rectangularMarkOverlap && !logoClearance) return refuse('mark-overlap');
    const rasterPlan: LocalMethodDeferredRaster = {
      ...(logosPolicy === 'remove' && verifiedPlainMark
        ? { removedMarkCorner: projectedLocalMethodMarkCorner(verifiedPlainMark.box, preflight.transform, target) } : {}),
      ...(logosPolicy === 'remove' || options?.releaseRetryOfRemoveLook ? { logosRemoved: true as const } : {}),
      ...(cleanedPixels ? { cleanedRgba: cleanedPixels } : {}),
      margin, requiresSubject, maxMainPieces,
      ...(clippedEdges ? { clippedEdges } : {}),
      ...(framingOptions ? { framingOptions } : {}),
    };
    const programResult = options?.roleProgram && !deferred
      ? await renderLocalMethodProgram({ template: options.roleProgram, source, cleanSource, candidate: preflight, rasterPlan,
          sweep, toneLuts, refractiveTrimap, outlineFound, framed, anchored, borderContact: edgeContact,
          margin, backgroundHex: target.background, pixelDigest })
      : null;
    if (programResult) options?.onProgramRendered?.(programResult.program, programResult.placement);
    const rendered: (Raster & { readonly replacementLogoVisibility?: ReplacementLogoVisibilityAdvisory }) | null =
      programResult ? null : measureLocalMethodRaster('prepare.render-candidate', () => deferred
        ? renderLocalMethodReview(reviewFrame ?? localMethodReviewFrame(preflight, cleanSource, working, reviewArtwork),
            cleanSource, working, sweep, toneLuts, refractiveTrimap, newReplacement, mask, pixelOptions)
        : anchored || shadow === 'add' && framed ? renderLocalMethodFrame(preflight, cleanSource, sweep, toneLuts, refractiveTrimap, pixelOptions) : null);
    const raster: Raster = programResult?.raster ?? rendered ?? await renderLocalBackground({ ...cleanSource, subjectAlpha: mask, refractiveTrimap,
      fill: { rgb: background, hex: target.background, label: 'Local method', transparent: false, frameSubject: true, margin, shadow: shadow === 'add' ? 'none' : shadow },
      hasFace: false, sourceBorderContact: edgeContact, matteConfidence: 'high', sweep, toneLuts,
      targetSize: target, transform: preflight.transform, filterStudioShadowStrokes: true, ...pixelOptions, includeResampledSource: false });
    if (rasterPlan.removedMarkCorner) {
      const cornerResidual = measureLocalMethodCornerResidual(raster, background, rasterPlan.removedMarkCorner);
      receipt = { ...receipt, logoRemoval: { cornerResidual } };
      if (cornerResidual > 0.015) rasterHold = 'logo-residual';
    }
    const inspection = programResult?.inspection ?? (deferred || rasterHold ? null : inspectLocalMethodRaster(raster, rasterPlan, preflight, cleanSource, sweep));
    rasterHold ??= inspection?.failure ?? outline?.held ?? null;

    const values = inspection?.values ?? new Map<GeneralImageMethodRecipeCheck['metric'], number | null>();
    // Leftover backdrop is measured on the pixels Keep will use, whatever the reduced draft shows: thin leftovers blend away in it.
    const leftover = deferred && !rasterHold ? measureBackdropAtEdge({ ...cleanSource, subjectAlpha: mask, background, sweep, toneLuts, refractiveTrimap, ...pixelOptions }) : 0;
    if (leftover) values.set('background-residual', leftover);
    let newlyClipped = 0, subjectChannels = 0;
    if (artifact.checks.some(check => check.metric === 'tone-clipping')) {
      for (let i = 0; i < n; i++) if (mask[i]! >= 200) for (let c = 0; c < 3; c++) {
        const before = source.rgba[i * 4 + c]!, after = toneLuts?.[c][before] ?? before;
        if ((after === 255 && before < 255) || (after === 0 && before > 0)) newlyClipped++;
        subjectChannels++;
      }
      values.set('tone-clipping', subjectChannels ? newlyClipped / subjectChannels : null);
    }
    // The matte and its dimensions are the same on the original and cleaned source grids.
    const preservedBounds = requiresSubject && !frame ? wholeProductBounds(mask, source) : box;
    const { transform: chosen } = preflight;
    const admittedFitsFrame = preservedBounds !== null
      && chosen.scale * preservedBounds.x + chosen.translateX >= -1e-5
      && chosen.scale * (preservedBounds.x + preservedBounds.width) + chosen.translateX <= target.width + 1e-5
      && chosen.scale * preservedBounds.y + chosen.translateY >= -1e-5
      && chosen.scale * (preservedBounds.y + preservedBounds.height) + chosen.translateY <= target.height + 1e-5;
    values.set('source-preservation', admittedFitsFrame && chosen.placedBox.left >= 0 && chosen.placedBox.top >= 0 && chosen.placedBox.right <= target.width && chosen.placedBox.bottom <= target.height && await sha256Bytes(source.rgba) === pixelDigest ? 0 : 1);
    // Left empty for a raster hold, so `refuse` reports every check as not measured, for that reason.
    const checks = rasterHold ? [] : artifact.checks.map(check => readLocalMethodCheck(check, values, numeric, refractiveTrimap, !!deferred));
    if (!deferred && !programResult) compositeLocalContactShadow(raster, background);
    const previewRgba = programResult?.preview ?? (deferred ? raster.rgba : logo ? compositeLogoOverPreview(raster.rgba, raster.width, logo) : raster.rgba);
    const replacementLogoVisibility = deferred ? rendered?.replacementLogoVisibility : newReplacement && logo
      ? measureReplacementLogoVisibility(logo, raster.rgba, previewRgba, raster.width, background) : undefined;
    const enlargement = chosen.scale > 1.000001 ? Math.round(chosen.scale * 1000) / 1000 : 1;
    const marginAdjusted = framingOptions ? isLocalMethodMarginAdjusted(box, source, target, margin, clippedEdges, framingOptions) : false;
    const fillX = (chosen.placedBox.right - chosen.placedBox.left) / target.width;
    const fillY = (chosen.placedBox.bottom - chosen.placedBox.top) / target.height;
    const effectiveMargin = Math.round(Math.max(0, (1 - Math.max(fillX, fillY)) / 2) * 10000) / 10000;
    const markAction: LocalMethodDerivedSummary['markAction'] = logosPolicy === 'replace'
      ? (alreadyHadReplacementLogo ? 'kept' : 'replaced')
      : verifiedPlainMark
        ? (logosPolicy === 'remove' ? 'removed' : 'kept')
        : validatedMark.markNotCheckedReason
          ? 'not-checked'
          : 'none';
    const derived: LocalMethodDerivedSummary = {
      transform: chosen,
      operations,
      enlargement,
      marginAdjusted,
      ...(marginAdjusted ? { effectiveMargin } : {}),
      ...(marginTextOutcome.marginTextLeftOut ? { marginTextLeftOut: true as const } : {}),
      markAction,
      ...(logoClearance ? { logoClearance } : {}),
      ...(validatedMark.markNotCheckedReason
        ? { markNotCheckedReason: validatedMark.markNotCheckedReason }
        : {}),
    };
    const logoDigest = logo ? await sha256Bytes(logo.rgba) : undefined;
    // Review draws a held photo again when its receipt names a picture, from the photo and the Look alone. With a learned mark,
    // a logo to remove or a cutout made elsewhere that is another picture, so a raster hold names its own only without them.
    const namesPicture = !rasterHold || logosPolicy === 'keep' && !verifiedPlainMark && PHOTO_CUTOUT_ROUTES.has(subject?.route ?? '');
    receipt = { ...receipt, checks, derived, ...(raster.shadowLeftOut ? { shadowLeftOut: true as const } : {}), ...(namesPicture ? { outputPixelDigest: await sha256Bytes(previewRgba) } : {}), ...(logoDigest ? { logoDigest } : {}),
      ...(replacementLogoVisibility ? { replacementLogoVisibility } : {}) };
    const candidate: LocalMethodCandidate = {
      ...preflight,
      ...(deferred ? { shadowAlpha: null } : localMethodShadowLayer(raster)),
      preview: { width: raster.width, height: raster.height, rgba: previewRgba },
      ...(deferred ? { deferredRaster: rasterPlan } : {}),
    };
    draft = candidate;
    const maskDigest = await sha256Bytes(mask);
    receipt = {
      ...receipt,
      maskDigest,
      planDigest: await sha256Text(canonicalStableJson(localMethodPlanPayload({
        methodDigest: receipt.methodDigest,
        invocationDigest: receipt.invocationDigest,
        pixelDigest,
        maskDigest,
        transform: chosen,
        background,
        shadow,
        effects,
        derived,
        ...(logo && logoDigest ? { logo: { width: logo.width, height: logo.height, box: logo.box, rgbaDigest: logoDigest } } : {}),
      }))),
    };
    if (rasterHold) return refuse(rasterHold);
    if (performance.now() - start > artifact.limits.milliseconds) return refuse('execution-time-limit');
    const failures = localMethodRasterFailures(checks, refractiveTrimap, inspection);
    if (failures.length) return refuse(...failures);
    return { status: deferred ? 'review-draft' : 'checks-passed', candidate, receipt };
  } catch (error) {
    reportUnexpected(error);
    draft = undefined;
    return refuse(rasterHold ?? INTERNAL_METHOD_ERROR);
  } finally {
    for (const session of ownedCapabilitySessions) {
      try {
        await session.close();
      } catch {
        // Closing a sandbox session must never mask the photo's runner outcome.
      }
    }
  }
}
