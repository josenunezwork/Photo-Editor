/**
 * Shared photo format normalization, off-thread PNG encoding, open-tab photo reading, canvas drawing,
 * and transactional new-document installation shared by Combine Group Photos and Join into a Panorama.
 */

import { isDesignDocument } from '@/lib/design/designLayerRoles';
import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { decodeImageInWorker } from '@/lib/image/decodeWorkerClient';
import { probeImageDimensionsFast } from '@/lib/image/fastHeaderProbe';
import { hasForeignImageExtension, toBrowserDecodableImageFile } from '@/lib/image/foreignImageFormat';
import { isRasterImageFileName, isTiffSignature } from '@/lib/image/openableImageFile';
import { photoFramesInOrder } from '@/lib/layer/photoFrame';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { findCalendarPageIdentity } from '@/lib/shell/calendarState';
import type { Document as EditorDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

export const PHOTO_ACCEPT = 'image/*,.avif,.heic,.heif,.hif,.dng,.nef,.arw,.tif,.tiff';
const EXIF_HEADER_SCAN_BYTES = 256 * 1024;

export interface ChosenPhoto {
  readonly id: string;
  readonly name: string;
  readonly url: string | null;
  readonly file?: File;
  readonly tabId?: string;
}

/** What was dropped or chosen may hold other files. Some photo formats come without a type, so the name counts too. */
export function isPhotoFile({ name, type }: File): boolean {
  return type.startsWith('image/') || isRasterImageFileName(name) || hasForeignImageExtension(name);
}

export interface PreparedPhotoFile {
  readonly file: File;
  /** Original file header prefix (<= 256 KiB) preserved when transcoding stripped EXIF metadata. */
  readonly exifHeader?: ArrayBuffer;
}

export function shortName(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

export interface OpenPhotoTab {
  readonly tabId: string;
  readonly name: string;
  readonly url: string | null;
  readonly size: { readonly w: number; readonly h: number };
}

/** True when an open tab holds a photo of its own, not a blank canvas, calendar page, photo collage or design. */
export function isEligibleOpenPhotoTab(
  tab: { readonly origin?: unknown },
  document: EditorDocument | null | undefined,
): document is EditorDocument {
  return Boolean(
    document
    && tab.origin !== undefined
    && !findCalendarPageIdentity(document)
    && photoFramesInOrder(document).length < 2
    && !isDesignDocument(document),
  );
}

/** Open photo tabs, front tab first, reading the active tab from `editorStore` and skipping blank canvases, calendars, collages and designs. */
export function readOpenPhotoTabs(limit?: number): readonly OpenPhotoTab[] {
  const { activeTabId, tabs } = useDocumentTabsStore.getState();
  const activeDoc = useEditorStore.getState().document;
  const ordered = activeTabId
    ? [...tabs.filter((t) => t.id === activeTabId), ...tabs.filter((t) => t.id !== activeTabId)]
    : tabs;
  const eligible = ordered
    .map((tab) => ({ tab, doc: tab.id === activeTabId ? (activeDoc ?? tab.session?.document) : tab.session?.document }))
    .filter((entry): entry is { tab: typeof ordered[number]; doc: EditorDocument } => isEligibleOpenPhotoTab(entry.tab, entry.doc));
  const picked = limit === undefined ? eligible : eligible.slice(0, limit);
  return picked.map(({ doc, tab: { displayTitle, id, preview, title } }) => ({
    tabId: id,
    name: displayTitle ?? title,
    url: preview ?? null,
    size: { w: doc.width, h: doc.height },
  }));
}

export function readOpenTabPhotos(): readonly ChosenPhoto[] {
  const tabs = useDocumentTabsStore.getState().tabs.filter(({ session }) => session?.document);
  return tabs.map(({ displayTitle, id, preview, title }) => ({
    id: `tab:${id}`,
    name: displayTitle ?? title,
    tabId: id,
    url: preview ?? null,
  }));
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

export function drawRgbaToCanvas(canvas: HTMLCanvasElement, rgba: Uint8Array, width: number, height: number): void {
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
  if (!ctx) return;
  const copy = new Uint8ClampedArray(width * height * 4);
  copy.set(rgba.subarray(0, copy.length));
  ctx.putImageData(new ImageData(copy, width, height), 0, 0);
}

/** Encodes raw RGBA8 pixels into a lossless PNG `File` off the main thread whenever Web Workers are available. */
export async function encodePixelsToPngFile(
  pixels: { readonly width: number; readonly height: number; readonly data: Uint8Array },
  fileName: string,
  signal: AbortSignal,
  lastModified?: number,
): Promise<File> {
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  let pngBlob: Blob;
  try {
    if (typeof Worker !== 'undefined') {
      const { encodeCancelableInWorker } = await import('@/lib/export/encoderWorker');
      pngBlob = await encodeCancelableInWorker(pixels, { format: 'png', omitColorProfile: true }, signal, true);
    } else {
      const { encodeRgba8PngFastBytes } = await import('@/lib/export/pngWriter');
      pngBlob = new Blob([encodeRgba8PngFastBytes(pixels)], { type: 'image/png' });
    }
  } catch (error) {
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    throw error;
  }
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  return new File([pngBlob], fileName, {
    type: 'image/png',
    ...(lastModified !== undefined ? { lastModified } : {}),
  });
}

async function readExifHeaderPrefix(file: File, signal: AbortSignal): Promise<ArrayBuffer | undefined> {
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  try {
    const head = file.size > EXIF_HEADER_SCAN_BYTES ? file.slice(0, EXIF_HEADER_SCAN_BYTES) : file;
    const buffer = await head.arrayBuffer();
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    return buffer;
  } catch {
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    return undefined;
  }
}

/**
 * Normalizes any photo file off the main thread so a Web Worker can decode it with `createImageBitmap`:
 * - HEIC/HEIF/HIF, camera RAW (DNG/NEF/ARW), and XMP-oriented JPEG go through `toBrowserDecodableImageFile`.
 * - Classic TIFFs are decoded via `decodeImageInWorker` (with Orientation + ICC applied) and encoded to lossless PNG.
 * Browser-native JPEG/PNG/WebP/AVIF/GIF/BMP files pass straight through unchanged.
 * When `captureExifHeader` is true and transcoding produced a new file, attaches the original file's <= 256 KiB header.
 */
export async function preparePhotoFile(
  file: File,
  signal: AbortSignal,
  options?: { readonly captureExifHeader?: boolean },
): Promise<PreparedPhotoFile> {
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  const browserFile = await toBrowserDecodableImageFile(file, { systemImage: getPlatformHost().image });
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');

  let resultFile = browserFile;
  if (browserFile.size >= 8) {
    const head = new Uint8Array(await browserFile.slice(0, 4).arrayBuffer());
    if (isTiffSignature(head)) {
      const fastDims = await probeImageDimensionsFast(browserFile);
      const bytes = new Uint8Array(await browserFile.arrayBuffer());
      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      const dims = fastDims ?? (await import('@/lib/image/tiffDecoder')).readTiffDimensions(bytes);

      const surface = await decodeImageInWorker({
        file: browserFile,
        width: dims.width,
        height: dims.height,
        resized: false,
        preview: false,
        bytes,
      });
      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');

      if (surface?.pixels) {
        resultFile = await encodePixelsToPngFile(surface.pixels, file.name, signal, file.lastModified);
      } else if (surface?.bitmap) {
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
        const blob = await canvas.convertToBlob({ type: 'image/png' });
        if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        resultFile = new File([blob], file.name, { type: 'image/png', lastModified: file.lastModified });
      } else {
        const { decodeTiff } = await import('@/lib/image/tiffDecoder');
        const decoded = decodeTiff(bytes);
        resultFile = await encodePixelsToPngFile(
          { width: decoded.width, height: decoded.height, data: decoded.data },
          file.name,
          signal,
          file.lastModified,
        );
      }
    }
  }

  if (options?.captureExifHeader && resultFile !== file) {
    const exifHeader = await readExifHeaderPrefix(file, signal);
    return exifHeader ? { file: resultFile, exifHeader } : { file: resultFile };
  }
  return { file: resultFile };
}

export interface TransactionalDocumentMessages {
  readonly rendererUnavailable: string;
  readonly tooLargeForGpu: (maxTex: number) => string;
  readonly memoryRefused: string;
  readonly installFailed: string;
  readonly openingStep: string;
}

/**
 * Opens a fresh tab first so any previous photo pages out before new textures are allocated, enforces GPU
 * `maxTextureSize` and memory admission before creating the tab, runs `install`, publishes the finished document,
 * and rolls back every installed texture, placeholder tab, and `hubOpen` state on Cancel or error.
 */
export async function openTransactionalNewDocument(options: {
  readonly actions: CanvasActions;
  readonly signal: AbortSignal;
  readonly nextDocument: EditorDocument;
  readonly title: string;
  readonly messages: TransactionalDocumentMessages;
  readonly closeHubOnSuccess?: boolean;
  readonly onProgress?: (fraction: number, step: string) => void;
  readonly install: (
    bridge: LayerResourceBridge,
    registerLayer: (layerId: string) => void,
  ) => Promise<void>;
}): Promise<boolean> {
  const { actions, closeHubOnSuccess, install, messages, nextDocument, onProgress, signal, title } = options;
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  onProgress?.(0.05, 'Preparing canvas…');
  await actions.ensureRendererReady?.();
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');

  const initialBridge = useEditorStore.getState().resourceBridge;
  if (!initialBridge) throw new Error(messages.rendererUnavailable);

  const maxTex = initialBridge.maxTextureSize ?? 8192;
  if (nextDocument.width > maxTex || nextDocument.height > maxTex) {
    throw new Error(messages.tooLargeForGpu(maxTex));
  }

  const verdict = admitDocumentByteGrowth({
    beforeDocument: null,
    afterDocument: nextDocument,
    historyBytes: 0,
  });
  if (!verdict.admitted) throw new Error(messages.memoryRefused);

  // Create a 1x1 placeholder tab first so the previous document pages out cleanly before we allocate new textures.
  const hubWasOpen = useEditorStore.getState().hubOpen;
  const docBeforeId = useEditorStore.getState().document?.id ?? null;
  const tabBefore = useDocumentTabsStore.getState().activeTabId;
  await actions.createNewDocument({ width: 1, height: 1, dpi: 72, fill: 'transparent' });
  const placeholderDoc = useEditorStore.getState().document;
  const placeholderTabId = useDocumentTabsStore.getState().activeTabId;
  const createdFreshTab = placeholderTabId !== null && placeholderTabId !== tabBefore;
  if (!placeholderDoc || placeholderDoc.id === docBeforeId) {
    return false;
  }
  if (placeholderDoc.width !== 1 || placeholderDoc.height !== 1) {
    throw new Error(messages.installFailed);
  }
  const placeholderLayerIds = placeholderDoc.layers.map((l) => l.id);

  const installedIds: string[] = [];
  const registerLayer = (layerId: string) => {
    if (!installedIds.includes(layerId)) installedIds.push(layerId);
  };

  const rollback = async () => {
    const live = useEditorStore.getState().resourceBridge;
    if (live) {
      for (const id of installedIds) {
        try { live.disposeLayer(id); } catch { /* Best-effort cleanup after failure or cancel. */ }
      }
    }
    if (createdFreshTab && placeholderTabId) {
      try { await actions.closeDocumentTab(placeholderTabId); } catch { /* Best-effort rollback of placeholder tab. */ }
    } else {
      if (live) {
        for (const id of placeholderLayerIds) {
          try { live.disposeLayer(id); } catch { /* Best-effort cleanup of placeholder layer. */ }
        }
      }
      try { useEditorStore.getState().setDocument(null); } catch { /* Best-effort reset of empty tab. */ }
    }
    if (hubWasOpen) {
      try { useEditorStore.getState().setHubOpen(true); } catch { /* Best-effort restore of Start / Project Hub. */ }
    }
  };

  try {
    const bridge = useEditorStore.getState().resourceBridge;
    if (!bridge) throw new Error(messages.rendererUnavailable);
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');

    await install(bridge, registerLayer);
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');

    onProgress?.(0.98, messages.openingStep);
    useEditorStore.getState().setDocument(nextDocument, { dirty: true });
    if (closeHubOnSuccess && hubWasOpen) {
      useEditorStore.getState().setHubOpen(false);
    }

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
    return true;
  } catch (error) {
    await rollback();
    throw error;
  }
}
