/**
 * Photo source loading for Photo Mosaic:
 * - Target picture from active/open editor tabs or a chosen file (decoded off-thread via the worker).
 * - Tile photo pool from a local folder (`showDirectoryPicker` / file list) or an existing Library project
 *   (reading each project photo's already-stored small thumbnail copy for instant analysis, while resolving
 *   full-resolution originals lazily on demand and surfacing honest warnings when linked access is ungranted).
 * - Supports JPEG, PNG, WebP, AVIF, GIF, BMP, TIFF, HEIC/HEIF/HIF, and decoded camera RAW (DNG/NEF/ARW).
 */

import { decodeImageInWorker } from '@/lib/image/decodeWorkerClient';
import { probeImageDimensionsFast } from '@/lib/image/fastHeaderProbe';
import {
  FOREIGN_IMAGE_EXTENSIONS,
  hasForeignImageExtension,
  sniffForeignImageFile,
  toBrowserDecodableImageFile,
} from '@/lib/image/foreignImageFormat';
import {
  isRasterImageFileName,
  isTiffSignature,
  RASTER_IMAGE_EXTENSIONS,
} from '@/lib/image/openableImageFile';
import { decodeResizedImageBitmap } from '@/lib/image/photoMosaic/photoMosaicDecode';
import type { PhotoMosaicWorkerClient } from '@/lib/image/photoMosaic/photoMosaicWorkerClient';
import type { WorkerPhotoSourceItem } from '@/lib/image/photoMosaic/photoMosaicWorkerProtocol';
import { loadProjectsStrict } from '@/lib/library/libraryDb';
import { isAnyLinkedSource, isLinkedSource, readLinkedFile } from '@/lib/library/linkedSource';
import { projectDocumentToFile } from '@/lib/library/projectDocuments';
import { readCachedProjectThumbnail } from '@/lib/library/projectThumbnailCache';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { askReadPermission, pickDirectory, supportsDirectoryPicker } from '@/lib/platform/fsAccess';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

const TARGET_ANALYSIS_MAX_EDGE = 960;

/** HTML `<input accept>` list derived directly from the editor's shared raster + foreign format lists. */
export const MOSAIC_PHOTO_ACCEPT = [
  'image/*',
  ...RASTER_IMAGE_EXTENSIONS,
  ...FOREIGN_IMAGE_EXTENSIONS,
].join(',');

export interface MosaicOpenTabOption {
  readonly tabId: string;
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly previewUrl: string | null;
}

export interface MosaicTargetImage {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly previewUrl: string;
  /** True when `previewUrl` is an Object URL that should be revoked when replaced or unmounted. */
  readonly previewIsObjectUrl: boolean;
  readonly analysisWidth: number;
  readonly analysisHeight: number;
  readonly analysisRgba: Uint8Array;
}

export interface MosaicFullBlobResult {
  readonly blob: Blob;
  /** True when full original access was unavailable and a small stored project preview was used instead. */
  readonly usedPreviewFallback: boolean;
}

export interface MosaicSourcePhotoEntry {
  readonly photoId: string;
  readonly name: string;
  /** Small copy used for fast worker analysis (project thumbnail blob or normalized file). */
  readonly analysisBlob: Blob;
  /** Lazy full-resolution reader used when zooming in closely, inspecting a tile, or exporting for print. */
  readonly loadFullBlob: (options?: { readonly allowPrompt?: boolean; readonly signal?: AbortSignal }) => Promise<MosaicFullBlobResult>;
}

export interface LoadedProjectMosaicSources {
  readonly entries: readonly MosaicSourcePhotoEntry[];
  readonly ungrantedHandles: readonly FileSystemFileHandle[];
  readonly missingOriginalCount: number;
}

/** Reads open editor tabs that hold a document. */
export function readOpenMosaicTabs(): readonly MosaicOpenTabOption[] {
  const tabs = useDocumentTabsStore.getState().tabs;
  const activeTabId = useDocumentTabsStore.getState().activeTabId;
  const options: MosaicOpenTabOption[] = [];
  for (const tab of tabs) {
    const doc = tab.session?.document;
    if (!doc) continue;
    options.push({
      tabId: tab.id,
      name: tab.displayTitle ?? tab.title,
      width: doc.width,
      height: doc.height,
      previewUrl: tab.preview ?? null,
    });
  }
  // Put active tab first so it is the immediate default.
  options.sort((a, b) => (a.tabId === activeTabId ? -1 : b.tabId === activeTabId ? 1 : 0));
  return options;
}

/**
 * Normalizes HEIC/HEIF/HIF, camera RAW (DNG/NEF/ARW), and classic TIFF files into browser-decodable
 * PNGs off the main thread. Standard JPEG/PNG/WebP/AVIF/GIF/BMP files return untouched with a fast header check.
 */
export async function normalizeMosaicImageFile(file: File, signal?: AbortSignal): Promise<Blob> {
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
  if (file.size < 12) return file;

  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');

  const looksTiff = isTiffSignature(head);
  const looksIsoBmff = head[4] === 0x66 && head[5] === 0x74 && head[6] === 0x79 && head[7] === 0x70; // 'ftyp'
  const needsForeignCheck = hasForeignImageExtension(file.name) || looksTiff || looksIsoBmff;
  if (!needsForeignCheck) {
    return file;
  }

  let browserFile = file;
  const foreign = await sniffForeignImageFile(file);
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
  if (foreign) {
    browserFile = await toBrowserDecodableImageFile(file, { systemImage: getPlatformHost().image });
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    const convertedHead = new Uint8Array(await browserFile.slice(0, 4).arrayBuffer());
    if (!isTiffSignature(convertedHead)) return browserFile;
  } else if (!looksTiff) {
    return file;
  }

  // Classic TIFF: decode off-thread via decodeImageInWorker (or pure tiffDecoder fallback) and wrap as PNG.
  const fastDims = await probeImageDimensionsFast(browserFile);
  const bytes = new Uint8Array(await browserFile.arrayBuffer());
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
  const dims = fastDims ?? (await import('@/lib/image/tiffDecoder')).readTiffDimensions(bytes);

  const surface = await decodeImageInWorker({
    file: browserFile,
    width: dims.width,
    height: dims.height,
    resized: false,
    preview: false,
    bytes,
  });
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');

  if (surface?.bitmap) {
    const canvas = new OffscreenCanvas(dims.width, dims.height);
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
    if (!ctx) {
      if ('close' in surface.bitmap && typeof surface.bitmap.close === 'function') surface.bitmap.close();
      throw new Error(`Could not read "${file.name}".`);
    }
    try {
      ctx.drawImage(surface.bitmap as CanvasImageSource, 0, 0, dims.width, dims.height);
    } finally {
      if ('close' in surface.bitmap && typeof surface.bitmap.close === 'function') surface.bitmap.close();
    }
    return canvas.convertToBlob({ type: 'image/png' });
  }

  const pixels = surface?.pixels ?? (() => null)();
  const resolvedPixels = pixels ?? await (async () => {
    const { decodeTiff } = await import('@/lib/image/tiffDecoder');
    const decoded = decodeTiff(bytes);
    return { width: decoded.width, height: decoded.height, data: decoded.data };
  })();
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');

  if (typeof Worker !== 'undefined') {
    const { encodeCancelableInWorker } = await import('@/lib/export/encoderWorker');
    return encodeCancelableInWorker(resolvedPixels, { format: 'png', omitColorProfile: true }, signal ?? new AbortController().signal, true);
  }
  const { encodeRgba8PngFast } = await import('@/lib/export/pngWriter');
  return encodeRgba8PngFast(resolvedPixels);
}

/**
 * Decodes a Blob into a target image with an analysis RGBA buffer (capped to 960 px long edge) + preview URL.
 * Runs off the main thread in the worker whenever available so 24 MP targets never stall the UI.
 */
export async function decodeTargetImageFromBlob(
  blob: Blob,
  name: string,
  worker?: PhotoMosaicWorkerClient,
  signal?: AbortSignal,
): Promise<MosaicTargetImage> {
  const prepared = blob instanceof File ? await normalizeMosaicImageFile(blob, signal) : blob;
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');

  if (worker && typeof Worker !== 'undefined') {
    const decoded = await worker.decodeTarget(prepared, TARGET_ANALYSIS_MAX_EDGE, signal);
    const previewUrl = URL.createObjectURL(decoded.previewBlob);
    return {
      name,
      width: decoded.width,
      height: decoded.height,
      previewUrl,
      previewIsObjectUrl: true,
      analysisWidth: decoded.analysisWidth,
      analysisHeight: decoded.analysisHeight,
      analysisRgba: decoded.analysisRgba,
    };
  }

  const { bitmap, naturalWidth, naturalHeight } = await decodeResizedImageBitmap(prepared, TARGET_ANALYSIS_MAX_EDGE);
  try {
    const width = Math.max(1, naturalWidth);
    const height = Math.max(1, naturalHeight);
    const scale = Math.min(1, TARGET_ANALYSIS_MAX_EDGE / Math.max(width, height));
    const analysisWidth = Math.max(16, Math.round(width * scale));
    const analysisHeight = Math.max(16, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = analysisWidth;
    canvas.height = analysisHeight;
    const ctx = canvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
    if (!ctx) throw new Error('Could not prepare the main picture.');
    ctx.clearRect(0, 0, analysisWidth, analysisHeight);
    ctx.drawImage(bitmap, 0, 0, analysisWidth, analysisHeight);
    const raw = ctx.getImageData(0, 0, analysisWidth, analysisHeight).data;

    let hasTransparency = false;
    let lumaSum = 0;
    let opaquePixels = 0;
    for (let i = 0; i < raw.length; i += 4) {
      const a = raw[i + 3]!;
      if (a < 245) hasTransparency = true;
      if (a > 64) {
        lumaSum += 0.299 * raw[i]! + 0.587 * raw[i + 1]! + 0.114 * raw[i + 2]!;
        opaquePixels += 1;
      }
    }

    if (hasTransparency) {
      const meanLuma = opaquePixels > 0 ? lumaSum / opaquePixels : 128;
      ctx.globalCompositeOperation = 'destination-over';
      ctx.fillStyle = meanLuma < 145 ? '#ffffff' : '#18181b';
      ctx.fillRect(0, 0, analysisWidth, analysisHeight);
      ctx.globalCompositeOperation = 'source-over';
    }

    const imgData = ctx.getImageData(0, 0, analysisWidth, analysisHeight);
    const analysisRgba = new Uint8Array(imgData.data.byteLength);
    analysisRgba.set(imgData.data);
    const previewUrl = canvas.toDataURL('image/jpeg', 0.9);
    return {
      name,
      width,
      height,
      previewUrl,
      previewIsObjectUrl: false,
      analysisWidth,
      analysisHeight,
      analysisRgba,
    };
  } finally {
    try { bitmap.close(); } catch { /* Already closed. */ }
  }
}

/** Loads the current rendered composite of an open tab as the mosaic target picture. */
export async function loadTargetImageFromTab(
  tabId: string,
  name: string,
  actions: CanvasActions | null,
  worker?: PhotoMosaicWorkerClient,
  signal?: AbortSignal,
): Promise<MosaicTargetImage | null> {
  if (actions?.photoLayouts) {
    const res = await actions.photoLayouts.readPhotos([tabId]);
    const file = res.files[0];
    if (file) {
      return decodeTargetImageFromBlob(file, name, worker, signal);
    }
  }
  const tab = useDocumentTabsStore.getState().tabs.find((t) => t.id === tabId);
  if (tab?.preview) {
    const blob = await dataUrlToBlob(tab.preview);
    if (blob) return decodeTargetImageFromBlob(blob, name, worker, signal);
  }
  return null;
}

/** Converts a data URL (e.g. stored project thumbnail) into a Blob without network traffic. */
export async function dataUrlToBlob(dataUrl: string): Promise<Blob | null> {
  try {
    const comma = dataUrl.indexOf(',');
    if (comma < 0) return null;
    const header = dataUrl.slice(0, comma);
    const mimeMatch = /^data:([^;,]+)/u.exec(header);
    const mime = mimeMatch?.[1] ?? 'image/jpeg';
    const isBase64 = header.includes(';base64');
    const body = dataUrl.slice(comma + 1);
    if (isBase64) {
      const binary = atob(body);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      return new Blob([bytes], { type: mime });
    }
    return new Blob([decodeURIComponent(body)], { type: mime });
  } catch {
    return null;
  }
}

/** Lists projects from the local Library that contain photos. */
export async function listMosaicProjects(): Promise<readonly LibraryProject[]> {
  const cached = useLibraryStore.getState().projects;
  if (cached.length > 0) {
    return cached.filter((p) => p.documents.length > 0);
  }
  try {
    const loaded = await loadProjectsStrict();
    return loaded.filter((p) => p.documents.length > 0);
  } catch {
    return [];
  }
}

async function isHandleGranted(handle: FileSystemFileHandle): Promise<boolean> {
  if (typeof handle.queryPermission !== 'function') return true;
  try {
    return await handle.queryPermission({ mode: 'read' }) === 'granted';
  } catch {
    return false;
  }
}

/**
 * Extracts tile photo entries from a Library project, preferring the small thumbnail copies
 * the project already holds so 1,000 photos analyze on-device in seconds without full disk decodes.
 * Also reports linked file handles that still need read permission so the dialog never silently
 * exports blurry previews without telling the person.
 */
export async function loadMosaicSourcesFromProject(
  project: LibraryProject,
  signal?: AbortSignal,
): Promise<LoadedProjectMosaicSources> {
  const entries: MosaicSourcePhotoEntry[] = [];
  const ungrantedHandles: FileSystemFileHandle[] = [];
  let missingOriginalCount = 0;

  for (let i = 0; i < project.documents.length; i += 1) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (i > 0 && i % 64 === 0) {
      // Yield periodically during 1,000-photo project ingestion so progress and Stop remain responsive.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    }

    const ref: LibraryDocumentRef = project.documents[i]!;
    const smallUrl = readCachedProjectThumbnail(ref, 256) ?? ref.thumbnail;
    let analysisBlob: Blob | null = null;
    if (smallUrl) {
      analysisBlob = await dataUrlToBlob(smallUrl);
    }

    if (isLinkedSource(ref.source)) {
      if (!(await isHandleGranted(ref.source.handle))) {
        ungrantedHandles.push(ref.source.handle);
      }
    } else if (ref.source.kind === 'placeholder') {
      missingOriginalCount += 1;
    }

    if (!analysisBlob) {
      try {
        if (isAnyLinkedSource(ref.source)) {
          const read = await readLinkedFile(ref.source, { prompt: false });
          if (read.ok) {
            analysisBlob = await normalizeMosaicImageFile(read.file, signal);
          }
        } else if (ref.source.kind === 'snapshot') {
          analysisBlob = await projectDocumentToFile(ref);
        }
      } catch {
        analysisBlob = null;
      }
    }
    if (!analysisBlob) continue;

    const fallbackBlob = analysisBlob;
    let cachedFullNormalized: Blob | null = null;

    entries.push({
      photoId: `proj:${project.id}:${ref.id}`,
      name: ref.title,
      analysisBlob: fallbackBlob,
      loadFullBlob: async (opts) => {
        if (cachedFullNormalized) {
          return { blob: cachedFullNormalized, usedPreviewFallback: false };
        }
        try {
          if (isAnyLinkedSource(ref.source)) {
            const read = await readLinkedFile(ref.source, { prompt: Boolean(opts?.allowPrompt) });
            if (read.ok) {
              const normalized = await normalizeMosaicImageFile(read.file, opts?.signal);
              cachedFullNormalized = normalized;
              return { blob: normalized, usedPreviewFallback: false };
            }
          } else if (ref.source.kind === 'snapshot') {
            const full = await projectDocumentToFile(ref);
            if (full) {
              cachedFullNormalized = full;
              return { blob: full, usedPreviewFallback: false };
            }
          }
        } catch {
          /* Fall back below and mark explicitly so callers can warn the user. */
        }
        return { blob: fallbackBlob, usedPreviewFallback: true };
      },
    });
  }
  return { entries, ungrantedHandles, missingOriginalCount };
}

/**
 * Requests read permission for ungranted linked project handles (must run from a user click).
 * Re-queries each handle first because Chromium often grants sibling handles in the same folder together.
 */
export async function requestProjectHandlesReadAccess(
  handles: readonly FileSystemFileHandle[],
): Promise<{ readonly remainingUngranted: readonly FileSystemFileHandle[] }> {
  const remaining: FileSystemFileHandle[] = [];
  for (let i = 0; i < handles.length; i += 1) {
    const handle = handles[i]!;
    if (await isHandleGranted(handle)) continue;
    const answer = await askReadPermission(handle);
    if (answer === 'cancelled') {
      // User dismissed the browser prompt: leave remaining handles ungranted without looping more prompts.
      for (let k = i; k < handles.length; k += 1) {
        if (!(await isHandleGranted(handles[k]!))) remaining.push(handles[k]!);
      }
      break;
    }
    if (answer !== 'granted') {
      remaining.push(handle);
    }
  }
  return { remainingUngranted: remaining };
}

export function isSupportedMosaicImageFile(file: File): boolean {
  if (file.name.startsWith('.')) return false;
  if (isRasterImageFileName(file.name) || hasForeignImageExtension(file.name)) return true;
  return file.type.startsWith('image/') && !file.type.includes('svg');
}

/** Stable deduplication identity for a local file so re-adding the same file never bypasses spacing or minimum counts. */
export function stableLocalFilePhotoId(file: File): string {
  return `file:${file.name}:${file.size.toString()}:${file.lastModified.toString()}`;
}

/**
 * Turns a File list (from `<input webkitdirectory>`, multi-file picker, or drag-and-drop) into
 * deduplicated tile entries. Non-browser formats (HEIC, TIFF, DNG/NEF/ARW) are normalized on demand.
 */
export async function mosaicSourcesFromFiles(
  files: readonly File[],
  signal?: AbortSignal,
): Promise<{ readonly entries: MosaicSourcePhotoEntry[]; readonly duplicateCount: number }> {
  const uniqueFiles: { readonly file: File; readonly photoId: string }[] = [];
  const seen = new Set<string>();
  let duplicateCount = 0;

  for (let i = 0; i < files.length; i += 1) {
    const file = files[i]!;
    if (!isSupportedMosaicImageFile(file)) continue;
    const photoId = stableLocalFilePhotoId(file);
    if (seen.has(photoId)) {
      duplicateCount += 1;
      continue;
    }
    seen.add(photoId);
    uniqueFiles.push({ file, photoId });
  }

  // Normalize in small parallel batches so standard JPEG/PNG/WebP folders stay instant while HEIC/RAW/TIFF convert cleanly.
  const entries: MosaicSourcePhotoEntry[] = [];
  const batchSize = 32;
  for (let i = 0; i < uniqueFiles.length; i += batchSize) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    const slice = uniqueFiles.slice(i, i + batchSize);
    const preparedSlice = await Promise.all(
      slice.map(async ({ file, photoId }) => {
        const prepared = await normalizeMosaicImageFile(file, signal);
        return {
          photoId,
          name: file.name,
          analysisBlob: prepared,
          loadFullBlob: async () => ({ blob: prepared, usedPreviewFallback: false }),
        } satisfies MosaicSourcePhotoEntry;
      }),
    );
    for (let k = 0; k < preparedSlice.length; k += 1) entries.push(preparedSlice[k]!);
  }
  return { entries, duplicateCount };
}

async function collectDirectoryImageFiles(
  dir: FileSystemDirectoryHandle,
  out: File[],
  depth: number,
  signal?: AbortSignal,
): Promise<void> {
  if (depth > 4) return;
  const iter = (dir as unknown as {
    values?: () => AsyncIterable<FileSystemFileHandle | FileSystemDirectoryHandle>;
  }).values?.();
  if (!iter) return;

  for await (const handle of iter) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (handle.name.startsWith('.')) continue;
    if (handle.kind === 'file') {
      try {
        const file = await (handle as FileSystemFileHandle).getFile();
        if (isSupportedMosaicImageFile(file)) out.push(file);
      } catch {
        /* Skip unreadable entry. */
      }
    } else if (handle.kind === 'directory') {
      await collectDirectoryImageFiles(handle as FileSystemDirectoryHandle, out, depth + 1, signal);
    }
  }
}

/**
 * Picks a folder via the native File System Access directory picker when available.
 * Returns `null` if cancelled or unsupported (caller falls back to `<input webkitdirectory>`).
 */
export async function pickFolderMosaicFiles(signal?: AbortSignal): Promise<{ readonly folderName: string; readonly files: File[] } | null> {
  if (!supportsDirectoryPicker()) return null;
  const dir = await pickDirectory();
  if (!dir) return null;
  const files: File[] = [];
  await collectDirectoryImageFiles(dir, files, 0, signal);
  return { folderName: dir.name, files };
}

/** Builds the lightweight worker payload array from loaded source photo entries. */
export function toWorkerPhotoItems(entries: readonly MosaicSourcePhotoEntry[]): WorkerPhotoSourceItem[] {
  return entries.map((entry, index) => ({
    index,
    photoId: entry.photoId,
    name: entry.name,
    blob: entry.analysisBlob,
  }));
}
