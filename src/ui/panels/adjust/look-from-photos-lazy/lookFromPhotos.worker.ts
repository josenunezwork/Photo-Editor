import { measureLookSample } from '@/lib/effect/lookFromPhotos/lookSampleMeasure';
import type { LookSampleProfile, LookSampleRaster } from '@/lib/effect/lookFromPhotos/lookSampleTypes';

const ANALYSIS_MAX_DIM = 256;
const THUMB_SIZE = 80;
const GRAIN_PATCH_SIZE = 64;
const GRAIN_GRID = 3;

export interface MeasureSampleWorkerItem {
  readonly id: string;
  readonly name: string;
  readonly file: Blob;
}

export interface MeasureSamplesWorkerRequest {
  readonly kind: 'measure-samples';
  readonly items: readonly MeasureSampleWorkerItem[];
}

export type MeasureSamplesWorkerResponse =
  | { readonly kind: 'progress'; readonly completed: number; readonly total: number }
  | {
      readonly kind: 'done';
      readonly results: readonly {
        readonly id: string;
        readonly name: string;
        readonly profile: LookSampleProfile | null;
        readonly thumbBlob: Blob | null;
        readonly error?: string;
      }[];
    };

async function encodeThumbnailBlob(source: OffscreenCanvas, srcW: number, srcH: number): Promise<Blob | null> {
  if (typeof source.convertToBlob !== 'function') return null;
  try {
    const thumb = new OffscreenCanvas(THUMB_SIZE, THUMB_SIZE);
    const tctx = thumb.getContext('2d');
    if (!tctx) return null;
    tctx.imageSmoothingEnabled = true;
    tctx.imageSmoothingQuality = 'high';
    const side = Math.max(1, Math.min(srcW, srcH));
    const sx = Math.floor((srcW - side) * 0.5);
    const sy = Math.floor((srcH - side) * 0.5);
    tctx.drawImage(source, sx, sy, side, side, 0, 0, THUMB_SIZE, THUMB_SIZE);
    try {
      return await thumb.convertToBlob({ type: 'image/jpeg', quality: 0.82 });
    } catch {
      return await thumb.convertToBlob({ type: 'image/png' });
    }
  } catch {
    return null;
  }
}

async function decodeAndMeasureBlob(blob: Blob): Promise<{ profile: LookSampleProfile; thumbBlob: Blob | null }> {
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') {
    throw new Error('Off-thread image decoding is unavailable.');
  }
  const bitmap = await createImageBitmap(blob);
  try {
    const srcW = bitmap.width;
    const srcH = bitmap.height;
    if (srcW < 1 || srcH < 1) throw new Error('Empty image.');

    const scale = Math.min(1, ANALYSIS_MAX_DIM / Math.max(srcW, srcH));
    const outW = Math.max(1, Math.round(srcW * scale));
    const outH = Math.max(1, Math.round(srcH * scale));

    const canvas = new OffscreenCanvas(outW, outH);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('No 2D canvas context in worker.');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, outW, outH);
    const analysisData = ctx.getImageData(0, 0, outW, outH).data;
    const raster: LookSampleRaster = { width: outW, height: outH, data: analysisData };

    // Extract small deterministic native-resolution crops for accurate film-grain measurement
    // without allocating a full 24 MP RGBA buffer.
    const grainPatches: LookSampleRaster[] = [];
    if (Math.max(srcW, srcH) <= 320) {
      grainPatches.push(raster);
    } else {
      const pw = Math.min(GRAIN_PATCH_SIZE, srcW);
      const ph = Math.min(GRAIN_PATCH_SIZE, srcH);
      const patchCanvas = new OffscreenCanvas(pw, ph);
      const patchCtx = patchCanvas.getContext('2d', { willReadFrequently: true });
      if (patchCtx) {
        patchCtx.imageSmoothingEnabled = false;
        for (let gy = 0; gy < GRAIN_GRID; gy += 1) {
          const cy = Math.floor(((gy + 0.5) / GRAIN_GRID) * (srcH - ph));
          for (let gx = 0; gx < GRAIN_GRID; gx += 1) {
            const cx = Math.floor(((gx + 0.5) / GRAIN_GRID) * (srcW - pw));
            patchCtx.clearRect(0, 0, pw, ph);
            patchCtx.drawImage(bitmap, cx, cy, pw, ph, 0, 0, pw, ph);
            const pData = patchCtx.getImageData(0, 0, pw, ph).data;
            grainPatches.push({ width: pw, height: ph, data: new Uint8Array(pData.buffer.slice(0)) });
          }
        }
      }
    }

    const [profile, thumbBlob] = await Promise.all([
      Promise.resolve(measureLookSample(raster, grainPatches)),
      encodeThumbnailBlob(canvas, outW, outH),
    ]);
    return { profile, thumbBlob };
  } finally {
    bitmap.close();
  }
}

self.onmessage = async (event: MessageEvent<MeasureSamplesWorkerRequest>) => {
  const request = event.data;
  if (request.kind !== 'measure-samples') return;
  const total = request.items.length;
  const results: Extract<MeasureSamplesWorkerResponse, { kind: 'done' }>['results'][number][] = [];
  for (let i = 0; i < total; i += 1) {
    const item = request.items[i]!;
    try {
      const { profile, thumbBlob } = await decodeAndMeasureBlob(item.file);
      results.push({ id: item.id, name: item.name, profile, thumbBlob });
    } catch (error) {
      results.push({
        id: item.id,
        name: item.name,
        profile: null,
        thumbBlob: null,
        error: error instanceof Error ? error.message : 'Could not read this photo.',
      });
    }
    const progress: MeasureSamplesWorkerResponse = { kind: 'progress', completed: i + 1, total };
    self.postMessage(progress);
  }
  const done: MeasureSamplesWorkerResponse = { kind: 'done', results };
  self.postMessage(done);
};
