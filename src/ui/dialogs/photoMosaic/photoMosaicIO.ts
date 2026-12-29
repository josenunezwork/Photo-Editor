import { downloadBlob } from '@/lib/export/exportFormats';
import { FOREIGN_IMAGE_EXTENSIONS, hasForeignImageExtension } from '@/lib/image/foreignImageFormat';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { isRasterImageFileName, RASTER_IMAGE_EXTENSIONS } from '@/lib/image/openableImageFile';
import {
  decodeResizedBitmap, MOSAIC_MAX_PRINT_EDGE, type MosaicPhotoDescriptor, type MosaicPlan, type MosaicSettings,
} from '@/lib/image/photoMosaic/photoMosaicCore';
import { computeMosaicPdfLayout, streamTiledMosaicPdf, type MosaicPdfPaperSize } from '@/lib/image/photoMosaic/photoMosaicPrint';
import type { PhotoMosaicWorkerClient, WorkerStripTileSpec } from '@/lib/image/photoMosaic/photoMosaicWorkerClient';
import { loadProjectsStrict } from '@/lib/library/libraryDb';
import { isAnyLinkedSource, readLinkedFile } from '@/lib/library/linkedSource';
import { projectDocumentToFile } from '@/lib/library/projectDocuments';
import { readCachedProjectThumbnail } from '@/lib/library/projectThumbnailCache';
import type { LibraryProject } from '@/lib/library/types';
import { pickDirectory, pickSaveFile, scanOpenableFilesInDirectory, supportsDirectoryPicker, supportsSaveFilePicker } from '@/lib/platform/fsAccess';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { flushPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { NEW_WORK_OPEN_OPTIONS } from '@/ui/canvas/hooks/documentIoContracts';
import { blobToDataUrl } from '@/ui/canvas/snapshot/snapshotEncode';
import { preparePhotoFile } from '@/ui/dialogs/multiPhotoDocument';

export const MOSAIC_PHOTO_ACCEPT = ['image/*', ...RASTER_IMAGE_EXTENSIONS, ...FOREIGN_IMAGE_EXTENSIONS].join(',');

export interface MosaicTargetImage {
  readonly name: string; readonly width: number; readonly height: number;
  readonly previewUrl: string; readonly analysisWidth: number; readonly analysisHeight: number;
  readonly analysisRgba: Uint8Array;
}

export interface MosaicSourcePhotoEntry {
  readonly photoId: string; readonly name: string; readonly analysisBlob: Blob;
  readonly loadFullBlob: (signal?: AbortSignal) => Promise<Blob>;
}

export interface MosaicRenderContext {
  readonly plan: MosaicPlan; readonly photos: readonly MosaicPhotoDescriptor[];
  readonly sourcesById: ReadonlyMap<string, MosaicSourcePhotoEntry>; readonly settings: MosaicSettings;
  readonly targetName: string; readonly worker: PhotoMosaicWorkerClient;
  readonly signal: AbortSignal; readonly onProgress: (fraction: number, step: string) => void;
}

export { decodeResizedBitmap };

export function dataUrlToBlob(dataUrl: string): Blob | null {
  try {
    const comma = dataUrl.indexOf(',');
    if (comma < 0) return null;
    const header = dataUrl.slice(0, comma), mime = /^data:([^;,]+)/u.exec(header)?.[1] ?? 'image/jpeg';
    const body = dataUrl.slice(comma + 1);
    if (!header.includes(';base64')) return new Blob([decodeURIComponent(body)], { type: mime });
    const bin = atob(body), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  } catch { return null; }
}

const isSupportedPhoto = (name: string, type = '') =>
  !name.startsWith('.') && (isRasterImageFileName(name) || hasForeignImageExtension(name) || (type.startsWith('image/') && !type.includes('svg')));

async function normalizeFile(file: File, signal?: AbortSignal): Promise<Blob> {
  const sig = signal ?? new AbortController().signal;
  if (sig.aborted) throw new DOMException('Cancelled', 'AbortError');
  return (await preparePhotoFile(file, sig)).file;
}

async function finalizeTargetCanvas(canvas: OffscreenCanvas, ctx: OffscreenCanvasRenderingContext2D, name: string, width: number, height: number): Promise<MosaicTargetImage> {
  const aw = canvas.width, ah = canvas.height;
  const raw = ctx.getImageData(0, 0, aw, ah).data;
  let hasAlpha = false, lumaSum = 0, opaque = 0;
  for (let i = 0; i < raw.length; i += 4) {
    if (raw[i + 3]! < 245) hasAlpha = true;
    if (raw[i + 3]! > 64) { lumaSum += 0.299 * raw[i]! + 0.587 * raw[i + 1]! + 0.114 * raw[i + 2]!; opaque += 1; }
  }
  if (hasAlpha) {
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = (opaque > 0 ? lumaSum / opaque : 128) < 145 ? '#ffffff' : '#18181b';
    ctx.fillRect(0, 0, aw, ah);
    ctx.globalCompositeOperation = 'source-over';
  }
  const analysisRgba = new Uint8Array(ctx.getImageData(0, 0, aw, ah).data);
  return { name, width, height, previewUrl: await blobToDataUrl(await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 })), analysisWidth: aw, analysisHeight: ah, analysisRgba };
}

export async function decodeTargetImage(
  blob: Blob,
  name: string,
  signal?: AbortSignal,
  overrideDims?: { readonly width: number; readonly height: number },
): Promise<MosaicTargetImage> {
  const prepared = blob instanceof File ? await normalizeFile(blob, signal) : blob;
  const { bitmap, width, height } = await decodeResizedBitmap(prepared, 960);
  try {
    const outW = overrideDims?.width ?? width, outH = overrideDims?.height ?? height;
    const s = Math.min(1, 960 / Math.max(width, height));
    const aw = Math.max(16, Math.round(width * s)), ah = Math.max(16, Math.round(height * s));
    const canvas = new OffscreenCanvas(aw, ah);
    const ctx = canvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
    if (!ctx) throw new Error('Could not prepare the main picture.');
    ctx.drawImage(bitmap, 0, 0, aw, ah);
    return await finalizeTargetCanvas(canvas, ctx, name, outW, outH);
  } finally { try { bitmap.close(); } catch { /* closed */ } }
}

export async function loadActiveTabTarget(actions: CanvasActions | null, signal?: AbortSignal): Promise<MosaicTargetImage | null> {
  flushPendingRasterCommit();
  const { tabs, activeTabId } = useDocumentTabsStore.getState();
  const tab = tabs.find((t) => t.id === activeTabId && t.session?.document) ?? tabs.find((t) => t.session?.document);
  if (!tab) return null;
  const name = tab.displayTitle ?? tab.title;
  const liveDoc = tab.id === activeTabId ? (useEditorStore.getState().document ?? tab.session?.document) : tab.session?.document;
  if (liveDoc && tab.id === activeTabId) {
    const renderer = shopReadyPort()?.renderer();
    if (renderer && !renderer.isContextLost()) {
      await awaitPendingFullResolutionUpgrade(liveDoc.id);
      if (signal?.aborted) return null;
      const sample = await renderer.captureCompositeSampleAsync(liveDoc, 960, signal, undefined, true).catch(() => null);
      if (signal?.aborted) return null;
      if (sample && sample.width > 0 && sample.height > 0) {
        const canvas = new OffscreenCanvas(sample.width, sample.height);
        const ctx = canvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
        if (ctx) {
          const copy = new Uint8ClampedArray(sample.width * sample.height * 4);
          copy.set(sample.data.subarray(0, copy.length));
          ctx.putImageData(new ImageData(copy, sample.width, sample.height), 0, 0);
          return finalizeTargetCanvas(canvas, ctx, name, liveDoc.width, liveDoc.height);
        }
      }
    }
  }
  const file = (await actions?.photoLayouts?.readPhotos([tab.id]))?.files[0];
  if (signal?.aborted) return null;
  if (file) return decodeTargetImage(file, name, signal);
  const blob = tab.preview ? dataUrlToBlob(tab.preview) : null;
  const dims = liveDoc ? { width: liveDoc.width, height: liveDoc.height } : undefined;
  return blob ? decodeTargetImage(blob, name, signal, dims) : null;
}

export async function listMosaicProjects(): Promise<readonly LibraryProject[]> {
  const cached = useLibraryStore.getState().projects;
  const all = cached.length > 0 ? cached : await loadProjectsStrict().catch(() => []);
  return all.filter((p) => p.documents.length > 0);
}

export async function loadProjectMosaicSources(project: LibraryProject, signal?: AbortSignal): Promise<MosaicSourcePhotoEntry[]> {
  const entries: MosaicSourcePhotoEntry[] = [];
  for (let i = 0; i < project.documents.length; i += 1) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (i > 0 && i % 64 === 0) await new Promise<void>((r) => setTimeout(r, 0));
    const ref = project.documents[i]!;
    const smallUrl = readCachedProjectThumbnail(ref, 256) ?? ref.thumbnail;
    let analysisBlob: Blob | null = smallUrl ? dataUrlToBlob(smallUrl) : null;
    if (!analysisBlob) {
      try {
        if (isAnyLinkedSource(ref.source)) {
          const read = await readLinkedFile(ref.source, { mustBe: ref, prompt: false });
          if (read.ok) analysisBlob = await normalizeFile(read.file, signal);
        } else if (ref.source.kind === 'snapshot') {
          analysisBlob = await projectDocumentToFile(ref);
        }
      } catch { analysisBlob = null; }
    }
    if (!analysisBlob) continue;
    const fallback = analysisBlob;
    let cachedFull: Blob | null = null;
    entries.push({
      photoId: `proj:${project.id}:${ref.id}`, name: ref.title, analysisBlob: fallback,
      loadFullBlob: async (sig) => {
        if (cachedFull) return cachedFull;
        try {
          if (isAnyLinkedSource(ref.source)) {
            const read = await readLinkedFile(ref.source, { mustBe: ref, prompt: false });
            if (read.ok) { cachedFull = await normalizeFile(read.file, sig); return cachedFull; }
          } else if (ref.source.kind === 'snapshot') {
            const full = await projectDocumentToFile(ref);
            if (full) { cachedFull = full; return cachedFull; }
          }
        } catch { /* fall back to cached project preview */ }
        return fallback;
      },
    });
  }
  return entries;
}

export async function sourcesFromFiles(files: readonly File[], signal?: AbortSignal): Promise<{ entries: MosaicSourcePhotoEntry[]; duplicates: number }> {
  const seen = new Set<string>(), unique: { file: File; photoId: string }[] = [];
  let duplicates = 0;
  for (const file of files) {
    if (!isSupportedPhoto(file.name, file.type)) continue;
    const photoId = `file:${file.name}:${file.size.toString()}:${file.lastModified.toString()}`;
    if (seen.has(photoId)) { duplicates += 1; continue; }
    seen.add(photoId); unique.push({ file, photoId });
  }
  const entries: MosaicSourcePhotoEntry[] = [];
  for (let i = 0; i < unique.length; i += 32) {
    const batch = await Promise.all(unique.slice(i, i + 32).map(async ({ file, photoId }) => {
      const prepared = await normalizeFile(file, signal);
      return { photoId, name: file.name, analysisBlob: prepared, loadFullBlob: async () => prepared };
    }));
    entries.push(...batch);
  }
  return { entries, duplicates };
}

export async function pickFolderFiles(signal?: AbortSignal): Promise<{ folderName: string; files: File[] } | null> {
  if (!supportsDirectoryPicker()) return null;
  const dir = await pickDirectory();
  if (!dir) return null;
  const scan = await scanOpenableFilesInDirectory(dir, (name) => isSupportedPhoto(name), { maxDepth: 4, signal });
  return { folderName: dir.name, files: scan.entries.map((e) => e.file) };
}

// --- Print PNG (up to 20,000 px), A2/A1 PDF, and Open in Editor ---

const baseStem = (name: string) => (name.replace(/\.[^.]+$/u, '').replace(/[^a-zA-Z0-9._ -]+/gu, '').trim() || 'photo') + '-mosaic';

export function computePrintDimensions(w: number, h: number, longEdge: number) {
  const clamped = Math.max(512, Math.min(MOSAIC_MAX_PRINT_EDGE, Math.round(longEdge)));
  return w >= h ? { width: clamped, height: Math.max(1, Math.round((clamped * h) / Math.max(1, w))) } : { width: Math.max(1, Math.round((clamped * w) / Math.max(1, h))), height: clamped };
}

async function collectStripTiles(ctx: MosaicRenderContext, outW: number, outH: number, stripY: number, stripH: number, cachedIds: ReadonlySet<string>): Promise<WorkerStripTileSpec[]> {
  const indices: number[] = [], blobs = new Map<string, Blob>();
  for (let i = 0; i < ctx.plan.cells.length; i += 1) {
    const y0 = ctx.plan.cells[i]!.y * outH, y1 = y0 + ctx.plan.cells[i]!.h * outH;
    if (y1 > stripY && y0 < stripY + stripH) indices.push(i);
  }
  for (const idx of indices) {
    if (ctx.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    const photo = ctx.photos[ctx.plan.assignments[idx]!.photoIndex]!;
    if (cachedIds.has(photo.photoId) || blobs.has(photo.photoId)) continue;
    const src = ctx.sourcesById.get(photo.photoId);
    if (src) blobs.set(photo.photoId, await src.loadFullBlob(ctx.signal));
  }
  return indices.map((idx) => {
    const photo = ctx.photos[ctx.plan.assignments[idx]!.photoIndex]!;
    return { cell: ctx.plan.cells[idx]!, photoId: photo.photoId, cropX: photo.cropX, cropY: photo.cropY, target3x3Rgb: ctx.plan.targetTiles[idx]!.srgb3x3, blob: blobs.get(photo.photoId) ?? null };
  });
}

async function openSaveSink(fileName: string, description: string, mime: string, ext: `.${string}`) {
  let writable: FileSystemWritableFileStream | null = null, pickedName = fileName;
  if (supportsSaveFilePicker()) {
    const handle = await pickSaveFile(fileName, [{ description, accept: { [mime]: [ext] } }]);
    if (!handle) return null;
    pickedName = handle.name || fileName;
    if (handle.createWritable) writable = await handle.createWritable();
  }
  const parts: Uint8Array<ArrayBuffer>[] = [];
  return {
    fileName: pickedName,
    write: async (chunk: Uint8Array<ArrayBuffer>) => { if (writable) await writable.write(chunk); else parts.push(chunk); },
    close: async () => { if (writable) await writable.close(); else downloadBlob(new Blob(parts, { type: mime }), pickedName); },
    abort: async () => { try { await writable?.abort?.(); } catch { /* ignore */ } },
  };
}

async function streamPngStrips(ctx: MosaicRenderContext, width: number, height: number, onChunk: (c: Uint8Array<ArrayBuffer>) => Promise<void> | void, label: string) {
  const stripH = Math.max(32, Math.min(256, Math.floor(3_000_000 / Math.max(1, width)))), total = Math.ceil(height / stripH);
  const cachedIds = new Set<string>();
  const writeReply = async (reply: Awaited<ReturnType<PhotoMosaicWorkerClient['send']>>) => {
    if (reply.kind !== 'strip-result') throw new Error('Could not save the PNG.');
    if (reply.cachedPhotoIds) { cachedIds.clear(); reply.cachedPhotoIds.forEach((id) => cachedIds.add(id)); }
    for (const buf of reply.pngChunks ?? []) await onChunk(new Uint8Array(buf));
    return reply.totalBytesWritten ?? 0;
  };
  try {
    await writeReply(await ctx.worker.send((requestId) => ({ kind: 'png-begin', requestId, width, height, dpi: 300 }), { signal: ctx.signal }));
    for (let s = 0; s < total; s += 1) {
      if (ctx.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      const y = s * stripH, h = Math.min(stripH, height - y);
      ctx.onProgress(s / total, `${label} ${(s + 1).toString()} of ${total.toString()}`);
      const tiles = await collectStripTiles(ctx, width, height, y, h, cachedIds);
      await writeReply(await ctx.worker.send((requestId) => ({
        kind: 'render-strip', requestId, outputWidth: width, outputHeight: height, stripY: y, stripHeight: h,
        shape: ctx.settings.shape, gapRatio: ctx.settings.gapRatio, tintStrength: ctx.settings.tintStrength, mode: 'png-strip', tiles,
      }), { signal: ctx.signal }));
    }
    return await writeReply(await ctx.worker.send((requestId) => ({ kind: 'png-finish', requestId }), { signal: ctx.signal }));
  } finally { await ctx.worker.clearRenderCache(); }
}

export async function exportMosaicPrintPng(ctx: MosaicRenderContext, longEdgePx: number) {
  const { width, height } = computePrintDimensions(ctx.plan.targetWidth, ctx.plan.targetHeight, longEdgePx);
  const sink = await openSaveSink(`${baseStem(ctx.targetName)}-${Math.max(width, height).toString()}px.png`, 'PNG Print Image', 'image/png', '.png');
  if (!sink) return null;
  try {
    const bytes = await streamPngStrips(ctx, width, height, sink.write, 'Saving PNG…');
    await sink.close();
    return { fileName: sink.fileName, width, height, bytes };
  } catch (err) { await sink.abort(); throw err; }
}

export async function exportMosaicPrintPdf(ctx: MosaicRenderContext, paper: MosaicPdfPaperSize) {
  const layout = computeMosaicPdfLayout(paper, ctx.plan.targetWidth, ctx.plan.targetHeight, 300, 10);
  const sink = await openSaveSink(`${baseStem(ctx.targetName)}-${paper.toUpperCase()}.pdf`, `${paper.toUpperCase()} Print PDF`, 'application/pdf', '.pdf');
  if (!sink) return null;
  const cachedIds = new Set<string>();
  try {
    const { totalBytes } = await streamTiledMosaicPdf({
      layout, stripHeightPx: Math.max(128, Math.min(512, Math.floor(3_500_000 / Math.max(1, layout.artworkWidthPx)))),
      signal: ctx.signal, onProgress: ctx.onProgress, onChunk: sink.write,
      renderStripJpeg: async (_i, yPx, hPx, wPx) => {
        const tiles = await collectStripTiles(ctx, wPx, layout.artworkHeightPx, yPx, hPx, cachedIds);
        const reply = await ctx.worker.send((requestId) => ({
          kind: 'render-strip', requestId, outputWidth: wPx, outputHeight: layout.artworkHeightPx, stripY: yPx, stripHeight: hPx,
          shape: ctx.settings.shape, gapRatio: ctx.settings.gapRatio, tintStrength: ctx.settings.tintStrength, mode: 'jpeg', tiles,
        }), { signal: ctx.signal });
        if (reply.kind !== 'strip-result' || !reply.jpeg) throw new Error('Could not save the PDF.');
        if (reply.cachedPhotoIds) { cachedIds.clear(); reply.cachedPhotoIds.forEach((id) => cachedIds.add(id)); }
        return new Uint8Array(reply.jpeg);
      },
    });
    await sink.close();
    return { fileName: sink.fileName, bytes: totalBytes };
  } catch (err) { await sink.abort(); throw err; }
  finally { await ctx.worker.clearRenderCache(); }
}

export async function openMosaicInEditor(ctx: MosaicRenderContext, actions: CanvasActions): Promise<boolean> {
  const maxTex = Math.min(4096, useEditorStore.getState().resourceBridge?.maxTextureSize ?? 4096);
  const edge = Math.min(maxTex, Math.max(2400, Math.max(ctx.plan.targetWidth, ctx.plan.targetHeight)));
  const { width, height } = computePrintDimensions(ctx.plan.targetWidth, ctx.plan.targetHeight, edge);
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  await streamPngStrips(ctx, width, height, (c) => { chunks.push(c); }, 'Rendering tiles…');
  if (ctx.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  ctx.onProgress(0.95, 'Opening in editor…');
  const file = new File(chunks, `${baseStem(ctx.targetName)}.png`, { type: 'image/png' });
  const res = await actions.openFileByMode(file, 'open', NEW_WORK_OPEN_OPTIONS);
  return res.opened;
}
