import { deltaE2000Srgb8, srgb8ToLab } from '@/lib/automation/agent/agentColorDifference';
import { extractColorProfileFromBytes } from '@/lib/image/colorProfile';
import { dimensionText } from '@/lib/shell/copyFormat';
import { wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import { encodeLinear, percentileSorted, SRGB8_TO_LINEAR } from './color';
import type { LayoutTransform } from './layout';
import { dilate, erode, nearestSiteIndex, squaredDistanceTransform } from './morphology';
import { estimateStudioSweepField, studioSweepCutout, type StudioSweepField } from './plainBackgroundCutout';
import { maskSanity } from './subject';
import type { Rect, RgbaImage, Size } from './types';

export interface SourceObjectEnvelope {
  readonly coverage: number;
  readonly bbox: Rect;
  readonly borderContact: number;
}

export type QualificationCheckId =
  | 'srgb'
  | 'size'
  | 'mark'
  | 'mark-product'
  | 'background'
  | 'coverage'
  | 'halo'
  | 'framing'
  | 'enlargement'
  | 'hardware'
  | 'patch'
  | 'feasibility';

export type QualificationVerdict = 'pass' | 'held';

export type FeasibilityStatus = 'auto-ready' | 'review-touchup' | 'needs-clean-source';

export type EditFeasibilityClass = 'plausible-surface' | 'evidence-recoverable' | 'needs-clean-source';

export interface QualificationTierVerdicts {
  readonly marketplaceCard: QualificationVerdict;
  readonly strictNative: QualificationVerdict;
}

export interface QualificationHardwareAuditInput {
  /** False when hardwareInventoryGuard or hardware review rejected the candidate. */
  readonly admitted: boolean;
  readonly inventedHardwareCount?: number;
  readonly duplicatedHardwareCount?: number;
  readonly erasedHardwareCount?: number;
  readonly latticeMissingCount?: number;
  readonly reason?: string | null;
}

export interface QualificationPatchMetricsInput {
  readonly seamStepP90?: number | null;
  readonly seamStepP95?: number | null;
  readonly oldOnlyDeltaE00P90?: number | null;
  readonly oldOnlyDeltaE00P95?: number | null;
  readonly footprintCorrelation?: number | null;
  readonly grainRatioError?: number | null;
  readonly residualGhostPixels?: number | null;
  readonly readableGhostClusters?: number | null;
  readonly subjectDeltaE00P95?: number | null;
  readonly subjectCornerPxError?: number | null;
  readonly outsideAuthorizedMaxDelta?: number | null;
  readonly protectedMaxDelta?: number | null;
  readonly alphaMaxDelta?: number | null;
}

export interface QualificationFeasibilityInput {
  readonly feasibilityClass?: EditFeasibilityClass;
  readonly reasonCode?: string | null;
  readonly occlusionBox?: Rect | null;
}

// Tolerances by size (a card of 800–2048 px, a 12–24 MP photo at its own size), and what may not happen at any size.
export const TIER_THRESHOLDS = {
  marketplaceCard: {
    outerHaloP95Luma: 3.5,
    outerHaloP95Chroma: 3.5,
    edgeResidualP95: 14,
    seamStepP90: 3.5,
    seamStepP95: 5.5,
    oldOnlyDeltaE00P90: 4.0,
    grainRatioError: 0.35,
    subjectDeltaE00P95: 2.0,
    subjectCornerPxError: 1.5,
    enlargementMax: 2.0,
  },
  strictNative: {
    outerHaloP95Luma: 2.0,
    outerHaloP95Chroma: 2.0,
    edgeResidualP95: 8.0,
    borderP99ChannelError: 1,
    seamStepP90: 2.0,
    seamStepP95: 3.5,
    oldOnlyDeltaE00P95: 2.5,
    grainRatioError: 0.15,
    subjectDeltaE00P95: 1.5,
    subjectCornerPxError: 1.0,
    enlargementMax: 1.25,
  },
  zeroTolerance: {
    residualGhostPixelsMax: 25,
    footprintCorrelationMax: 0.25,
    cleanSourceHardEnlargement: 4.0,
    cleanSourceSmallLongestPx: 400,
    cleanSourceSmallEnlargement: 2.5,
  },
} as const;

export interface QualificationCheckResult {
  readonly check: QualificationCheckId;
  readonly passed: boolean;
  readonly value: number | null;
  readonly limit: string;
  readonly detail: string;
}

export interface ProductQualificationResult {
  readonly verdict: QualificationVerdict;
  readonly tierVerdicts: QualificationTierVerdicts;
  readonly feasibilityStatus: FeasibilityStatus;
  readonly strictNativeReasons: readonly string[];
  readonly checks: readonly QualificationCheckResult[];
  readonly reasons: readonly string[];
  readonly metrics: {
    readonly borderWithin1Fraction: number;
    readonly borderExactFraction: number;
    readonly borderP99ChannelError: number;
    readonly encodedToCutoutRatio: number;
    readonly cutoutToSourceRatio: number | null;
    readonly cutoutSpanRatio: number | null;
    readonly outerHaloP95Luma: number;
    readonly outerHaloP95Chroma: number;
    readonly edgeResidualP95: number;
    readonly fillLongest: number;
    readonly centreOffsetMax: number;
    readonly sourceBorderContact: number;
    readonly outputBorderClippedPixels: number;
    readonly enlargementRatio: number | null;
  };
}

export interface EncodedMarkReference {
  /** Whole PNG frame, or a block-aligned JPEG region encoded with the final settings. */
  readonly region: Rect;
  readonly unmarked: Uint8Array;
  readonly marked: Uint8Array;
  readonly nativeChangedPixels: number;
  /** Actual authored alpha on the output grid, before opacity, rounding and compression. */
  readonly nativeInk?: { readonly placement: Rect; readonly raster: RgbaImage };
}

export const JPEG_MARK_DCT_BLOCK_PX = 8;

export function markInkOverlapsProduct(
  ink: RgbaImage, placement: Rect, output: Size, productAt: (x: number, y: number) => boolean,
  pad: number, block = 1,
): boolean {
  // Check nonzero alpha before opacity or byte rounding can hide same-colour ink.
  for (let y = 0; y < ink.height; y++) {
    const top = Math.max(0, Math.floor((placement.y + y - pad) / block) * block);
    const bottom = Math.min(output.height, Math.ceil((placement.y + y + 1 + pad) / block) * block);
    let x = 0;
    while (x < ink.width) {
      if (!ink.data[(y * ink.width + x) * 4 + 3]) {
        x++;
        continue;
      }
      const left = Math.max(0, Math.floor((placement.x + x - pad) / block) * block);
      do { x++; } while (x < ink.width && ink.data[(y * ink.width + x) * 4 + 3] !== 0);
      const right = Math.min(output.width, Math.ceil((placement.x + x + pad) / block) * block);
      for (let py = top; py < bottom; py++) {
        for (let px = left; px < right; px++) if (productAt(px, py)) return true;
      }
    }
  }
  return false;
}

export interface QualifyEncodedProductInput {
  /** Raw bytes read back from the written JPEG or PNG file on disk. */
  readonly encodedBytes: Uint8Array;
  readonly expectedFormat: 'jpeg' | 'png';
  /** RGBA8 pixels re-decoded from `encodedBytes`. */
  readonly decoded: { readonly width: number; readonly height: number; readonly rgba: Uint8Array };
  readonly expectedSize: Size;
  readonly backgroundRgb: readonly [number, number, number];
  readonly targetFill: number;
  /** Expected vertical subject centre after an approved baseline placement. */
  readonly expectedSubjectCenterY?: number;
  readonly expectedFramingBox?: LayoutTransform['placedBox'];
  /** Resampled product matte (`0..1`) on the output canvas grid. */
  readonly canvasAlpha: Float32Array;
  /** `1` where a kept or rebuilt contact shadow intentionally darkens the background. */
  readonly shadowFootprint?: Uint8Array | null;
  /** Null means the mark was applied but a reference could not be bound to the encode. */
  readonly markReference?: EncodedMarkReference | null;
  readonly segmentationStatus: 'ok' | 'uncertain';
  readonly segmentationReason?: string | null;
  readonly sourceBorderContact: number;
  /** Cutout area fraction (`alpha >= 128`) on the source grid. */
  readonly sourceCutoutCoverage?: number | null;
  /** Normalized `[0..1]` cutout bounding box on the source grid. */
  readonly sourceCutoutNormBbox?: Rect | null;
  /** Independent source silhouette envelope when the source has a clean studio border. */
  readonly sourceEnvelope?: SourceObjectEnvelope | null;
  /** Native source dimensions for tier enlargement limits (longest-edge ratio). */
  readonly sourceSize?: Size | null;
  /** Optional hardware inventory audit (erased, invented, or duplicated SKU hardware). */
  readonly hardwareAudit?: QualificationHardwareAuditInput | null;
  /** Optional edit-region plausibility and write-scope measurements. */
  readonly patchMetrics?: QualificationPatchMetricsInput | null;
  /** Optional pre-edit or metadata feasibility assessment (Class P / E / H). */
  readonly feasibility?: QualificationFeasibilityInput | null;
}

function readU32BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset]! << 24) | (bytes[offset + 1]! << 16) | (bytes[offset + 2]! << 8) | bytes[offset + 3]!) >>> 0;
}

/**
 * Verifies from raw file headers and ICC metadata that an encoded output is an 8-bit 3-channel
 * sRGB JPEG or 8-bit RGB/RGBA sRGB PNG (never CMYK, 16-bit, or non-sRGB wide gamut).
 */
export function inspectEncodedContainerSrgb(
  bytes: Uint8Array,
  expectedFormat: 'jpeg' | 'png',
): { ok: boolean; reason: string; components: number | null; bitDepth: number | null } {
  const extracted = extractColorProfileFromBytes(bytes);
  if (extracted.container !== expectedFormat) {
    return {
      ok: false,
      reason: `container=${extracted.container} (expected ${expectedFormat})`,
      components: null,
      bitDepth: null,
    };
  }

  let components: number | null = null;
  let bitDepth: number | null = null;

  if (expectedFormat === 'jpeg') {
    for (let offset = 2; offset + 9 < bytes.length;) {
      if (bytes[offset] !== 0xff) break;
      while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
      if (offset >= bytes.length) break;
      const marker = bytes[offset]!;
      offset += 1;
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > bytes.length) break;
      const segLen = (bytes[offset]! << 8) | bytes[offset + 1]!;
      if (segLen < 2 || offset + segLen > bytes.length) break;
      if (marker >= 0xc0 && marker <= 0xc3 && offset + 8 <= bytes.length) {
        bitDepth = bytes[offset + 2]!;
        components = bytes[offset + 7]!;
        break;
      }
      offset += segLen;
    }
    if (bitDepth !== 8 || components !== 3) {
      return {
        ok: false,
        reason: `jpeg-sof=${String(bitDepth)}-bit/${String(components)}-ch (expected 8-bit/3-ch sRGB)`,
        components,
        bitDepth,
      };
    }
  } else {
    if (bytes.length < 29) {
      return { ok: false, reason: 'png-truncated-ihdr', components: null, bitDepth: null };
    }
    const ihdrLen = readU32BE(bytes, 8);
    if (ihdrLen < 13) {
      return { ok: false, reason: 'png-invalid-ihdr', components: null, bitDepth: null };
    }
    bitDepth = bytes[24]!;
    const colorType = bytes[25]!;
    components = colorType === 2 ? 3 : colorType === 6 ? 4 : colorType;
    if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
      return {
        ok: false,
        reason: `png-ihdr=${String(bitDepth)}-bit/type-${String(colorType)} (expected 8-bit RGB/RGBA)`,
        components,
        bitDepth,
      };
    }
  }

  const summary = extracted.summary;
  if (summary.source === 'embedded') {
    const isSrgb = summary.colorSpace === 'RGB' && /srgb/iu.test(summary.name);
    if (!isSrgb) {
      return {
        ok: false,
        reason: `embedded-icc=${summary.name} (${summary.colorSpace ?? 'unknown'})`,
        components,
        bitDepth,
      };
    }
  }

  return { ok: true, reason: 'srgb-8bit', components, bitDepth };
}

/**
 * Independently estimates the whole non-backdrop object silhouette on a studio-sweep source sample
 * so qualification catches any cutout that shrank a pale or clear container down to its label.
 * `measuredSweep`, when given, must be `estimateStudioSweepField(source)` (default options) on these same
 * unchanged bytes, `null` included; a caller that already measured it skips the second fit lookup.
 */
export function measureSourceObjectEnvelope(source: {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}, measuredSweep?: StudioSweepField | null): SourceObjectEnvelope | null {
  const { width, height, data } = source;
  if (width < 160 || height < 160 || data.length !== width * height * 4) return null;

  // One field serves both arms: `studioSweepCutout`'s default argument is this same call and never mutates the field.
  const sweep = measuredSweep !== undefined ? measuredSweep : estimateStudioSweepField(source);
  const sweepCutout = studioSweepCutout(source, sweep);
  if (sweepCutout) {
    const sanity = maskSanity(sweepCutout.alpha, { width, height });
    if (!sanity.sane || sanity.borderContact > 0.12) return null;
    const bounds = wholeProductBounds(sweepCutout.alpha, { width, height });
    if (!bounds) return null;
    let count = 0;
    for (let i = 0; i < sweepCutout.alpha.length; i += 1) {
      if (sweepCutout.alpha[i]! >= 128) count += 1;
    }
    return {
      coverage: count / sweepCutout.alpha.length,
      bbox: {
        x: bounds.x / width,
        y: bounds.y / height,
        width: bounds.width / width,
        height: bounds.height / height,
      },
      borderContact: sanity.borderContact,
    };
  }

  // Fallback for high-key sweeps with sharp borders where studioSweepCutout rejected multi-part scatter.
  if (!sweep) return null;
  const n = width * height;
  const fg = new Uint8Array(n);
  const span = Math.max(1, Math.min(4, Math.round(Math.min(width, height) / 320)));
  {
    // The sweep sample is `sampleStudioSweepAt`'s expression inlined with its operands in the same order (bit-identical).
    const { gw, grid, x0T, x1T, fxT, y0T, y1T, fyT } = sweep;
    for (let y = 0; y < height; y += 1) {
      const yu = y < span ? 0 : y - span, yd = y + span > height - 1 ? height - 1 : y + span;
      const r0 = y0T[y]! * gw, r1 = y1T[y]! * gw, fy = fyT[y]!, gy = 1 - fy;
      const row = y * width, upRow = yu * width, downRow = yd * width;
      for (let x = 0; x < width; x += 1) {
        const i = row + x, p = i * 4;
        const xl = x < span ? 0 : x - span, xr = x + span > width - 1 ? width - 1 : x + span;
        const pl = (row + xl) * 4, pr = (row + xr) * 4, pu = (upRow + x) * 4, pd = (downRow + x) * 4;
        // Byte differences are integers, so the squared gradient is exact and hypot(gx, gy) >= 7 iff it is >= 49.
        let grad2 = 0;
        for (let c = 0; c < 3; c += 1) {
          const ex = data[pr + c]! - data[pl + c]!, ey = data[pd + c]! - data[pu + c]!;
          const g2 = ex * ex + ey * ey;
          if (g2 > grad2) grad2 = g2;
        }
        // The sweep difference only decides pixels whose gradient already passes.
        if (grad2 < 49) continue;
        const x0 = x0T[x]!, x1 = x1T[x]!, fx = fxT[x]!, gx = 1 - fx;
        const i00 = (r0 + x0) * 3, i01 = (r0 + x1) * 3, i10 = (r1 + x0) * 3, i11 = (r1 + x1) * 3;
        for (let c = 0; c < 3; c += 1) {
          const b = (grid[i00 + c]! * gx + grid[i01 + c]! * fx) * gy + (grid[i10 + c]! * gx + grid[i11 + c]! * fx) * fy;
          const d = data[p + c]! - b;
          if ((d < 0 ? -d : d) >= 5) { fg[i] = 1; break; }
        }
      }
    }
  }
  const closed = erode(dilate(fg, width, height, 3), width, height, 3);
  const exterior = new Uint8Array(n), queue = new Int32Array(n);
  let head = 0, tail = 0;
  const seed = (idx: number): void => { if (!closed[idx] && !exterior[idx]) { exterior[idx] = 1; queue[tail++] = idx; } };
  for (let x = 0; x < width; x += 1) { seed(x); seed((height - 1) * width + x); }
  for (let y = 1; y < height - 1; y += 1) { seed(y * width); seed(y * width + width - 1); }
  while (head < tail) {
    const idx = queue[head++]!, x = idx % width;
    if (x > 0) seed(idx - 1); if (x < width - 1) seed(idx + 1);
    if (idx >= width) seed(idx - width); if (idx < n - width) seed(idx + width);
  }
  const enclosedCount = n - tail;
  const coverage = enclosedCount / n;
  if (coverage < 0.01 || coverage > 0.85) return null;
  let minX = width, minY = height, maxX = -1, maxY = -1, borderHits = 0;
  const borderTotal = 2 * width + 2 * (height - 2);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (exterior[y * width + x]) continue;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (x === 0 || x === width - 1 || y === 0 || y === height - 1) borderHits += 1;
    }
  }
  const borderContact = borderHits / Math.max(1, borderTotal);
  if (borderContact > 0.12 || maxX < minX) return null;
  return {
    coverage,
    bbox: { x: minX / width, y: minY / height, width: (maxX - minX + 1) / width, height: (maxY - minY + 1) / height },
    borderContact,
  };
}

function enclosedAreaFromExterior(mask: Uint8Array, width: number, height: number): number {
  const n = width * height;
  const exterior = new Uint8Array(n), queue = new Int32Array(n);
  let head = 0, tail = 0;
  const seed = (i: number): void => {
    if (!mask[i] && !exterior[i]) {
      exterior[i] = 1;
      queue[tail++] = i;
    }
  };
  for (let x = 0; x < width; x += 1) { seed(x); seed((height - 1) * width + x); }
  for (let y = 1; y < height - 1; y += 1) { seed(y * width); seed(y * width + width - 1); }
  while (head < tail) {
    const i = queue[head++]!, x = i % width;
    if (x > 0) seed(i - 1);
    if (x < width - 1) seed(i + 1);
    if (i >= width) seed(i - width);
    if (i < n - width) seed(i + width);
  }
  return n - tail;
}

export function measureSourceEdgeContacts(alpha: ArrayLike<number>, size: Size, threshold = 128) {
  const { width: W, height: H } = size;
  if (W < 1 || H < 1) return { top: 0, bottom: 0, left: 0, right: 0 };
  let top = 0, bottom = 0, left = 0, right = 0;
  for (let x = 0; x < W; x += 1) {
    if (alpha[x]! >= threshold) top += 1;
    if (alpha[(H - 1) * W + x]! >= threshold) bottom += 1;
  }
  for (let y = 0; y < H; y += 1) {
    if (alpha[y * W]! >= threshold) left += 1;
    if (alpha[y * W + W - 1]! >= threshold) right += 1;
  }
  return { top: top / W, bottom: bottom / W, left: left / H, right: right / H };
}

export function measureMaxSourceEdgeContact(alpha: ArrayLike<number>, size: Size, threshold = 128): number {
  const { top, bottom, left, right } = measureSourceEdgeContacts(alpha, size, threshold);
  return Math.max(top, bottom, left, right);
}

function samePixel(a: Uint8Array, ap: number, b: Uint8Array, bp: number): boolean {
  return a[ap] === b[bp] && a[ap + 1] === b[bp + 1] && a[ap + 2] === b[bp + 2] && a[ap + 3] === b[bp + 3];
}

function verifyEncodedMark(
  decoded: QualifyEncodedProductInput['decoded'],
  format: QualifyEncodedProductInput['expectedFormat'],
  reference: EncodedMarkReference | null,
  canvasAlpha: Float32Array,
): { rgba: Uint8Array; checks: QualificationCheckResult[] } {
  const { rgba } = decoded;
  const limit = '0 pixels differ from the verified mark reference';
  const invalid = (detail: string): { rgba: Uint8Array; checks: QualificationCheckResult[] } => ({
    rgba, checks: [{ check: 'mark', passed: false, value: null, limit, detail }],
  });
  if (!reference) return invalid('could not verify the logo reference with the output codec settings');
  const { region: { x, y, width, height }, marked, unmarked, nativeChangedPixels, nativeInk } = reference;
  const pixels = width * height;
  const exact = format === 'png';
  const block = JPEG_MARK_DCT_BLOCK_PX;
  if (![x, y, width, height, nativeChangedPixels].every(Number.isSafeInteger)
    || x < 0 || y < 0 || width <= 0 || height <= 0 || nativeChangedPixels <= 0 || nativeChangedPixels > pixels
    || x + width > decoded.width || y + height > decoded.height
    || (exact && (width !== decoded.width || height !== decoded.height))
    || (!exact && (x % block !== 0 || y % block !== 0
      || (width % block !== 0 && x + width !== decoded.width)
      || (height % block !== 0 && y + height !== decoded.height)))
    || unmarked.length !== pixels * 4 || marked.length !== pixels * 4) {
    return invalid('invalid mark reference');
  }
  let clearanceFailed = false;
  if (!exact) {
    if (!nativeInk) return invalid('missing the authored logo coverage for the JPEG clearance check');
    const { raster, placement } = nativeInk;
    if (![placement.x, placement.y, placement.width, placement.height].every(Number.isSafeInteger)
      || placement.x < 0 || placement.y < 0 || placement.width <= 0 || placement.height <= 0
      || placement.x + placement.width > decoded.width || placement.y + placement.height > decoded.height
      || raster.width !== placement.width || raster.height !== placement.height
      || raster.data.length !== raster.width * raster.height * 4
      || !raster.data.some((value, index) => index % 4 === 3 && value > 0)) return invalid('invalid authored logo coverage');
    // Adjacent 4:4:4 DCT block origins are eight pixels apart. Even a sub-byte
    // ink sample in a product block fails the clearance check.
    clearanceFailed = markInkOverlapsProduct(raster, placement, decoded, (px, py) => canvasAlpha[py * decoded.width + px]! > 0,
      0, block);
  }
  const base = exact ? unmarked : rgba;
  let inspection = base;
  let mismatches = 0;
  let encodedSupport = exact ? nativeChangedPixels : 0;
  let productPixels = 0;
  let productChangedPixels = 0;
  let maxProductDelta = 0;
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const pixel = (y + row) * decoded.width + x + col;
      const p = pixel * 4;
      const q = (row * width + col) * 4;
      const protectedProduct = !exact && canvasAlpha[pixel]! > 0;
      // Quantization can spread ink within a block. A verified logo delta still cannot change product coverage.
      if (protectedProduct) {
        productPixels++;
        if (!samePixel(rgba, p, unmarked, q)) {
          productChangedPixels++;
          for (let channel = 0; channel < 4; channel++) {
            maxProductDelta = Math.max(maxProductDelta, Math.abs(rgba[p + channel]! - unmarked[q + channel]!));
          }
        }
      }
      if (!samePixel(rgba, p, marked, q)) {
        mismatches++;
        // Keep unexplained PNG pixels visible to the ordinary product and backdrop checks.
        if (exact) {
          if (inspection === base) inspection = new Uint8Array(base);
          inspection.set(rgba.subarray(p, p + 4), p);
        }
      } else if (!exact && !samePixel(marked, q, unmarked, q)) {
        encodedSupport++;
        // Leave product spill visible to the ordinary product checks even when the reference explains it.
        if (!protectedProduct) {
          if (inspection === base) inspection = new Uint8Array(base);
          inspection.set(unmarked.subarray(q, q + 4), p);
        }
      }
    }
  }
  const checks: QualificationCheckResult[] = [{
    check: 'mark', passed: mismatches === 0, value: mismatches, limit,
    detail: `native=${nativeChangedPixels},encoded=${encodedSupport},checked=${pixels},mismatched=${mismatches}`,
  }];
  if (!exact) checks.push({
    check: 'mark-product', passed: productChangedPixels === 0 && !clearanceFailed, value: productChangedPixels,
    limit: '0 protected pixels differ from the no-logo JPEG',
    detail: productChangedPixels > 0
      ? `branded JPEG differs from the no-logo encode at ${productChangedPixels} of ${productPixels} protected product pixels (maximum channel delta ${maxProductDelta})`
      : clearanceFailed ? 'logo ink shares an 8 × 8 JPEG block with the product'
        : `${productPixels} protected product pixels checked`,
  });
  return { rgba: inspection, checks };
}

/**
 * `percentileSorted` read from per-value counts: `counts[v]` is how many samples equal `v` (0..length-1) and `total`
 * is their sum. Same nearest-rank rule, so it equals `percentileSorted` over the sorted samples.
 */
export function percentileFromCounts(counts: ArrayLike<number>, total: number, q: number): number {
  if (total <= 0) return 0;
  const rank = Math.min(total - 1, Math.max(0, Math.ceil(q * total) - 1));
  let seen = 0;
  for (let value = 0; value < counts.length; value += 1) {
    seen += counts[value]!;
    if (seen > rank) return value;
  }
  return counts.length - 1;
}

/**
 * Growable Float64 samples sorted natively. Equal to a `(a, b) => a - b` sort for the values pushed here: none is NaN
 * and none is -0 (absolute values, `Math.hypot` and a CIEDE2000 square root of a positive-definite sum), the two
 * values where the typed-array order and the comparator order differ.
 */
class SampleBuffer {
  private values = new Float64Array(1024);
  length = 0;
  push(value: number): void {
    if (this.length === this.values.length) {
      const grown = new Float64Array(this.values.length * 2);
      grown.set(this.values);
      this.values = grown;
    }
    this.values[this.length] = value;
    this.length += 1;
  }
  sorted(): Float64Array {
    return this.values.subarray(0, this.length).sort();
  }
}

/**
 * Post-encoding qualification over the written JPEG/PNG bytes and re-decoded canvas pixels.
 * Only candidates passing every check are eligible for unattended release; failures hold with
 * the check name and measured number.
 */
export function qualifyEncodedProductImage(input: QualifyEncodedProductInput): ProductQualificationResult {
  const {
    encodedBytes,
    expectedFormat,
    decoded,
    expectedSize,
    backgroundRgb,
    targetFill,
    expectedSubjectCenterY = 0.5,
    canvasAlpha,
    segmentationStatus,
    segmentationReason = null,
    sourceBorderContact,
    sourceCutoutCoverage = null,
    sourceCutoutNormBbox = null,
    sourceEnvelope = null,
    sourceSize = null,
    hardwareAudit = null,
    patchMetrics = null,
    feasibility = null,
  } = input;

  const { width: W, height: H } = decoded;
  const N = W * H;
  const footprint = input.shadowFootprint ?? new Uint8Array(N);
  const checks: QualificationCheckResult[] = [];
  const sourceLongest = sourceSize && sourceSize.width > 0 && sourceSize.height > 0
    ? Math.max(sourceSize.width, sourceSize.height)
    : null;
  const outputLongest = Math.max(expectedSize.width, expectedSize.height);
  const enlargementRatio = sourceLongest !== null ? outputLongest / sourceLongest : null;
  const excessiveEnlargement = enlargementRatio !== null && (
    enlargementRatio > TIER_THRESHOLDS.zeroTolerance.cleanSourceHardEnlargement
    || (sourceLongest !== null
      && sourceLongest < TIER_THRESHOLDS.zeroTolerance.cleanSourceSmallLongestPx
      && enlargementRatio > TIER_THRESHOLDS.zeroTolerance.cleanSourceSmallEnlargement)
  );
  const isClassH = feasibility?.feasibilityClass === 'needs-clean-source' || excessiveEnlargement;

  // 1. Container & sRGB verification.
  const containerCheck = inspectEncodedContainerSrgb(encodedBytes, expectedFormat);
  checks.push({
    check: 'srgb',
    passed: containerCheck.ok,
    value: containerCheck.components,
    limit: '8-bit sRGB container',
    detail: containerCheck.reason,
  });

  // 2. Exact pixel dimensions.
  const sizeOk = W === expectedSize.width && H === expectedSize.height && canvasAlpha.length === N && decoded.rgba.length === N * 4;
  checks.push({
    check: 'size',
    passed: sizeOk,
    value: Math.max(W, H),
    limit: dimensionText(expectedSize.width, expectedSize.height),
    detail: dimensionText(W, H),
  });

  if (!sizeOk) {
    const reasons = checks.filter(c => !c.passed).map(c => `${c.check}:${c.detail}`);
    return {
      verdict: 'held',
      tierVerdicts: { marketplaceCard: 'held', strictNative: 'held' },
      feasibilityStatus: isClassH ? 'needs-clean-source' : 'review-touchup',
      strictNativeReasons: reasons,
      checks,
      reasons,
      metrics: {
        borderWithin1Fraction: 0,
        borderExactFraction: 0,
        borderP99ChannelError: 255,
        encodedToCutoutRatio: 0,
        cutoutToSourceRatio: null,
        cutoutSpanRatio: null,
        outerHaloP95Luma: 100,
        outerHaloP95Chroma: 100,
        edgeResidualP95: 100,
        fillLongest: 0,
        centreOffsetMax: 1,
        sourceBorderContact,
        outputBorderClippedPixels: 0,
        enlargementRatio,
      },
    };
  }

  const mark = input.markReference === undefined ? undefined : verifyEncodedMark(decoded, expectedFormat, input.markReference, canvasAlpha);
  if (mark) checks.push(...mark.checks);
  const rgba = mark?.rgba ?? decoded.rgba;

  // 3. Border-band background purity in the re-decoded output.
  const borderBand = Math.max(6, Math.round(Math.min(W, H) * 0.03));
  const anyAlpha = new Uint8Array(N);
  const thinMask = new Uint8Array(N);
  const halfMask = new Uint8Array(N);
  const coreMask = new Uint8Array(N);
  for (let i = 0; i < N; i += 1) {
    const a = canvasAlpha[i]!;
    if (a > 0.03) anyAlpha[i] = 1;
    if (a >= 0.12) thinMask[i] = 1;
    if (a >= 0.5) halfMask[i] = 1;
    if (a >= 0.95) coreMask[i] = 1;
  }
  // One any-alpha distance serves both the border band (within 2 px: squared distance <= 4, which is what
  // `dilate(anyAlpha, W, H, 2)` computed from the same transform) and the halo ring below.
  const distFromAny = squaredDistanceTransform(anyAlpha, W, H);

  let borderChecked = 0, borderWithin1 = 0, borderExact = 0;
  // Border errors are integers 0..255 when the backdrop is an 8-bit colour, so a count per value replaces the sort.
  const integerBackdrop = backgroundRgb.every(c => Number.isInteger(c) && c >= 0 && c <= 255);
  const borderErrorCounts = new Float64Array(256);
  const borderErrors = new SampleBuffer();
  let borderDeltaESum = 0;
  for (let y = 0; y < H; y += 1) {
    const inBorderY = y < borderBand || y >= H - borderBand;
    for (let x = 0; x < W; x += 1) {
      if (!inBorderY && x >= borderBand && x < W - borderBand) continue;
      const i = y * W + x;
      if (distFromAny[i]! <= 4 || footprint[i]) continue;
      const p = i * 4;
      const r = rgba[p]!, g = rgba[p + 1]!, b = rgba[p + 2]!;
      const chErr = Math.max(Math.abs(r - backgroundRgb[0]), Math.abs(g - backgroundRgb[1]), Math.abs(b - backgroundRgb[2]));
      borderChecked += 1;
      if (chErr === 0) borderExact += 1;
      if (chErr <= 1) borderWithin1 += 1;
      if (integerBackdrop) borderErrorCounts[chErr] += 1; else borderErrors.push(chErr);
      if (chErr > 0) {
        borderDeltaESum += deltaE2000Srgb8(r, g, b, backgroundRgb[0], backgroundRgb[1], backgroundRgb[2]);
      }
    }
  }
  const borderWithin1Fraction = borderChecked > 0 ? borderWithin1 / borderChecked : 0;
  const borderExactFraction = borderChecked > 0 ? borderExact / borderChecked : 0;
  const borderP99ChannelError = borderChecked <= 0 ? 255
    : integerBackdrop ? percentileFromCounts(borderErrorCounts, borderChecked, 0.99)
      : percentileSorted(borderErrors.sorted(), 0.99);
  const borderMeanDeltaE = borderChecked > 0 ? borderDeltaESum / borderChecked : 100;
  const bgPassed = borderChecked >= 64
    && borderWithin1Fraction >= 0.995
    && borderP99ChannelError <= 2
    && borderMeanDeltaE <= 0.5;
  checks.push({
    check: 'background',
    passed: bgPassed,
    value: Number(borderWithin1Fraction.toFixed(4)),
    limit: 'within-1 >= 0.995, p99 err <= 2, mean dE <= 0.5',
    detail: `within1=${borderWithin1Fraction.toFixed(4)},p99Err=${borderP99ChannelError},meanDE=${borderMeanDeltaE.toFixed(3)}`,
  });

  // 4. Matte & post-JPEG silhouette coverage sanity (catches both cutout shrinkage and bleached container walls).
  const expectedSilhouetteArea = Math.max(1, enclosedAreaFromExterior(thinMask, W, H));
  const visibleInk = new Uint8Array(N);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = y * W + x;
      if (footprint[i]) continue;
      const p = i * 4;
      const diff = Math.max(
        Math.abs(rgba[p]! - backgroundRgb[0]),
        Math.abs(rgba[p + 1]! - backgroundRgb[1]),
        Math.abs(rgba[p + 2]! - backgroundRgb[2]),
      );
      if (diff >= 2) visibleInk[i] = 1;
    }
  }
  const closeRadius = Math.max(2, Math.min(10, Math.round(Math.min(W, H) * 0.005)));
  const closedInk = erode(dilate(visibleInk, W, H, closeRadius), W, H, closeRadius);
  for (let x = 0; x < W; x += 1) {
    if (!visibleInk[x]) closedInk[x] = 0;
    const bot = (H - 1) * W + x;
    if (!visibleInk[bot]) closedInk[bot] = 0;
  }
  for (let y = 1; y < H - 1; y += 1) {
    const left = y * W, right = left + W - 1;
    if (!visibleInk[left]) closedInk[left] = 0;
    if (!visibleInk[right]) closedInk[right] = 0;
  }
  const decodedSilhouetteArea = enclosedAreaFromExterior(closedInk, W, H);
  const encodedToCutoutRatio = decodedSilhouetteArea / expectedSilhouetteArea;

  let cutoutToSourceRatio: number | null = null;
  let cutoutSpanRatio: number | null = null;
  if (sourceEnvelope && sourceEnvelope.coverage >= 0.01 && sourceCutoutCoverage !== null) {
    cutoutToSourceRatio = sourceCutoutCoverage / sourceEnvelope.coverage;
    if (sourceCutoutNormBbox) {
      const wRatio = sourceCutoutNormBbox.width / Math.max(1e-4, sourceEnvelope.bbox.width);
      const hRatio = sourceCutoutNormBbox.height / Math.max(1e-4, sourceEnvelope.bbox.height);
      cutoutSpanRatio = Math.min(wRatio, hRatio);
    }
  }

  const coveragePassed = encodedToCutoutRatio >= 0.9
    && (cutoutToSourceRatio === null || cutoutToSourceRatio >= 0.88)
    && (cutoutSpanRatio === null || cutoutSpanRatio >= 0.86);
  const worstCoverageRatio = Math.min(
    encodedToCutoutRatio,
    cutoutToSourceRatio ?? Infinity,
    cutoutSpanRatio ?? Infinity,
  );
  checks.push({
    check: 'coverage',
    passed: coveragePassed,
    value: Number(worstCoverageRatio.toFixed(4)),
    limit: 'encoded/cutout >= 0.90, cutout/source >= 0.88, span >= 0.86',
    detail: `encodedRatio=${encodedToCutoutRatio.toFixed(3)}`
      + (cutoutToSourceRatio !== null ? `,sourceRatio=${cutoutToSourceRatio.toFixed(3)}` : '')
      + (cutoutSpanRatio !== null ? `,spanRatio=${cutoutSpanRatio.toFixed(3)}` : ''),
  });

  // 5. Edge-band halo check (outer clear ring Lab luma/chroma + transition unmix residual).
  const distFromHalf = squaredDistanceTransform(halfMask, W, H);
  let hasCore = false;
  for (let i = 0; i < N && !hasCore; i += 1) hasCore = coreMask[i] === 1;
  const nearestCore = nearestSiteIndex(hasCore ? coreMask : halfMask, W, H, 16);
  const bgLab = srgb8ToLab(backgroundRgb[0], backgroundRgb[1], backgroundRgb[2]);
  const bgLin = [
    SRGB8_TO_LINEAR[backgroundRgb[0]]!,
    SRGB8_TO_LINEAR[backgroundRgb[1]]!,
    SRGB8_TO_LINEAR[backgroundRgb[2]]!,
  ] as const;

  const outerLumaDiffs = new SampleBuffer();
  const outerChromaDiffs = new SampleBuffer();
  const edgeResiduals = new SampleBuffer();

  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = y * W + x;
      if (footprint[i]) continue;
      const p = i * 4;
      const dAny = distFromAny[i]!;
      if (dAny >= 4 && dAny <= 36) {
        const lab = srgb8ToLab(rgba[p]!, rgba[p + 1]!, rgba[p + 2]!);
        outerLumaDiffs.push(Math.abs(lab.l - bgLab.l));
        outerChromaDiffs.push(Math.hypot(lab.a - bgLab.a, lab.b - bgLab.b));
      }
      const dHalf = distFromHalf[i]!;
      if (dHalf >= 1 && dHalf <= 25) {
        const cIdx = nearestCore[i]!;
        if (cIdx >= 0) {
          const a = canvasAlpha[i]!;
          const q = cIdx * 4;
          const predR = encodeLinear(a * SRGB8_TO_LINEAR[rgba[q]!]! + (1 - a) * bgLin[0]);
          const predG = encodeLinear(a * SRGB8_TO_LINEAR[rgba[q + 1]!]! + (1 - a) * bgLin[1]);
          const predB = encodeLinear(a * SRGB8_TO_LINEAR[rgba[q + 2]!]! + (1 - a) * bgLin[2]);
          edgeResiduals.push(deltaE2000Srgb8(rgba[p]!, rgba[p + 1]!, rgba[p + 2]!, predR, predG, predB));
        }
      }
    }
  }
  const outerHaloP95Luma = outerLumaDiffs.length > 0 ? percentileSorted(outerLumaDiffs.sorted(), 0.95) : 0;
  const outerHaloP95Chroma = outerChromaDiffs.length > 0 ? percentileSorted(outerChromaDiffs.sorted(), 0.95) : 0;
  const edgeResidualP95 = edgeResiduals.length > 0 ? percentileSorted(edgeResiduals.sorted(), 0.95) : 0;
  const haloPassed = outerHaloP95Luma <= TIER_THRESHOLDS.marketplaceCard.outerHaloP95Luma
    && outerHaloP95Chroma <= TIER_THRESHOLDS.marketplaceCard.outerHaloP95Chroma
    && edgeResidualP95 <= TIER_THRESHOLDS.marketplaceCard.edgeResidualP95;
  checks.push({
    check: 'halo',
    passed: haloPassed,
    value: Number(Math.max(outerHaloP95Luma, outerHaloP95Chroma, edgeResidualP95).toFixed(3)),
    limit: `outerLumaP95 <= ${TIER_THRESHOLDS.marketplaceCard.outerHaloP95Luma}, outerChromaP95 <= ${TIER_THRESHOLDS.marketplaceCard.outerHaloP95Chroma}, edgeResidualP95 <= ${TIER_THRESHOLDS.marketplaceCard.edgeResidualP95}`,
    detail: `outerLumaP95=${outerHaloP95Luma.toFixed(2)},outerChromaP95=${outerHaloP95Chroma.toFixed(2)},residualP95=${edgeResidualP95.toFixed(2)}`,
  });

  // 6. Whole-product framing and non-cropping.
  // A plain loop: a mapping `Uint8Array.from` costs a callback per pixel.
  const u8Alpha = new Uint8Array(N);
  for (let i = 0; i < N; i += 1) u8Alpha[i] = Math.round(Math.max(0, Math.min(1, canvasAlpha[i]!)) * 255);
  const bbox = wholeProductBounds(u8Alpha, { width: W, height: H });
  const fillLongest = bbox ? Math.max(bbox.width / W, bbox.height / H) : 0;
  const centreOffsetMax = bbox
    ? Math.max(Math.abs((bbox.x + bbox.width / 2) / W - 0.5), Math.abs((bbox.y + bbox.height / 2) / H - expectedSubjectCenterY))
    : 1;
  const expected = input.expectedFramingBox;
  const framingError = expected && bbox ? Math.max(
    Math.abs(bbox.x - expected.left) / W,
    Math.abs(bbox.x + bbox.width - expected.right) / W,
    Math.abs(bbox.y - expected.top) / H,
    Math.abs(bbox.y + bbox.height - expected.bottom) / H,
  ) : null;
  let outputBorderClippedPixels = 0;
  for (let x = 0; x < W; x += 1) {
    if (thinMask[x]) outputBorderClippedPixels += 1;
    if (thinMask[(H - 1) * W + x]) outputBorderClippedPixels += 1;
  }
  for (let y = 1; y < H - 1; y += 1) {
    if (thinMask[y * W]) outputBorderClippedPixels += 1;
    if (thinMask[y * W + W - 1]) outputBorderClippedPixels += 1;
  }

  const framingPassed = segmentationStatus === 'ok'
    && sourceBorderContact <= 0.025
    && outputBorderClippedPixels === 0
    && bbox !== null
    && (framingError === null ? Math.abs(fillLongest - targetFill) <= 0.035 && centreOffsetMax <= 0.025 : framingError <= 0.025);
  const framingDetailParts: string[] = [];
  if (segmentationStatus !== 'ok') {
    framingDetailParts.push(`segmentation=${segmentationReason ?? 'uncertain'}`);
  }
  framingDetailParts.push(
    `fill=${fillLongest.toFixed(3)}`,
    `centreOffset=${centreOffsetMax.toFixed(3)}`,
    `sourceBorder=${sourceBorderContact.toFixed(3)}`,
    `outputClipped=${outputBorderClippedPixels}`,
  );
  if (framingError !== null) framingDetailParts.push(`approvedBoundsError=${framingError.toFixed(3)}`);
  checks.push({
    check: 'framing',
    passed: framingPassed,
    value: Number(fillLongest.toFixed(4)),
    limit: expected ? 'segmentation=ok, approvedBoundsError<=0.025, sourceBorder<=0.025, outputClipped=0'
      : `segmentation=ok, fill=${targetFill.toFixed(3)}+-0.035, centre<=0.025${expectedSubjectCenterY !== 0.5 ? ` (target Y=${expectedSubjectCenterY.toFixed(3)})` : ''}, sourceBorder<=0.025, outputClipped=0`,
    detail: framingDetailParts.join(','),
  });

  // 7. Scale enlargement ceiling (when native source dimensions are bound).
  const strictNativeExtraReasons: string[] = [];
  if (enlargementRatio !== null) {
    const marketplaceEnlargementOk = !excessiveEnlargement && enlargementRatio <= TIER_THRESHOLDS.marketplaceCard.enlargementMax;
    checks.push({
      check: 'enlargement',
      passed: marketplaceEnlargementOk,
      value: Number(enlargementRatio.toFixed(3)),
      limit: `<= ${TIER_THRESHOLDS.marketplaceCard.enlargementMax.toFixed(2)}x (strictNative <= ${TIER_THRESHOLDS.strictNative.enlargementMax.toFixed(2)}x)`,
      detail: `ratio=${enlargementRatio.toFixed(2)}x,sourceLongest=${sourceLongest}px,outputLongest=${outputLongest}px${excessiveEnlargement ? ',needs-clean-source' : ''}`,
    });
    if (enlargementRatio > TIER_THRESHOLDS.strictNative.enlargementMax) {
      strictNativeExtraReasons.push(`enlargement(ratio=${enlargementRatio.toFixed(2)}x>${TIER_THRESHOLDS.strictNative.enlargementMax.toFixed(2)}x)`);
    }
  }

  // 8. Class H clean-source feasibility hold (zero-tolerance: never auto-released in any tier).
  if (feasibility?.feasibilityClass === 'needs-clean-source') {
    const code = feasibility.reasonCode?.trim() || 'needs-clean-source';
    checks.push({
      check: 'feasibility',
      passed: false,
      value: null,
      limit: 'feasibilityClass != needs-clean-source',
      detail: `needs-clean-source:${code}`,
    });
  }

  // 9. SKU hardware & label integrity invariant (zero-tolerance across all tiers).
  if (hardwareAudit) {
    const invented = hardwareAudit.inventedHardwareCount ?? 0;
    const duplicated = hardwareAudit.duplicatedHardwareCount ?? 0;
    const erased = hardwareAudit.erasedHardwareCount ?? 0;
    const latticeMissing = hardwareAudit.latticeMissingCount ?? 0;
    const violationCount = invented + duplicated + erased + latticeMissing;
    const hardwarePassed = hardwareAudit.admitted && violationCount === 0;
    const detailParts = [
      `admitted=${String(hardwareAudit.admitted)}`,
      `invented=${invented}`,
      `duplicated=${duplicated}`,
      `erased=${erased}`,
      `latticeMissing=${latticeMissing}`,
    ];
    if (hardwareAudit.reason) detailParts.push(`reason=${hardwareAudit.reason}`);
    checks.push({
      check: 'hardware',
      passed: hardwarePassed,
      value: violationCount,
      limit: 'admitted=true, invented=0, duplicated=0, erased=0, latticeMissing=0',
      detail: detailParts.join(','),
    });
  }

  // 10. Edit-region plausibility and write-scope checks (marketplace-card vs strict-native bars).
  if (patchMetrics) {
    const cardFailures: string[] = [];
    const writeOutside = patchMetrics.outsideAuthorizedMaxDelta ?? 0;
    const writeProtected = patchMetrics.protectedMaxDelta ?? 0;
    const writeAlpha = patchMetrics.alphaMaxDelta ?? 0;
    if (writeOutside > 0) cardFailures.push(`outsideDelta=${writeOutside}`);
    if (writeProtected > 0) cardFailures.push(`protectedDelta=${writeProtected}`);
    if (writeAlpha > 0) cardFailures.push(`alphaDelta=${writeAlpha}`);

    if (patchMetrics.residualGhostPixels != null && patchMetrics.residualGhostPixels > TIER_THRESHOLDS.zeroTolerance.residualGhostPixelsMax) {
      cardFailures.push(`ghostPx=${patchMetrics.residualGhostPixels}`);
    }
    if (patchMetrics.readableGhostClusters != null && patchMetrics.readableGhostClusters > 0) {
      cardFailures.push(`ghostClusters=${patchMetrics.readableGhostClusters}`);
    }
    if (patchMetrics.footprintCorrelation != null && Math.abs(patchMetrics.footprintCorrelation) >= TIER_THRESHOLDS.zeroTolerance.footprintCorrelationMax) {
      cardFailures.push(`footprintCorr=${patchMetrics.footprintCorrelation.toFixed(3)}`);
    }

    if (patchMetrics.seamStepP90 != null) {
      if (patchMetrics.seamStepP90 > TIER_THRESHOLDS.marketplaceCard.seamStepP90) {
        cardFailures.push(`seamP90=${patchMetrics.seamStepP90.toFixed(2)}`);
      }
      if (patchMetrics.seamStepP90 > TIER_THRESHOLDS.strictNative.seamStepP90) {
        strictNativeExtraReasons.push(`patch(seamP90=${patchMetrics.seamStepP90.toFixed(2)}>${TIER_THRESHOLDS.strictNative.seamStepP90.toFixed(1)})`);
      }
    }
    if (patchMetrics.seamStepP95 != null) {
      if (patchMetrics.seamStepP95 > TIER_THRESHOLDS.marketplaceCard.seamStepP95) {
        cardFailures.push(`seamP95=${patchMetrics.seamStepP95.toFixed(2)}`);
      }
      if (patchMetrics.seamStepP95 > TIER_THRESHOLDS.strictNative.seamStepP95) {
        strictNativeExtraReasons.push(`patch(seamP95=${patchMetrics.seamStepP95.toFixed(2)}>${TIER_THRESHOLDS.strictNative.seamStepP95.toFixed(1)})`);
      }
    }
    if (patchMetrics.oldOnlyDeltaE00P90 != null && patchMetrics.oldOnlyDeltaE00P90 > TIER_THRESHOLDS.marketplaceCard.oldOnlyDeltaE00P90) {
      cardFailures.push(`oldOnlyDE90=${patchMetrics.oldOnlyDeltaE00P90.toFixed(2)}`);
    }
    const strictOldOnlyDe = patchMetrics.oldOnlyDeltaE00P95 ?? patchMetrics.oldOnlyDeltaE00P90;
    if (strictOldOnlyDe != null && strictOldOnlyDe > TIER_THRESHOLDS.strictNative.oldOnlyDeltaE00P95) {
      strictNativeExtraReasons.push(`patch(oldOnlyDE=${strictOldOnlyDe.toFixed(2)}>${TIER_THRESHOLDS.strictNative.oldOnlyDeltaE00P95.toFixed(1)})`);
    }
    if (patchMetrics.grainRatioError != null) {
      if (patchMetrics.grainRatioError > TIER_THRESHOLDS.marketplaceCard.grainRatioError) {
        cardFailures.push(`grainErr=${patchMetrics.grainRatioError.toFixed(3)}`);
      }
      if (patchMetrics.grainRatioError > TIER_THRESHOLDS.strictNative.grainRatioError) {
        strictNativeExtraReasons.push(`patch(grainErr=${patchMetrics.grainRatioError.toFixed(3)}>${TIER_THRESHOLDS.strictNative.grainRatioError.toFixed(2)})`);
      }
    }
    if (patchMetrics.subjectDeltaE00P95 != null) {
      if (patchMetrics.subjectDeltaE00P95 > TIER_THRESHOLDS.marketplaceCard.subjectDeltaE00P95) {
        cardFailures.push(`subjectDE95=${patchMetrics.subjectDeltaE00P95.toFixed(2)}`);
      }
      if (patchMetrics.subjectDeltaE00P95 > TIER_THRESHOLDS.strictNative.subjectDeltaE00P95) {
        strictNativeExtraReasons.push(`patch(subjectDE95=${patchMetrics.subjectDeltaE00P95.toFixed(2)}>${TIER_THRESHOLDS.strictNative.subjectDeltaE00P95.toFixed(1)})`);
      }
    }
    if (patchMetrics.subjectCornerPxError != null) {
      if (patchMetrics.subjectCornerPxError > TIER_THRESHOLDS.marketplaceCard.subjectCornerPxError) {
        cardFailures.push(`cornerPx=${patchMetrics.subjectCornerPxError.toFixed(2)}`);
      }
      if (patchMetrics.subjectCornerPxError > TIER_THRESHOLDS.strictNative.subjectCornerPxError) {
        strictNativeExtraReasons.push(`patch(cornerPx=${patchMetrics.subjectCornerPxError.toFixed(2)}>${TIER_THRESHOLDS.strictNative.subjectCornerPxError.toFixed(1)})`);
      }
    }

    checks.push({
      check: 'patch',
      passed: cardFailures.length === 0,
      value: cardFailures.length,
      limit: 'outside=0, protected=0, alpha=0, ghostPx<=25, |r|<0.25, seamP90<=3.5, oldOnlyDE90<=4.0, grainErr<=0.35',
      detail: cardFailures.length === 0 ? 'ok' : cardFailures.join(','),
    });
  }

  // Strict-native perceptual tolerances on halo and border purity.
  if (
    outerHaloP95Luma > TIER_THRESHOLDS.strictNative.outerHaloP95Luma
    || outerHaloP95Chroma > TIER_THRESHOLDS.strictNative.outerHaloP95Chroma
    || edgeResidualP95 > TIER_THRESHOLDS.strictNative.edgeResidualP95
  ) {
    strictNativeExtraReasons.push(
      `halo(outerLumaP95=${outerHaloP95Luma.toFixed(2)},outerChromaP95=${outerHaloP95Chroma.toFixed(2)},residualP95=${edgeResidualP95.toFixed(2)})`,
    );
  }
  if (borderP99ChannelError > TIER_THRESHOLDS.strictNative.borderP99ChannelError) {
    strictNativeExtraReasons.push(`background(p99Err=${borderP99ChannelError}>${TIER_THRESHOLDS.strictNative.borderP99ChannelError})`);
  }

  const reasons = checks.filter(c => !c.passed).map(c => `${c.check}(${c.detail})`);
  const marketplaceCard: QualificationVerdict = reasons.length === 0 && !isClassH ? 'pass' : 'held';
  const strictNativeReasons = [...reasons, ...strictNativeExtraReasons];
  const strictNative: QualificationVerdict = marketplaceCard === 'pass' && strictNativeExtraReasons.length === 0 ? 'pass' : 'held';
  const feasibilityStatus: FeasibilityStatus = isClassH
    ? 'needs-clean-source'
    : marketplaceCard === 'pass'
      ? 'auto-ready'
      : 'review-touchup';

  return {
    verdict: marketplaceCard,
    tierVerdicts: { marketplaceCard, strictNative },
    feasibilityStatus,
    strictNativeReasons,
    checks,
    reasons,
    metrics: {
      borderWithin1Fraction,
      borderExactFraction,
      borderP99ChannelError,
      encodedToCutoutRatio,
      cutoutToSourceRatio,
      cutoutSpanRatio,
      outerHaloP95Luma,
      outerHaloP95Chroma,
      edgeResidualP95,
      fillLongest,
      centreOffsetMax,
      sourceBorderContact,
      outputBorderClippedPixels,
      enlargementRatio,
    },
  };
}
