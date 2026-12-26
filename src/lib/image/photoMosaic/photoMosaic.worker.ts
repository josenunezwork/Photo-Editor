/// <reference lib="webworker" />

import {
  analyzeSourceThumbnail, applyPhotographicTileTint, buildMosaicGrid, computeCoverCropRect,
  decodeResizedBitmap, extractTargetTileDescriptors, insetHexPixelVertices, insetTilePixelBox,
  matchMosaicTiles, MOSAIC_GAP_FILL, tileShapeAspect, type MosaicTileShape,
} from './photoMosaicCore';
import { StreamingRgbPngWriter } from './photoMosaicPrint';
import type { AnalyzedPhotoResult, MosaicWorkerReq, MosaicWorkerRes } from './photoMosaicWorkerClient';

const SHAPES: readonly MosaicTileShape[] = ['square', '3:2', 'hexagon'];
const bitmapCache = new Map<string, { bitmap: ImageBitmap; width: number; height: number }>();
let pngWriter: StreamingRgbPngWriter | null = null;
let pngChunks: Uint8Array<ArrayBuffer>[] = [];

function trimCache(pinned?: ReadonlySet<string>): void {
  for (const key of bitmapCache.keys()) {
    if (bitmapCache.size <= 128) break;
    if (pinned?.has(key)) continue;
    const evicted = bitmapCache.get(key);
    bitmapCache.delete(key);
    try { evicted?.bitmap.close(); } catch { /* closed */ }
  }
}

function drainPng(): { buffers: ArrayBuffer[]; transfer: Transferable[] } {
  const buffers = pngChunks.map((c) => (c.byteOffset === 0 && c.byteLength === c.buffer.byteLength ? c.buffer : c.buffer.slice(c.byteOffset, c.byteOffset + c.byteLength)));
  pngChunks = [];
  return { buffers, transfer: buffers.slice() };
}

async function renderStrip(req: Extract<MosaicWorkerReq, { kind: 'render-strip' }>) {
  const canvas = new OffscreenCanvas(req.outputWidth, req.stripHeight);
  const ctx = canvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
  const tileCanvas = new OffscreenCanvas(64, 64);
  const tileCtx = tileCanvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
  if (!ctx || !tileCtx) throw new Error('Could not draw the mosaic.');

  ctx.fillStyle = MOSAIC_GAP_FILL;
  ctx.fillRect(0, 0, req.outputWidth, req.stripHeight);
  const aspect = tileShapeAspect(req.shape), pinned = new Set(req.tiles.map((t) => t.photoId));

  try {
    for (const spec of req.tiles) {
      const isHex = req.shape === 'hexagon';
      const box = insetTilePixelBox(spec.cell, req.outputWidth, req.outputHeight, req.gapRatio);
      const rawY0 = spec.cell.y * req.outputHeight, rawY1 = rawY0 + spec.cell.h * req.outputHeight;
      if (isHex ? (rawY1 + 2 <= req.stripY || rawY0 - 2 >= req.stripY + req.stripHeight) : (box.y + box.h <= req.stripY || box.y >= req.stripY + req.stripHeight)) continue;
      const tileW = isHex ? Math.max(1, Math.ceil(spec.cell.w * req.outputWidth) + 2) : box.w;
      const tileH = isHex ? Math.max(1, Math.ceil(spec.cell.h * req.outputHeight) + 2) : box.h;

      let cached = bitmapCache.get(spec.photoId);
      if (cached) { bitmapCache.delete(spec.photoId); bitmapCache.set(spec.photoId, cached); }
      else if (spec.blob) {
        try {
          const decoded = await decodeResizedBitmap(spec.blob, Math.max(128, Math.min(1024, Math.ceil(Math.max(tileW, tileH) * 1.5))));
          cached = { bitmap: decoded.bitmap, width: decoded.bitmap.width, height: decoded.bitmap.height };
          bitmapCache.set(spec.photoId, cached); trimCache(pinned);
        } catch { cached = undefined; }
      }
      if (!cached) continue;

      const crop = computeCoverCropRect(cached.width, cached.height, aspect, spec.cropX, spec.cropY);
      tileCanvas.width = tileW; tileCanvas.height = tileH;
      tileCtx.imageSmoothingEnabled = true; tileCtx.imageSmoothingQuality = 'high';
      tileCtx.drawImage(cached.bitmap, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, tileW, tileH);
      if (req.tintStrength > 0.001) {
        const img = tileCtx.getImageData(0, 0, tileW, tileH);
        applyPhotographicTileTint(img.data, tileW, tileH, spec.target3x3Rgb, req.tintStrength);
        tileCtx.putImageData(img, 0, 0);
      }

      ctx.save();
      if (isHex) {
        const verts = insetHexPixelVertices(spec.cell, req.outputWidth, req.outputHeight, req.gapRatio);
        if (verts.length === 6) {
          ctx.beginPath(); ctx.moveTo(verts[0]!.x, verts[0]!.y - req.stripY);
          for (let v = 1; v < 6; v += 1) ctx.lineTo(verts[v]!.x, verts[v]!.y - req.stripY);
          ctx.closePath(); ctx.clip();
        }
        ctx.drawImage(tileCanvas, spec.cell.x * req.outputWidth - 1, rawY0 - req.stripY - 1, spec.cell.w * req.outputWidth + 2, spec.cell.h * req.outputHeight + 2);
      } else {
        ctx.drawImage(tileCanvas, box.x, box.y - req.stripY, box.w, box.h);
      }
      ctx.restore();
    }
  } finally { trimCache(); }
  return { canvas, ctx };
}

self.onmessage = async ({ data: req }: MessageEvent<MosaicWorkerReq>) => {
  try {
    if (req.kind === 'analyze-batch') {
      const ac = new OffscreenCanvas(96, 96), actx = ac.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
      const tc = new OffscreenCanvas(72, 72), tctx = tc.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
      if (!actx || !tctx) throw new Error('Could not read photos.');
      const photos: AnalyzedPhotoResult[] = [], transfer: Transferable[] = [];
      let skipped = 0;
      for (let i = 0; i < req.items.length; i += 1) {
        const item = req.items[i]!;
        let bmp: ImageBitmap | null = null;
        try {
          const dec = await decodeResizedBitmap(item.blob, 96, 'medium');
          bmp = dec.bitmap;
          const aS = Math.min(1, 96 / Math.max(dec.width, dec.height)), aW = Math.max(4, Math.round(dec.width * aS)), aH = Math.max(4, Math.round(dec.height * aS));
          ac.width = aW; ac.height = aH; actx.drawImage(bmp, 0, 0, aW, aH);
          const aPx = actx.getImageData(0, 0, aW, aH).data;
          const aBytes = new Uint8Array(aPx.buffer, aPx.byteOffset, aPx.byteLength);
          const byShape = Object.fromEntries(SHAPES.map((sh) => [sh, analyzeSourceThumbnail(aBytes, aW, aH, 4, sh)])) as AnalyzedPhotoResult['byShape'];
          const tS = Math.min(1, 72 / Math.max(dec.width, dec.height)), tW = Math.max(4, Math.round(dec.width * tS)), tH = Math.max(4, Math.round(dec.height * tS));
          tc.width = tW; tc.height = tH; tctx.drawImage(bmp, 0, 0, tW, tH);
          const thumb = new Uint8Array(tctx.getImageData(0, 0, tW, tH).data);
          transfer.push(thumb.buffer);
          photos.push({ index: item.index, photoId: item.photoId, name: item.name, width: dec.width, height: dec.height, thumbWidth: tW, thumbHeight: tH, thumbRgba: thumb.buffer, byShape });
        } catch { skipped += 1; }
        finally { try { bmp?.close(); } catch { /* closed */ } }
        if ((i + 1) % 10 === 0 || i + 1 === req.items.length) {
          self.postMessage({ kind: 'analyze-progress', requestId: req.requestId, completed: i + 1, total: req.items.length } satisfies MosaicWorkerRes);
        }
      }
      self.postMessage({ kind: 'analyze-result', requestId: req.requestId, photos, skipped } satisfies MosaicWorkerRes, transfer);
    } else if (req.kind === 'match-plan') {
      const { cells, columns, rows } = buildMosaicGrid(req.targetWidth, req.targetHeight, req.shape, req.columns);
      const targetTiles = extractTargetTileDescriptors(new Uint8Array(req.targetAnalysisRgba), req.targetAnalysisWidth, req.targetAnalysisHeight, cells, req.shape);
      const plan = matchMosaicTiles(req.targetWidth, req.targetHeight, req.shape, columns, rows, req.gapRatio, targetTiles, req.photos, { manualOverrides: new Map(req.manualOverrides) });
      self.postMessage({ kind: 'match-result', requestId: req.requestId, plan } satisfies MosaicWorkerRes);
    } else if (req.kind === 'png-begin') {
      pngChunks = [];
      pngWriter = new StreamingRgbPngWriter({ width: req.width, height: req.height, dpi: req.dpi, onChunk: (c) => { pngChunks.push(c); } });
      await pngWriter.init();
      const { buffers, transfer } = drainPng();
      self.postMessage({ kind: 'strip-result', requestId: req.requestId, pngChunks: buffers, totalBytesWritten: pngWriter.totalBytesWritten } satisfies MosaicWorkerRes, transfer);
    } else if (req.kind === 'render-strip') {
      const { canvas, ctx } = await renderStrip(req);
      const cachedPhotoIds = Array.from(bitmapCache.keys());
      if (req.mode === 'jpeg') {
        const jpeg = await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 })).arrayBuffer();
        self.postMessage({ kind: 'strip-result', requestId: req.requestId, jpeg, cachedPhotoIds } satisfies MosaicWorkerRes, [jpeg]);
      } else {
        if (!pngWriter) throw new Error('Streaming PNG not started.');
        const px = ctx.getImageData(0, 0, req.outputWidth, req.stripHeight).data;
        await pngWriter.pushRgbaStrip(new Uint8Array(px.buffer, px.byteOffset, px.byteLength), req.stripHeight);
        const { buffers, transfer } = drainPng();
        self.postMessage({ kind: 'strip-result', requestId: req.requestId, pngChunks: buffers, totalBytesWritten: pngWriter.totalBytesWritten, cachedPhotoIds } satisfies MosaicWorkerRes, transfer);
      }
    } else if (req.kind === 'png-finish') {
      if (!pngWriter) throw new Error('Streaming PNG not started.');
      try {
        await pngWriter.finish();
        const { buffers, transfer } = drainPng();
        self.postMessage({ kind: 'strip-result', requestId: req.requestId, pngChunks: buffers, totalBytesWritten: pngWriter.totalBytesWritten } satisfies MosaicWorkerRes, transfer);
      } finally { pngWriter = null; pngChunks = []; }
    } else if (req.kind === 'clear-cache') {
      for (const e of bitmapCache.values()) { try { e.bitmap.close(); } catch { /* closed */ } }
      bitmapCache.clear(); pngWriter = null; pngChunks = [];
      self.postMessage({ kind: 'ok', requestId: req.requestId } satisfies MosaicWorkerRes);
    }
  } catch (error) {
    self.postMessage({ kind: 'error', requestId: req.requestId, message: error instanceof Error ? error.message : 'Photo Mosaic could not finish.' } satisfies MosaicWorkerRes);
  }
};
