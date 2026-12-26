import { measureLookSample } from '@/lib/effect/lookFromPhotos/lookSampleMeasure';
import type { LookSampleProfile, LookSampleRaster } from '@/lib/effect/lookFromPhotos/lookSampleTypes';

import LookFromPhotosWorker from './lookFromPhotos.worker?worker';
import type { MeasureSampleWorkerItem, MeasureSamplesWorkerRequest, MeasureSamplesWorkerResponse } from './lookFromPhotos.worker';

export interface SampleMeasureOutcome {
  readonly id: string;
  readonly name: string;
  readonly profile: LookSampleProfile | null;
  readonly thumbBlob: Blob | null;
  readonly error?: string;
}

const ANALYSIS_MAX_DIM = 256;
const THUMB_SIZE = 80;
const GRAIN_PATCH_SIZE = 64;
const GRAIN_GRID = 3;

async function encodeCanvasThumbnail(source: HTMLCanvasElement, srcW: number, srcH: number): Promise<Blob | null> {
  const thumb = document.createElement('canvas');
  thumb.width = THUMB_SIZE;
  thumb.height = THUMB_SIZE;
  const tctx = thumb.getContext('2d');
  if (!tctx || typeof thumb.toBlob !== 'function') return null;
  tctx.imageSmoothingEnabled = true;
  tctx.imageSmoothingQuality = 'high';
  const side = Math.max(1, Math.min(srcW, srcH));
  const sx = Math.floor((srcW - side) * 0.5);
  const sy = Math.floor((srcH - side) * 0.5);
  tctx.drawImage(source, sx, sy, side, side, 0, 0, THUMB_SIZE, THUMB_SIZE);
  return await new Promise<Blob | null>((resolve) => {
    thumb.toBlob((out) => resolve(out), 'image/jpeg', 0.82);
  });
}

async function decodeOnMainThread(blob: Blob): Promise<{ profile: LookSampleProfile; thumbBlob: Blob | null }> {
  const url = URL.createObjectURL(blob);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Could not read this photo.'));
      img.src = url;
    });
    const srcW = image.naturalWidth || image.width;
    const srcH = image.naturalHeight || image.height;
    if (srcW < 1 || srcH < 1) throw new Error('Empty image.');

    const scale = Math.min(1, ANALYSIS_MAX_DIM / Math.max(srcW, srcH));
    const outW = Math.max(1, Math.round(srcW * scale));
    const outH = Math.max(1, Math.round(srcH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('No 2D canvas context.');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, 0, 0, outW, outH);
    const raster: LookSampleRaster = { width: outW, height: outH, data: ctx.getImageData(0, 0, outW, outH).data };

    const grainPatches: LookSampleRaster[] = [];
    if (Math.max(srcW, srcH) <= 320) {
      grainPatches.push(raster);
    } else {
      const pw = Math.min(GRAIN_PATCH_SIZE, srcW);
      const ph = Math.min(GRAIN_PATCH_SIZE, srcH);
      const pCanvas = document.createElement('canvas');
      pCanvas.width = pw;
      pCanvas.height = ph;
      const pCtx = pCanvas.getContext('2d', { willReadFrequently: true });
      if (pCtx) {
        pCtx.imageSmoothingEnabled = false;
        for (let gy = 0; gy < GRAIN_GRID; gy += 1) {
          const cy = Math.floor(((gy + 0.5) / GRAIN_GRID) * (srcH - ph));
          for (let gx = 0; gx < GRAIN_GRID; gx += 1) {
            const cx = Math.floor(((gx + 0.5) / GRAIN_GRID) * (srcW - pw));
            pCtx.clearRect(0, 0, pw, ph);
            pCtx.drawImage(image, cx, cy, pw, ph, 0, 0, pw, ph);
            grainPatches.push({ width: pw, height: ph, data: pCtx.getImageData(0, 0, pw, ph).data });
          }
        }
      }
    }

    const [profile, thumbBlob] = await Promise.all([
      Promise.resolve(measureLookSample(raster, grainPatches)),
      encodeCanvasThumbnail(canvas, outW, outH),
    ]);
    return { profile, thumbBlob };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Measures sample photos in a dedicated Web Worker so 24-MP files never stall the UI.
 * Cancelling the AbortSignal terminates the worker immediately and resolves null.
 */
export async function measureSampleFilesInWorker(
  items: readonly MeasureSampleWorkerItem[],
  signal: AbortSignal,
  onProgress?: (completed: number, total: number) => void,
): Promise<readonly SampleMeasureOutcome[] | null> {
  if (signal.aborted || items.length === 0) return signal.aborted ? null : [];

  if (typeof Worker === 'function' && typeof OffscreenCanvas === 'function' && typeof createImageBitmap === 'function') {
    try {
      return await new Promise<readonly SampleMeasureOutcome[] | null>((resolve, reject) => {
        const worker = new LookFromPhotosWorker();
        const finish = (cb: () => void) => {
          signal.removeEventListener('abort', onAbort);
          worker.terminate();
          cb();
        };
        const onAbort = () => finish(() => resolve(null));
        const onFail = () => finish(() => reject(new Error('Could not measure sample photos in worker.')));
        signal.addEventListener('abort', onAbort, { once: true });
        worker.onerror = onFail;
        worker.onmessageerror = onFail;
        worker.onmessage = (event: MessageEvent<MeasureSamplesWorkerResponse>) => {
          const msg = event.data;
          if (msg.kind === 'progress') onProgress?.(msg.completed, msg.total);
          else if (msg.kind === 'done') finish(() => resolve(msg.results));
        };
        const request: MeasureSamplesWorkerRequest = { kind: 'measure-samples', items };
        worker.postMessage(request);
      });
    } catch {
      if (signal.aborted) return null;
      // Fall back to main-thread measurement if worker creation fails in restricted test environments.
    }
  }

  const results: SampleMeasureOutcome[] = [];
  for (let i = 0; i < items.length; i += 1) {
    if (signal.aborted) return null;
    const item = items[i]!;
    try {
      const { profile, thumbBlob } = await decodeOnMainThread(item.file);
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
    onProgress?.(i + 1, items.length);
  }
  return signal.aborted ? null : results;
}
