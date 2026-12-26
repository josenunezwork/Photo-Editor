/**
 * Output workflows for Photo Mosaic:
 * 1. Open in Editor — renders crisp tiles strip-by-strip in the worker and installs a fresh tab with rollback on cancel.
 * 2. Save Print PNG (up to 20,000 px on the long side) — renders, filters, and Zlib-compresses every strip INSIDE the
 *    worker, streaming compact PNG chunks directly to `showSaveFilePicker` (or `downloadBlob` fallback).
 * 3. Save A2 / A1 Print PDF (300 DPI) — renders JPEG bands strip-by-strip in the worker and streams each PDF XObject
 *    directly to `showSaveFilePicker` (or `downloadBlob` fallback) without holding all bands in RAM.
 */

import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { downloadBlob } from '@/lib/export/exportFormats';
import { pickSaveFile, supportsSaveFilePicker } from '@/lib/platform/fsAccess';
import {
  computeMosaicPdfLayout,
  streamTiledMosaicPdf,
  type MosaicPdfPaperSize,
} from '@/lib/image/photoMosaic/photoMosaicTiledPdf';
import {
  MOSAIC_MAX_PRINT_EDGE,
  type MosaicPhotoDescriptor,
  type MosaicPlan,
  type MosaicSettings,
} from '@/lib/image/photoMosaic/photoMosaicTypes';
import type { PhotoMosaicWorkerClient } from '@/lib/image/photoMosaic/photoMosaicWorkerClient';
import type { WorkerStripTileSpec } from '@/lib/image/photoMosaic/photoMosaicWorkerProtocol';
import { createDocument, type Document as EditorDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { PHOTO_MOSAIC_COPY as COPY } from './photoMosaicCopy';
import type { MosaicSourcePhotoEntry } from './photoMosaicSources';

export interface MosaicRenderContext {
  readonly plan: MosaicPlan;
  readonly photos: readonly MosaicPhotoDescriptor[];
  readonly sourcesById: ReadonlyMap<string, MosaicSourcePhotoEntry>;
  readonly settings: MosaicSettings;
  readonly targetName: string;
  readonly worker: PhotoMosaicWorkerClient;
  readonly signal: AbortSignal;
  readonly onProgress: (fraction: number, step: string) => void;
}

function baseFileStem(name: string): string {
  const cleaned = name.replace(/\.[^.]+$/u, '').replace(/[^a-zA-Z0-9._ -]+/gu, '').trim();
  return cleaned.length > 0 ? `${cleaned}-mosaic` : 'photo-mosaic';
}

/**
 * Resolves ONLY the tile specs intersecting `[stripY, stripY + stripHeight)`.
 * Passes `blob: null` for any `photoId` already cached inside the worker's LRU so tile blobs
 * are never re-read from disk or re-posted across threads on subsequent strips.
 */
async function collectStripTiles(
  ctx: MosaicRenderContext,
  outputWidth: number,
  outputHeight: number,
  stripY: number,
  stripHeight: number,
  workerCachedIds: ReadonlySet<string>,
  fallbackUsedIds: Set<string>,
): Promise<WorkerStripTileSpec[]> {
  const { plan, photos, sourcesById, signal } = ctx;
  const intersectingIndices: number[] = [];
  for (let i = 0; i < plan.cells.length; i += 1) {
    const cell = plan.cells[i]!;
    const y0 = cell.y * outputHeight;
    const y1 = y0 + cell.h * outputHeight;
    if (y1 <= stripY || y0 >= stripY + stripHeight) continue;
    intersectingIndices.push(i);
  }

  // Deduplicate blob reads for photos appearing in this strip that are not yet cached in the worker.
  const blobByPhotoId = new Map<string, Blob>();
  for (let i = 0; i < intersectingIndices.length; i += 1) {
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    const tileIdx = intersectingIndices[i]!;
    const assignment = plan.assignments[tileIdx]!;
    const photo = photos[assignment.photoIndex]!;
    if (workerCachedIds.has(photo.photoId) || blobByPhotoId.has(photo.photoId)) continue;
    const src = sourcesById.get(photo.photoId);
    if (src) {
      const loaded = await src.loadFullBlob({ signal });
      if (loaded.usedPreviewFallback) fallbackUsedIds.add(photo.photoId);
      blobByPhotoId.set(photo.photoId, loaded.blob);
    }
  }

  const specs: WorkerStripTileSpec[] = [];
  for (let i = 0; i < intersectingIndices.length; i += 1) {
    const tileIdx = intersectingIndices[i]!;
    const cell = plan.cells[tileIdx]!;
    const assignment = plan.assignments[tileIdx]!;
    const photo = photos[assignment.photoIndex]!;
    const target = plan.targetTiles[tileIdx]!;
    specs.push({
      cell,
      photoId: photo.photoId,
      cropX: photo.cropX,
      cropY: photo.cropY,
      target3x3Rgb: target.srgb3x3,
      blob: blobByPhotoId.get(photo.photoId) ?? null,
    });
  }
  return specs;
}

function syncCachedPhotoIds(target: Set<string>, next: readonly string[] | undefined): void {
  if (!next) return;
  target.clear();
  for (let i = 0; i < next.length; i += 1) target.add(next[i]!);
}

/**
 * Computes output dimensions for a target long-edge pixel count, clamped to `MOSAIC_MAX_PRINT_EDGE`.
 */
export function computePrintDimensions(
  targetWidth: number,
  targetHeight: number,
  longEdgePx: number,
): { readonly width: number; readonly height: number } {
  const clamped = Math.max(512, Math.min(MOSAIC_MAX_PRINT_EDGE, Math.round(longEdgePx)));
  const safeW = Math.max(1, targetWidth);
  const safeH = Math.max(1, targetHeight);
  if (safeW >= safeH) {
    return { width: clamped, height: Math.max(1, Math.round((clamped * safeH) / safeW)) };
  }
  return { width: Math.max(1, Math.round((clamped * safeW) / safeH)), height: clamped };
}

/**
 * Saves the mosaic as a 300 DPI PNG at up to 20,000 px on the long side, rendered, filtered, and
 * Zlib-compressed strip-by-strip inside the worker without blocking the UI thread or holding the full image in RAM.
 */
export async function exportMosaicPrintPng(
  ctx: MosaicRenderContext,
  longEdgePx: number,
): Promise<{
  readonly fileName: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly previewFallbackTiles: number;
} | null> {
  const { width, height } = computePrintDimensions(ctx.plan.targetWidth, ctx.plan.targetHeight, longEdgePx);
  const fileName = `${baseFileStem(ctx.targetName)}-${Math.max(width, height).toString()}px.png`;

  // Stream straight to disk via `showSaveFilePicker` when available so even a 20,000 px PNG
  // never accumulates compressed bytes in browser RAM; fall back to `downloadBlob` otherwise.
  let writable: FileSystemWritableFileStream | null = null;
  let pickedName = fileName;
  if (supportsSaveFilePicker()) {
    const handle = await pickSaveFile(fileName, [{ description: 'PNG Print Image', accept: { 'image/png': ['.png'] } }]);
    if (!handle) return null; // User cancelled save dialog.
    pickedName = handle.name || fileName;
    if (handle.createWritable) {
      writable = await handle.createWritable();
    }
  }

  const fallbackParts: Uint8Array<ArrayBuffer>[] = [];
  const writeChunks = async (chunks: readonly Uint8Array<ArrayBuffer>[]): Promise<void> => {
    for (let i = 0; i < chunks.length; i += 1) {
      const chunk = chunks[i]!;
      if (writable) {
        await writable.write(chunk);
      } else {
        fallbackParts.push(chunk);
      }
    }
  };

  // Keep each strip <= ~12 MB RGBA inside the worker so peak pixel RAM stays small even at 20,000 px wide.
  const stripHeight = Math.max(32, Math.min(256, Math.floor(3_000_000 / Math.max(1, width))));
  const totalStrips = Math.ceil(height / stripHeight);
  const workerCachedIds = new Set<string>();
  const fallbackUsedIds = new Set<string>();

  try {
    const head = await ctx.worker.beginPngExport({ width, height, dpi: 300, signal: ctx.signal });
    await writeChunks(head.chunks);

    for (let s = 0; s < totalStrips; s += 1) {
      if (ctx.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      const y = s * stripHeight;
      const h = Math.min(stripHeight, height - y);
      ctx.onProgress(
        s / totalStrips,
        `Rendering strip ${(s + 1).toString()} of ${totalStrips.toString()} (${width.toLocaleString()} × ${height.toLocaleString()} px)…`,
      );

      const tiles = await collectStripTiles(ctx, width, height, y, h, workerCachedIds, fallbackUsedIds);
      const encoded = await ctx.worker.renderPngStrip({
        outputWidth: width,
        outputHeight: height,
        stripY: y,
        stripHeight: h,
        shape: ctx.settings.shape,
        gapRatio: ctx.settings.gapRatio,
        gapColor: ctx.settings.gapColor,
        tintStrength: ctx.settings.tintStrength,
        tiles,
        signal: ctx.signal,
      });
      syncCachedPhotoIds(workerCachedIds, encoded.cachedPhotoIds);
      await writeChunks(encoded.chunks);
    }

    const tail = await ctx.worker.finishPngExport(ctx.signal);
    await writeChunks(tail.chunks);

    if (writable) {
      await writable.close();
    } else {
      const blob = new Blob(fallbackParts, { type: 'image/png' });
      downloadBlob(blob, pickedName);
    }
    ctx.onProgress(1, `Saved ${pickedName}`);
    return {
      fileName: pickedName,
      width,
      height,
      bytes: tail.totalBytesWritten,
      previewFallbackTiles: fallbackUsedIds.size,
    };
  } catch (error) {
    if (writable) {
      try { await writable.abort?.(); } catch { /* Best-effort stream abort. */ }
    }
    throw error;
  } finally {
    await ctx.worker.clearRenderCache();
  }
}

/**
 * Saves the mosaic as a single-page ISO A2 or A1 300 DPI PDF, streaming each JPEG band directly
 * out as soon as it is rendered without holding all bands in memory.
 */
export async function exportMosaicPrintPdf(
  ctx: MosaicRenderContext,
  paper: MosaicPdfPaperSize,
): Promise<{
  readonly fileName: string;
  readonly widthPx: number;
  readonly heightPx: number;
  readonly bytes: number;
  readonly previewFallbackTiles: number;
} | null> {
  const layout = computeMosaicPdfLayout(paper, ctx.plan.targetWidth, ctx.plan.targetHeight, 300, 10);
  const fileName = `${baseFileStem(ctx.targetName)}-${paper.toUpperCase()}.pdf`;

  let writable: FileSystemWritableFileStream | null = null;
  let pickedName = fileName;
  if (supportsSaveFilePicker()) {
    const handle = await pickSaveFile(fileName, [{ description: `${paper.toUpperCase()} Print PDF`, accept: { 'application/pdf': ['.pdf'] } }]);
    if (!handle) return null;
    pickedName = handle.name || fileName;
    if (handle.createWritable) {
      writable = await handle.createWritable();
    }
  }

  const fallbackParts: Uint8Array<ArrayBuffer>[] = [];
  const workerCachedIds = new Set<string>();
  const fallbackUsedIds = new Set<string>();

  try {
    const stripHeightPx = Math.max(128, Math.min(512, Math.floor(3_500_000 / Math.max(1, layout.artworkWidthPx))));
    const { totalBytes } = await streamTiledMosaicPdf({
      layout,
      stripHeightPx,
      signal: ctx.signal,
      onProgress: ctx.onProgress,
      onChunk: async (chunk) => {
        if (writable) {
          await writable.write(chunk);
        } else {
          fallbackParts.push(chunk);
        }
      },
      renderStripJpeg: async (_index, yPx, hPx, wPx) => {
        const tiles = await collectStripTiles(ctx, wPx, layout.artworkHeightPx, yPx, hPx, workerCachedIds, fallbackUsedIds);
        const rendered = await ctx.worker.renderStrip({
          outputWidth: wPx,
          outputHeight: layout.artworkHeightPx,
          stripY: yPx,
          stripHeight: hPx,
          shape: ctx.settings.shape,
          gapRatio: ctx.settings.gapRatio,
          gapColor: ctx.settings.gapColor,
          tintStrength: ctx.settings.tintStrength,
          encodeJpegQuality: 0.92,
          tiles,
          signal: ctx.signal,
        });
        syncCachedPhotoIds(workerCachedIds, rendered.cachedPhotoIds);
        if (!rendered.jpeg) throw new Error('Mosaic PDF band returned no JPEG data.');
        return rendered.jpeg;
      },
    });

    if (writable) {
      await writable.close();
    } else {
      downloadBlob(new Blob(fallbackParts, { type: 'application/pdf' }), pickedName);
    }

    ctx.onProgress(1, `Saved ${pickedName}`);
    return {
      fileName: pickedName,
      widthPx: layout.artworkWidthPx,
      heightPx: layout.artworkHeightPx,
      bytes: totalBytes,
      previewFallbackTiles: fallbackUsedIds.size,
    };
  } catch (error) {
    if (writable) {
      try { await writable.abort?.(); } catch { /* Best-effort stream abort. */ }
    }
    throw error;
  } finally {
    await ctx.worker.clearRenderCache();
  }
}

/**
 * Renders the mosaic at editor-ready resolution (up to 4096 px or GPU max) and opens it in a fresh
 * document tab cleanly, rolling back if cancelled or refused.
 */
export async function openMosaicInEditor(
  ctx: MosaicRenderContext,
  actions: CanvasActions,
): Promise<{ readonly opened: boolean; readonly previewFallbackTiles: number }> {
  if (ctx.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  ctx.onProgress(0.04, 'Preparing canvas…');
  await actions.ensureRendererReady?.();
  if (ctx.signal.aborted) throw new DOMException('Cancelled', 'AbortError');

  const initialBridge = useEditorStore.getState().resourceBridge;
  if (!initialBridge) throw new Error(COPY.rendererUnavailable);

  const maxTex = Math.min(4096, initialBridge.maxTextureSize ?? 4096);
  const desiredEdge = Math.min(maxTex, Math.max(2400, Math.max(ctx.plan.targetWidth, ctx.plan.targetHeight)));
  const { width, height } = computePrintDimensions(ctx.plan.targetWidth, ctx.plan.targetHeight, desiredEdge);

  const title = `${ctx.targetName.replace(/\.[^.]+$/u, '') || 'Photo'} — Mosaic`;
  const layer = createRasterLayer({ name: 'Photo Mosaic', width, height });
  const nextDocument: EditorDocument = createDocument({
    name: title,
    width,
    height,
    layers: [layer],
    activeLayerId: layer.id,
  });

  const verdict = admitDocumentByteGrowth({
    beforeDocument: null,
    afterDocument: nextDocument,
    historyBytes: 0,
  });
  if (!verdict.admitted) throw new Error(COPY.memoryRefused);

  // Render full editor RGBA strip-by-strip inside the worker into one flat RGBA buffer.
  const fullRgba = new Uint8Array(width * height * 4);
  const stripHeight = Math.max(128, Math.min(512, Math.floor(2_500_000 / Math.max(1, width))));
  const totalStrips = Math.ceil(height / stripHeight);
  const workerCachedIds = new Set<string>();
  const fallbackUsedIds = new Set<string>();

  try {
    for (let s = 0; s < totalStrips; s += 1) {
      if (ctx.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      const y = s * stripHeight;
      const h = Math.min(stripHeight, height - y);
      ctx.onProgress(0.06 + (s / totalStrips) * 0.72, `Rendering tiles… ${Math.round(((s + 1) / totalStrips) * 100).toString()}%`);
      const tiles = await collectStripTiles(ctx, width, height, y, h, workerCachedIds, fallbackUsedIds);
      const rendered = await ctx.worker.renderStrip({
        outputWidth: width,
        outputHeight: height,
        stripY: y,
        stripHeight: h,
        shape: ctx.settings.shape,
        gapRatio: ctx.settings.gapRatio,
        gapColor: ctx.settings.gapColor,
        tintStrength: ctx.settings.tintStrength,
        encodeJpegQuality: null,
        tiles,
        signal: ctx.signal,
      });
      syncCachedPhotoIds(workerCachedIds, rendered.cachedPhotoIds);
      if (!rendered.rgba) throw new Error('Mosaic render returned no pixels.');
      fullRgba.set(rendered.rgba, y * width * 4);
    }
  } finally {
    await ctx.worker.clearRenderCache();
  }

  if (ctx.signal.aborted) throw new DOMException('Cancelled', 'AbortError');

  // Open a fresh 1×1 placeholder tab first so the previous document pages out cleanly before allocating new textures.
  const hubWasOpen = useEditorStore.getState().hubOpen;
  const docBeforeId = useEditorStore.getState().document?.id ?? null;
  const tabBefore = useDocumentTabsStore.getState().activeTabId;
  await actions.createNewDocument({ width: 1, height: 1, dpi: 72, fill: 'transparent' });
  const placeholderDoc = useEditorStore.getState().document;
  const placeholderTabId = useDocumentTabsStore.getState().activeTabId;
  const createdFreshTab = placeholderTabId !== null && placeholderTabId !== tabBefore;
  if (!placeholderDoc || placeholderDoc.id === docBeforeId) {
    return { opened: false, previewFallbackTiles: fallbackUsedIds.size };
  }
  if (placeholderDoc.width !== 1 || placeholderDoc.height !== 1) {
    throw new Error(COPY.installFailed);
  }
  const placeholderLayerIds = placeholderDoc.layers.map((l) => l.id);

  let installed = false;
  const rollback = async () => {
    const live = useEditorStore.getState().resourceBridge;
    if (live && installed) {
      try { live.disposeLayer(layer.id); } catch { /* Best-effort cleanup. */ }
    }
    if (createdFreshTab && placeholderTabId) {
      try { await actions.closeDocumentTab(placeholderTabId); } catch { /* Best-effort cleanup. */ }
    } else {
      if (live) {
        for (const id of placeholderLayerIds) {
          try { live.disposeLayer(id); } catch { /* Best-effort cleanup. */ }
        }
      }
      try { useEditorStore.getState().setDocument(null); } catch { /* Best-effort cleanup. */ }
    }
    if (hubWasOpen) {
      try { useEditorStore.getState().setHubOpen(true); } catch { /* Best-effort cleanup. */ }
    }
  };

  try {
    const bridge = useEditorStore.getState().resourceBridge;
    if (!bridge) throw new Error(COPY.rendererUnavailable);
    if (ctx.signal.aborted) throw new DOMException('Cancelled', 'AbortError');

    ctx.onProgress(0.82, 'Uploading mosaic to canvas…');
    const ok = bridge.installLayerPixelsCheckedAsync
      ? await bridge.installLayerPixelsCheckedAsync(layer, width, height, fullRgba, {
        signal: ctx.signal,
        stripRows: 256,
        onProgress: (f) => ctx.onProgress(0.82 + f * 0.16, 'Uploading mosaic to canvas…'),
      })
      : bridge.installLayerPixelsChecked?.(layer, width, height, fullRgba) === true;
    if (ctx.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (!ok) throw new Error(COPY.installFailed);
    installed = true;

    useEditorStore.getState().setDocument(nextDocument, { dirty: true });
    for (const id of placeholderLayerIds) {
      try { bridge.disposeLayer(id); } catch { /* Already disposed. */ }
    }

    const tabsState = useDocumentTabsStore.getState();
    if (tabsState.activeTabId) {
      const updatedTabs = tabsState.tabs.map((tab) => (
        tab.id === tabsState.activeTabId ? { ...tab, title, displayTitle: title } : tab
      ));
      tabsState.publish(updatedTabs, tabsState.activeTabId);
    }

    ctx.onProgress(1, 'Mosaic ready');
    return { opened: true, previewFallbackTiles: fallbackUsedIds.size };
  } catch (error) {
    await rollback();
    throw error;
  }
}
