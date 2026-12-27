/**
 * What Filter ▸ Sharp and Soft ▸ Recover Detail… does with the photo: reads its blur, undoes it in the filter workers, and
 * puts the result in place as one step of Undo. Reading, numbers and kernel are Ask's own.
 */
import type { Compositor, ReadbackPixels } from '@/engine/Compositor';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { bakedFilterSourceRefusal } from '@/lib/layer/bakedFilterTarget';
import { BLUR_UNDONE_BY, blurFromSteps, blurInSteps, PHOTO_MEND_METHOD } from '@/lib/photoBlurShape';
import type { PhotoSoftness } from '@/lib/pixelOps/photoBlurTrial';
import type { ShowNotification } from '@/lib/platform/notifications';
import type { FoundBlur } from '@/lib/shell/recoverDetailState';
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
import { readLayerSoftness, SMALL_EDGE, type readSoftnessInWorker } from '@/ui/canvas/pixelOps/photoSoftnessParts';
import {
  createCompatibleRegionTileDiffCommandParts,
  fullLayerHistoryBytes,
  imagePixelsRegion,
} from '@/ui/canvas/pixelOps/regionTileHistory';
import { type WholeLayerFilterCoverage, type WholeLayerFilterSelectionScope } from '@/ui/canvas/pixelOps/wholeLayerFilterSelection';
import { planWholeLayerFilterUpload } from '@/ui/canvas/pixelOps/wholeLayerFilterUploadPlan';
import { createWholeLayerFilterWorkerHost } from '@/ui/canvas/pixelOps/wholeLayerFilterWorkerFactory';
import type { WholeLayerFilterWorkerHost } from '@/ui/canvas/pixelOps/wholeLayerFilterWorkerHost';
import { wholeLayerPixelOpReadbackMatches } from '@/ui/canvas/pixelOps/wholeLayerPixelOpReadback';
import {
  commitWholeLayerPixelOpTransaction,
  WholeLayerPixelOpIntegrityError,
  wholeLayerPixelOpPublicationIsExact,
} from '@/ui/canvas/pixelOps/wholeLayerPixelOpTransaction';

import { RECOVER_DETAIL_COPY as COPY } from './recoverDetailCopy';
import { recoverDetailParams } from './recoverDetailStrength';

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

export interface RecoverDetailEngineDeps {
  readonly createFilterHost?: () => WholeLayerFilterWorkerHost;
  readonly readSoftness?: typeof readSoftnessInWorker;
}

/** Works the photo out in the filter workers and keeps its pixels, so that a new strength starts from them again and a stopped one loses nothing. */
export class RecoverDetailEngine {
  readonly #deps: RecoverDetailEngineDeps;
  #host: WholeLayerFilterWorkerHost | null = null;
  #disposed = false;
  #source: Readonly<{ width: number; height: number; data: Uint8ClampedArray; noise: string }> | null = null;

  constructor(deps: RecoverDetailEngineDeps = {}) { this.#deps = deps; }

  // As many workers as Ask takes: where the photo is cut into bands is the same then, and so is every pixel.
  #ensureHost(): WholeLayerFilterWorkerHost {
    return this.#host ??= this.#deps.createFilterHost?.() ?? createWholeLayerFilterWorkerHost({ maxBandWorkers: 16 });
  }

  /** A copy to hand to the workers, which take it away. The window may draw before and after. */
  async #copy(data: Uint8ClampedArray): Promise<Uint8ClampedArray> {
    const copy = new Uint8ClampedArray(data);
    if (copy.length > 4_000_000) await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
    return copy;
  }

  /** Reads how the layer is blurred, as Ask does. */
  readSoftness(compositor: Compositor, layer: Layer, size: Readonly<{ width: number; height: number }>, small: ReadbackPixels, signal: AbortSignal): Promise<PhotoSoftness | null> {
    return readLayerSoftness(compositor, layer, size, small, signal, this.#deps.readSoftness);
  }

  /** Takes over the layer's freshly read pixels and measures their noise once, for every strength that follows. */
  async loadSource(pixels: Uint8Array | Uint8ClampedArray, width: number, height: number, signal: AbortSignal): Promise<boolean> {
    const data = new Uint8ClampedArray(pixels.buffer as ArrayBuffer, pixels.byteOffset, pixels.byteLength), copy = await this.#copy(data);
    if (this.#disposed || signal.aborted) return false;
    const host = this.#ensureHost(), stop = () => { host.cancel('Recover Detail canceled.'); };
    signal.addEventListener('abort', stop, { once: true });
    const noise = await host.measureNoise({ identity: host.nextIdentity('recover-detail', 'noise', 0), width, height, pixels: copy });
    signal.removeEventListener('abort', stop);
    if (noise === null || this.#isStopped(signal)) return false;
    this.#source = { width, height, data, noise };
    return true;
  }

  /** The whole layer, mended. Null when it was stopped or failed. */
  async compute({ found, strength, coverage, preserveAlpha, signal }: Readonly<{
    found: FoundBlur; strength: number; coverage: WholeLayerFilterCoverage; preserveAlpha: boolean; signal: AbortSignal;
  }>): Promise<Uint8ClampedArray | null> {
    const source = this.#source;
    if (!source || strength <= 0 || coverage === 'none' || this.#isStopped(signal)) return null;
    const { width, height, noise } = source, pixels = await this.#copy(source.data);
    if (this.#isStopped(signal)) return null;
    const host = this.#ensureHost();
    if (host.busy) host.cancel('Superseded Recover Detail computation.');
    const outcome = await host.run({
      identity: host.nextIdentity('recover-detail', 'layer', 0), method: PHOTO_MEND_METHOD, params: { ...recoverDetailParams(found, strength), noise }, width, height, pixels, coverage, preserveAlpha,
    }, signal);
    return outcome.kind === 'ok' && !this.#isStopped(signal) ? outcome.data : null;
  }

  #isStopped(signal: AbortSignal): boolean { return this.#disposed || signal.aborted; }

  cancelWork(): void { this.#host?.cancel('Recover Detail canceled.'); }

  dispose(): void {
    this.#disposed = true;
    this.#host?.dispose();
    this.#host = null;
    this.#source = null;
  }
}

/** The blur of `layer` as Ask would undo it, or null when the layer cannot be read. */
export async function readActiveLayerBlur(
  compositor: Compositor,
  document: Document,
  layer: Layer,
  engine: RecoverDetailEngine,
  signal: AbortSignal,
  coverage: WholeLayerFilterCoverage = 'whole',
): Promise<FoundBlur | 'sharp' | 'rims' | null> {
  if (coverage === 'whole' && useEditorStore.getState().history.undoStack.some((step) => BLUR_UNDONE_BY.has(step))) return 'rims';
  const { w: width, h: height } = layerSourceSize(layer);
  if (width < 1 || height < 1) return 'sharp';
  // The layer's own pixels alone. A clipped layer without what it is clipped to would come out empty.
  const alone: Document = {
    ...document, width, height, selection: null,
    layers: [{
      ...layer, effects: [], styles: [], hasMask: false, maskEnabled: false, clipToBelow: false, blendIf: undefined, visible: true, opacity: 1,
      blendMode: 'normal', offset: { x: 0, y: 0 }, size: { w: width, h: height }, rotation: 0, quad: undefined, parentId: null,
    }],
  };
  const small = await compositor.captureCompositeSampleAsync(alone, SMALL_EDGE, signal);
  if (!small || signal.aborted) return null;
  const softness = await engine.readSoftness(compositor, layer, { width, height }, small, signal);
  if (!softness || signal.aborted) return null;
  if (typeof softness.blur !== 'object') return softness.blur;
  const undo = blurFromSteps(blurInSteps(softness.blur));
  return undo ? { blur: undo.blur, amount: undo.amount, grain: softness.grain } : 'sharp';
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
  found: FoundBlur;
  strength: number;
  signal: AbortSignal;
  beforeCommit?: () => void;
  showToast?: ShowNotification;
}>): Promise<{ readonly ok: true; readonly revisionAfter: number } | { readonly ok: false; readonly reason: string }> {
  const { compositor, document, layer, width, height, output, coverage, found, strength, signal, beforeCommit, showToast } = input;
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
    recordAppliedRecoverDetail(found, strength);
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
