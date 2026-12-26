import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent } from 'react';
import { ImagePlus, RefreshCw, RotateCcw, Upload } from 'lucide-react';

import { PLACED_LIGHT_LUT_ID, matchColorLutTitle } from '@/lib/effect/effectName';
import { awaitPendingFullResolutionUpgrade, fullResolutionBlockReason } from '@/lib/image/fullResolution';
import { buildPlacedGroundShadow } from '@/lib/layer/placedPhotoGeometry';
import { PROMPT_OBJECT_MODEL_BYTES } from '@/lib/segmentation/promptObjectModelChoice';
import { dimensionText } from '@/lib/shell/copyFormat';
import { createId, createRasterLayer } from '@/model/Layer';
import { createLutAsset } from '@/model/LutAsset';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { SeparateSuspense, retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { Dialog, Switch } from '@/ui/primitives';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import type { ObjectModelAsk as ObjectModelAskModel } from '@/ui/projects/away/objectModelAsk';

import { ADD_FROM_PHOTO_COPY as COPY } from './addFromPhotoCopy';
import {
  disposeAddFromPhotoWorker,
  runAddFromPhotoDecodePreview,
  runAddFromPhotoPick,
  runAddFromPhotoPrepare,
} from './addFromPhotoWorkerClient';

const WIDTH_CLASS = 'w-[min(780px,calc(100vw-24px))]';
const PHOTO_ACCEPT = 'image/*,.avif,.heic,.heif,.hif,.tif,.tiff';
const PREVIEW_MAX_EDGE = 960;
const DESTINATION_SAMPLE_EDGE = 1600;
const PROMPT_MODEL_MEGABYTES = Math.round(PROMPT_OBJECT_MODEL_BYTES / 1_000_000);

const ObjectModelAskLazy = retryableSurface(
  async () => ({ default: (await import('@/ui/projects/away/ObjectModelAskLine')).ObjectModelAsk }),
  'Object finder',
  'inline',
);

interface OpenTabChoice {
  readonly id: string;
  readonly name: string;
  readonly previewUrl: string | null;
  readonly width: number;
  readonly height: number;
}

type PhotoSourceRef =
  | { readonly kind: 'file'; readonly file: File }
  | { readonly kind: 'tab'; readonly tabId: string; readonly docId: string };

interface LoadedPhoto {
  readonly key: string;
  readonly name: string;
  readonly fullWidth: number;
  readonly fullHeight: number;
  readonly preview: { readonly width: number; readonly height: number; readonly data: Uint8Array };
  readonly previewCanvas: HTMLCanvasElement;
  readonly source: PhotoSourceRef;
}

interface ParsedRgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

type FinderAskStage = 'ask' | 'failed' | 'offline';

interface FinderProgressState {
  readonly loaded: number;
  readonly total: number;
  readonly cancel: () => void;
}

interface PendingClick {
  readonly xNorm: number;
  readonly yNorm: number;
  readonly mode: 'replace' | 'add' | 'subtract';
}

function readDoorColor(): ParsedRgb {
  try {
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--door').trim();
    const hex = /^#([0-9a-f]{6})$/i.exec(raw);
    if (hex) {
      const value = Number.parseInt(hex[1]!, 16);
      return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
    }
    const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(raw);
    if (rgb) return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]) };
  } catch {
    // Fall back to token default coral.
  }
  return { r: 232, g: 93, b: 63 };
}

function stripExtension(name: string): string {
  return name.replace(/\.[a-z0-9]{1,5}$/i, '').trim() || 'Added object';
}

function filterOtherOpenTabs(
  tabs: ReturnType<typeof useDocumentTabsStore.getState>['tabs'],
  activeTabId: string | null,
  activeDocId: string | null,
): OpenTabChoice[] {
  const out: OpenTabChoice[] = [];
  for (const tab of tabs) {
    const doc = tab.session?.document;
    if (!doc || tab.id === activeTabId || doc.id === activeDocId) continue;
    out.push({
      id: tab.id,
      name: tab.displayTitle ?? tab.title,
      previewUrl: tab.preview ?? null,
      width: doc.width,
      height: doc.height,
    });
  }
  return out;
}

function createPreviewCanvasFromRgba(width: number, height: number, data: Uint8Array): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const clamped = new Uint8ClampedArray(width * height * 4);
    clamped.set(data);
    ctx.putImageData(new ImageData(clamped, width, height), 0, 0);
  }
  return canvas;
}

function downsampleRgbaToPreview(
  src: { readonly width: number; readonly height: number; readonly data: Uint8Array },
  maxEdge: number,
): { readonly preview: { readonly width: number; readonly height: number; readonly data: Uint8Array }; readonly previewCanvas: HTMLCanvasElement } {
  const longest = Math.max(src.width, src.height);
  if (longest <= maxEdge) {
    const copy = new Uint8Array(src.data);
    return {
      preview: { width: src.width, height: src.height, data: copy },
      previewCanvas: createPreviewCanvasFromRgba(src.width, src.height, copy),
    };
  }
  const scale = maxEdge / longest;
  const previewW = Math.max(1, Math.round(src.width * scale));
  const previewH = Math.max(1, Math.round(src.height * scale));
  const srcCanvas = createPreviewCanvasFromRgba(src.width, src.height, src.data);
  const previewCanvas = document.createElement('canvas');
  previewCanvas.width = previewW;
  previewCanvas.height = previewH;
  const ctx = previewCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(srcCanvas, 0, 0, previewW, previewH);
  srcCanvas.width = 0;
  srcCanvas.height = 0;
  const img = ctx.getImageData(0, 0, previewW, previewH);
  return {
    preview: { width: previewW, height: previewH, data: new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength) },
    previewCanvas,
  };
}

/**
 * Decodes ONLY the `<= 960 px` preview of a disk `File` (inside the worker via OffscreenCanvas whenever available,
 * never allocating a 96 MB full-res canvas on the main thread) and keeps the lightweight `File` reference for Add.
 */
async function decodeFilePreviewOnly(file: File, maxTextureSize: number, signal: AbortSignal): Promise<LoadedPhoto> {
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  if (typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined') {
    try {
      const decoded = await runAddFromPhotoDecodePreview(file, maxTextureSize, PREVIEW_MAX_EDGE, signal);
      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      return {
        key: createId('add-photo'),
        name: stripExtension(file.name),
        fullWidth: decoded.fullWidth,
        fullHeight: decoded.fullHeight,
        preview: decoded.preview,
        previewCanvas: createPreviewCanvasFromRgba(decoded.preview.width, decoded.preview.height, decoded.preview.data),
        source: { kind: 'file', file },
      };
    } catch (error) {
      if (signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw error;
      // Fall through to abort-aware main-thread preview-only decode (e.g., formats without OffscreenCanvas).
    }
  }

  let bitmap: ImageBitmap | null = null;
  let fallbackUrl: string | null = null;
  let source: CanvasImageSource;
  let naturalW = 0;
  let naturalH = 0;

  try {
    if (typeof createImageBitmap === 'function') {
      bitmap = await createImageBitmap(file, {
        colorSpaceConversion: 'default',
        imageOrientation: 'from-image',
        premultiplyAlpha: 'none',
      });
      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      source = bitmap;
      naturalW = bitmap.width;
      naturalH = bitmap.height;
    } else {
      throw new Error('no-bitmap');
    }
  } catch (error) {
    bitmap?.close();
    bitmap = null;
    if (signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
      throw new DOMException('Cancelled', 'AbortError');
    }
    fallbackUrl = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      const onAbort = () => {
        el.onload = null;
        el.onerror = null;
        el.src = '';
        reject(new DOMException('Cancelled', 'AbortError'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      el.onload = () => {
        signal.removeEventListener('abort', onAbort);
        resolve(el);
      };
      el.onerror = () => {
        signal.removeEventListener('abort', onAbort);
        reject(new Error('Could not decode image'));
      };
      el.src = fallbackUrl!;
    });
    source = img;
    naturalW = img.naturalWidth || img.width;
    naturalH = img.naturalHeight || img.height;
  }

  try {
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    const limit = Math.max(1024, Math.min(maxTextureSize, 8192));
    const fullScale = Math.min(1, limit / Math.max(1, naturalW, naturalH));
    const fullWidth = Math.max(1, Math.round(naturalW * fullScale));
    const fullHeight = Math.max(1, Math.round(naturalH * fullScale));

    const previewScale = Math.min(1, PREVIEW_MAX_EDGE / Math.max(1, naturalW, naturalH));
    const previewW = Math.max(1, Math.round(naturalW * previewScale));
    const previewH = Math.max(1, Math.round(naturalH * previewScale));
    const previewCanvas = document.createElement('canvas');
    previewCanvas.width = previewW;
    previewCanvas.height = previewH;
    const previewCtx = previewCanvas.getContext('2d', { willReadFrequently: true });
    if (!previewCtx) throw new Error('Canvas unavailable');
    previewCtx.imageSmoothingEnabled = true;
    previewCtx.imageSmoothingQuality = 'high';
    previewCtx.drawImage(source, 0, 0, previewW, previewH);
    const previewImageData = previewCtx.getImageData(0, 0, previewW, previewH);
    const previewData = new Uint8Array(previewImageData.data.buffer, previewImageData.data.byteOffset, previewImageData.data.byteLength);

    return {
      key: createId('add-photo'),
      name: stripExtension(file.name),
      fullWidth,
      fullHeight,
      preview: { width: previewW, height: previewH, data: previewData },
      previewCanvas,
      source: { kind: 'file', file },
    };
  } finally {
    bitmap?.close();
    if (fallbackUrl) URL.revokeObjectURL(fallbackUrl);
  }
}

async function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Cancelled', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => { signal.removeEventListener('abort', onAbort); resolve(value); },
      (error) => { signal.removeEventListener('abort', onAbort); reject(error); },
    );
  });
}

/** Draws the source preview plus a dimmed outside veil and crisp coral edge contour along `mask`. */
function paintPreviewCanvas(
  canvas: HTMLCanvasElement,
  photo: LoadedPhoto,
  mask: Uint8Array | null,
  door: ParsedRgb,
): void {
  const { width, height } = photo.preview;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(photo.previewCanvas, 0, 0);
  if (!mask || mask.length !== width * height) return;

  const overlay = ctx.createImageData(width, height);
  const out = overlay.data;
  const strokeRadius = Math.max(1, Math.round(Math.max(width, height) / 480));

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      const alpha = mask[i]!;
      const p = i * 4;
      if (alpha < 128) {
        // Calm dark veil outside the object so the selected thing reads clearly at a glance.
        const outside = (128 - alpha) / 128;
        out[p] = 0;
        out[p + 1] = 0;
        out[p + 2] = 0;
        out[p + 3] = Math.round(outside * 138);
        continue;
      }
      // Check if this selected pixel lies right on the edge contour.
      let nearOutside = false;
      for (let dy = -strokeRadius; dy <= strokeRadius && !nearOutside; dy += 1) {
        const ny = y + dy;
        for (let dx = -strokeRadius; dx <= strokeRadius; dx += 1) {
          const nx = x + dx;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height || mask[ny * width + nx]! < 128) {
            nearOutside = true;
            break;
          }
        }
      }
      if (nearOutside) {
        out[p] = door.r;
        out[p + 1] = door.g;
        out[p + 2] = door.b;
        out[p + 3] = 250;
      }
    }
  }

  const temp = document.createElement('canvas');
  temp.width = width;
  temp.height = height;
  temp.getContext('2d')?.putImageData(overlay, 0, 0);
  ctx.drawImage(temp, 0, 0);
  temp.width = 0;
  temp.height = 0;
}

type PromptFinderAttempt =
  | { readonly ok: true; readonly mask: Uint8Array }
  | { readonly ok: false; readonly reason: 'not-allowed' | 'offline' | 'download-failed' | 'fallback' };

/**
 * Tries Ask's on-device object finder (SAM 2.1). Respects the existing consent gate:
 * - If cached or already allowed (`promptObjectModelAllowed`), loads/encodes with visible progress and Cancel.
 * - If not cached and not yet allowed, returns `not-allowed` without starting any network download so the
 *   dialog can offer `ObjectModelAsk` while falling back to the local worker finder.
 */
async function tryPromptFinder(
  photo: LoadedPhoto,
  xNorm: number,
  yNorm: number,
  signal: AbortSignal,
  callbacks: {
    readonly onUsed: () => void;
    readonly onProgress: (progress: { readonly loaded: number; readonly total: number }, cancel: () => void) => void;
  },
): Promise<PromptFinderAttempt> {
  if (typeof navigator === 'undefined' || !('gpu' in navigator) || typeof Worker === 'undefined') {
    return { ok: false, reason: 'fallback' };
  }
  try {
    const [{ selectAskObject }, { promptMaskTouchesBackground }] = await Promise.all([
      import('@/ui/canvas/segmentation-lazy/askObjectSelector'),
      import('@/lib/segmentation/sam2MaskSelection'),
    ]);
    if (signal.aborted) return { ok: false, reason: 'fallback' };
    callbacks.onUsed();

    const { width, height, data } = photo.preview;
    const result = await selectAskObject({
      sampleKey: `add-from-photo:${photo.key}`,
      read: { width, height, data },
      docWidth: width,
      docHeight: height,
      points: [{ x: xNorm * width, y: yNorm * height }],
      mode: 'click',
      signal,
      onProgress: (progress, cancel) => {
        if (!signal.aborted) callbacks.onProgress(progress, cancel);
      },
    });
    if (signal.aborted) return { ok: false, reason: 'fallback' };
    if (!result.ok) {
      if (result.reason === 'not-allowed') return { ok: false, reason: 'not-allowed' };
      if (result.reason === 'offline') {
        return { ok: false, reason: globalThis.navigator?.onLine === false ? 'offline' : 'download-failed' };
      }
      if (result.reason === 'download-failed') return { ok: false, reason: 'download-failed' };
      return { ok: false, reason: 'fallback' };
    }
    if (promptMaskTouchesBackground(result.mask, width, height)) {
      return { ok: false, reason: 'fallback' };
    }
    return {
      ok: true,
      mask: Uint8Array.from(result.mask, (v) => Math.round(Math.min(1, Math.max(0, v)) * 255)),
    };
  } catch {
    return { ok: false, reason: 'fallback' };
  }
}

export function AddFromPhotoDialog({ onOpenChange, open }: { readonly onOpenChange: (open: boolean) => void; readonly open: boolean }) {
  const actions = useCanvasActions();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const workAbortRef = useRef<AbortController | null>(null);
  const promptFinderUsedRef = useRef(false);

  const [photo, setPhoto] = useState<LoadedPhoto | null>(null);
  const [mask, setMask] = useState<Uint8Array | null>(null);
  const [groundShadow, setGroundShadow] = useState(true);
  const [loadingPhoto, setLoadingPhoto] = useState(false);
  const [picking, setPicking] = useState(false);
  const [adding, setAdding] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [finderAsk, setFinderAsk] = useState<FinderAskStage | null>(null);
  const [finderDeclined, setFinderDeclined] = useState(false);
  const [finderProgress, setFinderProgress] = useState<FinderProgressState | null>(null);
  const [lastClick, setLastClick] = useState<PendingClick | null>(null);

  const storeTabs = useDocumentTabsStore((state) => state.tabs);
  const storeActiveTabId = useDocumentTabsStore((state) => state.activeTabId);
  const activeDocId = useEditorStore((state) => state.document?.id ?? null);
  const openTabs = useMemo(
    () => (open ? filterOtherOpenTabs(storeTabs, storeActiveTabId, activeDocId) : []),
    [activeDocId, open, storeActiveTabId, storeTabs],
  );

  const cancelInFlight = useCallback(() => {
    workAbortRef.current?.abort();
    workAbortRef.current = null;
  }, []);

  const releasePromptFinder = useCallback(() => {
    if (!promptFinderUsedRef.current) return;
    promptFinderUsedRef.current = false;
    void import('@/ui/canvas/segmentation-lazy/promptSegmentationClient')
      .then(({ promptSegmentationClient }) => promptSegmentationClient().release())
      .catch(() => undefined);
  }, []);

  // Reset all dialog state, release full/preview buffers, and abort any worker tasks when closing.
  useEffect(() => {
    if (!open) {
      cancelInFlight();
      setPhoto((prev) => {
        if (prev) {
          prev.previewCanvas.width = 0;
          prev.previewCanvas.height = 0;
        }
        return null;
      });
      setMask(null);
      setGroundShadow(true);
      setLoadingPhoto(false);
      setPicking(false);
      setAdding(false);
      setStatusMessage(null);
      setErrorMessage(null);
      setDragOver(false);
      setFinderAsk(null);
      setFinderProgress(null);
      setLastClick(null);
      if (canvasRef.current) {
        canvasRef.current.width = 0;
        canvasRef.current.height = 0;
      }
      releasePromptFinder();
      disposeAddFromPhotoWorker();
    }
  }, [cancelInFlight, open, releasePromptFinder]);

  useEffect(() => () => {
    cancelInFlight();
    releasePromptFinder();
    disposeAddFromPhotoWorker();
  }, [cancelInFlight, releasePromptFinder]);

  // Repaint the preview stage whenever photo or mask changes.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !photo) return;
    paintPreviewCanvas(canvas, photo, mask, readDoorColor());
  }, [mask, photo]);

  const hasMask = useMemo(() => {
    if (!mask) return false;
    for (let i = 0; i < mask.length; i += 1) if (mask[i]! >= 128) return true;
    return false;
  }, [mask]);

  const loadFromFile = useCallback(async (file: File) => {
    cancelInFlight();
    releasePromptFinder();
    const controller = new AbortController();
    workAbortRef.current = controller;
    setLoadingPhoto(true);
    setErrorMessage(null);
    setFinderAsk(null);
    setFinderProgress(null);
    setLastClick(null);
    setStatusMessage(COPY.readingPhoto);
    try {
      const maxTex = useEditorStore.getState().resourceBridge?.maxTextureSize ?? 8192;
      const loaded = await decodeFilePreviewOnly(file, maxTex, controller.signal);
      if (controller.signal.aborted) return;
      setPhoto((prev) => {
        if (prev) {
          prev.previewCanvas.width = 0;
          prev.previewCanvas.height = 0;
        }
        return loaded;
      });
      setMask(null);
      setStatusMessage(null);
    } catch (error) {
      if (!controller.signal.aborted && !(error instanceof DOMException && error.name === 'AbortError')) {
        setErrorMessage(COPY.readingFileFailed);
      }
    } finally {
      if (workAbortRef.current === controller) workAbortRef.current = null;
      setLoadingPhoto(false);
      setStatusMessage((current) => (current === COPY.readingPhoto ? null : current));
    }
  }, [cancelInFlight, releasePromptFinder]);

  const loadFromOpenTab = useCallback(async (tab: OpenTabChoice) => {
    const liveTab = useDocumentTabsStore.getState().tabs.find((candidate) => candidate.id === tab.id);
    const tabDoc = liveTab?.session?.document ?? null;
    if (!tabDoc || (!actions?.drawPhotoPart && !actions?.photoLayouts)) {
      setErrorMessage(COPY.readingTabFailed);
      return;
    }
    cancelInFlight();
    releasePromptFinder();
    const controller = new AbortController();
    workAbortRef.current = controller;
    setLoadingPhoto(true);
    setErrorMessage(null);
    setFinderAsk(null);
    setFinderProgress(null);
    setLastClick(null);
    setStatusMessage(COPY.readingPhoto);
    try {
      const maxTex = useEditorStore.getState().resourceBridge?.maxTextureSize ?? 8192;
      const limit = Math.max(1024, Math.min(maxTex, 8192));
      const fullScale = Math.min(1, limit / Math.max(1, tabDoc.width, tabDoc.height));
      const fullWidth = Math.max(1, Math.round(tabDoc.width * fullScale));
      const fullHeight = Math.max(1, Math.round(tabDoc.height * fullScale));

      if (actions.drawPhotoPart) {
        // Read only a <= 960 px GPU composite preview directly (no PNG round-trip, no 24 MP full readback on open).
        const maxEdge = Math.max(tabDoc.width, tabDoc.height);
        const scale = maxEdge > 1920 ? Math.min(0.49, PREVIEW_MAX_EDGE / maxEdge) : 1;
        const part = await actions.drawPhotoPart(
          tabDoc,
          { x: 0, y: 0, w: tabDoc.width, h: tabDoc.height },
          scale,
          () => !controller.signal.aborted,
        );
        if (controller.signal.aborted) return;
        if (!part) {
          setErrorMessage(COPY.readingTabFailed);
          return;
        }
        const { preview, previewCanvas } = downsampleRgbaToPreview(part.picture, PREVIEW_MAX_EDGE);
        const loaded: LoadedPhoto = {
          key: createId('add-photo'),
          name: stripExtension(tab.name),
          fullWidth,
          fullHeight,
          preview,
          previewCanvas,
          source: { kind: 'tab', tabId: tab.id, docId: tabDoc.id },
        };
        setPhoto((prev) => {
          if (prev) {
            prev.previewCanvas.width = 0;
            prev.previewCanvas.height = 0;
          }
          return loaded;
        });
        setMask(null);
        setStatusMessage(null);
        return;
      }

      // Fallback if `drawPhotoPart` is absent in a test environment.
      const result = await raceWithAbort(actions.photoLayouts!.readPhotos([tab.id]), controller.signal);
      if (controller.signal.aborted) return;
      const file = result.files[0];
      if (!file) {
        setErrorMessage(COPY.readingTabFailed);
        return;
      }
      const loaded = await decodeFilePreviewOnly(file, maxTex, controller.signal);
      if (controller.signal.aborted) return;
      setPhoto({ ...loaded, name: stripExtension(tab.name) });
      setMask(null);
      setStatusMessage(null);
    } catch (error) {
      if (!controller.signal.aborted && !(error instanceof DOMException && error.name === 'AbortError')) {
        setErrorMessage(COPY.readingTabFailed);
      }
    } finally {
      if (workAbortRef.current === controller) workAbortRef.current = null;
      setLoadingPhoto(false);
      setStatusMessage((current) => (current === COPY.readingPhoto ? null : current));
    }
  }, [actions, cancelInFlight, releasePromptFinder]);

  const runPickAt = useCallback(async (
    targetPhoto: LoadedPhoto,
    xNorm: number,
    yNorm: number,
    mode: 'replace' | 'add' | 'subtract',
    baseMask: Uint8Array | null,
    allowPromptModel: boolean,
  ) => {
    cancelInFlight();
    const controller = new AbortController();
    workAbortRef.current = controller;
    setPicking(true);
    setErrorMessage(null);
    setLastClick({ xNorm, yNorm, mode });

    const slowTimer = window.setTimeout(() => {
      if (!controller.signal.aborted) {
        setStatusMessage((current) => current ?? COPY.finding);
      }
    }, 180);

    try {
      let modelCandidate: Uint8Array | null = null;
      if (allowPromptModel) {
        const attempt = await tryPromptFinder(targetPhoto, xNorm, yNorm, controller.signal, {
          onUsed: () => { promptFinderUsedRef.current = true; },
          onProgress: (progress, cancelDownload) => {
            if (controller.signal.aborted) return;
            if (progress.total > 0 && progress.loaded < progress.total) {
              setFinderAsk(null);
              setFinderProgress({
                loaded: progress.loaded,
                total: progress.total,
                cancel: () => {
                  cancelDownload();
                  setFinderProgress(null);
                  setFinderDeclined(true);
                  void import('@/ui/automation/agentRun/creative/partner/area/askAreaFinderQuestion')
                    .then((m) => m.declineAskAreaFinder())
                    .catch(() => undefined);
                },
              });
            } else {
              setFinderProgress(null);
              setStatusMessage(COPY.finderLoading);
            }
          },
        });
        setFinderProgress(null);
        if (controller.signal.aborted) return;
        if (attempt.ok) {
          modelCandidate = attempt.mask;
          setFinderAsk(null);
        } else if (attempt.reason === 'not-allowed') {
          setFinderAsk('ask');
        } else if (attempt.reason === 'offline') {
          setFinderAsk('offline');
        } else if (attempt.reason === 'download-failed') {
          setFinderAsk('failed');
        }
      }

      const reply = await runAddFromPhotoPick(
        {
          photo: targetPhoto.preview,
          xNorm,
          yNorm,
          mode,
          currentMask: baseMask,
          modelCandidate,
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (reply.mask && reply.changed) {
        setMask(reply.mask);
        setStatusMessage(null);
      } else if (!baseMask && !reply.mask) {
        setStatusMessage(COPY.nothingFound);
      } else {
        setStatusMessage(null);
      }
    } catch (error) {
      if (!controller.signal.aborted && !(error instanceof DOMException && error.name === 'AbortError')) {
        setErrorMessage(COPY.nothingFound);
      }
    } finally {
      window.clearTimeout(slowTimer);
      setFinderProgress(null);
      if (workAbortRef.current === controller) workAbortRef.current = null;
      setPicking(false);
    }
  }, [cancelInFlight]);

  const handleStagePointerDown = useCallback((event: PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0 || !photo || adding || loadingPhoto) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return;
    const xNorm = Math.min(0.999, Math.max(0, (event.clientX - rect.left) / rect.width));
    const yNorm = Math.min(0.999, Math.max(0, (event.clientY - rect.top) / rect.height));

    const subtract = event.altKey;
    if (subtract && !hasMask) return;
    const mode = subtract ? 'subtract' : hasMask ? 'add' : 'replace';
    void runPickAt(photo, xNorm, yNorm, mode, mask, !finderDeclined);
  }, [adding, finderDeclined, hasMask, loadingPhoto, mask, photo, runPickAt]);

  const handleFinderDownload = useCallback(() => {
    setFinderDeclined(false);
    setFinderAsk(null);
    void Promise.all([
      import('@/ui/canvas/segmentation-lazy/askObjectSelector'),
      import('@/ui/automation/agentRun/creative/partner/area/askAreaFinderQuestion'),
    ]).then(([{ resumeAskObjectSelector }, { allowAskAreaFinder }]) => {
      resumeAskObjectSelector();
      allowAskAreaFinder();
      if (photo && lastClick) {
        void runPickAt(photo, lastClick.xNorm, lastClick.yNorm, lastClick.mode === 'subtract' ? 'subtract' : 'replace', lastClick.mode === 'subtract' ? mask : null, true);
      }
    }).catch(() => undefined);
  }, [lastClick, mask, photo, runPickAt]);

  const handleFinderNotNow = useCallback(() => {
    setFinderDeclined(true);
    setFinderAsk(null);
    void import('@/ui/automation/agentRun/creative/partner/area/askAreaFinderQuestion')
      .then((m) => m.declineAskAreaFinder())
      .catch(() => undefined);
  }, []);

  const finderAskModel = useMemo<ObjectModelAskModel | null>(() => {
    if (!finderAsk) return null;
    return {
      state: finderAsk === 'ask' ? 'ask' : 'failed',
      offline: finderAsk === 'offline',
      megabytes: PROMPT_MODEL_MEGABYTES,
      progress: null,
      goesOn: false,
      ready: false,
      failures: 0,
      cancellable: false,
      download: handleFinderDownload,
      withdraw: handleFinderNotNow,
    };
  }, [finderAsk, handleFinderDownload, handleFinderNotNow]);

  const handleAdd = useCallback(async () => {
    if (!photo || !mask || !hasMask || adding) return;
    const store = useEditorStore.getState();
    const destDoc = store.document;
    const bridge = store.resourceBridge;
    if (!destDoc || !bridge) {
      setErrorMessage(COPY.addFailed);
      return;
    }
    const blocked = fullResolutionBlockReason(destDoc.id);
    if (blocked) {
      setErrorMessage(blocked);
      return;
    }

    cancelInFlight();
    const controller = new AbortController();
    workAbortRef.current = controller;
    setAdding(true);
    setErrorMessage(null);
    setStatusMessage(COPY.adding);

    try {
      const maxTex = bridge.maxTextureSize ?? 8192;
      let prepareSource:
        | { readonly kind: 'file'; readonly file: File; readonly maxTextureSize: number }
        | { readonly kind: 'rgba'; readonly width: number; readonly height: number; readonly data: Uint8Array; readonly maxTextureSize: number };
      let transferSourceRgba = false;

      if (photo.source.kind === 'file') {
        prepareSource = { kind: 'file', file: photo.source.file, maxTextureSize: maxTex };
      } else {
        setStatusMessage(COPY.readingFullPhoto);
        const tabSource = photo.source;
        const liveTab = useDocumentTabsStore.getState().tabs.find(
          (candidate) => candidate.id === tabSource.tabId || candidate.session?.document?.id === tabSource.docId,
        );
        const tabDoc = liveTab?.session?.document ?? null;
        if (!tabDoc) {
          setErrorMessage(COPY.readingTabFailed);
          return;
        }
        await raceWithAbort(awaitPendingFullResolutionUpgrade(tabDoc.id), controller.signal);
        if (controller.signal.aborted) return;

        if (actions?.drawPhotoPart) {
          const limit = Math.max(1024, Math.min(maxTex, 8192));
          const maxEdge = Math.max(tabDoc.width, tabDoc.height);
          const scale = maxEdge > limit && limit / maxEdge < 0.5 ? Math.min(0.49, limit / maxEdge) : 1;
          const part = await actions.drawPhotoPart(
            tabDoc,
            { x: 0, y: 0, w: tabDoc.width, h: tabDoc.height },
            scale,
            () => !controller.signal.aborted,
          );
          if (controller.signal.aborted) return;
          if (!part) {
            setErrorMessage(COPY.readingTabFailed);
            return;
          }
          prepareSource = {
            kind: 'rgba',
            width: part.picture.width,
            height: part.picture.height,
            data: part.picture.data,
            maxTextureSize: maxTex,
          };
          transferSourceRgba = true;
        } else if (actions?.photoLayouts) {
          const result = await raceWithAbort(actions.photoLayouts.readPhotos([tabSource.tabId]), controller.signal);
          if (controller.signal.aborted) return;
          const file = result.files[0];
          if (!file) {
            setErrorMessage(COPY.readingTabFailed);
            return;
          }
          prepareSource = { kind: 'file', file, maxTextureSize: maxTex };
        } else {
          setErrorMessage(COPY.readingTabFailed);
          return;
        }
      }

      const destSample = bridge.captureCompositeSampleAsync
        ? await bridge.captureCompositeSampleAsync(DESTINATION_SAMPLE_EDGE, controller.signal)
        : bridge.captureCompositeSample(DESTINATION_SAMPLE_EDGE);
      if (controller.signal.aborted) return;
      if (!destSample) {
        setErrorMessage(COPY.addFailed);
        return;
      }

      const prepared = await runAddFromPhotoPrepare(
        {
          source: prepareSource,
          sourcePreview: photo.preview,
          previewMask: mask,
          destinationSample: destSample,
          destinationSize: { w: destDoc.width, h: destDoc.height },
          lutTitle: matchColorLutTitle(destDoc.name || 'Scene light'),
          transferSourceRgba,
          transferDestination: true,
        },
        controller.signal,
        (stage) => {
          if (!controller.signal.aborted) setStatusMessage(stage);
        },
      );
      if (controller.signal.aborted) return;

      const lightAsset = await createLutAsset(createId(PLACED_LIGHT_LUT_ID), prepared.light.cube);
      if (controller.signal.aborted) return;

      // Verify the destination photo did not change while preparing in the worker.
      const liveStore = useEditorStore.getState();
      if (liveStore.document !== destDoc) {
        setErrorMessage(COPY.addFailed);
        return;
      }

      let shadowPlan: { content: import('@/model/VectorContent').VectorContent; blur: number; opacity: number } | null = null;
      if (groundShadow) {
        const tempLayer = {
          ...createRasterLayer({ name: photo.name, width: prepared.fullWidth, height: prepared.fullHeight }),
          offset: { x: prepared.geometry.offset.x, y: prepared.geometry.offset.y },
          size: { w: prepared.geometry.size.w, h: prepared.geometry.size.h },
          sourceSize: { w: prepared.fullWidth, h: prepared.fullHeight },
        };
        const measured = buildPlacedGroundShadow(
          tempLayer,
          prepared.shadowMask,
          { w: destDoc.width, h: destDoc.height },
          prepared.sceneBrightness,
        );
        if (measured) shadowPlan = measured;
      }

      const added = liveStore.addFromAnotherPhoto({
        source: destDoc,
        layerName: photo.name,
        width: prepared.fullWidth,
        height: prepared.fullHeight,
        pixels: prepared.pixels,
        mask: prepared.maskFloat,
        offset: prepared.geometry.offset,
        size: prepared.geometry.size,
        lightAsset,
        lightOpacity: prepared.light.defaultStrength,
        blurSourcePx: prepared.optics.blurSourcePx,
        grain: prepared.optics.grainIntensity > 0
          ? {
              intensity: prepared.optics.grainIntensity,
              size: prepared.optics.grainSizeSourcePx,
              monochrome: prepared.optics.grainMonochrome,
            }
          : null,
        shadow: shadowPlan,
      });

      if (!added) {
        setErrorMessage(COPY.addFailed);
        return;
      }

      // Immediately show Transform handles so the person can move, turn, and size right away.
      useEditorStore.getState().setActiveTool('transform');
      const { activeElement } = window.document;
      if (!activeElement?.matches('input, textarea, [contenteditable="true"]')) {
        window.document.getElementById('canvas-workspace')?.focus({ preventScroll: true });
      }
      actions?.showToast(COPY.addedToast(photo.name), 'success');
      onOpenChange(false);
    } catch (error) {
      if (!controller.signal.aborted && !(error instanceof DOMException && error.name === 'AbortError')) {
        setErrorMessage(error instanceof Error && error.message ? error.message : COPY.addFailed);
      }
    } finally {
      if (workAbortRef.current === controller) workAbortRef.current = null;
      setAdding(false);
    }
  }, [actions, adding, cancelInFlight, groundShadow, hasMask, mask, onOpenChange, photo]);

  const handleDrop = useCallback((event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragOver(false);
    const file = Array.from(event.dataTransfer.files).find((candidate) => candidate.type.startsWith('image/') || /\.(avif|heic|heif|hif|tif|tiff)$/i.test(candidate.name));
    if (file) void loadFromFile(file);
  }, [loadFromFile]);

  const handleClose = useCallback((nextOpen: boolean) => {
    if (!nextOpen) cancelInFlight();
    onOpenChange(nextOpen);
  }, [cancelInFlight, onOpenChange]);

  const subtitle = photo
    ? `${photo.name} · ${dimensionText(photo.fullWidth, photo.fullHeight)}`
    : COPY.subtitleEmpty;

  const isBusy = loadingPhoto || picking || adding;

  return (
    <Dialog
      footer={
        <>
          <button
            className={DIALOG_CANCEL_BUTTON_CLASS}
            onClick={() => handleClose(false)}
            type="button"
          >
            {COPY.cancel}
          </button>
          <button
            className={DIALOG_SUBMIT_BUTTON_CLASS}
            data-add-from-photo-submit="true"
            disabled={!photo || !hasMask || adding || loadingPhoto}
            onClick={() => void handleAdd()}
            type="button"
          >
            {adding ? COPY.adding : COPY.add}
          </button>
        </>
      }
      icon={ImagePlus}
      onOpenChange={handleClose}
      open={open}
      subtitle={subtitle}
      surfaceWidthClass={WIDTH_CLASS}
      title={COPY.title}
      tone="tool"
    >
      <input
        accept={PHOTO_ACCEPT}
        className="sr-only"
        data-add-from-photo-input="true"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void loadFromFile(file);
        }}
        ref={fileInputRef}
        type="file"
      />

      {!photo ? (
        <div className="space-y-4">
          <div
            className={
              'flex min-h-[220px] flex-col items-center justify-center gap-3 rounded-floating border border-dashed px-6 py-8 text-center transition-colors duration-150 '
              + (dragOver ? 'border-accent bg-accent-surface' : 'border-hairline bg-control-fill')
            }
            onDragLeave={() => setDragOver(false)}
            onDragOver={(event) => { event.preventDefault(); setDragOver(true); }}
            onDrop={handleDrop}
          >
            <Upload aria-hidden="true" className="h-6 w-6 text-secondary" strokeWidth={1.75} />
            <div className="space-y-1">
              <button
                className="btn focus-ring mo-press h-8 rounded bg-button-fill px-3.5 text-[12px] font-medium text-primary hover:bg-button-fill-hover"
                disabled={loadingPhoto}
                onClick={() => fileInputRef.current?.click()}
                type="button"
              >
                {COPY.chooseFromDisk}
              </button>
              <p className="text-[12px] text-secondary">{COPY.dropHint}</p>
            </div>
            {loadingPhoto && (
              <div className="flex items-center gap-2 pt-1 text-[12px] text-secondary" role="status">
                <BusyMark progress={null} size={14} />
                <span>{statusMessage ?? COPY.readingPhoto}</span>
              </div>
            )}
          </div>

          {openTabs.length > 0 && (
            <div className="space-y-2">
              <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.openPhotosHeading}</div>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {openTabs.map((tab) => (
                  <button
                    className="focus-ring mo-press group flex flex-col overflow-hidden rounded-floating border border-hairline bg-control-fill text-left transition-colors duration-150 hover:border-control-edge hover:bg-control-fill-hover"
                    data-add-from-photo-tab={tab.id}
                    disabled={loadingPhoto}
                    key={tab.id}
                    onClick={() => void loadFromOpenTab(tab)}
                    type="button"
                  >
                    <span className="flex aspect-[4/3] w-full items-center justify-center overflow-hidden bg-panel">
                      {tab.previewUrl ? (
                        <img alt="" className="h-full w-full object-cover" draggable={false} src={tab.previewUrl} />
                      ) : (
                        <ImagePlus aria-hidden="true" className="h-5 w-5 text-muted" />
                      )}
                    </span>
                    <span className="truncate px-2 py-1.5 text-[11px] font-medium text-primary">{tab.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {errorMessage && (
            <p className="rounded-floating bg-warn-surface px-3 py-2 text-[12px] text-primary" role="status">
              {errorMessage}
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                className="btn focus-ring mo-press inline-flex h-7 items-center gap-1.5 rounded bg-control-fill px-2.5 text-[12px] text-secondary hover:bg-control-fill-hover hover:text-primary"
                disabled={adding}
                onClick={() => {
                  cancelInFlight();
                  releasePromptFinder();
                  photo.previewCanvas.width = 0;
                  photo.previewCanvas.height = 0;
                  setPhoto(null);
                  setMask(null);
                  setFinderAsk(null);
                  setFinderProgress(null);
                  setLastClick(null);
                  setStatusMessage(null);
                  setErrorMessage(null);
                }}
                type="button"
              >
                <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
                {COPY.changePhoto}
              </button>
              {hasMask && (
                <button
                  className="btn focus-ring mo-press inline-flex h-7 items-center gap-1.5 rounded bg-control-fill px-2.5 text-[12px] text-secondary hover:bg-control-fill-hover hover:text-primary"
                  disabled={adding || picking}
                  onClick={() => {
                    cancelInFlight();
                    setMask(null);
                    setLastClick(null);
                    setStatusMessage(null);
                    setErrorMessage(null);
                  }}
                  type="button"
                >
                  <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
                  {COPY.clearSelection}
                </button>
              )}
            </div>

            <div className="flex items-center" title={COPY.groundShadowHint}>
              <Switch
                checked={groundShadow}
                data-add-from-photo-shadow="true"
                disabled={adding}
                label={COPY.groundShadow}
                onChange={(event) => setGroundShadow(event.target.checked)}
              />
            </div>
          </div>

          <div
            className="relative flex max-h-[min(54vh,460px)] min-h-[260px] w-full items-center justify-center overflow-hidden rounded-floating border border-hairline bg-panel"
            onDragOver={(event) => event.preventDefault()}
            onDrop={handleDrop}
          >
            <canvas
              aria-label={COPY.clickToSelect}
              className="block max-h-[min(54vh,460px)] max-w-full cursor-crosshair select-none object-contain"
              data-add-from-photo-stage="true"
              onPointerDown={(event) => handleStagePointerDown(event)}
              ref={canvasRef}
            />
          </div>

          <div className="flex min-h-[22px] items-center justify-between gap-3 text-[12px]">
            <div className="flex min-w-0 items-center gap-2 text-secondary" role="status">
              {isBusy && !finderProgress && <BusyMark progress={null} size={14} />}
              <span className="truncate">
                {errorMessage ?? statusMessage ?? (hasMask ? COPY.refineHint() : COPY.clickToSelect)}
              </span>
            </div>
            <span className="shrink-0 text-[11px] text-muted">{COPY.groundShadowHint}</span>
          </div>

          {finderProgress ? (
            <div className="flex items-center justify-between gap-3 rounded-floating border border-hairline bg-control-fill px-3 py-1.5 text-[12px] text-primary">
              <div className="flex min-w-0 items-center gap-2" role="status">
                <BusyMark
                  progress={finderProgress.total > 0 ? finderProgress.loaded / finderProgress.total : null}
                  size={14}
                />
                <span className="truncate tabular-nums">
                  {COPY.finderDownloading(
                    finderProgress.total > 0 ? Math.floor((100 * finderProgress.loaded) / finderProgress.total) : 0,
                  )}
                </span>
              </div>
              <button
                className="focus-ring mo-press shrink-0 rounded px-2 py-0.5 text-[11px] text-secondary hover:bg-control-fill-hover hover:text-primary"
                onClick={finderProgress.cancel}
                type="button"
              >
                {COPY.cancel}
              </button>
            </div>
          ) : finderAskModel ? (
            <div className="rounded-floating border border-hairline bg-control-fill px-3 py-1.5">
              <SeparateSuspense>
                <ObjectModelAskLazy
                  ask={finderAskModel}
                  onNotNow={handleFinderNotNow}
                  question={COPY.finderAsk}
                  quiet
                />
              </SeparateSuspense>
            </div>
          ) : null}
        </div>
      )}
    </Dialog>
  );
}
