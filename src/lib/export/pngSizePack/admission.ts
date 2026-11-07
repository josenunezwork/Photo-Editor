import { decodePngPixels } from '@/lib/image/pngDecoder';
import { dimensions, LIMITS } from './contract';
import { jpegInfo } from './baselineJpeg';
import { decodeJpeg } from './jpegDecode';

const signature = [137, 80, 78, 71, 13, 10, 26, 10];
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  let c = i;
  for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
export function canonicalHeader(bytes: Uint8Array): { width: number; height: number } {
  if (bytes.length > LIMITS.sourceBytes) throw new Error('source-bytes-limit');
  if (bytes[0] === 255 && bytes[1] === 216) throw new Error('invalid-png');
  if (bytes.length < 57 || !signature.every((b, i) => bytes[i] === b)) throw new Error('invalid-png');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let data = false, end = false;
  for (let offset = 8; offset < bytes.length;) {
    if (offset + 12 > bytes.length) throw new Error('invalid-png');
    const length = view.getUint32(offset), next = offset + length + 12;
    if (next > bytes.length) throw new Error('invalid-png');
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    let crc = 0xffffffff;
    for (let p = offset + 4; p < next - 4; p++) crc = crcTable[(crc ^ bytes[p]!) & 255]! ^ (crc >>> 8);
    if (((crc ^ 0xffffffff) >>> 0) !== view.getUint32(next - 4)) throw new Error('invalid-crc');
    if (offset === 8) {
      if (type !== 'IHDR' || length !== 13) throw new Error('invalid-png');
      if (bytes[24] !== 8 || ![2, 6].includes(bytes[25]!) || bytes[26] !== 0 || bytes[27] !== 0 || bytes[28] !== 0) throw new Error('png-format');
    } else if (type === 'IDAT' && !end) data = true;
    else if (type === 'IEND' && data && length === 0 && next === bytes.length) end = true;
    else if (type === 'IHDR' || type === 'IEND') throw new Error('invalid-png');
    else throw new Error('metadata-unsupported');
    offset = next;
  }
  if (!data || !end) throw new Error('invalid-png');
  const width = view.getUint32(16), height = view.getUint32(20);
  dimensions(width, height, 'source');
  return { width, height };
}
export async function decodeCanonical(bytes: Uint8Array) {
  const info = canonicalHeader(bytes);
  // DecompressionStream in pngDecoder checks the Adler checksum, complete stream
  // and exact bounded scanline length before exposing pixels to the resampler.
  let pixels;
  try { pixels = await decodePngPixels(bytes); } catch { throw new Error('invalid-stream'); }
  if (pixels.width !== info.width || pixels.height !== info.height || pixels.data.length !== info.width * info.height * 4) {
    throw new Error('decoder-dimension-mismatch');
  }
  for (let i = 3; i < pixels.data.length; i += 4) if (pixels.data[i] !== 255) throw new Error('alpha-unsupported');
  return pixels;
}

/** Byte signatures choose the gate; picker MIME and extensions grant no decode authority. */
export function inspectSource(bytes: Uint8Array) {
  if (bytes.length > LIMITS.sourceBytes) throw new Error('source-bytes-limit');
  if (bytes[0] === 255 && bytes[1] === 216) return jpegInfo(bytes);
  return { format: 'png' as const, ...canonicalHeader(bytes) };
}

export async function decodeSource(bytes: Uint8Array) {
  if (bytes[0] !== 255 || bytes[1] !== 216) return decodeCanonical(bytes);
  const info = inspectSource(bytes);
  const pixels = decodeJpeg(bytes, info);
  if (pixels.width !== info.width || pixels.height !== info.height || pixels.data.length !== info.width * info.height * 4) {
    throw new Error('decoder-dimension-mismatch');
  }
  for (let i = 3; i < pixels.data.length; i += 4) if (pixels.data[i] !== 255) throw new Error('alpha-unsupported');
  return pixels;
}
