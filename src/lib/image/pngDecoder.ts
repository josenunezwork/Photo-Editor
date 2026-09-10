import { checkedRgba8BufferByteLength } from '@/lib/dimensions';
import type { Rgba8Pixels } from '@/lib/export/pngWriter';

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 255]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** The writer's exact format. Other PNG encodings still use the browser decoder. */
export function isRgba8Png(bytes: Uint8Array): boolean {
  return bytes.length >= 33 && SIGNATURE.every((byte, index) => bytes[index] === byte)
    && bytes[24] === 8 && bytes[25] === 6 && bytes[26] === 0 && bytes[27] === 0 && bytes[28] === 0;
}

/**
 * Native project assets are already sRGB, non-interlaced RGBA8 PNGs. Decode
 * their stored samples without color conversion or premultiplication, including
 * RGB beneath zero alpha. No DOM, bitmap, canvas, or test codec is involved.
 */
export async function decodeRgba8Png(bytes: Uint8Array): Promise<Rgba8Pixels> {
  if (!isRgba8Png(bytes)) throw new Error('Expected a non-interlaced RGBA8 PNG image.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  const byteLength = checkedRgba8BufferByteLength(width, height, 'PNG image');
  const stride = width * 4;
  const expected = byteLength + height;
  let firstDataOffset = 0;
  let sawHeader = false;
  let sawEnd = false;
  let endedData = false;
  let compressedLength = 0;

  for (let offset = 8; offset < bytes.length;) {
    if (offset + 12 > bytes.length) throw new Error('Truncated PNG chunk.');
    const length = view.getUint32(offset);
    const end = offset + 12 + length;
    if (end > bytes.length) throw new Error('Truncated PNG chunk.');
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if (crc32(bytes.subarray(offset + 4, end - 4)) !== view.getUint32(end - 4)) {
      throw new Error('PNG chunk checksum does not match.');
    }
    if (!sawHeader && type !== 'IHDR') throw new Error('PNG header must be first.');
    if (type === 'IHDR') {
      if (sawHeader || length !== 13) throw new Error('Invalid PNG header.');
      sawHeader = true;
    } else if (type === 'IDAT') {
      if (endedData) throw new Error('PNG image data must be consecutive.');
      if (firstDataOffset === 0) firstDataOffset = offset;
      compressedLength += length;
    } else {
      if (firstDataOffset !== 0) endedData = true;
      if (type === 'IEND') {
        if (length !== 0 || end !== bytes.length) throw new Error('Invalid PNG end chunk.');
        sawEnd = true;
      } else if (type !== 'PLTE' && (bytes[offset + 4]! & 32) === 0) {
        throw new Error('Unsupported critical PNG chunk.');
      }
    }
    offset = end;
  }
  if (!sawEnd || compressedLength === 0) throw new Error('PNG image data is incomplete.');

  const scanlines = new Uint8Array(expected);
  let written = 0;
  // A second pass avoids retaining one JS object per IDAT chunk. Native
  // streaming decompression validates the zlib checksum and exact end of stream.
  let dataOffset = firstDataOffset;
  let payloadOffset = 0;
  const compressed = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      while (dataOffset + 12 <= bytes.length) {
        const length = view.getUint32(dataOffset);
        if (String.fromCharCode(...bytes.subarray(dataOffset + 4, dataOffset + 8)) !== 'IDAT') break;
        if (payloadOffset < length) {
          const size = Math.min(1024, length - payloadOffset);
          controller.enqueue(bytes.slice(dataOffset + 8 + payloadOffset, dataOffset + 8 + payloadOffset + size));
          payloadOffset += size;
          return;
        }
        dataOffset += length + 12;
        payloadOffset = 0;
      }
      controller.close();
    },
  });
  const reader = compressed.pipeThrough(new DecompressionStream('deflate')).getReader();
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      if (written + part.value.length > expected) throw new Error('PNG decoded data exceeds its dimensions.');
      scanlines.set(part.value, written);
      written += part.value.length;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  if (written !== expected) throw new Error('PNG decoded data does not match its dimensions.');

  const data = new Uint8Array(byteLength);
  let source = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = scanlines[source++]!;
    if (filter > 4) throw new Error('Invalid PNG scanline filter.');
    const row = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const left = x >= 4 ? data[row + x - 4]! : 0;
      const up = y > 0 ? data[row + x - stride]! : 0;
      const corner = y > 0 && x >= 4 ? data[row + x - stride - 4]! : 0;
      let predictor = 0;
      if (filter === 1) predictor = left;
      else if (filter === 2) predictor = up;
      else if (filter === 3) predictor = Math.floor((left + up) / 2);
      else if (filter === 4) {
        const estimate = left + up - corner;
        const dl = Math.abs(estimate - left);
        const du = Math.abs(estimate - up);
        const dc = Math.abs(estimate - corner);
        predictor = dl <= du && dl <= dc ? left : du <= dc ? up : corner;
      }
      data[row + x] = scanlines[source++]! + predictor;
    }
  }
  return { width, height, data };
}

/** Conservatively retain browser color/orientation handling for authored PNGs. */
export function canDecodePngWithoutColorConversion(bytes: Uint8Array): boolean {
  if (!isRgba8Png(bytes)) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if (['iCCP', 'gAMA', 'cHRM', 'cICP', 'eXIf', 'acTL'].includes(type)) return false;
    offset += length + 12;
  }
  return true;
}
