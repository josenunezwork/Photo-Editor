import { extractOverlayStrokes } from './overlayStrokeMatte';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from './layerProgramCopy';
import { buildRegularGridIndex, confirmGroundingCandidates, groundingNoun, hasGroundingAttributes, measureGroundingColour, parseExtraMarkAttributes, parseGroundingAttributes } from './groundingConfirmation';
import { proposeDetachedCornerMarks } from '@/lib/marketplace/brandMarks';
import { cutoutBorderStatistics } from '@/lib/marketplace/cutoutDetails';
import { dilate, erode } from '@/lib/marketplace/morphology';
import type { RgbaImage, Size } from '@/lib/marketplace/types';
import { upsampleAlpha8Bilinear, wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import { sliceRgbaRect } from './areaEdit';
import { containmentFenceOf, limitWriteAlpha, withContainmentFence } from './matteWriteScope';
import { growMatteOverFringe, limitChromaticMarkFringe } from './markCollarRepair';
import { CONFIDENT_SHADOW_MIN_PIXELS, detectAttachedObjectShadow, detectAttachedReflection, measureAttachedShadowConfidence } from './objectShadowGrounding';
import { MIN_RESIDUE_PIXELS } from './markResidue';
import { isRemovalRequest } from './removalRequest';
import { findSmallDefects, protectedNounsFromGoal, scatteredDefectRoute, speckLimits, type ScatteredDefectRoute } from './scatteredSpecks';
import { colorRegionQuery } from './colorRegionQuery';
import { markDetectorPrompts } from './markSegmentGrounding';
import { sameFrameSize } from './framing';
import type {
  GroundedMarkTarget,
  MatteGrid,
  MatteWriteScope,
  PartAtlas,
  PartAtlasPartMeta,
  PartGridCell,
  PartGridIndex,
  GroundingBrightnessModifier,
  GroundingColourName,
  PartId,
  PartQuery,
  PartRef,
  PixelRect,
} from './layerProgramTypes';
import { framingProductMatte, separateFramingCastShadow } from './localFrameSubject';
import type { LocalPhotoFrameFacts } from './localFrameRunner';
import { computeHolesOf, computeRing, matteWriteScope, projectWriteScope } from './matteExpr';
import { deriveClassicalSubject, estimateStudioSweepField, STUDIO_GLASS_SUBJECT_ROUTE } from './methodLocalSubject';
import { detectCornerBrandMark, prepareBrandMarkPixels } from './logoPlacement';
import { repairGeneralImageCorner, type GeneralImageCornerRepair } from './operationRaster';
import type { GeneralImageOperationScene, OperationCorner } from './operationRegistry';
import type { GeneralImageOperationFacts } from './operationSceneFacts';
import { groundNativeChromaticMark, nativeMarkMaskInRoi } from './nativeMarkGrounding';
import { detectNeutralOverlayStrokes, explicitAchromaticCaption, isNeutralOverlayQuery, measureNeutralOverlay,
  nativeOverlayCropAllowed, remeasureNativeOverlay, type AchromaticCaptionColour } from './neutralOverlayGrounding';
import { inferRequestedTextBadgeColour, overlayStrokeFootprint } from './overlayStrokeFootprint';
import { groundMarkStrokeWithInkCoverage } from './overlayInkCoverage';
import { decodeGeneralImagePixels, renderGeneralImagePreviewFromBytes } from './pixels';
import {
  SCENE_MODEL_GRID,
  SCENE_MODEL_LIMITS,
  SCENE_MODEL_VERSION,
  type BuildSceneModelInput,
  type NumberedScenePart,
  type PartGroundingResult,
  type SceneGeometry,
  type SceneModel,
  type SceneModelCacheKey,
  type SceneModelDescription,
  type SceneModelOperationSceneOptions,
  type SceneModelTierState,
  type SceneModelTools,
  type SceneNativeRoiMask,
  type SceneNormalizedBox,
  type ScenePart,
  type PartGroundingContext,
  type ScenePartCropOptions,
  type ScenePartDescription,
  type ScenePartKind,
  type ScenePartMaskHandle,
  type ScenePartName,
  type ScenePartQuery,
  type ScenePartRelation,
  type ScenePixelBox,
  type ScenePixelOwnershipMap,
  type SceneRawSegmentMask,
  type SceneSurfaceDescriptor,
} from './sceneModelTypes';
import {
  analyzePartSurface,
  buildScenePartBounds,
  deriveSceneRelations,
  extractAutoHardwareMask,
  extractDetachedMarginMarks,
  extractInteriorHolesMask,
  extractSurroundContrastMarkMask,
  isolatedSourceProductMask,
  maskBoundingBox,
  measureSceneGeometry,
  mergeWholeProductMasks,
  normalizedBoxToPixelBox,
  refineMaskToNativeRoi,
} from './sceneModelAnalysis';
import { requestedRecolorTarget } from './targetColorResolver';
import {
  detectStraightStructuralLines,
  detectWholeFrameStructuralLines,
  isStructuralLineProtectionNoun,
} from './structuralLineProtection';
import { formatSceneModelSummary } from './sceneModelProtocol';
import { GENERAL_IMAGE_LAYER_PROGRAM_PROTECTED_PROMPTS } from './deliveryGateTypes';
import type { GeneralImagePixels, GeneralImagePreview } from './types';

// The delivery gate asks SAM for these exact strings; the same text shares the worker's SAM text cache.
const PROTECTION_FACE_PROMPT = GENERAL_IMAGE_LAYER_PROGRAM_PROTECTED_PROMPTS[1];

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Constants, fingerprints, and mask helpers — Thresholds, priorities, corner specks, shadows, and plane masks.
//   2. SceneModel implementation — Numbered part store, Tier-1 PartQuery grounding, PartAtlas, and planner/gate views.
//   3. Tier-0 builder and cache — Synchronous device Tier-0 scene assembly and LRU SceneModelCache.
// Search for "── N." to jump.

// ── 1. Constants, fingerprints, and mask helpers ────────────────────────────
const MARK_EDGE_PADDING = 5;
const MARK_HALO_MAX_EXTRA = 12;
const MARK_HALO_CLEAN_TOLERANCE = 3;
const MARK_HALO_GAP_BRIDGE = 3;
const MARK_BACKDROP_EDGE_TOLERANCE = 18;
const MARK_OUTER_EDGE_SWEEP = 16;
/** How far a person mask may grow past its own edge over a measured fringe. */
const PERSON_FRINGE_REACH = 4;
const ALIAS_MARK_PROTECTED_KINDS: ReadonlySet<ScenePartKind> = new Set([
  'logo', 'label', 'hardware', 'glass-pane', 'product-subpart', 'person',
]);
const PRINTED_PRODUCT_LABEL = /\b(?:printed\s+(?:product\s+)?(?:brand(?:ing)?|labels?|logos?)|product\s+(?:branding|labels?|logos?)|brand\s+print)\b/i;
const EXPLICIT_NEUTRAL_OVERLAY_NOUN = /\b(?:white|gr[ae]y|black|silver|neutral|achromatic|emboss\w*|engrav\w*|bevel\w*|translucent|semi-?transparent|faint)\b(?:\s+[\w'-]+){0,2}\s+\b(?:texts?|lettering|words?|watermarks?|overlays?|captions?|badges?|stickers?|seals?|logos?|emblems?|marks?|labels?|stamps?)\b/i;
const WHOLE_PRODUCT_NOUN = /^(?:(?:whole|entire)\s+\S.*|[\p{L}\p{N} -]+\s(?:unit|assembly))$/iu;
const PART_OR_GROUP_NOUN = /\bof\b|\b(?:badge|caption|decal|door|drawer|handle|label|logo|mark|pane|panel|sticker|text|watermark)s?$/i;
// Parts a scattered-speck search never enters: anything that is an object, never the surface the specks lie on.
const SCATTERED_PROTECTED_KINDS: ReadonlySet<ScenePartKind> = new Set(['product', 'product-subpart', 'hardware', 'text',
  'mark', 'label', 'logo', 'glass-pane', 'person', 'occluder']);
const CORNER_SPECK_MIN_DIFF = 4;
const CORNER_SPECK_MAX_DIFF = 28;
const CORNER_SPECK_MIN_PEAK = 10;
const CORNER_SPECK_MIN_PIXELS = 16;
const CORNER_SPECK_MAX_INSET_FRACTION = 0.04;

const OWNERSHIP_PRIORITY: Readonly<Record<ScenePartKind, number>> = Object.freeze({
  person: 100,
  text: 95,
  mark: 92,
  logo: 90,
  label: 88,
  occluder: 85,
  hardware: 82,
  'glass-pane': 80,
  'product-subpart': 75,
  'interior-hole': 70,
  product: 60,
  'contact-shadow': 45,
  'cast-shadow': 40,
  floor: 30,
  wall: 25,
  custom: 50,
  backdrop: 10,
});

function scopedFindKind(withinPart: ScenePart | null): 'custom' | 'product-subpart' {
  return !withinPart || withinPart.kind === 'floor' || withinPart.kind === 'wall' || withinPart.kind === 'backdrop'
    ? 'custom'
    : 'product-subpart';
}

/** Deterministic 256-bit fingerprint for synchronous Tier-0 caching when no precomputed SHA-256 is supplied. */
function fastFingerprintHex(bytes: Uint8Array): string {
  let h0 = 0x811c9dc5;
  let h1 = 0x9e3779b9;
  let h2 = 0x85ebca6b;
  let h3 = 0xc2b2ae35;
  let h4 = 0x27d4eb2f;
  let h5 = 0x165667b1;
  let h6 = 0xd3a2646c;
  let h7 = 0xfd7046c5;
  const len = bytes.length;
  const step = len > 1_048_576 ? Math.floor(len / 262_144) : 1;
  for (let i = 0; i < len; i += step) {
    const b = bytes[i]!;
    h0 = Math.imul(h0 ^ b, 0x01000193);
    h1 = Math.imul(h1 ^ (b + (i & 255)), 0x85ebca6b);
    h2 = Math.imul(h2 ^ ((b << 3) ^ (i >>> 8)), 0xc2b2ae35);
    h3 = Math.imul(h3 ^ (b + 17), 0x27d4eb2f);
    h4 = (Math.imul(h4, 31) + b + i) | 0;
    h5 = Math.imul(h5 ^ (b ^ 0x5a), 0x165667b1);
    h6 = (Math.imul(h6, 37) ^ (b << 5) ^ i) | 0;
    h7 = Math.imul(h7 ^ (b + 131), 0x01000193);
  }
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, '0');
  return `${hex(h0 ^ len)}${hex(h1)}${hex(h2)}${hex(h3)}${hex(h4)}${hex(h5)}${hex(h6)}${hex(h7)}`;
}

export function sceneModelCacheKey(key: SceneModelCacheKey): string {
  return `${key.documentRevision}::${key.sourceSha256}::${key.maskSha256 ?? ''}`;
}

export function createScenePartMaskHandle(options: {
  readonly workingAlpha: Uint8Array;
  readonly working: Size;
  readonly native: Size;
  readonly nativeRoi?: SceneNativeRoiMask | null;
  readonly maskSha256?: string;
  readonly regionId?: string;
  readonly alreadyGrown?: true;
}): ScenePartMaskHandle {
  const { workingAlpha, working, native, regionId, alreadyGrown } = options;
  const nativeRoi = options.nativeRoi ?? null;
  const sha = options.maskSha256 ?? fastFingerprintHex(workingAlpha);
  const retainedBytes = workingAlpha.byteLength + (nativeRoi?.alpha.byteLength ?? 0);

  return Object.freeze({
    workingWidth: working.width,
    workingHeight: working.height,
    nativeWidth: native.width,
    nativeHeight: native.height,
    maskSha256: sha,
    ...(regionId ? { regionId } : {}),
    ...(alreadyGrown ? { alreadyGrown } : {}),
    nativeRoi,
    retainedBytes,
    resolveWorkingMask(): Uint8Array {
      return workingAlpha;
    },
    resolveNativeMask(sourceNative?: RgbaImage): Uint8Array {
      if (sameFrameSize(working, native)) return workingAlpha;
      const fullRoi: ScenePixelBox = { x: 0, y: 0, width: native.width, height: native.height };
      return nativeRoi ? nativeMarkMaskInRoi(nativeRoi, fullRoi)
        : refineMaskToNativeRoi(workingAlpha, working, native, fullRoi, sourceNative);
    },
    resolveNativeRoiMask(roi: ScenePixelBox, sourceNativeCrop?: RgbaImage): Uint8Array {
      if (nativeRoi) return nativeMarkMaskInRoi(nativeRoi, roi);
      return refineMaskToNativeRoi(workingAlpha, working, native, roi, sourceNativeCrop);
    },
  });
}

function expandCornerBox(
  image: RgbaImage,
  initial: ScenePixelBox,
  background: readonly [number, number, number],
  corner: OperationCorner,
): ScenePixelBox {
  let x0 = initial.x, y0 = initial.y, x1 = initial.x + initial.width, y1 = initial.y + initial.height;
  const maxExtra = Math.min(18, Math.max(MARK_HALO_MAX_EXTRA, Math.round(Math.min(image.width, image.height) * 0.025)));
  const maxDiffAt = (x: number, y: number): number => {
    const i = (y * image.width + x) * 4;
    if (image.data[i + 3] !== 255) return 255;
    return Math.max(
      Math.abs(image.data[i]! - background[0]),
      Math.abs(image.data[i + 1]! - background[1]),
      Math.abs(image.data[i + 2]! - background[2]),
    );
  };
  const rowStats = (y: number, left: number, right: number) => {
    let worst = 0;
    for (let x = left; x < right; x++) worst = Math.max(worst, maxDiffAt(x, y));
    return worst;
  };
  const colStats = (x: number, top: number, bottom: number) => {
    let worst = 0;
    for (let y = top; y < bottom; y++) worst = Math.max(worst, maxDiffAt(x, y));
    return worst;
  };
  const rowSafe = (y: number, left: number, right: number) =>
    rowStats(y, Math.max(0, left - 1), Math.min(image.width, right + 1));
  const colSafe = (x: number, top: number, bottom: number) =>
    colStats(x, Math.max(0, top - 1), Math.min(image.height, bottom + 1));
  for (let pad = 0; pad < MARK_EDGE_PADDING; pad++) {
    if (y0 > 1 && rowSafe(y0 - 1, x0, x1) <= MARK_BACKDROP_EDGE_TOLERANCE && rowSafe(y0 - 2, x0, x1) <= MARK_BACKDROP_EDGE_TOLERANCE) y0 -= 1;
    if (y1 < image.height - 1 && rowSafe(y1, x0, x1) <= MARK_BACKDROP_EDGE_TOLERANCE && rowSafe(y1 + 1, x0, x1) <= MARK_BACKDROP_EDGE_TOLERANCE) y1 += 1;
    if (x0 > 1 && colSafe(x0 - 1, y0, y1) <= MARK_BACKDROP_EDGE_TOLERANCE && colSafe(x0 - 2, y0, y1) <= MARK_BACKDROP_EDGE_TOLERANCE) x0 -= 1;
    if (x1 < image.width - 1 && colSafe(x1, y0, y1) <= MARK_BACKDROP_EDGE_TOLERANCE && colSafe(x1 + 1, y0, y1) <= MARK_BACKDROP_EDGE_TOLERANCE) x1 += 1;
  }
  const stepOut = (limit: number, statAt: (offset: number) => number, canMove: (steps: number) => boolean): number => {
    let moved = 0;
    while (moved < limit) {
      let found = 0;
      let safe = true;
      for (let look = 1; look <= MARK_HALO_GAP_BRIDGE + 1 && moved + look <= limit; look++) {
        if (!canMove(moved + look)) { safe = false; break; }
        const cur = statAt(moved + look);
        const buf = statAt(moved + look + 1);
        if (cur > MARK_BACKDROP_EDGE_TOLERANCE || buf > MARK_BACKDROP_EDGE_TOLERANCE) { safe = false; break; }
        if (cur > MARK_HALO_CLEAN_TOLERANCE) { found = look; break; }
      }
      if (!safe || found === 0) break;
      moved += found;
    }
    return moved;
  };
  y0 -= stepOut(maxExtra, off => rowSafe(y0 - off, x0, x1), steps => y0 - steps >= 1);
  y1 += stepOut(maxExtra, off => rowSafe(y1 + off - 1, x0, x1), steps => y1 + steps <= image.height - 1);
  x0 -= stepOut(maxExtra, off => colSafe(x0 - off, y0, y1), steps => x0 - steps >= 1);
  x1 += stepOut(maxExtra, off => colSafe(x1 + off - 1, y0, y1), steps => x1 + steps <= image.width - 1);
  const topSweepLimit = corner.startsWith('top') ? MARK_OUTER_EDGE_SWEEP : 4;
  const bottomSweepLimit = corner.startsWith('bottom') ? MARK_OUTER_EDGE_SWEEP : 4;
  const leftSweepLimit = corner.endsWith('left') ? MARK_OUTER_EDGE_SWEEP : 4;
  const rightSweepLimit = corner.endsWith('right') ? MARK_OUTER_EDGE_SWEEP : 4;
  if (y0 > 0 && y0 <= topSweepLimit) {
    const vals = Array.from({ length: y0 }, (_, y) => rowSafe(y, x0, x1));
    if (vals.every(w => w <= MARK_BACKDROP_EDGE_TOLERANCE) && (y0 <= 4 || vals.some(w => w > 2))) y0 = 0;
  }
  if (y1 < image.height && image.height - y1 <= bottomSweepLimit) {
    const vals = Array.from({ length: image.height - y1 }, (_, dy) => rowSafe(y1 + dy, x0, x1));
    if (vals.every(w => w <= MARK_BACKDROP_EDGE_TOLERANCE) && (image.height - y1 <= 4 || vals.some(w => w > 2))) y1 = image.height;
  }
  if (x0 > 0 && x0 <= leftSweepLimit) {
    const vals = Array.from({ length: x0 }, (_, x) => colSafe(x, y0, y1));
    if (vals.every(w => w <= MARK_BACKDROP_EDGE_TOLERANCE) && (x0 <= 4 || vals.some(w => w > 2))) x0 = 0;
  }
  if (x1 < image.width && image.width - x1 <= rightSweepLimit) {
    const vals = Array.from({ length: image.width - x1 }, (_, dx) => colSafe(x1 + dx, y0, y1));
    if (vals.every(w => w <= MARK_BACKDROP_EDGE_TOLERANCE) && (image.width - x1 <= 4 || vals.some(w => w > 2))) x1 = image.width;
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/**
 * Per-channel `q` percentile of an opaque window: the value at index `floor(n * q)` of the sorted channel,
 * read from 256-bin counts. Null when any window pixel has alpha under 240. Exported for tests.
 */
export function cornerWindowPercentileRgb(
  image: RgbaImage, wx: number, wy: number, ww: number, wh: number, q: number,
): [number, number, number] | null {
  const counts = new Uint32Array(768);
  for (let ly = 0; ly < wh; ly++) {
    for (let p = ((wy + ly) * image.width + wx) * 4, end = p + ww * 4; p < end; p += 4) {
      if (image.data[p + 3]! < 240) return null;
      counts[image.data[p]!]++; counts[256 + image.data[p + 1]!]++; counts[512 + image.data[p + 2]!]++;
    }
  }
  const rank = Math.floor(ww * wh * q);
  const channel = (offset: number) => {
    let seen = 0, value = 0;
    while (value < 255 && (seen += counts[offset + value]!) <= rank) value++;
    return value;
  };
  return [channel(0), channel(256), channel(512)];
}

function proposeDetachedCornerSpecks(
  image: RgbaImage,
  corner: OperationCorner,
): { readonly box: ScenePixelBox; readonly backgroundRgb: readonly [number, number, number] } | null {
  if (image.width < 120 || image.height < 120 || image.data.length !== image.width * image.height * 4) return null;
  const isRight = corner.endsWith('right');
  const isBottom = corner.startsWith('bottom');
  const ww = Math.max(24, Math.round(image.width * 0.34));
  const wh = Math.max(16, Math.round(image.height * 0.16));
  const wx = isRight ? image.width - ww : 0;
  const wy = isBottom ? image.height - wh : 0;
  const bg = cornerWindowPercentileRgb(image, wx, wy, ww, wh, 0.8);
  if (!bg) return null;
  if (Math.min(...bg) < 180 || Math.max(...bg) - Math.min(...bg) > 30) return null;
  const diffMap = new Uint8Array(ww * wh);
  const product = new Uint8Array(ww * wh);
  let cleanCount = 0;
  for (let ly = 0; ly < wh; ly++) {
    for (let lx = 0; lx < ww; lx++) {
      const p = ((wy + ly) * image.width + wx + lx) * 4;
      const d = Math.max(Math.abs(image.data[p]! - bg[0]), Math.abs(image.data[p + 1]! - bg[1]), Math.abs(image.data[p + 2]! - bg[2]));
      const idx = ly * ww + lx;
      diffMap[idx] = d;
      if (d <= MARK_BACKDROP_EDGE_TOLERANCE) cleanCount++;
      if (d > CORNER_SPECK_MAX_DIFF) product[idx] = 1;
    }
  }
  if (cleanCount / (ww * wh) < 0.55) return null;
  const prodGuard = new Uint8Array(ww * wh);
  for (let ly = 0; ly < wh; ly++) {
    for (let lx = 0; lx < ww; lx++) {
      if (!product[ly * ww + lx]) continue;
      for (let dy = -3; dy <= 3; dy++) {
        const ny = ly + dy;
        if (ny < 0 || ny >= wh) continue;
        for (let dx = -3; dx <= 3; dx++) {
          const nx = lx + dx;
          if (nx < 0 || nx >= ww) continue;
          prodGuard[ny * ww + nx] = 1;
        }
      }
    }
  }
  const maxInsetX = Math.max(4, Math.round(image.width * CORNER_SPECK_MAX_INSET_FRACTION));
  const maxInsetY = Math.max(4, Math.round(image.height * CORNER_SPECK_MAX_INSET_FRACTION));
  const evalRect = (rx0: number, ry0: number, rx1: number, ry1: number) => {
    if (rx1 <= rx0 || ry1 <= ry0) return null;
    let count = 0, peak = 0;
    let sx0 = rx1, sy0 = ry1, sx1 = rx0, sy1 = ry0;
    for (let ly = ry0; ly < ry1; ly++) {
      for (let lx = rx0; lx < rx1; lx++) {
        const idx = ly * ww + lx;
        if (prodGuard[idx]) return null;
        const d = diffMap[idx]!;
        if (d >= CORNER_SPECK_MIN_DIFF && d <= CORNER_SPECK_MAX_DIFF) {
          count++;
          if (d > peak) peak = d;
          if (lx < sx0) sx0 = lx;
          if (lx + 1 > sx1) sx1 = lx + 1;
          if (ly < sy0) sy0 = ly;
          if (ly + 1 > sy1) sy1 = ly + 1;
        }
      }
    }
    if (count < CORNER_SPECK_MIN_PIXELS || peak < CORNER_SPECK_MIN_PEAK || sx1 <= sx0 || sy1 <= sy0) return null;
    const box = { x: wx + sx0, y: wy + sy0, width: sx1 - sx0, height: sy1 - sy0 };
    const insetX = isRight ? image.width - (box.x + box.width) : box.x;
    const insetY = isBottom ? image.height - (box.y + box.height) : box.y;
    if (insetX > maxInsetX || insetY > maxInsetY || box.width < 16 || box.width < box.height) return null;
    return { count, peak, box };
  };
  let safeYStart = 0, safeYEnd = wh;
  let safeXStart = 0, safeXEnd = ww;
  for (let ly = 0; ly < wh; ly++) {
    for (let lx = 0; lx < ww; lx++) {
      if (!prodGuard[ly * ww + lx]) continue;
      if (isBottom) safeYStart = Math.max(safeYStart, ly + 1);
      else safeYEnd = Math.min(safeYEnd, ly);
      if (isRight) safeXStart = Math.max(safeXStart, lx + 1);
      else safeXEnd = Math.min(safeXEnd, lx);
    }
  }
  const horiz = evalRect(0, safeYStart, ww, safeYEnd);
  const vert = evalRect(safeXStart, 0, safeXEnd, wh);
  const picked = horiz && vert ? (horiz.peak >= vert.peak ? horiz : vert) : (horiz ?? vert);
  return picked ? { box: picked.box, backgroundRgb: bg } : null;
}

function isAdmittedTextMask(mask: SceneRawSegmentMask): boolean {
  return !mask.unreliable && !mask.cleanupGuarded && mask.score >= SCENE_MODEL_LIMITS.minSamScore;
}

// A 0.55-0.79 detection (a small plug, a thin cable) is real often enough to use, but only where the person's own
// pointer box agrees: at least this much of the mask lies inside the near box.
const MIN_SAM_CORROBORATED_SCORE = 0.55;

/** Person-facing reasons for the click, speck, shadow and colour queries a repair or diff turn can ask. */
const QUERY_COPY = Object.freeze({
  samPointsUnavailable: 'Couldn\u2019t outline a part from clicks on this device.',
  samPointsMissed: 'Couldn\u2019t outline a part that covers those clicks and keeps clear of the excluded ones.',
  scopeMissing: 'Couldn\u2019t find the part that query depends on.',
  specksTexture: 'The surface\u2019s own texture looks like specks here, so I left it alone.',
  specksNone: 'Couldn\u2019t see any small specks there to remove.',
  shadowMissing: 'Couldn\u2019t measure a shadow attached to that part.',
  colorRegionNone: 'Couldn\u2019t find that colour there.',
  colorRegionFlood: 'That colour fills most of the box, so it is the surface, not a mark on it.',
  overlayStrokesWeak: 'The lettering is too close to the product\u2019s own colour to tell its strokes from the product, so I left the product unchanged.',
  overlayStrokesNone: 'Couldn\u2019t find lettering or a graphic printed over that area.',
  overlayStrokesSolid: 'That colour fills a solid area there, so it is part of the product, not lettering printed over it.',
  detectorSilent: (noun: string) =>
    `The object detector isn\u2019t answering, so I couldn\u2019t locate the ${noun} and left the photo unchanged.`,
});
/** `askTextUnion` got no reply: the detector is missing, threw, timed out or said it is unavailable. */
const NO_DETECTOR_ANSWER = 'no-answer';
/** DeltaE00 tolerance of a `color-region` query that names none. */
const COLOR_REGION_DEFAULT_TOLERANCE = 10;
/** A `color-region` match larger than this share of its padded box is the surface, not a mark on it. */
const COLOR_REGION_MAX_BOX_FRACTION = 0.6;
/** The least padding around a `color-region` box when its flood test is measured. */
const COLOR_REGION_MIN_PAD_PX = 8;

/**
 * `findSmallDefects` on the rows (landscape) or columns (portrait) that hold the searched area, padded past every
 * filter's reach. The strip keeps the frame's long edge, so speck size limits, halo and protection margin are the
 * full frame's; nothing outside the strip can be found or written. Returns full-frame planes.
 */
export function findSmallDefectsInStrip(input: {
  readonly source: RgbaImage;
  readonly surface: Uint8Array | null;
  readonly protect: Uint8Array | null;
  readonly within: Uint8Array | null;
  readonly polarity: 'light' | 'dark' | null;
  /** Whether at least two specks must be found; one is enough when the search is a box around a missed speck. */
  readonly plural: boolean;
}): ReturnType<typeof findSmallDefects> {
  const { source } = input;
  const { width, height } = source;
  const rows = width >= height;
  const searched = (i: number) => (!input.surface || input.surface[i]) && (!input.within || input.within[i]! >= 128);
  let lo = rows ? height : width, hi = -1;
  for (let i = 0; i < width * height; i++) {
    if (!searched(i)) continue;
    const x = i % width, at = rows ? (i - x) / width : x;
    if (at < lo) lo = at;
    if (at > hi) hi = at;
  }
  const whole = () => findSmallDefects(input);
  if (hi < 0) return whole();
  const pad = 3 * speckLimits(width, height).maxDiameter + 8;
  const short = rows ? height : width;
  const start = Math.max(0, lo - pad), end = Math.min(short, hi + pad + 1);
  if (end - start >= short * 0.85) return whole();
  const sw = rows ? width : end - start, sh = rows ? end - start : height;
  const toStrip = (i: number) => {
    const x = i % sw, y = (i - x) / sw;
    return rows ? (y + start) * width + x : y * width + x + start;
  };
  const cut = (plane: Uint8Array | null) => plane && Uint8Array.from({ length: sw * sh }, (_, i) => plane[toStrip(i)]!);
  const data = new Uint8Array(sw * sh * 4);
  for (let i = 0; i < sw * sh; i++) data.set(source.data.subarray(toStrip(i) * 4, toStrip(i) * 4 + 4), i * 4);
  const found = findSmallDefects({
    source: { width: sw, height: sh, data }, surface: cut(input.surface), protect: cut(input.protect),
    within: cut(input.within), polarity: input.polarity, plural: input.plural,
  });
  if (found.status === 'none') return found;
  const core = new Uint8Array(width * height), alpha = new Uint8Array(width * height);
  for (let i = 0; i < sw * sh; i++) { const j = toStrip(i); core[j] = found.core[i]!; alpha[j] = found.alpha[i]!; }
  return Object.freeze({ ...found, core, alpha });
}
const MIN_NEAR_OVERLAP_FOR_WEAK_MASK = 0.45;

/** What `readFallbackMarkCast` measured; `holdsCast` alone decides. */
export interface FallbackMarkCastReading {
  readonly holdsCast: boolean;
  readonly reason: string;
  readonly extraPixels: number;
  readonly shadePixels?: number;
  readonly offset?: readonly [number, number];
  readonly castFill?: number;
  readonly explained?: number;
  readonly opposite?: number;
}

/**
 * Does the fallback mask hold the mark's cast shadow that a weak (0.55-0.79) detector mask left out? Truth-free, on
 * the working source only. A cast is the mark's own silhouette displaced away from one light and multiplied darker:
 * - light: some of the fallback's extra area (fallback minus weak, off the mark's anti-aliased edge) is the surround
 *   multiplied darker with the surround's chromaticity (a product part has its own colour; under 8% darker is not a
 *   visible cast, past 70% is an opaque object);
 * - shape: at one offset, most of the weak silhouette that moves off the mark lands on those shaded pixels and most of
 *   them are that moved silhouette (a stripe or product edge has its own shape), and the opposite offset does clearly
 *   worse (one light casts to one side; a halo or texture darkens every side).
 * The fallback must also still hold the weak mask, or it found something else. (q6-castchoice, 2026-12-09)
 */
export function readFallbackMarkCast(source: RgbaImage, weak: Uint8Array, fallback: Uint8Array): FallbackMarkCastReading {
  const { width, height, data } = source;
  const n = width * height;
  const inWeak = new Uint8Array(n), extra = new Uint8Array(n), either = new Uint8Array(n);
  let weakCount = 0, kept = 0, extraCount = 0;
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let i = 0; i < n; i++) {
    const w = weak[i]! >= 128, f = fallback[i]! >= 128;
    if (w || f) either[i] = 1;
    if (w) {
      inWeak[i] = 1; weakCount++;
      if (f) kept++;
      const x = i % width, y = (i - x) / width;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    } else if (f) { extra[i] = 1; extraCount++; }
  }
  const refuse = (reason: string, more: Partial<FallbackMarkCastReading> = {}): FallbackMarkCastReading =>
    ({ holdsCast: false, reason, extraPixels: extraCount, ...more });
  if (weakCount < 4) return refuse('no weak mask');
  if (kept < CAST_FALLBACK_KEEPS_MARK * weakCount) return refuse('the fallback drops the mark');
  if (extraCount < Math.max(16, CAST_MIN_EXTRA_SHARE * weakCount)) return refuse('no extra area');

  // 1. Light: which extra pixels (off the mark's anti-aliased edge) are the surround multiplied darker.
  const luma = (i: number) => 0.299 * data[i * 4]! + 0.587 * data[i * 4 + 1]! + 0.114 * data[i * 4 + 2]!;
  const chroma = (i: number) => {
    const sum = data[i * 4]! + data[i * 4 + 1]! + data[i * 4 + 2]! + 3;
    return [(data[i * 4]! + 1) / sum, (data[i * 4 + 1]! + 1) / sum] as const;
  };
  const median = (v: number[]) => { v.sort((a, b) => a - b); return v.length ? v[v.length >> 1]! : NaN; };
  const outer = dilate(either, width, height, 1 + CAST_RING_PX);
  const inner = dilate(either, width, height, 1);
  const ringL: number[] = [], ringR: number[] = [], ringG: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!outer[i] || inner[i]) continue;
    const [r, g] = chroma(i);
    ringL.push(luma(i)); ringR.push(r); ringG.push(g);
  }
  if (ringL.length < 8) return refuse('no surround to compare');
  const surround = { luma: median(ringL), r: median(ringR), g: median(ringG) };
  if (!(surround.luma > 0)) return refuse('no surround to compare');
  const markEdge = dilate(inWeak, width, height, 1);
  const shade = new Uint8Array(n);
  let shadeCount = 0;
  for (let i = 0; i < n; i++) {
    if (!extra[i] || markEdge[i]) continue;
    const ratio = luma(i) / surround.luma;
    const [r, g] = chroma(i);
    const shift = Math.abs(r - surround.r) + Math.abs(g - surround.g) + Math.abs((r + g) - (surround.r + surround.g));
    if (ratio >= CAST_MIN_LUMA_RATIO && ratio <= CAST_MAX_LUMA_RATIO && shift <= CAST_MAX_CHROMA_SHIFT) { shade[i] = 1; shadeCount++; }
  }
  const light = { shadePixels: shadeCount };
  if (shadeCount < Math.max(16, CAST_MIN_SHADE_SHARE * weakCount)) return refuse('the extra area holds no shadow', light);

  // 2. Shape: the offset at which the weak silhouette, softened, best covers the shaded pixels.
  const reach = Math.max(2, Math.min(CAST_MAX_OFFSET_PX, Math.round(CAST_OFFSET_SHARE * Math.max(x1 - x0 + 1, y1 - y0 + 1))));
  const blur = Math.min(CAST_BLUR_MAX_PX, Math.max(CAST_BLUR_PX, Math.round(CAST_BLUR_SHARE * Math.min(x1 - x0 + 1, y1 - y0 + 1))));
  const shadeNear = dilate(shade, width, height, blur);
  const pixels: number[] = [];
  const sample = Math.max(1, Math.ceil(weakCount / 20_000));
  for (let i = 0, k = 0; i < n; i++) if (inWeak[i] && k++ % sample === 0) pixels.push(i);
  const fillAt = (dx: number, dy: number) => {
    let moved = 0, landed = 0;
    for (const i of pixels) {
      const x = (i % width) + dx, y = Math.floor(i / width) + dy;
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const j = y * width + x;
      if (inWeak[j]) continue;
      moved++;
      if (shadeNear[j]) landed++;
    }
    return moved >= CAST_MIN_MOVED_SHARE * pixels.length ? landed / moved : 0;
  };
  const stride = Math.max(1, Math.floor(reach / 12));
  let best = { dx: 0, dy: 0, fill: 0 };
  const consider = (dx: number, dy: number) => {
    if ((dx === 0 && dy === 0) || Math.abs(dx) > reach || Math.abs(dy) > reach) return;
    const fill = fillAt(dx, dy);
    if (fill > best.fill + 1e-9 || (Math.abs(fill - best.fill) <= 1e-9 && dx * dx + dy * dy < best.dx * best.dx + best.dy * best.dy)) {
      best = { dx, dy, fill };
    }
  };
  for (let dy = -reach; dy <= reach; dy += stride) for (let dx = -reach; dx <= reach; dx += stride) consider(dx, dy);
  if (stride > 1) {
    const coarse = best;
    for (let dy = coarse.dy - stride + 1; dy < coarse.dy + stride; dy++) {
      for (let dx = coarse.dx - stride + 1; dx < coarse.dx + stride; dx++) consider(dx, dy);
    }
  }
  const shifted = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!inWeak[i]) continue;
    const x = (i % width) + best.dx, y = Math.floor(i / width) + best.dy;
    if (x >= 0 && y >= 0 && x < width && y < height) shifted[y * width + x] = 1;
  }
  const castNear = dilate(shifted, width, height, blur);
  let explainedCount = 0;
  for (let i = 0; i < n; i++) if (shade[i] && castNear[i]) explainedCount++;
  const shape = {
    ...light, offset: [best.dx, best.dy] as const, castFill: best.fill, explained: explainedCount / shadeCount,
    opposite: fillAt(-best.dx, -best.dy),
  };
  if (best.fill < CAST_MIN_FILL || shape.explained < CAST_MIN_EXPLAINED) return refuse('the shadow is not the mark\u2019s shape', shape);
  if (shape.opposite > CAST_MAX_OPPOSITE_SHARE * best.fill) return refuse('the shadow lies on every side', shape);
  return { holdsCast: true, reason: 'the extra area holds the mark\u2019s cast', extraPixels: extraCount, ...shape };
}
// The fallback keeps at least this much of the weak mask (it found the same mark).
const CAST_FALLBACK_KEEPS_MARK = 0.6;
// Extra area below this share of the weak mask changes too little to be worth a different source.
const CAST_MIN_EXTRA_SHARE = 0.1;
// A cast lies within half the mark's long extent of it; farther, it is another object.
const CAST_OFFSET_SHARE = 0.5;
const CAST_MAX_OFFSET_PX = 64;
// The shift must move a real part of the silhouette off the mark, or a 1 px offset trivially "explains" a fringe.
const CAST_MIN_MOVED_SHARE = 0.2;
// A cast is softened by its blur: tolerance of 15% of the mark's short extent, 2-8 px at working size.
const CAST_BLUR_PX = 2;
const CAST_BLUR_SHARE = 0.15;
const CAST_BLUR_MAX_PX = 8;
// Any visible uncovered cast leaves a ghost, so the shaded area only has to be a few percent of the mark.
const CAST_MIN_SHADE_SHARE = 0.02;
// One light: the opposite offset lands at most two-thirds as well as the cast side (a halo lands about equally).
const CAST_MAX_OPPOSITE_SHARE = 2 / 3;
// Most of the moved silhouette lands on the shaded pixels, and most of them are that silhouette.
const CAST_MIN_FILL = 0.5;
const CAST_MIN_EXPLAINED = 0.5;
const CAST_RING_PX = 3;
// Multiplicative darkening a person reads as a shadow: at least 8% (visible), at most 70% (still lets light through).
const CAST_MIN_LUMA_RATIO = 0.3;
const CAST_MAX_LUMA_RATIO = 0.92;
// Summed chromaticity difference: a multiplied surround keeps its chromaticity; a product part's paint does not.
const CAST_MAX_CHROMA_SHIFT = 0.06;

// A conjunct that names an effect of the object (its shadow, glow) is measured by the matte steps, never detected alone.
const EFFECT_CONJUNCT_RE = /\b(?:shadows?|reflections?|halos?|outlines?|glow|fringe|residue|ghosts?)\b/iu;

/**
 * "white charging cable and its plugs" -> ["white charging cable", "plugs"]; "the cable and its shadow" -> ["cable"]
 * (the detector misses the phrase, live 2026-12-08; the shadow is measured by the matte steps); null for a single noun.
 */
export function targetConjuncts(noun: string): readonly string[] | null {
  const named = noun.split(/\s*(?:,\s*(?:and\s+)?|\band\b|&|\bplus\b|\bwith\b)\s*/iu)
    .map(part => part.replace(/^(?:(?:its|their|the|a|an|both|all|any)\s+)+/iu, '').trim())
    .filter(part => part.length > 0);
  const parts = named.filter(part => !EFFECT_CONJUNCT_RE.test(part));
  return parts.length >= 2 || (parts.length === 1 && named.length > 1) ? [...new Set(parts)].slice(0, 4) : null;
}

/**
 * One mask covering every admitted instance of every conjunct. Without a scope each conjunct must be found; inside a
 * near/within scope a partial union is returned (it can only cover less than the scope, never widen it). The score is
 * the weakest strong (>= minSamScore) mask; a corroborated weak mask never lowers it below the admission floor.
 */
function unionConjunctMasks(
  answers: readonly (readonly SceneRawSegmentMask[] | null)[], label: string,
  admit: (mask: SceneRawSegmentMask) => boolean, scoped: boolean,
): readonly SceneRawSegmentMask[] | null {
  const found = answers.map(masks => masks?.filter(admit).slice(0, 4) ?? []);
  const present = found.filter(masks => masks.length > 0);
  if (!present.length || (!scoped && present.length < found.length)) return null;
  const first = present[0]![0]!;
  const alpha = new Uint8Array(first.width * first.height);
  let score = 1;
  for (const mask of present.flat()) {
    if (mask.width !== first.width || mask.height !== first.height) return null;
    for (let i = 0; i < alpha.length; i++) if (mask.alpha[i]! > alpha[i]!) alpha[i] = mask.alpha[i]!;
    if (mask.score >= SCENE_MODEL_LIMITS.minSamScore) score = Math.min(score, mask.score);
  }
  if (score === 1 && !present.flat().some(mask => mask.score === 1)) score = SCENE_MODEL_LIMITS.minSamScore;
  return Object.freeze([Object.freeze({ alpha, width: first.width, height: first.height, score, scoreKind: first.scoreKind, label })]);
}

function boxToWorkingMask(box: ScenePixelBox, working: Size): Uint8Array {
  const mask = new Uint8Array(working.width * working.height);
  const x0 = Math.max(0, box.x);
  const y0 = Math.max(0, box.y);
  const x1 = Math.min(working.width, box.x + box.width);
  const y1 = Math.min(working.height, box.y + box.height);
  for (let y = y0; y < y1; y++) {
    mask.fill(255, y * working.width + x0, y * working.width + x1);
  }
  return mask;
}

function maskCoverage(alpha: Uint8Array, threshold = 128): number {
  let count = 0;
  for (let i = 0; i < alpha.length; i++) if (alpha[i]! >= threshold) count++;
  return alpha.length > 0 ? Math.round((count / alpha.length) * 10000) / 10000 : 0;
}

/**
 * Estimates a contact-shadow band immediately beneath the product silhouette so composite
 * grounding and framing can refer to contact vs cast shadows by name.
 */
function deriveContactShadowMask(productAlpha: Uint8Array, working: Size): Uint8Array | null {
  const box = maskBoundingBox(productAlpha, working.width, working.height, 128);
  if (!box) return null;
  const bandHeight = Math.max(3, Math.min(18, Math.round(box.height * 0.045)));
  const bottomY = box.y + box.height;
  if (bottomY >= working.height - 1) return null;
  const y0 = Math.max(0, bottomY - Math.ceil(bandHeight * 0.35));
  const y1 = Math.min(working.height, bottomY + bandHeight);
  const contact = new Uint8Array(working.width * working.height);
  let count = 0;
  for (let y = y0; y < y1; y++) {
    const row = y * working.width;
    for (let x = box.x; x < box.x + box.width; x++) {
      // Only include pixels outside the opaque product core near its base.
      if (productAlpha[row + x]! >= 128) continue;
      // Check if there is product support right above within bandHeight.
      let supported = false;
      for (let dy = 1; dy <= bandHeight && y - dy >= 0; dy++) {
        if (productAlpha[(y - dy) * working.width + x]! >= 128) { supported = true; break; }
      }
      if (!supported) continue;
      contact[row + x] = 255;
      count++;
    }
  }
  return count >= 12 ? contact : null;
}

/**
 * Estimates coarse floor and wall planes when a scene has a non-plain backdrop by finding the
 * strongest horizontal luma/gradient transition in the lower half of the frame.
 */
function estimateFloorWallPlanes(
  source: RgbaImage,
  productMask: Uint8Array | null,
): { floorMask: Uint8Array; floorBox: ScenePixelBox; wallMask: Uint8Array; wallBox: ScenePixelBox } | null {
  const { width, height, data } = source;
  if (width < 32 || height < 32) return null;
  const startY = Math.floor(height * 0.48);
  const endY = Math.floor(height * 0.88);
  if (endY - startY < 8) return null;

  let bestRow = -1;
  let bestScore = 0;
  for (let y = startY; y < endY; y++) {
    let diffSum = 0;
    let samples = 0;
    const prevRow = (y - 2) * width;
    const nextRow = Math.min(height - 1, y + 2) * width;
    for (let x = 2; x < width - 2; x += 2) {
      if (productMask && productMask[y * width + x]! >= 128) continue;
      const p1 = (prevRow + x) * 4;
      const p2 = (nextRow + x) * 4;
      const l1 = 0.2126 * data[p1]! + 0.7152 * data[p1 + 1]! + 0.0722 * data[p1 + 2]!;
      const l2 = 0.2126 * data[p2]! + 0.7152 * data[p2 + 1]! + 0.0722 * data[p2 + 2]!;
      diffSum += Math.abs(l1 - l2);
      samples++;
    }
    if (samples < width * 0.12) continue;
    const meanDiff = diffSum / samples;
    if (meanDiff > bestScore) { bestScore = meanDiff; bestRow = y; }
  }
  const splitY = bestRow >= 0 && bestScore >= 6 ? bestRow : Math.floor(height * 0.72);
  const floorMask = new Uint8Array(width * height);
  const wallMask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    const target = y >= splitY ? floorMask : wallMask;
    for (let x = 0; x < width; x++) {
      if (productMask && productMask[row + x]! >= 128) continue;
      target[row + x] = 255;
    }
  }
  return {
    floorMask,
    floorBox: { x: 0, y: splitY, width, height: height - splitY },
    wallMask,
    wallBox: { x: 0, y: 0, width, height: splitY },
  };
}

// ── 2. SceneModel implementation ──────────────────────────────────────────
/** The layer-program grounder also says when a find query is a layer's primary target (not a protection). */
type FindGroundingContext = PartGroundingContext & { readonly primaryTarget?: true; readonly removalTarget?: true };
type SamBoxChoice = { readonly alpha: Uint8Array; readonly score: number; readonly scoreKind: SceneRawSegmentMask['scoreKind']; readonly alreadyGrown?: true };

/** Rule-12 counter: box-seeded product prompts sent to `segmentBox` by a boxed people-and-products query. */
export const peopleAndProductsBoxSeeds = { count: 0 };
/** Rule-12 counter: `ifRoom` sam-text asks that stopped because the next instance would have evicted a part. */
export const samTextNoRoomSkips = { count: 0 };
/** Rule-12 counter: `ifRoom` people-and-products asks that stopped because the next part would have evicted a part. */
export const peopleAndProductsNoRoomSkips = { count: 0 };

class SceneModelImpl implements SceneModel {
  readonly version = SCENE_MODEL_VERSION;
  readonly documentRevision: string;
  readonly sourceSha256: string;
  readonly source: RgbaImage;

  private readonly nativeSize: Size;
  private readonly workingSize: Size;
  private readonly queryGrids = new Map<string, PartGridIndex>();
  private readonly parts = new Map<ScenePartName, ScenePart>();
  private readonly nameToPick = new Map<ScenePartName, number>();
  private readonly pickToName = new Map<number, ScenePartName>();
  private nextPick = 1;
  private readonly cornerRepairs: Map<OperationCorner, GeneralImageCornerRepair>;
  private readonly replacementLogo: GeneralImagePixels | null;
  private readonly upscaleAvailable: boolean;
  private readonly resolvedQueries = new Set<string>();
  private readonly samTextQueryKeys = new WeakMap<ScenePart, string>();
  private overlayQueryKey: string | undefined;
  private overlayPermission: Uint8Array | null | undefined;
  private overlayRevision = 0;
  private appliedOverlayRevision = 0;
  private readonly partDependencies = new Map<ScenePartName, readonly ScenePartName[]>();
  private readonly confirmedEmptyParts = new Set<ScenePartName>();
  /** Cast shadows measured attached to removal targets, keyed by the part they were measured for. */
  private readonly attachedShadows = new Map<ScenePartName, { readonly part: ScenePart; readonly mask: Uint8Array }>();
  private readonly frameFacts: LocalPhotoFrameFacts | null;

  private tools: SceneModelTools;
  private _geometry: SceneGeometry;
  private _relations: readonly ScenePartRelation[];
  private _tier0ElapsedMs: number;
  private _glassPaneCount: number | null = null;
  private _peopleChecked = false;
  private workingOwnershipCache: ScenePixelOwnershipMap | null = null;
  private nativeOwnershipCache: ScenePixelOwnershipMap | null = null;

  constructor(init: {
    readonly documentRevision: string;
    readonly sourceSha256: string;
    readonly source: RgbaImage;
    readonly nativeSize: Size;
    readonly parts: readonly ScenePart[];
    readonly cornerRepairs: Map<OperationCorner, GeneralImageCornerRepair>;
    readonly frameFacts: LocalPhotoFrameFacts | null;
    readonly replacementLogo: GeneralImagePixels | null;
    readonly upscaleAvailable: boolean;
    readonly geometry: SceneGeometry;
    readonly relations: readonly ScenePartRelation[];
    readonly tier0ElapsedMs: number;
    readonly tools?: SceneModelTools;
  }) {
    this.documentRevision = init.documentRevision;
    this.sourceSha256 = init.sourceSha256;
    this.source = init.source;
    this.nativeSize = Object.freeze({ width: init.nativeSize.width, height: init.nativeSize.height });
    this.workingSize = Object.freeze({ width: init.source.width, height: init.source.height });
    for (const part of init.parts) {
      this.parts.set(part.name, part);
      this.assignPick(part.name);
    }
    this.cornerRepairs = init.cornerRepairs;
    this.frameFacts = init.frameFacts;
    this.replacementLogo = init.replacementLogo;
    this.upscaleAvailable = init.upscaleAvailable;
    this._geometry = init.geometry;
    this._relations = init.relations;
    this._tier0ElapsedMs = init.tier0ElapsedMs;
    this.tools = init.tools ?? {};
  }

  private assignPick(name: ScenePartName): number {
    const existing = this.nameToPick.get(name);
    if (existing !== undefined) return existing;
    const pick = this.nextPick++;
    this.nameToPick.set(name, pick);
    this.pickToName.set(pick, name);
    return pick;
  }

  get geometry(): SceneGeometry { return this._geometry; }
  get tierState(): SceneModelTierState {
    return Object.freeze({
      tier0Complete: true,
      tier0ElapsedMs: this._tier0ElapsedMs,
      resolvedQueries: Object.freeze([...this.resolvedQueries]),
      glassPaneCount: this._glassPaneCount,
      peopleChecked: this._peopleChecked,
    });
  }

  attachTools(tools: SceneModelTools): void {
    this.tools = { ...this.tools, ...tools };
  }

  listParts(): readonly ScenePart[] {
    return Object.freeze([...this.parts.values()]);
  }

  listNumberedParts(): readonly NumberedScenePart[] {
    const entries: NumberedScenePart[] = [];
    for (const [pick, name] of this.pickToName) {
      const part = this.parts.get(name);
      if (part) entries.push(Object.freeze({ pick, part }));
    }
    return Object.freeze(entries);
  }

  listGrids(): readonly PartGridIndex[] {
    return [...this.queryGrids.values()];
  }

  getGridCell(row: number, col: number, gridId?: string): PartGridCell | null {
    const grid = gridId ? this.queryGrids.get(gridId) : this.listGrids()[0];
    return grid?.cells.find(cell => cell.row === row && cell.col === col) ?? null;
  }

  getPart(name: ScenePartName): ScenePart | null {
    return this.parts.get(name) ?? null;
  }

  getAttachedShadow(name: ScenePartName): Uint8Array | null {
    const entry = this.attachedShadows.get(name);
    return entry && entry.part === this.parts.get(name) ? entry.mask : null;
  }

  /** Parts an on-device removal may target, with the other candidates of the same question when the person is to choose. */
  #removalTargets = new Map<ScenePartName, { readonly part: ScenePart; readonly others: readonly ScenePart[] | null; extra?: Uint8Array | null }>();

  /** The matte a removal target had before its rim was grown: a mirror image meets the object at that contact line. */
  #mattesBeforeRim = new WeakMap<ScenePart, Uint8Array>();

  getLocalRemovalExtra(ref: PartRef): Uint8Array | null {
    const part = this.resolvePartByRef(ref);
    const target = part && this.#removalTargets.get(part.name);
    if (!target || target.part !== part) return null;
    if (target.extra === undefined) target.extra = this.measureLocalRemovalExtra(part, target.others);
    return target.extra;
  }

  getPartByPick(pick: number): ScenePart | null {
    const name = this.pickToName.get(pick);
    return name ? this.parts.get(name) ?? null : null;
  }

  getPickForPart(name: ScenePartName): number | null {
    return this.nameToPick.get(name) ?? null;
  }

  getPartsByKind(kind: ScenePartKind): readonly ScenePart[] {
    return Object.freeze([...this.parts.values()].filter(part => part.kind === kind));
  }

  hasPart(name: ScenePartName): boolean {
    return this.parts.has(name);
  }

  listRelations(partName?: ScenePartName): readonly ScenePartRelation[] {
    if (!partName) return this._relations;
    return Object.freeze(this._relations.filter(rel => rel.subject === partName || rel.object === partName));
  }

  private invalidateCachesAndRefreshRelations(): void {
    this.workingOwnershipCache = null;
    this.nativeOwnershipCache = null;
    const allParts = [...this.parts.values()];
    this._relations = deriveSceneRelations(allParts, this.workingSize, this.nativeSize);
    const partBounds: Record<string, ScenePart['bounds']> = {};
    for (const part of allParts) partBounds[part.name] = part.bounds;
    this._geometry = Object.freeze({
      ...this._geometry,
      partBounds: Object.freeze(partBounds),
    });
  }

  private invalidatePartAndDependents(name: ScenePartName, preserveRootPick = false): void {
    const removed = new Set<ScenePartName>([name]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const [partName, part] of this.parts) {
        const dependencies = this.partDependencies.get(partName) ?? (part.parentName ? [part.parentName] : []);
        if (!removed.has(partName) && dependencies.some(dependency => removed.has(dependency))) {
          removed.add(partName);
          changed = true;
        }
      }
    }
    for (const partName of removed) {
      const part = this.parts.get(partName);
      if (part?.grid) this.queryGrids.delete(part.grid.gridId);
      this.parts.delete(partName);
      this.partDependencies.delete(partName);
      if (partName !== name || !preserveRootPick) {
        const pick = this.nameToPick.get(partName);
        if (pick !== undefined) this.pickToName.delete(pick);
        this.nameToPick.delete(partName);
      }
    }
    for (const key of this.resolvedQueries) {
      if ([...removed].some(partName => key.startsWith(`derive:${partName}:`))) this.resolvedQueries.delete(key);
    }
    this.invalidateCachesAndRefreshRelations();
  }

  private enforceMaskBudget(keepName: ScenePartName): void {
    let totalBytes = 0;
    for (const part of this.parts.values()) totalBytes += part.mask.retainedBytes;
    if (totalBytes <= SCENE_MODEL_LIMITS.maxMaskBytes && this.parts.size <= SCENE_MODEL_LIMITS.maxParts) return;
    // Evict oldest Tier-1 non-protected parts first; never evict Tier-0 parts or detected people.
    for (const [name, part] of this.parts) {
      if (totalBytes <= SCENE_MODEL_LIMITS.maxMaskBytes && this.parts.size <= SCENE_MODEL_LIMITS.maxParts) break;
      if (name === keepName || part.tier === 0 || part.kind === 'person') continue;
      totalBytes -= part.mask.retainedBytes;
      this.parts.delete(name);
      this.partDependencies.delete(name);
      if (part.grid) this.queryGrids.delete(part.grid.gridId);
      const evictedPick = this.nameToPick.get(name);
      if (evictedPick !== undefined) {
        this.nameToPick.delete(name);
        this.pickToName.delete(evictedPick);
      }
    }
  }

  /** True when `part` fits the mask budget (bytes and part count) without evicting any part. */
  private hasRoomFor(part: ScenePart): boolean {
    const replaced = this.parts.get(part.name);
    let totalBytes = part.mask.retainedBytes - (replaced?.mask.retainedBytes ?? 0);
    for (const existing of this.parts.values()) totalBytes += existing.mask.retainedBytes;
    return totalBytes <= SCENE_MODEL_LIMITS.maxMaskBytes
      && this.parts.size + (replaced ? 0 : 1) <= SCENE_MODEL_LIMITS.maxParts;
  }

  registerPart(part: ScenePart): ScenePart {
    this.confirmedEmptyParts.delete(part.name);
    this.parts.set(part.name, part);
    this.assignPick(part.name);
    this.enforceMaskBudget(part.name);
    this.invalidateCachesAndRefreshRelations();
    return part;
  }

  private makePartFromWorkingAlpha(options: {
    readonly name: ScenePartName;
    readonly kind: ScenePartKind;
    readonly label: string;
    readonly tier: 0 | 1;
    readonly alpha: Uint8Array;
    readonly confidence: number;
    readonly scoreKind: ScenePart['scoreKind'];
    readonly provenance: ScenePart['provenance'];
    readonly unreliable?: true;
    readonly regionId?: string;
    readonly alreadyGrown?: true;
    readonly parentName?: ScenePartName;
    readonly metadata?: Readonly<Record<string, string | number | boolean>>;
    readonly nativeRoi?: SceneNativeRoiMask | null;
    readonly markCore?: Uint8Array;
    readonly markTargets?: readonly GroundedMarkTarget[];
    readonly writeScope?: MatteWriteScope;
  }): ScenePart | null {
    const box = maskBoundingBox(options.alpha, this.workingSize.width, this.workingSize.height, 1);
    if (!box) return null;
    const bounds = buildScenePartBounds(box, this.workingSize, this.nativeSize);
    const surface = analyzePartSurface(this.source, options.alpha, box);
    const mask = createScenePartMaskHandle({
      workingAlpha: options.alpha,
      working: this.workingSize,
      native: this.nativeSize,
      nativeRoi: options.nativeRoi ?? null,
      ...(options.regionId ? { regionId: options.regionId } : {}),
      ...(options.alreadyGrown ? { alreadyGrown: options.alreadyGrown } : {}),
    });
    return Object.freeze({
      name: options.name,
      kind: options.kind,
      label: options.label,
      tier: options.tier,
      bounds,
      coverage: maskCoverage(options.alpha),
      confidence: Math.round(options.confidence * 1000) / 1000,
      scoreKind: options.scoreKind,
      provenance: options.provenance,
      ...(options.unreliable ? { unreliable: true as const } : {}),
      surface,
      mask,
      ...(options.markCore ? { markCore: options.markCore } : {}),
      ...(options.markTargets ? { markTargets: options.markTargets } : {}),
      ...(options.writeScope ? { writeScope: options.writeScope } : {}),
      ...(options.parentName ? { parentName: options.parentName } : {}),
      ...(options.metadata ? { metadata: Object.freeze({ ...options.metadata }) } : {}),
    });
  }

  private makeWriteScope(
    near?: SceneNormalizedBox, within?: ScenePart | null, permission?: Uint8Array | null,
  ): MatteWriteScope | undefined {
    if (!near && !within && !permission) return undefined;
    // A `near` box is a hint (where to look); `within` and `permission` are a containment fence (stay inside). A paid
    // removal zone may cross the hint but never the fence (paidZoneWriteScope).
    const scope = this.makeBoundedWriteScope(near, within, permission);
    return withContainmentFence(scope, near && (within || permission) ? this.makeBoundedWriteScope(undefined, within, permission)
      : near ? null : scope);
  }

  private makeBoundedWriteScope(
    near?: SceneNormalizedBox, within?: ScenePart | null, permission?: Uint8Array | null,
  ): MatteWriteScope {
    const working = this.workingSize;
    const native = this.nativeSize;
    return (grid, roi, gridSize, softEdges) => {
      const size = gridSize ?? (grid === 'working' ? working : native);
      const allowed = permission
        ? projectWriteScope(permission, working, size, roi) : new Uint8Array(roi.width * roi.height).fill(255);
      const inner = within && projectWriteScope(within.mask.resolveWorkingMask(), working, size, roi);
      const nativeInner = within && grid === 'native-roi' && sameFrameSize(size, native) ? within.mask.resolveNativeRoiMask(roi) : null;
      const threshold = softEdges ? 1 : 128;
      // Detector seeds may cover partial pixels. Write bounds admit only complete pixels.
      const left = near ? Math.ceil(near.left * size.width / SCENE_MODEL_GRID) : 0;
      const top = near ? Math.ceil(near.top * size.height / SCENE_MODEL_GRID) : 0;
      const right = near ? Math.floor(near.right * size.width / SCENE_MODEL_GRID) : size.width;
      const bottom = near ? Math.floor(near.bottom * size.height / SCENE_MODEL_GRID) : size.height;
      for (let y = 0; y < roi.height; y++) {
        for (let x = 0; x < roi.width; x++) {
          const i = y * roi.width + x;
          if ((inner && (inner[i] ?? 0) < threshold) || (nativeInner && (nativeInner[i] ?? 0) < threshold)
            || roi.x + x < left || roi.x + x >= right || roi.y + y < top || roi.y + y >= bottom) allowed[i] = 0;
        }
      }
      return allowed;
    };
  }

  private groundedCore(part: ScenePart): Uint8Array | undefined {
    return part.markCore ?? (!part.mask.alreadyGrown && part.provenance !== 'derived' ? part.mask.resolveWorkingMask() : undefined);
  }

  private markTarget(id: PartId, core: Uint8Array): GroundedMarkTarget | null {
    const { width, height } = this.workingSize;
    const roi = maskBoundingBox(core, width, height, 128);
    return roi ? { id, roi, alpha: projectWriteScope(core, this.workingSize, this.workingSize, roi) } : null;
  }

  private markTargetsForPart(part: ScenePart): readonly GroundedMarkTarget[] {
    if (part.unreliable) return [];
    // A glyph cluster stays one target even when its core has several disconnected islands.
    const core = part.markCore ?? (/^(?:mark|logo|label|text)$/.test(part.kind) ? this.groundedCore(part) : undefined);
    const own = !part.markTargets && core ? this.markTarget(part.name, core) : null;
    const targets = part.markTargets ?? (own ? [own] : []);
    const mask = part.mask.resolveWorkingMask();
    return targets.map(target => {
      const { roi } = target;
      const alpha = limitWriteAlpha(target.alpha, projectWriteScope(mask, this.workingSize, this.workingSize, roi));
      return { ...target, alpha: part.writeScope ? limitWriteAlpha(alpha, part.writeScope('working', roi)) : alpha };
    });
  }

  private groupMarkTargets(parts: readonly ScenePart[]): readonly GroundedMarkTarget[] | undefined {
    if (parts.length < 2) return undefined;
    const groups = parts.map(part => this.markTargetsForPart(part));
    return groups.every(group => group.length > 0) ? groups.flat() : undefined;
  }

  private mergeMarkCores(parts: readonly Pick<ScenePart, 'markCore'>[], mask: Uint8Array): Uint8Array | undefined {
    const cores = parts.flatMap(part => part.markCore ? [part.markCore] : []);
    if (cores.length === 0) return undefined;
    const merged = new Uint8Array(mask.length);
    for (const core of cores) {
      for (let i = 0; i < merged.length; i++) merged[i] = Math.max(merged[i]!, Math.min(mask[i]!, core[i]!));
    }
    return merged;
  }

  private overlayWritePermission(permission?: Uint8Array | null): Uint8Array | undefined {
    const { width, height } = this.workingSize;
    let allowed = permission ?? undefined;
    for (const part of this.parts.values()) {
      if (part.name === 'text:overlay' || !ALIAS_MARK_PROTECTED_KINDS.has(part.kind)) continue;
      const protectedAlpha = part.mask.resolveWorkingMask();
      if (!protectedAlpha.some(Boolean)) continue;
      if (allowed === permission || !allowed) allowed = allowed?.slice() ?? new Uint8Array(width * height).fill(255);
      for (let i = 0; i < allowed.length; i++) if (protectedAlpha[i]) allowed[i] = 0;
    }
    return allowed;
  }

  private combineWriteScopes(first?: MatteWriteScope, second?: MatteWriteScope): MatteWriteScope | undefined {
    if (!first || !second) return first ?? second;
    const combined: MatteWriteScope = (grid, roi, size, softEdges) =>
      limitWriteAlpha(first(grid, roi, size, softEdges), second(grid, roi, size, softEdges));
    const fences = [containmentFenceOf(first), containmentFenceOf(second)].filter((fence): fence is MatteWriteScope => fence !== null);
    return withContainmentFence(combined, fences.length === 2
      ? (grid, roi, size, softEdges) => limitWriteAlpha(fences[0]!(grid, roi, size, softEdges), fences[1]!(grid, roi, size, softEdges))
      : fences[0] ?? null);
  }

  private queryKey(query: ScenePartQuery): string {
    switch (query.kind) {
      case 'glass-panes': return 'glass-panes';
      case 'people-and-products': {
        const prompts = `people-and-products:${(query.productPrompts ?? ['product']).slice().sort().join(',')}`;
        return query.box ? `${prompts}:box:${query.box.left},${query.box.top},${query.box.right},${query.box.bottom}` : prompts;
      }
      case 'overlay-text': return `overlay-text:${query.texts.join('|').slice(0, 120)}`;
      case 'mark-component': return `mark-component:${query.name}:${query.box.left},${query.box.top},${query.box.right},${query.box.bottom}`;
      case 'sam-text': return `sam-text:${query.name}:${JSON.stringify(query)}`;
      case 'sam-box': return `sam-box:${query.name}:${query.box.left},${query.box.top},${query.box.right},${query.box.bottom}:${query.label ?? ''}`;
      case 'derive': return `derive:${query.name}:${query.operation}:${query.sourceParts.join(',')}:${query.radiusPx ?? 0}`;
    }
  }

  async ensurePart(query: ScenePartQuery, signal?: AbortSignal): Promise<readonly ScenePart[]> {
    const activeSignal = signal ?? new AbortController().signal;
    const key = this.queryKey(query);
    if (query.kind === 'sam-text') {
      const existing = this.parts.get(query.name);
      if (existing && !query.within && this.samTextQueryKeys.get(existing) === key) return [existing];
    } else if (query.kind === 'sam-box' || query.kind === 'mark-component' || query.kind === 'derive') {
      const existing = this.parts.get(query.name);
      if (existing && this.resolvedQueries.has(key)) return [existing];
    } else if (query.kind === 'glass-panes' && this.resolvedQueries.has(key)) {
      return this.getPartsByKind('glass-pane');
    } else if (query.kind === 'people-and-products' && this.resolvedQueries.has(key)) {
      return [...this.getPartsByKind('person'), ...this.getPartsByKind('product')];
    }

    switch (query.kind) {
      case 'mark-component': {
        const box = normalizedBoxToPixelBox(query.box, this.workingSize);
        const extracted = extractSurroundContrastMarkMask(this.source, box);
        if (!extracted) {
          this.resolvedQueries.add(key);
          return [];
        }
        const part = this.makePartFromWorkingAlpha({
          name: query.name,
          kind: 'mark',
          label: `mark (${query.name})`,
          tier: 1,
          alpha: extracted.mask,
          markCore: extracted.core,
          writeScope: this.makeWriteScope(query.box),
          confidence: 0.9,
          scoreKind: 'classical',
          provenance: 'tier1-mark-stroke',
        });
        this.resolvedQueries.add(key);
        return part ? [this.registerPart(part)] : [];
      }

      case 'overlay-text': {
        activeSignal.throwIfAborted();
        const permission = this.overlayWritePermission(query.permissionMask) ?? null;
        const old = this.overlayPermission;
        if (this.overlayQueryKey === key && (old === permission || (old && permission && old.length === permission.length
          && old.every((value, index) => value === permission[index])))) {
          const existing = this.parts.get('text:overlay');
          if (existing) return [existing];
          if (this.appliedOverlayRevision === this.overlayRevision) return [];
        }
        const revision = ++this.overlayRevision;
        const { width, height } = this.workingSize;
        const colour = inferRequestedTextBadgeColour(query.texts, { isText: true, isBadge: false });
        const measured = colour === null ? null : overlayStrokeFootprint(
          this.source.data, width, height, colour, undefined, permission ?? undefined,
        );
        const writeScope = this.makeWriteScope(undefined, null, permission?.slice());
        const raw = await this.tools.segmentText?.('text caption overlay', activeSignal).catch(() => null);
        const best = raw?.find(mask => !mask.unreliable && !mask.cleanupGuarded && mask.score >= SCENE_MODEL_LIMITS.minSamScore
          && mask.width === width && mask.height === height
          && (!permission || mask.alpha.some((value, index) => value >= 128 && (permission[index] ?? 0) > 0)));
        const segmented = best ? (permission ? limitWriteAlpha(best.alpha, permission) : best.alpha) : null;
        // Chroma can miss part of translucent ink when the background colour changes.
        // Keep the confirmed stroke where it joins the detected ink without changing the detector's collar.
        const joinsInk = measured && segmented && !best?.alreadyGrown
          && segmented.some((value, i) => value >= 128 && measured.core[i]! >= 128);
        if (joinsInk) limitChromaticMarkFringe(this.source.data, measured.core, segmented, width, height, measured.alpha);
        const mergeInk = (alpha: Uint8Array) => joinsInk ? alpha.map((value, i) => Math.max(value, segmented[i]!)) : alpha;
        let part = measured && this.makePartFromWorkingAlpha({
          name: 'text:overlay', kind: 'text', label: `${colour} overlay text strokes`, tier: 1,
          alpha: mergeInk(measured.alpha), markCore: mergeInk(measured.core), confidence: 0.92, scoreKind: 'classical',
          provenance: 'tier1-mark-stroke', alreadyGrown: true, writeScope,
          ...(colour ? { metadata: { colour } } : {}),
        });
        if (!part && best && segmented) {
          part = this.makePartFromWorkingAlpha({
            name: 'text:overlay', kind: 'text', label: 'neutral overlay caption', tier: 1,
            alpha: segmented, markCore: best.alreadyGrown ? undefined : segmented, confidence: best.score,
            scoreKind: best.scoreKind, provenance: 'tier1-sam', regionId: best.regionId,
            alreadyGrown: best.alreadyGrown, writeScope,
          });
        }
        if (!part && colour === null && permission) {
          const neutral = detectNeutralOverlayStrokes(this.source, {
            permission,
            allowChromatic: false,
            requireStructuredOverlay: true,
          });
          if (neutral) {
            part = this.makePartFromWorkingAlpha({
              name: 'text:overlay', kind: 'text', label: 'neutral overlay text strokes', tier: 1,
              alpha: neutral.alpha, markCore: neutral.core, confidence: 0.86, scoreKind: 'classical',
              provenance: 'tier1-mark-stroke', alreadyGrown: true, writeScope,
              metadata: { neutralOverlay: true },
            });
          }
        }
        activeSignal.throwIfAborted();
        if (revision < this.appliedOverlayRevision) return [];
        this.appliedOverlayRevision = revision;
        this.overlayQueryKey = key;
        this.overlayPermission = permission?.slice() ?? null;
        this.invalidatePartAndDependents('text:overlay', Boolean(part));
        return part ? [this.registerPart(part)] : [];
      }

      case 'glass-panes': {
        if (!this.tools.countGlassPanes) return [];
        const detected = await this.tools.countGlassPanes(activeSignal).catch(() => null);
        if (!detected) return [];
        this._glassPaneCount = detected.paneCount;
        const created: ScenePart[] = [];
        const bankAlpha = detected.width === this.workingSize.width && detected.height === this.workingSize.height
          ? detected.bankAlpha
          : upsampleAlpha8Bilinear(detected.bankAlpha, detected.width, detected.height, this.workingSize.width, this.workingSize.height);
        const bank = this.makePartFromWorkingAlpha({
          name: 'glass-pane:bank',
          kind: 'glass-pane',
          label: `glass pane bank (${detected.paneCount} panes)`,
          tier: 1,
          alpha: bankAlpha,
          confidence: 0.9,
          scoreKind: 'detector-confidence',
          provenance: 'tier1-pane-lattice',
          metadata: {
            paneCount: detected.paneCount,
            detectedCount: detected.detectedCount,
            inferredCount: detected.inferredCount,
          },
        });
        if (bank) created.push(this.registerPart(bank));
        const maxIndividual = Math.min(detected.paneBoxes.length, 16);
        for (let i = 0; i < maxIndividual; i++) {
          const paneBox = detected.paneBoxes[i]!;
          const scaledBox: ScenePixelBox = {
            x: Math.floor(paneBox.x * this.workingSize.width / Math.max(1, detected.width)),
            y: Math.floor(paneBox.y * this.workingSize.height / Math.max(1, detected.height)),
            width: Math.max(1, Math.ceil(paneBox.width * this.workingSize.width / Math.max(1, detected.width))),
            height: Math.max(1, Math.ceil(paneBox.height * this.workingSize.height / Math.max(1, detected.height))),
          };
          const paneAlpha = boxToWorkingMask(scaledBox, this.workingSize);
          const pane = this.makePartFromWorkingAlpha({
            name: `glass-pane:${i}`,
            kind: 'glass-pane',
            label: `glass pane ${i + 1}`,
            tier: 1,
            alpha: paneAlpha,
            confidence: 0.85,
            scoreKind: 'detector-confidence',
            provenance: 'tier1-pane-lattice',
            parentName: 'glass-pane:bank',
          });
          if (pane) created.push(this.registerPart(pane));
        }
        this.resolvedQueries.add(key);
        return created;
      }

      case 'people-and-products': {
        if (!this.tools.segmentText) return [];
        const created: ScenePart[] = [];
        const forProtection = query.productPrompts?.length === 0;
        const minScore = forProtection ? SCENE_MODEL_LIMITS.minSamPersonProtectionScore : SCENE_MODEL_LIMITS.minSamScore;
        const admit = (masks: readonly SceneRawSegmentMask[] | null) => masks?.filter(raw => !raw.unreliable && !raw.cleanupGuarded
          && raw.score >= minScore && raw.alpha.some(value => value >= 128)) ?? [];
        // An optional ask (the whole-where product) never evicts what the scene already holds: the first part that would
        // stops the query unresolved, so the layer keeps main's refusal and a later ask with room can still answer.
        const roomFor = (part: ScenePart) => {
          if (!query.ifRoom || this.hasRoomFor(part)) return true;
          peopleAndProductsNoRoomSkips.count++;
          return false;
        };
        const people = await this.tools.segmentText('person', activeSignal).catch(() => null);
        const admittedPeople = admit(people);
        const faces = forProtection && !admittedPeople.length
          ? await this.tools.segmentText(PROTECTION_FACE_PROMPT, activeSignal).catch(() => null) : undefined;
        admittedPeople.push(...admit(faces ?? null));
        const checkedPeople = admittedPeople.length > 0
          || (people?.length === 0 && (faces === undefined || faces?.length === 0));
        if (checkedPeople) this._peopleChecked = true;
        if (admittedPeople.length) {
          let idx = 0;
          for (const raw of admittedPeople) {
            const alpha = raw.width === this.workingSize.width && raw.height === this.workingSize.height
              ? raw.alpha
              : upsampleAlpha8Bilinear(raw.alpha, raw.width, raw.height, this.workingSize.width, this.workingSize.height);
            const part = this.makePartFromWorkingAlpha({
              name: `person:${idx}`,
              kind: 'person',
              label: `person ${idx + 1}`,
              tier: 1,
              alpha,
              confidence: raw.score,
              scoreKind: raw.scoreKind,
              provenance: 'tier1-delivery-gate',
              ...(raw.regionId ? { regionId: raw.regionId } : {}),
            });
            if (part && !roomFor(part)) return created;
            if (part) { created.push(this.registerPart(part)); idx++; }
          }
        }
        const prompts = query.productPrompts ?? ['product'];
        let prodIdx = 0;
        for (const text of prompts) {
          // A box seed asks SAM's box prompt for the one object inside it (the find-near admission and ranking);
          // no admissible answer falls back to the text query.
          if (query.box && this.tools.segmentBox) {
            peopleAndProductsBoxSeeds.count++;
            const best = await this.resolveSamBoxMask(query.box, text, null, activeSignal);
            const part = best && this.makePartFromWorkingAlpha({
              name: prodIdx === 0 && !this.parts.has('product') ? 'product' : `product:${prodIdx}`,
              kind: 'product',
              label: `${text} ${prodIdx + 1}`,
              tier: 1,
              alpha: best.alpha,
              confidence: best.score,
              scoreKind: best.scoreKind,
              provenance: 'tier1-delivery-gate',
              ...(best.alreadyGrown ? { alreadyGrown: best.alreadyGrown } : {}),
            });
            if (part && !roomFor(part)) return created;
            if (part) { created.push(this.registerPart(part)); prodIdx++; continue; }
          }
          const masks = await this.tools.segmentText(text, activeSignal).catch(() => null);
          if (!masks) continue;
          for (const raw of masks) {
            if (raw.unreliable || raw.cleanupGuarded || raw.score < SCENE_MODEL_LIMITS.minSamScore) continue;
            const alpha = raw.width === this.workingSize.width && raw.height === this.workingSize.height
              ? raw.alpha
              : upsampleAlpha8Bilinear(raw.alpha, raw.width, raw.height, this.workingSize.width, this.workingSize.height);
            const name = prodIdx === 0 && !this.parts.has('product') ? 'product' : `product:${prodIdx}`;
            const part = this.makePartFromWorkingAlpha({
              name,
              kind: 'product',
              label: `${text} ${prodIdx + 1}`,
              tier: 1,
              alpha,
              confidence: raw.score,
              scoreKind: raw.scoreKind,
              provenance: 'tier1-delivery-gate',
              ...(raw.regionId ? { regionId: raw.regionId } : {}),
            });
            if (part && !roomFor(part)) return created;
            if (part) { created.push(this.registerPart(part)); prodIdx++; }
          }
        }
        if (!forProtection || checkedPeople) this.resolvedQueries.add(key);
        return created;
      }

      case 'sam-text': {
        if (!this.tools.segmentText) return [];
        const masks = await this.tools.segmentText(query.text, activeSignal).catch(() => null);
        if (!masks?.length) return [];
        const minScore = query.minScore ?? SCENE_MODEL_LIMITS.minSamScore;
        const limit = query.maxInstances ?? 4;
        const withinPart = query.within ? this.resolvePartByRef(query.within) : null;
        if (query.within && !withinPart) return [];
        const withinMask = withinPart?.mask.resolveWorkingMask();
        const writeScope = this.combineWriteScopes(this.makeWriteScope(query.near, withinPart), withinPart?.writeScope);
        const nearBox = query.near ? normalizedBoxToPixelBox(query.near, this.workingSize) : null;
        const candidates: { readonly alpha: Uint8Array; readonly raw: (typeof masks)[number]; readonly rank: number }[] = [];
        for (const raw of masks) {
          if (raw.unreliable || raw.cleanupGuarded || raw.score < minScore) continue;
          const base = raw.width === this.workingSize.width && raw.height === this.workingSize.height
            ? raw.alpha.slice()
            : upsampleAlpha8Bilinear(raw.alpha, raw.width, raw.height, this.workingSize.width, this.workingSize.height);
          let count = 0;
          if (withinMask) {
            for (let i = 0; i < base.length; i++) {
              const v = Math.min(base[i]!, withinMask[i]!);
              base[i] = v;
              if (v >= 128) count++;
            }
          } else {
            for (let i = 0; i < base.length; i++) if (base[i]! >= 128) count++;
          }
          if (count < 4) continue;
          let nearScore = 0;
          if (nearBox) {
            let insideNear = 0;
            for (let y = nearBox.y; y < nearBox.y + nearBox.height; y++) {
              const row = y * this.workingSize.width;
              for (let x = nearBox.x; x < nearBox.x + nearBox.width; x++) {
                if (base[row + x]! >= 128) insideNear++;
              }
            }
            nearScore = insideNear / Math.max(1, count);
          }
          candidates.push({ alpha: base, raw, rank: nearBox ? nearScore * 2 + raw.score : raw.score });
        }
        candidates.sort((a, b) => b.rank - a.rank);
        const created: ScenePart[] = [];
        for (let i = 0; i < Math.min(candidates.length, limit); i++) {
          const { alpha, raw } = candidates[i]!;
          const name = i === 0 ? query.name : `${query.name}:${i}`;
          const part = this.makePartFromWorkingAlpha({
            name,
            kind: query.partKind,
            label: raw.label ?? query.text,
            tier: 1,
            alpha,
            confidence: raw.score,
            scoreKind: raw.scoreKind,
            provenance: 'tier1-sam',
            writeScope,
            markCore: raw.alreadyGrown ? undefined : alpha,
            ...(raw.regionId ? { regionId: raw.regionId } : {}),
            ...(raw.alreadyGrown ? { alreadyGrown: raw.alreadyGrown } : {}),
          });
          if (part && query.ifRoom && !this.hasRoomFor(part)) {
            // An optional ask (whole-where floor/wall) never evicts what the scene already holds; later instances
            // stop too, so a ':1' part never stands without its first instance.
            samTextNoRoomSkips.count++;
            break;
          }
          if (part) {
            if (withinPart) this.partDependencies.set(name, [withinPart.name]);
            else this.partDependencies.delete(name);
            this.samTextQueryKeys.set(part, key);
            created.push(this.registerPart(part));
          }
        }
        this.resolvedQueries.add(key);
        return created;
      }

      case 'sam-box': {
        if (!this.tools.segmentBox) return [];
        const masks = await this.tools.segmentBox(query.box, query.label, activeSignal).catch(() => null);
        if (!masks?.length) return [];
        const minScore = query.minScore ?? SCENE_MODEL_LIMITS.minSamScore;
        const best = masks.find(m => !m.unreliable && !m.cleanupGuarded && m.score >= minScore);
        if (!best) return [];
        const alpha = best.width === this.workingSize.width && best.height === this.workingSize.height
          ? best.alpha
          : upsampleAlpha8Bilinear(best.alpha, best.width, best.height, this.workingSize.width, this.workingSize.height);
        const part = this.makePartFromWorkingAlpha({
          name: query.name,
          kind: query.partKind,
          label: query.label ?? query.name,
          tier: 1,
          alpha,
          confidence: best.score,
          scoreKind: best.scoreKind,
          provenance: 'tier1-sam',
          ...(best.regionId ? { regionId: best.regionId } : {}),
          ...(best.alreadyGrown ? { alreadyGrown: best.alreadyGrown } : {}),
        });
        this.resolvedQueries.add(key);
        return part ? [this.registerPart(part)] : [];
      }

      case 'derive': {
        const inputs = query.sourceParts.map(name => this.parts.get(name)).filter((p): p is ScenePart => p !== undefined);
        if (inputs.length !== query.sourceParts.length || inputs.length === 0) return [];
        let derived: Uint8Array = inputs[0]!.mask.resolveWorkingMask().slice();
        if (query.operation === 'invert') {
          for (let i = 0; i < derived.length; i++) derived[i] = 255 - derived[i]!;
        } else if (query.operation === 'ring') {
          derived = computeRing(derived, this.workingSize.width, this.workingSize.height, query.radiusPx ?? 4);
        } else if (query.operation === 'holes-of') {
          derived = extractInteriorHolesMask(this.source, derived, this._geometry.backdropRgb)
            ?? computeHolesOf(derived, this.workingSize.width, this.workingSize.height);
        } else if (query.operation === 'dilate' || query.operation === 'erode') {
          const binary = Uint8Array.from(derived, v => Number(v >= 128));
          const radius = Math.max(1, Math.min(32, query.radiusPx ?? 2));
          const morphed = query.operation === 'dilate'
            ? dilate(binary, this.workingSize.width, this.workingSize.height, radius)
            : erode(binary, this.workingSize.width, this.workingSize.height, radius);
          derived = Uint8Array.from(morphed, v => v ? 255 : 0);
        } else {
          for (const extra of inputs.slice(1)) {
            const other = extra.mask.resolveWorkingMask();
            for (let i = 0; i < derived.length; i++) {
              if (query.operation === 'union') derived[i] = Math.max(derived[i]!, other[i]!);
              else if (query.operation === 'intersect') derived[i] = Math.min(derived[i]!, other[i]!);
              else if (query.operation === 'subtract') derived[i] = Math.max(0, derived[i]! - other[i]!);
            }
          }
        }
        const part = this.makePartFromWorkingAlpha({
          name: query.name,
          kind: query.partKind,
          label: `${query.operation}(${query.sourceParts.join(', ')})`,
          tier: 1,
          alpha: derived,
          confidence: Math.min(...inputs.map(p => p.confidence)),
          scoreKind: 'derived',
          markCore: query.operation === 'invert' ? undefined
            : this.mergeMarkCores((query.operation === 'subtract' ? inputs.slice(0, 1) : inputs)
              .map(input => ({ markCore: this.groundedCore(input) })), derived),
          markTargets: query.operation === 'union' ? this.groupMarkTargets(inputs) : undefined,
          writeScope: query.operation === 'invert' ? undefined : matteWriteScope(query.operation === 'union' || query.operation === 'intersect'
            ? (query.operation === 'union'
              ? { union: query.sourceParts.map(part => ({ part })) }
              : { intersect: query.sourceParts.map(part => ({ part })) })
            : { part: query.sourceParts[0]! }, this.toPartAtlas()),
          provenance: 'derived',
          parentName: inputs[0]!.name,
        });
        if (part) this.partDependencies.set(query.name, query.sourceParts);
        this.resolvedQueries.add(key);
        return part ? [this.registerPart(part)] : [];
      }
    }
  }

  private resolvePartByRef(ref: ScenePartName | PartRef): ScenePart | null {
    if (typeof ref === 'string') return this.parts.get(ref) ?? null;
    if ('pick' in ref) return this.getPartByPick(ref.pick);
    return this.parts.get(ref.part) ?? null;
  }

  private partToAtlasMeta(part: ScenePart): PartAtlasPartMeta {
    return {
      id: part.name,
      pick: this.nameToPick.get(part.name),
      kind: part.kind,
      label: part.label,
      box: part.bounds.normalized,
      coverage: part.coverage,
      dominantRgb: part.surface.dominantRgb,
      reliable: !part.unreliable,
      ...(part.metadata?.nativeMarkColour || part.metadata?.nativeMarkMeasured ? { nativeMarkGrounded: true as const } : {}),
      grid: part.grid,
    };
  }

  private boxOverlapFraction(mask: Uint8Array, box: ScenePixelBox): number {
    let total = 0;
    let inside = 0;
    const w = this.workingSize.width;
    const h = this.workingSize.height;
    for (let y = 0; y < h; y++) {
      const row = y * w;
      const inY = y >= box.y && y < box.y + box.height;
      for (let x = 0; x < w; x++) {
        if (mask[row + x]! < 128) continue;
        total++;
        if (inY && x >= box.x && x < box.x + box.width) inside++;
      }
    }
    return total > 0 ? inside / total : 0;
  }

  private maskBoxIoU(mask: Uint8Array, box: ScenePixelBox): number {
    let total = 0;
    let inside = 0;
    const w = this.workingSize.width;
    const h = this.workingSize.height;
    for (let y = 0; y < h; y++) {
      const row = y * w;
      const inY = y >= box.y && y < box.y + box.height;
      for (let x = 0; x < w; x++) {
        if (mask[row + x]! < 128) continue;
        total++;
        if (inY && x >= box.x && x < box.x + box.width) inside++;
      }
    }
    const boxArea = Math.max(1, box.width * box.height);
    const union = total + boxArea - inside;
    return union > 0 ? inside / union : 0;
  }

  private maskPairIoU(a: Uint8Array, b: Uint8Array): number {
    let inter = 0;
    let union = 0;
    const len = Math.min(a.length, b.length);
    for (let i = 0; i < len; i++) {
      const ba = a[i]! >= 128;
      const bb = b[i]! >= 128;
      if (ba && bb) inter++;
      if (ba || bb) union++;
    }
    return union > 0 ? inter / union : 0;
  }

  /** Working-size alpha for a raw detector mask. */
  private rawToWorkingAlpha(raw: SceneRawSegmentMask): Uint8Array {
    return raw.width === this.workingSize.width && raw.height === this.workingSize.height
      ? raw.alpha.slice()
      : upsampleAlpha8Bilinear(raw.alpha, raw.width, raw.height, this.workingSize.width, this.workingSize.height);
  }

  /** A 0.55-0.79 reliable detection whose mask lies mostly inside the person's near box. */
  private isCorroboratedWeakMask(raw: SceneRawSegmentMask, nearBox: ScenePixelBox | null): boolean {
    return nearBox !== null && !raw.unreliable && !raw.cleanupGuarded && raw.score >= MIN_SAM_CORROBORATED_SCORE
      && this.boxOverlapFraction(this.rawToWorkingAlpha(raw), nearBox) >= MIN_NEAR_OVERLAP_FOR_WEAK_MASK;
  }

  /**
   * Resolves an interactive box-seeded segmenter query (`segmentBox`) clipped to `withinMask`.
   * Used both when text segmentation misses and when an ambiguous noun carries a `near` seed box.
   * Every candidate is ranked by 0.5 * IoU-with-the-box + 0.5 * score; a 0.55-0.79 candidate is admitted only
   * when most of it lies inside the box it was seeded from. When a 0.55-0.79 candidate wins, `strong` is the
   * candidate the 0.8 floor would have chosen (if any), for the cast-shadow comparison.
   */
  private async resolveSamBoxMask(
    near: SceneNormalizedBox,
    noun: string,
    withinMask: Uint8Array | null,
    signal: AbortSignal,
  ): Promise<SamBoxChoice & { readonly strong?: SamBoxChoice } | null> {
    if (!this.tools.segmentBox) return null;
    const boxMasks = await this.tools.segmentBox(near, noun, signal).catch(() => null);
    if (!boxMasks?.length) return null;
    const nearBox = normalizedBoxToPixelBox(near, this.workingSize);
    let best: { raw: SceneRawSegmentMask; base: Uint8Array; rank: number } | null = null;
    let strong = null as { raw: SceneRawSegmentMask; base: Uint8Array; rank: number } | null;
    for (const raw of boxMasks) {
      if (raw.unreliable || raw.cleanupGuarded || raw.score < MIN_SAM_CORROBORATED_SCORE) continue;
      const base = this.rawToWorkingAlpha(raw);
      let pixels = 0;
      for (let i = 0; i < base.length; i++) {
        if (withinMask) base[i] = Math.min(base[i]!, withinMask[i]!);
        if (base[i]! >= 128) pixels++;
      }
      if (pixels < 4) continue;
      if (raw.score < SCENE_MODEL_LIMITS.minSamScore
        && this.boxOverlapFraction(base, nearBox) < MIN_NEAR_OVERLAP_FOR_WEAK_MASK) continue;
      const rank = 0.5 * this.maskBoxIoU(base, nearBox) + 0.5 * raw.score;
      if (!best || rank > best.rank) best = { raw, base, rank };
      if (raw.score >= SCENE_MODEL_LIMITS.minSamScore && (!strong || rank > strong.rank)) strong = { raw, base, rank };
    }
    const choice = (c: { raw: SceneRawSegmentMask; base: Uint8Array }): SamBoxChoice =>
      ({ alpha: c.base, score: c.raw.score, scoreKind: c.raw.scoreKind, alreadyGrown: c.raw.alreadyGrown });
    if (!best) return null;
    return strong && strong.raw !== best.raw ? { ...choice(best), strong: choice(strong) } : choice(best);
  }

  /** True when `fallback`, the 0.8-floor path's part, holds the cast shadow the weak box part `weak` leaves out. */
  private castChoice(weak: ScenePart, fallback: ScenePart): boolean {
    return readFallbackMarkCast(this.source, weak.mask.resolveWorkingMask(), fallback.mask.resolveWorkingMask()).holdsCast;
  }

  private matchExistingPartsForNoun(noun: string, confirmation = false): readonly ScenePart[] {
    const tokens = noun.toLowerCase().split(/[^a-z0-9]+/u).filter(t => t.length >= 2);
    if (tokens.length === 0) return [];
    const kindAliases: Readonly<Record<string, readonly ScenePartKind[]>> = {
      product: ['product'],
      subject: ['product'],
      item: ['product'],
      object: ['product'],
      backdrop: ['backdrop'],
      background: ['backdrop'],
      shadow: ['cast-shadow', 'contact-shadow'],
      hole: ['interior-hole'],
      holes: ['interior-hole'],
      hardware: ['hardware'],
      handle: ['hardware', 'product-subpart'],
      lock: ['hardware', 'product-subpart'],
      logo: ['logo', 'mark'],
      badge: ['logo', 'mark'],
      sticker: confirmation ? ['logo', 'mark', 'label'] : ['mark', 'label'],
      mark: ['mark', 'logo'],
      speck: ['mark', 'logo'],
      specks: ['mark', 'logo'],
      caption: ['text', 'mark'],
      text: ['text'],
      glass: ['glass-pane'],
      pane: ['glass-pane'],
      window: ['glass-pane'],
      person: ['person'],
      floor: ['floor'],
      wall: ['wall'],
    };
    const matchedKinds = new Set<ScenePartKind>();
    for (const token of tokens) {
      const aliases = kindAliases[token];
      if (aliases) for (const k of aliases) matchedKinds.add(k);
    }
    const namesMark = /\b(?:texts?|words?|letters?|lettering|glyphs?|characters?|engravings?|marks?|overlays?|logos?|stamps?|watermarks?|captions?|badges?|stickers?)\b|\blabel\s+ink\b/iu.test(noun);
    const matches: ScenePart[] = [];
    for (const part of this.parts.values()) {
      if (part.unreliable) continue;
      // Shared colour or connective words do not make cached text evidence for product structure.
      if (part.kind === 'text' && !namesMark) continue;
      const hay = `${part.name} ${part.label} ${part.kind}`.toLowerCase();
      if (matchedKinds.has(part.kind) || ((!confirmation || !matchedKinds.size) && tokens.some(t => hay.includes(t)))) {
        matches.push(part);
      }
    }
    return matches;
  }

  /**
   * Grounds a `LayerProgram` `PartQuery` on the device or paired local worker.
   * Mark queries retain their detector bounds for removal rendering and native replay.
   */
  async groundPartQuery(
    id: PartId,
    query: PartQuery,
    signal?: AbortSignal,
    context?: FindGroundingContext,
  ): Promise<PartGroundingResult> {
    const activeSignal = signal ?? new AbortController().signal;

    switch (query.kind) {
      case 'auto-people': {
        if (!this.tools.segmentText) {
          return Object.freeze({ status: 'missing', reason: 'Couldn\u2019t look for people on this device.' });
        }
        const protection = { kind: 'people-and-products', productPrompts: [] } as const;
        const people = await this.ensurePart(protection, activeSignal);
        const onlyPeople = people.filter(p => p.kind === 'person');
        if (onlyPeople.length === 0) {
          if (!this.resolvedQueries.has(this.queryKey(protection))) {
            return { status: 'missing', reason: 'Couldn\u2019t confirm whether anyone is in the photo.' };
          }
          // Record the detector-confirmed absence of people so `protect: { part: id }` evaluates
          // to an empty mask rather than tripping fail-closed missing-mask refusal.
          this.confirmedEmptyParts.add(id);
          return Object.freeze({ status: 'resolved', parts: Object.freeze([]) });
        }
        // Also register a unified part under `id` so `{ part: id }` evaluates to the union of detected people.
        const union = new Uint8Array(this.workingSize.width * this.workingSize.height);
        for (const person of onlyPeople) {
          const m = person.mask.resolveWorkingMask();
          for (let i = 0; i < union.length; i++) if (m[i]! > union[i]!) union[i] = m[i]!;
        }
        const combined = this.makePartFromWorkingAlpha({
          name: id,
          kind: 'person',
          label: `auto-people (${onlyPeople.length})`,
          tier: 1,
          alpha: union,
          confidence: Math.min(...onlyPeople.map(p => p.confidence)),
          scoreKind: 'detector-confidence',
          provenance: 'tier1-delivery-gate',
        });
        return Object.freeze({
          status: 'resolved',
          parts: Object.freeze(combined ? [this.registerPart(combined)] : onlyPeople),
        });
      }

      case 'auto-hardware': {
        const insidePart = this.resolvePartByRef(query.inside);
        if (!insidePart) {
          return Object.freeze({ status: 'missing', reason: 'Couldn\u2019t find the part that holds the hardware.' });
        }
        const material = Boolean(requestedRecolorTarget(context?.goal));
        const hwMask = extractAutoHardwareMask(this.source, insidePart.mask.resolveWorkingMask(), material ? 'material' : 'legacy');
        if (!hwMask) {
          if (material && !insidePart.unreliable) {
            this.confirmedEmptyParts.add(id);
            return { status: 'resolved', parts: Object.freeze([]) };
          }
          return Object.freeze({ status: 'missing', reason: 'Couldn\u2019t find any metal hardware on that part.' });
        }
        const part = this.makePartFromWorkingAlpha({
          name: id,
          kind: 'hardware',
          label: `hardware inside ${insidePart.name}`,
          tier: 1,
          alpha: hwMask,
          confidence: 0.85,
          scoreKind: 'classical',
          provenance: 'tier1-auto-hardware',
          parentName: insidePart.name,
        });
        return part
          ? Object.freeze({ status: 'resolved', parts: Object.freeze([this.registerPart(part)]) })
          : Object.freeze({ status: 'missing', reason: 'Couldn\u2019t outline the hardware.' });
      }

      case 'interior-holes': {
        const insidePart = this.resolvePartByRef(query.inside);
        if (!insidePart) {
          return Object.freeze({ status: 'missing', reason: 'Couldn\u2019t find the part with the holes.' });
        }
        const holesMask = extractInteriorHolesMask(
          this.source,
          insidePart.mask.resolveWorkingMask(),
          this._geometry.backdropRgb,
        );
        if (!holesMask) {
          return Object.freeze({ status: 'missing', reason: 'Couldn\u2019t find any holes in that part.' });
        }
        const part = this.makePartFromWorkingAlpha({
          name: id,
          kind: 'interior-hole',
          label: `interior holes of ${insidePart.name}`,
          tier: 1,
          alpha: holesMask,
          confidence: 0.9,
          scoreKind: 'classical',
          provenance: 'tier0-hole',
          parentName: insidePart.name,
        });
        return part
          ? Object.freeze({ status: 'resolved', parts: Object.freeze([this.registerPart(part)]) })
          : Object.freeze({ status: 'missing', reason: 'Couldn\u2019t outline the holes.' });
      }

      case 'mark-stroke': {
        const box = normalizedBoxToPixelBox(query.near, this.workingSize);
        // Same-ink completion adds missed stroke holes and backdrop fragments only when measured.
        const extracted = groundMarkStrokeWithInkCoverage(this.source, box);
        if (!extracted) {
          return Object.freeze({ status: 'missing', reason: 'Couldn\u2019t find a mark there.' });
        }
        const part = this.makePartFromWorkingAlpha({
          name: id,
          kind: 'mark',
          label: `mark-stroke (${id})`,
          tier: 1,
          alpha: extracted.mask,
          markCore: extracted.core,
          writeScope: this.makeWriteScope(query.near),
          confidence: 0.88,
          scoreKind: 'classical',
          provenance: 'tier1-mark-stroke',
        });
        return part
          ? Object.freeze({ status: 'resolved', parts: Object.freeze([this.registerPart(part)]) })
          : Object.freeze({ status: 'missing', reason: 'Couldn\u2019t outline that mark.' });
      }

      case 'overlay-strokes': {
        // Lettering or a graphic overlaid on the surface in the box: only its strokes, their edges and soft shadow.
        const box = normalizedBoxToPixelBox(query.near, this.workingSize);
        const found = extractOverlayStrokes(this.source, box);
        if (found.status !== 'found') {
          return Object.freeze({ status: 'missing', reason: found.status === 'weak' ? QUERY_COPY.overlayStrokesWeak
            : found.status === 'solid' ? QUERY_COPY.overlayStrokesSolid : QUERY_COPY.overlayStrokesNone });
        }
        const part = this.makePartFromWorkingAlpha({
          name: id,
          kind: 'mark',
          label: 'overlaid lettering',
          tier: 1,
          alpha: found.mask,
          markCore: found.core,
          writeScope: this.makeWriteScope(query.near, null, found.mask),
          confidence: 0.85,
          scoreKind: 'classical',
          provenance: 'tier1-mark-stroke',
          metadata: { overlayStrokes: true, overlayContrast: Math.round(found.contrast) },
        });
        return part
          ? Object.freeze({ status: 'resolved', parts: Object.freeze([this.registerPart(part)]) })
          : Object.freeze({ status: 'missing', reason: QUERY_COPY.overlayStrokesNone });
      }

      case 'person-selection': {
        if (!this.tools.resolvePersonSelection) {
          return Object.freeze({ status: 'missing', reason: 'Couldn\u2019t select the person on this device.' });
        }
        const raw = await this.tools.resolvePersonSelection(query.regionKey, activeSignal).catch(() => null);
        if (!raw || raw.unreliable) {
          return Object.freeze({ status: 'missing', reason: 'Couldn\u2019t use that selection.' });
        }
        const alpha = raw.width === this.workingSize.width && raw.height === this.workingSize.height
          ? raw.alpha
          : upsampleAlpha8Bilinear(raw.alpha, raw.width, raw.height, this.workingSize.width, this.workingSize.height);
        const part = this.makePartFromWorkingAlpha({
          name: id,
          kind: 'custom',
          label: raw.label ?? `selection (${query.regionKey})`,
          tier: 1,
          alpha,
          confidence: raw.score,
          scoreKind: raw.scoreKind,
          provenance: 'tier1-person-selection',
          writeScope: this.makeWriteScope(undefined, null, alpha),
          markCore: raw.alreadyGrown ? undefined : alpha,
          ...(raw.regionId ? { regionId: raw.regionId } : {}),
        });
        return part
          ? Object.freeze({ status: 'resolved', parts: Object.freeze([this.registerPart(part)]) })
          : Object.freeze({ status: 'missing', reason: 'Couldn\u2019t find the person you selected.' });
      }

      case 'capability-mask': {
        if (!this.tools.resolveCapabilityMask) {
          return Object.freeze({ status: 'missing', reason: 'Couldn\u2019t outline that part on this device.' });
        }
        const raw = await this.tools.resolveCapabilityMask(query.capabilityId, activeSignal).catch(() => null);
        if (!raw || raw.unreliable) {
          return Object.freeze({ status: 'missing', reason: 'Couldn\u2019t outline that part.' });
        }
        const alpha = raw.width === this.workingSize.width && raw.height === this.workingSize.height
          ? raw.alpha
          : upsampleAlpha8Bilinear(raw.alpha, raw.width, raw.height, this.workingSize.width, this.workingSize.height);
        const part = this.makePartFromWorkingAlpha({
          name: id,
          kind: 'custom',
          label: raw.label ?? `capability (${query.capabilityId})`,
          tier: 1,
          alpha,
          confidence: raw.score,
          scoreKind: raw.scoreKind,
          provenance: 'tier1-capability-mask',
          ...(raw.regionId ? { regionId: raw.regionId } : {}),
        });
        return part
          ? Object.freeze({ status: 'resolved', parts: Object.freeze([this.registerPart(part)]) })
          : Object.freeze({ status: 'missing', reason: 'Couldn\u2019t outline that part.' });
      }

      case 'sam-points': {
        const result = await this.groundSamPoints(id, query, activeSignal);
        const removal = Boolean(context?.removalTarget && isRemovalRequest(context.goal ?? context.intent ?? ''));
        return removal ? this.groundAttachedShadow(id, this.growRemovalFringe(id, result)) : result;
      }

      case 'scattered-defects':
        return await this.groundScatteredDefectsQuery(id, query, activeSignal, context);

      case 'attached-shadow':
        return this.groundAttachedShadowQuery(id, query);

      case 'color-region':
        return this.groundColorRegion(id, query);

      case 'find': {
        const removal = Boolean(context?.nativeMarkRemoval
          || context?.removalTarget && isRemovalRequest(context.goal ?? context.intent ?? ''));
        // The person marked the thing to remove. Their mask is the target; no text search can do better or fail.
        const personRemoval = removal && context?.removalTarget && !query.within && this.tools.resolvePersonSelection
          ? await this.resolveFindFromPersonMask(id, query, activeSignal) : null;
        if (personRemoval) return this.groundAttachedShadow(id, this.growRemovalFringe(id, personRemoval));
        const result = await this.groundFindQuery(id, query, activeSignal, context);
        // The person pointed at the object and the device outlined it, but the planner's words found nothing (live
        // 2026-12-08: "white USB charging cable and its shadow"). The outline is then the target, never a fence.
        // Only on a miss: the device outline can also hold neighbours (carpet beside a sticker, a whole shelf).
        const seeded = result.status === 'missing' && removal && context?.removalTarget && !query.within
          && query.count === 'one' ? await this.resolveFindFromRemovalSeed(id, query, activeSignal) : null;
        if (seeded) return this.groundAttachedShadow(id, this.growRemovalFringe(id, seeded));
        if (removal) return this.groundAttachedShadow(id, this.growRemovalFringe(id, result));
        if (result.status !== 'missing' || !context?.primaryTarget || !this.tools.resolvePersonSelection) return result;
        return await this.resolveFindFromPersonMask(id, query, activeSignal) ?? result;
      }
    }
  }

  /**
   * Interactive SAM on the planner's clicks. Of the returned candidates, the highest-scoring one that covers every
   * foreground click and no background click wins; it is then clipped to `within`, which is also its write fence.
   */
  private async groundSamPoints(
    id: PartId, query: Extract<PartQuery, { kind: 'sam-points' }>, signal: AbortSignal,
  ): Promise<PartGroundingResult> {
    if (!this.tools.segmentPoints) return Object.freeze({ status: 'missing', reason: QUERY_COPY.samPointsUnavailable });
    const withinPart = query.within ? this.resolvePartByRef(query.within) : null;
    if (query.within && !withinPart) return Object.freeze({ status: 'missing', reason: QUERY_COPY.scopeMissing });
    const prompt = { foreground: query.foreground, background: query.background, ...(query.box ? { box: query.box } : {}) };
    const candidates = await this.tools.segmentPoints(prompt, query.label, signal).catch(() => null);
    signal.throwIfAborted();
    const { width, height } = this.workingSize;
    const at = ([x, y]: readonly [number, number]) =>
      Math.min(height - 1, Math.floor(y * height / SCENE_MODEL_GRID)) * width + Math.min(width - 1, Math.floor(x * width / SCENE_MODEL_GRID));
    const within = withinPart?.mask.resolveWorkingMask() ?? null;
    let best = null as { raw: SceneRawSegmentMask; alpha: Uint8Array } | null;
    for (const raw of candidates ?? []) {
      if (raw.unreliable || raw.cleanupGuarded || raw.score < MIN_SAM_CORROBORATED_SCORE) continue;
      if (best && raw.score <= best.raw.score) continue;
      const alpha = this.rawToWorkingAlpha(raw);
      // A candidate that misses a click inside the target, or spills onto a click the planner kept out, is wrong.
      if (query.foreground.some(point => alpha[at(point)]! < 128) || query.background.some(point => alpha[at(point)]! >= 128)) continue;
      let pixels = 0;
      for (let i = 0; i < alpha.length; i++) {
        if (within && within[i]! < alpha[i]!) alpha[i] = within[i]!;
        if (alpha[i]! >= 128) pixels++;
      }
      if (pixels >= 4) best = { raw, alpha };
    }
    if (!best) return Object.freeze({ status: 'missing', reason: QUERY_COPY.samPointsMissed });
    const part = this.makePartFromWorkingAlpha({
      name: id, kind: scopedFindKind(withinPart), label: query.label ?? id, tier: 1, alpha: best.alpha,
      confidence: best.raw.score, scoreKind: best.raw.scoreKind, provenance: 'tier1-sam',
      ...(best.raw.regionId ? { regionId: best.raw.regionId } : {}),
      ...(best.raw.alreadyGrown ? { alreadyGrown: best.raw.alreadyGrown } : {}),
      ...(withinPart || query.box ? { writeScope: this.makeWriteScope(query.box, withinPart) } : {}),
      ...(withinPart ? { parentName: withinPart.name } : {}),
    });
    if (!part) return Object.freeze({ status: 'missing', reason: QUERY_COPY.samPointsMissed });
    return Object.freeze({ status: 'resolved', parts: Object.freeze([this.registerPart(part)]) });
  }

  /**
   * Many tiny specks on a grounded surface (whole frame when none), optionally inside `near`. The detector runs on a
   * strip cropped to the searched rows (or columns) and keeps the frame's long edge, so its speck size limits are the
   * full photo's; only the cost shrinks.
   */
  private async groundScatteredDefectsQuery(
    id: PartId, query: Extract<PartQuery, { kind: 'scattered-defects' }>, signal: AbortSignal, context?: FindGroundingContext,
  ): Promise<PartGroundingResult> {
    const surfacePart = query.surface ? this.resolvePartByRef(query.surface) : null;
    if (query.surface && !surfacePart) return Object.freeze({ status: 'missing', reason: QUERY_COPY.scopeMissing });
    const { width, height } = this.workingSize;
    const n = width * height;
    const surfaceAlpha = surfacePart?.mask.resolveWorkingMask() ?? null;
    const surface = surfaceAlpha ? Uint8Array.from(surfaceAlpha, v => (v >= 128 ? 1 : 0)) : null;
    const protect = await this.scatteredProtection(noun => this.askTextUnion(noun, signal), context, surfacePart?.name);
    if (typeof protect === 'string') return Object.freeze({ status: 'missing', reason: QUERY_COPY.detectorSilent(protect) });
    const nearBox = query.near ? normalizedBoxToPixelBox(query.near, this.workingSize) : null;
    const bound = nearBox ? new Uint8Array(n) : null;
    if (bound && nearBox) {
      for (let y = nearBox.y; y < nearBox.y + nearBox.height; y++) bound.fill(255, y * width + nearBox.x, y * width + nearBox.x + nearBox.width);
    }
    const found = findSmallDefectsInStrip({
      source: this.source, surface, protect, within: bound, polarity: query.polarity ?? null,
      // A near box is drawn around what a review saw, often one missed speck; a whole surface needs a scatter of two.
      plural: !nearBox,
    });
    if (found.status === 'none') {
      return Object.freeze({ status: 'missing', reason: found.why === 'texture' ? QUERY_COPY.specksTexture : QUERY_COPY.specksNone });
    }
    const writeScope = this.makeWriteScope(query.near, surfacePart);
    const part = this.makePartFromWorkingAlpha({
      name: id, kind: 'custom', label: 'small specks', tier: 1, alpha: found.alpha, markCore: found.core,
      confidence: found.confidence, scoreKind: 'classical', provenance: 'tier1-mark-stroke', alreadyGrown: true,
      metadata: { scatteredSpecks: found.count },
      ...(writeScope ? { writeScope } : {}),
      ...(surfacePart ? { parentName: surfacePart.name } : {}),
    });
    if (!part) return Object.freeze({ status: 'missing', reason: QUERY_COPY.specksNone });
    this.partDependencies.set(id, surfacePart ? [surfacePart.name] : []);
    return Object.freeze({ status: 'resolved', parts: Object.freeze([this.registerPart(part)]), unconfirmed: true });
  }

  /**
   * The cast shadow attached to an already grounded part, as its own part. A removal target's measured shadow is
   * reused; otherwise it is measured the same way, inside the part's write scope and outside protected parts.
   */
  private groundAttachedShadowQuery(id: PartId, query: Extract<PartQuery, { kind: 'attached-shadow' }>): PartGroundingResult {
    const owner = this.resolvePartByRef(query.of);
    if (!owner || owner.unreliable) return Object.freeze({ status: 'missing', reason: QUERY_COPY.scopeMissing });
    const { width, height } = this.workingSize;
    const measured = this.getAttachedShadow(owner.name);
    const bound = owner.writeScope ? owner.writeScope('working', { x: 0, y: 0, width, height }, this.workingSize) : null;
    const mask = measured ?? detectAttachedObjectShadow({
      source: this.source, core: owner.mask.resolveWorkingMask(), bound, protectedMask: this.removalProtectedMask(owner),
    })?.mask ?? null;
    if (!mask) return Object.freeze({ status: 'missing', reason: QUERY_COPY.shadowMissing });
    const part = this.makePartFromWorkingAlpha({
      name: id, kind: 'cast-shadow', label: `shadow of ${owner.label}`, tier: 1, alpha: mask.slice(),
      confidence: 0.75, scoreKind: 'classical', provenance: 'tier0-classical', parentName: owner.name,
    });
    if (!part) return Object.freeze({ status: 'missing', reason: QUERY_COPY.shadowMissing });
    this.partDependencies.set(id, [owner.name]);
    return Object.freeze({ status: 'resolved', parts: Object.freeze([this.registerPart(part)]) });
  }

  /**
   * Pixels inside `near` (and `within`) whose colour is within `tolerance` DeltaE00 of the colour at `seed`, as the
   * one connected region nearest the seed. The match is measured on `near` padded by half its long side, so a stain
   * boxed tightly is still small against its surround; a match that fills most of that window, or reaches all four of
   * its sides, is the surface rather than a mark on it and is refused. Writes stay inside `near` (a hard fence).
   */
  private groundColorRegion(id: PartId, query: Extract<PartQuery, { kind: 'color-region' }>): PartGroundingResult {
    const withinPart = query.within ? this.resolvePartByRef(query.within) : null;
    if (query.within && !withinPart) return Object.freeze({ status: 'missing', reason: QUERY_COPY.scopeMissing });
    const { width, height, data } = this.source;
    const box = normalizedBoxToPixelBox(query.near, this.workingSize);
    const pad = Math.max(COLOR_REGION_MIN_PAD_PX, Math.ceil(Math.max(box.width, box.height) / 2));
    const wx = Math.max(0, box.x - pad), wy = Math.max(0, box.y - pad);
    const win = {
      x: wx, y: wy,
      width: Math.min(width, box.x + box.width + pad) - wx, height: Math.min(height, box.y + box.height + pad) - wy,
    };
    const within = withinPart?.mask.resolveWorkingMask() ?? null;
    const crop = new Uint8Array(win.width * win.height * 4);
    const cropWithin = new Uint8Array(win.width * win.height);
    for (let y = 0; y < win.height; y++) {
      const row = (win.y + y) * width + win.x;
      crop.set(data.subarray(row * 4, (row + win.width) * 4), y * win.width * 4);
      for (let x = 0; x < win.width; x++) cropWithin[y * win.width + x] = !within || within[row + x]! >= 128 ? 1 : 0;
    }
    const seedX = Math.min(width - 1, Math.floor(query.seed[0] * width / SCENE_MODEL_GRID)) - win.x;
    const seedY = Math.min(height - 1, Math.floor(query.seed[1] * height / SCENE_MODEL_GRID)) - win.y;
    // The colour is read from a 3x3 patch at the seed, so one noisy pixel does not set it.
    const sampleBox = { x: Math.max(0, seedX - 1), y: Math.max(0, seedY - 1), width: 3, height: 3 };
    let found: ReturnType<typeof colorRegionQuery> | null;
    try {
      found = colorRegionQuery({
        image: { data: crop, width: win.width, height: win.height }, sampleBox,
        toleranceDe: query.tolerance ?? COLOR_REGION_DEFAULT_TOLERANCE, within: cropWithin, near: { x: seedX, y: seedY },
      });
    } catch {
      found = null;
    }
    if (!found || found.selectedPixels === 0) return Object.freeze({ status: 'missing', reason: QUERY_COPY.colorRegionNone });
    let x0 = win.width, y0 = win.height, x1 = -1, y1 = -1;
    for (let i = 0; i < found.matte.length; i++) {
      if (!found.matte[i]) continue;
      const x = i % win.width, y = (i - x) / win.width;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    const touchesEverySide = x0 === 0 && y0 === 0 && x1 === win.width - 1 && y1 === win.height - 1;
    if (found.selectedPixels > COLOR_REGION_MAX_BOX_FRACTION * win.width * win.height || touchesEverySide) {
      return Object.freeze({ status: 'missing', reason: QUERY_COPY.colorRegionFlood });
    }
    // Only the part of the match inside `near` is kept.
    const alpha = new Uint8Array(width * height);
    let kept = 0;
    for (let y = box.y; y < box.y + box.height; y++) {
      for (let x = box.x; x < box.x + box.width; x++) {
        const v = found.matte[(y - win.y) * win.width + x - win.x]!;
        alpha[y * width + x] = v;
        if (v) kept++;
      }
    }
    if (kept === 0) return Object.freeze({ status: 'missing', reason: QUERY_COPY.colorRegionNone });
    const fence = new Uint8Array(width * height);
    for (let y = 0; y < box.height; y++) fence.fill(255, (box.y + y) * width + box.x, (box.y + y) * width + box.x + box.width);
    const part = this.makePartFromWorkingAlpha({
      name: id, kind: scopedFindKind(withinPart), label: 'matching colour', tier: 1, alpha, markCore: alpha,
      confidence: 0.8, scoreKind: 'classical', provenance: 'tier0-classical',
      writeScope: this.makeWriteScope(query.near, withinPart, fence),
      ...(withinPart ? { parentName: withinPart.name } : {}),
    });
    if (!part) return Object.freeze({ status: 'missing', reason: QUERY_COPY.colorRegionNone });
    return Object.freeze({ status: 'resolved', parts: Object.freeze([this.registerPart(part)]), unconfirmed: true });
  }

  /**
   * The removal query the device outline answered; the outline names one object, so no second query takes it.
   * An ES private field: scene snapshots serialise the builder's own fields, and this is not scene state.
   */
  #removalSeedFor: PartId | null = null;

  /**
   * The device outline as a detector-like removal matte: provenance `tier1-sam` and no write scope, so
   * `growRemovalFringe` takes the rim and `groundAttachedShadow` the cast shadow outside it. Null (words decide)
   * when there is no outline, it is empty, or another query already took it.
   */
  private async resolveFindFromRemovalSeed(
    id: PartId, query: Extract<PartQuery, { kind: 'find' }>, signal: AbortSignal,
  ): Promise<PartGroundingResult | null> {
    if (!this.tools.resolveRemovalSeed || (this.#removalSeedFor !== null && this.#removalSeedFor !== id)) return null;
    const raw = await this.tools.resolveRemovalSeed(signal).catch(() => null);
    signal.throwIfAborted();
    if (!raw || raw.unreliable) return null;
    const alpha = raw.width === this.workingSize.width && raw.height === this.workingSize.height
      ? raw.alpha
      : upsampleAlpha8Bilinear(raw.alpha, raw.width, raw.height, this.workingSize.width, this.workingSize.height);
    let pixels = 0;
    for (let i = 0; i < alpha.length; i++) if (alpha[i]! >= 128) pixels++;
    if (pixels < 4) return null;
    const part = this.makePartFromWorkingAlpha({
      name: id, kind: 'custom', label: query.noun, tier: 1, alpha, confidence: raw.score, scoreKind: raw.scoreKind,
      provenance: 'tier1-sam', metadata: { deviceOutline: true },
    });
    if (!part) return null;
    this.#removalSeedFor = id;
    return Object.freeze({ status: 'resolved', parts: Object.freeze([this.registerPart(part)]) });
  }

  /** A person mask stands in for a target the detectors could not name. It is never refined past its own edge. */
  private async resolveFindFromPersonMask(
    id: PartId, query: Extract<PartQuery, { kind: 'find' }>, signal: AbortSignal,
  ): Promise<PartGroundingResult | null> {
    const raw = await this.tools.resolvePersonSelection?.('person-mask', signal).catch(() => null);
    signal.throwIfAborted();
    if (!raw || raw.unreliable) return null;
    const alpha = raw.width === this.workingSize.width && raw.height === this.workingSize.height
      ? raw.alpha
      : upsampleAlpha8Bilinear(raw.alpha, raw.width, raw.height, this.workingSize.width, this.workingSize.height);
    const part = this.makePartFromWorkingAlpha({
      name: id,
      kind: 'custom',
      label: query.noun,
      tier: 1,
      alpha,
      confidence: raw.score,
      scoreKind: raw.scoreKind,
      provenance: 'tier1-person-selection',
      writeScope: this.makeWriteScope(undefined, null, alpha),
      markCore: raw.alreadyGrown ? undefined : alpha,
      ...(raw.regionId ? { regionId: raw.regionId } : {}),
    });
    return part ? Object.freeze({ status: 'resolved', parts: Object.freeze([this.registerPart(part)]) }) : null;
  }

  /**
   * Detector and person mattes for a removal grow over the object's measured fringe; see `growMatteOverFringe`.
   * A multi-instance find (`count: 'all'`) grows its union, and each instance's write target takes the grown
   * pixels nearest it. A person mask may grow `PERSON_FRINGE_REACH` pixels past its own edge, and its write
   * scope widens to match. Growth never enters a protected part of the scene (see `removalProtectedMask`).
   */
  private growRemovalFringe(id: PartId, result: PartGroundingResult): PartGroundingResult {
    if (result.status !== 'resolved' || result.parts.length < 1) return result;
    const part = result.parts[0]!;
    if (part.name !== id || part.unreliable
      || (part.provenance !== 'tier1-sam' && part.provenance !== 'tier1-person-selection')) return result;
    if (result.parts.slice(1).some(other => other.parentName !== id)) return result;
    const { width, height } = this.workingSize;
    const full = { x: 0, y: 0, width, height };
    const matte = part.mask.resolveWorkingMask();
    // A person mask is its own write scope, so its rim could never be reached; let it grow a few pixels past it.
    const person = part.provenance === 'tier1-person-selection';
    const personScope = person
      ? this.makeWriteScope(undefined, null, Uint8Array.from(
        dilate(Uint8Array.from(matte, v => Number(v > 0)), width, height, PERSON_FRINGE_REACH), v => v ? 255 : 0))
      : undefined;
    const writeScope = personScope ?? part.writeScope;
    const bound = writeScope ? writeScope('working', full, this.workingSize) : null;
    const growth = growMatteOverFringe({
      source: this.source, matte, bound, protectedMask: this.removalProtectedMask(part),
      residueThreshold: MIN_RESIDUE_PIXELS,
    });
    if (!growth) return result;
    // The grown matte is the object: its whole extent and rim are the core written at full alpha.
    const core = Uint8Array.from(growth.alpha, value => value >= 128 ? 255 : 0);
    const markTargets = part.markTargets ? this.growMarkTargets(part.markTargets, core) : undefined;
    const grown = this.makePartFromWorkingAlpha({
      name: part.name, kind: part.kind, label: part.label, tier: part.tier, alpha: growth.alpha,
      confidence: part.confidence, scoreKind: part.scoreKind, provenance: part.provenance, alreadyGrown: true,
      metadata: { ...part.metadata, fringeGrownPx: growth.grown, fringeRingBefore: growth.ringResidueBefore,
        fringeRingAfter: growth.ringResidueAfter },
      markCore: core,
      ...(markTargets ? { markTargets } : {}),
      ...(writeScope ? { writeScope } : {}),
      ...(part.parentName ? { parentName: part.parentName } : {}),
      ...(part.mask.regionId ? { regionId: part.mask.regionId } : {}),
    });
    if (!grown) return result;
    const registered = this.registerPart(grown);
    this.#mattesBeforeRim.set(registered, matte);
    return Object.freeze({ ...result, parts: Object.freeze([registered, ...result.parts.slice(1)]) });
  }

  /**
   * Measures the cast shadow attached to a resolved removal target and records it for `getAttachedShadow`. The
   * target's own matte is unchanged; the shadow stays inside its write scope and outside protected parts.
   */
  private groundAttachedShadow(id: PartId, result: PartGroundingResult): PartGroundingResult {
    this.attachedShadows.delete(id);
    this.#removalTargets.delete(id);
    if (result.status === 'ambiguous') {
      for (const part of result.candidates) {
        this.#removalTargets.set(part.name, { part, others: result.candidates.filter(other => other !== part) });
      }
    }
    if (result.status !== 'resolved' || !result.parts.length) return result;
    const part = result.parts[0]!;
    // Scattered specks have no one attached shadow; `growRemovalFringe` leaves them alone too.
    if (part.name !== id || part.unreliable || part.metadata?.scatteredSpecks !== undefined) return result;
    const { width, height } = this.workingSize;
    const bound = part.writeScope ? part.writeScope('working', { x: 0, y: 0, width, height }, this.workingSize) : null;
    const shadow = detectAttachedObjectShadow({
      source: this.source, core: part.mask.resolveWorkingMask(), bound, protectedMask: this.removalProtectedMask(part),
    });
    if (shadow) this.attachedShadows.set(id, { part, mask: shadow.mask });
    this.#removalTargets.set(id, { part, others: null });
    return result;
  }

  /**
   * See `getLocalRemovalExtra`. A candidate the person chose (`others` set) was never prepared as a removal target, so
   * it also gets its rim here; it is not registered again, which would expire the choice.
   */
  private measureLocalRemovalExtra(part: ScenePart, others: readonly ScenePart[] | null): Uint8Array | null {
    if (part.unreliable || part.metadata?.scatteredSpecks !== undefined) return null;
    const { width, height } = this.workingSize;
    const full = { x: 0, y: 0, width, height };
    const matte = part.mask.resolveWorkingMask();
    let protectedMask = this.removalProtectedMask(part);
    for (const other of others ?? []) {
      const alpha = other.mask.resolveWorkingMask();
      protectedMask ??= new Uint8Array(matte.length);
      for (let i = 0; i < alpha.length; i++) if (alpha[i]! >= 128 && matte[i]! < 128) protectedMask[i] = 255;
    }
    const rim = others && part.provenance === 'tier1-sam' ? growMatteOverFringe({
      source: this.source, matte, bound: part.writeScope?.('working', full, this.workingSize) ?? null, protectedMask,
      residueThreshold: MIN_RESIDUE_PIXELS,
    })?.alpha : undefined;
    // The search box is only where to look for the object; its shadow may cross it, but never a real fence.
    const fence = part.writeScope && containmentFenceOf(part.writeScope);
    const shadow = this.sureShadowOf(rim ?? matte, this.#mattesBeforeRim.get(part) ?? matte, fence ? fence('working', full, this.workingSize) : null, protectedMask);
    if (!rim) return shadow;
    return Uint8Array.from(rim, (value, i) => value >= 128 || shadow?.[i] ? 255 : 0);
  }

  /**
   * The shadow and mirror image sure enough to remove on device, or null. When the two together are not dark enough,
   * each is judged alone: a shadow by its darkness, a mirror image by the match with the flipped object that
   * `detectAttachedReflection` already demands (on a dark glossy surface it is brighter than the surface). The rim can
   * grow into the first rows of a mirror image of the same colour, so that match is also tried on `beforeRim`.
   */
  private sureShadowOf(
    core: Uint8Array, beforeRim: Uint8Array, bound: Uint8Array | null, protectedMask: Uint8Array | null,
  ): Uint8Array | null {
    const input = { source: this.source, core, bound, protectedMask };
    const found = detectAttachedObjectShadow(input);
    const reflection = (found?.reflectionPixels ? detectAttachedReflection(input) : null)
      ?? (beforeRim !== core ? detectAttachedReflection({ ...input, core: beforeRim }) : null);
    const mirrored = reflection && reflection.pixels >= CONFIDENT_SHADOW_MIN_PIXELS ? reflection.mask : null;
    const sure = (shadow: Uint8Array) => measureAttachedShadowConfidence({ source: this.source, core, shadow }).confident;
    const cast = found && (sure(found.mask)
      || mirrored && sure(found.mask.map((value, i) => mirrored[i] ? 0 : value))) ? found.mask : null;
    if (!cast || !mirrored) return cast ?? mirrored;
    return cast.map((value, i) => value || mirrored[i]!);
  }

  /**
   * What a removal's fringe growth must never take: people, products, hardware, labels, logos, panes and product
   * parts already in the scene. The target itself, its own instances and parents, and any part holding most of
   * the target (the product a sticker sits on) are not neighbours and are left out.
   */
  private removalProtectedMask(target: ScenePart): Uint8Array | null {
    const core = target.mask.resolveWorkingMask();
    let coreArea = 0;
    for (const value of core) if (value >= 128) coreArea++;
    if (!coreArea) return null;
    const related = new Set<ScenePartName>([target.name]);
    for (let name = target.parentName; name && !related.has(name); name = this.parts.get(name)?.parentName) related.add(name);
    let mask: Uint8Array | null = null;
    for (const part of this.parts.values()) {
      if (related.has(part.name) || part.parentName === target.name || part.unreliable) continue;
      if (part.kind !== 'product' && !ALIAS_MARK_PROTECTED_KINDS.has(part.kind)) continue;
      const alpha = part.mask.resolveWorkingMask();
      let shared = 0;
      for (let i = 0; i < alpha.length; i++) if (alpha[i]! >= 128 && core[i]! >= 128) shared++;
      if (shared * 2 >= coreArea) continue;
      mask ??= new Uint8Array(core.length);
      for (let i = 0; i < alpha.length; i++) if (alpha[i]! >= 128 && core[i]! < 128) mask[i] = 255;
    }
    return mask;
  }

  /** Each instance target of a grown multi-instance matte takes the grown core pixels nearest it. */
  private growMarkTargets(
    targets: readonly GroundedMarkTarget[], core: Uint8Array,
  ): readonly GroundedMarkTarget[] | undefined {
    const { width, height } = this.workingSize;
    const owner = new Int16Array(core.length).fill(-1);
    let queue: number[] = [];
    targets.forEach((target, index) => {
      const { roi, alpha } = target;
      for (let y = 0; y < roi.height; y++) {
        for (let x = 0; x < roi.width; x++) {
          const i = (roi.y + y) * width + roi.x + x;
          if (alpha[y * roi.width + x]! >= 128 && owner[i] === -1 && core[i]! >= 128) { owner[i] = index; queue.push(i); }
        }
      }
    });
    while (queue.length) {
      const next: number[] = [];
      for (const i of queue) {
        const x = i % width, y = (i - x) / width;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
            const j = ny * width + nx;
            if (owner[j] !== -1 || core[j]! < 128) continue;
            owner[j] = owner[i]!;
            next.push(j);
          }
        }
      }
      queue = next;
    }
    const grown = targets.map((target, index) => {
      const own = new Uint8Array(core.length);
      for (let i = 0; i < own.length; i++) if (owner[i] === index) own[i] = 255;
      return this.markTarget(target.id, own);
    });
    return grown.every(target => target !== null) ? grown as GroundedMarkTarget[] : undefined;
  }

  private async groundFindQuery(
    id: PartId, query: Extract<PartQuery, { kind: 'find' }>, activeSignal: AbortSignal, context?: FindGroundingContext,
  ): Promise<PartGroundingResult> {
    const withinPart = query.within ? this.resolvePartByRef(query.within) : null;
    if (query.within && !withinPart) {
      return Object.freeze({ status: 'missing', reason: 'Couldn\u2019t find the area to look inside.' });
    }
    const nearBox = query.near ? normalizedBoxToPixelBox(query.near, this.workingSize) : null;

    const writeScope = this.combineWriteScopes(this.makeWriteScope(query.near, withinPart), withinPart?.writeScope);
    // Crumbs, dust, specks: many tiny things no text detector outlines as one object (live w10-mug, 2026-12-07).
    const scattered = scatteredDefectRoute(query.noun);
    if (scattered) return await this.groundScatteredSpecks(id, query, scattered, withinPart, writeScope, activeSignal, context);
    const attributes = parseGroundingAttributes({ noun: query.noun, ...context });
    const rawByNoun = new Map<string, Promise<readonly SceneRawSegmentMask[] | null>>();
    const askDetector = (noun: string) => {
      let pending = rawByNoun.get(noun);
      if (!pending) {
        pending = this.tools.segmentText?.(noun, activeSignal).catch(() => null) ?? Promise.resolve(null);
        rawByNoun.set(noun, pending);
      }
      return pending;
    };
    // "the cable and its plugs": when the detector finds nothing for the whole phrase, each named part is asked on
    // its own and the target is their union, so no named part falls outside the matte. A phrase the detector
    // answers is never split.
    const textMasks = async (noun: string) => {
      const whole = await askDetector(noun);
      if (whole?.some(isAdmittedTextMask) || noun !== query.noun) return whole;
      const admitPart = (mask: SceneRawSegmentMask) => isAdmittedTextMask(mask)
        || this.isCorroboratedWeakMask(mask, nearBox);
      const conjuncts = targetConjuncts(noun);
      if (!conjuncts) return whole;
      // The detector can miss a plural ("plugs") it finds in the singular ("plug"); live 2026-12-07.
      const askConjunct = async (part: string) => {
        const found = await askDetector(part);
        const singular = part.replace(/(?<=[^s])s$/iu, '');
        return found?.some(admitPart) || singular === part ? found : await askDetector(singular);
      };
      return unionConjunctMasks(await Promise.all(conjuncts.map(askConjunct)), noun, admitPart,
        Boolean(nearBox || withinPart)) ?? whole;
    };
    const achromatic = context?.nativeMarkRemoval && !query.within && !query.near
      ? explicitAchromaticCaption(query.noun, context.goal) : null;
    if (context && achromatic) {
      // The ordinary caption alias can bind a padded margin mark without checking ink or the native collar.
      const measured = achromatic.matches && query.count === 'one' && !context.hasExternalWriteScope
        && await this.recoverNeutralOverlay(id, query.noun, context.nativeMarkRead, activeSignal,
          { colour: achromatic.colour, alternatives: () => textMasks(query.noun) });
      return measured || { status: 'missing', reason: COPY.groundingCaptionLocation };
    }
    if (hasGroundingAttributes(attributes) && attributes.noun) {
      const evidence = await this.confirmFindQuery(id, query, attributes, withinPart, textMasks, activeSignal, writeScope);
      if (evidence) return evidence;
    }
    const ordinary = await this.resolveFindQuery(id, query, withinPart, nearBox, textMasks, activeSignal, attributes,
      writeScope, context);
    if (ordinary.status !== 'missing' || context?.hasExternalWriteScope) return ordinary;
    if (this.tools.segmentText) {
      const prompts = markDetectorPrompts(query.noun, Boolean(nearBox || withinPart)).filter(prompt => prompt !== query.noun);
      const extraAttributes = prompts.length && parseExtraMarkAttributes({ noun: query.noun, ...context });
      if (extraAttributes && (extraAttributes.count ?? 0) <= (query.count === 'one' ? 1 : 8)) {
        for (const prompt of prompts) {
          const extra = await this.confirmFindQuery(id, query, extraAttributes, withinPart, textMasks, activeSignal,
            writeScope, { prompt, nearBox });
          if (extra?.status === 'resolved') return extra;
        }
      }
    }
    if (query.within || query.near || hasGroundingAttributes(attributes)
      || !isNeutralOverlayQuery(query.noun, context?.goal ?? context?.intent)) return ordinary;
    return await this.recoverNeutralOverlay(id, query.noun, context?.nativeMarkRead, activeSignal) ?? ordinary;
  }

  /**
   * Grounds many tiny scattered defects as one union of small compact blobs on the named surface. Protected parts
   * (objects the goal keeps, people, products, labels) and a margin around them are never searched or written.
   */
  private async groundScatteredSpecks(
    id: PartId, query: Extract<PartQuery, { kind: 'find' }>, route: ScatteredDefectRoute, withinPart: ScenePart | null,
    writeScope: MatteWriteScope | undefined, signal: AbortSignal, context?: FindGroundingContext,
  ): Promise<PartGroundingResult> {
    const { width, height } = this.workingSize;
    const n = width * height;
    const ask = (noun: string) => this.askTextUnion(noun, signal);
    const surface = route.surface ? await ask(route.surface) : null;
    // Without the surface the search would widen to the whole photo; without a kept noun it would go unprotected.
    if (surface === NO_DETECTOR_ANSWER) return Object.freeze({ status: 'missing', reason: QUERY_COPY.detectorSilent(route.surface!) });
    const within = withinPart?.mask.resolveWorkingMask();
    const scope = writeScope?.('working', { x: 0, y: 0, width, height }, this.workingSize);
    const protect = await this.scatteredProtection(ask, context);
    if (typeof protect === 'string') return Object.freeze({ status: 'missing', reason: QUERY_COPY.detectorSilent(protect) });
    const bound = within || scope ? new Uint8Array(n) : null;
    if (bound) for (let i = 0; i < n; i++) bound[i] = (within && within[i]! < 128) || (scope && scope[i]! < 128) ? 0 : 255;
    const found = findSmallDefects({
      source: this.source, surface, protect, within: bound, polarity: route.polarity, plural: route.plural,
    });
    const where = route.surface ? `on the ${route.surface}` : 'in the photo';
    if (found.status === 'none') {
      return Object.freeze({ status: 'missing', reason: found.why === 'texture'
        ? `The ${route.surface ?? 'surface'}\u2019s own texture looks like ${route.head} here, so I left it alone.`
        : `Couldn\u2019t see any ${route.head} ${where} to remove.` });
    }
    const part = this.makePartFromWorkingAlpha({
      name: id, kind: scopedFindKind(withinPart), label: query.noun, tier: 1, alpha: found.alpha, markCore: found.core,
      confidence: found.confidence, scoreKind: 'classical', provenance: 'tier1-mark-stroke', alreadyGrown: true,
      metadata: { scatteredSpecks: found.count },
      ...(writeScope ? { writeScope } : {}),
      ...(withinPart ? { parentName: withinPart.name } : {}),
    });
    if (!part) return Object.freeze({ status: 'missing', reason: `Couldn\u2019t see any ${route.head} ${where} to remove.` });
    this.partDependencies.set(id, withinPart ? [withinPart.name] : []);
    return Object.freeze({ status: 'resolved', parts: Object.freeze([this.registerPart(part)]), unconfirmed: true });
  }

  /**
   * What a speck search keeps clear: objects the goal says to keep (asked by name), people, products, labels and the
   * like (0/1). `except` names a part that is the surface being cleaned, never its own protection. A kept noun the
   * detector gave no answer for is returned by name instead: its pixels cannot be kept clear.
   */
  private async scatteredProtection(
    ask: (noun: string) => Promise<Uint8Array | null | typeof NO_DETECTOR_ANSWER>, context?: FindGroundingContext,
    except?: ScenePartName,
  ): Promise<Uint8Array | string> {
    const n = this.workingSize.width * this.workingSize.height;
    const protect = new Uint8Array(n);
    for (const noun of protectedNounsFromGoal(context?.goal ?? context?.intent ?? '')) {
      const kept = await ask(noun);
      if (kept === NO_DETECTOR_ANSWER) return noun;
      if (kept) for (let i = 0; i < n; i++) protect[i] ||= kept[i]!;
    }
    for (const part of this.parts.values()) {
      if (part.name === except || part.unreliable || !SCATTERED_PROTECTED_KINDS.has(part.kind)
        || (part.kind === 'product' && part.coverage > 0.5)) continue;
      const alpha = part.mask.resolveWorkingMask();
      for (let i = 0; i < n; i++) if (alpha[i]! >= 128) protect[i] = 1;
    }
    return protect;
  }

  /**
   * Text-detector union of one noun's admitted masks on the working grid (0/1), null when the detector answered and
   * found none, or `NO_DETECTOR_ANSWER` when it gave no answer (no tool, a throw, or a null reply, which is how the
   * worker reports unavailable, timed-out and failed queries). An abort still throws.
   */
  private async askTextUnion(noun: string, signal: AbortSignal): Promise<Uint8Array | null | typeof NO_DETECTOR_ANSWER> {
    const { width, height } = this.workingSize;
    const n = width * height;
    const masks = await this.tools.segmentText?.(noun, signal).catch(() => null);
    signal.throwIfAborted();
    if (!masks) return NO_DETECTOR_ANSWER;
    let union: Uint8Array | null = null;
    for (const raw of masks) {
      if (!isAdmittedTextMask(raw)) continue;
      const alpha = raw.width === width && raw.height === height
        ? raw.alpha : upsampleAlpha8Bilinear(raw.alpha, raw.width, raw.height, width, height);
      union ??= new Uint8Array(n);
      for (let i = 0; i < n; i++) if (alpha[i]! >= 128) union[i] = 1;
    }
    return union;
  }

  private async recoverNeutralOverlay(
    id: PartId, noun: string, port: PartGroundingContext['nativeMarkRead'], signal: AbortSignal,
    achromatic?: { colour: AchromaticCaptionColour; alternatives: () => Promise<readonly SceneRawSegmentMask[] | null> },
  ): Promise<PartGroundingResult | null> {
    signal.throwIfAborted();
    const backdrop = this.parts.get('backdrop');
    const product = this.parts.get('product');
    if (!backdrop || backdrop.unreliable || !product || product.unreliable) return null;
    const shadow = this.parts.get('cast-shadow');
    const castShadow = shadow?.kind === 'cast-shadow' && shadow.tier === 0 && !shadow.unreliable
      ? shadow.mask.resolveWorkingMask() : null;
    // Margin contrast also sees cast shadows. Any pigment the shadow leaves unexplained still competes.
    const hypotheses = this.listParts().filter(part => part.provenance === 'tier0-margin-mark'
      && (!castShadow || !part.markCore || part.markCore.some((alpha, i) => alpha && !castShadow[i])));
    if (hypotheses.length !== 1) return null;
    const candidate = hypotheses[0]!;
    const permission = this.overlayWritePermission(backdrop.mask.resolveWorkingMask())!;
    const working = measureNeutralOverlay(this.source, candidate.bounds.working, permission, achromatic?.colour);
    if (!working) return null;
    // A margin witness must lie outside the product's full extent, including any openings in its matte.
    const extent = product.bounds.working;
    const box = working.box;
    if (box.x < extent.x + extent.width && extent.x < box.x + box.width
      && box.y < extent.y + extent.height && extent.y < box.y + box.height) return null;
    if (achromatic) {
      const { width } = this.workingSize;
      const contact = this.parts.get('contact-shadow')?.mask.resolveWorkingMask();
      for (let y = box.y; y < box.y + box.height; y++) {
        for (let x = box.x; x < box.x + box.width; x++) {
          if (castShadow?.[y * width + x] || contact?.[y * width + x]) return null;
        }
      }
      const alternatives = await achromatic.alternatives();
      signal.throwIfAborted();
      for (const raw of alternatives ?? []) {
        if (raw.unreliable || raw.cleanupGuarded || raw.score < SCENE_MODEL_LIMITS.minSamScore) continue;
        const bounds = maskBoundingBox(raw.alpha, raw.width, raw.height, 128);
        if (!bounds) continue;
        const sx = raw.width / width, sy = raw.height / this.workingSize.height;
        if (bounds.x < Math.floor(box.x * sx) || bounds.y < Math.floor(box.y * sy)
          || bounds.x + bounds.width > Math.ceil((box.x + box.width) * sx)
          || bounds.y + bounds.height > Math.ceil((box.y + box.height) * sy)) return null;
      }
    }
    const sameSize = sameFrameSize(this.workingSize, this.nativeSize);
    if (achromatic && sameSize && port?.permission
      && (!sameFrameSize(port.size, this.nativeSize) || !nativeOverlayCropAllowed(port, box))) return null;
    const native = sameSize ? working
      : port && sameFrameSize(port.size, this.nativeSize)
        ? await remeasureNativeOverlay(working, this.source, port, signal, achromatic?.colour) : null;
    signal.throwIfAborted();
    if (!native) return null;
    if (achromatic) {
      const productBox = product.bounds.native;
      if (native.box.x < productBox.x + productBox.width && productBox.x < native.box.x + native.box.width
        && native.box.y < productBox.y + productBox.height && productBox.y < native.box.y + native.box.height) return null;
    }
    const frame = { x: 0, y: 0, ...this.workingSize };
    const alpha = nativeMarkMaskInRoi(working, frame);
    const exact: MatteWriteScope = (grid, roi, size) => {
      const measuredSize = grid === 'working' ? this.workingSize : this.nativeSize;
      return sameFrameSize(size ?? measuredSize, measuredSize)
        ? nativeMarkMaskInRoi(grid === 'working' ? working : native, roi) : new Uint8Array(roi.width * roi.height);
    };
    const part = this.makePartFromWorkingAlpha({
      name: id, kind: 'text', label: noun, tier: 1, alpha, markCore: alpha, nativeRoi: native, writeScope: exact,
      confidence: candidate.confidence, scoreKind: 'classical', provenance: 'tier1-mark-stroke', alreadyGrown: true,
      metadata: { nativeMarkMeasured: true },
    });
    if (!part) return null;
    this.partDependencies.set(id, [candidate.name, backdrop.name, product.name, ...(castShadow ? ['cast-shadow'] : [])]);
    return { status: 'resolved', parts: [this.registerPart(part)], unconfirmed: true };
  }

  private indexGroundingParts(id: PartId, parts: readonly ScenePart[]): PartGridIndex | null {
    const gridId = `grid:${id}`;
    const grid = buildRegularGridIndex(parts.map(part => ({
      partId: part.name, kind: part.kind, box: part.bounds.normalized,
    })), { gridId, kind: parts[0]?.kind ?? 'custom' });
    this.queryGrids.delete(gridId);
    if (!grid) return null;
    for (const cell of grid.cells) {
      const part = parts.find(candidate => candidate.name === cell.partId)!;
      this.registerPart({ ...part, grid: { gridId, ...cell } });
    }
    if (grid.cells.every(cell => this.parts.has(cell.partId))) this.queryGrids.set(gridId, grid);
    return grid;
  }

  private async confirmFindQuery(
    id: PartId,
    query: Extract<PartQuery, { kind: 'find' }>,
    attributes: ReturnType<typeof parseGroundingAttributes>,
    withinPart: ScenePart | null,
    textMasks: (noun: string) => Promise<readonly SceneRawSegmentMask[] | null>,
    signal: AbortSignal,
    writeScope?: MatteWriteScope,
    extra?: { readonly prompt: string; readonly nearBox: ScenePixelBox | null },
  ): Promise<PartGroundingResult | null> {
    const noun = attributes.noun!;
    const withinMask = withinPart?.mask.resolveWorkingMask();
    const parts: ScenePart[] = [];
    const sourceAliases = new Map<ScenePartName, ScenePartName>();
    const positionRequested = attributes.row || attributes.col || attributes.item
      || attributes.horizontal || attributes.vertical || attributes.center;
    const { width, height } = this.workingSize;
    const extraWriteLimit = extra && writeScope?.('working', { x: 0, y: 0, width, height });
    const add = (name: string, alpha: Uint8Array, options: Omit<Parameters<SceneModelImpl['makePartFromWorkingAlpha']>[0], 'name' | 'alpha'>) => {
      if (withinMask) alpha = Uint8Array.from(alpha, (v, i) => Math.min(v, withinMask[i]!));
      if (extra) {
        if (extra.nearBox && this.boxOverlapFraction(alpha, extra.nearBox) < 0.05
          && this.maskBoxIoU(alpha, extra.nearBox) < 0.05) return;
        // Evidence outside the write scope cannot establish the attributes of the part that will be edited.
        if (extraWriteLimit) alpha = limitWriteAlpha(alpha, extraWriteLimit);
        let pixels = 0;
        for (const value of alpha) {
          if (value >= 128 && ++pixels === 4) break;
        }
        if (pixels < 4) return;
      }
      if (parts.some(part => this.maskPairIoU(alpha, part.mask.resolveWorkingMask()) >= 0.75)) return;
      const part = this.makePartFromWorkingAlpha({
        ...options, name, alpha, alreadyGrown: true,
        writeScope: this.combineWriteScopes(writeScope, options.writeScope),
      });
      if (part) parts.push(part);
    };
    if (noun === 'pane' && this.tools.countGlassPanes) {
      for (const pane of await this.ensurePart({ kind: 'glass-panes' }, signal)) {
        if (pane.name === 'glass-pane:bank') continue;
        add(`${id}:scope:${pane.name}`, pane.mask.resolveWorkingMask(), pane);
      }
    }
    const rawMasks = parts.length ? null : await textMasks(extra?.prompt ?? noun);
    signal.throwIfAborted();
    for (const [index, raw] of [...(rawMasks ?? [])].sort((a, b) => b.score - a.score).entries()) {
      if (raw.unreliable || raw.cleanupGuarded || raw.score < SCENE_MODEL_LIMITS.minSamScore) continue;
      const alpha = raw.width === this.workingSize.width && raw.height === this.workingSize.height
        ? raw.alpha : upsampleAlpha8Bilinear(raw.alpha, raw.width, raw.height, this.workingSize.width, this.workingSize.height);
      // Protected parts cannot serve as alternate targets or as peers that confirm a target's attributes.
      if (extra && this.isProtectedAliasMark(alpha, raw.label)) continue;
      add(`${id}:cand:${index}`, alpha, {
        kind: scopedFindKind(withinPart), label: raw.label ?? noun,
        tier: 1, confidence: raw.score, scoreKind: raw.scoreKind, provenance: 'tier1-sam',
        ...(!raw.alreadyGrown ? { markCore: alpha } : {}),
        ...(withinPart ? { parentName: withinPart.name } : {}),
      });
    }
    if (!parts.length && !extra) {
      for (const part of this.matchExistingPartsForNoun(noun, true)) {
        if (part.name === id || (groundingNoun(part.label) !== noun && !/^(?:logo|mark|label)$/.test(part.kind))) continue;
        const alpha = part.mask.resolveWorkingMask();
        const alias = `${id}:scope:${part.name}`;
        sourceAliases.set(alias, part.name);
        add(alias, alpha, { ...part, markCore: this.groundedCore(part) });
      }
    }

    // An enclosing bank does not count as another peer when indexing individual cells.
    const distinct = positionRequested || attributes.count || attributes.size
      ? parts.filter(outer => parts.filter(inner => outer.coverage >= inner.coverage * 1.5
        && this.boxOverlapFraction(inner.mask.resolveWorkingMask(), outer.bounds.working) >= 0.9).length < 2)
      : parts;
    const grid = buildRegularGridIndex(distinct.map(part => ({
      partId: part.name, kind: part.kind, box: part.bounds.normalized,
    })));
    const candidates = distinct.map(part => {
      const { colour, brightness } = attributes;
      return {
        ...this.partToAtlasMeta(part),
        colourEvidence: !colour ? undefined : extra
          ? measureGroundingColour(this.source, part.mask.resolveWorkingMask(), part.bounds.working,
            colour, brightness, part.surface.dominantRgb)
          : this.measurePartColour(part, colour, brightness),
      };
    });
    const decision = confirmGroundingCandidates(candidates, attributes, query.count, grid);
    if (decision.status === 'unconfirmed') return null;
    if (decision.status === 'contradicted') {
      // Colour can disprove the actual fallback matte, even when the confirmation probe uses a broader noun.
      return !extra && decision.attribute === 'position' ? { status: 'missing', reason: decision.reason } : null;
    }

    const selected = decision.selected.map(candidate => distinct.find(part => part.name === candidate.id)!);
    if (extra) {
      if (!await this.extraMarkClearsPeople(selected, textMasks)) return null;
      signal.throwIfAborted();
    }
    const first = selected[0]!;
    const alpha = first.mask.resolveWorkingMask().slice();
    for (const part of selected.slice(1)) {
      const mask = part.mask.resolveWorkingMask();
      for (let i = 0; i < alpha.length; i++) alpha[i] = Math.max(alpha[i]!, mask[i]!);
    }
    const sourceParts = selected.map(part => sourceAliases.get(part.name) ?? part.parentName ?? part.name);
    const bound = this.makePartFromWorkingAlpha({
      ...first, name: id, label: query.noun, alpha, alreadyGrown: true,
      writeScope: this.combineWriteScopes(writeScope, matteWriteScope(
        { union: sourceParts.map(part => ({ part })) }, this.toPartAtlas(),
      )),
      markCore: this.mergeMarkCores(selected, alpha),
      markTargets: this.groupMarkTargets(selected),
    });
    if (!bound) return null;
    // Alternate peers can confirm position without becoming available as edit targets.
    const registeredGrid = this.indexGroundingParts(id, extra ? selected : distinct);
    const cell = selected.length === 1 && registeredGrid?.cells.find(item => item.partId === first.name);
    this.partDependencies.set(id, [...sourceParts, ...(withinPart ? [withinPart.name] : [])]);
    const resolved = this.registerPart(cell && registeredGrid ? { ...bound, grid: { gridId: registeredGrid.gridId, ...cell } } : bound);
    return { status: 'resolved', parts: [resolved] };
  }

  private isProtectedAliasMark(alpha: Uint8Array, label = ''): boolean {
    if (PRINTED_PRODUCT_LABEL.test(label) || /\b(?:person|people|faces?)\b/i.test(label)) return true;
    return Array.from(this.parts.values()).some(part => {
      if (!ALIAS_MARK_PROTECTED_KINDS.has(part.kind)) return false;
      const protection = part.mask.resolveWorkingMask();
      return alpha.some((value, i) => value > 0 && protection[i]! > 0);
    });
  }

  private readonly markPeopleChecks = new WeakMap<AbortSignal, {
    segmentText: NonNullable<SceneModelTools['segmentText']>;
    detections: Promise<readonly (readonly SceneRawSegmentMask[] | null)[]>;
  }>();

  async markClearsPeople(targets: readonly Uint8Array[], signal: AbortSignal): Promise<boolean> {
    signal.throwIfAborted();
    const segmentText = this.tools.segmentText;
    const { width, height } = this.workingSize;
    if (!segmentText || !targets.length || targets.some(mask => mask.length !== width * height)) return false;
    // Raw responses remain separate from scene protection: filtering uncertainty cannot authorize a paid edit.
    let check = this.markPeopleChecks.get(signal);
    if (!check || check.segmentText !== segmentText) {
      check = { segmentText, detections: (async () => {
        const people = await segmentText('person', signal).catch(() => null);
        signal.throwIfAborted();
        const faces = await segmentText(PROTECTION_FACE_PROMPT, signal).catch(() => null);
        signal.throwIfAborted();
        return [people, faces];
      })() };
      this.markPeopleChecks.set(signal, check);
    }
    const responses = await check.detections;
    signal.throwIfAborted();
    for (const detections of responses) {
      if (!detections) return false;
      for (const raw of detections) {
        if (raw.unreliable || raw.cleanupGuarded || !Number.isFinite(raw.score)
          || raw.score < SCENE_MODEL_LIMITS.minSamPersonProtectionScore
          || !Number.isSafeInteger(raw.width) || !Number.isSafeInteger(raw.height)
          || raw.width <= 0 || raw.height <= 0 || raw.alpha.length !== raw.width * raw.height) return false;
        // A thin person or face must survive a grid reduction; interpolation can drop its only occupied pixel.
        for (let i = 0; i < raw.alpha.length; i++) {
          if (!raw.alpha[i]) continue;
          const x = i % raw.width, y = Math.floor(i / raw.width);
          const right = Math.ceil((x + 1) * width / raw.width);
          const bottom = Math.ceil((y + 1) * height / raw.height);
          for (let yy = Math.floor(y * height / raw.height); yy < bottom; yy++) {
            for (let xx = Math.floor(x * width / raw.width); xx < right; xx++) {
              if (targets.some(mask => mask[yy * width + xx]! > 0)) return false;
            }
          }
        }
      }
    }
    return true;
  }

  private async extraMarkClearsPeople(
    parts: readonly ScenePart[],
    textMasks: (noun: string) => Promise<readonly SceneRawSegmentMask[] | null>,
  ): Promise<boolean> {
    // The planner can ground the mark before its protection query. Probe without changing the scene on decline.
    const targets = parts.map(part => part.mask.resolveWorkingMask());
    for (const noun of ['person', PROTECTION_FACE_PROMPT]) {
      const detections = await textMasks(noun);
      if (!detections) return false;
      for (const raw of detections) {
        if (raw.unreliable || raw.cleanupGuarded || raw.score < SCENE_MODEL_LIMITS.minSamPersonProtectionScore) return false;
        const alpha = raw.width === this.workingSize.width && raw.height === this.workingSize.height
          ? raw.alpha : upsampleAlpha8Bilinear(raw.alpha, raw.width, raw.height, this.workingSize.width, this.workingSize.height);
        if (targets.some(mask => alpha.some((value, index) => value >= 128 && mask[index]! >= 128))) return false;
      }
    }
    return true;
  }

  private measurePartColour(part: ScenePart, colour: GroundingColourName, brightness?: GroundingBrightnessModifier) {
    if (part.metadata?.nativeMarkColour === colour && !brightness) return 'matches';
    return measureGroundingColour(this.source, part.mask.resolveWorkingMask(), part.bounds.working, colour, brightness,
      part.surface.dominantRgb,
      /\b(?:logo|badge|sticker|mark|text|label)\b/i.test(part.label) || /^(?:logo|mark|label|text)$/.test(part.kind));
  }

  private async resolveFindQuery(
    id: PartId,
    query: Extract<PartQuery, { kind: 'find' }>,
    withinPart: ScenePart | null,
    nearBox: ScenePixelBox | null,
    textMasks: (noun: string) => Promise<readonly SceneRawSegmentMask[] | null>,
    activeSignal: AbortSignal,
    attributes: ReturnType<typeof parseGroundingAttributes>,
    writeScope?: MatteWriteScope,
    context?: FindGroundingContext,
  ): Promise<PartGroundingResult> {
    const withinMask = withinPart?.mask.resolveWorkingMask() ?? null;
    // Same test as the find dispatcher.
    const removal = Boolean(context?.nativeMarkRemoval
      || context?.removalTarget && isRemovalRequest(context.goal ?? context.intent ?? ''));
    const makePart = (options: Parameters<SceneModelImpl['makePartFromWorkingAlpha']>[0]) => this.makePartFromWorkingAlpha({
      ...options,
      writeScope: options.writeScope ?? writeScope,
      markCore: options.markCore,
    });
    const bind = (parts: readonly ScenePart[]): PartGroundingResult => {
      const colour = attributes.colour;
      if (colour && this.measurePartColour(parts[0]!, colour, attributes.brightness) === 'contradicts') {
        return { status: 'missing', reason: COPY.groundingColourMismatch(colour) };
      }
      return { status: 'resolved', parts: parts.map(part => this.registerPart(part)), unconfirmed: true };
    };
    const scopedCandidate = (part: ScenePart, alpha: Uint8Array, index: number): ScenePart => {
      if (!writeScope) return part;
      const candidate = makePart({
        ...part, name: `${id}:scope-choice:${index}`, tier: 1, alpha, alreadyGrown: true,
        markCore: this.groundedCore(part),
        writeScope: this.combineWriteScopes(writeScope, part.writeScope),
      });
      if (!candidate) return part;
      this.partDependencies.set(candidate.name, [part.name, ...(withinPart ? [withinPart.name] : [])]);
      return this.registerPart(candidate);
    };
    // 0. Glass-pane bank queries route through the lattice counter when attached.
    if (this.tools.countGlassPanes && /\b(?:glass|window)\s*panes?\b|\bglass\s+doors?\b|\bpanes?\b/i.test(query.noun)) {
      const paneParts = await this.ensurePart({ kind: 'glass-panes' }, activeSignal);
      if (paneParts.length > 0) {
        const bank = paneParts.find(p => p.name === 'glass-pane:bank');
        const singles = paneParts.filter(p => p.name !== 'glass-pane:bank');
        const candidates = (query.count === 'all' && bank ? [bank] : singles.length > 0 ? singles : paneParts)
          .map(part => {
            const raw = part.mask.resolveWorkingMask();
            const alpha = withinMask ? Uint8Array.from(raw, (v, i) => Math.min(v, withinMask[i]!)) : raw.slice();
            let count = 0;
            for (let i = 0; i < alpha.length; i++) if (alpha[i]! >= 128) count++;
            const nearOverlap = nearBox ? this.boxOverlapFraction(alpha, nearBox) : 0;
            return { part, alpha, count, nearOverlap };
          })
          .filter(entry => entry.count >= 4 && (!nearBox || entry.nearOverlap >= 0.05))
          .sort((a, b) => (nearBox ? (b.nearOverlap - a.nearOverlap) : 0) || (b.part.confidence - a.part.confidence));
        if (candidates.length > 0) {
          if (query.count === 'one' && candidates.length > 1) {
            const top = candidates[0]!;
            const second = candidates[1]!;
            if (!(nearBox !== null && top.nearOverlap > second.nearOverlap + 0.25)) {
              return Object.freeze({
                status: 'ambiguous',
                candidates: Object.freeze(candidates.slice(0, 4).map((c, i) => scopedCandidate(c.part, c.alpha, i))),
                reason: `More than one glass pane could be \u201c${query.noun}\u201d. Point to the one you mean.`,
              });
            }
          }
          const picked = query.count === 'one' ? candidates.slice(0, 1) : candidates;
          const union = new Uint8Array(this.workingSize.width * this.workingSize.height);
          for (const entry of picked) {
            for (let i = 0; i < union.length; i++) if (entry.alpha[i]! > union[i]!) union[i] = entry.alpha[i]!;
          }
          const bound = makePart({
            name: id,
            kind: 'glass-pane',
            label: query.noun,
            tier: 1,
            alpha: union,
            confidence: Math.min(...picked.map(p => p.part.confidence)),
            scoreKind: picked[0]!.part.scoreKind,
            provenance: 'tier1-pane-lattice',
            ...(withinPart ? { parentName: withinPart.name } : {}),
          });
          if (bound) return bind([bound]);
        }
      }
    }

    // 0b. Classical straight structural line detector (door frame lines, door gaps, panel seams).
    // Runs before SAM and mark-stroke fallbacks so `protect: { part: 'door-frame-lines' }`
    // grounds thin 2–3 px structural seams accurately instead of swallowing an adjacent scratch.
    if (isStructuralLineProtectionNoun(query.noun)) {
      let lineMask: Uint8Array | null = null;
      if (nearBox) {
        const local = detectStraightStructuralLines(this.source, nearBox, {
          requireTwoSidedExterior: false,
          requireIntactAcrossRoi: false,
          marginPx: 1,
          withinMask,
        });
        if (local.protectedPixels >= 4) {
          lineMask = local.mask;
        } else {
          const clippedNear = boxToWorkingMask(nearBox, this.workingSize);
          if (withinMask) {
            for (let i = 0; i < clippedNear.length; i++) clippedNear[i] = Math.min(clippedNear[i]!, withinMask[i]!);
          }
          const wholeInNear = detectWholeFrameStructuralLines(this.source, {
            withinMask: clippedNear,
            marginPx: 1,
          });
          if (wholeInNear.protectedPixels >= 4) lineMask = wholeInNear.mask;
        }
      } else {
        const whole = detectWholeFrameStructuralLines(this.source, {
          withinMask,
          marginPx: 1,
        });
        if (whole.protectedPixels >= 4) lineMask = whole.mask;
      }
      if (lineMask) {
        const part = makePart({
          name: id,
          kind: 'product-subpart',
          label: query.noun,
          tier: 1,
          alpha: lineMask,
          confidence: 0.9,
          scoreKind: 'classical',
          provenance: 'tier1-auto-hardware',
          alreadyGrown: true,
          ...(withinPart ? { parentName: withinPart.name } : {}),
        });
        if (part) return bind([part]);
      }
      return Object.freeze({
        status: 'missing',
        reason: `Couldn\u2019t find straight edges for \u201c${query.noun}\u201d.`,
      });
    }

    // 1. Prefer SAM text segmentation when a paired segmenter is attached.
    if (this.tools.segmentText) {
      const rawMasks = await textMasks(query.noun);
      activeSignal.throwIfAborted();
      if (rawMasks && rawMasks.length > 0) {
        const scored: {
          readonly alpha: Uint8Array;
          readonly raw: (typeof rawMasks)[number];
          readonly score: number;
          readonly nearOverlap: number;
          readonly nearIoU: number;
        }[] = [];
        for (const raw of rawMasks) {
          if (raw.unreliable || raw.cleanupGuarded || raw.score < MIN_SAM_CORROBORATED_SCORE) continue;
          const base = this.rawToWorkingAlpha(raw);
          let pixels = 0;
          if (withinMask) {
            for (let i = 0; i < base.length; i++) {
              const v = Math.min(base[i]!, withinMask[i]!);
              base[i] = v;
              if (v >= 128) pixels++;
            }
          } else {
            for (let i = 0; i < base.length; i++) if (base[i]! >= 128) pixels++;
          }
          if (pixels < 4) continue;
          const nearOverlap = nearBox ? this.boxOverlapFraction(base, nearBox) : 0;
          const nearIoU = nearBox ? this.maskBoxIoU(base, nearBox) : 0;
          if (nearBox && nearOverlap < 0.05 && nearIoU < 0.05) continue;
          // 0.55-0.79: usable only when it sits inside the person's near box (a low uncorroborated mask is refused).
          if (raw.score < SCENE_MODEL_LIMITS.minSamScore && !(nearBox && nearOverlap >= MIN_NEAR_OVERLAP_FOR_WEAK_MASK)) continue;
          scored.push({ alpha: base, raw, score: raw.score, nearOverlap, nearIoU });
        }
        if (scored.length > 0) {
          scored.sort((a, b) =>
            (nearBox ? ((b.nearIoU + b.nearOverlap) - (a.nearIoU + a.nearOverlap)) : 0)
            || (b.score - a.score));

          // When a `near` seed box is given for `count === 'one'` and the text mask is either ambiguous
          // or much larger than the box (e.g. whole locker bank when pointing to one door), ask the
          // segmenter with the box first before falling back to a Point call.
          if (query.count === 'one' && query.near && nearBox) {
            const top = scored[0]!;
            const second = scored[1];
            const topSpillsBeyondNear = top.nearIoU < 0.35 && top.nearOverlap < 0.55;
            const multiAmbiguous = second !== undefined
              && !(top.nearIoU > second.nearIoU + 0.2 || top.nearOverlap > second.nearOverlap + 0.25)
              && !(top.score > second.score + 0.08);
            if ((multiAmbiguous || topSpillsBeyondNear) && this.tools.segmentBox) {
              const boxResolved = await this.resolveSamBoxMask(query.near, query.noun, withinMask, activeSignal);
              if (boxResolved) {
                const matchedByBox = scored
                  .map(entry => ({ entry, iou: this.maskPairIoU(entry.alpha, boxResolved.alpha) }))
                  .sort((a, b) => b.iou - a.iou);
                const bestTextMatch = matchedByBox[0];
                const secondTextMatch = matchedByBox[1];
                const useTextCandidate = bestTextMatch !== undefined
                  && bestTextMatch.iou >= 0.45
                  && (!secondTextMatch || bestTextMatch.iou >= secondTextMatch.iou + 0.15);
                const chosenAlpha = useTextCandidate ? bestTextMatch.entry.alpha : boxResolved.alpha;
                const chosenScore = useTextCandidate ? bestTextMatch.entry.score : boxResolved.score;
                const chosenScoreKind = useTextCandidate ? bestTextMatch.entry.raw.scoreKind : boxResolved.scoreKind;
                if (useTextCandidate || this.boxOverlapFraction(boxResolved.alpha, nearBox) >= 0.2) {
                  const part = makePart({
                    name: id,
                    kind: scopedFindKind(withinPart),
                    label: query.noun,
                    tier: 1,
                    alpha: chosenAlpha,
                    confidence: chosenScore,
                    scoreKind: chosenScoreKind,
                    markCore: !(useTextCandidate ? bestTextMatch.entry.raw.alreadyGrown : boxResolved.alreadyGrown)
                      ? chosenAlpha : undefined,
                    provenance: 'tier1-sam',
                    ...(withinPart ? { parentName: withinPart.name } : {}),
                  });
                  if (part) return bind([part]);
                }
              }
            }
          }

          if (query.count === 'one' && scored.length > 1) {
            const top = scored[0]!;
            const second = scored[1]!;
            const disambiguatedByNear = nearBox !== null
              && (top.nearIoU > second.nearIoU + 0.2 || top.nearOverlap > second.nearOverlap + 0.25);
            const disambiguatedByScore = top.score > second.score + 0.08;
            if (!disambiguatedByNear && !disambiguatedByScore) {
              if (!nearBox && !withinPart && scored.length <= 6 && !this.frameFacts?.refractiveTrimap
                && WHOLE_PRODUCT_NOUN.test(query.noun.trim())
                && !PART_OR_GROUP_NOUN.test(query.noun.trim())
                && !attributes.count && !attributes.row && !attributes.col && !attributes.item && !attributes.pick
                && !attributes.size && !attributes.horizontal && !attributes.vertical && !attributes.center) {
                const product = this.parts.get('product');
                const silhouette = this.frameFacts && product?.tier === 0
                  ? product.mask.resolveWorkingMask()
                  : isolatedSourceProductMask(this.source);
                const alpha = silhouette
                  && mergeWholeProductMasks(scored.map(entry => entry.alpha), silhouette, this.workingSize.width);
                if (alpha) {
                  const merged = makePart({
                    name: id, kind: 'custom', label: query.noun, tier: 1, alpha,
                    confidence: Math.min(...scored.map(entry => entry.score)), scoreKind: top.raw.scoreKind,
                    provenance: 'tier1-sam', alreadyGrown: true, writeScope: this.makeWriteScope(undefined, null, alpha),
                  });
                  if (merged) return bind([merged]);
                }
              }
              const candParts: ScenePart[] = [];
              for (let i = 0; i < Math.min(scored.length, 4); i++) {
                const entry = scored[i]!;
                const cand = makePart({
                  name: `${id}:cand:${i}`,
                  kind: 'product-subpart',
                  label: entry.raw.label ?? `${query.noun} (${i + 1})`,
                  tier: 1,
                  alpha: entry.alpha,
                  confidence: entry.score,
                  scoreKind: entry.raw.scoreKind,
                  markCore: !entry.raw.alreadyGrown ? entry.alpha : undefined,
                  provenance: 'tier1-sam',
                  ...(withinPart ? { parentName: withinPart.name } : {}),
                });
                if (cand) candParts.push(this.registerPart(cand));
              }
              if (candParts.length > 1) {
                return Object.freeze({
                  status: 'ambiguous',
                  candidates: Object.freeze(candParts),
                  reason: `More than one part could be \u201c${query.noun}\u201d. Point to the one you mean.`,
                });
              }
            }
          }

          const selected = query.count === 'one' ? scored.slice(0, 1) : scored.slice(0, 8);
          const union = new Uint8Array(this.workingSize.width * this.workingSize.height);
          for (const entry of selected) {
            for (let i = 0; i < union.length; i++) if (entry.alpha[i]! > union[i]!) union[i] = entry.alpha[i]!;
          }
          const registered: ScenePart[] = [];
          const markTargets = selected.length > 1 && selected.every(entry => !entry.raw.alreadyGrown)
            ? selected.map((entry, index) => this.markTarget(`${id}:${index}`, entry.alpha)) : [];
          const primary = makePart({
            name: id,
            kind: scopedFindKind(withinPart),
            label: query.noun,
            tier: 1,
            alpha: union,
            confidence: Math.min(...selected.map(s => s.score)),
            scoreKind: selected[0]!.raw.scoreKind,
            provenance: 'tier1-sam',
            markCore: this.mergeMarkCores(
              selected.map(entry => ({ markCore: entry.raw.alreadyGrown ? undefined : entry.alpha })), union,
            ),
            markTargets: markTargets.length && markTargets.every(target => target !== null) ? markTargets : undefined,
            ...(withinPart ? { parentName: withinPart.name } : {}),
          });
          if (primary) registered.push(primary);
          if (query.count === 'all' && selected.length > 1) {
            for (let i = 0; i < selected.length; i++) {
              const entry = selected[i]!;
              const inst = makePart({
                name: `${id}:${i}`,
                kind: scopedFindKind(withinPart),
                label: `${query.noun} ${i + 1}`,
                tier: 1,
                alpha: entry.alpha,
                confidence: entry.score,
                scoreKind: entry.raw.scoreKind,
                provenance: 'tier1-sam',
                markCore: !entry.raw.alreadyGrown ? entry.alpha : undefined,
                parentName: id,
              });
              if (inst) registered.push(inst);
            }
          }
          if (registered.length > 0) {
            const outcome = bind(registered);
            if (outcome.status !== 'resolved') return outcome;
            // Index additional evidence without changing the ordinary eight-mask union.
            if (query.count === 'all' && registered.length > 2) {
              const instances = registered.slice(1);
              for (const [index, entry] of scored.slice(selected.length).entries()) {
                const part = makePart({
                  ...instances[0]!, name: `${id}:evidence:${index}`, alpha: entry.alpha,
                  markCore: undefined,
                  confidence: entry.score, scoreKind: entry.raw.scoreKind, alreadyGrown: true,
                });
                if (part) instances.push(part);
              }
              this.indexGroundingParts(id, instances);
            }
            return outcome;
          }
        }
      }
    }

    // 1b. If `near` is supplied as a detector seed and text segmentation missed, try SAM interactive box seed.
    // A 0.55-0.79 box mask for a removal can be the letters without their offset cast shadow, which the path the 0.8
    // floor takes (the strongest box mask, else the classical steps below) holds. That path's mask is computed too and
    // wins only when its extra area reads as the mark's cast (readFallbackMarkCast); otherwise the weak mask stays.
    let weakBox = null as ScenePart | null;
    if (query.near && this.tools.segmentBox) {
      const boxResolved = await this.resolveSamBoxMask(query.near, query.noun, withinMask, activeSignal);
      if (boxResolved) {
        const boxPart = (choice: SamBoxChoice) => makePart({
          name: id,
          kind: scopedFindKind(withinPart),
          label: query.noun,
          tier: 1,
          alpha: choice.alpha,
          confidence: choice.score,
          scoreKind: choice.scoreKind,
          markCore: !choice.alreadyGrown ? choice.alpha : undefined,
          provenance: 'tier1-sam',
          ...(withinPart ? { parentName: withinPart.name } : {}),
        });
        const part = boxPart(boxResolved);
        if (part && removal && boxResolved.score < SCENE_MODEL_LIMITS.minSamScore) {
          const strong = boxResolved.strong && boxPart(boxResolved.strong);
          if (!strong) weakBox = part;
          else return bind([this.castChoice(part, strong) ? strong : part]);
        } else if (part) return bind([part]);
      }
    }
    // The floor path's own result, or the weak box mask when that path finds nothing or no cast.
    const settle = (fallback: ScenePart, onFallback?: () => void): PartGroundingResult => {
      if (weakBox && !this.castChoice(weakBox, fallback)) return bind([weakBox]);
      onFallback?.();
      return bind([fallback]);
    };

    // 2. Classical chromatic overlay-text stroke detector when noun specifies a coloured text/badge overlay.
    const overlayColour = inferRequestedTextBadgeColour([query.noun], { isText: true, isBadge: true });
    if (overlayColour !== null) {
      let permMask: Uint8Array | undefined;
      if (withinMask && nearBox) {
        permMask = new Uint8Array(this.workingSize.width * this.workingSize.height);
        for (let y = nearBox.y; y < nearBox.y + nearBox.height; y++) {
          const row = y * this.workingSize.width;
          for (let x = nearBox.x; x < nearBox.x + nearBox.width; x++) {
            if (withinMask[row + x]! >= 128) permMask[row + x] = 255;
          }
        }
      } else if (withinMask) {
        permMask = withinMask;
      } else if (nearBox) {
        permMask = boxToWorkingMask(nearBox, this.workingSize);
      }
      const measured = overlayStrokeFootprint(
        this.source.data, this.workingSize.width, this.workingSize.height, overlayColour, undefined,
        this.overlayWritePermission(permMask),
      );
      if (measured && measured.alpha.some(v => v > 0)) {
        const part = makePart({
          name: id,
          kind: 'text',
          label: query.noun,
          tier: 1,
          alpha: measured.alpha,
          markCore: measured.core,
          confidence: 0.9,
          scoreKind: 'classical',
          provenance: 'tier1-mark-stroke',
          alreadyGrown: true,
          ...(withinPart ? { parentName: withinPart.name } : {}),
        });
        if (part) return settle(part);
      } else if (context?.nativeMarkRead && !withinPart?.unreliable
        && (inferRequestedTextBadgeColour([context.goal], { isText: true, isBadge: true }) === overlayColour
          || context.nativeMarkRead.selectionBounds)) {
        const port = context.nativeMarkRead;
        const nativeMark = await groundNativeChromaticMark({
          port, near: query.near, colour: overlayColour, working: this.workingSize,
          workingPermission: this.overlayWritePermission(), writeScope, signal: activeSignal,
        });
        activeSignal.throwIfAborted();
        if (nativeMark) {
          // Snapshot the measured pixels now. Re-reading a later part or projecting the preview
          // matte during Keep could authorize pixels the native detector never saw.
          const exact: MatteWriteScope = (grid, roi, gridSize) => {
            if (grid === 'working') return projectWriteScope(nativeMark.alpha, this.workingSize, gridSize ?? this.workingSize, roi);
            return sameFrameSize(gridSize ?? this.nativeSize, port.size)
              ? nativeMarkMaskInRoi(nativeMark.native, roi) : new Uint8Array(roi.width * roi.height);
          };
          const part = makePart({
            name: id,
            kind: 'text',
            label: query.noun,
            tier: 1,
            alpha: nativeMark.alpha,
            markCore: nativeMark.alpha,
            ...(sameFrameSize(this.nativeSize, port.size) ? { nativeRoi: nativeMark.native } : {}),
            writeScope: exact,
            metadata: { nativeMarkColour: overlayColour },
            confidence: 0.9,
            scoreKind: 'classical',
            provenance: 'tier1-mark-stroke',
            alreadyGrown: true,
            ...(withinPart ? { parentName: withinPart.name } : {}),
          });
          if (part) return settle(part);
        }
      }
    }

    // 2b. Unseeded neutral/embossed overlay stroke detector when saturated chroma seeds are absent.
    if (overlayColour === null && (nearBox || (withinMask && EXPLICIT_NEUTRAL_OVERLAY_NOUN.test(query.noun)))) {
      const explicitNeutral = EXPLICIT_NEUTRAL_OVERLAY_NOUN.test(query.noun);
      if (explicitNeutral) {
        let permMask: Uint8Array | undefined;
        if (withinMask && nearBox) {
          permMask = new Uint8Array(this.workingSize.width * this.workingSize.height);
          for (let y = nearBox.y; y < nearBox.y + nearBox.height; y++) {
            const row = y * this.workingSize.width;
            for (let x = nearBox.x; x < nearBox.x + nearBox.width; x++) {
              if (withinMask[row + x]! >= 128) permMask[row + x] = 255;
            }
          }
        } else if (withinMask) {
          permMask = withinMask;
        } else if (nearBox) {
          permMask = boxToWorkingMask(nearBox, this.workingSize);
        }
        const scopedPerm = this.overlayWritePermission(permMask);
        const neutral = detectNeutralOverlayStrokes(this.source, {
          box: nearBox ?? undefined,
          permission: scopedPerm ?? null,
          allowChromatic: false,
          requireStructuredOverlay: !nearBox,
        });
        if (neutral && neutral.alpha.some(v => v > 0)) {
          const part = makePart({
            name: id,
            kind: 'text',
            label: query.noun,
            tier: 1,
            alpha: neutral.alpha,
            markCore: neutral.core,
            confidence: 0.86,
            scoreKind: 'classical',
            provenance: 'tier1-mark-stroke',
            alreadyGrown: true,
            metadata: { neutralOverlay: true },
            ...(withinPart ? { parentName: withinPart.name } : {}),
          });
          if (part) return settle(part);
        }
      }
    }

    // 3. Detector-seeded foreground contrast extraction when `near` is supplied (never rasterises the box).
    if (nearBox) {
      const extracted = extractSurroundContrastMarkMask(this.source, nearBox);
      if (extracted) {
        const alpha = extracted.mask.slice();
        if (withinMask) {
          for (let i = 0; i < alpha.length; i++) alpha[i] = Math.min(alpha[i]!, withinMask[i]!);
        }
        const part = makePart({
          name: id,
          kind: 'mark',
          label: query.noun,
          tier: 1,
          alpha,
          confidence: 0.84,
          scoreKind: 'classical',
          provenance: 'tier1-mark-stroke',
          markCore: extracted.core,
          ...(withinPart ? { parentName: withinPart.name } : {}),
        });
        if (part) return settle(part);
      }
    }

    // 4. Match existing Tier-0 / cached named parts (optionally clipped by `within` and ranked by `near`).
    const scopedMatches = (parts: readonly ScenePart[]) => parts
      .filter(part => !part.name.startsWith(`${id}:scope-choice:`))
      .map(part => {
        const m = part.mask.resolveWorkingMask();
        const clipped = withinMask
          ? Uint8Array.from(m, (v, i) => Math.min(v, withinMask[i]!))
          : m;
        let count = 0;
        for (let i = 0; i < clipped.length; i++) if (clipped[i]! >= 128) count++;
        const nearOverlap = nearBox ? this.boxOverlapFraction(clipped, nearBox) : 0;
        return { part, clipped, count, nearOverlap };
      })
      .filter(entry => entry.count >= 4 && (!nearBox || entry.nearOverlap >= 0.05))
      .sort((a, b) => (nearBox ? (b.nearOverlap - a.nearOverlap) : 0) || (b.part.confidence - a.part.confidence));
    const ordinaryMatches = scopedMatches(this.matchExistingPartsForNoun(query.noun));
    // A corner sticker can be classified as a logo. Preserve that alias when the ordinary search has no match.
    const existingMatches = ordinaryMatches.length || !/\bstickers?\b/i.test(query.noun)
      ? ordinaryMatches : scopedMatches(this.matchExistingPartsForNoun(query.noun, true));

    if (existingMatches.length > 0) {
      if (query.count === 'one' && existingMatches.length > 1 && !nearBox && !weakBox
        && existingMatches[0]!.part.kind === existingMatches[1]!.part.kind) {
        return Object.freeze({
          status: 'ambiguous',
          candidates: Object.freeze(existingMatches.slice(0, 4).map((e, i) => scopedCandidate(e.part, e.clipped, i))),
          reason: `More than one part could be \u201c${query.noun}\u201d. Point to the one you mean.`,
        });
      }
      const picked = query.count === 'one' ? existingMatches.slice(0, 1) : existingMatches;
      const union = new Uint8Array(this.workingSize.width * this.workingSize.height);
      for (const entry of picked) {
        for (let i = 0; i < union.length; i++) if (entry.clipped[i]! > union[i]!) union[i] = entry.clipped[i]!;
      }
      const bound = makePart({
        name: id,
        kind: picked[0]!.part.kind,
        markCore: this.mergeMarkCores(picked.map(entry => ({ markCore: this.groundedCore(entry.part) })), union),
        markTargets: this.groupMarkTargets(picked.map(entry => entry.part)),
        writeScope: this.combineWriteScopes(writeScope, matteWriteScope(
          { union: picked.map(entry => ({ part: entry.part.name })) }, this.toPartAtlas(),
        )),
        label: query.noun,
        tier: 1,
        alpha: union,
        confidence: Math.min(...picked.map(p => p.part.confidence)),
        scoreKind: 'derived',
        provenance: 'derived',
        parentName: picked[0]!.part.name,
      });
      if (bound) {
        return settle(bound, () => this.partDependencies.set(id,
          [...picked.map(entry => entry.part.name), ...(withinPart ? [withinPart.name] : [])]));
      }
    }

    if (weakBox) return bind([weakBox]);
    return Object.freeze({ status: 'missing', reason: `Couldn\u2019t find \u201c${query.noun}\u201d in the photo.` });
  }

  // ── Executor & PartAtlas API ──────────────────────────────────────────────

  toPartAtlas(sourceNative?: RgbaImage, nativeSilhouetteSize = this.nativeSize): PartAtlas {
    const workingSize = this.workingSize;
    const nativeSize = this.nativeSize;
    return Object.freeze({
      workingSize,
      nativeSize,
      getMask: (ref: PartRef, grid: MatteGrid, roi?: PixelRect): Uint8Array | null => {
        if ('part' in ref && (ref.part === 'whole-photo' || ref.part === 'full-frame')) {
          if (roi) return new Uint8Array(roi.width * roi.height).fill(255);
          const size = grid === 'working' ? workingSize : nativeSize;
          return new Uint8Array(size.width * size.height).fill(255);
        }
        const part = this.resolvePartByRef(ref);
        if (!part) {
          if ('part' in ref && this.confirmedEmptyParts.has(ref.part)) {
            if (roi) return new Uint8Array(roi.width * roi.height);
            const size = grid === 'working' ? workingSize : nativeSize;
            return new Uint8Array(size.width * size.height);
          }
          return null;
        }
        if (grid === 'working') {
          if (!roi) return part.mask.resolveWorkingMask();
          return this.resolvePartMask(ref, workingSize, roi);
        }
        if (roi) {
          const nativeCrop = sourceNative && sameFrameSize(sourceNative, nativeSize)
            ? { width: roi.width, height: roi.height, data: sliceRgbaRect(sourceNative.data, nativeSize.width, roi) }
            : undefined;
          const mask = part.mask.resolveNativeRoiMask(roi, nativeCrop);
          return part.writeScope ? limitWriteAlpha(mask, part.writeScope(grid, roi, nativeSize, true)) : mask;
        }
        const mask = part.mask.resolveNativeMask(sourceNative);
        return part.writeScope ? limitWriteAlpha(mask, part.writeScope(grid, { x: 0, y: 0, ...nativeSize }, nativeSize, true)) : mask;
      },
      nativeSilhouetteSize,
      getNativeSilhouette: (ref: PartRef, roi = { x: 0, y: 0, ...nativeSilhouetteSize }): Uint8Array | null => {
        const part = this.resolvePartByRef(ref);
        if (!part) return null;
        const working = part.mask.resolveWorkingMask();
        const native = sameFrameSize(nativeSilhouetteSize, nativeSize) ? part.mask.nativeRoi : null;
        const alpha = new Uint8Array(roi.width * roi.height);
        // Pixel centres retain the working contour without turning the interpolation fringe into subject pixels.
        for (let y = 0; y < roi.height; y++) {
          const ny = roi.y + y;
          if (ny < 0 || ny >= nativeSilhouetteSize.height) continue;
          const wy = Math.floor((ny + 0.5) * workingSize.height / nativeSilhouetteSize.height);
          for (let x = 0; x < roi.width; x++) {
            const nx = roi.x + x;
            if (nx < 0 || nx >= nativeSilhouetteSize.width) continue;
            const wx = Math.floor((nx + 0.5) * workingSize.width / nativeSilhouetteSize.width);
            const value = native && nx >= native.box.x && nx < native.box.x + native.box.width
              && ny >= native.box.y && ny < native.box.y + native.box.height
              ? native.alpha[(ny - native.box.y) * native.box.width + nx - native.box.x]
              : working[wy * workingSize.width + wx];
            if (value) alpha[y * roi.width + x] = 255;
          }
        }
        return part.writeScope ? limitWriteAlpha(alpha, part.writeScope('native-roi', roi, nativeSilhouetteSize, true)) : alpha;
      },
      getWriteScope: (ref: PartRef) => this.resolvePartByRef(ref)?.writeScope,
      getMarkCore: (ref: PartRef, grid: MatteGrid, roi?: PixelRect) => {
        const part = this.resolvePartByRef(ref);
        if (!part || part.unreliable) return null;
        const grounded = this.groundedCore(part);
        if (!grounded) return null;
        const size = grid === 'working' ? workingSize : nativeSize;
        const crop = roi ?? { x: 0, y: 0, ...size };
        const core = grid === 'native-roi' && part.mask.nativeRoi
          ? nativeMarkMaskInRoi(part.mask.nativeRoi, crop) : projectWriteScope(grounded, workingSize, size, crop);
        return part.writeScope ? limitWriteAlpha(core, part.writeScope(grid, crop)) : core;
      },
      getGroundedMarkTargets: (ref: PartRef, includeSingle = false) => {
        const part = this.resolvePartByRef(ref);
        return part && (includeSingle || part.markTargets) ? this.markTargetsForPart(part) : [];
      },
      isReliable: (ref: PartRef): boolean => {
        if ('part' in ref && (ref.part === 'whole-photo' || ref.part === 'full-frame')) return true;
        const part = this.resolvePartByRef(ref);
        if (!part && 'part' in ref && this.confirmedEmptyParts.has(ref.part)) return true;
        return part !== null && !part.unreliable;
      },
      listEdgeProtectedParts: () => [...this.parts.values()]
        .filter(part => /^(?:person|occluder|label|logo|text|hardware|cast-shadow|contact-shadow|glass-pane)$/.test(part.kind))
        .map(part => part.name),
      getPartMeta: (ref: PartRef) => {
        const part = this.resolvePartByRef(ref);
        return part ? this.partToAtlasMeta(part) : null;
      },
      measureGroundingColour: (id: PartId, colour: GroundingColourName, brightness?: GroundingBrightnessModifier) => {
        const part = this.parts.get(id);
        return part ? this.measurePartColour(part, colour, brightness) : 'unknown';
      },
      listPartMeta: () => this.listParts().map(part => this.partToAtlasMeta(part)),
      listGrids: () => this.listGrids(),
      getGridCell: (row: number, col: number, gridId?: string) => this.getGridCell(row, col, gridId),
      listPicks: (): readonly number[] => Object.freeze([...this.pickToName.keys()].sort((a, b) => a - b)),
      listParts: (): readonly PartId[] => Object.freeze([...new Set([...this.parts.keys(), ...this.confirmedEmptyParts])]),
    });
  }

  resolvePartMask(
    partRef: ScenePartName | PartRef,
    targetSize?: Size,
    roi?: ScenePixelBox,
    sourceNativeCrop?: RgbaImage,
  ): Uint8Array | null {
    const size = targetSize ?? this.workingSize;
    const part = this.resolvePartByRef(partRef);
    if (!part) return null;
    if (roi) {
      if (sameFrameSize(size, this.nativeSize)) {
        return part.mask.resolveNativeRoiMask(roi, sourceNativeCrop);
      }
      const full = sameFrameSize(size, this.workingSize)
        ? part.mask.resolveWorkingMask()
        : upsampleAlpha8Bilinear(part.mask.resolveWorkingMask(), this.workingSize.width, this.workingSize.height, size.width, size.height);
      const out = new Uint8Array(roi.width * roi.height);
      for (let y = 0; y < roi.height; y++) {
        const sy = roi.y + y;
        if (sy < 0 || sy >= size.height) continue;
        const srcRow = sy * size.width;
        const dstRow = y * roi.width;
        for (let x = 0; x < roi.width; x++) {
          const sx = roi.x + x;
          if (sx < 0 || sx >= size.width) continue;
          out[dstRow + x] = full[srcRow + sx]!;
        }
      }
      return out;
    }
    if (sameFrameSize(size, this.workingSize)) return part.mask.resolveWorkingMask();
    if (sameFrameSize(size, this.nativeSize)) return part.mask.resolveNativeMask(sourceNativeCrop);
    return upsampleAlpha8Bilinear(part.mask.resolveWorkingMask(), this.workingSize.width, this.workingSize.height, size.width, size.height);
  }

  getSurfaceFor(partNameOrBox: ScenePartName | SceneNormalizedBox): SceneSurfaceDescriptor | null {
    if (typeof partNameOrBox === 'string') {
      return this.parts.get(partNameOrBox)?.surface ?? null;
    }
    const box = normalizedBoxToPixelBox(partNameOrBox, this.workingSize);
    return analyzePartSurface(this.source, null, box);
  }

  getFrameFacts(): LocalPhotoFrameFacts | null {
    return this.frameFacts;
  }

  getCornerRepair(corner: OperationCorner): GeneralImageCornerRepair | null {
    return this.cornerRepairs.get(corner) ?? null;
  }

  getCornerRepairs(): ReadonlyMap<OperationCorner, GeneralImageCornerRepair> {
    return this.cornerRepairs;
  }

  getReplacementLogo(): GeneralImagePixels | null {
    return this.replacementLogo;
  }

  toOperationScene(options: SceneModelOperationSceneOptions = {}): GeneralImageOperationScene {
    const product = this.parts.get('product');
    const backdrop = this._geometry.backdrop === 'scene' ? 'uncertain' : this._geometry.backdrop;
    const rawTilt = this._geometry.tilt.recommendedRollDegrees;
    const hasMeasuredAxis = this._geometry.tilt.chosenAxis !== null;
    const tilt = rawTilt !== null && Math.abs(rawTilt) >= 0.25 ? rawTilt : (hasMeasuredAxis ? 0 : null);
    return Object.freeze({
      native: this.nativeSize,
      working: this.workingSize,
      backdrop,
      subject: product ? product.bounds.working : null,
      tilt,
      corners: Object.freeze([...this.cornerRepairs.keys()]),
      logoReference: this.replacementLogo !== null,
      upscale: this.upscaleAvailable && sameFrameSize(this.nativeSize, this.workingSize),
      ...(options.markRemoval ? { markRemoval: true as const } : {}),
      ...(options.localSkills ? { localSkills: options.localSkills } : {}),
      ...(options.localSkillSegmentation ? { localSkillSegmentation: true as const } : {}),
      ...(options.enabledTypedFamilies?.length ? { enabledTypedFamilies: Object.freeze([...options.enabledTypedFamilies]) } : {}),
      ...(this._glassPaneCount !== null ? { glassPaneCount: this._glassPaneCount } : {}),
    });
  }

  toOperationFacts(options: SceneModelOperationSceneOptions = {}): GeneralImageOperationFacts {
    return {
      scene: this.toOperationScene(options),
      source: this.source,
      frame: this.frameFacts,
      corners: this.cornerRepairs,
      replacement: this.replacementLogo,
    };
  }

  // ── Gate API ──────────────────────────────────────────────────────────────

  private sortedPartsByPriority(): ScenePart[] {
    return [...this.parts.values()].sort((a, b) =>
      (OWNERSHIP_PRIORITY[b.kind] - OWNERSHIP_PRIORITY[a.kind])
      || (Number(b.parentName !== undefined) - Number(a.parentName !== undefined))
      || (a.coverage - b.coverage),
    );
  }

  classifyPixels(grid: 'working' | 'native' = 'working'): ScenePixelOwnershipMap {
    if (grid === 'working' && this.workingOwnershipCache) return this.workingOwnershipCache;
    if (grid === 'native' && this.nativeOwnershipCache) return this.nativeOwnershipCache;
    const size = grid === 'native' ? this.nativeSize : this.workingSize;
    const ordered = this.sortedPartsByPriority();
    const partNames: ScenePartName[] = [];
    const labels = new Uint8Array(size.width * size.height);
    // Paint in reverse priority so higher-priority parts claim overlapping pixels last.
    const reverse = [...ordered].reverse();
    for (const part of reverse) {
      if (part.unreliable) continue;
      if (partNames.length >= 254) break;
      const idx = partNames.push(part.name);
      const mask = grid === 'native' ? part.mask.resolveNativeMask() : part.mask.resolveWorkingMask();
      for (let i = 0; i < labels.length; i++) {
        if (mask[i]! >= 128) labels[i] = idx;
      }
    }
    const frozenNames = Object.freeze(partNames);
    const map: ScenePixelOwnershipMap = Object.freeze({
      width: size.width,
      height: size.height,
      grid,
      labels,
      partNames: frozenNames,
      partAt(x: number, y: number): ScenePartName | null {
        if (x < 0 || y < 0 || x >= size.width || y >= size.height) return null;
        const label = labels[y * size.width + x]!;
        return label === 0 ? null : frozenNames[label - 1] ?? null;
      },
    });
    if (grid === 'working') this.workingOwnershipCache = map;
    else this.nativeOwnershipCache = map;
    return map;
  }

  partAtPixel(x: number, y: number, grid: 'working' | 'native' = 'working'): ScenePart | null {
    const name = this.classifyPixels(grid).partAt(x, y);
    return name ? this.parts.get(name) ?? null : null;
  }

  partsAtPixel(x: number, y: number, grid: 'working' | 'native' = 'working'): readonly ScenePart[] {
    const size = grid === 'native' ? this.nativeSize : this.workingSize;
    if (x < 0 || y < 0 || x >= size.width || y >= size.height) return [];
    const wx = grid === 'working' ? x : Math.min(this.workingSize.width - 1, Math.floor((x + 0.5) * this.workingSize.width / size.width));
    const wy = grid === 'working' ? y : Math.min(this.workingSize.height - 1, Math.floor((y + 0.5) * this.workingSize.height / size.height));
    const idx = wy * this.workingSize.width + wx;
    const matches: ScenePart[] = [];
    for (const part of this.sortedPartsByPriority()) {
      if (part.unreliable) continue;
      const b = part.bounds.working;
      if (wx < b.x || wx >= b.x + b.width || wy < b.y || wy >= b.y + b.height) continue;
      if (part.mask.resolveWorkingMask()[idx]! >= 128) matches.push(part);
    }
    return Object.freeze(matches);
  }

  // ── Planner & Reviewer API ────────────────────────────────────────────────

  toCompactDescription(): SceneModelDescription {
    const parts: ScenePartDescription[] = this.listNumberedParts()
      .slice(0, SCENE_MODEL_LIMITS.maxDescriptionParts)
      .map(({ pick, part }) => Object.freeze({
        pick,
        name: part.name,
        kind: part.kind,
        label: part.label,
        bounds: part.bounds.normalized,
        coverage: part.coverage,
        surface: part.surface.kind,
        ...(part.surface.periodicity.isPeriodic ? { periodic: true as const } : {}),
        ...(part.surface.reflectivity.isReflective ? { reflective: true as const } : {}),
        dominantRgb: part.surface.dominantRgb,
        confidence: part.confidence,
        ...(part.unreliable ? { unreliable: true as const } : {}),
      }));
    const relations = this._relations
      .slice(0, SCENE_MODEL_LIMITS.maxDescriptionRelations)
      .map(rel => `${rel.subject} ${rel.kind} ${rel.object}`);
    return Object.freeze({
      version: SCENE_MODEL_VERSION,
      documentRevision: this.documentRevision,
      sourceSha256: this.sourceSha256,
      native: this.nativeSize,
      working: this.workingSize,
      backdrop: this._geometry.backdrop,
      backdropRgb: this._geometry.backdropRgb,
      tiltDegrees: this._geometry.tilt.recommendedRollDegrees,
      tiltAxis: this._geometry.tilt.chosenAxis,
      axisDivergenceDegrees: this._geometry.tilt.axisDivergenceDegrees,
      hasPerspectiveSlope: this._geometry.perspective.hasPerspectiveSlope,
      glassPaneCount: this._glassPaneCount,
      parts: Object.freeze(parts),
      relations: Object.freeze(relations),
    });
  }

  toSummaryText(): string {
    return formatSceneModelSummary(this.toCompactDescription());
  }

  extractPartCrop(
    partName: ScenePartName,
    sourceRgba?: RgbaImage,
    options: ScenePartCropOptions = {},
  ): GeneralImagePreview | null {
    const part = this.parts.get(partName);
    if (!part) return null;
    const img = sourceRgba ?? this.source;
    const isNative = sameFrameSize(img, this.nativeSize);
    const baseBox = isNative ? part.bounds.native : part.bounds.working;
    const padFrac = options.paddingFraction ?? 0.12;
    const pad = options.paddingPx ?? Math.max(8, Math.round(Math.max(baseBox.width, baseBox.height) * padFrac));
    const x0 = Math.max(0, baseBox.x - pad);
    const y0 = Math.max(0, baseBox.y - pad);
    const x1 = Math.min(img.width, baseBox.x + baseBox.width + pad);
    const y1 = Math.min(img.height, baseBox.y + baseBox.height + pad);
    const cropBox = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
    if (cropBox.width < 2 || cropBox.height < 2) return null;
    const sliced = sliceRgbaRect(img.data, img.width, cropBox);
    const maxEdge = Math.min(SCENE_MODEL_LIMITS.maxPartCropEdge, options.maxEdge ?? SCENE_MODEL_LIMITS.maxPartCropEdge);
    const preview = renderGeneralImagePreviewFromBytes(
      cropBox.width, cropBox.height, sliced,
      options.assetId ?? 'source',
      options.role ?? 'source',
      maxEdge,
    );
    return Object.freeze({
      ...preview,
      crop: Object.freeze({
        x: cropBox.x,
        y: cropBox.y,
        width: cropBox.width,
        height: cropBox.height,
        sourceWidth: img.width,
        sourceHeight: img.height,
      }),
    });
  }
}

// ── 3. Tier-0 builder and cache ───────────────────────────────────────────
/**
 * Builds the Tier-0 SceneModel synchronously on device (< 100 ms on ordinary working rasters).
 * Tier-1 parts (SAM 3.1 sub-parts, pane lattices, overlay strokes, people) are populated lazily on demand.
 */
export function buildTier0SceneModel(input: BuildSceneModelInput): SceneModel | null {
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const data = decodeGeneralImagePixels(input.pixels);
  if (!data) return null;
  const working: Size = { width: input.pixels.width, height: input.pixels.height };
  const native: Size = { width: input.nativeSize.width, height: input.nativeSize.height };
  const source: RgbaImage = { width: working.width, height: working.height, data };
  const sourceSha256 = input.sourceSha256 ?? fastFingerprintHex(data);

  const replacementLogo = prepareBrandMarkPixels(input.logo);
  const cornerRepairs = new Map<OperationCorner, GeneralImageCornerRepair>();
  const parts: ScenePart[] = [];
  let cleaned = source;

  // 1. Detached corner marks / logos and faint corner specks.
  const registerCorner = (corner: OperationCorner, box: ScenePixelBox, backgroundRgb: readonly [number, number, number], kind: 'mark' | 'specks') => {
    const expanded = expandCornerBox(cleaned, box, backgroundRgb, corner);
    const mark = kind === 'mark' && replacementLogo && detectCornerBrandMark(cleaned, expanded, box, backgroundRgb);
    const repair: GeneralImageCornerRepair = { grid: working, box: expanded, background: backgroundRgb, replacement: null,
      ...(mark ? { mark } : {}) };
    const repaired = repairGeneralImageCorner(cleaned, repair);
    if (!repaired && !mark) return;
    cornerRepairs.set(corner, repair);
    if (repaired) cleaned = repaired;

    const alpha = boxToWorkingMask(expanded, working);
    const markCore = new Uint8Array(alpha.length);
    for (let y = expanded.y; y < expanded.y + expanded.height; y++) {
      for (let x = expanded.x; x < expanded.x + expanded.width; x++) {
        const i = y * working.width + x, offset = i * 4;
        if (Math.max(...backgroundRgb.map((value, channel) => Math.abs(data[offset + channel]! - value)))
          > MARK_HALO_CLEAN_TOLERANCE) markCore[i] = 255;
      }
    }
    const bounds = buildScenePartBounds(expanded, working, native);
    const surface = analyzePartSurface(source, alpha, expanded);
    parts.push(Object.freeze({
      name: `corner-mark:${corner}`,
      kind: 'logo',
      label: `${corner} detached corner ${kind}`,
      tier: 0,
      bounds,
      coverage: maskCoverage(alpha),
      confidence: 0.92,
      scoreKind: 'classical',
      provenance: 'tier0-corner',
      markCore,
      surface,
      mask: createScenePartMaskHandle({ workingAlpha: alpha, working, native }),
      metadata: Object.freeze({ corner }),
    }));
  };
  for (const { corner, box, backgroundRgb } of proposeDetachedCornerMarks({ width: working.width, height: working.height, rgba: data })) {
    registerCorner(corner, box, backgroundRgb, 'mark');
  }
  for (const corner of ['bottom-right', 'bottom-left', 'top-right', 'top-left'] as const) {
    if (cornerRepairs.has(corner)) continue;
    const speck = proposeDetachedCornerSpecks(cleaned, corner);
    if (speck) registerCorner(corner, speck.box, speck.backgroundRgb, 'specks');
  }

  // 2. Classical subject matte, backdrop, and cast/contact shadows.
  const analysis = deriveClassicalSubject({ width: working.width, height: working.height, rgba: cleaned.data });
  const admittedMatte = analysis.evidence.alpha;
  const sourceAlphaCutout = analysis.evidence.route === 'source-alpha';
  const refractiveTrimap = analysis.evidence.route === STUDIO_GLASS_SUBJECT_ROUTE;
  const isPlain = analysis.evidence.route === 'plain-background' || refractiveTrimap;
  // A plain-background photo carrying a detached margin caption triggers `more-than-one-product`
  // in strict single-product admission even though `workingAlpha` cleanly separates the studio
  // backdrop. Recover the primary product component here so Tier-0 still grounds product,
  // backdrop, holes, and detached margin marks while keeping strict `frameFacts` admission intact.
  const multiPiecePlainAlpha = !admittedMatte && isPlain && analysis.evidence.reason === 'more-than-one-product'
    ? analysis.workingAlpha
    : null;
  const toWorkingAlpha = (alpha: Uint8Array) => sameFrameSize(analysis.working, working)
    ? alpha
    : upsampleAlpha8Bilinear(alpha, analysis.working.width, analysis.working.height, working.width, working.height);
  const matte = admittedMatte ?? (multiPiecePlainAlpha ? toWorkingAlpha(multiPiecePlainAlpha) : null);

  let backdropRgb: readonly [number, number, number] | null = null;
  let productAlpha: Uint8Array | null = null;
  let castShadowAlpha: Uint8Array | null = null;
  let frameFacts: LocalPhotoFrameFacts | null = null;

  if (matte && (sourceAlphaCutout || isPlain)) {
    const border = !sourceAlphaCutout ? cutoutBorderStatistics(analysis.working) : null;
    // The plain route already measured this raster's sweep; measure only when it did not.
    const sweep = sourceAlphaCutout || refractiveTrimap ? null
      : analysis.sweep === undefined ? estimateStudioSweepField(analysis.working) : analysis.sweep;
    backdropRgb = sweep?.borderRgb ?? (border ? [Math.round(border.mean[0]!), Math.round(border.mean[1]!), Math.round(border.mean[2]!)] as const : null);

    const primary = analysis.workingAlpha
      ? framingProductMatte(analysis.workingAlpha, analysis.working, !sourceAlphaCutout && !refractiveTrimap)
      : null;
    const separated = primary && !sourceAlphaCutout && !refractiveTrimap
      ? separateFramingCastShadow(analysis.working, primary, sweep, backdropRgb)
      : null;
    const toWorking = toWorkingAlpha;

    productAlpha = separated ? toWorking(separated.alpha)
      : primary && primary !== analysis.workingAlpha ? toWorking(primary)
      : matte;
    const productBox = wholeProductBounds(productAlpha, working);
    if (productBox) {
      if (admittedMatte) {
        frameFacts = {
          matte: admittedMatte,
          working: analysis.working,
          workingAlpha: analysis.workingAlpha,
          sourceAlphaCutout,
          refractiveTrimap,
        };
      }
      const prodBounds = buildScenePartBounds(productBox, working, native);
      const prodSurface = analyzePartSurface(cleaned, productAlpha, productBox);
      parts.push(Object.freeze({
        name: 'product',
        kind: 'product',
        label: 'primary product',
        tier: 0,
        bounds: prodBounds,
        coverage: maskCoverage(productAlpha),
        confidence: 0.9,
        scoreKind: 'classical',
        provenance: 'tier0-classical',
        surface: prodSurface,
        mask: createScenePartMaskHandle({ workingAlpha: productAlpha, working, native }),
      }));

      // Backdrop mask = inverse of product + cast shadow.
      const bgAlpha = new Uint8Array(working.width * working.height);
      if (separated) {
        castShadowAlpha = toWorking(separated.castShadow);
        const shadowBox = maskBoundingBox(castShadowAlpha, working.width, working.height, 32);
        if (shadowBox) {
          parts.push(Object.freeze({
            name: 'cast-shadow',
            kind: 'cast-shadow',
            label: 'product cast shadow',
            tier: 0,
            bounds: buildScenePartBounds(shadowBox, working, native),
            coverage: maskCoverage(castShadowAlpha, 32),
            confidence: 0.85,
            scoreKind: 'classical',
            provenance: 'tier0-classical',
            surface: analyzePartSurface(cleaned, castShadowAlpha, shadowBox),
            mask: createScenePartMaskHandle({ workingAlpha: castShadowAlpha, working, native }),
            parentName: 'product',
          }));
        }
      }
      const contactAlpha = deriveContactShadowMask(productAlpha, working);
      if (contactAlpha) {
        const contactBox = maskBoundingBox(contactAlpha, working.width, working.height, 128);
        if (contactBox) {
          parts.push(Object.freeze({
            name: 'contact-shadow',
            kind: 'contact-shadow',
            label: 'product contact shadow band',
            tier: 0,
            bounds: buildScenePartBounds(contactBox, working, native),
            coverage: maskCoverage(contactAlpha),
            confidence: 0.78,
            scoreKind: 'classical',
            provenance: 'tier0-classical',
            surface: analyzePartSurface(cleaned, contactAlpha, contactBox),
            mask: createScenePartMaskHandle({ workingAlpha: contactAlpha, working, native }),
            parentName: 'product',
          }));
        }
      }
      for (let i = 0; i < bgAlpha.length; i++) {
        const fg = Math.max(productAlpha[i]!, castShadowAlpha?.[i] ?? 0);
        bgAlpha[i] = 255 - fg;
      }
      const bgBox = maskBoundingBox(bgAlpha, working.width, working.height, 128);
      if (bgBox) {
        parts.push(Object.freeze({
          name: 'backdrop',
          kind: 'backdrop',
          label: sourceAlphaCutout ? 'transparent backdrop' : 'plain studio backdrop',
          tier: 0,
          bounds: buildScenePartBounds(bgBox, working, native),
          coverage: maskCoverage(bgAlpha),
          confidence: 0.9,
          scoreKind: 'classical',
          provenance: 'tier0-classical',
          surface: analyzePartSurface(cleaned, bgAlpha, bgBox),
          mask: createScenePartMaskHandle({ workingAlpha: bgAlpha, working, native }),
        }));
      }
    }
  }

  // 2b. Interior holes inside product and detached studio-margin marks/captions.
  if (productAlpha) {
    const holesMask = extractInteriorHolesMask(cleaned, productAlpha, backdropRgb);
    if (holesMask) {
      const holeBox = maskBoundingBox(holesMask, working.width, working.height, 128);
      if (holeBox) {
        parts.push(Object.freeze({
          name: 'holes:product',
          kind: 'interior-hole',
          label: 'product interior holes',
          tier: 0,
          bounds: buildScenePartBounds(holeBox, working, native),
          coverage: maskCoverage(holesMask),
          confidence: 0.9,
          scoreKind: 'classical',
          provenance: 'tier0-hole',
          surface: analyzePartSurface(cleaned, holesMask, holeBox),
          mask: createScenePartMaskHandle({ workingAlpha: holesMask, working, native }),
          parentName: 'product',
        }));
      }
    }
    if (isPlain && !sourceAlphaCutout && backdropRgb) {
      let cornerUnion: Uint8Array | null = null;
      for (const p of parts) {
        if (p.provenance !== 'tier0-corner') continue;
        if (!cornerUnion) cornerUnion = new Uint8Array(working.width * working.height);
        const cm = p.mask.resolveWorkingMask();
        for (let i = 0; i < cornerUnion.length; i++) if (cm[i]! > cornerUnion[i]!) cornerUnion[i] = cm[i]!;
      }
      const marginMarks = extractDetachedMarginMarks(cleaned, productAlpha, backdropRgb, cornerUnion);
      for (let i = 0; i < marginMarks.length; i++) {
        const entry = marginMarks[i]!;
        parts.push(Object.freeze({
          name: `margin-mark:${i}`,
          kind: 'mark',
          label: `detached margin mark ${i + 1}`,
          tier: 0,
          bounds: buildScenePartBounds(entry.bounds, working, native),
          coverage: maskCoverage(entry.mask),
          confidence: 0.86,
          scoreKind: 'classical',
          provenance: 'tier0-margin-mark',
          markCore: entry.core,
          surface: analyzePartSurface(cleaned, entry.mask, entry.bounds),
          mask: createScenePartMaskHandle({ workingAlpha: entry.mask, working, native }),
        }));
      }
    }
  }

  // 3. Floor & wall plane estimates on non-plain scenes.
  const backdropKind: SceneGeometry['backdrop'] = sourceAlphaCutout ? 'transparent'
    : isPlain && productAlpha !== null ? 'plain'
    : 'scene';
  let floorBox: ScenePixelBox | null = null;
  if (backdropKind === 'scene') {
    const planes = estimateFloorWallPlanes(cleaned, productAlpha);
    if (planes) {
      floorBox = planes.floorBox;
      parts.push(Object.freeze({
        name: 'floor',
        kind: 'floor',
        label: 'lower floor/ground plane',
        tier: 0,
        bounds: buildScenePartBounds(planes.floorBox, working, native),
        coverage: maskCoverage(planes.floorMask),
        confidence: 0.55,
        scoreKind: 'classical',
        provenance: 'tier0-plane',
        surface: analyzePartSurface(cleaned, planes.floorMask, planes.floorBox),
        mask: createScenePartMaskHandle({ workingAlpha: planes.floorMask, working, native }),
      }));
      parts.push(Object.freeze({
        name: 'wall',
        kind: 'wall',
        label: 'upper wall/background plane',
        tier: 0,
        bounds: buildScenePartBounds(planes.wallBox, working, native),
        coverage: maskCoverage(planes.wallMask),
        confidence: 0.55,
        scoreKind: 'classical',
        provenance: 'tier0-plane',
        surface: analyzePartSurface(cleaned, planes.wallMask, planes.wallBox),
        mask: createScenePartMaskHandle({ workingAlpha: planes.wallMask, working, native }),
      }));
    }
  }

  // Order Tier-0 parts deterministically for stable 1-based pick numbers:
  // #1 product, #2 backdrop, then shadows, holes, corner marks, margin marks, floor/wall.
  const tier0Rank = (part: ScenePart): number => {
    if (part.name === 'product') return 1;
    if (part.name === 'backdrop') return 2;
    if (part.name === 'cast-shadow') return 3;
    if (part.name === 'contact-shadow') return 4;
    if (part.name === 'holes:product') return 5;
    if (part.provenance === 'tier0-corner') return 6;
    if (part.provenance === 'tier0-margin-mark') return 7;
    if (part.name === 'floor') return 8;
    if (part.name === 'wall') return 9;
    return 10;
  };
  parts.sort((a, b) => (tier0Rank(a) - tier0Rank(b)) || a.name.localeCompare(b.name));

  // 4. Geometry (axis-separated tilt, perspective, part bounds) and relations.
  const partBounds: Record<string, ScenePart['bounds']> = {};
  for (const part of parts) partBounds[part.name] = part.bounds;
  const geometry = measureSceneGeometry(cleaned, native, backdropKind, backdropRgb, partBounds, floorBox);
  const relations = deriveSceneRelations(parts, working, native);
  const endedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();

  return new SceneModelImpl({
    documentRevision: input.documentRevision,
    sourceSha256,
    source,
    nativeSize: native,
    parts,
    cornerRepairs,
    frameFacts,
    replacementLogo,
    upscaleAvailable: input.upscaleAvailable ?? false,
    geometry,
    relations,
    tier0ElapsedMs: Math.max(0, Math.round((endedAt - startedAt) * 100) / 100),
    ...(input.tools ? { tools: input.tools } : {}),
  });
}

/**
 * LRU cache keyed by (documentRevision, sourceSha256, maskSha256) so SceneModel instances
 * and their lazily accumulated Tier-1 parts survive across turns, repairs, and follow-ups.
 */
export class SceneModelCache {
  private readonly entries = new Map<string, SceneModel>();
  private readonly maxEntries: number;

  constructor(maxEntries: number = SCENE_MODEL_LIMITS.maxCacheEntries) {
    this.maxEntries = Math.max(1, maxEntries);
  }

  get(key: SceneModelCacheKey): SceneModel | null {
    const id = sceneModelCacheKey(key);
    const hit = this.entries.get(id);
    if (!hit) return null;
    this.entries.delete(id);
    this.entries.set(id, hit);
    return hit;
  }

  set(key: SceneModelCacheKey, model: SceneModel): void {
    const id = sceneModelCacheKey(key);
    this.entries.delete(id);
    this.entries.set(id, model);
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  invalidateRevision(documentRevision: string): void {
    const prefix = `${documentRevision}::`;
    for (const id of [...this.entries.keys()]) {
      if (id.startsWith(prefix)) this.entries.delete(id);
    }
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}

export function getOrBuildSceneModel(
  cache: SceneModelCache,
  input: BuildSceneModelInput,
): SceneModel | null {
  const data = decodeGeneralImagePixels(input.pixels);
  if (!data) return null;
  const sourceSha256 = input.sourceSha256 ?? fastFingerprintHex(data);
  const key: SceneModelCacheKey = {
    documentRevision: input.documentRevision,
    sourceSha256,
    maskSha256: input.maskSha256 ?? null,
  };
  const cached = cache.get(key);
  if (cached) {
    if (input.tools) cached.attachTools(input.tools);
    return cached;
  }
  const built = buildTier0SceneModel({ ...input, sourceSha256 });
  if (built) cache.set(key, built);
  return built;
}
