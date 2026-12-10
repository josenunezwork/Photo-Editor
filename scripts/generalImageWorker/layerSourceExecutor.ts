import {
  GENERAL_IMAGE_DONOR_PHASE_REFUSAL,
  GENERAL_IMAGE_WORKER_LAYER_SOURCES,
  type GeneralImageLayerSourceRequest,
  type GeneralImageLayerSourceResult,
  type GeneralImageWorkerLayerSourceKind,
} from '@/lib/automation/generalImage/layerSourceProtocol';
import { alphaBoundingBox } from '@/lib/marketplace/layout';
import { dilateSquare } from '@/lib/automation/generalImage/criticCoverageKernel';
import { sliceDestinationRoi } from '@/lib/automation/generalImage/detailTransfer';
import { liftAttachedShadow } from '@/lib/automation/generalImage/shadowRatioLift';
import { layerSourceNeedsTiles, renderFeatheredSourceTiles } from '@/lib/automation/generalImage/layerSourceTiling';
import { decodeGeneralImageBytes, decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageExperimentDiagnostic, type GeneralImageExperimentRequest, type GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { measuredMarkRemovalProgram, packedDonorInpaintSource } from './pythonPreludes';
import { GENERAL_IMAGE_INPAINT_HELPER_REVISION, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, type GeneralImageQualifiedPythonTools } from './pythonToolContext';
import type { GeneralImageComputeRunner } from './service';
import type { NativeLamaInpainter } from './lamaNativeRunner';

/** Optional local runners a worker Source may use instead of the sandbox; absent means the sandbox runs everything. */
export interface WorkerLayerSourceOptions {
  /** Big LaMa on MPS for inpaint:lama tiles; any tile it cannot serve runs in the sandbox as before. */
  readonly nativeLama?: NativeLamaInpainter;
}

const DONOR_INPAINT_PY = packedDonorInpaintSource();

/** measuredMarkRemoval.py removalMethod for exemplar patch synthesis (no LaMa). */
export const PATCH_SYNTHESIS_REMOVAL_METHOD = 4;

const THIN_STROKE_MAX_PX = 20;
const THIN_MIN_ELONGATION = 4;

/** Mean stroke width (2·area / edge length) and elongation (length / width) of the nonzero matte. */
export function measureMatteStroke(alpha: Uint8Array, width: number, height: number): { area: number; strokeWidth: number; elongation: number } {
  let area = 0, edge = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!alpha[i]) continue;
      area++;
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1
        || !alpha[i - 1] || !alpha[i + 1] || !alpha[i - width] || !alpha[i + width]) edge++;
    }
  }
  if (area === 0 || edge === 0) return { area, strokeWidth: 0, elongation: 0 };
  const strokeWidth = Math.max(1, (2 * area) / edge);
  return { area, strokeWidth, elongation: area / strokeWidth / strokeWidth };
}

function boxSum(integral: Float64Array, width: number, x0: number, y0: number, x1: number, y1: number): number {
  const w = width + 1;
  return integral[y1 * w + x1]! - integral[y0 * w + x1]! - integral[y1 * w + x0]! + integral[y0 * w + x0]!;
}

/**
 * The cast shadow attached to one side of a removal matte, when it is clearly darker than the local surround there.
 * Returns a 0/1 plane, or null when no side carries a convincing shadow.
 */
export function attachedCastShadow(rgba: Uint8Array, matte: Uint8Array, width: number, height: number): Uint8Array | null {
  const pixels = width * height;
  if (rgba.length !== pixels * 4 || matte.length !== pixels) return null;
  const near = dilateSquare(matte, width, height, 8);
  const inner = dilateSquare(matte, width, height, 10);
  const outer = dilateSquare(matte, width, height, 22);
  const lum = new Float32Array(pixels);
  for (let i = 0; i < pixels; i++) lum[i] = 0.299 * rgba[i * 4]! + 0.587 * rgba[i * 4 + 1]! + 0.114 * rgba[i * 4 + 2]!;
  // Integral images of the surround (10..22 px out, opaque) so each ring pixel compares with its own neighbourhood.
  const w1 = width + 1;
  const sumL = new Float64Array(w1 * (height + 1)), sumN = new Float64Array(w1 * (height + 1));
  for (let y = 0; y < height; y++) {
    let rowL = 0, rowN = 0;
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (outer[i] && !inner[i] && rgba[i * 4 + 3]! >= 240) { rowL += lum[i]!; rowN++; }
      sumL[(y + 1) * w1 + x + 1] = sumL[y * w1 + x + 1]! + rowL;
      sumN[(y + 1) * w1 + x + 1] = sumN[y * w1 + x + 1]! + rowN;
    }
  }
  const R = 18;
  const dark = new Uint8Array(pixels);
  // Side tallies: 0 right of the matte, 1 left, 2 below, 3 above.
  const ringBySide = [0, 0, 0, 0], darkBySide = [0, 0, 0, 0];
  const sides = new Uint8Array(pixels);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!near[i] || matte[i] || rgba[i * 4 + 3]! < 240) continue;
      let mask = 0;
      for (let k = 1; k <= 8; k++) {
        if (x - k >= 0 && matte[i - k]) mask |= 1;
        if (x + k < width && matte[i + k]) mask |= 2;
        if (y - k >= 0 && matte[i - k * width]) mask |= 4;
        if (y + k < height && matte[i + k * width]) mask |= 8;
      }
      if (!mask) continue;
      sides[i] = mask;
      const x0 = Math.max(0, x - R), y0 = Math.max(0, y - R), x1 = Math.min(width, x + R + 1), y1 = Math.min(height, y + R + 1);
      const n = boxSum(sumN, width, x0, y0, x1, y1);
      if (n < 24) continue;
      const local = boxSum(sumL, width, x0, y0, x1, y1) / n;
      const isDark = lum[i]! < local - Math.max(18, local * 0.18);
      if (isDark) dark[i] = 1;
      for (let s = 0; s < 4; s++) {
        if (!(mask & (1 << s))) continue;
        ringBySide[s]!++;
        if (isDark) darkBySide[s]!++;
      }
    }
  }
  let best = -1;
  for (let s = 0; s < 4; s++) {
    const opposite = s ^ 1;
    const fraction = ringBySide[s]! > 0 ? darkBySide[s]! / ringBySide[s]! : 0;
    if (darkBySide[s]! >= 24 && fraction >= 0.25 && darkBySide[s]! >= 2 * darkBySide[opposite]!
      && (best < 0 || darkBySide[s]! > darkBySide[best]!)) best = s;
  }
  if (best < 0) return null;
  const shadow = new Uint8Array(pixels);
  let count = 0;
  for (let i = 0; i < pixels; i++) if (dark[i] && sides[i]! & (1 << best)) { shadow[i] = 1; count++; }
  if (count === 0) return null;
  const grown = dilateSquare(shadow, width, height, 2);
  for (let i = 0; i < pixels; i++) if (matte[i] || !near[i]) grown[i] = 0;
  return grown;
}

export interface ThinRemovalMatte {
  /** 0/255 plane: the original matte (every soft pixel at full strength), its growth and any attached cast shadow. */
  readonly alpha: Uint8Array;
  readonly strokeWidth: number;
  readonly grownPx: number;
  readonly shadowPixels: number;
  /** 0/1 plane of the attached cast shadow folded into `alpha`, or null when none was found. */
  readonly shadow: Uint8Array | null;
}

/**
 * Widens a long thin removal matte (a cable, a scratch, a strand) before inpainting, so the inpainter never reads the
 * structure's own bright or soft rim as context, and adds its attached cast shadow. Null for anything that is not thin.
 */
export function growThinRemovalMatte(rgba: Uint8Array, alpha: Uint8Array, width: number, height: number): ThinRemovalMatte | null {
  if (alpha.length !== width * height) return null;
  const binary = Uint8Array.from(alpha, value => (value > 0 ? 1 : 0));
  const { area, strokeWidth, elongation } = measureMatteStroke(binary, width, height);
  if (area < 16 || strokeWidth >= THIN_STROKE_MAX_PX || elongation < THIN_MIN_ELONGATION) return null;
  const grownPx = strokeWidth < 8 ? 4 : strokeWidth < 14 ? 5 : 6;
  const grown = dilateSquare(binary, width, height, grownPx);
  const shadow = rgba.length === width * height * 4 ? attachedCastShadow(rgba, grown, width, height) : null;
  let shadowPixels = 0;
  const out = new Uint8Array(alpha.length);
  for (let i = 0; i < out.length; i++) {
    if (shadow?.[i]) shadowPixels++;
    if (grown[i] || shadow?.[i]) out[i] = 255;
  }
  return { alpha: out, strokeWidth: Math.round(strokeWidth * 10) / 10, grownPx, shadowPixels, shadow };
}

function thinMatteMeasurements(thin: ThinRemovalMatte | null): Record<string, number> {
  return thin ? { thinMatteStrokePx: thin.strokeWidth, thinMatteGrowPx: thin.grownPx, thinMatteShadowPixels: thin.shadowPixels } : {};
}

/** The pixels a thin removal solved beyond the requested matte, so the client can publish them inside its write zone. */
function grownCoverageField(thin: ThinRemovalMatte | null, requested: Uint8Array): { grownCoverage8Base64?: string } {
  if (!thin || thin.alpha.length !== requested.length) return {};
  const grown = Uint8Array.from(thin.alpha, (value, i) => (value && !requested[i] ? 255 : 0));
  return grown.some(Boolean) ? { grownCoverage8Base64: Buffer.from(grown).toString('base64') } : {};
}

/** Single source of truth for which LayerProgram worker Sources the runner can execute. */
export function availableWorkerLayerSources(
  runner: Pick<GeneralImageComputeRunner, 'qualifiedPythonTools'>,
): readonly GeneralImageWorkerLayerSourceKind[] {
  const tools: GeneralImageQualifiedPythonTools | null | undefined = runner.qualifiedPythonTools?.();
  if (!tools || tools.toolkitRevision !== GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION) {
    return Object.freeze([]);
  }
  const hasLama = tools.inpaintRegion === GENERAL_IMAGE_INPAINT_HELPER_REVISION;
  return Object.freeze(
    GENERAL_IMAGE_WORKER_LAYER_SOURCES.filter(kind => kind !== 'lama' || hasLama),
  );
}

function alphaAssetFromBase64(
  id: string,
  name: string,
  width: number,
  height: number,
  alpha8Base64: string,
  role: 'mask' | 'reference' = 'mask',
): GeneralImageAsset | null {
  const alpha = decodeGeneralImageBytes(alpha8Base64, width * height);
  if (!alpha) return null;
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < alpha.length; i += 1) {
    rgba[i * 4 + 3] = alpha[i]!;
  }
  const encoded = encodeGeneralImagePixels(width, height, rgba);
  if (!encoded) return null;
  return { id, name, role, ...encoded };
}

function donorMaskAsset(
  request: Extract<GeneralImageLayerSourceRequest, { kind: 'donor' }>,
): GeneralImageAsset | null {
  const { fullPhoto: { width, height }, roi, alpha8Base64, donorExclusion8Base64 } = request;
  const roiAlpha = decodeGeneralImageBytes(alpha8Base64, roi.width * roi.height);
  if (!roiAlpha) return null;
  const rgba = new Uint8Array(width * height * 4);
  if (donorExclusion8Base64 !== undefined) {
    const exclusion = decodeGeneralImageBytes(donorExclusion8Base64, width * height);
    if (!exclusion) return null;
    // A third full-frame asset would exceed the experiment pixel budget. Alpha alone grants writes.
    for (let i = 0; i < exclusion.length; i += 1) rgba[i * 4] = exclusion[i]!;
  }
  for (let ry = 0; ry < roi.height; ry += 1) {
    const dstRow = (roi.y + ry) * width + roi.x;
    const srcRow = ry * roi.width;
    for (let rx = 0; rx < roi.width; rx += 1) {
      rgba[(dstRow + rx) * 4 + 3] = roiAlpha[srcRow + rx]!;
    }
  }
  const encoded = encodeGeneralImagePixels(width, height, rgba);
  if (!encoded) return null;
  return { id: 'mask', name: 'Donor mask', role: 'mask', ...encoded };
}

function slicePixelsRoi(
  full: GeneralImagePixels,
  roi: Readonly<{ x: number; y: number; width: number; height: number }>,
): GeneralImagePixels | null {
  const decoded = decodeGeneralImagePixels(full);
  if (!decoded) return null;
  if (roi.x === 0 && roi.y === 0 && roi.width === full.width && roi.height === full.height) {
    return full;
  }
  const out = new Uint8Array(roi.width * roi.height * 4);
  const rowBytes = roi.width * 4;
  for (let ry = 0; ry < roi.height; ry += 1) {
    const srcStart = ((roi.y + ry) * full.width + roi.x) * 4;
    out.set(decoded.subarray(srcStart, srcStart + rowBytes), ry * rowBytes);
  }
  return encodeGeneralImagePixels(roi.width, roi.height, out);
}

function describeWireSourceKind(kind: GeneralImageLayerSourceRequest['kind']): string {
  switch (kind) {
    case 'donor': return 'inpaint:donor';
    case 'lama': return 'inpaint:lama';
    case 'recolor-surface': return 'op:recolor-surface';
    case 'remove-mark': return 'op:remove-mark';
    case 'ground-composite': return 'op:ground-composite';
  }
}

function refused(kind: GeneralImageLayerSourceRequest['kind'], reason: string): GeneralImageLayerSourceResult {
  return Object.freeze({
    kind: 'refused' as const,
    sourceKind: describeWireSourceKind(kind),
    reason,
  });
}

function experimentRefusalReason({ stage, code, exceptionClass }: GeneralImageExperimentDiagnostic): string {
  return `Worker source refused (${stage}:${code}${exceptionClass ? `:${exceptionClass}` : ''}).`;
}

function buildRecolorProgram(req: Extract<GeneralImageLayerSourceRequest, { kind: 'recolor-surface' }>): string {
  const [r, g, b] = req.targetRgb;
  const hasProtect = Boolean(req.protect8Base64);
  const edgeOptions = req.featherPx === 0 && !req.unmixEdges ? 'refine_edges=False, grow_px=0, ' : '';
  return [
    'def edit(images, context):',
    '    source = images[context["sourceAssetId"]]',
    '    mask = images["mask"][..., 3] > 0',
    hasProtect ? '    protect = images["protect"][..., 3] > 0' : '    protect = None',
    `    res = recolor_to_target(source, mask, (${r}, ${g}, ${b}), strength=${req.strength}, ${edgeOptions}feather_px=${req.featherPx}, protect_mask=protect, keep_details=True, protect_hardware=${req.protectHardware ? 'True' : 'False'}, unmix_edges=${req.unmixEdges ? 'True' : 'False'}, exclude_white_holes=True)`,
    '    return {"pixels": res["pixels"], "summary": "Recoloured the masked surface.", "measurements": dict(res["measurements"])}',
  ].join('\n');
}

function buildLamaProgram(): string {
  return [
    'def edit(images, context):',
    '    source = images[context["sourceAssetId"]]',
    '    mask = images["mask"][..., 3] != 0',
    '    inpaint = globals().get("inpaint_local_region")',
    '    if not callable(inpaint):',
    '        raise RuntimeError("inpaint_local_region is unavailable")',
    '    try:',
    '        res = inpaint(source, mask)',
    '    except ValueError as error:',
    '        if str(error) != "LaMa requires visible context outside the region":',
    '            raise',
    '        return {"kind": "observation", "summary": "LaMa requires visible unmasked context around the target mask.", "measurements": {}}',
    '    return {"pixels": res["pixels"], "summary": "Inpainted masked region with LaMa.", "measurements": dict(res["measurements"])}',
  ].join('\n');
}

const LAMA_CONTEXT = 48;
const LAMA_SINGLE_CROP_SIDE = 448;
const LAMA_TILE_CORE = LAMA_SINGLE_CROP_SIDE - 2 * LAMA_CONTEXT;
const LAMA_MIN_CONTEXT_PIXELS = 32;

/** inpaint_region's ValueError when the crop has no visible context (lama_region.py). */
const LAMA_NO_CONTEXT_ERROR = 'LaMa requires visible context outside the region';

async function executeTiledLama(
  request: Extract<GeneralImageLayerSourceRequest, { kind: 'lama' }>,
  runner: GeneralImageComputeRunner,
  signal: AbortSignal,
  nativeLama: NativeLamaInpainter | undefined,
): Promise<GeneralImageLayerSourceResult> {
  const { width, height } = request.crop;
  const source = decodeGeneralImagePixels(request.crop);
  const decodedMask = decodeGeneralImageBytes(request.alpha8Base64, width * height);
  if (!source || !decodedMask) return refused('lama', 'Invalid LaMa source or inpaint mask.');
  // A thin structure's soft rim must sit inside the hole, or LaMa rebuilds a ghost of it from that context.
  const thin = growThinRemovalMatte(source, decodedMask, width, height);
  const pending = thin ? thin.alpha.slice() : decodedMask;
  const working = source.slice();
  // The attached shadow is a shade over intact surface: divide it out and keep it out of the hole when the lift accepts.
  let shadowLifted = 0;
  if (thin?.shadow) {
    const shadow = thin.shadow;
    const lift = liftAttachedShadow(source, width, height, shadow, Uint8Array.from(pending, (value, i) => (value && !shadow[i] ? 1 : 0)));
    if ('rgba' in lift) {
      for (let i = 0; i < pending.length; i++) {
        if (!shadow[i]) continue;
        working.set(lift.rgba.subarray(i * 4, i * 4 + 3), i * 4);
        pending[i] = 0;
      }
      shadowLifted = lift.lifted;
    }
  }
  const bounds = alphaBoundingBox(pending, request.crop);
  if (!bounds) return refused('lama', 'LaMa requires a nonempty target mask.');
  const insufficientContext = 'LaMa requires visible unmasked context around the target mask.';
  const right = bounds.x + bounds.width;
  const bottom = bounds.y + bounds.height;
  const cols = Math.ceil(bounds.width / LAMA_TILE_CORE);
  const rows = Math.ceil(bounds.height / LAMA_TILE_CORE);
  const wholeCropFits = width <= LAMA_SINGLE_CROP_SIDE && height <= LAMA_SINGLE_CROP_SIDE;
  const tiles = wholeCropFits ? [bounds] : Array.from({ length: rows * cols }, (_, index) => {
    const y = bounds.y + Math.floor(index / cols) * LAMA_TILE_CORE;
    const x = bounds.x + (index % cols) * LAMA_TILE_CORE;
    return { x, y, width: Math.min(LAMA_TILE_CORE, right - x), height: Math.min(LAMA_TILE_CORE, bottom - y) };
  }).filter(tile => {
    for (let y = tile.y; y < tile.y + tile.height; y++) {
      if (pending.subarray(y * width + tile.x, y * width + tile.x + tile.width).some(value => value > 0)) return true;
    }
    return false;
  });
  let written = 0;
  let completed = 0;
  let nativeTiles = 0;
  let nativeFallbacks = 0;
  const windowFor = (core: typeof bounds) => {
    if (wholeCropFits) return { x: 0, y: 0, width, height };
    const x = Math.max(0, core.x - LAMA_CONTEXT);
    const y = Math.max(0, core.y - LAMA_CONTEXT);
    return { x, y, width: Math.min(width, core.x + core.width + LAMA_CONTEXT) - x,
      height: Math.min(height, core.y + core.height + LAMA_CONTEXT) - y };
  };
  // Start with a window that has real context. A solid interior tile can use earlier reconstructions
  // as context later. The overlap is read for inference and never writes outside the tile's core.
  while (tiles.length > 0) {
    signal.throwIfAborted();
    const next = tiles.findIndex(core => {
      const win = windowFor(core);
      let opaque = 0;
      for (let y = win.y; y < win.y + win.height; y++) {
        for (let x = win.x; x < win.x + win.width; x++) {
          const index = y * width + x;
          if (!pending[index] && source[index * 4 + 3]! >= 240 && ++opaque >= LAMA_MIN_CONTEXT_PIXELS) return true;
        }
      }
      return false;
    });
    if (next < 0) return refused('lama', insufficientContext);
    const core = tiles.splice(next, 1)[0]!;
    const win = windowFor(core);
    const rgba = new Uint8Array(win.width * win.height * 4);
    const alpha = new Uint8Array(win.width * win.height);
    for (let y = 0; y < win.height; y++) {
      const start = (win.y + y) * width + win.x;
      alpha.set(pending.subarray(start, start + win.width), y * win.width);
      rgba.set(working.subarray(start * 4, (start + win.width) * 4), y * win.width * 4);
    }
    let rendered = null as Uint8Array | null;
    if (nativeLama) {
      const native = await nativeLama.inpaintTile(rgba, alpha, win.width, win.height, signal);
      signal.throwIfAborted();
      if (native.kind === 'pixels' && native.rgba.length === rgba.length) {
        rendered = native.rgba;
        nativeTiles++;
      } else if (native.kind === 'refused' && native.reason === LAMA_NO_CONTEXT_ERROR) {
        return refused('lama', insufficientContext);
      } else {
        nativeFallbacks++;
      }
    }
    if (!rendered) {
      const mask = alphaAssetFromBase64('mask', 'LaMa mask', win.width, win.height, Buffer.from(alpha).toString('base64'));
      const crop = encodeGeneralImagePixels(win.width, win.height, rgba);
      if (!crop || !mask) return refused('lama', 'Invalid LaMa tile.');
      let outcome;
      try {
        outcome = await runner.experiment({
          version: GENERAL_IMAGE_PROTOCOL, taskId: request.taskId, intentEpoch: 0, program: buildLamaProgram(),
          assets: [{ id: 'source', name: 'Source crop', role: 'source', ...crop }, mask],
        }, signal);
      } catch (error) {
        signal.throwIfAborted();
        return refused('lama', error instanceof Error ? error.message : 'LaMa tile execution failed.');
      }
      if (outcome.kind === 'observation') return refused('lama', outcome.report.summary);
      if (outcome.kind === 'refused') {
        const { stage, code, exceptionClass } = outcome.diagnostic;
        return refused('lama', `LaMa tile ${completed + 1} refused (${stage}:${code}${exceptionClass ? `:${exceptionClass}` : ''}).`);
      }
      rendered = decodeGeneralImagePixels(outcome.pixels);
      if (!rendered || outcome.pixels.width !== win.width || outcome.pixels.height !== win.height) {
        return refused('lama', 'LaMa returned a tile with the wrong dimensions.');
      }
    }
    for (let y = core.y; y < core.y + core.height; y++) {
      for (let x = core.x; x < core.x + core.width; x++) {
        const index = y * width + x;
        if (!pending[index]) continue;
        const from = ((y - win.y) * win.width + x - win.x) * 4;
        const to = index * 4;
        working[to] = rendered[from]!;
        working[to + 1] = rendered[from + 1]!;
        working[to + 2] = rendered[from + 2]!;
        pending[index] = 0;
        written++;
      }
    }
    completed++;
  }
  if (working.every((value, index) => value === source[index])) return refused('lama', 'LaMa did not change the target pixels.');
  const pixels = encodeGeneralImagePixels(width, height, working);
  if (!pixels) return refused('lama', 'Could not encode the reconstructed region.');
  return Object.freeze({
    kind: 'pixels', pixels, summary: 'Inpainted masked region with LaMa.',
    measurements: {
      inpaintPixels: written, lamaTiles: completed, ...thinMatteMeasurements(thin),
      ...(shadowLifted > 0 ? { thinMatteShadowLifted: shadowLifted } : {}),
      // Which runner made the tiles, for the receipt; absent when the sandbox ran every tile.
      ...(nativeTiles > 0 ? { lamaNativeTiles: nativeTiles } : {}), ...(nativeFallbacks > 0 ? { lamaNativeFallbacks: nativeFallbacks } : {}),
    },
    ...grownCoverageField(thin, decodedMask),
  });
}

function buildDonorProgram(requireVerified: boolean): string {
  return [
    DONOR_INPAINT_PY,
    'def edit(images, context):',
    `    return _edit_donor(images, context, require_verified=${requireVerified ? 'True' : 'False'})`,
  ].join('\n');
}

function buildGroundCompositeProgram(req: Extract<GeneralImageLayerSourceRequest, { kind: 'ground-composite' }>): string {
  return [
    'def edit(images, context):',
    '    source = images[context["sourceAssetId"]]',
    '    coverage = images["subject-mask"][..., 3].astype("float32") / 255.0',
    '    subject = coverage > 0',
    '    floor_coverage = images["floor-mask"][..., 3].astype("float32") / 255.0',
    '    floor = (floor_coverage > 0) & ~subject',
    '    if not (coverage >= 0.5).any() or not floor.any():',
    '        return {"pixels": source.copy(), "summary": "A subject and floor outside the subject are required.", "measurements": {"groundApplied": 0}}',
    `    harmonized = harmonize_subject_to_scene(source, coverage, strength=${req.harmonize}, edit_mask=subject, fill_holes=False)`,
    // Only enclosed exclusions can serve as room references. The rest of the crop can include walls or unrelated objects.
    '    protected = ~(subject | floor)',
    '    references = _shd_ndi.binary_fill_holes(subject | floor) & protected',
    `    light = _shd_room_light(source, floor, ~floor, references) if ${req.contact} > 0 and references.any() else None`,
    `    shadow = add_contact_shadow(source, coverage, ground_mask=floor, edit_mask=floor, protect_mask=protected, contact_strength=${req.contact}, cast_strength=0 if light is None else ${req.contact}, light_dir_deg=light)`,
    '    merged = composite_floor_shadow(harmonized["pixels"], shadow["pixels"], floor_coverage, source_rgba=source, subject_mask=subject, edit_mask=floor, feather_px=0)',
    // A surrounding floor or thin subject can leave no edge the defringe solver can safely sample.
    '    rim = None',
    '    try:',
    '        rim = defringe_subject_edges(merged["pixels"], coverage, edit_mask=subject, attached_mask=floor, alpha_source="mask", outer_px=0, smooth_outline=0.0, speckle_px=0, hole_px=0)',
    '    except ValueError as error:',
    '        if str(error) not in ("attached_mask covers every edge pixel", "band leaves no clean subject or scene samples; lower band_px"):',
    '            raise',
    '    rim_metrics = rim["measurements"] if rim is not None else {}',
    // Colour-line unmixing accepts each pixel against its coverage-conditioned mixture even when luma has no overshoot.
    '    line_hits = rim["colorLineCounters"].get("colorLineUnmixed", 0) if rim is not None else 0',
    '    halo_before, halo_after = rim_metrics.get("haloEnergyBefore", 0), rim_metrics.get("haloEnergyAfter", 0)',
    '    line_helps = rim is not None and (line_hits > 0 or rim["residualAfter"] < rim["residualBefore"])',
    '    rim_helps = rim_metrics.get("changedPixels", 0) > 0 and (halo_after < halo_before or (halo_after == halo_before and line_helps))',
    '    finished = rim["pixels"] if rim_helps else merged["pixels"]',
    '    out = source.copy()',
    '    allowed = subject | floor',
    '    out[allowed, :3] = finished[allowed, :3]',
    '    measurements = {"groundApplied": 1, "floorPixels": float(merged["measurements"].get("floorPixels", 0)), "shadowPixels": float(merged["measurements"].get("shadowPixels", 0)), "defringePixels": float(rim_metrics.get("changedPixels", 0)) if rim_helps else 0, "defringeLinePixels": line_hits if rim_helps else 0, "roomLightInferred": int(light is not None), "castPixels": shadow["measurements"]["castPixels"], "maxDarkening": shadow["measurements"]["maxDarkening"], "headroomClipped": shadow["measurements"].get("headroomClipped", 0)}',
    '    return {"pixels": out, "summary": "Matched the subject and its floor contact.", "measurements": measurements}',
  ].join('\n');
}

/** Refusal for a donor or remove-mark request that would need host tiles; the wire caps make it unreachable today. */
export const TILED_MEASURED_SOURCE_REFUSAL = 'This source is checked on one whole solve and does not run in tiles.';

/** Exported for the tiled-measurement guard test only. */
export async function executeTiledExperiment(
  kind: GeneralImageLayerSourceRequest['kind'],
  request: GeneralImageExperimentRequest,
  runner: GeneralImageComputeRunner,
  signal: AbortSignal,
): ReturnType<GeneralImageComputeRunner['experiment']> {
  const [source, ...masks] = request.assets;
  if (!source || !layerSourceNeedsTiles(source, request.assets.length)) return runner.experiment(request, signal);
  // Donor and remove-mark send one source and one same-size mask, and every wire asset is capped at maxPixels, so
  // neither needs tiles (2 x maxPixels == maxTotalPixels). Their admission reads per-solve measurements
  // (removalMethod, donorApplied, donorVerified, donorPhaseChecked) that an assembly of tiles does not report, so a
  // future path that does reach here is refused rather than judged on missing fields.
  if (kind === 'donor' || kind === 'remove-mark') throw new Error(TILED_MEASURED_SOURCE_REFUSAL);
  const sourceData = decodeGeneralImagePixels(source);
  if (!sourceData) throw new Error('Invalid tile source.');
  const raster = { width: source.width, height: source.height, data: sourceData };

  const decodedMasks = masks.map(asset => {
    const data = decodeGeneralImagePixels(asset);
    if (!data || asset.width !== source.width || asset.height !== source.height) throw new Error('Invalid tile mask.');
    return { ...raster, data };
  });
  const alpha = new Uint8Array(source.width * source.height);
  for (let i = 0; i < alpha.length; i++) {
    alpha[i] = decodedMasks[0]!.data[i * 4 + 3]!;
    if (kind === 'ground-composite') alpha[i] |= decodedMasks[1]!.data[i * 4 + 3]!;
    if (kind === 'recolor-surface' && decodedMasks[1]?.data[i * 4 + 3]) alpha[i] = 0;
  }
  let applied = false;
  const { raster: rendered, tiles } = await renderFeatheredSourceTiles(raster, alpha, async (tile, roi) => {
    const assets = request.assets.map((asset, i) => {
      const data = i === 0 ? tile.data : sliceDestinationRoi(decodedMasks[i - 1]!, roi);
      const pixels = encodeGeneralImagePixels(tile.width, tile.height, data);
      if (!pixels) throw new Error('Invalid tile dimensions.');
      return { ...asset, ...pixels };
    });
    const outcome = await runner.experiment({ ...request, assets }, signal);
    if (kind === 'ground-composite' && outcome.kind === 'refused') {
      throw new Error(experimentRefusalReason(outcome.diagnostic));
    }
    if (outcome.kind !== 'candidate') throw new Error('A helper tile produced no candidate pixels.');
    const data = decodeGeneralImagePixels(outcome.pixels);
    if (!data) throw new Error('Invalid helper tile response.');
    if (outcome.report.measurements.groundApplied !== 0) applied = true;
    return { width: outcome.pixels.width, height: outcome.pixels.height, data };
  }, signal);
  const pixels = encodeGeneralImagePixels(rendered.width, rendered.height, rendered.data);
  if (!pixels) throw new Error('Could not encode the assembled helper output.');
  return { kind: 'candidate', pixels, report: {
    summary: 'Completed the masked helper in overlapping tiles.',
    measurements: { helperTiles: tiles, ...(kind === 'ground-composite' ? { groundApplied: Number(applied) } : {}) },
  } };
}

/**
 * Executes a stateless LayerProgram worker Source inside the confined Python compute runner.
 * Returns a typed `{ kind: 'refused' }` outcome whenever the solver is unavailable or declines
 * the region so the controller records a monotonic refused Attempt and routes around it.
 */
export async function executeWorkerLayerSource(
  request: GeneralImageLayerSourceRequest,
  runner: GeneralImageComputeRunner,
  signal: AbortSignal,
  sourceOptions: WorkerLayerSourceOptions = {},
): Promise<GeneralImageLayerSourceResult> {
  const advertised = availableWorkerLayerSources(runner);
  if (!advertised.includes(request.kind)) {
    return refused(request.kind, `Worker source ${describeWireSourceKind(request.kind)} is unavailable in this session.`);
  }

  let experimentReq: GeneralImageExperimentRequest;
  let removeMarkThin: ThinRemovalMatte | null = null;
  let removeMarkRequested: Uint8Array | null = null;
  if (request.kind === 'recolor-surface') {
    const maskAsset = alphaAssetFromBase64('mask', 'Target mask', request.crop.width, request.crop.height, request.alpha8Base64);
    if (!maskAsset) return refused(request.kind, 'Invalid recolor target mask.');
    const assets: GeneralImageAsset[] = [
      { id: 'source', name: 'Source crop', role: 'source', ...request.crop },
      maskAsset,
    ];
    if (request.protect8Base64) {
      const protectAsset = alphaAssetFromBase64('protect', 'Protected mask', request.crop.width, request.crop.height, request.protect8Base64, 'reference');
      if (!protectAsset) return refused(request.kind, 'Invalid recolor protection mask.');
      assets.push(protectAsset);
    }
    experimentReq = {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: request.taskId,
      intentEpoch: 0,
      program: buildRecolorProgram(request),
      assets,
    };
  } else if (request.kind === 'remove-mark') {
    const { width, height } = request.crop;
    const decodedMark = decodeGeneralImageBytes(request.alpha8Base64, width * height);
    const cropRgba = decodeGeneralImagePixels(request.crop);
    if (!decodedMark || !cropRgba) return refused(request.kind, 'Invalid mark-removal mask.');
    removeMarkThin = growThinRemovalMatte(cropRgba, decodedMark, width, height);
    removeMarkRequested = decodedMark;
    const mark = removeMarkThin ? removeMarkThin.alpha : decodedMark;
    const maskAsset = alphaAssetFromBase64('mask', 'Mark area', width, height, Buffer.from(mark).toString('base64'));
    if (!maskAsset) return refused(request.kind, 'Invalid mark-removal mask.');
    const bounds = alphaBoundingBox(mark, request.crop);
    // The embedded one-call helper cannot tile. The separate LaMa source can handle this refusal. When the same
    // competition already runs inpaint:lama, a second LaMa solve here would only repeat it.
    const canInpaint = request.inpaintQualified && request.lamaCompetes !== true && advertised.includes('lama') && bounds !== null
      && bounds.width <= LAMA_SINGLE_CROP_SIDE && bounds.height <= LAMA_SINGLE_CROP_SIDE;
    experimentReq = {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: request.taskId,
      intentEpoch: 0,
      program: measuredMarkRemovalProgram(canInpaint, request.ventGuard),
      assets: [
        { id: 'source', name: 'Source crop', role: 'source', ...request.crop },
        maskAsset,
      ],
    };
  } else if (request.kind === 'donor') {
    const fullMask = donorMaskAsset(request);
    if (!fullMask) return refused(request.kind, 'Invalid donor inpaint mask.');
    experimentReq = {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: request.taskId,
      intentEpoch: 0,
      program: buildDonorProgram(request.requireVerified ?? true),
      assets: [
        { id: 'source', name: 'Full source photo', role: 'source', ...request.fullPhoto },
        fullMask,
      ],
    };
  } else if (request.kind === 'lama') {
    return executeTiledLama(request, runner, signal, sourceOptions.nativeLama);
  } else {
    const subjectAsset = alphaAssetFromBase64('subject-mask', 'Subject mask', request.crop.width, request.crop.height, request.subjectAlpha8Base64, 'mask');
    const floorAsset = alphaAssetFromBase64('floor-mask', 'Floor mask', request.crop.width, request.crop.height, request.floorAlpha8Base64, 'reference');
    if (!subjectAsset || !floorAsset) return refused(request.kind, 'Invalid ground-composite masks.');
    experimentReq = {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: request.taskId,
      intentEpoch: 0,
      program: buildGroundCompositeProgram(request),
      assets: [
        { id: 'source', name: 'Source crop', role: 'source', ...request.crop },
        subjectAsset,
        floorAsset,
      ],
    };
  }

  let outcome;
  try {
    outcome = await executeTiledExperiment(request.kind, experimentReq, runner, signal);
  } catch (error) {
    if (signal.aborted) throw error;
    return refused(request.kind, error instanceof Error ? error.message : 'Worker source execution failed.');
  }

  if (outcome.kind !== 'candidate') {
    const reason = outcome.kind === 'refused'
      ? experimentRefusalReason(outcome.diagnostic)
      : outcome.report.summary || 'Worker source produced no candidate pixels.';
    return refused(request.kind, reason);
  }

  const measurements = request.kind === 'remove-mark'
    ? { ...outcome.report.measurements, ...thinMatteMeasurements(removeMarkThin) }
    : outcome.report.measurements;
  const summary = outcome.report.summary || 'Worker source completed.';

  if (request.kind === 'remove-mark' && measurements.removalMethod === 0) {
    return refused(request.kind, summary);
  }
  // Patch synthesis looks blocky beside a real inpainter. inpaintQualified is set by the competition exactly when it
  // also runs a LaMa candidate on this region (compete.ts pushMeasuredRemoval), so a method-4 result is not offered there.
  if (request.kind === 'remove-mark' && measurements.removalMethod === PATCH_SYNTHESIS_REMOVAL_METHOD
    && request.inpaintQualified && advertised.includes('lama')) {
    return refused(request.kind, 'Patch synthesis is not offered when LaMa can inpaint the region.');
  }
  if (request.kind === 'donor') {
    if (measurements.donorApplied !== 1 || (request.requireVerified !== false && measurements.donorVerified === 0)) {
      if (measurements.donorPhaseChecked === 1 && measurements.donorVerified === 0) {
        return refused(request.kind, GENERAL_IMAGE_DONOR_PHASE_REFUSAL);
      }
      return refused(request.kind, summary);
    }
    const sliced = slicePixelsRoi(outcome.pixels, request.roi);
    if (!sliced) return refused(request.kind, 'Could not slice donor ROI from worker output.');
    return Object.freeze({
      kind: 'pixels' as const,
      pixels: sliced,
      summary,
      measurements,
    });
  }
  if (request.kind === 'ground-composite' && measurements.groundApplied === 0) {
    return refused(request.kind, summary);
  }

  return Object.freeze({
    kind: 'pixels' as const,
    pixels: outcome.pixels,
    summary,
    measurements,
    ...(removeMarkRequested ? grownCoverageField(removeMarkThin, removeMarkRequested) : {}),
  });
}
