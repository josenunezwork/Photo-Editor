import jpeg from 'jpeg-js';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { dimensions, LIMITS } from './contract';
import { JpegTables } from './jpegAdmission';

export interface SourceInfo { format: 'png' | 'jpeg'; width: number; height: number }
export interface Raster extends SourceInfo { data: Uint8Array }
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CRC = Uint32Array.from({ length: 256 }, (_, index) => {
  let n = index;
  for (let bit = 0; bit < 8; bit++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});

export function crc32(bytes: Uint8Array): number {
  let n = 0xffffffff;
  for (const byte of bytes) n = CRC[(n ^ byte) & 255]! ^ (n >>> 8);
  return (n ^ 0xffffffff) >>> 0;
}

function pngInfo(bytes: Buffer): SourceInfo {
  let width = 0, height = 0, color = -1, palette = 0, data = false, dataEnded = false, end = false;
  const seen = new Set<string>();
  for (let offset = 8; offset < bytes.length;) {
    if (offset + 12 > bytes.length) throw new Error('png-truncated-chunk');
    const length = bytes.readUInt32BE(offset), next = offset + length + 12;
    if (next > bytes.length) throw new Error('png-truncated-chunk');
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    const chunk = bytes.subarray(offset + 8, next - 4);
    if (!/^[A-Za-z]{4}$/u.test(type) || crc32(bytes.subarray(offset + 4, next - 4)) !== bytes.readUInt32BE(next - 4)) {
      throw new Error('png-invalid-chunk-or-checksum');
    }
    if (!seen.size && type !== 'IHDR') throw new Error('png-header-not-first');
    if (['iCCP', 'gAMA', 'cHRM', 'cICP', 'mDCV', 'cLLI', 'eXIf', 'acTL', 'fcTL', 'fdAT'].includes(type)) {
      throw new Error('png-colour-orientation-animation-unsupported: ' + type);
    }
    if (type !== 'IDAT' && seen.has(type)) throw new Error('png-duplicate-chunk');
    if (data && type !== 'IDAT') dataEnded = true;
    if (type === 'IHDR') {
      if (length !== 13) throw new Error('png-invalid-header');
      width = chunk.readUInt32BE(0); height = chunk.readUInt32BE(4); color = chunk[9]!;
      dimensions(width, height, 'source');
      if (chunk[8] !== 8 || ![0, 2, 3, 4, 6].includes(color) || chunk[10] !== 0 || chunk[11] !== 0 || chunk[12] !== 0) {
        throw new Error('png-requires-8-bit-noninterlaced');
      }
    } else if (type === 'PLTE') {
      if (data || ![2, 3, 6].includes(color) || length < 3 || length > 768 || length % 3) throw new Error('png-invalid-palette');
      palette = length / 3;
    } else if (type === 'tRNS') {
      if (data || (color === 3 ? !palette || length < 1 || length > palette
        : color === 0 ? length !== 2 || chunk.readUInt16BE(0) > 255
          : color === 2 ? length !== 6 || [0, 2, 4].some(i => chunk.readUInt16BE(i) > 255) : true)) {
        throw new Error('png-invalid-transparency');
      }
    } else if (type === 'IDAT') {
      if (dataEnded || (color === 3 && !palette)) throw new Error('png-invalid-data-order');
      data = true;
    } else if (type === 'IEND') {
      if (length || !data || next !== bytes.length) throw new Error('png-invalid-end');
      end = true;
    } else if (type === 'sRGB') {
      if (data || seen.has('PLTE') || length !== 1 || chunk[0]! > 3) throw new Error('png-invalid-srgb');
    } else if (type === 'pHYs') {
      if (data || length !== 9 || chunk[8]! > 1) throw new Error('png-invalid-density');
    } else {
      throw new Error('png-unsupported-chunk: ' + type);
    }
    seen.add(type); offset = next;
  }
  if (!end) throw new Error('png-missing-end');
  return { format: 'png', width, height };
}

/** Validate the complete single-scan baseline container before jpeg-js allocates. */
function jpegInfo(bytes: Buffer): SourceInfo {
  let offset = 2, width = 0, height = 0, components = 0, scans = 0, segments = 0, ended = false;
  let jfif = false;
  const scanIds = new Set<number>(), ids = new Set<number>(), quantization = new Set<number>(), tables = new JpegTables();
  while (offset < bytes.length) {
    if (++segments > 4096 || bytes[offset++] !== 255) throw new Error('jpeg-invalid-marker');
    while (offset < bytes.length && bytes[offset] === 255) offset++;
    const marker = bytes[offset++];
    if (marker === 0xd9) {
      if (offset !== bytes.length || !scans) throw new Error('jpeg-trailing-or-empty');
      ended = true; break;
    }
    if (offset + 2 > bytes.length || marker === undefined) throw new Error('jpeg-truncated');
    const length = bytes.readUInt16BE(offset), next = offset + length;
    if (length < 2 || next > bytes.length) throw new Error('jpeg-invalid-segment');
    const chunk = bytes.subarray(offset + 2, next);
    if (marker >= 0xe0 && marker <= 0xef) {
      // EXIF/XMP/ICC/Adobe and unknown APP markers require interpretation this
      // CLI does not perform. JFIF alone explicitly identifies native YCbCr.
      if (marker !== 0xe0 || jfif || width || chunk.length < 14 || chunk.toString('ascii', 0, 5) !== 'JFIF\0'
        || chunk[5] !== 1 || chunk[6]! > 2 || chunk[7]! > 2
        || chunk.length !== 14 + 3 * chunk[12]! * chunk[13]!) throw new Error('jpeg-metadata-unsupported');
      jfif = true;
    } else if (marker === 0xc0) {
      if (width || chunk.length < 6 || chunk[0] !== 8) throw new Error('jpeg-invalid-frame');
      height = chunk.readUInt16BE(1); width = chunk.readUInt16BE(3); components = chunk[5]!;
      dimensions(width, height, 'source');
      if (![1, 3].includes(components) || chunk.length !== 6 + components * 3) throw new Error('jpeg-components-unsupported');
      for (let i = 0; i < components; i++) {
        const id = chunk[6 + i * 3]!, sampling = chunk[7 + i * 3]!, table = chunk[8 + i * 3]!;
        if (ids.has(id) || (sampling >> 4) < 1 || (sampling >> 4) > 4 || (sampling & 15) < 1 || (sampling & 15) > 4 || table > 3) {
          throw new Error('jpeg-invalid-components');
        }
        ids.add(id); quantization.add(table);
      }
      if (components === 3 && [...ids].join(',') !== '1,2,3') throw new Error('jpeg-colour-model-ambiguous');
      if (components === 3 && !jfif) throw new Error('jpeg-jfif-required-for-colour');
    } else if (marker === 0xda) {
      // One interleaved scan, or a sequential baseline split into several scans that
      // together cover every frame component exactly once (optimised-Huffman output).
      if (!width || chunk.length < 4 || chunk[0]! < 1 || chunk[0]! > components || chunk.length !== 4 + 2 * chunk[0]!
        || chunk[chunk.length - 3] !== 0 || chunk[chunk.length - 2] !== 63 || chunk[chunk.length - 1] !== 0) {
        throw new Error('jpeg-invalid-scan');
      }
      for (const table of quantization) tables.requireQuantization(table);
      for (let i = 0; i < chunk[0]!; i++) {
        const id = chunk[1 + i * 2]!;
        const table = chunk[2 + i * 2]!;
        if (!ids.has(id) || scanIds.has(id)) throw new Error('jpeg-invalid-scan-component');
        tables.requireHuffman(table);
        scanIds.add(id);
      }
      scans++; offset = next;
      while (offset < bytes.length) {
        if (bytes[offset] !== 255) { offset++; continue; }
        const second = bytes[offset + 1];
        if (second === 0 || (second !== undefined && second >= 0xd0 && second <= 0xd7)) { offset += 2; continue; }
        break;
      }
      continue;
    } else if (marker === 0xdb || marker === 0xc4) {
      if (scans) throw new Error('jpeg-table-after-scan');
      if (marker === 0xdb) tables.defineQuantization(chunk);
      else tables.defineHuffman(chunk);
    } else if (![0xdd, 0xfe].includes(marker)) {
      throw new Error('jpeg-unsupported-marker');
    } else if (marker === 0xdd && length !== 4) throw new Error('jpeg-invalid-restart-interval');
    offset = next;
  }
  if (!ended || !width) throw new Error('jpeg-missing-end-or-frame');
  if (scanIds.size !== components) throw new Error('jpeg-invalid-scan-component');
  return { format: 'jpeg', width, height };
}

export function inspectSource(bytes: Buffer): SourceInfo {
  if (bytes.length < 12 || bytes.length > LIMITS.sourceBytes) throw new Error('source-byte-limit-or-truncated');
  if (bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return pngInfo(bytes);
  if (bytes[0] === 255 && bytes[1] === 0xd8) return jpegInfo(bytes);
  throw new Error('source-format-unsupported');
}

export async function decodeSource(bytes: Buffer): Promise<Raster> {
  const info = inspectSource(bytes);
  const decoded = info.format === 'png' ? await decodePngPixels(bytes) : jpeg.decode(bytes, {
    useTArray: true, formatAsRGBA: true, tolerantDecoding: false,
    maxResolutionInMP: LIMITS.sourcePixels / 1e6, maxMemoryUsageInMB: 256,
  });
  if (decoded.width !== info.width || decoded.height !== info.height || decoded.data.length !== info.width * info.height * 4) {
    throw new Error('decoder-dimension-mismatch');
  }
  return { ...info, data: decoded.data };
}
