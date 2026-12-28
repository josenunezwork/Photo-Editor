import { PHOTO_MEND_METHOD, photoMendParams } from '@/lib/photoBlurShape';
import { blurToUndo } from '@/lib/automation/agent/creativePartner/photoSharpness';
import { withLayerFingerprintV1 } from '@/lib/automation/agent/creativePartner/keptLookMemory';
import type { CropOperation, DocumentGeometryOperation, DocumentGeometryPlan } from '@/lib/document/documentGeometry';
import { planDocumentGeometryResources, transformDocumentGeometryResourceBundle, type DocumentGeometryResourceWork } from '@/engine/documentGeometryResources';
import { disposeAgentDocumentGeometryResourceBundle, type AgentDocumentGeometryResourceBundle } from '@/engine/agentDocumentGeometryResources';
import { MAX_RAW_TEXTURE_SNAPSHOT_BYTES, RAW_TEXTURE_SNAPSHOT_ORIGIN, RAW_TEXTURE_SNAPSHOT_VERSION } from '@/engine/gl/rawTextureSnapshot';
import type { TransientLayerResourceRequestV1 } from '@/lib/shell/transientResourcePlane';
import { layerQuadFromCorners } from '@/lib/layer/layerQuad';
import { layerRotationCenter } from '@/lib/layer/layerTransform';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { layerUnitMap, rebaseAdjustmentAreas, remapAdjustmentAreas, unitRectMap } from '@/model/AdjustmentArea';
import type { LayoutTransform } from '@/lib/marketplace/layout';
import type { CreativeAssignmentNativeEffectIdV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { Compositor } from '@/engine/Compositor';
import { scaleAdjustmentEffectsForPreview } from '@/engine/askDraftPreview';
import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { describeCreativeAssignmentProgramV1, readCreativeAssignmentProgramV1, updateCreativeAssignmentProgramV1, writeCreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentProgram';
import {
  cropOutputForV1,
  cropRectFromOperationV1,
  type CropOperationValueV1,
  type DenoiseOperationValueV1,
  type StraightenOperationValueV1,
} from '@/lib/automation/agent/creativePartner/geometryAndNoise';
import { findSubjectBackdropV1 } from '@/lib/automation/agent/creativePartner/regions/backgroundReplacement';
import { CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import { cutoutBorderStatistics } from '@/lib/marketplace/cutoutDetails';
import { estimateStudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import { resampleBilinear } from '@/lib/bilinearResample';
import { srgbToLinear } from '@/lib/color/color';
import { addSubjectContactShadow, buildRebuiltShadowField, encodeLinearFrameFast, frameSubjectOnBackground, replaceSubjectBackground, upsampleAlpha8Bilinear, wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import type { Document } from '@/model/Document';
import { createAdjustmentLayer, createId, createRasterLayer, type Layer } from '@/model/Layer';
import { layerWithMappedAreas } from '@/lib/layer/layerSetTransform';
import { canApplyCropTip, constrainRotatedCrop, cropOutputRect, documentForCropRotation } from '@/tools/cropGeometry';
import { MAX_CROP_TIP } from '@/tools/cropOutput';
import { mapLayerMaskOffset } from '@/lib/document/documentReorientation';
import { noteFullFrame } from '@/ui/canvas/keptPixelBounds';
import type { WholeLayerFilterWorkerHost } from '@/ui/canvas/pixelOps/wholeLayerFilterWorkerHost';
import { hasLocalizedJpegRoi, jpegRepairPlanStrength } from '@/ui/canvas/pixelOps/wholeLayerFilterWorkerProtocol';

/** Draft size for noise reduction: about twice a desktop view of the photo, so fine texture that Keep leaves also shows in the draft. */
export const CREATIVE_PARTNER_DENOISE_DRAFT_EDGE_V1 = 1792;

/** Which blur a sharpening undoes, in pixels of the photo, and how much of it. */
export type DeblurRequestV1 = NonNullable<ReturnType<typeof blurToUndo>>;

export type DenoiseKernelRunnerV1 = (
  /** Handed on to the worker: the buffer is empty afterwards. */
  pixels: Uint8Array,
  width: number,
  height: number,
  /** 0 leaves the noise. */
  h: number,
  signal: AbortSignal,
  deblur?: DeblurRequestV1,
) => Promise<Uint8Array | null>;

export type FrameSubjectOperationValueV1 = Extract<CreativeAssignmentOperationValueV1, { kind: 'frame-subject' }>;
export type FloorShadowOperationValueV1 = Extract<CreativeAssignmentOperationValueV1, { kind: 'floor-shadow' }>;

export interface SubjectFrameRenderContextV1 {
  readonly getWorking: (signal: AbortSignal) => Promise<Readonly<{ width: number; height: number; alpha: Uint8Array; sourceAlphaCutout?: boolean }> | null>;
  readonly getFullAlpha: (signal: AbortSignal) => Promise<Uint8Array | null>;
}

export interface SplitCreativeAssignmentGraphV1 {
  readonly mappedGraph: CreativeAssignmentGraphV1;
  readonly crop: CropOperationValueV1 | null;
  readonly straighten: StraightenOperationValueV1 | null;
  /** Work on the photo's own pixels before every look: less noise, then the blur undone. Either may be alone. */
  readonly denoise: (DenoiseOperationValueV1 & Readonly<{ deblur?: DeblurRequestV1 }>) | null;
  readonly frameSubject: FrameSubjectOperationValueV1 | null;
  readonly floorShadow: FloorShadowOperationValueV1 | null;
  readonly markRemoval: Extract<CreativeAssignmentGraphV1['operations'][number], { kind: 'mark-removal' }> | null;
  /** “Lift this” / “duplicate this”: the marked region's pixels onto a new layer at Keep; the draft changes nothing. */
  readonly layerFromArea: Readonly<{ cut: boolean; regionId: string }> | null;
  readonly backdropRgb: readonly [number, number, number] | null;
  /** The background is removed in the same draft: the product is moved or shaded with nothing behind it. */
  readonly transparentBackdrop: boolean;
  readonly changesDocumentPixelsOrGeometry: boolean;
}

const PIXELS_STAY_KINDS: ReadonlySet<string> = new Set(['crop', 'straighten', 'frame-subject', 'floor-shadow', 'mark-removal', 'layer-from-area']);

export function splitCreativeAssignmentGraphV1(graph: CreativeAssignmentGraphV1): SplitCreativeAssignmentGraphV1 {
  const program = readCreativeAssignmentProgramV1(graph);
  const operations = program?.pre.map(layer => layer.operation) ?? graph.operations;
  let crop: CropOperationValueV1 | null = null;
  let straighten: StraightenOperationValueV1 | null = null;
  let denoise: DenoiseOperationValueV1 | null = null;
  let deblur: DeblurRequestV1 | null = null;
  // Beside a new frame, a removal or a lift the photo keeps its pixels, and the same step only draws edges harder.
  const pixelsStay = graph.protection !== null || operations.some(op => PIXELS_STAY_KINDS.has(op.kind));
  let frameSubject: FrameSubjectOperationValueV1 | null = null;
  let floorShadow: FloorShadowOperationValueV1 | null = null;
  let markRemoval: SplitCreativeAssignmentGraphV1['markRemoval'] = null;
  let layerFromArea: SplitCreativeAssignmentGraphV1['layerFromArea'] = null;
  const backdrop = operations.some(op => op.kind === 'frame-subject' || op.kind === 'floor-shadow')
    ? findSubjectBackdropV1(graph) : null;
  const mappedOperations = operations.filter(op => {
    if (op.kind === 'crop') {
      if (op.leftPixels > 0 || op.topPixels > 0 || op.rightPixels > 0 || op.bottomPixels > 0 || (op.outputSquarePixels ?? 0) > 0) {
        const { instanceId: _id, scope: _scope, ...value } = op;
        crop = value;
      }
      return false;
    }
    if (op.kind === 'straighten') {
      if (op.angleMillidegrees !== 0 || (op.tipMillidegrees ?? 0) !== 0) {
        const { instanceId: _id, scope: _scope, ...value } = op;
        straighten = value;
      }
      return false;
    }
    if (op.kind === 'sharpen' && op.scope.kind === 'whole-photo' && !pixelsStay) {
      deblur = blurToUndo(op);
      if (deblur) return false;
    }
    if (op.kind === 'denoise') {
      if (op.denoisePermille > 0) {
        const { instanceId: _id, scope: _scope, ...value } = op;
        denoise = value;
      }
      return false;
    }
    if (op.kind === 'frame-subject') {
      const { instanceId: _id, scope: _scope, ...value } = op;
      frameSubject = value;
      return false;
    }
    if (op.kind === 'floor-shadow') {
      const { instanceId: _id, scope: _scope, ...value } = op;
      floorShadow = value;
      return false;
    }
    if (op.kind === 'mark-removal') {
      if (op.retouchPermille > 0) markRemoval = op;
      return false;
    }
    if (op.kind === 'layer-from-area') {
      if (op.scope.kind === 'region') layerFromArea = { cut: op.cut === 1, regionId: op.scope.regionId };
      return false;
    }
    return op.instanceId !== backdrop?.instanceId && CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1.includes(op.kind);
  });
  const cleaning = deblur ? { ...(denoise ?? { kind: 'denoise' as const, denoisePermille: 0 }), deblur } : denoise as DenoiseOperationValueV1 | null;
  // A region only the backdrop fill or a new layer used compiles to nothing; its mask stays with the candidate.
  const splitRegionIds = new Set([backdrop?.scope.regionId, (layerFromArea as SplitCreativeAssignmentGraphV1['layerFromArea'])?.regionId].filter(id => id !== undefined));
  const mappedRegions = splitRegionIds.size > 0 ? graph.regions.filter(region => !splitRegionIds.has(region.regionId)
    || mappedOperations.some(op => op.scope.kind === 'region' && op.scope.regionId === region.regionId)
    || graph.protection?.regionId === region.regionId) : graph.regions;
  let mappedGraph = graph;
  if (mappedOperations.length !== operations.length || mappedRegions !== graph.regions) {
    const mapped = program && updateCreativeAssignmentProgramV1(program, mappedOperations, mappedRegions);
    if (mapped && program) {
      const intent = program.intent.filter(item => mapped.pre.some(layer => layer.id === item.layerId));
      mappedGraph = writeCreativeAssignmentGraphV1(describeCreativeAssignmentProgramV1(mapped, intent, program.steerEpoch));
    } else {
      mappedGraph = { ...graph, operations: mappedOperations, regions: mappedRegions };
    }
  }
  return {
    mappedGraph,
    crop,
    straighten,
    denoise: cleaning,
    frameSubject,
    floorShadow,
    markRemoval,
    layerFromArea,
    backdropRgb: backdrop?.transparentPermille === 0 ? [backdrop.redByte, backdrop.greenByte, backdrop.blueByte] : null,
    transparentBackdrop: backdrop?.transparentPermille === 1000,
    changesDocumentPixelsOrGeometry: crop !== null || straighten !== null || cleaning !== null || frameSubject !== null || floorShadow !== null || markRemoval !== null || layerFromArea !== null,
  };
}

export function denoiseFilterStrengthHV1(denoisePermille: number): number {
  if (denoisePermille <= 0) return 0;
  return Math.max(2, Math.min(64, Math.round((Math.max(0, Math.min(1000, denoisePermille)) / 1000) * 64)));
}

/** Scales localized pasted-picture ROI bounds from native pixels to draft pixels for fast preview NLM. */
function scaleJpegPlanRois(encoded: string, sx: number, sy: number, maxW: number, maxH: number): string {
  return encoded.split(';').map((chunk) => {
    const p = chunk.split(',');
    if (p.length !== 11) return chunk;
    const x0 = Math.max(0, Math.min(maxW - 1, Math.floor(Number(p[7]) * sx)));
    const y0 = Math.max(0, Math.min(maxH - 1, Math.floor(Number(p[8]) * sy)));
    const x1 = Math.min(maxW, Math.max(x0 + 1, Math.ceil(Number(p[9]) * sx)));
    const y1 = Math.min(maxH, Math.max(y0 + 1, Math.ceil(Number(p[10]) * sy)));
    return [...p.slice(0, 7), x0, y0, x1, y1].join(',');
  }).join(';');
}

export type DenoiseNativePreviewRunnerV1 = (input: Readonly<{
  nativePixels: Uint8Array;
  nativeWidth: number;
  nativeHeight: number;
  targetWidth: number;
  targetHeight: number;
  h: number;
  signal: AbortSignal;
  sourceKey?: string;
  transferOwned?: boolean;
}>) => Promise<Readonly<{ pixels: Uint8Array | null; jpegGridDetected: boolean }> | null>;

/** Lets the window draw and answer between two pieces of work. */
const pause = () => new Promise<void>(resolve => { setTimeout(resolve, 0); });

/** Tells two readings of the photo's pixels apart (FNV-1a over whole pixels), a few milliseconds at a time. */
async function sumOfPixels(pixels: Uint8Array): Promise<number> {
  const whole = new Uint32Array(pixels.buffer, pixels.byteOffset, pixels.byteLength >> 2), piece = 4_000_000;
  let sum = 0x811c9dc5;
  for (let from = 0; from < whole.length; from += piece) {
    for (let i = from, end = Math.min(whole.length, from + piece); i < end; i += 1) sum = Math.imul(sum ^ whole[i]!, 0x01000193);
    await pause();
  }
  return sum >>> 0;
}

export function createSessionDenoiseRunnerV1(
  customRunner?: DenoiseKernelRunnerV1,
  getSourceKey?: () => string,
): Readonly<{
  run: DenoiseKernelRunnerV1;
  preparePreview?: DenoiseNativePreviewRunnerV1;
  peekMeasuredJpeg?: (sourceKey: string) => boolean | null;
  takePendingNative?: (sourceKey: string) => Readonly<{ width: number; height: number; data: Uint8Array }> | null;
  clearPendingNative?: () => void;
  measureNative?: (input: Readonly<{
    sourceKey: string;
    nativePixels: Uint8Array;
    nativeWidth: number;
    nativeHeight: number;
    signal: AbortSignal;
    transferOwned?: boolean;
  }>) => Promise<boolean | null>;
  setJpegRepairMode: (active: boolean) => void;
  hasDetectedJpegGrid: () => boolean | null;
  dispose: () => void;
}> {
  if (customRunner) {
    return { run: customRunner, setJpegRepairMode: () => {}, hasDetectedJpegGrid: () => null, dispose: () => {} };
  }
  let workerHost: WholeLayerFilterWorkerHost | null = null;
  let loadingHost: Promise<WholeLayerFilterWorkerHost | null> | null = null;
  let disposed = false;
  let lastJpegGridDetected: boolean | null = null;
  let jpegRepairMode = false;
  let cachedMeasure: Readonly<{
    sourceKey: string;
    width: number;
    height: number;
    noise: string;
    jpegRepair: string;
  }> | null = null;
  let pendingNative: Readonly<{
    sourceKey: string;
    width: number;
    height: number;
    pixels: Uint8ClampedArray;
  }> | null = null;
  // A draft that undoes a blur is worked out at full size, because less would not show it; Keep then takes that result.
  let undone: Readonly<{ key: string; output: Uint8Array }> | null = null;

  const ensureHost = async (): Promise<WholeLayerFilterWorkerHost | null> => {
    if (disposed) return null;
    if (workerHost) return workerHost;
    loadingHost ??= import('@/ui/canvas/pixelOps/wholeLayerFilterWorkerFactory')
      .then(({ createWholeLayerFilterWorkerHost }) => {
        if (disposed) return null;
        // The person waits for this one job, so it may take more of a large machine than a filter window's preview.
        workerHost = createWholeLayerFilterWorkerHost({ maxBandWorkers: 16 });
        return workerHost;
      })
      .catch(() => null);
    return loadingHost;
  };

  const runOnHost = async (
    host: WholeLayerFilterWorkerHost,
    pixels: Uint8ClampedArray,
    width: number,
    height: number,
    params: Readonly<Record<string, boolean | number | string>>,
    signal: AbortSignal,
    resampleTo?: Readonly<{ width: number; height: number }>,
    method = 'denoiseImage',
  ): Promise<Readonly<{ width: number; height: number; data: Uint8ClampedArray }> | null> => {
    if (disposed || signal.aborted) return null;
    if (host.busy) {
      host.cancel('Superseded Ask denoise preview.');
    }
    const identity = host.nextIdentity('ask-denoise', 'base', 0);
    const outcome = await host.run(
      {
        identity,
        method,
        params,
        width,
        height,
        pixels,
        ...(resampleTo ? { resampleTo } : {}),
      },
      signal,
    );
    if (outcome.kind !== 'ok' || signal.aborted) return null;
    return { width: outcome.width, height: outcome.height, data: outcome.data };
  };

  const toOwnedClamped = (pixels: Uint8Array, transferOwned: boolean): Uint8ClampedArray => {
    if (transferOwned && pixels.byteOffset === 0 && pixels.byteLength === pixels.buffer.byteLength) {
      return new Uint8ClampedArray(pixels.buffer);
    }
    const copy = new Uint8ClampedArray(pixels.length);
    copy.set(pixels);
    return copy;
  };

  /** The menu's own filter with the widest window; `grainWindow` lets the worker narrow it by the grain that was measured. */
  const cleanParams = (h: number, noise: string, jpegRepair: string): Record<string, number | string> => ({
    patchRadius: 4, searchRadius: 7, grainWindow: 1, h, noise, jpegRepair, ...(jpegRepairMode ? { jpegMode: 1 } : {}),
  });

  const measureWithHost = async (
    host: WholeLayerFilterWorkerHost,
    sourceKey: string | undefined,
    nativePixels: Uint8Array,
    nativeWidth: number,
    nativeHeight: number,
    signal: AbortSignal,
    transferOwned = false,
  ): Promise<Readonly<{ noise: string; jpegRepair: string; pixels: Uint8ClampedArray }> | null> => {
    if (
      sourceKey
      && cachedMeasure
      && cachedMeasure.sourceKey === sourceKey
      && cachedMeasure.width === nativeWidth
      && cachedMeasure.height === nativeHeight
    ) {
      return {
        noise: cachedMeasure.noise,
        jpegRepair: cachedMeasure.jpegRepair,
        pixels: toOwnedClamped(nativePixels, transferOwned),
      };
    }
    if (typeof host.measurePhotoDenoise !== 'function') return null;
    if (host.busy) {
      host.cancel('Superseded Ask denoise preview.');
    }
    const measured = await host.measurePhotoDenoise(
      {
        identity: host.nextIdentity('ask-denoise-measure', 'base', 0),
        width: nativeWidth,
        height: nativeHeight,
        pixels: toOwnedClamped(nativePixels, transferOwned),
      },
      signal,
    );
    if (!measured || disposed || signal.aborted) return null;
    if (sourceKey) {
      cachedMeasure = {
        sourceKey,
        width: nativeWidth,
        height: nativeHeight,
        noise: measured.noise,
        jpegRepair: measured.jpegRepair,
      };
    }
    if (sourceKey) lastJpegGridDetected = measured.jpegRepair.length > 0;
    return measured;
  };

  return {
    setJpegRepairMode(active) {
      jpegRepairMode = active;
    },
    hasDetectedJpegGrid: () => lastJpegGridDetected,
    peekMeasuredJpeg(sourceKey) {
      if (!cachedMeasure || cachedMeasure.sourceKey !== sourceKey) return null;
      const detected = cachedMeasure.jpegRepair.length > 0;
      lastJpegGridDetected = detected;
      return detected;
    },
    takePendingNative(sourceKey) {
      const held = pendingNative;
      pendingNative = null;
      if (!held || held.sourceKey !== sourceKey) return null;
      return {
        width: held.width,
        height: held.height,
        data: new Uint8Array(held.pixels.buffer, held.pixels.byteOffset, held.pixels.byteLength),
      };
    },
    clearPendingNative() {
      pendingNative = null;
    },
    async measureNative({ sourceKey, nativePixels, nativeWidth, nativeHeight, signal, transferOwned }) {
      if (disposed || signal.aborted) return null;
      pendingNative = null;
      if (
        cachedMeasure
        && cachedMeasure.sourceKey === sourceKey
        && cachedMeasure.width === nativeWidth
        && cachedMeasure.height === nativeHeight
      ) {
        const detected = cachedMeasure.jpegRepair.length > 0;
        lastJpegGridDetected = detected;
        if (detected) pendingNative = { sourceKey, width: nativeWidth, height: nativeHeight, pixels: toOwnedClamped(nativePixels, Boolean(transferOwned)) };
        return detected;
      }
      const host = await ensureHost();
      if (!host || disposed || signal.aborted) return null;
      const measured = await measureWithHost(host, sourceKey, nativePixels, nativeWidth, nativeHeight, signal, transferOwned);
      if (!measured) return null;
      const detected = measured.jpegRepair.length > 0;
      // Hold the transferred-back buffer only until the immediately following preview pass consumes it.
      if (detected) pendingNative = { sourceKey, width: nativeWidth, height: nativeHeight, pixels: measured.pixels };
      return detected;
    },
    async preparePreview({ nativePixels, nativeWidth, nativeHeight, targetWidth, targetHeight, h, signal, sourceKey, transferOwned }) {
      if (disposed || signal.aborted) return null;
      const host = await ensureHost();
      if (!host || disposed || signal.aborted || typeof host.measurePhotoDenoise !== 'function') return null;
      const measured = await measureWithHost(host, sourceKey, nativePixels, nativeWidth, nativeHeight, signal, transferOwned);
      if (!measured || disposed || signal.aborted) return null;
      const jpegGridDetected = measured.jpegRepair.length > 0;
      lastJpegGridDetected = jpegGridDetected;
      const isNativeSize = nativeWidth === targetWidth && nativeHeight === targetHeight;
      if (!jpegGridDetected && !isNativeSize) {
        // Clean large photo: skip native-grid JPEG repair and let the caller denoise the fast 1792 px sample.
        return { pixels: null, jpegGridDetected: false };
      }
      if (isNativeSize) {
        const denoised = await runOnHost(
          host,
          measured.pixels,
          nativeWidth,
          nativeHeight,
          cleanParams(h, measured.noise, measured.jpegRepair),
          signal,
        );
        if (!denoised) return null;
        return {
          pixels: new Uint8Array(denoised.data.buffer, denoised.data.byteOffset, denoised.data.byteLength),
          jpegGridDetected,
        };
      }
      // Large JPEG-damaged photo: repair on the native grid in workers (scaling with `h`), then downsample to draft size.
      const jpegStrength = jpegRepairPlanStrength(measured.jpegRepair);
      const localized = jpegRepairMode && hasLocalizedJpegRoi(measured.jpegRepair);
      const repaired = await runOnHost(
        host,
        measured.pixels,
        nativeWidth,
        nativeHeight,
        { ...cleanParams(h, measured.noise, measured.jpegRepair), jpegOnly: 1 },
        signal,
        { width: targetWidth, height: targetHeight },
      );
      if (!repaired || disposed || signal.aborted) return null;
      const draftPixels = repaired.width === targetWidth && repaired.height === targetHeight
        ? repaired.data
        : resampleBilinear(repaired, targetWidth, targetHeight).data;
      if (jpegRepairMode && jpegStrength < 0.95) {
        return {
          pixels: new Uint8Array(draftPixels.buffer, draftPixels.byteOffset, draftPixels.byteLength),
          jpegGridDetected: true,
        };
      }
      // The squares are gone from the native grid; what is left is the grain, read on the reduced picture unless only a part is cleaned.
      const reduced = localized ? { noise: measured.noise, pixels: draftPixels }
        : await measureWithHost(host, undefined, new Uint8Array(draftPixels.buffer as ArrayBuffer, draftPixels.byteOffset, draftPixels.byteLength), targetWidth, targetHeight, signal, true);
      if (!reduced) return null;
      const denoised = await runOnHost(host, reduced.pixels, targetWidth, targetHeight, localized
        ? { ...cleanParams(h, reduced.noise, scaleJpegPlanRois(measured.jpegRepair, targetWidth / nativeWidth, targetHeight / nativeHeight, targetWidth, targetHeight)), jpegSkip: 1 }
        : { ...cleanParams(h, reduced.noise, ''), jpegMode: 0 }, signal);
      if (!denoised) return null;
      return {
        pixels: new Uint8Array(denoised.data.buffer, denoised.data.byteOffset, denoised.data.byteLength),
        jpegGridDetected: true,
      };
    },
    async run(pixels, width, height, h, signal, deblur) {
      if (disposed || signal.aborted) return null;
      const key = deblur ? JSON.stringify([width, height, h, deblur, jpegRepairMode, await sumOfPixels(pixels)]) : null;
      if (key !== null && undone?.key === key) return undone.output;
      const host = await ensureHost();
      if (!host || disposed || signal.aborted) return null;
      let data = toOwnedClamped(pixels, true);
      // The menu's default strength, 32, takes out as much as was measured.
      let mend = photoMendParams(h / 32, deblur) as Readonly<Record<string, number | string>>;
      // JPEG squares lie on the photo's own 8×8 grid and go before a blur is undone, which would draw them harder.
      if (!deblur || (jpegRepairMode && h > 0)) {
        const known = cachedMeasure && cachedMeasure.sourceKey === (getSourceKey?.() ?? cachedMeasure.sourceKey) ? cachedMeasure : null;
        const fullSize = known?.width === width && known.height === height;
        const measured = known && fullSize ? { ...known, pixels: data } : await measureWithHost(host, undefined, new Uint8Array(data.buffer), width, height, signal, true);
        if (!measured) return null;
        // A reduced picture has no 8×8 grid left to read: what the whole photo showed counts.
        const jpegRepair = known && !fullSize ? '' : measured.jpegRepair;
        const cleaned = await runOnHost(host, measured.pixels, width, height, cleanParams(h, measured.noise, jpegRepair), signal);
        if (!cleaned) return null;
        data = cleaned.data;
        if (!deblur) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        mend = { ...photoMendParams(0, deblur), noise: measured.noise };
      }
      // Grain and blur in one job, in tiles: each step over the whole photo would copy it to the workers and back once more.
      const outcome = await runOnHost(host, data, width, height, mend, signal, undefined, PHOTO_MEND_METHOD);
      if (!outcome) return null;
      const output = new Uint8Array(outcome.data.buffer, outcome.data.byteOffset, outcome.data.byteLength);
      if (key !== null) undone = { key, output };
      return output;
    },
    dispose() {
      disposed = true;
      cachedMeasure = null;
      pendingNative = null;
      undone = null;
      workerHost?.dispose();
      workerHost = null;
    },
  };
}

/**
 * Applies straighten rotation to a transient preview document. Without an explicit crop rect,
 * raster layers and the masks of looks scale uniformly so the inscribed auto-cropped rectangle fills the frame.
 */
export function applyStraightenPreviewTransformV1(
  document: Document,
  straighten: StraightenOperationValueV1,
  hasExplicitCrop: boolean,
): Document {
  const angle = (straighten.angleMillidegrees * Math.PI) / 180_000;
  const rawTip = ((straighten.tipMillidegrees ?? 0) * Math.PI) / 180_000;
  const tip = rawTip !== 0 && canApplyCropTip(document, angle, rawTip) ? rawTip : 0;
  if (!angle && !tip) return document;
  const rotated = documentForCropRotation(document, angle, tip);
  if (hasExplicitCrop) return rotated;
  const fitted = constrainRotatedCrop({ x: 0, y: 0, w: document.width, h: document.height }, document, angle, tip);
  if (!(fitted.w > 0) || !(fitted.h > 0)) return rotated;
  const zoomFactor = Math.max(document.width / fitted.w, document.height / fitted.h);
  const center = { x: document.width / 2, y: document.height / 2 };
  const zoom = { a: zoomFactor, b: 0, c: 0, d: zoomFactor, e: center.x * (1 - zoomFactor), f: center.y * (1 - zoomFactor) };
  return {
    ...rotated,
    layers: rotated.layers.map(source => {
      const rotatedLayer = layerWithMappedAreas(source, zoom, document);
      if (rotatedLayer.type !== 'raster' && !rotatedLayer.hasMask) return rotatedLayer;
      const layer = mapLayerMaskOffset(rotatedLayer, offset => ({ x: offset.x * zoomFactor, y: offset.y * zoomFactor }));
      if (layer.quad) {
        const quad = layerQuadFromCorners(
          layer.quad.corners.map(point => ({
            x: center.x + (point.x - center.x) * zoomFactor,
            y: center.y + (point.y - center.y) * zoomFactor,
          })),
        );
        return { ...layer, quad: quad ?? layer.quad };
      }
      const lc = layerRotationCenter(layer);
      const sc = {
        x: center.x + (lc.x - center.x) * zoomFactor,
        y: center.y + (lc.y - center.y) * zoomFactor,
      };
      const size = { w: layer.size.w * zoomFactor, h: layer.size.h * zoomFactor };
      return {
        ...layer,
        size,
        offset: { x: sc.x - size.w / 2, y: sc.y - size.h / 2 },
      };
    }),
  };
}

export async function prepareDenoisePreviewDocumentV1(input: Readonly<{
  compiledDocument: Document;
  sourceDocument: Document;
  renderer: Compositor;
  denoisePermille: number;
  deblur?: DeblurRequestV1;
  signal: AbortSignal;
  runDenoise: DenoiseKernelRunnerV1;
  preparePreview?: DenoiseNativePreviewRunnerV1;
  takeNativePixels?: (sourceKey: string) => Readonly<{ width: number; height: number; data: Uint8Array }> | null;
  sourceKey?: string;
}>): Promise<Readonly<{ document: Document; previewLayerId: string }> | null> {
  const { compiledDocument, sourceDocument, renderer, denoisePermille, deblur, signal, runDenoise, preparePreview, takeNativePixels, sourceKey } = input;
  const baseLayer = sourceDocument.layers[0];
  if (!baseLayer || baseLayer.type !== 'raster') return null;
  // The photo layer's own pixels, as Keep reads them. After a kept crop or rotation that layer is larger than the
  // canvas or turned, and it stays where it is in the draft.
  const { w: width, h: height } = baseLayer.sourceSize;
  const h = denoiseFilterStrengthHV1(denoisePermille);
  const longEdge = Math.max(width, height);
  const scale = longEdge > CREATIVE_PARTNER_DENOISE_DRAFT_EDGE_V1
    ? CREATIVE_PARTNER_DENOISE_DRAFT_EDGE_V1 / longEdge
    : 1;
  const targetWidth = Math.max(1, Math.round(width * scale));
  const targetHeight = Math.max(1, Math.round(height * scale));

  let previewWidth = targetWidth;
  let previewHeight = targetHeight;
  let denoised: Uint8Array | null = null;

  // Measure (and on JPEG-damaged photos > 1792 px, repair) on the native 8×8 grid before downscaling,
  // because downscaling first destroys the 8×8 block seams and makes the draft disagree with Keep.
  const held = sourceKey ? takeNativePixels?.(sourceKey) ?? null : null;
  if (preparePreview && !deblur) {
    const native = held ?? (typeof renderer.readLayerPixelsSrgbAsync === 'function'
      ? await renderer.readLayerPixelsSrgbAsync(baseLayer, signal)
      : typeof renderer.readLayerPixelsSrgb === 'function'
        ? renderer.readLayerPixelsSrgb(baseLayer)
        : null);
    if (signal.aborted) return null;
    if (native && native.width > 0 && native.height > 0 && native.data.length === native.width * native.height * 4) {
      const nativeLongEdge = Math.max(native.width, native.height);
      const nativeScale = nativeLongEdge > CREATIVE_PARTNER_DENOISE_DRAFT_EDGE_V1
        ? CREATIVE_PARTNER_DENOISE_DRAFT_EDGE_V1 / nativeLongEdge
        : 1;
      previewWidth = Math.max(1, Math.round(native.width * nativeScale));
      previewHeight = Math.max(1, Math.round(native.height * nativeScale));
      const prepared = await preparePreview({
        nativePixels: native.data,
        nativeWidth: native.width,
        nativeHeight: native.height,
        targetWidth: previewWidth,
        targetHeight: previewHeight,
        h,
        signal,
        transferOwned: true,
        ...(sourceKey ? { sourceKey } : {}),
      });
      if (signal.aborted) return null;
      if (prepared?.pixels && prepared.pixels.length === previewWidth * previewHeight * 4) {
        denoised = prepared.pixels;
      }
    }
  }

  if (!denoised) {
    const plainBase: Document = {
      ...sourceDocument,
      width,
      height,
      selection: null,
      layers: [{ ...baseLayer, effects: [], offset: { x: 0, y: 0 }, size: { w: width, h: height }, rotation: 0, quad: undefined }],
    };
    // The picture is asked for once the card has drawn what it was given before, and the window lives until then.
    await renderer.whenGpuIdle?.(signal);
    if (signal.aborted) return null;
    renderer.invalidate();
    // What a blur took is finer than a reduced picture can show, so that draft is made of every pixel, as Keep reads them.
    const sample = deblur ? held ?? await renderer.readLayerPixelsSrgbAsync(baseLayer, signal)
      : renderer.captureCompositeSample(plainBase, CREATIVE_PARTNER_DENOISE_DRAFT_EDGE_V1);
    if (
      signal.aborted
      || !sample
      || sample.width < 1
      || sample.height < 1
      || sample.data.length !== sample.width * sample.height * 4
    ) {
      return null;
    }
    previewWidth = sample.width;
    previewHeight = sample.height;
    denoised = await runDenoise(sample.data, sample.width, sample.height, h, signal, deblur);
    if (!denoised || signal.aborted || denoised.length !== sample.width * sample.height * 4) return null;
  }

  // In parts, and checked behind a fence: put on whole, a large photo holds the window until the card has taken it.
  const previewLayerId = createId('cp-denoise-preview');
  const previewLayer = createRasterLayer({ id: previewLayerId, name: baseLayer.name, width: previewWidth, height: previewHeight });
  if (!(await renderer.installLayerPixelsCheckedAsync(previewLayer, previewWidth, previewHeight, denoised, { signal }))) return null;
  noteFullFrame(renderer, previewLayerId, { width: previewWidth, height: previewHeight, data: denoised });
  const previewDocument: Document = {
    ...compiledDocument,
    activeLayerId: compiledDocument.activeLayerId === baseLayer.id ? previewLayerId : compiledDocument.activeLayerId,
    layers: compiledDocument.layers.map((layer, index) => (
      index === 0 && layer.id === baseLayer.id
        // The photo's own filters are measured in its pixels; this copy has fewer of them.
        ? { ...layer, id: previewLayerId, sourceSize: { w: previewWidth, h: previewHeight },
            effects: scaleAdjustmentEffectsForPreview(layer.effects, previewWidth / width) }
        : layer
    )),
  };
  return { document: previewDocument, previewLayerId };
}

/** False when `straighten` asks for a vertical tip that `canApplyCropTip` refuses on `document`. */
export function straightenTipAllowedV1(document: Document, straighten: StraightenOperationValueV1 | null): boolean {
  const rawTip = straighten ? ((straighten.tipMillidegrees ?? 0) * Math.PI) / 180_000 : 0;
  if (!rawTip) return true;
  const angle = straighten ? (straighten.angleMillidegrees * Math.PI) / 180_000 : 0;
  return canApplyCropTip(document, angle, rawTip);
}

export function buildGeometryKeepOperationV1(
  size: Document | Readonly<{ width: number; height: number }>,
  crop: CropOperationValueV1 | null,
  straighten: StraightenOperationValueV1 | null,
): Extract<DocumentGeometryOperation, { kind: 'crop' }> {
  const angle = straighten ? (straighten.angleMillidegrees * Math.PI) / 180_000 : 0;
  const rawTip = straighten ? ((straighten.tipMillidegrees ?? 0) * Math.PI) / 180_000 : 0;
  const tip = rawTip !== 0 && ('layers' in size ? canApplyCropTip(size, angle, rawTip) : Math.abs(rawTip) <= MAX_CROP_TIP) ? rawTip : 0;
  const baseRect = crop
    ? cropRectFromOperationV1(size, crop)
    : { x: 0, y: 0, w: size.width, h: size.height };
  const out = cropOutputRect({ x: baseRect.x, y: baseRect.y, w: baseRect.w, h: baseRect.h }, size, angle, true, tip);
  return {
    kind: 'crop',
    x: out.x,
    y: out.y,
    width: out.w,
    height: out.h,
    ...(angle !== 0 ? { angle } : {}),
    ...(tip !== 0 ? { tip } : {}),
    ...cropOutputForV1(out, crop),
  };
}

/**
 * The framed photo's layers with the draft's look. A look kept earlier that the draft replaces is no longer in the
 * compiled document, so its layer goes too: left in place, both looks would apply.
 */
export function framedLayersWithLookV1(after: Document, compiled: Document,
  pick: (effects: readonly AdjustmentNode[]) => readonly AdjustmentNode[] = effects => effects): Layer[] {
  const size = { w: after.width, h: after.height };
  const framed = new Map(after.layers.map(layer => [layer.id, layer]));
  return compiled.layers.flatMap(layer => {
    const existing = framed.get(layer.id);
    // The frame moved the picture under a canvas-sized look, so its area comes from the framed layer.
    const areas = new Map(existing?.effects.map(effect => [effect.id, effect.area]));
    const effects = structuredClone([...pick(layer.effects)]).map(effect => effect.area && areas.get(effect.id) ? { ...effect, area: areas.get(effect.id) } : effect);
    return existing ? [{ ...existing, effects }]
      : effects.length ? [{ ...structuredClone(layer), effects, size: { ...size }, sourceSize: { ...size } }] : [];
  });
}

/**
 * Raster effects ahead of the frame stay on the source raster. Later effects need the
 * cropped backdrop, where a spatial filter can no longer sample pixels outside the frame.
 */
export function installOrderedFrameEffectsV1(
  after: Document,
  compiled: Document,
  graph: CreativeAssignmentGraphV1,
  effectIds: readonly CreativeAssignmentNativeEffectIdV1[],
  adjustmentLayerId: string,
): Document {
  const border = graph.operations.findIndex(op => op.kind === 'crop' || op.kind === 'straighten');
  const trailingInstances = new Set(graph.operations.slice(border + 1).map(op => op.instanceId));
  const trailingIds = new Set(effectIds.filter(effect => trailingInstances.has(effect.instanceId)).map(effect => effect.effectId));
  const trailing: AdjustmentNode[] = [];
  const mintedIds = new Set(effectIds.map(effect => effect.effectId));
  const frame = graph.operations[border];
  const shrink = frame?.kind === 'crop' && frame.outputHeightPixels ? (frame.outputSquarePixels ?? 0) / cropRectFromOperationV1(compiled, frame).w : 1;
  const beforeOnly = (effects: readonly AdjustmentNode[]) => effects.filter(effect => {
    if (!trailingIds.has(effect.id)) return true;
    trailing.push(effect);
    return false;
    // A blur asked for before a new size keeps its look on the smaller photo. Sharpening is measured in the new pixels.
  }).map(effect => (shrink === 1 || !mintedIds.has(effect.id) || effect.type === 'unsharp-mask' ? effect : scaleAdjustmentEffectsForPreview([effect], shrink)[0]!));
  const layers = framedLayersWithLookV1(after, compiled, beforeOnly);
  // The frame's own look layer ignores a marquee drawn after Keep, as every other owned Ask layer does.
  if (trailing.length) {
    // They leave the photo's own pixels for the framed picture, and their areas stay on the same part of it.
    const effects = rebaseAdjustmentAreas(trailing, layerUnitMap(after.layers[0]!, after.width, after.height), unitRectMap(0, 0, after.width, after.height));
    layers.push(withLayerFingerprintV1(createAdjustmentLayer({
      id: adjustmentLayerId, name: after.name, width: after.width, height: after.height, effects, adjustmentSelection: 'ignore',
    }), false, () => true));
  }
  return { ...after, layers };
}

export type FrameMaskRequestV1 = Extract<TransientLayerResourceRequestV1, { kind: 'mask' }>;

/** Runs Keep's own resource transform over captured textures, and always frees them. */
function cutWithKeepTransformV1<T>(work: DocumentGeometryResourceWork, capture: () => AgentDocumentGeometryResourceBundle,
  read: (cut: AgentDocumentGeometryResourceBundle) => T): T | null {
  let before: AgentDocumentGeometryResourceBundle | null = null, cut: AgentDocumentGeometryResourceBundle | null = null;
  try {
    before = capture();
    cut = transformDocumentGeometryResourceBundle(work, before, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
    return read(cut);
  } catch { return null; } finally {
    disposeAgentDocumentGeometryResourceBundle(before);
    disposeAgentDocumentGeometryResourceBundle(cut);
  }
}

/**
 * The masks of the look layers a crop or turn cuts onto the new frame, cut by Keep's own code
 * (`transformDocumentGeometryResourceBundle`), for the cropped photo a preview shows (`shown`). A preview may not touch
 * a layer's own mask, so `rename` gives each of those layers a new id and `masks` carries its cut mask for that id.
 * Null when a mask cannot be read.
 */
export async function cutLookMasksOnFrameV1(plan: DocumentGeometryPlan, shown: Document,
  renderer: Pick<Compositor, 'captureAgentDocumentGeometryResources' | 'prepareAgentDocumentGeometryResources'>):
  Promise<Readonly<{ rename: (document: Document) => Document; masks: readonly FrameMaskRequestV1[] }> | null> {
  const work = planDocumentGeometryResources(plan);
  const looks = new Set(plan.expectedDocument.layers.filter(layer => layer.type !== 'raster' && layer.hasMask && layer.maskEnabled
    && shown.layers.some(placed => placed.id === layer.id && placed.hasMask && placed.maskEnabled)).map(layer => layer.id));
  const picked = work.beforePlan.flatMap((entry, index) => entry.mask && looks.has(entry.layerId) ? [index] : []);
  if (picked.length === 0) return { rename: document => document, masks: [] };
  // The renderer reads textures for a crop only once its codec is ready, as Keep's own crop waits for it.
  try { await renderer.prepareAgentDocumentGeometryResources(); } catch { return null; }
  const slice = { ...work, beforePlan: picked.map(index => work.beforePlan[index]!), afterPlan: picked.map(index => work.afterPlan[index]!) };
  const cut = cutWithKeepTransformV1(slice, () => renderer.captureAgentDocumentGeometryResources(slice.beforePlan, MAX_RAW_TEXTURE_SNAPSHOT_BYTES),
    bundle => bundle.entries.map(entry => {
      const { mask } = entry;
      if (!mask || !(mask.data instanceof Uint8Array)) throw new Error('cp-frame-mask-unreadable');
      // Mask textures hold their value in every channel, in WebGL's lower-left rows, as a transient mask takes them.
      const data = new Float32Array(mask.width * mask.height);
      for (let index = 0; index < data.length; index += 1) data[index] = mask.data[index * 4]! / 255;
      return { from: entry.layerId, mask: Object.freeze({ kind: 'mask' as const, layerId: createId('cp-frame-mask'), width: mask.width, height: mask.height, data }) };
    }));
  if (!cut) return null;
  const ids = new Map(cut.map(({ from, mask }) => [from, mask.layerId]));
  return {
    masks: cut.map(({ mask }) => mask),
    rename: document => ({ ...document, activeLayerId: document.activeLayerId !== null ? ids.get(document.activeLayerId) ?? document.activeLayerId : null,
      layers: document.layers.map(layer => ids.has(layer.id) ? { ...layer, id: ids.get(layer.id)! } : layer) }),
  };
}

/**
 * An area's mask (top-down rows, 0 to 255) cut by a crop that turns or reads between pixels, with Keep's own code, as
 * Keep cuts the mask of a look already on the photo. Null when it cannot be cut.
 */
export function cutAreaMaskOnFrameV1(alpha8: Uint8Array, width: number, height: number, crop: CropOperation,
  outputWidth: number, outputHeight: number): Uint8Array | null {
  // Mask textures hold their value in every channel, in WebGL's lower-left rows.
  const rows = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const at = ((height - 1 - y) * width + x) * 4;
    rows.fill(alpha8[y * width + x]!, at, at + 4);
  }
  const layerId = 'area';
  const work: DocumentGeometryResourceWork = { operation: crop,
    beforePlan: [{ layerId, source: false, mask: true, width, height }], afterPlan: [{ layerId, source: false, mask: true, width: outputWidth, height: outputHeight }] };
  const snapshot = { version: RAW_TEXTURE_SNAPSHOT_VERSION, role: 'resource-mask' as const, width, height, origin: RAW_TEXTURE_SNAPSHOT_ORIGIN, storage: 'rgba8' as const, data: rows };
  return cutWithKeepTransformV1(work, () => ({ entries: [{ layerId, source: null, mask: snapshot }], byteLength: rows.length }), bundle => {
    const mask = bundle.entries[0]?.mask;
    if (!mask || !(mask.data instanceof Uint8Array)) throw new Error('cp-area-mask-unreadable');
    const out = new Uint8Array(outputWidth * outputHeight);
    for (let y = 0; y < outputHeight; y += 1) for (let x = 0; x < outputWidth; x += 1) out[y * outputWidth + x] = mask.data[((outputHeight - 1 - y) * outputWidth + x) * 4]!;
    return out;
  });
}

export const SUBJECT_FRAME_PREVIEW_MAX_EDGE = 1000;

export function resolveBackdropRgbForSubjectFrame(
  rgba: Uint8Array,
  width: number,
  height: number,
  sourceAlphaCutout: boolean,
  preferredBackgroundRgb?: readonly [number, number, number] | null,
  sweep?: ReturnType<typeof estimateStudioSweepField> | null,
): readonly [number, number, number] | null {
  if (preferredBackgroundRgb) return preferredBackgroundRgb;
  if (sourceAlphaCutout) return [255, 255, 255];
  const border = cutoutBorderStatistics({ width, height, data: rgba });
  if (border) {
    return [Math.round(border.mean[0]!), Math.round(border.mean[1]!), Math.round(border.mean[2]!)];
  }
  const resolvedSweep = sweep !== undefined ? sweep : estimateStudioSweepField({ width, height, data: rgba });
  if (resolvedSweep) {
    return [
      Math.round(resolvedSweep.borderRgb[0]),
      Math.round(resolvedSweep.borderRgb[1]),
      Math.round(resolvedSweep.borderRgb[2]),
    ];
  }
  return null;
}

/** The product at its own coverage with nothing behind it, over a floor shadow drawn as black that is see-through too. */
function seeThroughProductPixels(width: number, height: number, alpha: Float32Array, shadowStrength: number | null,
  linearColour: (pixel: number, channel: number) => number): Uint8Array {
  const shadow = shadowStrength === null ? null : buildRebuiltShadowField(alpha, width, height, shadowStrength, true);
  const out = new Uint8Array(width * height * 4);
  for (let pixel = 0; pixel < alpha.length; pixel += 1) {
    const covered = alpha[pixel]!, total = covered + (1 - covered) * (shadow?.[pixel] ?? 0);
    const at = pixel * 4;
    out[at + 3] = Math.round(total * 255);
    if (covered === 0 || out[at + 3] === 0) continue;
    for (let channel = 0; channel < 3; channel += 1) {
      out[at + channel] = encodeLinearFrameFast(Math.min(1, covered * linearColour(pixel, channel) / total));
    }
  }
  return out;
}

const SRGB8_LINEAR = Float64Array.from({ length: 256 }, (_, byte) => srgbToLinear(byte / 255));

/** Areas follow the product to its new place in the frame. `moved` goes from source pixels to frame pixels. */
export function areasInSubjectFrameV1<T extends Pick<Layer, 'effects'>>(layer: T, moved: LayoutTransform | null,
  source: Readonly<{ width: number; height: number }>, frame: Readonly<{ width: number; height: number }>): T {
  if (!moved) return layer;
  const across = moved.scale * source.width, down = moved.scale * source.height;
  const effects = remapAdjustmentAreas(layer.effects, unitRectMap(-moved.translateX / across, -moved.translateY / down, frame.width / across, frame.height / down));
  return effects === layer.effects ? layer : { ...layer, effects };
}

export function renderSubjectFrameOrShadowPixels(input: Readonly<{
  width: number;
  height: number;
  rgba: Uint8Array;
  subjectAlpha: Uint8Array;
  background: readonly [number, number, number];
  sourceAlphaCutout: boolean;
  replaceBackdrop: boolean;
  /** The background is removed in this draft. A photo that is already a cut-out stays one without it. */
  transparentBackdrop: boolean;
  frameSubject: FrameSubjectOperationValueV1 | null;
  floorShadow: FloorShadowOperationValueV1 | null;
  targetWidth: number;
  targetHeight: number;
  sweep?: ReturnType<typeof estimateStudioSweepField> | null;
}>): Readonly<{ width: number; height: number; rgba: Uint8Array; moved: LayoutTransform | null }> | null {
  const { width, height, rgba, subjectAlpha, background, sourceAlphaCutout, replaceBackdrop, frameSubject, floorShadow, targetWidth, targetHeight } = input;
  const sweep = input.sweep !== undefined ? input.sweep : (sourceAlphaCutout ? null : estimateStudioSweepField({ width, height, data: rgba }));
  const shadowStrength = floorShadow ? floorShadow.strengthPermille / 500 : 1;
  // Only an extension to a square fills in behind a cut-out: its new room is the request.
  const seeThrough = input.transparentBackdrop || sourceAlphaCutout && !replaceBackdrop && frameSubject?.square !== 1;
  const frameSeeThrough = (targetFill: number) => {
    const framed = frameSubjectOnBackground({
      width, height, rgba, subjectAlpha, background: [0, 0, 0], sourceHasStraightAlpha: sourceAlphaCutout,
      targetSize: { width: targetWidth, height: targetHeight }, targetFill, shadow: 'none', sweep,
    });
    // Over black, each channel is the product's own light times its coverage.
    return { width: framed.width, height: framed.height, rgba: seeThroughProductPixels(framed.width, framed.height, framed.alpha,
      floorShadow ? shadowStrength : null, (pixel, channel) => SRGB8_LINEAR[framed.rgba[pixel * 4 + channel]!]! / framed.alpha[pixel]!), moved: framed.transform };
  };
  try {
    if (frameSubject) {
      const targetFill = Math.max(0.3, Math.min(0.96, 1 - 2 * (frameSubject.marginPermille / 1000)));
      if (seeThrough) return frameSeeThrough(targetFill);
      const framed = frameSubjectOnBackground({
        width,
        height,
        rgba,
        subjectAlpha,
        background,
        sourceHasStraightAlpha: sourceAlphaCutout,
        targetSize: { width: targetWidth, height: targetHeight },
        targetFill,
        shadow: floorShadow ? 'rebuild' : (sourceAlphaCutout ? 'none' : 'keep'),
        // The shade of a wall that fades is found only in rags; none looks better than that.
        leaveOutTornShadow: true,
        shadowStrength,
        allowNearBottomShadow: floorShadow !== null,
        sweep,
      });
      return { width: framed.width, height: framed.height, rgba: framed.rgba, moved: framed.transform };
    }
    if (floorShadow) {
      if (!sourceAlphaCutout && !replaceBackdrop && !seeThrough) {
        return { width, height, rgba: addSubjectContactShadow(width, height, rgba, subjectAlpha, shadowStrength), moved: null };
      }
      const bbox = wholeProductBounds(subjectAlpha, { width, height });
      const borderBand = Math.max(8, Math.round(Math.min(width, height) * 0.045));
      // Tightly cropped cutouts touching the bottom edge need a subtle floor margin so the rebuilt shadow is visible.
      if (bbox && sourceAlphaCutout && bbox.y + bbox.height - 1 >= height - borderBand) {
        if (seeThrough) return frameSeeThrough(0.88);
        const framed = frameSubjectOnBackground({
          width,
          height,
          rgba,
          subjectAlpha,
          background,
          sourceHasStraightAlpha: true,
          targetSize: { width: targetWidth, height: targetHeight },
          targetFill: 0.88,
          shadow: 'rebuild',
          shadowStrength,
          allowNearBottomShadow: true,
          sweep: null,
        });
        return { width: framed.width, height: framed.height, rgba: framed.rgba, moved: framed.transform };
      }
      if (seeThrough) {
        const cutout = sourceAlphaCutout ? { foreground: rgba, alpha: Float32Array.from(subjectAlpha, value => value / 255) }
          : replaceSubjectBackground({ width, height, rgba, subjectAlpha, background: [0, 0, 0], shadow: 'none', sweep });
        return { width, height, rgba: seeThroughProductPixels(width, height, cutout.alpha, shadowStrength,
          (pixel, channel) => SRGB8_LINEAR[cutout.foreground[pixel * 4 + channel]!]!), moved: null };
      }
      const shadowed = replaceSubjectBackground({
        width,
        height,
        rgba,
        subjectAlpha,
        background,
        sourceHasStraightAlpha: sourceAlphaCutout,
        shadow: 'rebuild',
        shadowStrength,
        allowNearBottomShadow: true,
        sweep,
      });
      return { width: shadowed.width, height: shadowed.height, rgba: shadowed.rgba, moved: null };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * The product's outline at full size, for Keep. It comes from the same place as the draft's: the photo as it is shown.
 * After a kept background removal the photo layer itself is still opaque, so its own alpha is not the outline.
 */
export async function fullSizeSubjectAlphaV1(context: SubjectFrameRenderContextV1,
  working: NonNullable<Awaited<ReturnType<SubjectFrameRenderContextV1['getWorking']>>>,
  size: Readonly<{ width: number; height: number }>, signal: AbortSignal): Promise<Uint8Array> {
  const full = await context.getFullAlpha(signal);
  return full?.length === size.width * size.height ? full
    : upsampleAlpha8Bilinear(working.alpha, working.width, working.height, size.width, size.height);
}

export async function prepareSubjectFrameOrShadowPreviewDocumentV1(input: Readonly<{
  compiledDocument: Document;
  sourceDocument: Document;
  renderer: Compositor;
  frameSubject: FrameSubjectOperationValueV1 | null;
  floorShadow: FloorShadowOperationValueV1 | null;
  backdropRgb: SplitCreativeAssignmentGraphV1['backdropRgb'];
  transparentBackdrop: boolean;
  context: SubjectFrameRenderContextV1;
  signal: AbortSignal;
}>): Promise<Readonly<{ document: Document; previewLayerId: string }> | null> {
  const { compiledDocument, sourceDocument, renderer, frameSubject, floorShadow, backdropRgb, transparentBackdrop, context, signal } = input;
  const baseLayer = sourceDocument.layers[0];
  if (!baseLayer || baseLayer.type !== 'raster') return null;
  const working = await context.getWorking(signal);
  if (!working || signal.aborted) return null;

  const plainBase: Document = {
    ...sourceDocument,
    selection: null,
    layers: [{ ...baseLayer, effects: [] }],
  };
  await renderer.whenGpuIdle?.(signal);
  if (signal.aborted) return null;
  renderer.invalidate();
  const sample = renderer.captureCompositeSample(plainBase, SUBJECT_FRAME_PREVIEW_MAX_EDGE);
  if (signal.aborted || sample.width < 1 || sample.height < 1 || sample.data.length !== sample.width * sample.height * 4) {
    return null;
  }
  const sourceAlphaCutout = working.sourceAlphaCutout === true;
  const sweep = sourceAlphaCutout ? null : estimateStudioSweepField({ width: sample.width, height: sample.height, data: sample.data });
  const background = resolveBackdropRgbForSubjectFrame(
    sample.data,
    sample.width,
    sample.height,
    sourceAlphaCutout,
    backdropRgb ?? (transparentBackdrop ? [0, 0, 0] : null),
    sweep,
  );
  if (!background) return null;

  const subjectAlpha = working.width === sample.width && working.height === sample.height
    ? working.alpha
    : upsampleAlpha8Bilinear(working.alpha, working.width, working.height, sample.width, sample.height);

  const squareSide = Math.max(sourceDocument.width, sourceDocument.height);
  const targetDocWidth = frameSubject?.square === 1 ? squareSide : sourceDocument.width;
  const targetDocHeight = frameSubject?.square === 1 ? squareSide : sourceDocument.height;
  const previewScale = Math.min(1, SUBJECT_FRAME_PREVIEW_MAX_EDGE / Math.max(targetDocWidth, targetDocHeight));
  const previewW = Math.max(1, Math.round(targetDocWidth * previewScale));
  const previewH = Math.max(1, Math.round(targetDocHeight * previewScale));

  const rendered = renderSubjectFrameOrShadowPixels({
    width: sample.width,
    height: sample.height,
    rgba: sample.data,
    subjectAlpha,
    background,
    sourceAlphaCutout,
    replaceBackdrop: backdropRgb !== null,
    transparentBackdrop,
    frameSubject,
    floorShadow,
    targetWidth: previewW,
    targetHeight: previewH,
    sweep,
  });
  if (!rendered || signal.aborted) return null;

  const previewLayerId = createId('cp-subject-frame-preview');
  const compiledLayer = compiledDocument.layers[0];
  // Filter sizes follow the smaller copy, as in the noise draft, which may already have shrunk this layer once.
  const effectScale = previewScale * (baseLayer.sourceSize.w / Math.max(1, compiledLayer?.sourceSize.w ?? baseLayer.sourceSize.w));
  const inFrame = <T extends Pick<Layer, 'effects'>>(layer: T) => areasInSubjectFrameV1(layer, rendered.moved, sample, rendered);
  const framedLayer = {
    ...baseLayer,
    ...compiledLayer,
    effects: scaleAdjustmentEffectsForPreview(inFrame(compiledLayer ?? baseLayer).effects, effectScale),
    id: previewLayerId,
    size: { w: targetDocWidth, h: targetDocHeight },
    sourceSize: { w: rendered.width, h: rendered.height },
  };
  if (!renderer.installLayerPixelsChecked(framedLayer, rendered.width, rendered.height, rendered.rgba)) return null;
  const previewDocument: Document = {
    ...compiledDocument,
    width: targetDocWidth,
    height: targetDocHeight,
    activeLayerId: compiledDocument.activeLayerId === baseLayer.id ? previewLayerId : compiledDocument.activeLayerId,
    layers: compiledDocument.layers.map((layer, index) => (
      index === 0 && layer.id === baseLayer.id
        ? framedLayer
        : { ...inFrame(layer), size: { w: targetDocWidth, h: targetDocHeight } }
    )),
  };
  return { document: previewDocument, previewLayerId };
}

