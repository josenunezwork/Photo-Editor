/// <reference lib="webworker" />
/**
 * Dedicated Web Worker for Photo Mosaic:
 * 1. Off-thread target picture decoding + transparent-logo auto-matting (no main-thread 24 MP stall).
 * 2. Header-probed parallel photo decoding + smart saliency crop + 3×3 OKLab descriptors (all 3 shapes).
 * 3. Constrained 3×3 OKLab matching with 5-tile spacing and guaranteed full photo coverage.
 * 4. Bounded-memory strip-by-strip rendering and off-thread streaming PNG compression (up to 20,000 px).
 */

import { analyzeSourceThumbnail, extractTargetTileDescriptors } from './photoMosaicAnalysis';
import { decodeResizedImageBitmap } from './photoMosaicDecode';
import {
  buildMosaicGrid,
  computeCoverCropRect,
  insetHexPixelVertices,
  insetTilePixelBox,
  tileShapeAspect,
} from './photoMosaicGeometry';
import { matchMosaicTiles } from './photoMosaicMatch';
import { StreamingRgbPngWriter } from './photoMosaicStreamingPng';
import { applyPhotographicTileTint } from './photoMosaicTint';
import { mosaicGapRgb, type MosaicGapColor, type MosaicTileShape } from './photoMosaicTypes';
import type {
  AnalyzedPhotoResult,
  PhotoMosaicWorkerRequest,
  PhotoMosaicWorkerResponse,
  WorkerStripTileSpec,
} from './photoMosaicWorkerProtocol';

const ANALYSIS_MAX_EDGE = 96;
const THUMB_MAX_EDGE = 72;
const SHAPES: readonly MosaicTileShape[] = ['square', '3:2', 'hexagon'];
/** Maximum high-res decoded tile bitmaps retained between strips in this worker. */
const MAX_CACHED_BITMAPS = 128;

interface CachedBitmap {
  readonly bitmap: ImageBitmap;
  readonly width: number;
  readonly height: number;
}

const bitmapCache = new Map<string, CachedBitmap>();
let activePngWriter: StreamingRgbPngWriter | null = null;
let pendingPngChunks: Uint8Array<ArrayBuffer>[] = [];

function clearBitmapCache(): void {
  for (const entry of bitmapCache.values()) {
    try { entry.bitmap.close(); } catch { /* Already closed. */ }
  }
  bitmapCache.clear();
  activePngWriter = null;
  pendingPngChunks = [];
}

function trimBitmapCache(pinnedIds?: ReadonlySet<string>): void {
  if (bitmapCache.size <= MAX_CACHED_BITMAPS) return;
  for (const key of bitmapCache.keys()) {
    if (bitmapCache.size <= MAX_CACHED_BITMAPS) break;
    if (pinnedIds?.has(key)) continue;
    const evicted = bitmapCache.get(key);
    bitmapCache.delete(key);
    if (evicted) {
      try { evicted.bitmap.close(); } catch { /* Already closed. */ }
    }
  }
}

async function getDecodedTileBitmap(
  photoId: string,
  blob: Blob | null,
  targetTileEdge: number,
  pinnedIds: ReadonlySet<string>,
): Promise<CachedBitmap | null> {
  const cached = bitmapCache.get(photoId);
  if (cached) {
    // Refresh LRU order.
    bitmapCache.delete(photoId);
    bitmapCache.set(photoId, cached);
    return cached;
  }
  if (!blob) return null;

  let bitmap: ImageBitmap;
  try {
    // Decode capped to a sensible multiple of the rendered tile size via header-probed resize so 24 MP stays light.
    const cap = Math.max(128, Math.min(1024, Math.ceil(targetTileEdge * 1.5)));
    const decoded = await decodeResizedImageBitmap(blob, cap);
    bitmap = decoded.bitmap;
  } catch {
    return null;
  }

  const entry: CachedBitmap = { bitmap, width: bitmap.width, height: bitmap.height };
  bitmapCache.set(photoId, entry);
  // Evict only entries NOT needed by the current strip so a cached photo sent with `blob: null` is never lost mid-strip.
  trimBitmapCache(pinnedIds);
  return entry;
}

async function handleDecodeTarget(
  request: Extract<PhotoMosaicWorkerRequest, { kind: 'decode-target' }>,
): Promise<void> {
  const decoded = await decodeResizedImageBitmap(request.blob, request.maxEdge);
  try {
    const width = Math.max(1, decoded.naturalWidth);
    const height = Math.max(1, decoded.naturalHeight);
    const scale = Math.min(1, request.maxEdge / Math.max(width, height));
    const analysisWidth = Math.max(16, Math.round(width * scale));
    const analysisHeight = Math.max(16, Math.round(height * scale));

    const canvas = new OffscreenCanvas(analysisWidth, analysisHeight);
    const ctx = canvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
    if (!ctx) throw new Error('Could not prepare the main picture.');
    ctx.clearRect(0, 0, analysisWidth, analysisHeight);
    ctx.drawImage(decoded.bitmap, 0, 0, analysisWidth, analysisHeight);
    const raw = ctx.getImageData(0, 0, analysisWidth, analysisHeight).data;

    // Detect transparent regions (e.g. a PNG logo) and place a high-contrast neutral matte behind them.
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
    const previewBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });

    self.postMessage({
      kind: 'target-decoded',
      requestId: request.requestId,
      width,
      height,
      analysisWidth,
      analysisHeight,
      analysisRgba: analysisRgba.buffer,
      previewBlob,
    } satisfies PhotoMosaicWorkerResponse, [analysisRgba.buffer]);
  } finally {
    try { decoded.bitmap.close(); } catch { /* Already closed. */ }
  }
}

async function handleAnalyzeBatch(
  request: Extract<PhotoMosaicWorkerRequest, { kind: 'analyze-batch' }>,
): Promise<void> {
  const results: AnalyzedPhotoResult[] = [];
  const transferables: Transferable[] = [];
  let skipped = 0;

  const analysisCanvas = new OffscreenCanvas(ANALYSIS_MAX_EDGE, ANALYSIS_MAX_EDGE);
  const analysisCtx = analysisCanvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
  const thumbCanvas = new OffscreenCanvas(THUMB_MAX_EDGE, THUMB_MAX_EDGE);
  const thumbCtx = thumbCanvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });

  if (!analysisCtx || !thumbCtx) {
    self.postMessage({
      kind: 'error',
      requestId: request.requestId,
      message: 'Browser canvas context is unavailable inside the Photo Mosaic worker.',
    } satisfies PhotoMosaicWorkerResponse);
    return;
  }

  const total = request.items.length;
  for (let i = 0; i < total; i += 1) {
    const item = request.items[i]!;
    let bmp: ImageBitmap | null = null;
    try {
      // Probe header first so 24 MP photos decode directly to <= 96 px without a 96 MB full raster spike.
      const decoded = await decodeResizedImageBitmap(item.blob, ANALYSIS_MAX_EDGE, 'medium');
      bmp = decoded.bitmap;
      const natW = Math.max(1, decoded.naturalWidth);
      const natH = Math.max(1, decoded.naturalHeight);

      const aScale = Math.min(1, ANALYSIS_MAX_EDGE / Math.max(natW, natH));
      const aW = Math.max(4, Math.round(natW * aScale));
      const aH = Math.max(4, Math.round(natH * aScale));
      if (analysisCanvas.width !== aW) analysisCanvas.width = aW;
      if (analysisCanvas.height !== aH) analysisCanvas.height = aH;
      analysisCtx.clearRect(0, 0, aW, aH);
      analysisCtx.drawImage(bmp, 0, 0, aW, aH);
      const aPixels = analysisCtx.getImageData(0, 0, aW, aH).data;
      const aBytes = new Uint8Array(aPixels.buffer, aPixels.byteOffset, aPixels.byteLength);

      const byShape = {} as Record<MosaicTileShape, { readonly cropX: number; readonly cropY: number; readonly oklab3x3: Float32Array }>;
      for (const shape of SHAPES) {
        byShape[shape] = analyzeSourceThumbnail(aBytes, aW, aH, 4, shape);
      }

      // Produce compact preview thumbnail RGBA for instant overview rendering.
      const tScale = Math.min(1, THUMB_MAX_EDGE / Math.max(natW, natH));
      const tW = Math.max(4, Math.round(natW * tScale));
      const tH = Math.max(4, Math.round(natH * tScale));
      if (thumbCanvas.width !== tW) thumbCanvas.width = tW;
      if (thumbCanvas.height !== tH) thumbCanvas.height = tH;
      thumbCtx.clearRect(0, 0, tW, tH);
      thumbCtx.drawImage(bmp, 0, 0, tW, tH);
      const tPixels = thumbCtx.getImageData(0, 0, tW, tH).data;
      const thumbCopy = new Uint8Array(tPixels.byteLength);
      thumbCopy.set(tPixels);
      transferables.push(thumbCopy.buffer);

      results.push({
        index: item.index,
        photoId: item.photoId,
        name: item.name,
        width: natW,
        height: natH,
        thumbWidth: tW,
        thumbHeight: tH,
        thumbRgba: thumbCopy.buffer,
        byShape,
      });
    } catch {
      skipped += 1;
    } finally {
      if (bmp) {
        try { bmp.close(); } catch { /* Already closed. */ }
      }
    }

    if ((i + 1) % 10 === 0 || i + 1 === total) {
      self.postMessage({
        kind: 'analyze-progress',
        requestId: request.requestId,
        completed: i + 1,
        total,
      } satisfies PhotoMosaicWorkerResponse);
    }
  }

  self.postMessage({
    kind: 'analyze-result',
    requestId: request.requestId,
    photos: results,
    skipped,
  } satisfies PhotoMosaicWorkerResponse, transferables);
}

function handleMatchPlan(request: Extract<PhotoMosaicWorkerRequest, { kind: 'match-plan' }>): void {
  const { cells, columns, rows } = buildMosaicGrid(
    request.targetWidth,
    request.targetHeight,
    request.shape,
    request.columns,
  );
  const targetBytes = new Uint8Array(request.targetAnalysisRgba);
  const targetTiles = extractTargetTileDescriptors(
    targetBytes,
    request.targetAnalysisWidth,
    request.targetAnalysisHeight,
    cells,
    request.shape,
  );
  const manualOverrides = new Map<number, number>(request.manualOverrides);
  const plan = matchMosaicTiles(
    request.targetWidth,
    request.targetHeight,
    request.shape,
    columns,
    rows,
    request.gapRatio,
    targetTiles,
    request.photos,
    { manualOverrides },
  );

  const targetOklab3x3 = plan.targetTiles.map((t) => t.oklab3x3);
  const targetSrgb3x3 = plan.targetTiles.map((t) => t.srgb3x3);
  const targetDetailWeights = new Float32Array(plan.targetTiles.length);
  for (let i = 0; i < plan.targetTiles.length; i += 1) {
    targetDetailWeights[i] = plan.targetTiles[i]!.detailWeight;
  }

  self.postMessage({
    kind: 'match-result',
    requestId: request.requestId,
    columns: plan.columns,
    rows: plan.rows,
    cells: plan.cells,
    targetOklab3x3,
    targetSrgb3x3,
    targetDetailWeights,
    assignments: plan.assignments,
    usedUniqueCount: plan.usedUniqueCount,
    minSamePhotoDistance: plan.minSamePhotoDistance,
  } satisfies PhotoMosaicWorkerResponse);
}

/** Shared strip renderer used by RGBA, JPEG PDF band, and off-thread streaming PNG output. */
async function renderStripToCanvas(params: {
  readonly outputWidth: number;
  readonly outputHeight: number;
  readonly stripY: number;
  readonly stripHeight: number;
  readonly shape: MosaicTileShape;
  readonly gapRatio: number;
  readonly gapColor: MosaicGapColor;
  readonly tintStrength: number;
  readonly tiles: readonly WorkerStripTileSpec[];
}): Promise<{ readonly canvas: OffscreenCanvas; readonly ctx: OffscreenCanvasRenderingContext2D }> {
  const {
    outputWidth, outputHeight, stripY, stripHeight, shape, gapRatio, gapColor, tintStrength, tiles,
  } = params;

  const stripCanvas = new OffscreenCanvas(outputWidth, stripHeight);
  const stripCtx = stripCanvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
  if (!stripCtx) {
    throw new Error('Could not create strip canvas inside the Photo Mosaic worker.');
  }

  const [gr, gg, gb] = mosaicGapRgb(gapColor);
  stripCtx.fillStyle = `rgb(${gr.toString()}, ${gg.toString()}, ${gb.toString()})`;
  stripCtx.fillRect(0, 0, outputWidth, stripHeight);

  const tileCanvas = new OffscreenCanvas(64, 64);
  const tileCtx = tileCanvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
  if (!tileCtx) {
    throw new Error('Could not create tile scratch canvas inside the Photo Mosaic worker.');
  }

  const aspect = tileShapeAspect(shape);
  // Pin every photoId needed in this strip so mid-strip decodes never evict a pre-cached tile sent with `blob: null`.
  const pinnedIds = new Set<string>();
  for (let i = 0; i < tiles.length; i += 1) {
    pinnedIds.add(tiles[i]!.photoId);
  }

  try {
    for (let i = 0; i < tiles.length; i += 1) {
      const spec: WorkerStripTileSpec = tiles[i]!;
      const box = insetTilePixelBox(spec.cell, outputWidth, outputHeight, gapRatio);
      const rawY0 = spec.cell.y * outputHeight;
      const rawY1 = rawY0 + spec.cell.h * outputHeight;
      if (rawY1 <= stripY || rawY0 >= stripY + stripHeight) continue;

      const tileW = Math.max(1, Math.ceil(shape === 'hexagon' ? spec.cell.w * outputWidth : box.w));
      const tileH = Math.max(1, Math.ceil(shape === 'hexagon' ? spec.cell.h * outputHeight : box.h));

      const decoded = await getDecodedTileBitmap(spec.photoId, spec.blob, Math.max(tileW, tileH), pinnedIds);
      if (!decoded) continue;

      const crop = computeCoverCropRect(decoded.width, decoded.height, aspect, spec.cropX, spec.cropY);

      if (tileCanvas.width !== tileW) tileCanvas.width = tileW;
      if (tileCanvas.height !== tileH) tileCanvas.height = tileH;
      tileCtx.clearRect(0, 0, tileW, tileH);
      tileCtx.imageSmoothingEnabled = true;
      tileCtx.imageSmoothingQuality = 'high';
      tileCtx.drawImage(decoded.bitmap, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, tileW, tileH);

      if (tintStrength > 0.001) {
        const imgData = tileCtx.getImageData(0, 0, tileW, tileH);
        applyPhotographicTileTint(imgData.data, tileW, tileH, spec.target3x3Rgb, tintStrength);
        tileCtx.putImageData(imgData, 0, 0);
      }

      stripCtx.save();
      if (shape === 'hexagon') {
        const verts = insetHexPixelVertices(spec.cell, outputWidth, outputHeight, gapRatio);
        if (verts.length === 6) {
          stripCtx.beginPath();
          stripCtx.moveTo(verts[0]!.x, verts[0]!.y - stripY);
          for (let v = 1; v < 6; v += 1) {
            stripCtx.lineTo(verts[v]!.x, verts[v]!.y - stripY);
          }
          stripCtx.closePath();
          stripCtx.clip();
        }
        const rawX = spec.cell.x * outputWidth;
        const rawY = spec.cell.y * outputHeight - stripY;
        const rawW = spec.cell.w * outputWidth;
        const rawH = spec.cell.h * outputHeight;
        stripCtx.drawImage(tileCanvas, rawX, rawY, rawW, rawH);
      } else {
        stripCtx.drawImage(tileCanvas, box.x, box.y - stripY, box.w, box.h);
      }
      stripCtx.restore();
    }
  } finally {
    // Trim cache back to MAX_CACHED_BITMAPS before reporting cachedPhotoIds to the caller.
    trimBitmapCache();
  }

  return { canvas: stripCanvas, ctx: stripCtx };
}

async function handleRenderStrip(
  request: Extract<PhotoMosaicWorkerRequest, { kind: 'render-strip' }>,
): Promise<void> {
  const { canvas, ctx } = await renderStripToCanvas(request);
  const cachedPhotoIds = Array.from(bitmapCache.keys());

  if (request.encodeJpegQuality !== null) {
    const jpegBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: request.encodeJpegQuality });
    const jpegBuf = await jpegBlob.arrayBuffer();
    self.postMessage({
      kind: 'strip-result',
      requestId: request.requestId,
      width: request.outputWidth,
      height: request.stripHeight,
      jpeg: jpegBuf,
      cachedPhotoIds,
    } satisfies PhotoMosaicWorkerResponse, [jpegBuf]);
    return;
  }

  const outData = ctx.getImageData(0, 0, request.outputWidth, request.stripHeight).data;
  const rgbaCopy = new Uint8Array(outData.byteLength);
  rgbaCopy.set(outData);
  self.postMessage({
    kind: 'strip-result',
    requestId: request.requestId,
    width: request.outputWidth,
    height: request.stripHeight,
    rgba: rgbaCopy.buffer,
    cachedPhotoIds,
  } satisfies PhotoMosaicWorkerResponse, [rgbaCopy.buffer]);
}

function drainPendingPngChunks(): { readonly buffers: ArrayBuffer[]; readonly transfer: Transferable[] } {
  const buffers: ArrayBuffer[] = [];
  const transfer: Transferable[] = [];
  for (let i = 0; i < pendingPngChunks.length; i += 1) {
    const chunk = pendingPngChunks[i]!;
    const exact = chunk.byteOffset === 0 && chunk.byteLength === chunk.buffer.byteLength
      ? chunk.buffer
      : chunk.buffer.slice(chunk.byteOffset, chunk.byteOffset + chunk.byteLength);
    buffers.push(exact);
    transfer.push(exact);
  }
  pendingPngChunks = [];
  return { buffers, transfer };
}

async function handlePngBegin(
  request: Extract<PhotoMosaicWorkerRequest, { kind: 'png-begin' }>,
): Promise<void> {
  pendingPngChunks = [];
  activePngWriter = new StreamingRgbPngWriter({
    width: request.width,
    height: request.height,
    dpi: request.dpi,
    onChunk: (chunk) => {
      pendingPngChunks.push(chunk);
    },
  });
  await activePngWriter.init();
  const { buffers, transfer } = drainPendingPngChunks();
  self.postMessage({
    kind: 'png-chunks',
    requestId: request.requestId,
    chunks: buffers,
    totalBytesWritten: activePngWriter.totalBytesWritten,
  } satisfies PhotoMosaicWorkerResponse, transfer);
}

async function handleRenderPngStrip(
  request: Extract<PhotoMosaicWorkerRequest, { kind: 'render-png-strip' }>,
): Promise<void> {
  if (!activePngWriter) {
    throw new Error('Streaming PNG session has not been initialized in the worker.');
  }
  const { ctx } = await renderStripToCanvas(request);
  const outData = ctx.getImageData(0, 0, request.outputWidth, request.stripHeight).data;
  const rgba = new Uint8Array(outData.buffer, outData.byteOffset, outData.byteLength);
  await activePngWriter.pushRgbaStrip(rgba, request.stripHeight);

  const { buffers, transfer } = drainPendingPngChunks();
  self.postMessage({
    kind: 'png-chunks',
    requestId: request.requestId,
    chunks: buffers,
    totalBytesWritten: activePngWriter.totalBytesWritten,
    cachedPhotoIds: Array.from(bitmapCache.keys()),
  } satisfies PhotoMosaicWorkerResponse, transfer);
}

async function handlePngFinish(
  request: Extract<PhotoMosaicWorkerRequest, { kind: 'png-finish' }>,
): Promise<void> {
  if (!activePngWriter) {
    throw new Error('Streaming PNG session has not been initialized in the worker.');
  }
  const writer = activePngWriter;
  try {
    await writer.finish();
    const { buffers, transfer } = drainPendingPngChunks();
    self.postMessage({
      kind: 'png-chunks',
      requestId: request.requestId,
      chunks: buffers,
      totalBytesWritten: writer.totalBytesWritten,
    } satisfies PhotoMosaicWorkerResponse, transfer);
  } finally {
    activePngWriter = null;
    pendingPngChunks = [];
  }
}

self.onmessage = async (event: MessageEvent<PhotoMosaicWorkerRequest>) => {
  const request = event.data;
  try {
    if (request.kind === 'decode-target') {
      await handleDecodeTarget(request);
    } else if (request.kind === 'analyze-batch') {
      await handleAnalyzeBatch(request);
    } else if (request.kind === 'match-plan') {
      handleMatchPlan(request);
    } else if (request.kind === 'render-strip') {
      await handleRenderStrip(request);
    } else if (request.kind === 'png-begin') {
      await handlePngBegin(request);
    } else if (request.kind === 'render-png-strip') {
      await handleRenderPngStrip(request);
    } else if (request.kind === 'png-finish') {
      await handlePngFinish(request);
    } else if (request.kind === 'clear-cache') {
      clearBitmapCache();
      self.postMessage({ kind: 'cache-cleared', requestId: request.requestId } satisfies PhotoMosaicWorkerResponse);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Photo Mosaic worker failed.';
    self.postMessage({ kind: 'error', requestId: request.requestId, message } satisfies PhotoMosaicWorkerResponse);
  }
};
