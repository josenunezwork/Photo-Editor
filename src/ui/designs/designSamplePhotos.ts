import { layerThumbnailSize } from '@/engine/layerThumbnailRetention';
import { derivePhotoColorSet, type DesignColorSet } from '@/lib/design/designColorSets';
import type { DesignSamplePhotoKey } from '@/lib/design/designCatalog';
import { decodeImageInWorker } from '@/lib/image/decodeWorkerClient';
import { probeImageDimensionsFast } from '@/lib/image/fastHeaderProbe';
import { toBrowserDecodableImageFile } from '@/lib/image/foreignImageFormat';
import { isTiffSignature } from '@/lib/image/openableImageFile';
import lakeUrl from '@/lib/image/sample-lake.jpg';
import { readSampleFile } from '@/lib/image/sampleFile';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { pictureMainColors } from '@/ui/canvas/hooks/documentColors';
import dogUrl from '@/ui/hub/samples/sample-photo-dog.jpg';
import backpackUrl from '@/ui/hub/samples/sample-product-backpack.jpg';
import bowlUrl from '@/ui/hub/samples/sample-product-bowl.jpg';
import lampUrl from '@/ui/hub/samples/sample-product-lamp.jpg';
import mugUrl from '@/ui/hub/samples/sample-product-mug.jpg';
import shoeUrl from '@/ui/hub/samples/sample-product-shoe.jpg';
import vaseUrl from '@/ui/hub/samples/sample-product-vase.jpg';

export interface DesignSamplePhoto {
  readonly key: DesignSamplePhotoKey;
  readonly name: string;
  readonly url: string;
}

/** The app's own shipped sample photos, reused directly without shipping extra image assets. */
export const DESIGN_SAMPLE_PHOTOS: Readonly<Record<DesignSamplePhotoKey, DesignSamplePhoto>> = {
  dog: { key: 'dog', name: 'Dog on the beach.jpg', url: dogUrl },
  lake: { key: 'lake', name: 'Mountain lake.jpg', url: lakeUrl },
  bowl: { key: 'bowl', name: 'Terracotta bowl.jpg', url: bowlUrl },
  mug: { key: 'mug', name: 'Stoneware mug.jpg', url: mugUrl },
  vase: { key: 'vase', name: 'Ceramic vase.jpg', url: vaseUrl },
  lamp: { key: 'lamp', name: 'Table lamp.jpg', url: lampUrl },
  backpack: { key: 'backpack', name: 'Canvas backpack.jpg', url: backpackUrl },
  shoe: { key: 'shoe', name: 'Coral runner.jpg', url: shoeUrl },
};

export function designSamplePhotoUrl(key: DesignSamplePhotoKey): string {
  return DESIGN_SAMPLE_PHOTOS[key].url;
}

export async function readDesignSamplePhotoBlob(key: DesignSamplePhotoKey): Promise<{ readonly blob: Blob; readonly name: string }> {
  const sample = DESIGN_SAMPLE_PHOTOS[key];
  const blob = await readSampleFile(sample.url);
  return { blob, name: sample.name };
}

/** Target sample size for `From Photo`, matching `layerThumbnailSize` (128 px max edge) without upscaling tiny images. */
function sampleDimensions(width: number, height: number): { readonly width: number; readonly height: number } {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  if (Math.max(w, h) <= 128) return { width: w, height: h };
  return layerThumbnailSize({ w, h });
}

function readBitmapRgba(source: CanvasImageSource, width: number, height: number): ImageData | null {
  if (typeof OffscreenCanvas !== 'undefined') {
    const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(source, 0, 0, width, height);
    return context.getImageData(0, 0, width, height);
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(source, 0, 0, width, height);
  return context.getImageData(0, 0, width, height);
}

async function extractNormalizedPhotoColorsFromBlob(blob: Blob): Promise<readonly string[]> {
  try {
    if (typeof createImageBitmap === 'function') {
      const decoded = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      try {
        const { height, width } = sampleDimensions(decoded.width, decoded.height);
        const small = width < decoded.width || height < decoded.height
          ? await createImageBitmap(decoded, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' })
          : decoded;
        try {
          const imageData = readBitmapRgba(small, width, height);
          return imageData ? await pictureMainColors(imageData) : [];
        } finally {
          if (small !== decoded) small.close();
        }
      } finally {
        decoded.close();
      }
    }
    const url = URL.createObjectURL(blob);
    try {
      return await extractNormalizedPhotoColors(url);
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return [];
  }
}

/** Downscales to <= 128 px via `createImageBitmap` so large images never allocate full-res canvases or stall. */
async function extractNormalizedPhotoColors(url: string): Promise<readonly string[]> {
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const { height, width } = sampleDimensions(image.naturalWidth, image.naturalHeight);
    if (typeof createImageBitmap === 'function' && (width < image.naturalWidth || height < image.naturalHeight)) {
      const small = await createImageBitmap(image, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' });
      try {
        const imageData = readBitmapRgba(small, width, height);
        return imageData ? await pictureMainColors(imageData) : [];
      } finally {
        small.close();
      }
    }
    const imageData = readBitmapRgba(image, width, height);
    return imageData ? await pictureMainColors(imageData) : [];
  } catch {
    return [];
  }
}

/** Static asset URL cache only — never caches ephemeral `blob:` or `data:` URLs. */
const staticColorSetCache = new Map<string, Promise<DesignColorSet>>();

/** Extracts the `From Photo` color set directly from a File/Blob at normalized thumbnail resolution (<= 128 px). */
export function readPhotoColorSetFromBlob(blob: Blob): Promise<DesignColorSet> {
  return extractNormalizedPhotoColorsFromBlob(blob)
    .then((colors) => derivePhotoColorSet(colors))
    .catch(() => derivePhotoColorSet([]));
}

/** Extracts the `From Photo` color set at normalized thumbnail resolution (<= 128 px). */
export function readPhotoColorSetFromUrl(url: string): Promise<DesignColorSet> {
  const cacheable = !url.startsWith('blob:') && !url.startsWith('data:');
  if (cacheable) {
    const cached = staticColorSetCache.get(url);
    if (cached) return cached;
  }
  const pending = extractNormalizedPhotoColors(url)
    .then((colors) => derivePhotoColorSet(colors))
    .catch(() => derivePhotoColorSet([]));
  if (cacheable) staticColorSetCache.set(url, pending);
  return pending;
}

export function pixelsToDataUrl(rgba: Uint8Array, width: number, height: number): string | null {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { colorSpace: 'srgb' });
  if (!context) return null;
  const copy = new Uint8ClampedArray(width * height * 4);
  copy.set(rgba.subarray(0, copy.length));
  context.putImageData(new ImageData(copy, width, height), 0, 0);
  return canvas.toDataURL('image/png');
}

function bitmapToDataUrl(bitmap: CanvasImageSource, width: number, height: number): string | null {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { colorSpace: 'srgb' });
  if (!context) return null;
  context.drawImage(bitmap, 0, 0, width, height);
  return canvas.toDataURL('image/png');
}

export interface PreparedImageDecode {
  readonly file: File;
  readonly width: number;
  readonly height: number;
  readonly bytes?: Uint8Array;
}

/**
 * Converts HEIC/HEIF/HIF when needed and probes natural dimensions (including TIFF headers)
 * before handing the file to the off-thread image worker.
 */
export async function prepareImageFileForDecode(
  blob: Blob,
  name: string,
  signal?: AbortSignal,
): Promise<PreparedImageDecode | null> {
  const checkAbort = () => { if (signal?.aborted) throw new DOMException('Aborted', 'AbortError'); };
  checkAbort();
  const rawFile = blob instanceof File ? blob : new File([blob], name, { type: blob.type || 'image/jpeg' });
  const file = await toBrowserDecodableImageFile(rawFile, { systemImage: getPlatformHost().image });
  checkAbort();
  const head = file.size >= 4 ? new Uint8Array(await file.slice(0, 4).arrayBuffer()) : new Uint8Array();
  checkAbort();
  const tiff = isTiffSignature(head);
  let bytes: Uint8Array | undefined;
  let dims = await probeImageDimensionsFast(file);
  checkAbort();
  if (!dims && tiff) {
    bytes = new Uint8Array(await file.arrayBuffer());
    checkAbort();
    const { readTiffDimensions } = await import('@/lib/image/tiffDecoder');
    dims = readTiffDimensions(bytes);
  }
  if (!dims && typeof createImageBitmap === 'function') {
    const probeBitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    dims = { width: probeBitmap.width, height: probeBitmap.height };
    probeBitmap.close();
  }
  if (!dims || dims.width <= 0 || dims.height <= 0) return null;
  return { file, width: dims.width, height: dims.height, ...(bytes ? { bytes } : {}) };
}

/**
 * Decodes a browser-unreadable image (such as TIFF or HEIC) in the image worker into a small preview data URL
 * so the picker preview and `From Photo` palette work even for non-browser formats.
 */
export async function decodePreviewDataUrlForForeignFile(file: File, maxEdge = 480): Promise<string | null> {
  try {
    const prepared = await prepareImageFileForDecode(file, file.name);
    if (!prepared) return null;
    const scale = Math.min(1, maxEdge / Math.max(prepared.width, prepared.height));
    const width = Math.max(1, Math.round(prepared.width * scale));
    const height = Math.max(1, Math.round(prepared.height * scale));
    const resized = width !== prepared.width || height !== prepared.height;

    const surface = await decodeImageInWorker({
      file: prepared.file,
      width,
      height,
      resized,
      preview: true,
      ...(prepared.bytes ? { bytes: prepared.bytes } : {}),
    });
    if (!surface) return null;
    if (surface.pixels) return pixelsToDataUrl(surface.pixels.data, surface.pixels.width, surface.pixels.height);
    const bitmap = surface.bitmap;
    try {
      return bitmapToDataUrl(bitmap as CanvasImageSource, width, height);
    } finally {
      if (typeof ImageBitmap !== 'undefined' && bitmap instanceof ImageBitmap) bitmap.close();
    }
  } catch {
    return null;
  }
}
