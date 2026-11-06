import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { sha256 } from '../graphicsPack/contract';
import type { Box, Raster } from './pixels/index';

export function pixelsEqual(a: Raster, b: Raster): boolean {
  return a.width === b.width && a.height === b.height && Buffer.from(a.data.buffer, a.data.byteOffset, a.data.byteLength)
    .equals(Buffer.from(b.data.buffer, b.data.byteOffset, b.data.byteLength));
}

export async function encoded(image: Raster): Promise<Uint8Array> {
  const bytes = encodeRgba8Png(image);
  const native = await decodeRgba8Png(bytes);
  if (!pixelsEqual(image, native)) throw new Error('native-png-roundtrip-mismatch');
  return bytes;
}

/** Only proof overviews are sampled; delivered pixels never enter this path. */
export function overview(image: Raster): Raster {
  const scale = Math.min(1, 640 / Math.max(image.width, image.height));
  const width = Math.max(1, Math.floor(image.width * scale)), height = Math.max(1, Math.floor(image.height * scale));
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const from = (Math.min(image.height - 1, Math.floor((y + 0.5) / scale)) * image.width
      + Math.min(image.width - 1, Math.floor((x + 0.5) / scale))) * 4;
    data.set(image.data.subarray(from, from + 4), (y * width + x) * 4);
  }
  return { width, height, data };
}

export function crop(image: Raster, box: Box): Raster {
  const data = new Uint8Array(box.width * box.height * 4);
  for (let y = 0; y < box.height; y++) {
    const start = ((box.y + y) * image.width + box.x) * 4;
    data.set(image.data.subarray(start, start + box.width * 4), y * box.width * 4);
  }
  return { width: box.width, height: box.height, data };
}

export function cropBox(image: Raster, placement: Box): Box {
  const x = Math.max(0, placement.x - 12), y = Math.max(0, placement.y - 12);
  return { x, y, width: Math.min(image.width, placement.x + placement.width + 12) - x,
    height: Math.min(image.height, placement.y + placement.height + 12) - y };
}

export function alphaEvidence(image: Raster): { nonzeroAlphaPixels: number; partialAlphaPixels: number; transparentPixels: number; pixelSha256: string } {
  let nonzeroAlphaPixels = 0, partialAlphaPixels = 0;
  for (let i = 3; i < image.data.length; i += 4) {
    if (image.data[i]! > 0) nonzeroAlphaPixels++;
    if (image.data[i]! > 0 && image.data[i]! < 255) partialAlphaPixels++;
  }
  return { nonzeroAlphaPixels, partialAlphaPixels, transparentPixels: image.width * image.height - nonzeroAlphaPixels, pixelSha256: sha256(image.data) };
}
