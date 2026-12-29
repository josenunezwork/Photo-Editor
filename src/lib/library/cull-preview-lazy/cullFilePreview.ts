import { uprightImageSource } from '@/lib/image/uprightImageSource';
import { loadPhotoshop } from '@/lib/project/photoshopLoader';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import { isGimpshopProjectFile, isOpenRasterFile } from '@/lib/project/projectFileKinds';

import { withCullDecodeSlot } from './cullDecodeQueue';

export type CullFilePreview = PixelBuffer & {
  readonly previewKind: 'raster' | 'saved-composite';
};

type DisplaySize = { width: number; height: number; maxEdge: number };

/**
 * Reads only an existing saved composite through the native import contracts.
 * Parser admission remains mandatory even though their layer outputs are unused;
 * no missing composite is synthesized. See bulkIngest.readHandleMeta.
 */
export async function loadCullFilePreview(file: File, display?: DisplaySize, signal?: AbortSignal): Promise<CullFilePreview | null> {
  return withCullDecodeSlot(signal, () => decodeCullFilePreview(file, display, signal));
}

async function decodeCullFilePreview(file: File, display?: DisplaySize, signal?: AbortSignal): Promise<CullFilePreview | null> {
  signal?.throwIfAborted();
  if (isGimpshopProjectFile(file)) {
    const bytes = await gimpshopComposite(file);
    signal?.throwIfAborted();
    if (!bytes) return null;
    const { decodePngToPixels } = await import('@/lib/library/syncArchive');
    signal?.throwIfAborted();
    return { ...await decodePngToPixels(bytes), previewKind: 'saved-composite' };
  }
  if (isOpenRasterFile(file)) {
    const bytes = await openRasterComposite(file);
    signal?.throwIfAborted();
    if (!bytes) return null;
    const { decodeInterchangePngToPixels } = await import('@/lib/library/syncArchive');
    signal?.throwIfAborted();
    return { ...await decodeInterchangePngToPixels(bytes), previewKind: 'saved-composite' };
  }
  const name = file.name.toLowerCase();
  if (name.endsWith('.psd') || name.endsWith('.psb') || file.type.toLowerCase() === 'image/vnd.adobe.photoshop') {
    const { readPhotoshopHandleSummary } = await loadPhotoshop();
    signal?.throwIfAborted();
    const pixels = (await readPhotoshopHandleSummary(file)).composite;
    signal?.throwIfAborted();
    return pixels ? { width: pixels.width, height: pixels.height, data: pixels.data, previewKind: 'saved-composite' } : null;
  }
  signal?.throwIfAborted();
  const source = await uprightImageSource(file);
  // A project may still hold the size of a turned WebP as it is stored, from before it was read upright.
  const size = 'data' in source ? source : display;
  const scale = display && size ? Math.min(1, display.maxEdge / Math.max(size.width, size.height)) : 1;
  const bitmap = await createImageBitmap(source, display && size ? {
    resizeWidth: Math.max(1, Math.round(size.width * scale)),
    resizeHeight: Math.max(1, Math.round(size.height * scale)),
    resizeQuality: 'high',
  } : {});
  try {
    signal?.throwIfAborted();
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    try {
      const context = canvas.getContext('2d');
      if (!context) return null;
      context.drawImage(bitmap, 0, 0);
      const imageData = context.getImageData(0, 0, bitmap.width, bitmap.height);
      return { width: bitmap.width, height: bitmap.height, data: new Uint8Array(imageData.data.buffer), previewKind: 'raster' };
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  } finally {
    bitmap.close();
  }
}

// End parser-result ownership before composite decoding allocates its output.
async function gimpshopComposite(file: File): Promise<Uint8Array | null> {
  const { parseGimpshopProject } = await import('@/lib/project/gimpshop');
  const parsed = await parseGimpshopProject(file);
  return parsed.compositeAsset ? parsed.files[parsed.compositeAsset] ?? null : null;
}

async function openRasterComposite(file: File): Promise<Uint8Array | null> {
  const { parseOpenRasterFile } = await import('@/lib/project/openRaster');
  const parsed = await parseOpenRasterFile(file);
  return parsed.files['mergedimage.png'] ?? null;
}
