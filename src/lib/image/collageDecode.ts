import { collagePhotoSize, type BoxSize as Size } from './collagePhotoSize';
import { decodeImageSurface } from './decodeImageSurface';
// Types only: this file runs in the decode worker, which must not load the page's worker client and the editor with it.
import type { CollageDecodeReply, CollageDecodeRequest, DecodedImageSurface } from './decodeWorkerClient';
import { probeImageDimensionsFast } from './fastHeaderProbe';
import { sniffForeignImageFile } from './foreignImageFormat';
import { isTiffSignature } from './openableImageFile';

const DEFAULT_PREVIEW_EDGE = 384;

function fitMaxEdge(natural: Size, maxEdge: number): Size {
  const scale = Math.min(1, maxEdge / Math.max(natural.w, natural.h));
  return { w: Math.max(1, Math.round(natural.w * scale)), h: Math.max(1, Math.round(natural.h * scale)) };
}

function capSize(size: Size, maxEdge: number | undefined): Size {
  if (!maxEdge || maxEdge <= 0 || Math.max(size.w, size.h) <= maxEdge) {
    return { w: Math.max(1, Math.round(size.w)), h: Math.max(1, Math.round(size.h)) };
  }
  return fitMaxEdge(size, maxEdge);
}

function resolveTarget(request: CollageDecodeRequest, natural: Size): Size {
  if (request.collage === 'thumb') return fitMaxEdge(natural, request.maxEdge ?? DEFAULT_PREVIEW_EDGE);
  if (request.collage === 'preview') {
    const fitted = request.frame ? collagePhotoSize(natural, request.frame, request.maxTextureSize) : natural;
    return fitMaxEdge(fitted, request.maxEdge ?? DEFAULT_PREVIEW_EDGE);
  }
  if (request.exactSize) return capSize(request.exactSize, request.maxTextureSize);
  return request.frame ? collagePhotoSize(natural, request.frame, request.maxTextureSize) : capSize(natural, request.maxTextureSize);
}

const pixelsAsImage = ({ data, height, width }: NonNullable<DecodedImageSurface['pixels']>): ImageData => (
  new ImageData(new Uint8ClampedArray(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength), width, height, { colorSpace: 'srgb' })
);

async function encodeThumbBlob(bitmap: ImageBitmap, width: number, height: number): Promise<Blob | null> {
  try {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d', { colorSpace: 'srgb', alpha: true });
    if (!context) return null;
    context.drawImage(bitmap, 0, 0, width, height);
    return await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.82 });
  } catch {
    return null;
  } finally {
    bitmap.close();
  }
}

async function decodeForeignForCollage(request: CollageDecodeRequest): Promise<CollageDecodeReply> {
  // Dialog thumbnails skip heavy HEIC/RAW WASM decodes so picking many camera files stays instant.
  if (request.collage === 'thumb') {
    return { thumb: null, width: 0, height: 0, originalWidth: 0, originalHeight: 0 };
  }
  const { decodeForeignImageForOpen } = await import('./foreignImageDecode');
  const reply = await decodeForeignImageForOpen({ foreign: 'surface', file: request.file });
  const preview = request.collage === 'preview';
  if ('png' in reply) {
    const natural: Size = { w: reply.width, h: reply.height };
    const target = resolveTarget(request, natural);
    const payload = await decodeImageSurface({
      file: reply.png, width: target.w, height: target.h,
      resized: target.w !== natural.w || target.h !== natural.h, preview,
    });
    return { ...payload, width: target.w, height: target.h, originalWidth: natural.w, originalHeight: natural.h };
  }
  const natural: Size = { w: reply.foreign.width, h: reply.foreign.height };
  const target = resolveTarget(request, natural);
  if (target.w === natural.w && target.h === natural.h) {
    const payload = 'bitmap' in reply ? { bitmap: reply.bitmap }
      : 'pixels' in reply ? { pixels: reply.pixels } : { deepPixels: reply.deepPixels };
    return { ...payload, width: target.w, height: target.h, originalWidth: natural.w, originalHeight: natural.h };
  }
  // Resize inside the worker so full-size HEIC/RAW pixels never cross to the page or GPU.
  if ('deepPixels' in reply) throw new Error('A collage asks for no deep pixels.');
  try {
    const bitmap = await createImageBitmap('bitmap' in reply ? reply.bitmap : pixelsAsImage(reply.pixels), {
      colorSpaceConversion: 'none', premultiplyAlpha: 'none',
      resizeWidth: target.w, resizeHeight: target.h, resizeQuality: preview ? 'low' : 'high',
    });
    return { bitmap, width: target.w, height: target.h, originalWidth: natural.w, originalHeight: natural.h };
  } finally {
    if ('bitmap' in reply) reply.bitmap.close();
  }
}

async function probeDimensionsInWorker(file: File): Promise<{ width: number; height: number; bytes?: Uint8Array }> {
  const fast = await probeImageDimensionsFast(file);
  if (fast) return fast;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (isTiffSignature(bytes)) {
    const { readTiffDimensions } = await import('./tiffDecoder');
    return { ...readTiffDimensions(bytes), bytes };
  }
  const probe = await createImageBitmap(file, { colorSpaceConversion: 'default', imageOrientation: 'from-image', premultiplyAlpha: 'none' });
  try {
    return { width: probe.width, height: probe.height, bytes };
  } finally {
    probe.close();
  }
}

/**
 * Decodes and resizes a photo for a collage frame inside `decode.worker.ts`, covering JPEG, PNG, WebP,
 * AVIF, TIFF, HEIC and Camera RAW without PNG re-encoding or main-thread work.
 */
export async function decodeCollageInWorker(request: CollageDecodeRequest): Promise<CollageDecodeReply> {
  if (await sniffForeignImageFile(request.file)) return decodeForeignForCollage(request);
  const probed = await probeDimensionsInWorker(request.file);
  const natural: Size = { w: probed.width, h: probed.height };
  const target = resolveTarget(request, natural);
  const preview = request.collage !== 'fit';
  const payload = await decodeImageSurface({
    file: request.file, width: target.w, height: target.h,
    resized: target.w !== natural.w || target.h !== natural.h, preview,
  }, probed.bytes);
  if (request.collage === 'thumb') {
    let bitmap: ImageBitmap;
    if ('bitmap' in payload) {
      bitmap = payload.bitmap;
    } else if ('pixels' in payload) {
      bitmap = await createImageBitmap(pixelsAsImage(payload.pixels));
    } else {
      return { thumb: null, width: target.w, height: target.h, originalWidth: natural.w, originalHeight: natural.h };
    }
    const thumb = await encodeThumbBlob(bitmap, target.w, target.h);
    return { thumb, width: target.w, height: target.h, originalWidth: natural.w, originalHeight: natural.h };
  }
  return { ...payload, width: target.w, height: target.h, originalWidth: natural.w, originalHeight: natural.h };
}
