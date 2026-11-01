import { encodeRgba8Png, type Rgba8Pixels } from '@/lib/export/pngWriter';

const THUMBNAIL_EDGE = 256;

/** Center sampling retains straight-alpha RGB; source admission and encoded-byte limits remain caller-owned. */
export function encodeCenteredRasterThumbnailPng(pixels: Rgba8Pixels): Uint8Array {
  const scale = Math.min(1, THUMBNAIL_EDGE / Math.max(pixels.width, pixels.height));
  const width = Math.max(1, Math.round(pixels.width * scale));
  const height = Math.max(1, Math.round(pixels.height * scale));
  const data = new Uint8Array(width * height * 4);
  try {
    for (let y = 0; y < height; y += 1) {
      const sourceY = Math.min(pixels.height - 1, Math.floor((y + 0.5) * pixels.height / height));
      for (let x = 0; x < width; x += 1) {
        const sourceX = Math.min(pixels.width - 1, Math.floor((x + 0.5) * pixels.width / width));
        const source = (sourceY * pixels.width + sourceX) * 4;
        data.set(pixels.data.subarray(source, source + 4), (y * width + x) * 4);
      }
    }
    return encodeRgba8Png({ width, height, data });
  } finally { data.fill(0); }
}

/** Browser rasterization preserves opaque formats; alpha-bearing WebP needs a straight-pixel decoder. */
export function opaqueStillWebp(bytes: Uint8Array): boolean {
  if (bytes.length < 20 || String.fromCharCode(...bytes.subarray(0, 4)) !== 'RIFF' || String.fromCharCode(...bytes.subarray(8, 12)) !== 'WEBP') return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(4, true) + 8 !== bytes.length) return false;
  let image = false;
  for (let offset = 12; offset < bytes.length;) {
    if (offset + 8 > bytes.length) return false;
    const type = String.fromCharCode(...bytes.subarray(offset, offset + 4));
    const length = view.getUint32(offset + 4, true);
    const start = offset + 8; const end = start + length;
    if (end > bytes.length || end + (length & 1) > bytes.length) return false;
    if (type === 'ANIM' || type === 'ANMF' || type === 'ALPH') return false;
    if (type === 'VP8X' && (length !== 10 || (bytes[start]! & 0x12) !== 0)) return false;
    if (type === 'VP8L') { if (length < 5 || (bytes[start + 4]! & 0x10) !== 0) return false; image = true; }
    if (type === 'VP8 ') image = true;
    offset = end + (length & 1);
  }
  return image;
}

