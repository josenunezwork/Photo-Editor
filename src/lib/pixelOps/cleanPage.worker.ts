/// <reference lib="webworker" />

import {
  analyzePageTone,
  cleanWarpedPage,
  detectPageMode,
  estimatePageIllumination,
  type CleanPageMode,
  type PageIlluminationField,
  type PageToneProfile,
} from './pageClean';
import {
  detectPageCorners,
  downsampleRgba,
  estimatePageShape,
  warpPagePerspective,
  type PageCorners,
  type PageShapePreset,
} from './pageGeometry';
import type { CleanPageWorkerRequest, CleanPageWorkerResponse } from './cleanPageProtocol';
import type { RgbaImage } from './rgbaImage';

/**
 * Dedicated background worker for Image ▸ Repair & Detail ▸ Clean Up a Page….
 *
 * Keeps source pages resident off the main thread so dragging corners updates previews in tens of milliseconds,
 * 100% zoom renders true native-resolution viewport crops, and full-resolution 12–24 MP cleaning and PDF JPEG
 * encoding never stall the window and abort cleanly on worker termination.
 */

const PREVIEW_SRC_MAX_EDGE = 1100;
const PREVIEW_OUT_MAX_EDGE = 960;

interface CachedPreviewStats {
  readonly key: string;
  readonly illum: PageIlluminationField;
  readonly tone: PageToneProfile;
}

interface StoredPage {
  readonly full: RgbaImage;
  readonly previewSrc: RgbaImage;
  previewStats?: CachedPreviewStats;
}

const pages = new Map<string, StoredPage>();

const workerScope = self as unknown as DedicatedWorkerGlobalScope;

function reply(message: CleanPageWorkerResponse, transfer: Transferable[] = []): void {
  workerScope.postMessage(message, transfer);
}

function sendProgress(requestId: number, fraction: number, step: string): void {
  reply({ kind: 'progress', requestId, fraction: Math.max(0, Math.min(1, fraction)), step });
}

function ownedBuffer(data: Uint8ClampedArray): ArrayBuffer {
  if (data.buffer instanceof ArrayBuffer && data.byteOffset === 0 && data.byteLength === data.buffer.byteLength) {
    return data.buffer;
  }
  return data.slice().buffer;
}

function geometryKey(corners: PageCorners, shapePreset: PageShapePreset): string {
  return `${shapePreset}:${corners.map((p) => `${p.x.toFixed(4)},${p.y.toFixed(4)}`).join(';')}`;
}

async function decodeFileToRgba(file: File): Promise<RgbaImage> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const width = bitmap.width;
    const height = bitmap.height;
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
    if (!ctx) throw new Error('Could not read the photo.');
    ctx.drawImage(bitmap, 0, 0, width, height);
    const imageData = ctx.getImageData(0, 0, width, height);
    return { width, height, data: imageData.data };
  } finally {
    bitmap.close();
  }
}

function previewDimensions(shapeW: number, shapeH: number): { readonly width: number; readonly height: number } {
  const scale = Math.min(1, PREVIEW_OUT_MAX_EDGE / Math.max(shapeW, shapeH));
  return {
    width: Math.max(16, Math.round(shapeW * scale)),
    height: Math.max(16, Math.round(shapeH * scale)),
  };
}

/**
 * Samples ~45,000 sharp pixels directly from `stored.full` (never box-averaged through `previewSrc`) so tone
 * thresholds and automatic mode choice stay identical across preview, 100% zoom crops, Keep, and PDF export,
 * even on 12–24 MP documents with sub-pixel 7-point writing.
 */
function sampleSharpFullPage(
  full: RgbaImage,
  corners: PageCorners,
  shapeW: number,
  shapeH: number,
): RgbaImage {
  const maxSampleEdge = 260;
  const scale = Math.min(1, maxSampleEdge / Math.max(shapeW, shapeH));
  const sw = Math.max(16, Math.round(shapeW * scale));
  const sh = Math.max(16, Math.round(shapeH * scale));
  return warpPagePerspective(full, corners, sw, sh);
}

function handleLoadedImage(
  requestId: number,
  pageId: string,
  full: RgbaImage,
  maxEdge: number | undefined,
): void {
  sendProgress(requestId, 0.2, 'Finding page corners…');
  const previewSrc = downsampleRgba(full, PREVIEW_SRC_MAX_EDGE);
  const stored: StoredPage = { full, previewSrc };
  pages.set(pageId, stored);

  const detected = detectPageCorners(previewSrc);
  const shape = estimatePageShape(detected.corners, full.width, full.height, 'auto', maxEdge ?? 8192);
  sendProgress(requestId, 0.58, 'Flattening page…');

  const pDim = previewDimensions(shape.width, shape.height);
  const warped = warpPagePerspective(previewSrc, detected.corners, pDim.width, pDim.height);
  sendProgress(requestId, 0.78, 'Cleaning paper…');

  const illum = estimatePageIllumination(warped);
  const sharpSample = sampleSharpFullPage(full, detected.corners, shape.width, shape.height);
  const tone = analyzePageTone(sharpSample, illum);
  stored.previewStats = { key: geometryKey(detected.corners, 'auto'), illum, tone };
  const suggestedMode = detectPageMode(sharpSample, illum);
  const cleaned = cleanWarpedPage(warped, suggestedMode, illum, undefined, {
    x: 0,
    y: 0,
    fullWidth: warped.width,
    fullHeight: warped.height,
    tone,
  });

  // `previewSrc` stays resident in `pages`, so copy only it; `cleaned` is freshly allocated and transferred directly.
  const srcCopy = previewSrc.data.slice();
  const outBuf = ownedBuffer(cleaned.data);
  reply(
    {
      kind: 'page-loaded',
      requestId,
      pageId,
      srcWidth: full.width,
      srcHeight: full.height,
      previewSrcWidth: previewSrc.width,
      previewSrcHeight: previewSrc.height,
      previewSrcRgba: srcCopy.buffer,
      corners: detected.corners,
      found: detected.found,
      shape,
      suggestedMode,
      previewOutWidth: cleaned.width,
      previewOutHeight: cleaned.height,
      previewOutRgba: outBuf,
    },
    [srcCopy.buffer, outBuf],
  );
}

function ensurePreviewStats(
  stored: StoredPage,
  corners: PageCorners,
  shapePreset: PageShapePreset,
  shapeW: number,
  shapeH: number,
): CachedPreviewStats {
  const key = geometryKey(corners, shapePreset);
  if (stored.previewStats && stored.previewStats.key === key) return stored.previewStats;
  const pDim = previewDimensions(shapeW, shapeH);
  const warped = warpPagePerspective(stored.previewSrc, corners, pDim.width, pDim.height);
  const illum = estimatePageIllumination(warped);
  const sharpSample = sampleSharpFullPage(stored.full, corners, shapeW, shapeH);
  const tone = analyzePageTone(sharpSample, illum);
  const stats: CachedPreviewStats = { key, illum, tone };
  stored.previewStats = stats;
  return stats;
}

function renderFullCleaned(
  requestId: number,
  stored: StoredPage,
  corners: PageCorners,
  shapePreset: PageShapePreset,
  mode: CleanPageMode,
  maxEdge: number | undefined,
  progressSpan: number,
): { readonly shape: ReturnType<typeof estimatePageShape>; readonly cleaned: RgbaImage } {
  const shape = estimatePageShape(corners, stored.full.width, stored.full.height, shapePreset, maxEdge ?? 8192);
  const warpSpan = progressSpan * 0.48;
  const cleanSpan = progressSpan * 0.48;
  sendProgress(requestId, 0.04, 'Flattening page…');
  const warped = warpPagePerspective(stored.full, corners, shape.width, shape.height, (f) => {
    sendProgress(requestId, 0.04 + f * warpSpan, 'Flattening page…');
  });
  sendProgress(requestId, 0.04 + warpSpan, mode === 'photo' ? 'Finishing page…' : 'Cleaning paper…');
  const cleaned = cleanWarpedPage(warped, mode, undefined, (f) => {
    sendProgress(requestId, 0.04 + warpSpan + f * cleanSpan, mode === 'photo' ? 'Finishing page…' : 'Cleaning paper…');
  });
  return { shape, cleaned };
}

function renderForPage(
  requestId: number,
  pageId: string,
  corners: PageCorners,
  shapePreset: PageShapePreset,
  mode: CleanPageMode,
  fullRes: boolean,
  maxEdge: number | undefined,
): void {
  const stored = pages.get(pageId);
  if (!stored) {
    reply({ kind: 'error', requestId, message: 'This page is no longer loaded.' });
    return;
  }

  if (!fullRes) {
    const shape = estimatePageShape(corners, stored.full.width, stored.full.height, shapePreset, maxEdge ?? 8192);
    const pDim = previewDimensions(shape.width, shape.height);
    const warped = warpPagePerspective(stored.previewSrc, corners, pDim.width, pDim.height);
    const key = geometryKey(corners, shapePreset);
    let stats = stored.previewStats?.key === key ? stored.previewStats : undefined;
    if (!stats && mode !== 'photo') {
      const illum = estimatePageIllumination(warped);
      const sharpSample = sampleSharpFullPage(stored.full, corners, shape.width, shape.height);
      stats = { key, illum, tone: analyzePageTone(sharpSample, illum) };
      stored.previewStats = stats;
    }
    const cleaned = mode === 'photo' || !stats
      ? cleanWarpedPage(warped, mode)
      : cleanWarpedPage(warped, mode, stats.illum, undefined, {
          x: 0,
          y: 0,
          fullWidth: warped.width,
          fullHeight: warped.height,
          tone: stats.tone,
        });
    const buf = ownedBuffer(cleaned.data);
    reply(
      {
        kind: 'preview-rendered',
        requestId,
        pageId,
        shape,
        width: cleaned.width,
        height: cleaned.height,
        rgba: buf,
      },
      [buf],
    );
    return;
  }

  const { shape, cleaned } = renderFullCleaned(requestId, stored, corners, shapePreset, mode, maxEdge, 0.94);
  const buf = ownedBuffer(cleaned.data);
  reply(
    {
      kind: 'full-rendered',
      requestId,
      pageId,
      shape,
      width: cleaned.width,
      height: cleaned.height,
      rgba: buf,
    },
    [buf],
  );
}

function renderCropForPage(
  req: Extract<CleanPageWorkerRequest, { kind: 'render-crop' }>,
): void {
  const stored = pages.get(req.pageId);
  if (!stored) {
    reply({ kind: 'error', requestId: req.requestId, message: 'This page is no longer loaded.' });
    return;
  }
  const shape = estimatePageShape(req.corners, stored.full.width, stored.full.height, req.shapePreset, req.maxEdge ?? 8192);
  const rx = Math.max(0, Math.min(shape.width - 1, Math.floor(req.cropX)));
  const ry = Math.max(0, Math.min(shape.height - 1, Math.floor(req.cropY)));
  const rw = Math.max(1, Math.min(shape.width - rx, Math.round(req.cropWidth)));
  const rh = Math.max(1, Math.min(shape.height - ry, Math.round(req.cropHeight)));

  const warped = warpPagePerspective(stored.full, req.corners, shape.width, shape.height, undefined, {
    x: rx,
    y: ry,
    width: rw,
    height: rh,
  });
  let cleaned: RgbaImage;
  if (req.mode === 'photo') {
    cleaned = warped;
  } else {
    const stats = ensurePreviewStats(stored, req.corners, req.shapePreset, shape.width, shape.height);
    cleaned = cleanWarpedPage(warped, req.mode, stats.illum, undefined, {
      x: rx,
      y: ry,
      fullWidth: shape.width,
      fullHeight: shape.height,
      tone: stats.tone,
    });
  }
  const buf = ownedBuffer(cleaned.data);
  reply(
    {
      kind: 'crop-rendered',
      requestId: req.requestId,
      pageId: req.pageId,
      shape,
      cropX: rx,
      cropY: ry,
      width: cleaned.width,
      height: cleaned.height,
      rgba: buf,
    },
    [buf],
  );
}

async function encodeImageAsJpegBytes(image: RgbaImage): Promise<ArrayBuffer | null> {
  if (typeof OffscreenCanvas === 'undefined') return null;
  try {
    const canvas = new OffscreenCanvas(image.width, image.height);
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
    if (!ctx) return null;
    ctx.putImageData(
      new ImageData(
        new Uint8ClampedArray(image.data.buffer as ArrayBuffer, image.data.byteOffset, image.data.byteLength),
        image.width,
        image.height,
      ),
      0,
      0,
    );
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
    const buf = await blob.arrayBuffer();
    const head = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
    if (buf.byteLength > 4 && head[0] === 0xff && head[1] === 0xd8) return buf;
  } catch {
    // Fall back to transferring RGBA when JPEG encoding is unavailable.
  }
  return null;
}

async function renderPdfPage(
  req: Extract<CleanPageWorkerRequest, { kind: 'render-pdf-page' }>,
): Promise<void> {
  const stored = pages.get(req.pageId);
  if (!stored) {
    reply({ kind: 'error', requestId: req.requestId, message: 'This page is no longer loaded.' });
    return;
  }
  const { cleaned } = renderFullCleaned(req.requestId, stored, req.corners, req.shapePreset, req.mode, req.maxEdge, 0.84);
  sendProgress(req.requestId, 0.88, 'Compressing page…');
  const jpegBuf = await encodeImageAsJpegBytes(cleaned);
  if (jpegBuf) {
    reply(
      {
        kind: 'pdf-page-rendered',
        requestId: req.requestId,
        pageId: req.pageId,
        width: cleaned.width,
        height: cleaned.height,
        format: 'jpeg',
        bytes: jpegBuf,
      },
      [jpegBuf],
    );
    return;
  }
  const rgbaBuf = ownedBuffer(cleaned.data);
  reply(
    {
      kind: 'pdf-page-rendered',
      requestId: req.requestId,
      pageId: req.pageId,
      width: cleaned.width,
      height: cleaned.height,
      format: 'rgba',
      bytes: rgbaBuf,
    },
    [rgbaBuf],
  );
}

workerScope.onmessage = (event: MessageEvent<CleanPageWorkerRequest>) => {
  const req = event.data;
  void (async () => {
    try {
      if (req.kind === 'load-rgba') {
        const data = new Uint8ClampedArray(req.rgba);
        handleLoadedImage(req.requestId, req.pageId, { width: req.width, height: req.height, data }, req.maxEdge);
      } else if (req.kind === 'load-file') {
        sendProgress(req.requestId, 0.08, 'Reading photo…');
        const full = await decodeFileToRgba(req.file);
        handleLoadedImage(req.requestId, req.pageId, full, req.maxEdge);
      } else if (req.kind === 'render-preview') {
        renderForPage(req.requestId, req.pageId, req.corners, req.shapePreset, req.mode, false, req.maxEdge);
      } else if (req.kind === 'render-crop') {
        renderCropForPage(req);
      } else if (req.kind === 'render-full') {
        renderForPage(req.requestId, req.pageId, req.corners, req.shapePreset, req.mode, true, req.maxEdge);
      } else if (req.kind === 'render-pdf-page') {
        await renderPdfPage(req);
      } else if (req.kind === 'drop-page') {
        pages.delete(req.pageId);
        reply({ kind: 'page-dropped', requestId: req.requestId, pageId: req.pageId });
      }
    } catch (error) {
      const message = error instanceof Error && error.message ? error.message : 'Could not clean up this page.';
      reply({ kind: 'error', requestId: req.requestId, message });
    }
  })();
};
