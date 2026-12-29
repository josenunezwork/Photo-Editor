import { copyNativeRoiPatch } from './nativeRoiExecution';
import { restoreCompositeProduct, type CompositeProductInterior } from './compositeProductProtection';
import type { RgbaImage, Size } from '@/lib/marketplace/types';
import {
  issueGeneralImageFrameKeep,
  mirrorGeneralImageFrameMask,
  parseGeneralImageFrameTransform,
  unmirrorGeneralImageFrameMask,
  type GeneralImageRetainedFrame,
  type GeneralImageFrameKeep,
} from './framing';
import { generalImageFrameExtensionMask, retainedFrameTransform, unwarpRetainedFrameMask, warpGeneralImageFrameMask, warpGeneralImageFrameMaskOnto, warpRetainedFrameMaskOnto } from './framingRaster';
import { unionLayerProgramPatchMask, type LayerProgramExecutionResult } from './layerProgramRunner';
import type { PixelRect } from './layerProgramTypes';
import { carryLinearSteps, eachWrittenPixel, startFromBytes, type WrittenPixels } from './layerProgramAdjustments';
import {
  applyNativeRetainedAdjustment,
  applyRetainedMaskedPatch,
  nativeRetainedAdjustmentMask,
  renderRetainedOperationFrame,
  type GeneralImageRetainedLayerStep,
  type GeneralImageRetainedMaskedAdjustment,
  type GeneralImageRetainedOperationRaster,
} from './operationPlanRunner';
import { copyLayerEdgeReplay } from './matteEdge';
import { canSnapRetainedMask } from './nativeMaskReplay';
import { removalZoneReach, type PaidRemovalZone } from './paidMarkFootprint';
import { preparePixelsInWorker } from './pixelPreparationClient';
import { encodeGeneralImagePixels } from './pixels';
import { preloadComponentLocalFill } from './sources/componentLocalFill';
import { ownDetailJob, renderOwnDetail, withOwnDetail, type OwnDetailJob } from './replyAtFullSize';
import type { GeneralImagePixels, GeneralImageSourceBinding } from './types';
import { renderLayerUpscaleRaster, replayLayerUpscale, retainedLayerUpscale } from './upscaleRaster';

export interface IssueLayerProgramFrameKeepInput {
  readonly binding: GeneralImageSourceBinding;
  /** Captured working-resolution source pixels bound to `binding`. */
  readonly sourcePixels: GeneralImagePixels;
  /** Executed preview-target result from `executeLayerProgram`. */
  readonly execution: LayerProgramExecutionResult;
  /** Target native canvas dimensions (`target.width x target.height` when un-reframed). */
  readonly nativeSize?: Size;
  /** Optional strictly inward feather radius in native pixels for retained patch steps (default `0`). */
  readonly patchFeatherPx?: number;
  /** Paid soft zones by layer id (`paidRemovalZone(source)`): Keep writes only in `zone`, never on `protect`. */
  readonly paidZones?: ReadonlyMap<string, PaidRemovalZone>;
  /** The patches a trained image model painted, by layer id. */
  readonly aiMadeLayerIds?: ReadonlySet<string>;
}

export interface IssuedLayerProgramKeep {
  readonly pixels: GeneralImagePixels;
  readonly frameKeep: GeneralImageFrameKeep;
  readonly operationRaster: GeneralImageRetainedOperationRaster;
}

const NATIVE_ASSET_UPSCALE_LIMIT = 1.25;
const nativePreviewOperationRasters = new WeakMap<GeneralImagePixels, GeneralImageRetainedOperationRaster>();

/** Associates a candidate's preview raster with its retained operation plan for 1:1 native inspection before Keep. */
export function bindNativePreviewOperationRaster(
  pixels: GeneralImagePixels,
  operationRaster: GeneralImageRetainedOperationRaster,
): void {
  nativePreviewOperationRasters.set(pixels, operationRaster);
}

/** Reads the retained operation plan bound to a preview raster, if any. */
export function getNativePreviewOperationRaster(
  pixels: GeneralImagePixels,
): GeneralImageRetainedOperationRaster | undefined {
  return nativePreviewOperationRasters.get(pixels);
}

/**
 * Returns true when every retained edit in an un-reframed execution replays at native photo
 * resolution on Keep (native ROI patches, live native adjustments, or placed assets whose
 * source pixels are not significantly upscaled in the native placement box).
 */
export function isNativeResolutionKeepExecution(
  execution: LayerProgramExecutionResult,
  nativeSize?: Size | null,
): boolean {
  if (execution.aborted || execution.reframeFrame !== null) return false;
  if (execution.retainedPatches.length === 0 && execution.retainedAdjustments.length === 0) return false;
  for (const patch of execution.retainedPatches) {
    if (patch.nativeRoi !== undefined) continue;
    const replay = patch.nativeReplay;
    // Compression repair reruns on native pixels or writes nothing (operationPlanRunner applyRetainedMaskedPatch).
    if (replay?.kind === 'compression-repair') continue;
    if (!replay || (replay.kind !== 'surface-asset' && replay.kind !== 'flat-asset')) return false;
    const { width: w, height: h } = patch.roi;
    let minX = w, minY = h, maxX = -1, maxY = -1;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        if (patch.alpha[y * w + x]! > 0) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < minX || maxY < minY) continue;
    const scaleX = nativeSize ? nativeSize.width / Math.max(1, patch.sourceSize.width) : 1;
    const scaleY = nativeSize ? nativeSize.height / Math.max(1, patch.sourceSize.height) : 1;
    const insetFrac = replay.kind === 'flat-asset' && replay.fit === 'corner-inset' ? 0.06 : 0;
    const nativeBoxW = Math.max(1, (maxX - minX + 1) * scaleX * (1 - 2 * insetFrac));
    const nativeBoxH = Math.max(1, (maxY - minY + 1) * scaleY * (1 - 2 * insetFrac));
    const assetScale = Math.min(nativeBoxW / Math.max(1, replay.asset.width), nativeBoxH / Math.max(1, replay.asset.height));
    if (assetScale > NATIVE_ASSET_UPSCALE_LIMIT) return false;
  }
  return true;
}

/**
 * Translates an executed `LayerProgram` into a `GeneralImageRetainedOperationRaster`
 * whose pixel patches replay at native resolution with detail transfer and whose
 * `adjust` layers commit as live non-destructive editor adjustment layers with native masks.
 */
export function buildLayerProgramOperationRaster(
  execution: LayerProgramExecutionResult,
  patchFeatherPx = 0,
  nativeSize?: Size | null,
  paidZones?: ReadonlyMap<string, PaidRemovalZone>,
  aiMadeLayerIds?: ReadonlySet<string>,
): GeneralImageRetainedOperationRaster {
  const expansion = execution.reframeFrame?.nativeExpansion ? execution.reframeFrame : null;
  const exterior = expansion ? generalImageFrameExtensionMask(expansion.transform) : null;
  const patches = new Map(execution.retainedPatches.map(patch => [patch.layerId, Object.freeze({
    kind: 'masked-patch' as const,
    patch: Object.freeze({
      sourceSize: Object.freeze({ ...patch.sourceSize }),
      roi: Object.freeze({ ...patch.roi }),
      patch: { width: patch.patch.width, height: patch.patch.height, data: patch.patch.data.slice() },
      workingSource: patch.workingSource
        ? { width: patch.workingSource.width, height: patch.workingSource.height, data: patch.workingSource.data.slice() }
        : null,
      mask: patch.alpha.slice(),
      band: patch.band.slice(),
      featherPx: patchFeatherPx,
      detail: patch.detail,
      ...(exterior && patch.section === 'post' && patch.alpha.every((value, index) =>
        value === 0 || exterior[(patch.roi.y + Math.floor(index / patch.roi.width)) * patch.sourceSize.width
          + patch.roi.x + index % patch.roi.width] === 255) ? { frameExteriorOnly: true as const } : {}),
      ...(patch.blend ? { blend: Object.freeze({ ...patch.blend }) } : {}),
      ...(patch.nativeRoi ? { nativeRoi: copyNativeRoiPatch(patch.nativeRoi) } : {}),
      ...(patch.nativeReplay ? { nativeReplay: copyLayerEdgeReplay(patch.nativeReplay) } : {}),
      ...(patch.nativeWriteLimit ? { nativeWriteLimit: patch.nativeWriteLimit } : {}),
      ...(patch.preserveAlpha ? { preserveAlpha: patch.preserveAlpha } : {}),
      ...(patch.preserveCoverage ? { preserveCoverage: patch.preserveCoverage } : {}),
      ...(patch.excludeDetailMask ? { excludeDetailMask: patch.excludeDetailMask.slice() } : {}),
      ...(patch.nativeProtection ? { nativeProtection: patch.nativeProtection } : {}),
      ...paidZoneLimits(patch.nativeWriteLimit, patch.nativeProtection, paidZones?.get(patch.layerId)),
      ...(aiMadeLayerIds?.has(patch.layerId) ? { aiMade: true as const } : {}),
    }),
  })]));
  const adjusted = new Map<string, GeneralImageRetainedMaskedAdjustment[]>();
  for (const adj of execution.retainedAdjustments) {
    const group = adjusted.get(adj.layerId) ?? [];
    group.push(Object.freeze({
      id: adj.id ?? adj.layerId,
      name: adj.name,
      node: adj.node,
      ...(adj.curveSampling ? { curveSampling: adj.curveSampling } : {}),
      roi: adj.roi,
      mask: adj.mask.slice(),
      maskSize: Object.freeze({ ...adj.maskSize }),
      ...(adj.nativeWriteLimit ? { nativeWriteLimit: adj.nativeWriteLimit } : {}),
    }));
    adjusted.set(adj.layerId, group);
  }

  const programSteps: GeneralImageRetainedLayerStep[] = [];
  const adjustments: GeneralImageRetainedMaskedAdjustment[] = [];
  for (const section of ['pre', 'post'] as const) {
    if (section === 'post' && execution.reframeFrame) {
      programSteps.push(Object.freeze({ kind: 'frame', frame: execution.reframeFrame }));
    }
    const traces = execution.traces.filter(trace => trace.section === section);
    const layerIds = traces.length > 0
      ? traces.map(trace => trace.layerId)
      : [...new Set([...execution.retainedPatches, ...execution.retainedAdjustments]
          .filter(layer => layer.section === section).map(layer => layer.layerId))];
    for (const id of layerIds) {
      const patch = patches.get(id);
      if (patch) programSteps.push(patch);
      for (const adj of adjusted.get(id) ?? []) {
        if (!adj.mask?.some(value => value !== 0)) continue;
        programSteps.push(Object.freeze({ kind: 'adjust', adjustment: adj }));
        const frame = section === 'pre' ? execution.reframeFrame : null;
        const mask = frame?.crop || frame?.resizeSource
          ? warpRetainedFrameMaskOnto(adj.mask, frame, adj.maskSize, frame.transform.output)
          : frame ? warpGeneralImageFrameMask(frame.mirror ? mirrorGeneralImageFrameMask(adj.mask, adj.maskSize, frame.mirror, frame.transform.source) : adj.mask,
            frame.transform).mask : adj.mask;
        if (mask.some(value => value !== 0)) {
          const maskSize = frame?.transform.output ?? adj.maskSize;
          // Whole-photo adjustment-only Keep reads the native raster when a native limit is present.
          // The publication mask is derived from programSteps, which still carry the actual write limits.
          const requiresNative = !adj.nativeWriteLimit && !execution.reframeFrame && nativeSize
            && canSnapRetainedMask(maskSize.width, maskSize.height, nativeSize.width, nativeSize.height)
            && mask.some(value => value !== mask[0]);
          adjustments.push(Object.freeze({ ...adj, mask, maskSize,
            ...(requiresNative ? { nativeWriteLimit: (roi: PixelRect) => new Uint8Array(roi.width * roi.height).fill(255) } : {}),
          }));
        }
      }
    }
  }

  return Object.freeze({
    steps: Object.freeze(programSteps.filter(step => step.kind !== 'adjust')),
    programSteps: Object.freeze(programSteps),
    ...(execution.productInterior ? { productInterior: execution.productInterior } : {}),
    tone: Object.freeze([]),
    ...(adjustments.length > 0 ? { adjustments: Object.freeze(adjustments) } : {}),
  });
}

/** Projects a working-grid zone mask onto a native ROI with the photo-grid nearest rule Keep uses. */
function projectZoneMask(zone: PaidRemovalZone, mask: Uint8Array, roi: PixelRect, size: Size): Uint8Array {
  const out = new Uint8Array(roi.width * roi.height);
  const { frameSize, roi: zr } = zone;
  for (let y = 0; y < roi.height; y++) {
    const sy = Math.floor((roi.y + y + 0.5) * frameSize.height / size.height) - zr.y;
    if (sy < 0 || sy >= zr.height) continue;
    for (let x = 0; x < roi.width; x++) {
      const sx = Math.floor((roi.x + x + 0.5) * frameSize.width / size.width) - zr.x;
      if (sx >= 0 && sx < zr.width && mask[sy * zr.width + sx]) out[y * roi.width + x] = 255;
    }
  }
  return out;
}

/**
 * A paid soft-zone patch writes at native size only inside its zone (and where it followed a lifted shadow: the patch's
 * own write limit holds only the pixels it changed) and never on protect, whatever
 * alpha the carrier blend produced; the core keeps full coverage (no native softening).
 */
function paidZoneLimits(
  writeLimit: GeneralImageRetainedLayerStepPatch['nativeWriteLimit'],
  protection: GeneralImageRetainedLayerStepPatch['nativeProtection'],
  zone: PaidRemovalZone | undefined,
) {
  if (!zone) return {};
  return {
    preserveAlpha: true as const,
    preserveCoverage: true as const,
    nativeWriteLimit: (roi: PixelRect, raster: RgbaImage) => {
      const allowed = projectZoneMask(zone, removalZoneReach(zone), roi, raster);
      const blocked = projectZoneMask(zone, zone.protect, roi, raster);
      const prior = writeLimit?.(roi, raster);
      for (let i = 0; i < allowed.length; i++) {
        if (blocked[i]) allowed[i] = 0;
        else if (prior) allowed[i] = Math.min(allowed[i]!, prior[i] ?? 0);
      }
      return allowed;
    },
    nativeProtection: (roi: PixelRect, size: Size) => {
      const blocked = projectZoneMask(zone, zone.protect, roi, size);
      if (!protection) return blocked;
      const prior = protection(roi, size);
      if (!prior || prior.length !== blocked.length) return null;
      for (let i = 0; i < blocked.length; i++) if (prior[i]) blocked[i] = 255;
      return blocked;
    },
  };
}

type GeneralImageRetainedLayerStepPatch = Extract<GeneralImageRetainedLayerStep, { kind: 'masked-patch' }>['patch'];

/**
 * Issues a signed `GeneralImageFrameKeep` receipt from an executed preview `LayerProgram`
 * so `GeneralImageCanvasPort.publish` replays raster patches at native size and commits
 * live masked adjustment nodes in one atomic History command with exact Undo.
 */
export function issueLayerProgramFrameKeep(input: IssueLayerProgramFrameKeepInput): IssuedLayerProgramKeep | null {
  const { binding, sourcePixels, execution, nativeSize } = input;
  if (execution.aborted) return null;
  const encoded = encodeGeneralImagePixels(execution.raster.width, execution.raster.height, execution.raster.data);
  if (!encoded) return null;
  const pixels = Object.freeze(encoded);
  const operationRaster = buildLayerProgramOperationRaster(execution, input.patchFeatherPx ?? 0, nativeSize, input.paidZones, input.aiMadeLayerIds);

  const requestedSize = execution.reframeFrame?.requestedSize ?? nativeSize ?? null;
  const transform = execution.reframeFrame?.transform ?? parseGeneralImageFrameTransform({
    source: { width: sourcePixels.width, height: sourcePixels.height },
    output: { width: pixels.width, height: pixels.height },
    centerX: sourcePixels.width / 2,
    centerY: sourcePixels.height / 2,
    scale: Math.min(pixels.width / sourcePixels.width, pixels.height / sourcePixels.height),
    rotation: 0,
  });
  if (!transform) return null;

  const frameKeep = issueGeneralImageFrameKeep({
    binding,
    source: sourcePixels,
    pixels,
    transform,
    requestedSize: requestedSize ? Object.freeze({ ...requestedSize }) : null,
    ...(execution.reframeFrame?.resizeSource ? { resizeSource: execution.reframeFrame.resizeSource } : {}),
    subjectMask: null,
    operationRaster,
  });

  return Object.freeze({ pixels, frameKeep, operationRaster });
}

/** Covers the retained edits, or just the specified patches when checking generative scope. */
export function layerProgramKeepRegion(execution: LayerProgramExecutionResult, source: Size, patchIds?: ReadonlySet<string>): Uint8Array {
  const alpha = new Uint8Array(source.width * source.height);
  const frame = execution.reframeFrame;
  const postAlpha = frame ? new Uint8Array(frame.transform.output.width * frame.transform.output.height) : alpha;
  for (const patch of execution.retainedPatches) {
    if (patchIds && !patchIds.has(patch.layerId)) continue;
    const output = patch.section === 'post' ? postAlpha : alpha;
    unionLayerProgramPatchMask(output, patch.sourceSize.width, patch.roi, patch.alpha);
  }
  for (const adjustment of patchIds ? [] : execution.retainedAdjustments) {
    const output = adjustment.section === 'post' ? postAlpha : alpha;
    for (let index = 0; index < output.length; index += 1) {
      output[index] = Math.max(output[index]!, adjustment.mask[index]!);
    }
  }
  if (frame) {
    const unwarped = unwarpRetainedFrameMask(postAlpha, frame);
    const original = frame.mirror ? unmirrorGeneralImageFrameMask(unwarped, frame.transform.source, frame.mirror, frame.transform.source) : unwarped;
    for (let index = 0; index < alpha.length; index += 1) alpha[index] = Math.max(alpha[index]!, original[index]!);
  }
  return alpha;
}

type RetainedPublicationLayer =
  | Readonly<{ kind: 'adjust'; adjustment: GeneralImageRetainedMaskedAdjustment }>
  | Readonly<{ kind: 'raster'; raster: RgbaImage; x: number; y: number; erase: boolean; aiMade?: true }>;

/**
 * The pixels of `after` that `before` lacks, and every one in `written`: the adjustments under this layer hold values past
 * white, so a written pixel left out for having the same byte would show through a later darkening as a speck.
 */
function patchLayers(before: RgbaImage, after: RgbaImage, written?: Uint8Array, aiMade?: true): readonly RetainedPublicationLayer[] {
  const { width, height } = before;
  let left = width, top = height, right = -1, bottom = -1;
  const changed = (offset: number) => Boolean(written?.[offset >> 2])
    || before.data[offset] !== after.data[offset] || before.data[offset + 1] !== after.data[offset + 1]
    || before.data[offset + 2] !== after.data[offset + 2] || before.data[offset + 3] !== after.data[offset + 3];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!changed((y * width + x) * 4)) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  if (right < left) return [];
  const w = right - left + 1, h = bottom - top + 1;
  const data = new Uint8Array(w * h * 4);
  let erase: Uint8Array | null = null;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const from = ((top + y) * width + left + x) * 4;
      const to = (y * w + x) * 4;
      if (!changed(from)) continue;
      data[to] = after.data[from]!;
      data[to + 1] = after.data[from + 1]!;
      data[to + 2] = after.data[from + 2]!;
      data[to + 3] = after.data[from + 3]!;
      if (before.data[from + 3]! > 0 && after.data[from + 3]! < 255) {
        erase ??= new Uint8Array(data.length);
        erase[to + 3] = 255;
      }
    }
  }
  // The patch carries the already composited pixel. Erase under translucent pixels so alpha
  // is replaced exactly and earlier editable adjustments still see their complete inputs.
  const at = (bytes: Uint8Array, isErase: boolean) => ({
    kind: 'raster' as const, raster: { width: w, height: h, data: bytes }, x: left, y: top, erase: isErase,
    ...(aiMade && !isErase ? { aiMade } : {}),
  });
  return erase ? [at(erase, true), at(data, false)] : [at(data, false)];
}

type ModelFrame = Readonly<{ raster: RgbaImage; output: Size; frame: GeneralImageRetainedFrame }>;

function* renderPublication(
  source: RgbaImage,
  steps: readonly GeneralImageRetainedLayerStep[],
  permission?: Uint8Array,
  productInterior?: CompositeProductInterior,
) {
  const frame = steps.find(step => step.kind === 'frame')?.frame;
  const framedSize = frame?.requestedSize ?? frame?.transform.output;
  // Every step copies on write, so a raster never changes after it is yielded: upscale each one once per run.
  const upscaled = new Map<RgbaImage, RgbaImage>();
  function* frameRaster(raster: RgbaImage): Generator<ModelFrame | OwnDetailJob, RgbaImage, RgbaImage> {
    if (!frame || !framedSize) return raster;
    if (!retainedLayerUpscale(frame)) return renderRetainedOperationFrame(raster, framedSize, frame);
    const known = upscaled.get(raster);
    if (known) return known;
    const result: RgbaImage = yield { raster, output: framedSize, frame };
    upscaled.set(raster, result);
    return result;
  }
  const retainedTransform = frame && framedSize ? retainedFrameTransform(frame, source, framedSize) : null;
  const frameMask = (mask: Uint8Array) => {
    if (frame?.resizeSource && framedSize) return warpRetainedFrameMaskOnto(mask, frame, source, framedSize, mask === permission);
    // A mirrored frame flips the source first, so a source-grid mask follows its pixels before the warp.
    const placed = frame?.mirror ? mirrorGeneralImageFrameMask(mask, source, frame.mirror, frame.transform.source) : mask;
    return retainedTransform && framedSize ? warpGeneralImageFrameMaskOnto(placed, retainedTransform, source, framedSize) : placed;
  };
  const hasExteriorPatch = steps.some(step => step.kind === 'masked-patch' && step.patch.frameExteriorOnly);
  const exterior = hasExteriorPatch && frame?.nativeExpansion && retainedTransform && framedSize
    ? generalImageFrameExtensionMask(retainedTransform, framedSize) : undefined;
  let current = startFromBytes(source);
  let base = current;
  let preReframe = source;
  let postReframe: RgbaImage | null = null;
  let postPermission: Uint8Array | undefined;
  let activePermission = permission;
  let hasAdjustment = false;
  let baseAiMade = false;
  const layers: RetainedPublicationLayer[] = [];
  for (const [index, step] of steps.entries()) {
    if (step.kind === 'frame') {
      preReframe = current;
      current = yield* frameRaster(current);
      base = base === preReframe ? current : yield* frameRaster(base);
      postReframe = current;
      activePermission = permission ? frameMask(permission) : undefined;
      postPermission = activePermission && exterior ? activePermission.slice() : activePermission;
      if (postPermission && exterior) {
        // The source permission cannot describe pixels that did not exist before the frame.
        for (let i = 0; i < exterior.length; i += 1) if (exterior[i]) postPermission[i] = 255;
      }
    } else if (step.kind === 'adjust') {
      const mask = nativeRetainedAdjustmentMask(step.adjustment, current, activePermission);
      if (!mask.some(Boolean)) continue;
      current = applyNativeRetainedAdjustment(current, step.adjustment, mask,
        { reuseSource: true, last: !steps.slice(index + 1).some(later => later.kind === 'adjust') });
      const projection = postReframe ? mask : frameMask(mask);
      if (projection.some(Boolean)) {
        layers.push({
          kind: 'adjust',
          adjustment: { ...step.adjustment, mask: projection, maskSize: framedSize ?? source },
        });
        hasAdjustment = true;
      }
    } else {
      const before = current;
      const written: WrittenPixels[] = [];
      current = applyRetainedMaskedPatch(current, step.patch,
        step.patch.frameExteriorOnly ? exterior : activePermission, false, postReframe ? frame : undefined,
        region => written.push(region));
      const own = postReframe ? null : ownDetailJob(before, current, step.patch, written);
      if (own) current = withOwnDetail(current, written[0]!, yield own);
      carryLinearSteps(before, current, written);
      const { aiMade } = step.patch;
      if (!hasAdjustment) {
        base = current;
        baseAiMade ||= Boolean(aiMade) && before !== current;
      } else if (before !== current) {
        const mask = new Uint8Array(current.width * current.height);
        eachWrittenPixel(current, written, pixel => { mask[pixel] = 255; });
        if (postReframe) layers.push(...patchLayers(before, current, mask, aiMade));
        else layers.push(...patchLayers(yield* frameRaster(before), yield* frameRaster(current), frameMask(mask), aiMade));
      }
    }
  }
  if (productInterior) {
    const restored = restoreCompositeProduct(source, current, productInterior);
    if (hasAdjustment) layers.push(...patchLayers(current, restored));
    else base = restored;
    current = restored;
  }
  return {
    base, baseAiMade, layers,
    sourceAfter: postReframe ? preReframe : current,
    postReframe, postPermission, after: current,
  };
}

/** Builds native raster resources and live adjustment layers in their original execution order. */
export function renderLayerProgramPublication(
  source: RgbaImage, steps: readonly GeneralImageRetainedLayerStep[], permission?: Uint8Array,
  productInterior?: CompositeProductInterior,
) {
  const render = renderPublication(source, steps, permission, productInterior);
  let step = render.next();
  while (!step.done) {
    if (!('frame' in step.value)) { step = render.next(renderOwnDetail(step.value)); continue; }
    const { raster, output, frame } = step.value;
    step = render.next(renderRetainedOperationFrame(raster, output, frame));
  }
  return step.value;
}

/** Re-run the on-device model when native pre-frame pixels differ from the admitted preview. */
export async function renderNativeLayerProgramPublication(
  source: RgbaImage, steps: readonly GeneralImageRetainedLayerStep[], signal: AbortSignal, permission?: Uint8Array,
  productInterior?: CompositeProductInterior,
): Promise<ReturnType<typeof renderLayerProgramPublication>> {
  signal.throwIfAborted();
  if (steps.some(step => step.kind === 'masked-patch' && step.patch.nativeReplay?.kind === 'component-local')) await preloadComponentLocalFill();
  signal.throwIfAborted();
  const render = renderPublication(source, steps, permission, productInterior);
  let step = render.next();
  while (!step.done) {
    if (!('frame' in step.value)) {
      const { width, height } = step.value.photo, data = await preparePixelsInWorker({ kind: 'ownDetail', job: step.value });
      signal.throwIfAborted();
      step = render.next({ width, height, data });
      continue;
    }
    const { raster, output, frame } = step.value;
    const retained = retainedLayerUpscale(frame)!;
    const result = replayLayerUpscale(frame, raster, output)
      ?? await renderLayerUpscaleRaster(raster, output, retained.upscale, signal);
    signal.throwIfAborted();
    step = render.next(result);
  }
  return step.value;
}
