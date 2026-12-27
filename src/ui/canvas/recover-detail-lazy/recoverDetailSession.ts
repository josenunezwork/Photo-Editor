/**
 * Session and commit machinery for Filter ▸ Sharp and Soft ▸ Recover Detail….
 *
 * Reads the active raster layer's blur off the main thread (`recoverDetailRead.worker.ts`), runs
 * `PHOTO_DEBLUR_METHOD` (and the noisy-photo clean-delta pass matching Ask) through the multi-worker
 * `WholeLayerFilterWorkerHost`, previews live via `openFilterCanvasPreview`, and commits as a single
 * Undo step named "Recover Detail".
 */
import type { Compositor } from '@/engine/Compositor';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { bakedFilterSourceRefusal } from '@/lib/layer/bakedFilterTarget';
import { PHOTO_DEBLUR_METHOD, photoDeblurParams, type PhotoBlur } from '@/lib/photoBlurShape';
import {
  BLUR_SMALL_EDGE,
  BLUR_UNDONE_BY,
  NOISY_DEBLUR_AMOUNT_SCALE,
  noisyDeblurDenoiseParams,
  sharpestCellRects,
} from '@/lib/photoBlurSharpness';
import { decodeNoiseProfile, isGrainyPhoto, isNoisyPhoto } from '@/lib/photoNoise';
import type { BlurToUndo } from '@/lib/pixelOps/photoBlurTrial';
import type { ShowNotification } from '@/lib/platform/notifications';
import { recordAppliedRecoverDetail } from '@/lib/shell/repeatLastFilter';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import { activeLayerOf, createId, layerSourceSize, type Layer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import {
  commandPublishedForDocument,
  flushPendingRasterCommit,
  hasPendingRasterCommit,
  useEditorStore,
  type DocumentCommitWitness,
} from '@/state/editorStore';
import { paintPastTransparencyLock } from '@/state/transparencyLock';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import { graphicsCaughtUp } from '@/ui/canvas/hooks/graphicsCaughtUp';
import {
  BoundedRegionPixelOpIntegrityError,
  commitBoundedRegionPixelOpTransaction,
} from '@/ui/canvas/pixelOps/boundedRegionPixelOpTransaction';
import { eraseCoverageForTarget } from '@/ui/canvas/pixelOps/coverage';
import {
  createCompatibleRegionTileDiffCommandParts,
  fullLayerHistoryBytes,
  imagePixelsRegion,
} from '@/ui/canvas/pixelOps/regionTileHistory';
import { type WholeLayerFilterCoverage, type WholeLayerFilterSelectionScope } from '@/ui/canvas/pixelOps/wholeLayerFilterSelection';
import { planWholeLayerFilterUpload } from '@/ui/canvas/pixelOps/wholeLayerFilterUploadPlan';
import { createWholeLayerFilterWorkerHost } from '@/ui/canvas/pixelOps/wholeLayerFilterWorkerFactory';
import type { WholeLayerFilterWorkerHost } from '@/ui/canvas/pixelOps/wholeLayerFilterWorkerHost';
import type { WholeLayerFilterWorkerCoverage } from '@/ui/canvas/pixelOps/wholeLayerFilterWorkerProtocol';
import { wholeLayerPixelOpReadbackMatches } from '@/ui/canvas/pixelOps/wholeLayerPixelOpReadback';
import {
  commitWholeLayerPixelOpTransaction,
  WholeLayerPixelOpIntegrityError,
  wholeLayerPixelOpPublicationIsExact,
} from '@/ui/canvas/pixelOps/wholeLayerPixelOpTransaction';
import type { PreviewFrame } from '@/ui/dialogs/filterDialogPreviewParams';

import { RECOVER_DETAIL_COPY as COPY } from './recoverDetailCopy';
import {
  RECOVER_DETAIL_FULL_PREVIEW_EDGE,
  RECOVER_DETAIL_PREVIEW_MAX_EDGE,
  recoverDetailAmount,
} from './recoverDetailMath';
import type { RecoverDetailPatchInput, RecoverDetailWorkerReply, RecoverDetailWorkerRequest } from './recoverDetailRead.worker';

/** Yields one task between large buffer copies so the browser keeps painting smoothly. */
const pause = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });

/** Active raster layer eligibility check matching Reduce Noise and its neighbors. */
export function activeRecoverDetailLayer(document: Document | null): { readonly layer: Layer } | { readonly refusal: string } {
  if (!document) return { refusal: COPY.noPhoto };
  const layer = activeLayerOf(document);
  if (!layer || layer.type !== 'raster' || layer.locked) return { refusal: COPY.noPhoto };
  const refusal = bakedFilterSourceRefusal(layer);
  if (refusal) return { refusal };
  return { layer };
}

/** Selection coverage for Recover Detail: clips when the caller asks for `'selection'`, whole layer otherwise. */
export function recoverDetailCoverage(
  layer: Layer,
  size: Readonly<{ width: number; height: number }>,
  selection: Selection | null,
  scope: WholeLayerFilterSelectionScope,
): WholeLayerFilterCoverage {
  if (scope !== 'selection' || !selection) return 'whole';
  const coverage = eraseCoverageForTarget({ layer, kind: 'layer', ...size, offset: { x: 0, y: 0 } }, selection);
  if (!coverage) return 'none';
  const { rect, bytes } = coverage;
  return !bytes && rect.w === size.width && rect.h === size.height ? 'whole' : coverage;
}

function serializeWorkerCoverage(coverage: WholeLayerFilterCoverage): {
  readonly payload?: WholeLayerFilterWorkerCoverage;
  readonly transfer: Transferable[];
} {
  if (coverage === 'whole' || coverage === 'none') return { transfer: [] };
  const bytes = coverage.bytes ? (coverage.bytes.slice().buffer as ArrayBuffer) : null;
  return {
    payload: { rect: { ...coverage.rect }, bytes },
    transfer: bytes ? [bytes] : [],
  };
}

/** Computed full-size output plus optional downsampled preview for >2560 px photos. */
export interface RecoverDetailComputed {
  readonly output: Uint8ClampedArray;
  readonly preview: PreviewFrame;
}

export interface RecoverDetailEngineDeps {
  readonly createHelper?: () => Worker;
  readonly createFilterHost?: () => WholeLayerFilterWorkerHost;
}

/**
 * Worker-backed compute engine for Recover Detail. Keeps the source buffer and (for noisy photos)
 * the one-time denoised copy resident without detaching them, so slider adjustments never repeat
 * noise reduction and aborting mid-flight never loses source pixels.
 */
export class RecoverDetailEngine {
  readonly #createHelper: () => Worker;
  readonly #createFilterHost: () => WholeLayerFilterWorkerHost;
  #filterHost: WholeLayerFilterWorkerHost | null = null;
  #helperWorker: Worker | null = null;
  #helperHasOriginal = false;
  #helperHasClean = false;
  #nextId = 0;
  #disposed = false;

  #width = 0;
  #height = 0;
  #original: Uint8ClampedArray | null = null;
  #noiseEncoded: string | null = null;
  #grainStays = false;
  #grainy = false;
  #clean: Uint8ClampedArray | null = null;

  constructor(deps?: RecoverDetailEngineDeps) {
    this.#createHelper = deps?.createHelper
      ?? (() => new Worker(new URL('./recoverDetailRead.worker.ts', import.meta.url), { type: 'module' }));
    this.#createFilterHost = deps?.createFilterHost ?? createWholeLayerFilterWorkerHost;
  }

  #ensureHelper(): Worker {
    if (!this.#helperWorker) {
      this.#helperWorker = this.#createHelper();
      this.#helperHasOriginal = false;
      this.#helperHasClean = false;
    }
    return this.#helperWorker;
  }

  #ensureFilterHost(): WholeLayerFilterWorkerHost {
    if (!this.#filterHost) {
      this.#filterHost = this.#createFilterHost();
    }
    return this.#filterHost;
  }

  #callHelper<K extends RecoverDetailWorkerReply['kind']>(
    build: (id: number) => { readonly request: RecoverDetailWorkerRequest; readonly transfer?: Transferable[] },
    expectedKind: K,
    signal: AbortSignal,
    options?: Readonly<{ terminateOnAbort?: boolean }>,
  ): Promise<Extract<RecoverDetailWorkerReply, { kind: K }> | null> {
    if (this.#disposed || signal.aborted) return Promise.resolve(null);
    const worker = this.#ensureHelper();
    const id = ++this.#nextId;
    const { request, transfer } = build(id);
    const terminateOnAbort = options?.terminateOnAbort ?? true;
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value: Extract<RecoverDetailWorkerReply, { kind: K }> | null) => {
        if (settled) return;
        settled = true;
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
        worker.removeEventListener('messageerror', onError);
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      };
      const onMessage = (event: MessageEvent<RecoverDetailWorkerReply>) => {
        const reply = event.data;
        if (reply.id !== id) return;
        finish(reply.kind === expectedKind ? (reply as Extract<RecoverDetailWorkerReply, { kind: K }>) : null);
      };
      const onError = () => {
        this.#dropHelper();
        finish(null);
      };
      const onAbort = () => {
        if (terminateOnAbort) this.#dropHelper();
        finish(null);
      };
      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);
      worker.addEventListener('messageerror', onError);
      signal.addEventListener('abort', onAbort, { once: true });
      try {
        worker.postMessage(request, transfer ?? []);
      } catch {
        this.#dropHelper();
        finish(null);
      }
    });
  }

  #dropHelper(): void {
    this.#helperWorker?.terminate();
    this.#helperWorker = null;
    this.#helperHasOriginal = false;
    this.#helperHasClean = false;
  }

  /** Runs `readPhotoSharpness` + `findBlurToUndo` in the helper worker (0 ms main-thread block). */
  async readBlur(parts: readonly RecoverDetailPatchInput[], signal: AbortSignal): Promise<BlurToUndo | 'sharp' | 'rims' | null> {
    const transfer = parts.map((part) => part.pixels);
    const reply = await this.#callHelper(
      (id) => ({ request: { id, kind: 'read-blur', parts }, transfer }),
      'blur',
      signal,
      { terminateOnAbort: true },
    );
    return reply ? reply.result : null;
  }

  /**
   * Takes ownership of the layer's freshly read full-res pixels once (avoiding a redundant 96 MB
   * main-thread copy) and measures whole-photo noise off-thread.
   */
  async loadSource(
    pixels: Uint8Array | Uint8ClampedArray,
    width: number,
    height: number,
    signal: AbortSignal,
  ): Promise<boolean> {
    if (this.#disposed || signal.aborted) return false;
    if (this.#original && this.#original.byteLength > 0 && this.#width === width && this.#height === height && this.#noiseEncoded !== null) {
      return true;
    }
    const owned = pixels.byteOffset === 0 && pixels.byteLength === pixels.buffer.byteLength
      ? new Uint8ClampedArray(pixels.buffer, 0, pixels.byteLength)
      : new Uint8ClampedArray(pixels);
    const buffer = owned.buffer as ArrayBuffer;
    const reply = await this.#callHelper(
      (id) => ({ request: { id, kind: 'measure-noise', width, height, pixels: buffer }, transfer: [buffer] }),
      'noise',
      signal,
      { terminateOnAbort: true },
    );
    if (!reply || this.#disposed || signal.aborted) return false;
    const decoded = decodeNoiseProfile(reply.noise);
    this.#width = width;
    this.#height = height;
    this.#original = new Uint8ClampedArray(reply.pixels);
    this.#noiseEncoded = reply.noise;
    this.#grainStays = decoded !== null && isNoisyPhoto(decoded);
    this.#grainy = decoded !== null && isGrainyPhoto(decoded);
    this.#clean = null;
    this.#helperHasOriginal = reply.hasCachedOriginal;
    this.#helperHasClean = false;
    return true;
  }

  get original(): Uint8ClampedArray | null {
    return this.#original && this.#original.byteLength > 0 ? this.#original : null;
  }

  /**
   * Computes full-size deblurred pixels matching Ask byte-for-byte at 100%, plus a viewport-sized
   * preview frame when the photo is larger than `RECOVER_DETAIL_FULL_PREVIEW_EDGE`.
   */
  async compute(input: Readonly<{
    blur: PhotoBlur;
    baseAmount: number;
    strength: number;
    coverage: WholeLayerFilterCoverage;
    preserveAlpha: boolean;
    wantPreview: boolean;
    signal: AbortSignal;
  }>): Promise<RecoverDetailComputed | null> {
    const { blur, baseAmount, strength, coverage, preserveAlpha, wantPreview, signal } = input;
    const original = this.original;
    if (this.#disposed || signal.aborted || !original || this.#noiseEncoded === null) return null;
    if (coverage === 'none') return null;
    const width = this.#width;
    const height = this.#height;
    if (strength <= 0) {
      return {
        output: original,
        preview: { width, height, data: original },
      };
    }

    const effectiveAmount = recoverDetailAmount(baseAmount, strength);
    const host = this.#ensureFilterHost();
    if (host.busy) host.cancel('Superseded Recover Detail computation.');

    if (!this.#grainStays) {
      const copy = new Uint8ClampedArray(original.length);
      copy.set(original);
      if (copy.length > 4_000_000) await pause();
      if (this.#disposed || signal.aborted) return null;
      const outcome = await host.run({
        identity: host.nextIdentity('recover-detail', 'layer', 0),
        method: PHOTO_DEBLUR_METHOD,
        params: photoDeblurParams(blur, effectiveAmount),
        width,
        height,
        pixels: copy,
        coverage,
        preserveAlpha,
      }, signal);
      if (outcome.kind !== 'ok' || this.#disposed || signal.aborted) return null;
      const output = outcome.data;
      if (wantPreview && Math.max(width, height) > RECOVER_DETAIL_FULL_PREVIEW_EDGE) {
        const buffer = output.buffer as ArrayBuffer;
        const small = await this.#callHelper(
          (id) => ({ request: { id, kind: 'downsample', width, height, pixels: buffer, maxEdge: RECOVER_DETAIL_PREVIEW_MAX_EDGE }, transfer: [buffer] }),
          'downsampled',
          signal,
          { terminateOnAbort: false },
        );
        if (!small || this.#disposed || signal.aborted) return null;
        return {
          output: new Uint8ClampedArray(small.source),
          preview: { width: small.width, height: small.height, data: new Uint8ClampedArray(small.pixels) },
        };
      }
      return { output, preview: { width, height, data: output } };
    }

    // Noisy photo: exact same 2-step grain-preserving pipeline as Ask (denoise once -> deblur clean -> delta onto original).
    if (!this.#clean) {
      const denoiseCopy = new Uint8ClampedArray(original.length);
      denoiseCopy.set(original);
      if (denoiseCopy.length > 4_000_000) await pause();
      if (this.#disposed || signal.aborted) return null;
      const cleaned = await host.run({
        identity: host.nextIdentity('recover-detail', 'denoise', 0),
        method: 'denoiseImage',
        params: { ...noisyDeblurDenoiseParams(this.#grainy), noise: this.#noiseEncoded },
        width,
        height,
        pixels: denoiseCopy,
      }, signal);
      if (cleaned.kind !== 'ok' || this.#disposed || signal.aborted) return null;
      this.#clean = cleaned.data;
      this.#helperHasClean = false;
    }

    const cleanCopy = new Uint8ClampedArray(this.#clean.length);
    cleanCopy.set(this.#clean);
    if (cleanCopy.length > 4_000_000) await pause();
    if (this.#disposed || signal.aborted) return null;

    const deblurred = await host.run({
      identity: host.nextIdentity('recover-detail', 'deblur', 0),
      method: PHOTO_DEBLUR_METHOD,
      params: { ...photoDeblurParams(blur, effectiveAmount * NOISY_DEBLUR_AMOUNT_SCALE), noise: this.#noiseEncoded },
      width,
      height,
      pixels: cleanCopy,
    }, signal);
    if (deblurred.kind !== 'ok' || this.#disposed || signal.aborted) return null;

    // Never transfer `this.#original` or `this.#clean`: keep them intact on the main thread and
    // upload into `#helperWorker` once (structured clone on first use or after worker error).
    const deblurBuffer = deblurred.data.buffer as ArrayBuffer;
    const cov = serializeWorkerCoverage(coverage);
    const sendOriginal = !this.#helperHasOriginal ? original : undefined;
    const sendClean = !this.#helperHasClean ? this.#clean : undefined;
    const blended = await this.#callHelper(
      (id) => ({
        request: {
          id,
          kind: 'blend-grain',
          width,
          height,
          original: sendOriginal,
          clean: sendClean,
          deblurred: deblurBuffer,
          coverage: cov.payload,
          preserveAlpha,
          previewEdge: wantPreview ? RECOVER_DETAIL_PREVIEW_MAX_EDGE : undefined,
        },
        transfer: [deblurBuffer, ...cov.transfer],
      }),
      'blended',
      signal,
      { terminateOnAbort: false },
    );
    if (!blended || this.#disposed || signal.aborted) return null;
    this.#helperHasOriginal = true;
    this.#helperHasClean = true;
    const output = new Uint8ClampedArray(blended.output);
    const preview: PreviewFrame = blended.preview
      ? { width: blended.preview.width, height: blended.preview.height, data: new Uint8ClampedArray(blended.preview.pixels) }
      : { width, height, data: output };
    return { output, preview };
  }

  cancelWork(): void {
    this.#filterHost?.cancel('Recover Detail canceled.');
  }

  dispose(): void {
    this.#disposed = true;
    this.#filterHost?.dispose();
    this.#filterHost = null;
    this.#dropHelper();
    this.#original = null;
    this.#clean = null;
  }
}

/** Reads the twelve sharpest 256 px patches of `layer` and runs `findBlurToUndo` in the worker. */
export async function readActiveLayerBlur(
  compositor: Compositor,
  document: Document,
  layer: Layer,
  engine: RecoverDetailEngine,
  signal: AbortSignal,
  coverage: WholeLayerFilterCoverage = 'whole',
): Promise<BlurToUndo | 'sharp' | 'rims' | null> {
  if (coverage === 'whole' && useEditorStore.getState().history.undoStack.some((step) => BLUR_UNDONE_BY.has(step))) {
    return 'rims';
  }
  const { w: width, h: height } = layerSourceSize(layer);
  if (width < 1 || height < 1) return 'sharp';
  const plainLayerDoc: Document = {
    ...document,
    width,
    height,
    selection: null,
    layers: [{
      ...layer,
      effects: [],
      styles: [],
      hasMask: false,
      maskEnabled: false,
      clipToBelow: false,
      blendIf: undefined,
      visible: true,
      opacity: 1,
      blendMode: 'normal',
      offset: { x: 0, y: 0 },
      size: { w: width, h: height },
      rotation: 0,
      quad: undefined,
      parentId: null,
    }],
  };
  const small = await compositor.captureCompositeSampleAsync(plainLayerDoc, BLUR_SMALL_EDGE, signal);
  if (!small || signal.aborted) return null;
  const rects = sharpestCellRects(small, width, height);
  const parts: RecoverDetailPatchInput[] = [];
  for (const rect of rects) {
    if (signal.aborted) return null;
    const patch = await compositor.readLayerRegionPixelsSrgbAsync(layer, {
      x: rect.x,
      y: rect.y,
      w: rect.width,
      h: rect.height,
    });
    if (!patch || signal.aborted) return null;
    const copy = new Uint8ClampedArray(patch.data);
    parts.push({ width: patch.width, height: patch.height, pixels: copy.buffer });
  }
  return engine.readBlur(parts, signal);
}

/** Waits for pending upgrades and graphics catch-up, returning the ready active raster layer or a refusal. */
export async function prepareRecoverDetailTarget(signal: AbortSignal): Promise<
  | { readonly ok: true; readonly compositor: Compositor; readonly document: Document; readonly layer: Layer }
  | { readonly ok: false; readonly reason: string }
> {
  const port = shopReadyPort();
  const initialDoc = useEditorStore.getState().document;
  if (!port || !initialDoc) return { ok: false, reason: COPY.noPhoto };
  flushPendingRasterCommit();
  const state = useEditorStore.getState();
  if (port.editIsActive() || hasPendingRasterCommit() || state.automationDocumentIsolationActive || state.automationIsolationQuarantine) {
    return { ok: false, reason: COPY.busy };
  }
  await awaitPendingFullResolutionUpgrade(initialDoc.id);
  if (signal.aborted) return { ok: false, reason: COPY.changed };
  const liveDoc = useEditorStore.getState().document;
  const compositor = port.renderer();
  if (!liveDoc || !compositor || compositor.isContextLost()) return { ok: false, reason: COPY.unread };
  const checked = activeRecoverDetailLayer(liveDoc);
  if ('refusal' in checked) return { ok: false, reason: checked.refusal };
  await graphicsCaughtUp(compositor, signal);
  if (signal.aborted) return { ok: false, reason: COPY.changed };
  const afterCatchUp = useEditorStore.getState().document;
  if (afterCatchUp !== liveDoc) return { ok: false, reason: COPY.changed };
  return { ok: true, compositor, document: liveDoc, layer: checked.layer };
}

/**
 * Commits mended pixels onto `layer` as one Undo step named "Recover Detail", respecting any
 * selection without touching outside texels (using bounded tile history when eligible), and
 * records the step for Repeat Last Filter.
 */
export async function commitRecoverDetailPixels(input: Readonly<{
  compositor: Compositor;
  document: Document;
  layer: Layer;
  width: number;
  height: number;
  output: Uint8ClampedArray;
  coverage: WholeLayerFilterCoverage;
  blur: PhotoBlur;
  amount: number;
  strength: number;
  signal: AbortSignal;
  beforeCommit?: () => void;
  showToast?: ShowNotification;
}>): Promise<{ readonly ok: true; readonly revisionAfter: number } | { readonly ok: false; readonly reason: string }> {
  const { compositor, document, layer, width, height, output, coverage, blur, amount, strength, signal, beforeCommit, showToast } = input;
  const { resourceBridge, commitCompletedResourceCommand } = useEditorStore.getState();
  const copyLayerChecked = resourceBridge?.copyLayerChecked;
  const restoreLayerChecked = resourceBridge?.restoreLayerChecked;
  if (!resourceBridge || !copyLayerChecked || !restoreLayerChecked || compositor.isContextLost()) {
    return { ok: false, reason: COPY.unread };
  }
  const outputBytes = new Uint8Array(output.buffer, output.byteOffset, output.byteLength);
  const backupId = createId('op-backup');
  const finalId = createId('op-final');
  const uploadPlan = planWholeLayerFilterUpload({
    coverage,
    width,
    height,
    regionSupported: !layer.quad && !!resourceBridge.applyImageRegion
      && !!resourceBridge.captureDrawableTiles && !!resourceBridge.restoreDrawableTilesChecked,
  });
  const regionPlan = uploadPlan.kind === 'region' ? uploadPlan : null;
  const regionExpected = regionPlan
    ? { width: regionPlan.rect.w, height: regionPlan.rect.h, data: imagePixelsRegion(outputBytes, width, regionPlan.rect) }
    : null;
  const preparedUpload = !regionPlan && outputBytes.byteLength > 1_048_576
    && await compositor.prepareWholeLayerPixelsAsync(backupId, finalId, width, height, outputBytes, signal);
  if (signal.aborted) {
    if (preparedUpload) {
      try { resourceBridge.disposeBackup(finalId); } catch { /* best-effort cleanup */ }
      try { resourceBridge.disposeBackup(backupId); } catch { /* best-effort cleanup */ }
    }
    return { ok: false, reason: COPY.changed };
  }

  let historyOwnsSnapshots = false;
  try {
    // Synchronous publication fence: clear the live canvas preview before checking `editIsActive()`,
    // with no await from here to commit so the photo never flashes back to Before.
    beforeCommit?.();
    const live = useEditorStore.getState();
    const liveDoc = live.document;
    const liveLayer = activeLayerOf(liveDoc);
    if (compositor.isContextLost()
      || live.resourceBridge !== resourceBridge
      || liveDoc !== document
      || liveDoc.revision !== document.revision
      || !liveLayer
      || liveLayer.id !== layer.id
      || shopReadyPort()?.editIsActive()) {
      return { ok: false, reason: COPY.changed };
    }

    const regionOriginal = regionPlan ? compositor.readLayerRegionPixelsSrgb(layer, regionPlan.rect) : null;
    if (regionPlan && regionExpected && (!regionOriginal || wholeLayerPixelOpReadbackMatches(regionExpected, regionOriginal))) {
      return { ok: false, reason: regionOriginal ? COPY.selectionUnchanged : COPY.unread };
    }
    const uploadRegion = (): boolean => !!regionPlan && !!regionExpected && paintPastTransparencyLock(() => resourceBridge.applyImageRegion?.(
      layer.id, 'layer', layer.id, width, height, regionPlan.rect, regionExpected.data, 1, true,
    )) === true;
    const readRegion = () => (regionPlan ? compositor.readLayerRegionPixelsSrgb(layer, regionPlan.rect) : null);

    let commitWitness: DocumentCommitWitness;
    if (regionPlan?.history === 'tiles' && regionOriginal && regionExpected) {
      commitWitness = commitBoundedRegionPixelOpTransaction({
        expectedDocumentId: document.id,
        expectedRevision: document.revision + 1,
        original: regionOriginal,
        expected: regionExpected,
        rects: regionPlan.tileRects,
        captureTiles: (rects) => resourceBridge.captureDrawableTiles!(layer.id, 'layer', layer.id, rects, { preferHalfFloat: true }),
        uploadReplaceRegion: uploadRegion,
        readbackRegion: readRegion,
        restoreTilesChecked: (desired, current) => resourceBridge.restoreDrawableTilesChecked!(layer.id, 'layer', desired, current),
        commit: (diff) => {
          const parts = createCompatibleRegionTileDiffCommandParts(
            { layerId: layer.id, kind: 'layer' },
            diff,
            () => useEditorStore.getState().resourceBridge,
          );
          const witness = commitCompletedResourceCommand(
            COPY.title,
            parts.redo,
            parts.undo,
            undefined,
            parts.memoryBytes,
            {
              disposeRetainedSnapshots: parts.dispose,
              spillController: parts.spill,
            },
          );
          const committed = useEditorStore.getState().document;
          if (witness && committed) {
            compositor.adoptCachedCompositeRevision?.(committed);
          }
          return witness;
        },
      });
    } else {
      commitWitness = commitWholeLayerPixelOpTransaction({
        backupId,
        finalId,
        layerId: layer.id,
        expectedDocumentId: document.id,
        expectedRevision: document.revision + 1,
        original: null,
        expected: { width, height, data: outputBytes },
        copyLayer: (sourceId, targetId) => (
          preparedUpload && sourceId === layer.id && targetId === finalId
            ? compositor.verifyLayerMatchesBackupBitExact(layer.id, finalId)
            : copyLayerChecked(sourceId, targetId)
        ),
        upload: () => compositor.uploadPixelsToLayer(layer.id, width, height, outputBytes),
        readback: () => compositor.readLayerPixelsSrgb(layer),
        uploadAndVerify: () => (regionExpected
          ? uploadRegion() && wholeLayerPixelOpReadbackMatches(regionExpected, readRegion())
          : preparedUpload
            ? compositor.installPreparedWholeLayerPixelsChecked(layer.id, finalId, width, height)
            : compositor.uploadAndVerifyPixelsToLayerChecked(layer.id, width, height, outputBytes)),
        verifyRollback: () => compositor.verifyLayerMatchesBackupBitExact(layer.id, backupId),
        restoreLayer: restoreLayerChecked,
        disposeBackup: resourceBridge.disposeBackup,
        commit: () => {
          const witness = commitCompletedResourceCommand(
            COPY.title,
            () => useEditorStore.getState().resourceBridge?.restoreLayer(finalId, layer.id),
            () => useEditorStore.getState().resourceBridge?.restoreLayer(backupId, layer.id),
            [finalId, backupId],
            fullLayerHistoryBytes(width, height),
          );
          if (witness) historyOwnsSnapshots = true;
          return witness;
        },
      });
    }

    const publishedState = useEditorStore.getState();
    const published = publishedState.document;
    const publishedCommand = commandPublishedForDocument(published);
    const publication = {
      witness: commitWitness,
      published,
      publishedCommand,
      topUndoCommand: publishedState.history.undoStack[publishedState.history.undoStack.length - 1],
    };
    if (!wholeLayerPixelOpPublicationIsExact(publication)) {
      return { ok: false, reason: COPY.failed };
    }

    if (coverage === 'whole') BLUR_UNDONE_BY.add(publication.publishedCommand);
    recordAppliedRecoverDetail(blur, amount, strength);
    shopReadyPort()?.markDirty();
    showDocumentEditSuccess(showToast ?? shopReadyPort()?.notify, COPY.applied, commitWitness);
    return { ok: true, revisionAfter: commitWitness.revision };
  } catch (error) {
    if (error instanceof WholeLayerPixelOpIntegrityError || error instanceof BoundedRegionPixelOpIntegrityError) {
      historyOwnsSnapshots = true;
      throw error;
    }
    return { ok: false, reason: COPY.failed };
  } finally {
    if (preparedUpload && !historyOwnsSnapshots) {
      try { resourceBridge.disposeBackup(finalId); } catch { /* best-effort cleanup */ }
      try { resourceBridge.disposeBackup(backupId); } catch { /* best-effort cleanup */ }
    }
  }
}
