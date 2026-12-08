import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { applyOperationsPreviewRgba } from '@/lib/automation/generalImage/methodLocalOperations';
import { renderLocalCutout, renderLocalMaskedTone, type CutoutSkill } from '@/lib/automation/generalImage/operationDeviceSkill';
import { repairGeneralImageCorner, replaceCornerInCrop, type GeneralImageCornerRepair } from '@/lib/automation/generalImage/operationRaster';
import { repairCompressionArtefacts, repairCompressionOnNativeGrid } from '@/lib/automation/generalImage/compressionRepair';
import { solveSpecularGlare } from '@/lib/automation/generalImage/glareRepair';
import { fitBrandMarkToSlot } from '@/lib/automation/generalImage/logoPlacement';
import { BRAND_MARK_ASPECT_MISMATCH_COPY } from '@/lib/automation/generalImage/logoPlacementCopy';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { OperationCorner } from '@/lib/automation/generalImage/operationRegistry';
import { executeLocalPhotoFrame } from '@/lib/automation/generalImage/localFrameRunner';
import { localMethodWorkingSource } from '@/lib/automation/generalImage/methodLocalSubject';
import { resolveBackgroundColourName } from '@/lib/selection/subjectBackgroundColours';
import type { Rgb, RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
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
    }
  },
});

export function backgroundLayerParameters(source: Extract<Source, { op: string }>) {
  const params = readRecord(source.params);
  return {
    mode: params.mode === 'transparent' ? 'transparent' as const : 'solid' as const,
    rgb: readRgb(params) ?? ([255, 255, 255] as const),
    edgeSoftness: source.op === 'cutout-background' ? readNumber(params, 'edgeSoftness', 1) : 1,
  };
}

/** A LayerProgram background Source renders on the supplied photo grid, including during Keep. */
export function renderBackgroundLayerSource(source: Extract<Source, { op: string }>, rgbCrop: RgbCrop, alpha: Uint8Array,
  catalogueRevision?: SourceExecutionContext['catalogueRevision']): RgbCrop {
  const { roi, width, height } = rgbCrop;
  const { mode, rgb, edgeSoftness } = backgroundLayerParameters(source);
  const subjectMatte = Uint8Array.from(alpha, v => 255 - v);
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
    }, { sourceGrid: true });
    if (!framed) {
      throw new SourceUnavailableError('op:replace-background', 'Background replacement could not frame the subject matte.');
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
    { sourceGrid: true, catalogueRevision },
  );
  if (!cutout) {
    throw new SourceUnavailableError('op:cutout-background', 'Cutout background could not render the subject matte.');
  }
  return { width, height, roi: { ...roi }, data: cutout.image.data };
}
