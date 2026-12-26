import { isPersonSuppliedGeneralImageReference } from '@/lib/automation/generalImage/layerProgramContract';
import { deterministicWorkerRefusal, TileSourceRefusedError } from '@/lib/automation/generalImage/layerProgramRunner';
import { paidPatchPrompt } from '@/lib/automation/generalImage/paidPatchPrompt';
import { notePaidResultDoubt, paidResultDoubtBits } from '@/lib/automation/generalImage/paidResultDoubt';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import type { Size } from '@/lib/marketplace/types';
import type { MatteExpr, PixelRect, Raster, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import type { SceneModel } from '@/lib/automation/generalImage/sceneModel';
import type { ScenePart } from '@/lib/automation/generalImage/sceneModelTypes';
import { runSourceWithContext, SourceUnavailableError } from '@/lib/automation/generalImage/sources';
import { markWorkerAnswered } from '@/lib/automation/generalImage/sources/types';
import type { AssetMarkReplaceContext, SourceExecutionContext } from '@/lib/automation/generalImage/sources/types';
import type { GeneralImageLayerSourceRequest, GeneralImageLayerSourceResult, GeneralImageWorkerLayerSourceKind } from '@/lib/automation/generalImage/layerSourceProtocol';
import { bytesToBase64, decodeGeneralImageBytes, decodeGeneralImagePixels, encodeGeneralImagePixels, isValidGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_REMOVAL_GRID } from '@/lib/automation/generalImage/operationRemoval';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImagePixels, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_UPSCALE_COPY as UPSCALE_COPY, generalImageUpscaleDimensions, generalImageUpscaleParameterRequest,
  generalImageUpscaleRefusal } from '@/lib/automation/generalImage/upscale';
import type { GeneralImageUpscaler } from '@/lib/automation/generalImage/upscaleRaster';

import { WORKER_SANDBOX_MEMORY_REFUSAL } from '@/lib/automation/generalImage/sources/workerRefusalReasons';
import { sliceDestinationRoi } from '@/lib/automation/generalImage/detailTransfer';
import {
  assessCompositeGroundingDeficit,
  buildCompositeRegistrationMask,
  fuseCompositeGenerativeGrounding,
  registerCompositeCandidate,
  type CompositeGenerativeGroundingDiagnostics,
} from '@/lib/automation/generalImage/compositeGenerativeGrounding';
import { renderFeatheredSourceTiles, sliceLayerSourceMask } from '@/lib/automation/generalImage/layerSourceTiling';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { compressionRepairNativeRoi, compressionRepairNativeWindow } from '@/lib/automation/generalImage/compressionRepair';
import { NATIVE_ROI_MAX_CONTEXT_PAD_PX, padPixelRect, WORKER_SOURCE_CONTEXT_PAD_PX } from '@/lib/automation/generalImage/nativeRoiExecution';

interface ProgramWorkerSources {
  readonly source: GeneralImageAsset;
  readonly workingBytes: Uint8Array;
  readonly nativeSize: Size;
  /** Native-photo reader for device ops that must measure the native grid (`op:repair-compression`). */
  readonly readNativeRoi?: (roi: PixelRect) => Promise<Uint8Array | null>;
  readonly assets: readonly GeneralImageAsset[];
  readonly layerSources: readonly GeneralImageWorkerLayerSourceKind[];
  readonly sceneModel: SceneModel | null;
  readonly taskId: string;
  readonly signal: AbortSignal;
  readonly upscale?: GeneralImageUpscaler;
  /**
   * Names a Source that a trained image model painted for although the program does not say so: the fill model on this
   * computer, or a paid clean plate, print or floor that was used. What Keep makes of it says so (`Layer.aiMade`).
   */
  readonly onModelPainted?: (source: Parameters<RunSourceFn>[0]) => void;
  readonly allowCompositeRelight?: boolean | (() => boolean);
  readonly onCompositeRelightDiagnostics?: (diagnostics: CompositeGenerativeGroundingDiagnostics) => void;
  readonly allowMarkReplaceCleanPlate?: boolean | (() => boolean);
  readonly onMarkReplaceDiagnostics?: (diagnostics: Readonly<Record<string, unknown>>) => void;
  /** Receives the sentence that says whether a paid graphic print was shown (see graphicPrintSource.ts). */
  readonly onGraphicPrintNote?: (note: string, used: boolean) => void;
  /** The task switched the paid graphic print on. */
  readonly allowGraphicPrint?: boolean;
  /** Reports each worker layer-source result, including the removal method the solver chose (3 LaMa, 4 patch synthesis). */
  readonly onWorkerSourceOutcome?: (outcome: Readonly<{
    kind: string; refused: boolean; removalMethod?: number; textureTiles?: number; summary: string;
  }>) => void;
  /** `showDoubts`: the reply is the layer's own picture, so one a check doubts comes back with its doubt (`paidResultDoubtBits`). */
  readonly dispatchGenerativeSource: (
    request: Parameters<NonNullable<SourceExecutionContext['runGenerative']>>[0] & { readonly showDoubts?: true },
    frame: NonNullable<Parameters<RunSourceFn>[4]>['frame'],
    stageRaster?: Raster | null,
  ) => ReturnType<NonNullable<SourceExecutionContext['runGenerative']>>;
}

type WorkerDispatch = NonNullable<GeneralImageWorkerPort['runLayerSource']>;

/** Re-exported from the worker refusal module, the one home of the string `dockerRunner.ts` also sends. */
export { WORKER_SANDBOX_MEMORY_REFUSAL };

/** Whether a refusal says the worker ran out of memory: a property of the request's size, so a larger crop fails too. */
function refusedForMemory(result: GeneralImageLayerSourceResult): boolean {
  return result.kind === 'refused' && result.reason === WORKER_SANDBOX_MEMORY_REFUSAL;
}

async function workerRequestKey(request: GeneralImageLayerSourceRequest): Promise<string> {
  const { kind, version, taskId, ...fields } = request;
  const pixels = 'fullPhoto' in fields ? fields.fullPhoto : fields.crop;
  const entries = await Promise.all(Object.entries(fields).filter(([, value]) => value !== undefined).map(async ([key, value]) => {
    if (key === 'crop' || key === 'fullPhoto') return [key, await digestGeneralImagePixels(pixels)] as const;
    if (key.endsWith('8Base64') && typeof value === 'string') {
      const padding = value.endsWith('==') ? 2 : Number(value.endsWith('='));
      const bytes = decodeGeneralImageBytes(value, value.length / 4 * 3 - padding);
      if (!bytes) throw new SourceUnavailableError(request.kind, 'Could not decode a worker request mask.');
      return [key, await sha256Bytes(bytes)] as const;
    }
    return [key, value] as const;
  }));
  return canonicalStableJson({ kind, version, taskId, width: pixels.width, height: pixels.height,
    fields: Object.fromEntries(entries) }, AUTOMATION_CORE_BUDGETS.parser);
}

function memoizeWorkerSources(dispatch: WorkerDispatch): WorkerDispatch {
  // A superseded render must never cancel or supply pixels to a different render.
  const bySignal = new WeakMap<AbortSignal, {
    readonly pending: Map<string, Promise<GeneralImageLayerSourceResult>>;
    readonly completed: Map<string, Extract<GeneralImageLayerSourceResult, { kind: 'pixels' }>>;
    retained: number;
    /** Refusals seen per request key; a second one proves the refusal is deterministic. */
    readonly refusals: Map<string, number>;
    readonly confirmed: Map<string, Extract<GeneralImageLayerSourceResult, { kind: 'refused' }>>;
  }>();
  return async (request, signal) => {
    signal.throwIfAborted();
    if (!globalThis.crypto?.subtle) return dispatch(request, signal);
    const key = await workerRequestKey(request);
    signal.throwIfAborted();
    let calls = bySignal.get(signal);
    if (!calls) {
      calls = { pending: new Map(), completed: new Map(), retained: 0, refusals: new Map(), confirmed: new Map() };
      bySignal.set(signal, calls);
      signal.addEventListener('abort', () => bySignal.delete(signal), { once: true });
    }
    const active = calls;
    const submit = async (retryRefusal: boolean): Promise<GeneralImageLayerSourceResult> => {
      signal.throwIfAborted();
      const completed = active.completed.get(key);
      if (completed) {
        active.completed.delete(key);
        active.completed.set(key, completed);
        return completed;
      }
      const confirmed = active.confirmed.get(key);
      if (confirmed) return confirmed;
      const existing = active.pending.get(key);
      if (existing) {
        const result = await existing;
        signal.throwIfAborted();
        if (retryRefusal && result.kind === 'refused') return submit(false);
        return result;
      }
      const pending = Promise.resolve().then(() => {
        signal.throwIfAborted();
        return dispatch(request, signal);
      });
      active.pending.set(key, pending);
      try {
        const result = await pending;
        signal.throwIfAborted();
        const expected = request.kind === 'donor' ? request.roi : request.crop;
        if (result.kind === 'pixels' && result.pixels.width === expected.width
          && result.pixels.height === expected.height && isValidGeneralImagePixels(result.pixels)) {
          // Keep hot alternatives without retaining a full task's raster history.
          const saved = { ...result, pixels: { ...result.pixels }, measurements: { ...result.measurements } };
          active.completed.set(key, saved);
          active.retained += saved.pixels.rgbaBase64.length;
          while (active.retained > 32 * 1024 * 1024) {
            const oldest = active.completed.keys().next().value!;
            active.retained -= active.completed.get(oldest)!.pixels.rgbaBase64.length;
            active.completed.delete(oldest);
          }
          return saved;
        }
        if (result.kind === 'refused') {
          // One refusal may be transient (the in-flight retry above); the same refusal twice is answered from memory.
          // A refusal from the closed deterministic table, or for memory, is a property of the request: trusted at once.
          const seen = (active.refusals.get(key) ?? 0) + 1;
          active.refusals.set(key, seen);
          if (seen >= 2 || deterministicWorkerRefusal(result.sourceKind, result.reason) || refusedForMemory(result)) {
            active.confirmed.set(key, result);
          }
        } else active.refusals.delete(key);
        return result;
      } finally {
        active.pending.delete(key);
      }
    };
    return submit(true);
  };
}

export function createGeneralImageProgramWorkerSources(worker: GeneralImageWorkerPort, input: ProgramWorkerSources): RunSourceFn {
  const { sceneModel } = input;
  const dispatch = worker.runLayerSource && memoizeWorkerSources(worker.runLayerSource.bind(worker));
  const workerDonorAvailable = Boolean(dispatch && input.layerSources.includes('donor'));
  const run: RunSourceFn = (src, crop, matte, ring, stage, renderSignal = input.signal) =>
    workerSourcesForStage(dispatch, input, stage, renderSignal)(src, crop, matte, ring);
  return Object.assign(run, {
    workerDonorAvailable,
    forCompetition(signal = input.signal): RunSourceFn {
      const compete: RunSourceFn = (src, crop, matte, ring, stage) =>
        workerSourcesForStage(dispatch, input, stage, signal, false)(src, crop, matte, ring);
      return Object.assign(compete, { workerDonorAvailable });
    },
    ...(sceneModel ? {
      cacheKey: (src: Parameters<RunSourceFn>[0]) =>
        (workerDonorAvailable && 'inpaint' in src && src.inpaint === 'donor')
        || ('asset' in src && src.fit === 'contain')
          ? donorReadCacheKey(sceneModel)
          : undefined,
    } : {}),
  });
}

export function resolveProgramUpscaler(upscale?: GeneralImageUpscaler): GeneralImageUpscaler | undefined {
  if (upscale || typeof document === 'undefined') return upscale;
  return async (source, target, signal) =>
    (await import('@/ui/canvas/segmentation-lazy/localUpscaleRuntime')).upscaleGeneralImageOnDevice(source, target, signal);
}

function namesPositiveMattePart(where: MatteExpr, name: string, pick: number | null): boolean {
  if ('part' in where) return where.part === name;
  if ('pick' in where) return where.pick === pick;
  if ('union' in where) return where.union.some(child => namesPositiveMattePart(child, name, pick));
  if ('intersect' in where) return where.intersect.some(child => namesPositiveMattePart(child, name, pick));
  if ('minus' in where) return namesPositiveMattePart(where.minus[0], name, pick);
  return false;
}

/**
 * Whether the stage still holds the source's own working pixels under everything the native compression repair reads
 * for `roi` (its native window, mapped back to the working grid). The native reader returns the source photo, so after
 * an earlier layer wrote there the preview would measure pixels Keep no longer has.
 */
export function stageUneditedUnderNativeRepair(
  photo: Raster, original: Uint8Array, roi: PixelRect, native: Size | undefined,
): boolean {
  if (photo.data === original || !native) return true;
  if (photo.data.length !== original.length) return false;
  const window = compressionRepairNativeWindow(compressionRepairNativeRoi(roi, photo, native), native);
  const x0 = Math.max(0, Math.floor((window.x * photo.width) / native.width));
  const y0 = Math.max(0, Math.floor((window.y * photo.height) / native.height));
  const x1 = Math.min(photo.width, Math.ceil(((window.x + window.width) * photo.width) / native.width));
  const y1 = Math.min(photo.height, Math.ceil(((window.y + window.height) * photo.height) / native.height));
  for (let y = y0; y < y1; y += 1) {
    const from = (y * photo.width + x0) * 4, to = (y * photo.width + x1) * 4;
    for (let i = from; i < to; i += 1) if (photo.data[i] !== original[i]) return false;
  }
  return true;
}

const DONOR_COMPETING_MARK_KINDS = ['text', 'mark', 'label', 'logo'] as const;
const donorPartIdentities = new WeakMap<ScenePart, number>();
let nextDonorPartIdentity = 0;

function groundedDonorParts(scene: SceneModel): readonly ScenePart[] {
  return DONOR_COMPETING_MARK_KINDS.flatMap(kind => scene.getPartsByKind(kind)).filter(part => !part.unreliable);
}

function donorReadCacheKey(scene: SceneModel): string {
  // A newly grounded mark can invalidate donor pixels even when the destination matte is byte-identical.
  return groundedDonorParts(scene).map(part => {
    let identity = donorPartIdentities.get(part);
    if (identity === undefined) {
      identity = ++nextDonorPartIdentity;
      donorPartIdentities.set(part, identity);
    }
    return identity;
  }).join(',');
}

function groundedDonorExclusion(
  scene: SceneModel,
  stage: Parameters<RunSourceFn>[4],
  photo: Size,
  { rgbCrop: { roi }, alpha }: import('@/lib/automation/generalImage/sources').WorkerDonorInpaintRequest,
): Uint8Array | undefined {
  const atlas = stage?.atlas ?? scene.toPartAtlas();
  const grid = stage?.grid ?? 'working';
  const size = grid === 'working' ? atlas.workingSize : atlas.nativeSize;
  if (size.width !== photo.width || size.height !== photo.height) return undefined;
  const marks = groundedDonorParts(scene);
  const targetMasks = new Set(marks.filter(part => stage?.where
    && namesPositiveMattePart(stage.where, part.name, scene.getPickForPart(part.name)))
    .map(part => part.mask));
  let excluded: Uint8Array | undefined;
  for (const part of marks) {
    if (targetMasks.has(part.mask)) continue;
    const ref = { part: part.name };
    // The grounded ink or object footprint avoids treating the target's cleanup collar as a source defect.
    const mask = atlas.getMarkCore?.(ref, grid) ?? (part.provenance === 'derived' ? null : atlas.getMask(ref, grid));
    if (mask?.length !== size.width * size.height) continue;
    const hasSeparateSupport = mask.some((value, index) => {
      if (!value) return false;
      const x = index % size.width - roi.x;
      const y = Math.floor(index / size.width) - roi.y;
      return x < 0 || y < 0 || x >= roi.width || y >= roi.height || !alpha[y * roi.width + x];
    });
    if (!hasSeparateSupport) continue;
    excluded ??= new Uint8Array(mask.length);
    for (let i = 0; i < mask.length; i += 1) if (mask[i]) excluded[i] = 255;
  }
  return excluded;
}

function isCompetingMarkKind(kind: string): boolean {
  return (DONOR_COMPETING_MARK_KINDS as readonly string[]).includes(kind);
}

function buildAskMarkReplaceContext(input: {
  readonly src: Parameters<RunSourceFn>[0];
  readonly crop: Parameters<RunSourceFn>[1];
  readonly matte: Uint8Array;
  readonly stage: Parameters<RunSourceFn>[4];
  readonly sceneModel: SceneModel | null;
  readonly allowGenerative: boolean;
  readonly allowMarkReplaceCleanPlate?: boolean | (() => boolean);
  readonly hasWorkerMarkRemoval: boolean;
  readonly onDiagnostics?: (diagnostics: Readonly<Record<string, unknown>>) => void;
}): AssetMarkReplaceContext | undefined {
  const { src, crop, matte, stage, sceneModel, allowGenerative, allowMarkReplaceCleanPlate, hasWorkerMarkRemoval, onDiagnostics } = input;
  if (!('asset' in src) || src.fit !== 'contain') return undefined;
  const atlas = stage?.atlas ?? (!stage?.frame ? sceneModel?.toPartAtlas() : undefined);
  if (!atlas) return undefined;
  const grid = stage?.grid ?? 'working';

  const candidates = new Map<string, number | null>();
  if (sceneModel && !stage?.frame) {
    for (const part of groundedDonorParts(sceneModel)) {
      candidates.set(part.name, sceneModel.getPickForPart(part.name));
    }
  }
  for (const partId of atlas.listParts()) {
    if (candidates.has(partId)) continue;
    const meta = atlas.getPartMeta?.({ part: partId });
    if (meta && meta.reliable && isCompetingMarkKind(meta.kind)) {
      candidates.set(partId, meta.pick ?? null);
    }
  }
  if (candidates.size === 0) return undefined;

  const priorRemoved = stage?.priorRemovalWheres ?? [];
  const oldMarkAlpha = new Uint8Array(crop.width * crop.height);
  const activePartNames: string[] = [];
  for (const [partName, pick] of candidates) {
    if (priorRemoved.some(where => namesPositiveMattePart(where, partName, pick))) continue;
    const ref = { part: partName };
    const partMask = atlas.getMarkCore?.(ref, grid, crop.roi) ?? atlas.getMask(ref, grid, crop.roi);
    if (!partMask || partMask.length !== oldMarkAlpha.length) continue;
    let overlaps = false;
    for (let i = 0; i < oldMarkAlpha.length; i++) {
      if (partMask[i]! > 0 && matte[i]! > 0) {
        oldMarkAlpha[i] = 255;
        overlaps = true;
      }
    }
    if (overlaps) activePartNames.push(partName);
  }
  if (activePartNames.length === 0) return undefined;

  const personPartNames = new Set<string>();
  if (sceneModel && !stage?.frame) {
    for (const part of sceneModel.getPartsByKind('person')) {
      if (!part.unreliable) personPartNames.add(part.name);
    }
  }
  for (const partId of atlas.listParts()) {
    const meta = atlas.getPartMeta?.({ part: partId });
    if (partId === 'person' || meta?.kind === 'person') personPartNames.add(partId);
  }
  let personMask: Uint8Array | undefined;
  for (const partName of personPartNames) {
    const mask = atlas.getMask({ part: partName }, grid, crop.roi);
    if (!mask || mask.length !== oldMarkAlpha.length) continue;
    for (let i = 0; i < mask.length; i++) {
      if (mask[i]! > 0) {
        personMask ??= new Uint8Array(oldMarkAlpha.length);
        personMask[i] = 255;
      }
    }
  }

  const resolveNativeOldMark = (output: Size, roi: PixelRect): Uint8Array | null => {
    if (atlas.nativeSize.width !== output.width || atlas.nativeSize.height !== output.height) return null;
    const out = new Uint8Array(roi.width * roi.height);
    for (const partName of activePartNames) {
      const ref = { part: partName };
      const mask = atlas.getMarkCore?.(ref, 'native-roi', roi) ?? atlas.getMask(ref, 'native-roi', roi);
      if (!mask || mask.length !== out.length) continue;
      for (let i = 0; i < out.length; i++) if (mask[i]! > 0) out[i] = 255;
    }
    return out;
  };

  const resolveNativePersonMask = personPartNames.size > 0
    ? (output: Size, roi: PixelRect): Uint8Array | null => {
        if (atlas.nativeSize.width !== output.width || atlas.nativeSize.height !== output.height) return null;
        let out: Uint8Array | null = null;
        for (const partName of personPartNames) {
          const mask = atlas.getMask({ part: partName }, 'native-roi', roi);
          if (!mask || mask.length !== roi.width * roi.height) continue;
          for (let i = 0; i < mask.length; i++) {
            if (mask[i]! > 0) {
              out ??= new Uint8Array(roi.width * roi.height);
              out[i] = 255;
            }
          }
        }
        return out;
      }
    : undefined;

  const canEscalateCleanPlate = allowGenerative && (typeof allowMarkReplaceCleanPlate === 'function'
    ? allowMarkReplaceCleanPlate()
    : allowMarkReplaceCleanPlate === true);

  return {
    oldMarkAlpha,
    ...(personMask ? { personMask } : {}),
    localMethod: hasWorkerMarkRemoval ? 'remove-mark' : 'donor',
    allowCleanPlateEscalation: canEscalateCleanPlate,
    resolveNativeOldMark,
    ...(resolveNativePersonMask ? { resolveNativePersonMask } : {}),
    ...(onDiagnostics ? { onDiagnostics } : {}),
  };
}

function workerSourcesForStage(
  rawRunLayerSource: WorkerDispatch | undefined,
  input: ProgramWorkerSources,
  stage: Parameters<RunSourceFn>[4],
  signal: AbortSignal,
  allowGenerative = true,
): RunSourceFn {
  const {
    source, workingBytes, nativeSize, assets, layerSources, sceneModel, taskId, upscale,
    allowCompositeRelight, onCompositeRelightDiagnostics,
    allowMarkReplaceCleanPlate, onMarkReplaceDiagnostics, dispatchGenerativeSource,
  } = input;
  const resolveAssetForSource = (assetId: string) => {
    // Planners often name the person's attachment by its file name; with one reference there is nothing to confuse it with.
    // Exclude machine-made internal references (REPAIR, REPAIR_PARENT, collection-reference, edit_result) so only person-supplied artwork resolves.
    const references = assets.filter(isPersonSuppliedGeneralImageReference);
    const match = references.find(asset => asset.id === assetId)
      ?? references.find(asset => asset.name === assetId)
      ?? (assetId === 'logo' || references.length === 1 ? references[0] : undefined);
    if (!match) return null;
    const bytes = decodeGeneralImagePixels(match);
    return bytes ? { width: match.width, height: match.height, data: bytes } : null;
  };

  const { onWorkerSourceOutcome } = input;
  const runLayerSource: WorkerDispatch | undefined = rawRunLayerSource && onWorkerSourceOutcome
    ? async (request, signal) => {
        const result = await rawRunLayerSource(request, signal);
        const measurements = result.kind === 'pixels' ? result.measurements : {};
        // Removal method 3 is the fill model, unless the photo's own repeating pattern was copied in its place.
        if (result.kind === 'pixels' && (request.kind === 'lama' || (measurements.removalMethod === 3 && measurements.donorApplied !== 1))) {
          modelPainted = true;
        }
        onWorkerSourceOutcome({
          kind: request.kind, refused: result.kind === 'refused',
          ...(measurements.removalMethod !== undefined ? { removalMethod: measurements.removalMethod } : {}),
          ...(measurements.textureTiles !== undefined ? { textureTiles: measurements.textureTiles } : {}),
          summary: result.kind === 'pixels' ? result.summary : result.reason,
        });
        return result;
      }
    : rawRunLayerSource;
  const activeWorkerLayerSources = new Set(runLayerSource ? layerSources : []);
  // Set where a worker reply is decoded. This closure serves one source call, so the flag is that call's evidence.
  let workerReplied = false;
  /** Set where a trained image model's pixels go into this call's answer. */
  let modelPainted = false;
  const sliceFullMaskToRoi = (
    fullMask: Uint8Array,
    fullW: number,
    roi: Readonly<{ x: number; y: number; width: number; height: number }>,
  ): Uint8Array => {
    const out = new Uint8Array(roi.width * roi.height);
    for (let ry = 0; ry < roi.height; ry += 1) {
      const srcRow = (roi.y + ry) * fullW + roi.x;
      out.set(fullMask.subarray(srcRow, srcRow + roi.width), ry * roi.width);
    }
    return out;
  };
  const photo = stage?.raster ?? { width: source.width, height: source.height, data: workingBytes };
  // Worker pixel solvers (`measuredMarkRemoval.py` far ring, LaMa 32 px context, recolor shade estimation,
  // ground-composite harmonization/shadow) require exterior photo context beyond the tight 12 px runner band.
  const padWorkerSourceContext = (
    roi: Readonly<{ x: number; y: number; width: number; height: number }>,
    cropRgba: Uint8Array,
    padPx: number,
  ) => {
    const { x: winX, y: winY, width: winW, height: winH } = padPixelRect(roi, photo, padPx);
    const offX = roi.x - winX;
    const offY = roi.y - winY;
    const rgba = new Uint8Array(winW * winH * 4);
    const winRowBytes = winW * 4;
    for (let wy = 0; wy < winH; wy += 1) {
      const srcOff = ((winY + wy) * photo.width + winX) * 4;
      rgba.set(photo.data.subarray(srcOff, srcOff + winRowBytes), wy * winRowBytes);
    }
    const roiRowBytes = roi.width * 4;
    for (let ry = 0; ry < roi.height; ry += 1) {
      const dstOff = ((offY + ry) * winW + offX) * 4;
      rgba.set(cropRgba.subarray(ry * roiRowBytes, (ry + 1) * roiRowBytes), dstOff);
    }
    const embedMask = (roiMask: Uint8Array): Uint8Array => {
      const out = new Uint8Array(winW * winH);
      for (let ry = 0; ry < roi.height; ry += 1) {
        out.set(roiMask.subarray(ry * roi.width, (ry + 1) * roi.width), (offY + ry) * winW + offX);
      }
      return out;
    };
    return {
      win: Object.freeze({ x: winX, y: winY, width: winW, height: winH }),
      offX,
      offY,
      rgba,
      embedMask,
    };
  };
  const decodeWorkerCrop = (
    result: GeneralImageLayerSourceResult,
    roi: Readonly<{ x: number; y: number; width: number; height: number }>,
    padded?: Readonly<{ width: number; height: number; offX: number; offY: number }>,
  ): import('@/lib/automation/generalImage/layerProgramTypes').RgbCrop => {
    workerReplied = true;
    if (result.kind === 'refused') {
      throw markWorkerAnswered(new SourceUnavailableError(result.sourceKind, result.reason));
    }
    const decoded = decodeGeneralImagePixels(result.pixels);
    const expectedW = padded?.width ?? roi.width;
    const expectedH = padded?.height ?? roi.height;
    if (!decoded || result.pixels.width !== expectedW || result.pixels.height !== expectedH) {
      throw new SourceUnavailableError('worker:layer-source', 'Worker returned an invalid layer source raster.');
    }
    const grownPlane = result.grownCoverage8Base64 === undefined
      ? null : decodeGeneralImageBytes(result.grownCoverage8Base64, expectedW * expectedH);
    if (result.grownCoverage8Base64 !== undefined && !grownPlane) {
      throw new SourceUnavailableError('worker:layer-source', 'Worker returned an invalid grown removal coverage.');
    }
    // Grown coverage keeps the reply's crop geometry. Coverage in the padded context outside the ROI is dropped.
    const withGrown = (data: Uint8Array, alpha: Uint8Array | null) => {
      const base = { width: roi.width, height: roi.height, roi: Object.freeze({ ...roi }), data };
      return Object.freeze(alpha?.some(Boolean)
        ? { ...base, grownCoverage: Object.freeze({ alpha, data: data.slice() }) } : base);
    };
    if (!padded || (padded.offX === 0 && padded.offY === 0 && padded.width === roi.width && padded.height === roi.height)) {
      return markWorkerAnswered(withGrown(decoded, grownPlane));
    }
    const sliced = new Uint8Array(roi.width * roi.height * 4);
    const slicedGrown = grownPlane ? new Uint8Array(roi.width * roi.height) : null;
    const roiRowBytes = roi.width * 4;
    for (let ry = 0; ry < roi.height; ry += 1) {
      const srcOff = ((padded.offY + ry) * padded.width + padded.offX) * 4;
      sliced.set(decoded.subarray(srcOff, srcOff + roiRowBytes), ry * roiRowBytes);
      const planeOff = (padded.offY + ry) * padded.width + padded.offX;
      slicedGrown?.set(grownPlane!.subarray(planeOff, planeOff + roi.width), ry * roi.width);
    }
    return markWorkerAnswered(withGrown(sliced, slicedGrown));
  };
  const tooLargeForLayerWire = ({ width, height }: Size) => width * height > GENERAL_IMAGE_LIMITS.maxPixels;
  const submitTiles = async (
    raster: Raster,
    alpha: Uint8Array,
    roi: PixelRect,
    resultRoi: PixelRect,
    build: (crop: GeneralImagePixels,
      tile: PixelRect, matte: Uint8Array) => GeneralImageLayerSourceRequest | null,
    context?: number,
  ) => {
    const output = await renderFeatheredSourceTiles(raster, alpha, async (tile, window) => {
      const crop = encodeGeneralImagePixels(tile.width, tile.height, tile.data);
      if (!crop) throw new SourceUnavailableError('worker:layer-source', 'Could not encode a helper tile.');
      const request = build(crop, window, sliceLayerSourceMask(alpha, raster.width, window));
      if (!request) return tile;
      const result = await runLayerSource!(request, signal);
      // A tile's refusal says nothing about the other tiles or about the whole matte as one crop.
      if (result.kind === 'refused') {
        workerReplied = true;
        throw markWorkerAnswered(new TileSourceRefusedError(result.sourceKind, result.reason));
      }
      return decodeWorkerCrop(result, { x: 0, y: 0, width: tile.width, height: tile.height });
    }, signal, context);
    return Object.freeze({ width: roi.width, height: roi.height, roi: resultRoi,
      data: sliceDestinationRoi(output.raster, roi) });
  };
  const paddedRaster = (ctx: ReturnType<typeof padWorkerSourceContext>): Raster => ({
    width: ctx.win.width, height: ctx.win.height, data: ctx.rgba,
  });
  const relativeRoi = (ctx: ReturnType<typeof padWorkerSourceContext>, roi: PixelRect) =>
    ({ ...roi, x: ctx.offX, y: ctx.offY });
  // Native-ROI stage rasters are already bounded to the scaled <= 1.5 MP context window.
  const contextPad = stage?.grid === 'native-roi' ? NATIVE_ROI_MAX_CONTEXT_PAD_PX : WORKER_SOURCE_CONTEXT_PAD_PX;
  // One wider retry is bounded: never on the native ROI, only on a working photo that fits one wire crop, and only when
  // the padded crop did not already hold the whole photo.
  const canWidenCrop = (padded: Size) => stage?.grid !== 'native-roi'
    && !tooLargeForLayerWire(photo) && photo.width * photo.height <= 1_500_000
    && (padded.width < photo.width || padded.height < photo.height);
  const dispatchWorkerRecolor = runLayerSource && activeWorkerLayerSources.has('recolor-surface')
    ? async (req: import('@/lib/automation/generalImage/sources').WorkerRecolorRequest) => {
        const ctxWin = padWorkerSourceContext(req.rgbCrop.roi, req.rgbCrop.data, contextPad);
        const alpha = ctxWin.embedMask(req.alpha);
        const protect = req.protect ? ctxWin.embedMask(req.protect) : null;
        const request = (crop: GeneralImagePixels, matte: Uint8Array, protectedMask: Uint8Array | null): GeneralImageLayerSourceRequest => ({
          version: GENERAL_IMAGE_PROTOCOL, taskId, kind: 'recolor-surface', crop, alpha8Base64: bytesToBase64(matte),
          ...(protectedMask ? { protect8Base64: bytesToBase64(protectedMask) } : {}),
          targetRgb: req.targetRgb, strength: req.strength ?? 1, featherPx: req.featherPx ?? 1,
          protectHardware: req.protectHardware !== false, unmixEdges: req.unmixEdges !== false,
        });
        if (tooLargeForLayerWire(ctxWin.win)) {
          const permitted = protect ? alpha.map((value, i) => protect[i] ? 0 : value) : alpha;
          return submitTiles(paddedRaster(ctxWin), permitted, relativeRoi(ctxWin, req.rgbCrop.roi), req.rgbCrop.roi,
            (crop, window) => request(crop, sliceLayerSourceMask(alpha, ctxWin.win.width, window),
              protect && sliceLayerSourceMask(protect, ctxWin.win.width, window)));
        }
        const encodedCrop = encodeGeneralImagePixels(ctxWin.win.width, ctxWin.win.height, ctxWin.rgba);
        if (!encodedCrop) throw new SourceUnavailableError('op:recolor-surface', 'Could not encode recolor crop.');
        const res = await runLayerSource!(request(encodedCrop, alpha, protect), signal);
        return decodeWorkerCrop(res, req.rgbCrop.roi, { width: ctxWin.win.width, height: ctxWin.win.height, offX: ctxWin.offX, offY: ctxWin.offY });
      }
    : undefined;
  const dispatchWorkerMarkRemoval = runLayerSource && activeWorkerLayerSources.has('remove-mark')
    ? async (req: import('@/lib/automation/generalImage/sources').WorkerMarkRemovalRequest) => {
        const ctxWin = padWorkerSourceContext(req.rgbCrop.roi, req.rgbCrop.data, contextPad);
        const alpha = ctxWin.embedMask(req.alpha);
        const buildRequest = (crop: GeneralImagePixels, matte: Uint8Array) => ({
          version: GENERAL_IMAGE_PROTOCOL, taskId, kind: 'remove-mark', crop, alpha8Base64: bytesToBase64(matte),
          inpaintQualified: req.inpaintQualified !== false && activeWorkerLayerSources.has('lama'),
          ventGuard: req.ventGuard === true,
          ...(req.lamaCompetes === true ? { lamaCompetes: true } : {}),
        } satisfies GeneralImageLayerSourceRequest);
        if (tooLargeForLayerWire(ctxWin.win)) {
          return submitTiles(paddedRaster(ctxWin), alpha, relativeRoi(ctxWin, req.rgbCrop.roi), req.rgbCrop.roi,
            (crop, _window, matte) => buildRequest(crop, matte));
        }
        const encodedCrop = encodeGeneralImagePixels(ctxWin.win.width, ctxWin.win.height, ctxWin.rgba);
        if (!encodedCrop) throw new SourceUnavailableError('op:remove-mark', 'Could not encode mark-removal crop.');
        const request = buildRequest(encodedCrop, alpha);
        const padded = { width: ctxWin.win.width, height: ctxWin.win.height, offX: ctxWin.offX, offY: ctxWin.offY };
        const first = await runLayerSource!(request, signal);
        // A wider backdrop can support the fit when the initial crop is too tightly framed. A refusal for what the
        // region is repeats on any backdrop, so only context starvation and unlisted refusals widen. A crop that ran the
        // worker out of memory would only run it out again on a larger one.
        if (first.kind === 'refused' && deterministicWorkerRefusal(first.sourceKind, first.reason) !== 'region'
          && !refusedForMemory(first) && canWidenCrop(padded)) {
          const full = padWorkerSourceContext(req.rgbCrop.roi, req.rgbCrop.data, Math.max(photo.width, photo.height));
          const encodedFull = encodeGeneralImagePixels(full.win.width, full.win.height, full.rgba);
          if (encodedFull) {
            const retry = await runLayerSource!(buildRequest(encodedFull, full.embedMask(req.alpha)), signal);
            return decodeWorkerCrop(retry, req.rgbCrop.roi,
              { width: full.win.width, height: full.win.height, offX: full.offX, offY: full.offY });
          }
        }
        return decodeWorkerCrop(first, req.rgbCrop.roi, padded);
      }
    : undefined;
  const dispatchWorkerDonorInpaint = runLayerSource && activeWorkerLayerSources.has('donor')
    ? async (req: import('@/lib/automation/generalImage/sources').WorkerDonorInpaintRequest) => {
        const full = req.fullPhoto ?? photo;
        const donorExclusion = sceneModel && groundedDonorExclusion(sceneModel, stage, full, req);
        if (tooLargeForLayerWire(full)) {
          const { roi } = req.rgbCrop;
          const alpha = new Uint8Array(full.width * full.height);
          for (let y = 0; y < roi.height; y++) {
            alpha.set(req.alpha.subarray(y * roi.width, (y + 1) * roi.width), (roi.y + y) * full.width + roi.x);
          }
          return submitTiles(full, alpha, roi, roi, (crop, window, matte) => ({
            version: GENERAL_IMAGE_PROTOCOL, taskId, kind: 'donor', fullPhoto: crop,
            roi: { x: 0, y: 0, width: crop.width, height: crop.height },
            alpha8Base64: bytesToBase64(matte), requireVerified: true,
            ...(donorExclusion ? { donorExclusion8Base64: bytesToBase64(sliceLayerSourceMask(donorExclusion, full.width, window)) } : {}),
          }), 192);
        }
        const encodedFull = full.data === workingBytes
          ? { width: photo.width, height: photo.height, rgbaBase64: source.rgbaBase64 }
          : encodeGeneralImagePixels(full.width, full.height, full.data);
        if (!encodedFull) throw new SourceUnavailableError('inpaint:donor', 'Could not encode full photo for donor inpaint.');
        const res = await runLayerSource!(
          {
            version: GENERAL_IMAGE_PROTOCOL,
            taskId: taskId,
            kind: 'donor',
            fullPhoto: encodedFull,
            roi: req.rgbCrop.roi,
            alpha8Base64: bytesToBase64(req.alpha),
            ...(donorExclusion ? { donorExclusion8Base64: bytesToBase64(donorExclusion) } : {}),
            requireVerified: true,
          },
          signal,
        );
        return decodeWorkerCrop(res, req.rgbCrop.roi);
      }
    : undefined;
  const dispatchWorkerLamaInpaint = runLayerSource && activeWorkerLayerSources.has('lama')
    ? async (req: import('@/lib/automation/generalImage/sources').WorkerLamaInpaintRequest) => {
        const ctxWin = padWorkerSourceContext(req.rgbCrop.roi, req.rgbCrop.data, contextPad);
        const alpha = ctxWin.embedMask(req.alpha);
        const buildRequest = (crop: GeneralImagePixels, matte: Uint8Array): GeneralImageLayerSourceRequest => ({
          version: GENERAL_IMAGE_PROTOCOL, taskId, kind: 'lama', crop, alpha8Base64: bytesToBase64(matte),
        });
        if (tooLargeForLayerWire(ctxWin.win)) {
          return submitTiles(paddedRaster(ctxWin), alpha, relativeRoi(ctxWin, req.rgbCrop.roi), req.rgbCrop.roi,
            (crop, _window, matte) => buildRequest(crop, matte));
        }
        const encodedCrop = encodeGeneralImagePixels(ctxWin.win.width, ctxWin.win.height, ctxWin.rgba);
        if (!encodedCrop) throw new SourceUnavailableError('inpaint:lama', 'Could not encode LaMa inpaint crop.');
        const padded = { width: ctxWin.win.width, height: ctxWin.win.height, offX: ctxWin.offX, offY: ctxWin.offY };
        const first = await runLayerSource!(buildRequest(encodedCrop, alpha), signal);
        // Context starvation is the one LaMa refusal a wider backdrop can answer; every other reason is sent once.
        if (first.kind === 'refused' && deterministicWorkerRefusal(first.sourceKind, first.reason) === 'context'
          && canWidenCrop(padded)) {
          const full = padWorkerSourceContext(req.rgbCrop.roi, req.rgbCrop.data, Math.max(photo.width, photo.height));
          const encodedFull = encodeGeneralImagePixels(full.win.width, full.win.height, full.rgba);
          if (encodedFull) {
            const retry = await runLayerSource!(buildRequest(encodedFull, full.embedMask(req.alpha)), signal);
            return decodeWorkerCrop(retry, req.rgbCrop.roi,
              { width: full.win.width, height: full.win.height, offX: full.offX, offY: full.offY });
          }
        }
        return decodeWorkerCrop(first, req.rgbCrop.roi, padded);
      }
    : undefined;
  const dispatchWorkerGroundComposite = runLayerSource && activeWorkerLayerSources.has('ground-composite')
    ? async (req: import('@/lib/automation/generalImage/sources').WorkerGroundCompositeRequest) => {
        const roi = req.rgbCrop.roi;
        const ctxWin = padWorkerSourceContext(roi, req.rgbCrop.data, contextPad);
        const p = req.params && typeof req.params === 'object' && !Array.isArray(req.params)
          ? req.params as Readonly<Record<string, unknown>>
          : {};
        const harmonize = typeof p.harmonize === 'number' && Number.isFinite(p.harmonize) ? Math.max(0, Math.min(1, p.harmonize)) : 0.65;
        const contact = typeof p.contact === 'number' && Number.isFinite(p.contact) ? Math.max(0, Math.min(1, p.contact)) : 0.5;
        const resolvePart = (id: string) => stage
          ? stage.atlas.getMask({ part: id }, stage.grid)
          : sceneModel?.resolvePartMask(id, photo) ?? null;
        const numberedGrounded = sceneModel?.listNumberedParts() ?? [];
        const personParts = sceneModel?.getPartsByKind('person') ?? [];
        const where = stage?.where;
        const aggregatePeople = (part: typeof personParts[number]) =>
          part.provenance === 'tier1-delivery-gate' && part.label.startsWith('auto-people (');
        const targetPeople = where && sceneModel ? personParts.filter(person =>
          !aggregatePeople(person) && namesPositiveMattePart(where, person.name, sceneModel.getPickForPart(person.name))) : [];
        if (targetPeople.length > 1) {
          throw new SourceUnavailableError('op:ground-composite', 'Ground-composite requires a single grounded subject.');
        }
        const protectedSubject = stage?.compositeSubject;
        const subjectRef = targetPeople[0] ? { part: targetPeople[0].name } : protectedSubject;
        const subjectId = subjectRef && ('part' in subjectRef ? subjectRef.part : stage?.atlas.getPartMeta?.(subjectRef)?.id);
        const targetPerson = targetPeople[0] ?? personParts.find(part => part.name === subjectId);
        let fullSubject = resolvePart('product');
        if (stage && subjectRef !== undefined) {
          const nativeSubject = subjectRef && stage.grid === 'native-roi' ? stage.atlas.getNativeSilhouette?.(subjectRef) : null;
          fullSubject = nativeSubject ?? (subjectRef && stage.atlas.getMask(subjectRef, stage.grid));
        }
        let fullFloor = resolvePart('floor');
        if (!fullSubject && subjectRef === undefined) {
          const groundedSubject = numberedGrounded.find(({ part }) =>
            part.kind === 'product' || part.kind === 'product-subpart' || part.kind === 'custom',
          );
          if (groundedSubject) {
            fullSubject = resolvePart(groundedSubject.part.name);
          }
        }
        if (!fullFloor) {
          const groundedFloor = numberedGrounded.find(({ part }) =>
            part.kind === 'floor' || /\b(?:floor|ground|concrete|pavement|surface)\b/i.test(part.label),
          );
          if (groundedFloor) {
            fullFloor = resolvePart(groundedFloor.part.name);
          }
        }
        let subjectAlpha: Uint8Array;
        let floorAlpha: Uint8Array;
        if (fullSubject && fullFloor) {
          subjectAlpha = sliceFullMaskToRoi(fullSubject, photo.width, ctxWin.win);
          floorAlpha = sliceFullMaskToRoi(fullFloor, photo.width, ctxWin.win);
        } else if (
          !stage?.frame
          && typeof p.left === 'number' && typeof p.top === 'number' && typeof p.right === 'number' && typeof p.bottom === 'number'
          && typeof p.floorLeft === 'number' && typeof p.floorTop === 'number' && typeof p.floorRight === 'number' && typeof p.floorBottom === 'number'
        ) {
          const roiSubject = new Uint8Array(roi.width * roi.height);
          const roiFloor = new Uint8Array(roi.width * roi.height);
          const sx0 = Math.floor((p.left / GENERAL_IMAGE_REMOVAL_GRID) * photo.width);
          const sy0 = Math.floor((p.top / GENERAL_IMAGE_REMOVAL_GRID) * photo.height);
          const sx1 = Math.ceil((p.right / GENERAL_IMAGE_REMOVAL_GRID) * photo.width);
          const sy1 = Math.ceil((p.bottom / GENERAL_IMAGE_REMOVAL_GRID) * photo.height);
          const fx0 = Math.floor((p.floorLeft / GENERAL_IMAGE_REMOVAL_GRID) * photo.width);
          const fy0 = Math.floor((p.floorTop / GENERAL_IMAGE_REMOVAL_GRID) * photo.height);
          const fx1 = Math.ceil((p.floorRight / GENERAL_IMAGE_REMOVAL_GRID) * photo.width);
          const fy1 = Math.ceil((p.floorBottom / GENERAL_IMAGE_REMOVAL_GRID) * photo.height);
          for (let ry = 0; ry < roi.height; ry += 1) {
            const py = roi.y + ry;
            for (let rx = 0; rx < roi.width; rx += 1) {
              const px = roi.x + rx;
              const idx = ry * roi.width + rx;
              const a = req.alpha[idx]!;
              if (px >= sx0 && px < sx1 && py >= sy0 && py < sy1 && (fullSubject ? fullSubject[py * photo.width + px]! > 0 : a > 0)) {
                roiSubject[idx] = a;
              }
              if (px >= fx0 && px < fx1 && py >= fy0 && py < fy1 && roiSubject[idx] === 0) {
                roiFloor[idx] = 255;
              }
            }
          }
          subjectAlpha = ctxWin.embedMask(roiSubject);
          floorAlpha = ctxWin.embedMask(roiFloor);
        } else {
          // Never treat the complement of the subject (`req.alpha \ subjectAlpha`) as a floor plane:
          // that slices harmonization seams across walls, sky, backgrounds, and people.
          throw new SourceUnavailableError(
            'op:ground-composite',
            'Ground-composite requires both grounded subject and floor plane masks.',
          );
        }
        // A protected subject can anchor the floor shadow from outside the writable matte.
        if (protectedSubject === undefined || targetPeople.length > 0) {
          const permittedSubject = ctxWin.embedMask(req.alpha);
          for (let i = 0; i < subjectAlpha.length; i++) {
            subjectAlpha[i] = Math.min(subjectAlpha[i]!, permittedSubject[i]!);
          }
        }
        // The targeted person is eligible for subject treatment. Every person is excluded from the floor.
        for (const personPart of personParts) {
          const personMask = resolvePart(personPart.name);
          if (!personMask) continue;
          const personSlice = sliceFullMaskToRoi(personMask, photo.width, ctxWin.win);
          // The aggregate still protects the floor. Individual masks preserve overlaps with other people.
          const protectsFromSubject = !targetPerson || (personPart.mask.maskSha256 !== targetPerson.mask.maskSha256
            && !aggregatePeople(personPart));
          for (let i = 0; i < personSlice.length; i++) {
            if (personSlice[i]! > 0) {
              if (protectsFromSubject) subjectAlpha[i] = 0;
              floorAlpha[i] = 0;
            }
          }
        }
        const buildRequest = (crop: GeneralImagePixels, subject: Uint8Array, floor: Uint8Array): GeneralImageLayerSourceRequest => ({
          version: GENERAL_IMAGE_PROTOCOL, taskId, kind: 'ground-composite', crop,
          subjectAlpha8Base64: bytesToBase64(subject), floorAlpha8Base64: bytesToBase64(floor), harmonize, contact,
        });
        if (tooLargeForLayerWire(ctxWin.win)) {
          const alpha = subjectAlpha.map((value, i) => value | floorAlpha[i]!);
          return submitTiles(paddedRaster(ctxWin), alpha, relativeRoi(ctxWin, roi), roi, (crop, window) => {
            const subject = sliceLayerSourceMask(subjectAlpha, ctxWin.win.width, window);
            const floor = sliceLayerSourceMask(floorAlpha, ctxWin.win.width, window);
            return subject.some(Boolean) && floor.some(Boolean) ? buildRequest(crop, subject, floor) : null;
          });
        }
        const encodedCrop = encodeGeneralImagePixels(ctxWin.win.width, ctxWin.win.height, ctxWin.rgba);
        if (!encodedCrop) throw new SourceUnavailableError('op:ground-composite', 'Could not encode ground-composite crop.');
        const res = await runLayerSource!(buildRequest(encodedCrop, subjectAlpha, floorAlpha), signal);
        const canEscalateComposite = allowGenerative && (typeof allowCompositeRelight === 'function'
          ? allowCompositeRelight()
          : allowCompositeRelight === true);
        if (!canEscalateComposite) {
          return decodeWorkerCrop(res, roi, { width: ctxWin.win.width, height: ctxWin.win.height, offX: ctxWin.offX, offY: ctxWin.offY });
        }
        const localFull = decodeWorkerCrop(res, ctxWin.win);
        const sliceCtxToRoi = (fullData: Uint8Array) => {
          if (ctxWin.offX === 0 && ctxWin.offY === 0 && ctxWin.win.width === roi.width && ctxWin.win.height === roi.height) {
            return Object.freeze({ width: roi.width, height: roi.height, roi: Object.freeze({ ...roi }), data: fullData });
          }
          const sliced = new Uint8Array(roi.width * roi.height * 4);
          const roiRowBytes = roi.width * 4;
          for (let ry = 0; ry < roi.height; ry += 1) {
            const srcOff = ((ctxWin.offY + ry) * ctxWin.win.width + ctxWin.offX) * 4;
            sliced.set(fullData.subarray(srcOff, srcOff + roiRowBytes), ry * roiRowBytes);
          }
          return Object.freeze({ width: roi.width, height: roi.height, roi: Object.freeze({ ...roi }), data: sliced });
        };
        const permittedInCtx = ctxWin.embedMask(req.alpha);
        const lockSubjectInteriorBytes = protectedSubject !== undefined && targetPeople.length === 0;
        const authorizedAlpha = new Uint8Array(subjectAlpha.length);
        for (let i = 0; i < authorizedAlpha.length; i++) {
          if (!permittedInCtx[i]) continue;
          if (floorAlpha[i]! > 0 || (!lockSubjectInteriorBytes && subjectAlpha[i]! > 0)) {
            authorizedAlpha[i] = 255;
          }
        }
        const ctxRaster = paddedRaster(ctxWin);
        const deficit = assessCompositeGroundingDeficit({
          source: ctxRaster,
          localCandidate: localFull,
          subjectAlpha,
          floorAlpha,
          authorizedMask: authorizedAlpha,
        });
        if (!deficit.shouldEscalate) {
          return sliceCtxToRoi(localFull.data);
        }
        // Lock the eroded subject interior as unmasked (0) registration anchors so smooth-floor or
        // studio-white composites retain textured anchors and stay within crop-only editable bounds.
        const sendMask = buildCompositeRegistrationMask(authorizedAlpha, subjectAlpha, ctxWin.win.width, ctxWin.win.height);
        if (!sendMask.some(Boolean)) {
          return sliceCtxToRoi(localFull.data);
        }
        const relightRing = computeRing(sendMask, ctxWin.win.width, ctxWin.win.height, 12);
        let generatedCrop: import('@/lib/automation/generalImage/layerProgramTypes').RgbCrop | null = null;
        try {
          generatedCrop = await dispatchGenerativeSource({
            cropOnly: true,
            patchKind: 'composite-relight',
            prompt: paidPatchPrompt({ kind: 'composite-relight', width: ctxWin.win.width, height: ctxWin.win.height }),
            refs: [],
            rgbCrop: Object.freeze({ width: ctxWin.win.width, height: ctxWin.win.height, roi: ctxWin.win, data: ctxWin.rgba }),
            alpha: sendMask,
            ring: relightRing,
          }, stage?.frame ?? null);
        } catch (error) {
          if (error instanceof SourceUnavailableError) {
            return sliceCtxToRoi(localFull.data);
          }
          throw error;
        }
        signal.throwIfAborted();
        if (!generatedCrop || generatedCrop.width !== ctxWin.win.width || generatedCrop.height !== ctxWin.win.height) {
          return sliceCtxToRoi(localFull.data);
        }
        const registered = registerCompositeCandidate({
          source: ctxRaster,
          candidate: generatedCrop,
          subjectAlpha,
          floorAlpha,
          authorizedMask: authorizedAlpha,
        });
        if (!registered.ok) {
          return sliceCtxToRoi(localFull.data);
        }
        const fused = fuseCompositeGenerativeGrounding({
          source: ctxRaster,
          generated: registered.raster,
          localCandidate: localFull,
          subjectAlpha,
          floorAlpha,
          authorizedMask: authorizedAlpha,
          options: { lockSubjectInteriorBytes },
        });
        onCompositeRelightDiagnostics?.({ ...fused.diagnostics, registrationAnchorCount: registered.anchorCount });
        modelPainted = true;
        return sliceCtxToRoi(fused.raster.data);
      }
    : undefined;
  const upscaler = resolveProgramUpscaler(upscale);
  const dispatchUpscale = upscaler
    ? async (rgbCrop: import('@/lib/automation/generalImage/layerProgramTypes').RgbCrop, params: unknown) => {
        const request = generalImageUpscaleParameterRequest(params);
        if (!request) throw new SourceUnavailableError('op:upscale', UPSCALE_COPY.ratio);
        const target = generalImageUpscaleDimensions(rgbCrop, request);
        const refusal = generalImageUpscaleRefusal(rgbCrop, target);
        if (refusal) throw new SourceUnavailableError('op:upscale', refusal);
        const encodedCrop = encodeGeneralImagePixels(rgbCrop.width, rgbCrop.height, rgbCrop.data);
        if (!encodedCrop) throw new SourceUnavailableError('op:upscale', 'Could not encode upscale source.');
        const rendered = await upscaler(encodedCrop, target, signal);
        signal.throwIfAborted();
        const decoded = decodeGeneralImagePixels(rendered);
        if (!decoded || rendered.width !== target.width || rendered.height !== target.height) {
          throw new SourceUnavailableError('op:upscale', UPSCALE_COPY.unavailable);
        }
        return Object.freeze({ ...target, roi: Object.freeze({ x: 0, y: 0, ...target }), data: decoded });
      }
    : undefined;

  return (src, crop, matte, ring) => {
    const markReplace = buildAskMarkReplaceContext({
      src,
      crop,
      matte,
      stage,
      sceneModel,
      allowGenerative,
      allowMarkReplaceCleanPlate,
      hasWorkerMarkRemoval: Boolean(dispatchWorkerMarkRemoval),
      onDiagnostics: diagnostics => {
        if (diagnostics.substrateSource === 'paid-clean-plate') modelPainted = true;
        onMarkReplaceDiagnostics?.(diagnostics);
      },
    });
    workerReplied = false;
    modelPainted = false;
    const pending = runSourceWithContext(src, crop, matte, ring, {
      ...(sceneModel && !stage?.frame ? { sceneModel } : {}),
      nativeSize: stage?.frame?.requestedSize ?? nativeSize,
      fullPhoto: photo,
      signal,
      // The working grid must be the photo's own grid scaled, so a reframed stage never reads native pixels; and the
      // native photo must still be what the stage shows there, so a repair after an edit is measured where Keep makes it.
      ...(input.readNativeRoi && !stage?.frame && photo.width === source.width && photo.height === source.height
        && (!('op' in src) || src.op !== 'repair-compression'
          || stageUneditedUnderNativeRepair(photo, workingBytes, crop.roi, nativeSize))
        ? { readNativeRoi: input.readNativeRoi } : {}),
      resolveAsset: resolveAssetForSource,
      ...(markReplace ? { markReplace } : {}),
      ...(dispatchWorkerRecolor ? { runWorkerRecolor: dispatchWorkerRecolor } : {}),
      ...(dispatchWorkerMarkRemoval ? { runWorkerMarkRemoval: dispatchWorkerMarkRemoval } : {}),
      ...(dispatchWorkerDonorInpaint ? { runWorkerDonorInpaint: dispatchWorkerDonorInpaint } : {}),
      ...(dispatchWorkerLamaInpaint ? { runWorkerLamaInpaint: dispatchWorkerLamaInpaint } : {}),
      ...(dispatchWorkerGroundComposite ? { runWorkerGroundComposite: dispatchWorkerGroundComposite } : {}),
      ...(dispatchUpscale ? { runUpscale: dispatchUpscale } : {}),
      // A source that can finish locally can also have a paid fallback. Competition has no authority to trigger it.
      ...(allowGenerative ? { runGenerative: async request => {
        // A print or a clean plate is one ingredient of its layer: it has its own checks, and none of them reads a doubt.
        const shown = 'generative' in src;
        const reply = await dispatchGenerativeSource(shown ? { ...request, showDoubts: true } : request, stage?.frame ?? null, stage?.raster ?? null);
        if (shown) notePaidResultDoubt(src, paidResultDoubtBits(reply));
        return reply;
      } } : {}),
      ...(input.allowGraphicPrint === true ? { allowGraphicPrint: true as const } : {}),
      noteGraphicPrint: (note, used) => {
        if (used) modelPainted = true;
        input.onGraphicPrintNote?.(note, used);
      },
    });
    // A source may rebuild the worker's crop (blend, slice, fallback) and drop the tag; the call still heard the worker.
    return pending.then(
      patch => {
        if (modelPainted) input.onModelPainted?.(src);
        return workerReplied ? markWorkerAnswered(patch) : patch;
      },
      (error: unknown) => {
        throw workerReplied && error instanceof SourceUnavailableError ? markWorkerAnswered(error) : error;
      },
    );
  };
}
