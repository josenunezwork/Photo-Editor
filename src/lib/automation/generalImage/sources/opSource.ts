import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { applyOperationsPreviewRgba } from '@/lib/automation/generalImage/methodLocalOperations';
import { renderLocalCutout, renderLocalMaskedTone, type CutoutSkill } from '@/lib/automation/generalImage/operationDeviceSkill';
import { repairGeneralImageCorner, replaceCornerInCrop, type GeneralImageCornerRepair } from '@/lib/automation/generalImage/operationRaster';
import { repairCompressionArtefacts, repairCompressionOnNativeGrid } from '@/lib/automation/generalImage/compressionRepair';
import { solveSpecularGlare } from '@/lib/automation/generalImage/glareRepair';
import { harmonizeAppearance, type HarmonizeMode } from '@/lib/automation/generalImage/harmonizeAppearance';
import { fitBrandMarkToSlot } from '@/lib/automation/generalImage/logoPlacement';
import { BRAND_MARK_ASPECT_MISMATCH_COPY } from '@/lib/automation/generalImage/logoPlacementCopy';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { OperationCorner } from '@/lib/automation/generalImage/operationRegistry';
import { executeLocalPhotoFrame, LOCAL_FRAME_REFUSALS, type LocalFrameRefusalCode } from '@/lib/automation/generalImage/localFrameRunner';
import { localMethodWorkingSource } from '@/lib/automation/generalImage/methodLocalSubject';
import { resolveBackgroundColourName } from '@/lib/selection/subjectBackgroundColours';
import type { MatteGrid, PartAtlas, PartAtlasPartMeta, PixelRect, Rgb, RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { fillMatchRing } from './fillSource';
import { SourceUnavailableError, type SourceExecutionContext, type SourcePlugin } from './types';

function readRecord(value: unknown): Readonly<Record<string, unknown>> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Readonly<Record<string, unknown>>
    : {};
}

function readNumber(rec: Readonly<Record<string, unknown>>, key: string, fallback: number): number {
  const v = rec[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function readRgb(rec: Readonly<Record<string, unknown>>): Rgb | null {
  if (Array.isArray(rec.targetRgb) && rec.targetRgb.length === 3
    && rec.targetRgb.every(v => typeof v === 'number' && Number.isFinite(v))) {
    return [Math.round(rec.targetRgb[0]!), Math.round(rec.targetRgb[1]!), Math.round(rec.targetRgb[2]!)] as const;
  }
  if (typeof rec.red === 'number' && typeof rec.green === 'number' && typeof rec.blue === 'number') {
    return [Math.round(rec.red), Math.round(rec.green), Math.round(rec.blue)] as const;
  }
  return null;
}

function isCorner(value: unknown): value is OperationCorner {
  return value === 'top-left' || value === 'top-right' || value === 'bottom-left' || value === 'bottom-right';
}

function ringColorSpan(rgbCrop: RgbCrop, alpha: Uint8Array, ring: Uint8Array): number {
  const rs: number[] = [], gs: number[] = [], bs: number[] = [];
  for (let i = 0; i < ring.length; i++) {
    if (ring[i]! < 128 || alpha[i]! > 0) continue;
    const o = i * 4;
    if (rgbCrop.data[o + 3]! !== 255) continue;
    rs.push(rgbCrop.data[o]!);
    gs.push(rgbCrop.data[o + 1]!);
    bs.push(rgbCrop.data[o + 2]!);
  }
  if (rs.length < 16) return 255;
  rs.sort((a, b) => a - b);
  gs.sort((a, b) => a - b);
  bs.sort((a, b) => a - b);
  const p05 = Math.floor(rs.length * 0.05);
  const p95 = Math.min(rs.length - 1, Math.floor(rs.length * 0.95));
  return Math.max(rs[p95]! - rs[p05]!, gs[p95]! - gs[p05]!, bs[p95]! - bs[p05]!);
}

/**
 * Wraps each existing typed operation (`GENERAL_IMAGE_OPERATIONS`) as a `Source` plug-in
 * so today's deterministic device and worker executors run unchanged with byte parity.
 */
export const opSourcePlugin: SourcePlugin = Object.freeze({
  id: 'builtin:op',
  canHandle(source: Source): boolean {
    return 'op' in source;
  },
  async execute(source: Source, rgbCrop: RgbCrop, alpha: Uint8Array, ring: Uint8Array, ctx: SourceExecutionContext) {
    if (!('op' in source)) throw new TypeError('opSourcePlugin received a non-op Source.');
    const params = readRecord(source.params);
    const { width, height, roi } = rgbCrop;

    switch (source.op) {
      case 'replace-logo': {
        const scene = ctx.sceneModel;
        const mark = isCorner(params.corner) && scene?.getCornerRepair(params.corner)?.mark;
        const asset = scene?.getReplacementLogo();
        const data = asset && decodeGeneralImagePixels(asset);
        const photo = ctx.fullPhoto ?? scene?.source;
        if (asset && mark && fitBrandMarkToSlot(asset, mark.corners).kind === 'aspect-mismatch') {
          throw new SourceUnavailableError('op:replace-logo', BRAND_MARK_ASPECT_MISMATCH_COPY);
        }
        const replaced = photo && asset && data && mark && replaceCornerInCrop(photo, rgbCrop, alpha, { ...asset, data }, mark);
        if (replaced) return replaced;
        throw new SourceUnavailableError('op:replace-logo', 'Replacement logo or corner repair facts are unavailable.');
      }

      case 'remove-corner-mark': {
        const corner = isCorner(params.corner) ? params.corner : null;
        const sceneRepair = corner ? ctx.sceneModel?.getCornerRepair(corner) ?? null : null;
        if (sceneRepair) {
          // Translate full-frame repair box into rgbCrop coordinates so repairGeneralImageCorner
          // runs on the exact same pixels and produces byte-identical output.
          const scaleX = (ctx.sceneModel?.source.width ?? width) / sceneRepair.grid.width;
          const scaleY = (ctx.sceneModel?.source.height ?? height) / sceneRepair.grid.height;
          const boxX = Math.floor(sceneRepair.box.x * scaleX) - roi.x;
          const boxY = Math.floor(sceneRepair.box.y * scaleY) - roi.y;
          const boxW = Math.ceil((sceneRepair.box.x + sceneRepair.box.width) * scaleX) - Math.floor(sceneRepair.box.x * scaleX);
          const boxH = Math.ceil((sceneRepair.box.y + sceneRepair.box.height) * scaleY) - Math.floor(sceneRepair.box.y * scaleY);
          const localRepair: GeneralImageCornerRepair = {
            grid: { width, height },
            box: {
              x: Math.max(0, boxX),
              y: Math.max(0, boxY),
              width: Math.min(width - Math.max(0, boxX), boxW),
              height: Math.min(height - Math.max(0, boxY), boxH),
            },
            background: sceneRepair.background,
            replacement: null,
          };
          const repaired = repairGeneralImageCorner({ width, height, data: rgbCrop.data }, localRepair);
          if (repaired) return { width, height, roi: { ...roi }, data: repaired.data };
        }
        return fillMatchRing(rgbCrop, alpha, ring);
      }

      case 'masked-tone': {
        const exposureMilliEv = readNumber(params, 'exposureMilliEv', 0);
        const rendered = renderLocalMaskedTone({ width, height, data: rgbCrop.data }, alpha, { width, height }, exposureMilliEv);
        return { width, height, roi: { ...roi }, data: rendered.data };
      }

      case 'adjust-tone-colour': {
        const exposureMilliEv = Math.round(readNumber(params, 'exposureMilliEv', 0));
        const temperaturePermille = Math.round(readNumber(params, 'temperaturePermille', 0));
        const tintPermille = Math.round(readNumber(params, 'tintPermille', 0));
        const saturationPermille = Math.round(readNumber(params, 'saturationPermille', 0));
        const ops: CreativeAssignmentOperationValueV1[] = [];
        if (exposureMilliEv !== 0) ops.push({ kind: 'exposure', exposureMilliEv });
        if (temperaturePermille !== 0 || tintPermille !== 0) {
          ops.push({ kind: 'temperature', temperaturePermille, tintPermille });
        }
        if (saturationPermille !== 0) {
          ops.push({ kind: 'vibrance', saturationPermille, vibrancePermille: 0 });
        }
        const out = applyOperationsPreviewRgba(rgbCrop.data, width, height, ops);
        return { width, height, roi: { ...roi }, data: out };
      }

      case 'replace-background':
      case 'cutout-background':
        return renderBackgroundLayerSource(source, rgbCrop, alpha, ctx.catalogueRevision);

      case 'recolor-surface': {
        const targetRgb = readRgb(params);
        if (!targetRgb) throw new TypeError('op:recolor-surface requires red, green, blue or targetRgb.');
        if (!ctx.runWorkerRecolor) {
          throw new SourceUnavailableError('op:recolor-surface', 'Paired local worker recolor solver is unavailable.');
        }
        const protect = params.protect instanceof Uint8Array ? params.protect : null;
        return ctx.runWorkerRecolor({
          rgbCrop,
          alpha,
          targetRgb,
          protect,
          strength: readNumber(params, 'strength', 1),
          featherPx: readNumber(params, 'featherPx', 1),
          protectHardware: params.protectHardware !== false,
          unmixEdges: params.unmixEdges !== false,
        });
      }

      case 'remove-mark': {
        let target = alpha;
        let surround = ring;
        let unmasked = 0;
        for (let i = 0; i < alpha.length && unmasked < 32; i++) {
          if (alpha[i] === 0 && rgbCrop.data[i * 4 + 3]! >= 240) unmasked++;
        }
        if (unmasked < 32) {
          const size = ctx.fullPhoto ?? { width: roi.x + width, height: roi.y + height };
          const box = ['left', 'top', 'right', 'bottom'].map(key => readNumber(params, key, -1));
          const [left, top, right, bottom] = box as [number, number, number, number];
          if (box.every(value => value >= 0 && value <= 10000) && left < right && top < bottom) {
            const x0 = Math.floor(left * size.width / 10000) - roi.x;
            const y0 = Math.floor(top * size.height / 10000) - roi.y;
            const x1 = Math.ceil(right * size.width / 10000) - roi.x;
            const y1 = Math.ceil(bottom * size.height / 10000) - roi.y;
            if (x0 > 0 || y0 > 0 || x1 < width || y1 < height) {
              // Legacy replays can supply a box inside an otherwise fully masked crop.
              const clipped = new Uint8Array(alpha.length);
              for (let y = Math.max(0, y0); y < Math.min(height, y1); y++) {
                const first = y * width + Math.max(0, x0);
                const last = y * width + Math.min(width, x1);
                if (last > first) clipped.set(alpha.subarray(first, last), first);
              }
              if (!clipped.some(value => value > 0)) {
                throw new SourceUnavailableError('op:remove-mark', 'The mark box does not overlap its target.');
              }
              target = clipped;
              surround = computeRing(target, width, height, 12);
            }
          }
        }
        if (ringColorSpan(rgbCrop, target, surround) <= 12) {
          return fillMatchRing(rgbCrop, target, surround);
        }
        if (ctx.runWorkerMarkRemoval) {
          return ctx.runWorkerMarkRemoval({
            rgbCrop,
            alpha: target,
            ring: surround,
            inpaintQualified: params.inpaintQualified !== false,
            ventGuard: params.ventGuard === true,
            // Set by compete.ts only when the same competition runs a separate inpaint:lama candidate.
            ...(params.lamaCompetes === true ? { lamaCompetes: true } : {}),
          });
        }
        throw new SourceUnavailableError('op:remove-mark', 'Paired local worker mark-removal solver is unavailable for textured regions.');
      }

      case 'ground-composite': {
        if (!ctx.runWorkerGroundComposite) {
          throw new SourceUnavailableError('op:ground-composite', 'Paired local worker composite-grounding solver is unavailable.');
        }
        return ctx.runWorkerGroundComposite({ rgbCrop, alpha, params: source.params });
      }

      case 'upscale': {
        if (!ctx.runUpscale) {
          throw new SourceUnavailableError('op:upscale', 'Upscale executor is unavailable.');
        }
        return ctx.runUpscale(rgbCrop, source.params);
      }

      case 'frame':
      case 'straighten':
        throw new SourceUnavailableError(`op:${source.op}`, `${source.op} is a geometry ReframeSpec executed by the program runner, not a pixel patch Source.`);
      case 'studio-shadow':
        throw new SourceUnavailableError('op:studio-shadow', 'A studio shadow needs the product matte from the layer program.');
      case 'match-reference-look':
        throw new SourceUnavailableError('op:match-reference-look', 'Reference matching needs the editable adjustment runner.');
      case 'repair-compression': {
        // A downscaled preview has lost the 8×8 grid: measure and repair the native pixels, then show that change.
        if (ctx.readNativeRoi && ctx.nativeSize && ctx.fullPhoto) {
          const native = await repairCompressionOnNativeGrid(rgbCrop, alpha, ctx.fullPhoto, ctx.nativeSize, ctx.readNativeRoi);
          if (native) return native;
        }
        // The block grid is measured in crop coordinates, so any crop offset keeps its own phase.
        const repaired = repairCompressionArtefacts({ width, height, data: rgbCrop.data });
        return { width, height, roi: { ...roi }, data: repaired.data };
      }
      case 'repair-glare': {
        // The compositor reads the same solve (keyed by this crop) to replay the veil on native pixels at Keep.
        const repaired = solveSpecularGlare(rgbCrop);
        return { width, height, roi: { ...roi }, data: repaired.data.slice() };
      }
      case 'harmonize-appearance':
        return harmonizeLayerSource(params, rgbCrop, alpha, ctx.fullPhoto);
    }
  },
});

/** Scene context read around the matte's tight crop, in working pixels: the solver's 16 px ring plus its 2 px rim. */
export const HARMONIZE_CONTEXT_PX = 24;
/** Share of edited pixels the CIEDE2000 cap may clamp before the layer counts as a repaint rather than a relight. */
export const HARMONIZE_MAX_CLAMPED_SHARE = 0.02;

/**
 * `op:harmonize-appearance`: matches the matte's exposure, contrast and cast to the scene ring around it. The crop is
 * the matte's tight box, so the ring is read from the stage raster around it when that raster is this crop's grid.
 * Pixels the matte leaves out but encloses (a protected label or handle) are neither edited nor read as scene.
 */
export function harmonizeLayerSource(
  params: Readonly<Record<string, unknown>>,
  rgbCrop: RgbCrop,
  alpha: Uint8Array,
  stage?: Readonly<{ width: number; height: number; data: Uint8Array }>,
): RgbCrop {
  const { width, height, roi } = rgbCrop;
  const mode: HarmonizeMode = params.mode === 'directional-relight' ? 'directional-relight' : 'wb-and-tone';
  const strength = Math.min(1, Math.max(0.1, readNumber(params, 'strength', 0.75)));
  // The stage raster is the current working raster on this crop's grid; use it only when it holds these exact crop bytes.
  let window = { x: 0, y: 0, width, height };
  let pixels: Uint8Array = rgbCrop.data;
  if (stage && roi.x >= 0 && roi.y >= 0 && roi.x + width <= stage.width && roi.y + height <= stage.height
    && stage.data.length === stage.width * stage.height * 4) {
    let same = true;
    for (let y = 0; y < height && same; y++) {
      const row = ((roi.y + y) * stage.width + roi.x) * 4;
      for (let i = 0; i < width * 4; i++) {
        if (stage.data[row + i] !== rgbCrop.data[y * width * 4 + i]) { same = false; break; }
      }
    }
    if (same) {
      const x0 = Math.max(0, roi.x - HARMONIZE_CONTEXT_PX);
      const y0 = Math.max(0, roi.y - HARMONIZE_CONTEXT_PX);
      const x1 = Math.min(stage.width, roi.x + width + HARMONIZE_CONTEXT_PX);
      const y1 = Math.min(stage.height, roi.y + height + HARMONIZE_CONTEXT_PX);
      window = { x: roi.x - x0, y: roi.y - y0, width: x1 - x0, height: y1 - y0 };
      pixels = new Uint8Array(window.width * window.height * 4);
      for (let y = 0; y < window.height; y++) {
        const start = ((y0 + y) * stage.width + x0) * 4;
        pixels.set(stage.data.subarray(start, start + window.width * 4), y * window.width * 4);
      }
    }
  }
  const count = window.width * window.height;
  const subject = new Uint8Array(count);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (alpha[y * width + x]! >= 128) subject[(window.y + y) * window.width + window.x + x] = 255;
    }
  }
  // Non-subject pixels that cannot reach the window edge are enclosed by the matte: protected parts inside the object.
  const open = new Uint8Array(count);
  const stack: number[] = [];
  for (let p = 0; p < count; p++) {
    const x = p % window.width;
    const y = (p - x) / window.width;
    if ((x === 0 || y === 0 || x === window.width - 1 || y === window.height - 1) && !subject[p]) { open[p] = 1; stack.push(p); }
  }
  while (stack.length) {
    const p = stack.pop()!;
    const x = p % window.width;
    for (const q of [x > 0 ? p - 1 : -1, x < window.width - 1 ? p + 1 : -1, p - window.width, p + window.width]) {
      if (q < 0 || q >= count || open[q] || subject[q]) continue;
      open[q] = 1;
      stack.push(q);
    }
  }
  let enclosed = false;
  const protect = new Uint8Array(count);
  for (let p = 0; p < count; p++) {
    if (subject[p] || open[p]) continue;
    protect[p] = 255;
    subject[p] = 255;
    enclosed = true;
  }
  let result;
  try {
    result = harmonizeAppearance({ width: window.width, height: window.height, rgba: pixels, subject,
      ...(enclosed ? { protect } : {}), mode, strength });
  } catch (error) {
    if (error instanceof RangeError) throw new SourceUnavailableError('op:harmonize-appearance', error.message);
    throw error;
  }
  if (!result.ok) throw new SourceUnavailableError('op:harmonize-appearance', `No scene lighting to match: ${result.reason}.`);
  if (result.measurements.clampedPct > HARMONIZE_MAX_CLAMPED_SHARE) {
    throw new SourceUnavailableError('op:harmonize-appearance',
      'Matching the scene would change the object’s own colours too much; adjust its tone directly instead.');
  }
  const data = rgbCrop.data.slice();
  if (!result.params.identity) {
    for (let y = 0; y < height; y++) {
      const start = ((window.y + y) * window.width + window.x) * 4;
      data.set(result.rgba.subarray(start, start + width * 4), y * width * 4);
    }
  }
  return { width, height, roi: { ...roi }, data };
}

export function backgroundLayerParameters(source: Extract<Source, { op: string }>) {
  const params = readRecord(source.params);
  return {
    mode: params.mode === 'transparent' ? 'transparent' as const : 'solid' as const,
    rgb: readRgb(params) ?? ([255, 255, 255] as const),
    edgeSoftness: source.op === 'cutout-background' ? readNumber(params, 'edgeSoftness', 1) : 1,
  };
}

/**
 * A background layer's `where` is the backdrop and the subject is its inverse, so an empty subject means the
 * planner pointed `where` at the whole area. Say that, so the next program can aim at the backdrop only.
 */
const BACKGROUND_EMPTY_SUBJECT_CAUSE = 'the layer\'s where covers the whole area as backdrop, so no subject is left to keep;'
  + ' aim where at the backdrop only, for example {"not":{"part":"<subject part>"}}.';

function backgroundRefusalMessage(lead: string, refusal: { code: LocalFrameRefusalCode; detail: string } | null): string {
  if (!refusal) return lead;
  const cause = refusal.code === 'empty-matte' ? BACKGROUND_EMPTY_SUBJECT_CAUSE : LOCAL_FRAME_REFUSALS[refusal.code];
  return `${lead.slice(0, -1)}: ${cause}`;
}

/** Plain trace note for a background layer whose whole-photo `where` was resolved from the scene's product parts. */
export const WHOLE_WHERE_BACKDROP_NOTE = 'The layer\'s where covered the whole photo, so the backdrop was taken as everything outside the product.';
/** A product part covering more of the crop than this leaves no backdrop worth replacing: main's refusal stands. */
export const WHOLE_WHERE_MAX_SUBJECT_SHARE = 0.95;
/** Margin parts (a corner logo, a caption) are cut out of the subject unless at least this share lies on the product. */
const WHOLE_WHERE_ON_PRODUCT_SHARE = 0.5;
const WHOLE_WHERE_MARGIN_KINDS: ReadonlySet<string> = new Set(['mark', 'logo', 'text', 'label']);

/** Rule-12 counter: how many calls reached the scene-product branch (a whole-crop `where` on a background op). */
export const wholeWhereBackdropReached = { count: 0 };

/**
 * Scene part kinds that name a surface of the setting, not an object: `floor` and `wall` (Tier-0 plane estimates and
 * any SAM-grounded floor or wall). `backdrop` is not one: Tier-0 builds it as the complement of its own product, so a
 * product part lying on it measures disagreement with Tier-0's subject, not a surface.
 */
const WHOLE_WHERE_PLANE_KINDS: ReadonlySet<string> = new Set(['floor', 'wall']);
/** A product part with at least this share of its pixels on admitted plane parts is the plane, not a product. */
export const WHOLE_WHERE_PLANE_SHARE = 0.6;
/** Rule-12 counter: whole-where calls where at least one plane-dominated product part was left out of the subject. */
export const wholeWherePlaneDropped = { count: 0 };

/**
 * True when every row of the mask is entirely in or entirely out. Tier-0's floor/wall estimate is such a row split of
 * the whole frame (it covers every pixel, product included), so it says nothing about which pixels are product.
 */
function isRowSplit(m: Uint8Array, width: number): boolean {
  for (let row = 0; row < m.length; row += width) {
    const first = m[row]! >= 128;
    for (let x = 1; x < width; x++) if ((m[row + x]! >= 128) !== first) return false;
  }
  return true;
}

/**
 * Product parts admitted to a whole-where subject. A part with at least `WHOLE_WHERE_PLANE_SHARE` of its pixels on
 * the union of admitted floor/wall parts is left out, unless that would leave no product (then all are kept, as on
 * main). Row-split planes are not admitted, so a scene whose only planes are Tier-0's split keeps main's union.
 */
function planeAdmittedProducts(products: readonly Uint8Array[], metas: readonly PartAtlasPartMeta[],
  mask: (id: string) => Uint8Array | null, width: number): readonly Uint8Array[] {
  let planes = null as Uint8Array | null;
  for (const meta of metas) {
    if (!WHOLE_WHERE_PLANE_KINDS.has(meta.kind) || !meta.reliable) continue;
    const m = mask(meta.id);
    if (!m || isRowSplit(m, width)) continue;
    planes ??= new Uint8Array(m.length);
    for (let i = 0; i < m.length; i++) if (m[i]! >= 128) planes[i] = 255;
  }
  if (!planes) return products;
  const union = planes;
  const kept = products.filter(m => {
    let area = 0, onPlane = 0;
    for (let i = 0; i < m.length; i++) if (m[i]! >= 128) { area++; if (union[i]) onPlane++; }
    return onPlane < area * WHOLE_WHERE_PLANE_SHARE;
  });
  if (!kept.length || kept.length === products.length) return products;
  wholeWherePlaneDropped.count++;
  return kept;
}

/**
 * A background layer's `where` is the backdrop. When the planner aims it at the whole photo (every crop pixel 255),
 * main refuses with `empty-matte`. For `cutout-background` and `replace-background` only, take the subject from the
 * scene instead: the union of the reliable parts grounded as `product`, minus every person part and any margin mark,
 * logo, caption or label that does not sit on the product. A product part that mostly lies on a grounded floor or
 * wall is left out (`planeAdmittedProducts`). Returns the backdrop matte (255 outside the subject), or
 * null to keep main's path: any other op, any `where` that is not whole-crop, no product part, or a subject that is
 * empty or covers more than 95% of the crop.
 */
export function wholeWhereBackdropAlpha(source: Source, alpha: Uint8Array, roi: PixelRect,
  atlas: PartAtlas | null | undefined, grid: MatteGrid): Uint8Array | null {
  if (!('op' in source) || (source.op !== 'cutout-background' && source.op !== 'replace-background')) return null;
  const count = roi.width * roi.height;
  if (!atlas?.listPartMeta || count === 0 || alpha.length !== count) return null;
  for (let i = 0; i < count; i++) if (alpha[i] !== 255) return null;
  wholeWhereBackdropReached.count++;
  const metas = atlas.listPartMeta();
  const mask = (id: string) => {
    const m = atlas.getMask({ part: id }, grid, roi);
    return m && m.length === count ? m : null;
  };
  const productMasks: Uint8Array[] = [];
  for (const meta of metas) {
    if (meta.kind !== 'product' || !meta.reliable) continue;
    const m = mask(meta.id);
    if (m) productMasks.push(m);
  }
  if (!productMasks.length) return null;
  const admitted = planeAdmittedProducts(productMasks, metas, mask, roi.width);
  const subject = new Uint8Array(count);
  for (const m of admitted) for (let i = 0; i < count; i++) if (m[i]! >= 128) subject[i] = 255;
  const product = subject.slice();
  for (const meta of metas) {
    const person = meta.kind === 'person';
    if (!person && !WHOLE_WHERE_MARGIN_KINDS.has(meta.kind)) continue;
    const m = mask(meta.id);
    if (!m) continue;
    let area = 0, onProduct = 0;
    for (let i = 0; i < count; i++) if (m[i]! >= 128) { area++; if (product[i]) onProduct++; }
    if (!area || (!person && onProduct >= area * WHOLE_WHERE_ON_PRODUCT_SHARE)) continue;
    for (let i = 0; i < count; i++) if (m[i]! >= 128) subject[i] = 0;
  }
  let kept = 0;
  for (let i = 0; i < count; i++) if (subject[i]) kept++;
  if (!kept || kept > count * WHOLE_WHERE_MAX_SUBJECT_SHARE) return null;
  return Uint8Array.from(subject, v => 255 - v);
}

/** A LayerProgram background Source renders on the supplied photo grid, including during Keep. */
export function renderBackgroundLayerSource(source: Extract<Source, { op: string }>, rgbCrop: RgbCrop, alpha: Uint8Array,
  catalogueRevision?: SourceExecutionContext['catalogueRevision']): RgbCrop {
  const { roi, width, height } = rgbCrop;
  const { mode, rgb, edgeSoftness } = backgroundLayerParameters(source);
  const subjectMatte = Uint8Array.from(alpha, v => 255 - v);
  let refusal = null as { code: LocalFrameRefusalCode; detail: string } | null;
  const onRefusal = (code: LocalFrameRefusalCode, detail: string) => { refusal = { code, detail }; };
  if (source.op === 'replace-background') {
    const sourceAlphaCutout = rgbCrop.data.some((v, idx) => idx % 4 === 3 && v < 255);
    const framed = executeLocalPhotoFrame({
      frame: false,
      square: false,
      ratio: null,
      size: null,
      margin: null,
      marginPixels: null,
      background: mode === 'transparent'
        ? resolveBackgroundColourName('transparent')
        : { kind: 'solid', rgb, label: '', isWhiteStudio: rgb[0] >= 250 && rgb[1] >= 250 && rgb[2] >= 250 },
    }, { width, height, data: rgbCrop.data }, { width, height }, {
      matte: subjectMatte,
      working: localMethodWorkingSource({ width, height, rgba: rgbCrop.data }),
      workingAlpha: null,
      sourceAlphaCutout,
      refractiveTrimap: false,
    }, { sourceGrid: true, onRefusal });
    if (!framed) {
      throw new SourceUnavailableError('op:replace-background',
        backgroundRefusalMessage('Background replacement could not frame the subject matte.', refusal));
    }
    return { width, height, roi: { ...roi }, data: framed.rgba };
  }
  const op: CutoutSkill = {
    kind: 'cutout-background',
    parameters: { left: 0, top: 0, right: 10_000, bottom: 10_000, mode, red: rgb[0], green: rgb[1], blue: rgb[2] },
    variants: [{ edgeSoftness }],
  };
  const cutout = renderLocalCutout(
    { width, height, data: rgbCrop.data },
    subjectMatte,
    { width, height },
    op,
    { edgeSoftness },
    { sourceGrid: true, catalogueRevision, onRefusal },
  );
  if (!cutout) {
    throw new SourceUnavailableError('op:cutout-background',
      backgroundRefusalMessage('Cutout background could not render the subject matte.', refusal));
  }
  return { width, height, roi: { ...roi }, data: cutout.image.data };
}
