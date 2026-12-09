/**
 * Photoshop layers stored inside a TIFF (tag 37724, ImageSourceData).
 *
 * Photoshop saves a layered TIFF as an ordinary flattened first image plus, in tag 37724, the same
 * layer records a PSD keeps in its "layer and mask information" section. This module finds that
 * block, wraps it in a minimal PSD so the existing PSD reader (`parsePhotoshopBuffer`) builds the
 * layers, and keeps the TIFF's own decoded first image as the composite.
 *
 * The input is untrusted. Every offset and length is checked against the file before use; nothing is
 * allocated from a declared size except the synthetic PSD, whose size follows the checked layer block
 * and the already-validated TIFF dimensions. Anything unexpected returns `null`, and callers open the
 * flat image exactly as before. Supported today: big-endian '8BIM' blocks, 8-bit RGB, Orientation 1,
 * and no embedded profile (or an sRGB-equivalent one), so the layers and the composite agree.
 */
import type { ParsedPhotoshopDocument } from '@/lib/project/photoshop';
import { loadPhotoshop } from '@/lib/project/photoshopLoader';

import { decodeTiff } from './tiffDecoder';

const TAG_IMAGE_SOURCE_DATA = 37724;
const TAG_BITS_PER_SAMPLE = 258;
const TAG_PHOTOMETRIC = 262;
const TAG_ORIENTATION = 274;
const MAX_IFD_ENTRIES = 4_096;
const BLOCK_HEADER = 'Adobe Photoshop Document Data Block\0';
/** The TIFF decoder's own ceiling: wider files never reach the layer reader. */
const MAX_DIMENSION = 32_767;

/** The layer records of a layered TIFF, plus the first-image facts that decide whether they are usable. */
export interface TiffPhotoshopLayerBlock {
  /** The 'Layr' payload: a PSD layer info section without its length field. A view into the file. */
  readonly layerInfo: Uint8Array;
  readonly bitsPerSample: number;
  readonly photometric: number;
  readonly orientation: number;
}

export interface TiffLayeredImage {
  /** The layers, read by the PSD reader. `compositeAsset` is the TIFF's own decoded first image. */
  readonly parsed: ParsedPhotoshopDocument;
  /** The TIFF's first image, straight-alpha RGBA (the same pixels the flat path decodes). */
  readonly composite: { readonly width: number; readonly height: number; readonly data: Uint8Array };
}

function ascii(bytes: Uint8Array, at: number, length: number): string {
  let text = '';
  for (let index = 0; index < length; index += 1) text += String.fromCharCode(bytes[at + index]!);
  return text;
}

/**
 * Finds the Photoshop layer block in the first image directory. Never throws; `null` when the file is
 * not a classic TIFF, has no tag 37724, or the tag is not a well-formed big-endian Photoshop block.
 */
export function findTiffPhotoshopLayerBlock(bytes: Uint8Array): TiffPhotoshopLayerBlock | null {
  if (bytes.length < 8) return null;
  const little = bytes[0] === 0x49 && bytes[1] === 0x49;
  if (!little && !(bytes[0] === 0x4d && bytes[1] === 0x4d)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const inFile = (offset: number, length: number) => Number.isSafeInteger(offset) && offset >= 0 && length >= 0 && offset + length <= bytes.length;
  if (view.getUint16(2, little) !== 42) return null;
  const ifd = view.getUint32(4, little);
  if (!inFile(ifd, 2)) return null;
  const count = view.getUint16(ifd, little);
  if (count === 0 || count > MAX_IFD_ENTRIES || !inFile(ifd + 2, count * 12)) return null;

  let source = null as { offset: number; length: number } | null;
  let bitsPerSample = 1;
  let photometric = -1;
  let orientation = 1;
  for (let index = 0; index < count; index += 1) {
    const at = ifd + 2 + index * 12;
    const tag = view.getUint16(at, little);
    const type = view.getUint16(at + 2, little);
    const valueCount = view.getUint32(at + 4, little);
    if (tag === TAG_IMAGE_SOURCE_DATA) {
      // BYTE or UNDEFINED only; a count of 4 or less would sit inline and cannot hold a block.
      if ((type !== 1 && type !== 7) || valueCount <= 4) return null;
      const offset = view.getUint32(at + 8, little);
      if (!inFile(offset, valueCount)) return null;
      source = { offset, length: valueCount };
    } else if (tag === TAG_BITS_PER_SAMPLE || tag === TAG_PHOTOMETRIC || tag === TAG_ORIENTATION) {
      if (type !== 3 || valueCount < 1) return null;
      // SHORT values: up to two sit inline, more live at the offset. Only the first is read.
      const valueAt = valueCount <= 2 ? at + 8 : view.getUint32(at + 8, little);
      if (!inFile(valueAt, 2)) return null;
      const value = view.getUint16(valueAt, little);
      if (tag === TAG_BITS_PER_SAMPLE) bitsPerSample = value;
      else if (tag === TAG_PHOTOMETRIC) photometric = value;
      else orientation = value;
    }
  }
  if (!source) return null;

  const end = source.offset + source.length;
  let at = source.offset;
  if (source.length < BLOCK_HEADER.length || ascii(bytes, at, BLOCK_HEADER.length) !== BLOCK_HEADER) return null;
  at += BLOCK_HEADER.length;
  // Each block costs at least 12 bytes, so the walk is bounded by the tag's length.
  while (at + 12 <= end) {
    const signature = ascii(bytes, at, 4);
    // 'MIB8' is the little-endian spelling Photoshop writes in Intel-order TIFFs: not read here.
    if (signature !== '8BIM') return null;
    const key = ascii(bytes, at + 4, 4);
    const length = new DataView(bytes.buffer, bytes.byteOffset + at + 8, 4).getUint32(0, false);
    const dataAt = at + 12;
    if (length > end - dataAt) return null;
    if (key === 'Layr') {
      return { layerInfo: bytes.subarray(dataAt, dataAt + length), bitsPerSample, photometric, orientation };
    }
    at = dataAt + Math.ceil(length / 4) * 4;
  }
  return null;
}

/**
 * Whether the first image directory names tag 37724, read through two small slices so a flat TIFF
 * is never loaded whole for this check. Never throws for file content.
 */
export async function tiffHasPhotoshopLayerTag(file: Blob): Promise<boolean> {
  try {
    const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    if (head.length < 8) return false;
    const little = head[0] === 0x49 && head[1] === 0x49;
    if (!little && !(head[0] === 0x4d && head[1] === 0x4d)) return false;
    const headView = new DataView(head.buffer);
    if (headView.getUint16(2, little) !== 42) return false;
    const ifd = headView.getUint32(4, little);
    if (ifd + 2 > file.size) return false;
    const count = new DataView(await file.slice(ifd, ifd + 2).arrayBuffer()).getUint16(0, little);
    if (count === 0 || count > MAX_IFD_ENTRIES || ifd + 2 + count * 12 > file.size) return false;
    const entries = new DataView(await file.slice(ifd + 2, ifd + 2 + count * 12).arrayBuffer());
    for (let index = 0; index < count; index += 1) {
      if (entries.getUint16(index * 12, little) === TAG_IMAGE_SOURCE_DATA) return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * A minimal 8-bit RGB PSD around `layerInfo`: empty colour-mode data and resources, the layer info,
 * no global mask, and an all-zero run-length composite (the real composite is the TIFF's own image,
 * so the stand-in costs about 2 bytes per 128 pixels instead of a full raw copy).
 */
export function wrapLayerInfoAsPsd(layerInfo: Uint8Array, width: number, height: number): Uint8Array {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > MAX_DIMENSION || height > MAX_DIMENSION) {
    throw new RangeError('Layered TIFF dimensions are out of range.');
  }
  const channels = 3;
  const layerInfoLength = layerInfo.length + (layerInfo.length % 2);
  const runs = Math.ceil(width / 128);
  const rowBytes = runs * 2;
  const rows = height * channels;
  const size = 26 + 4 + 4 + 4 + 4 + layerInfoLength + 4 + 2 + rows * 2 + rows * rowBytes;
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  out.set([0x38, 0x42, 0x50, 0x53], 0); // '8BPS'
  view.setUint16(4, 1);
  view.setUint16(12, channels);
  view.setUint32(14, height);
  view.setUint32(18, width);
  view.setUint16(22, 8);
  view.setUint16(24, 3); // RGB
  let at = 26;
  view.setUint32(at, 0); // colour mode data
  view.setUint32(at + 4, 0); // image resources
  view.setUint32(at + 8, 4 + layerInfoLength + 4); // layer and mask information
  view.setUint32(at + 12, layerInfoLength);
  at += 16;
  out.set(layerInfo, at);
  at += layerInfoLength;
  view.setUint32(at, 0); // global layer mask info
  at += 4;
  view.setUint16(at, 1); // RLE
  at += 2;
  for (let row = 0; row < rows; row += 1, at += 2) view.setUint16(at, rowBytes);
  for (let row = 0; row < rows; row += 1) {
    let left = width;
    while (left > 0) {
      const run = Math.min(128, left);
      // PackBits: 257 - n repeats the next byte n times (n >= 2); 0 copies one literal byte.
      out[at] = run === 1 ? 0 : 257 - run;
      out[at + 1] = 0;
      at += 2;
      left -= run;
    }
  }
  return out;
}

/**
 * The layers of a layered TIFF, or `null` to open the flat image. Never throws for file content:
 * every parse doubt (unsupported variant, corrupt records, a reader error, no raster layer, a size
 * that disagrees with the first image) is a `null`.
 */
export async function readTiffPhotoshopLayers(bytes: Uint8Array, documentName: string): Promise<TiffLayeredImage | null> {
  const block = findTiffPhotoshopLayerBlock(bytes);
  if (!block || block.bitsPerSample !== 8 || block.photometric !== 2 || block.orientation !== 1) return null;
  try {
    const decoded = decodeTiff(bytes);
    if (decoded.colourProfile !== 'none' && decoded.colourProfile !== 'srgb') return null;
    const psd = wrapLayerInfoAsPsd(block.layerInfo, decoded.width, decoded.height);
    const { parsePhotoshopBuffer } = await loadPhotoshop();
    const parsed = parsePhotoshopBuffer(psd, { documentName });
    if (parsed.header.width !== decoded.width || parsed.header.height !== decoded.height) return null;
    // The reader substitutes its own composite when no raster layer survives; that one is the stand-in.
    if (parsed.warnings.some((warning) => warning.code === 'composite-fallback')) return null;
    if (!parsed.document.layers.some((layer) => layer.type === 'raster')) return null;
    const composite = { width: decoded.width, height: decoded.height, data: decoded.data };
    return { parsed: { ...parsed, compositeAsset: composite }, composite };
  } catch {
    return null;
  }
}
