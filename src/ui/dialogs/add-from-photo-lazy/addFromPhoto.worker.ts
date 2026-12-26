import {
  applyDecontaminationTilesInPlace,
  findLocalThingAtClick,
  finishFullResolutionCutout,
  subtractLocalRegionAtClick,
  unionMasksU8,
} from './placedPhotoCutout';
import { maskPixelBounds, planPlacedThingGeometry, type PlacedThingGeometry } from '@/lib/layer/placedPhotoGeometry';
import { createPlacedLightCube, type PlacedLightResult, type RectBox } from '@/lib/layer/placedPhotoLight';
import { matchPlacedPhotoOptics, type OpticsMatchResult } from '@/lib/layer/placedPhotoOptics';
import type { Size } from '@/model/types';

export type AddFromPhotoPrepareSource =
  | { readonly kind: 'file'; readonly file: File; readonly maxTextureSize: number }
  | { readonly kind: 'rgba'; readonly width: number; readonly height: number; readonly data: Uint8Array; readonly maxTextureSize?: number };

export type AddFromPhotoWorkerRequest =
  | {
      readonly id: number;
      readonly kind: 'decode-preview';
      readonly file: File;
      readonly maxTextureSize: number;
      readonly previewMaxEdge: number;
    }
  | {
      readonly id: number;
      readonly kind: 'pick';
      readonly photo: { readonly width: number; readonly height: number; readonly data: Uint8Array };
      readonly xNorm: number;
      readonly yNorm: number;
      readonly mode: 'replace' | 'add' | 'subtract';
      readonly currentMask: Uint8Array | null;
      readonly modelCandidate: Uint8Array | null;
    }
  | {
      readonly id: number;
      readonly kind: 'prepare';
      readonly source: AddFromPhotoPrepareSource;
      readonly sourcePreview: { readonly width: number; readonly height: number; readonly data: Uint8Array };
      readonly previewMask: Uint8Array;
      readonly destinationSample: { readonly width: number; readonly height: number; readonly data: Uint8Array };
      readonly destinationSize: Size;
      readonly lutTitle: string;
    };

export type AddFromPhotoWorkerReply =
  | {
      readonly id: number;
      readonly ok: true;
      readonly kind: 'decode-preview';
      readonly fullWidth: number;
      readonly fullHeight: number;
      readonly preview: { readonly width: number; readonly height: number; readonly data: Uint8Array };
    }
  | {
      readonly id: number;
      readonly ok: true;
      readonly kind: 'pick';
      readonly mask: Uint8Array | null;
      readonly changed: boolean;
    }
  | {
      readonly id: number;
      readonly ok: true;
      readonly kind: 'progress';
      readonly stage: string;
    }
  | {
      readonly id: number;
      readonly ok: true;
      readonly kind: 'prepare';
      readonly fullWidth: number;
      readonly fullHeight: number;
      readonly pixels: Uint8Array;
      readonly maskFloat: Float32Array;
      readonly shadowMask: { readonly width: number; readonly height: number; readonly data: Uint8Array };
      readonly geometry: PlacedThingGeometry;
      readonly light: PlacedLightResult;
      readonly optics: OpticsMatchResult;
      readonly sceneBrightness: number;
    }
  | {
      readonly id: number;
      readonly ok: false;
      readonly error: string;
    };

function clampSize(naturalW: number, naturalH: number, maxEdge: number): { width: number; height: number } {
  const scale = Math.min(1, maxEdge / Math.max(1, naturalW, naturalH));
  return {
    width: Math.max(1, Math.round(naturalW * scale)),
    height: Math.max(1, Math.round(naturalH * scale)),
  };
}

async function decodeFileToRgbaOffscreen(
  file: File,
  maxEdge: number,
): Promise<{ fullWidth: number; fullHeight: number; width: number; height: number; data: Uint8Array }> {
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas === 'undefined') {
    throw new Error('no-offscreen');
  }
  const bitmap = await createImageBitmap(file, {
    colorSpaceConversion: 'default',
    imageOrientation: 'from-image',
    premultiplyAlpha: 'none',
  });
  try {
    const naturalW = bitmap.width;
    const naturalH = bitmap.height;
    const { width, height } = clampSize(naturalW, naturalH, maxEdge);
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('no-offscreen');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, width, height);
    const img = ctx.getImageData(0, 0, width, height);
    const data = new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength);
    return { fullWidth: naturalW, fullHeight: naturalH, width, height, data };
  } finally {
    bitmap.close();
  }
}

function downscaleRgbaNearestOrArea(
  src: { readonly width: number; readonly height: number; readonly data: Uint8Array },
  maxEdge: number,
): { width: number; height: number; data: Uint8Array } {
  if (Math.max(src.width, src.height) <= maxEdge) {
    return { width: src.width, height: src.height, data: src.data };
  }
  const { width: dstW, height: dstH } = clampSize(src.width, src.height, maxEdge);
  if (typeof OffscreenCanvas !== 'undefined') {
    const srcCanvas = new OffscreenCanvas(src.width, src.height);
    const srcCtx = srcCanvas.getContext('2d');
    const dstCanvas = new OffscreenCanvas(dstW, dstH);
    const dstCtx = dstCanvas.getContext('2d', { willReadFrequently: true });
    if (srcCtx && dstCtx) {
      srcCtx.putImageData(
        new ImageData(new Uint8ClampedArray(src.data.buffer as ArrayBuffer, src.data.byteOffset, src.data.byteLength), src.width, src.height),
        0,
        0,
      );
      dstCtx.imageSmoothingEnabled = true;
      dstCtx.imageSmoothingQuality = 'high';
      dstCtx.drawImage(srcCanvas, 0, 0, dstW, dstH);
      const img = dstCtx.getImageData(0, 0, dstW, dstH);
      return { width: dstW, height: dstH, data: new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength) };
    }
  }
  const out = new Uint8Array(dstW * dstH * 4);
  for (let y = 0; y < dstH; y += 1) {
    const sy = Math.min(src.height - 1, Math.floor(((y + 0.5) * src.height) / dstH));
    for (let x = 0; x < dstW; x += 1) {
      const sx = Math.min(src.width - 1, Math.floor(((x + 0.5) * src.width) / dstW));
      const s = (sy * src.width + sx) * 4;
      const d = (y * dstW + x) * 4;
      out[d] = src.data[s]!;
      out[d + 1] = src.data[s + 1]!;
      out[d + 2] = src.data[s + 2]!;
      out[d + 3] = src.data[s + 3]!;
    }
  }
  return { width: dstW, height: dstH, data: out };
}

function downsampleMask(mask: Uint8Array, srcW: number, srcH: number, maxEdge: number) {
  const longest = Math.max(srcW, srcH);
  const scale = Math.min(1, maxEdge / longest);
  const w = Math.max(1, Math.round(srcW * scale));
  const h = Math.max(1, Math.round(srcH * scale));
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const sy = Math.min(srcH - 1, Math.floor(((y + 0.5) * srcH) / h));
    for (let x = 0; x < w; x += 1) {
      const sx = Math.min(srcW - 1, Math.floor(((x + 0.5) * srcW) / w));
      out[y * w + x] = mask[sy * srcW + sx]!;
    }
  }
  return { width: w, height: h, data: out };
}

function estimateLocalBrightness(
  dest: { readonly width: number; readonly height: number; readonly data: Uint8Array },
  rect: RectBox,
): number {
  const x0 = Math.max(0, Math.floor(rect.x));
  const y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(dest.width, Math.ceil(rect.x + rect.w));
  const y1 = Math.min(dest.height, Math.ceil(rect.y + rect.h));
  let sum = 0, count = 0;
  for (let y = y0; y < y1; y += 2) {
    for (let x = x0; x < x1; x += 2) {
      const p = (y * dest.width + x) * 4;
      sum += (0.2126 * dest.data[p]! + 0.7152 * dest.data[p + 1]! + 0.0722 * dest.data[p + 2]!) / 255;
      count += 1;
    }
  }
  return count > 0 ? sum / count : 0.45;
}

const workerScope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<AddFromPhotoWorkerRequest>) => void) | null;
  postMessage: (message: AddFromPhotoWorkerReply, transfer?: Transferable[]) => void;
};

workerScope.onmessage = ({ data: req }) => {
  void handleRequest(req);
};

async function handleRequest(req: AddFromPhotoWorkerRequest): Promise<void> {
  try {
    if (req.kind === 'decode-preview') {
      const limit = Math.max(1024, Math.min(req.maxTextureSize, 8192));
      const decoded = await decodeFileToRgbaOffscreen(req.file, req.previewMaxEdge);
      const clampedFull = clampSize(decoded.fullWidth, decoded.fullHeight, limit);
      workerScope.postMessage(
        {
          id: req.id,
          ok: true,
          kind: 'decode-preview',
          fullWidth: clampedFull.width,
          fullHeight: clampedFull.height,
          preview: { width: decoded.width, height: decoded.height, data: decoded.data },
        },
        [decoded.data.buffer],
      );
      return;
    }

    if (req.kind === 'pick') {
      const { photo, xNorm, yNorm, mode, currentMask, modelCandidate } = req;
      if (mode === 'subtract') {
        if (!currentMask) {
          workerScope.postMessage({ id: req.id, ok: true, kind: 'pick', mask: null, changed: false });
          return;
        }
        const next = subtractLocalRegionAtClick(photo, currentMask, xNorm, yNorm, modelCandidate);
        let changed = false;
        for (let i = 0; i < next.length; i += 1) {
          if (next[i] !== currentMask[i]) { changed = true; break; }
        }
        workerScope.postMessage({ id: req.id, ok: true, kind: 'pick', mask: next, changed }, [next.buffer]);
        return;
      }

      const candidate = modelCandidate ?? findLocalThingAtClick(photo, xNorm, yNorm, mode === 'add' ? currentMask : false);
      if (!candidate) {
        workerScope.postMessage({ id: req.id, ok: true, kind: 'pick', mask: currentMask, changed: false }, currentMask ? [currentMask.buffer] : []);
        return;
      }
      const next = mode === 'add' ? unionMasksU8(currentMask, candidate) : candidate;
      let changed = !currentMask;
      if (currentMask) {
        for (let i = 0; i < next.length; i += 1) {
          if (next[i] !== currentMask[i]) { changed = true; break; }
        }
      }
      workerScope.postMessage({ id: req.id, ok: true, kind: 'pick', mask: next, changed }, [next.buffer]);
      return;
    }

    if (req.kind === 'prepare') {
      const { source, sourcePreview, previewMask, destinationSample, destinationSize, lutTitle } = req;

      let sourceFull: { width: number; height: number; data: Uint8Array };
      if (source.kind === 'file') {
        workerScope.postMessage({ id: req.id, ok: true, kind: 'progress', stage: 'Reading full-size photo…' });
        const limit = Math.max(1024, Math.min(source.maxTextureSize, 8192));
        const decoded = await decodeFileToRgbaOffscreen(source.file, limit);
        sourceFull = { width: decoded.width, height: decoded.height, data: decoded.data };
      } else {
        const limit = Math.max(1024, Math.min(source.maxTextureSize ?? 8192, 8192));
        sourceFull = downscaleRgbaNearestOrArea(source, limit);
      }

      workerScope.postMessage({ id: req.id, ok: true, kind: 'progress', stage: 'Refining edges…' });
      const finished = finishFullResolutionCutout(sourceFull, previewMask, sourcePreview.width, sourcePreview.height);
      if (!finished.bounds) {
        workerScope.postMessage({ id: req.id, ok: false, error: 'Nothing was selected to add.' });
        return;
      }

      // Mutate `sourceFull.data` in-place to avoid allocating a second 96 MB full-res RGBA buffer at 24 MP.
      const pixels = applyDecontaminationTilesInPlace(sourceFull.data, sourceFull.width, sourceFull.height, finished.edgeTiles);
      const geometry = planPlacedThingGeometry(
        { w: sourceFull.width, h: sourceFull.height },
        finished.bounds,
        destinationSize,
        destinationSample,
      );

      // Map placement rect into `destinationSample` coordinates for light & optics analysis.
      const sxDest = destinationSample.width / Math.max(1, destinationSize.w);
      const syDest = destinationSample.height / Math.max(1, destinationSize.h);
      const destPlaceRect: RectBox = {
        x: geometry.visibleRect.x * sxDest,
        y: geometry.visibleRect.y * syDest,
        w: Math.max(4, geometry.visibleRect.w * sxDest),
        h: Math.max(4, geometry.visibleRect.h * syDest),
      };

      workerScope.postMessage({ id: req.id, ok: true, kind: 'progress', stage: 'Matching light and grain…' });
      const previewRefinedMask = downsampleMask(finished.maskU8, sourceFull.width, sourceFull.height, Math.max(sourcePreview.width, sourcePreview.height));
      const srcMaskForPreview = previewRefinedMask.width === sourcePreview.width && previewRefinedMask.height === sourcePreview.height
        ? previewRefinedMask.data
        : previewMask;

      const light = createPlacedLightCube(
        {
          destination: destinationSample,
          placeRect: destPlaceRect,
          source: sourcePreview,
          sourceMask: srcMaskForPreview,
        },
        lutTitle,
      );

      // Compare full-resolution source pixels sampled at exact placed pixel-per-destination-sample density
      // against 1:1 native-scale crops of `destinationSample` so sharpness and grain match directly.
      const optics = matchPlacedPhotoOptics({
        destination: destinationSample,
        placeRect: destPlaceRect,
        source: { width: sourceFull.width, height: sourceFull.height, data: pixels },
        sourceMask: finished.maskU8,
        sourceMaskBounds: maskPixelBounds(finished.maskU8, sourceFull.width, sourceFull.height, 64) ?? finished.bounds,
        layerScale: geometry.scale * sxDest,
      });

      const shadowMask = downsampleMask(finished.maskU8, sourceFull.width, sourceFull.height, 384);
      const sceneBrightness = estimateLocalBrightness(destinationSample, destPlaceRect);

      // Build `maskFloat` last so full-resolution working buffers stay minimal.
      const maskFloat = new Float32Array(finished.maskU8.length);
      for (let i = 0; i < finished.maskU8.length; i += 1) maskFloat[i] = finished.maskU8[i]! / 255;

      workerScope.postMessage(
        {
          id: req.id,
          ok: true,
          kind: 'prepare',
          fullWidth: sourceFull.width,
          fullHeight: sourceFull.height,
          pixels,
          maskFloat,
          shadowMask,
          geometry,
          light,
          optics,
          sceneBrightness,
        },
        [pixels.buffer, maskFloat.buffer, shadowMask.data.buffer],
      );
    }
  } catch (error) {
    workerScope.postMessage({
      id: req.id,
      ok: false,
      error: error instanceof Error ? error.message : 'Could not prepare this photo.',
    });
  }
}
