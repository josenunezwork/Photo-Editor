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
import { MAX_RGBA8_BUFFER_BYTES } from '@/lib/dimensions';
import type { ParsedPhotoshopDocument } from '@/lib/project/photoshop';
import { loadPhotoshop } from '@/lib/project/photoshopLoader';

import { isTiffSignature } from './openableImageFile';
import { decodeTiff } from './tiffDecoder';

const TAG_IMAGE_SOURCE_DATA = 37724;
const TAG_BITS_PER_SAMPLE = 258;
const TAG_PHOTOMETRIC = 262;
const TAG_ORIENTATION = 274;
const MAX_IFD_ENTRIES = 4_096;
const BLOCK_HEADER = 'Adobe Photoshop Document Data Block\0';
/** The TIFF decoder's own ceiling: wider files never reach the layer reader. */
const MAX_DIMENSION = 32_767;
/** Per-channel slack, in 8-bit premultiplied levels, between our stack composite and Photoshop's. */
const COMPOSITE_TOLERANCE = 3;
/** The PSD reader's own file ceiling (`MAX_PHOTOSHOP_FILE_BYTES`): a larger layered TIFF opens flat. */
export const MAX_LAYERED_TIFF_FILE_BYTES = 512 * 1024 * 1024;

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
 * Where the first image directory says tag 37724 lies, read through two small slices so a flat TIFF
 * is never loaded whole for this check. The place is the file's own word: nothing here checks it.
 */
async function findImageSourceData(file: Blob): Promise<{ readonly offset: number; readonly length: number } | null> {
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (head.length < 8) return null;
  const little = head[0] === 0x49 && head[1] === 0x49;
  if (!little && !(head[0] === 0x4d && head[1] === 0x4d)) return null;
  const headView = new DataView(head.buffer);
  if (headView.getUint16(2, little) !== 42) return null;
  const ifd = headView.getUint32(4, little);
  if (ifd + 2 > file.size) return null;
  const count = new DataView(await file.slice(ifd, ifd + 2).arrayBuffer()).getUint16(0, little);
  if (count === 0 || count > MAX_IFD_ENTRIES || ifd + 2 + count * 12 > file.size) return null;
  const entries = new DataView(await file.slice(ifd + 2, ifd + 2 + count * 12).arrayBuffer());
  for (let at = 0; at < count * 12; at += 12) {
    if (entries.getUint16(at, little) === TAG_IMAGE_SOURCE_DATA) {
      return { offset: entries.getUint32(at + 8, little), length: entries.getUint32(at + 4, little) };
    }
  }
  return null;
}

/** Whether the first image directory names tag 37724. Never throws for file content. */
export async function tiffHasPhotoshopLayerTag(file: Blob): Promise<boolean> {
  try {
    return await findImageSourceData(file) !== null;
  } catch {
    return false;
  }
}

/** 8, 16 and 32 bits per channel. An Intel-order file spells them backwards. */
const LAYER_BLOCK_KEYS: ReadonlySet<string> = new Set(['Layr', 'Lr16', 'Lr32', 'ryaL', '61rL', '23rL']);
/** Photoshop writes fewer than ten; a damaged file could name millions of empty ones. */
const MAX_BLOCKS_LOOKED_AT = 64;

/**
 * Whether a TIFF holds Photoshop layers, also ones {@link readTiffPhotoshopLayersFromFile} cannot use. Its first image
 * is the finished picture, so a copy made from that alone loses them. Reads the head of each block, never a layer.
 * A file that breaks off, or whose blocks make no sense, may have held some and counts as such. Throws when it cannot be read.
 */
export async function tiffHoldsPhotoshopLayers(file: Blob): Promise<boolean> {
  const source = await findImageSourceData(file);
  // Data shorter than its own heading has no room for a layer.
  if (!source || source.length < BLOCK_HEADER.length) return false;
  const end = source.offset + source.length;
  let at = source.offset + BLOCK_HEADER.length;
  if (end > file.size || ascii(new Uint8Array(await file.slice(source.offset, at).arrayBuffer()), 0, BLOCK_HEADER.length) !== BLOCK_HEADER) return true;
  for (let block = 0; at + 14 <= end; block += 1) {
    const head = new Uint8Array(await file.slice(at, at + 14).arrayBuffer());
    const signature = ascii(head, 0, 4);
    const little = signature === 'MIB8';
    if (block === MAX_BLOCKS_LOOKED_AT || (!little && signature !== '8BIM')) return true;
    const view = new DataView(head.buffer);
    const length = view.getUint32(8, little);
    // A layer block starts with its number of layers, negative when the picture's own transparency is among them.
    if (length >= 2 && LAYER_BLOCK_KEYS.has(ascii(head, 4, 4)) && view.getInt16(12, little) !== 0) return true;
    if (at + 12 + length > end) return true;
    at += 12 + Math.ceil(length / 4) * 4;
  }
  return false;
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
 * every parse doubt (unsupported variant, corrupt records, a reader error, a lossy reader warning, no
 * raster layer, a visible stack that does not composite to the first image) is a `null`.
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
    // Any lossy reader warning means the layers would not reproduce the file (an omitted adjustment, fill
    // opacity, an unsupported effect, the reader's own composite stand-in); the flat first image is exact.
    if (parsed.warnings.some((warning) => warning.severity === 'lossy')) return null;
    if (!parsed.document.layers.some((layer) => layer.type === 'raster')) return null;
    const composite = { width: decoded.width, height: decoded.height, data: decoded.data };
    // Tools that re-render the first image can copy tag 37724 through unchanged; stale layers are not used.
    if (!layersMatchComposite(parsed, composite)) return null;
    // The stored name is the title the flat path would store, not the PSD reader's sanitised one.
    const document = { ...parsed.document, name: documentName };
    // They were just compared, more strictly than on screen.
    return { parsed: { ...parsed, canCompareLayers: false, document, compositeAsset: composite }, composite };
  } catch {
    return null;
  }
}

/**
 * The layers of a layered TIFF file, or `null` for any other file (not a TIFF, no tag 37724, above
 * `MAX_LAYERED_TIFF_FILE_BYTES`) and for every layered TIFF {@link readTiffPhotoshopLayers} doubts.
 * A flat TIFF costs a 4-byte read and two small directory reads; it is never loaded whole here.
 * Every surface that opens a file as layers (project ingest, a linked file's record, the editor's
 * File > Open and drop) goes through this one gate, so they agree on which files keep their layers.
 */
export async function readTiffPhotoshopLayersFromFile(file: Blob, documentName: string): Promise<TiffLayeredImage | null> {
  try {
    if (file.size > MAX_LAYERED_TIFF_FILE_BYTES) return null;
    if (!isTiffSignature(new Uint8Array(await file.slice(0, 4).arrayBuffer()))) return null;
    if (!(await tiffHasPhotoshopLayerTag(file))) return null;
    return await readTiffPhotoshopLayers(new Uint8Array(await file.arrayBuffer()), documentName);
  } catch {
    return null;
  }
}

/**
 * Whether the visible layer stack composites to the TIFF's first image. Only stacks this can draw
 * exactly are judged (normal-blend rasters at whole-pixel offsets, no mask, clip, effect or transform,
 * inside pass-through or opaque normal groups); anything else is a doubt and returns false. Works one
 * row at a time, so the extra memory is one float row.
 */
export function layersMatchComposite(
  parsed: Pick<ParsedPhotoshopDocument, 'document' | 'layerAssets'>,
  composite: { readonly width: number; readonly height: number; readonly data: Uint8Array },
): boolean {
  const { width, height, data } = composite;
  const byId = new Map(parsed.document.layers.map((layer) => [layer.id, layer]));
  // 'bad' is a broken ancestor chain (unknown parentId, or deeper than the cap): a doubt, so the whole
  // import falls back flat rather than treating the layer as hidden.
  const visibility = (start: string): 'shown' | 'hidden' | 'bad' => {
    let id: string | null = start;
    for (let depth = 0; id !== null; depth += 1) {
      const layer = byId.get(id);
      if (layer === undefined || depth >= 256) return 'bad';
      if (!layer.visible) return 'hidden';
      id = layer.parentId;
    }
    return 'shown';
  };
  let paintedBytes = 0;
  const painted: { x: number; y: number; w: number; h: number; opacity: number; data: Uint8Array }[] = [];
  // Document layers run bottom to top, so painting in array order is Photoshop's order.
  for (const layer of parsed.document.layers) {
    const seen = visibility(layer.id);
    if (seen === 'bad') return false;
    if (seen === 'hidden') continue;
    if (layer.type === 'group') {
      if (layer.opacity !== 1 || (layer.blendMode !== 'pass-through' && layer.blendMode !== 'normal')) return false;
      if (layer.hasMask || layer.effects.length > 0 || layer.styles.length > 0 || layer.clipToBelow) return false;
      continue;
    }
    // Both are drawn alike: a see-through layer mixes in the picture's own values, as below.
    if (layer.type !== 'raster' || (layer.blendMode !== 'normal' && layer.blendMode !== 'legacy-normal')) return false;
    if (layer.hasMask || layer.clipToBelow || layer.blendIf || layer.quad || layer.rotation !== 0) return false;
    if (layer.effects.length > 0 || layer.styles.length > 0) return false;
    const asset = parsed.layerAssets[layer.id];
    if (!asset) return false;
    // Row by row needs all layers at once, and each is unpacked by reading it.
    paintedBytes += asset.width * asset.height * 4;
    if (paintedBytes > MAX_RGBA8_BUFFER_BYTES) return false;
    const pixels = asset.data;
    if (pixels.length !== asset.width * asset.height * 4) return false;
    if (layer.size.w !== asset.width || layer.size.h !== asset.height) return false;
    if (!Number.isInteger(layer.offset.x) || !Number.isInteger(layer.offset.y)) return false;
    painted.push({ x: layer.offset.x, y: layer.offset.y, w: asset.width, h: asset.height, opacity: layer.opacity, data: pixels });
  }
  const row = new Float32Array(width * 4);
  for (let y = 0; y < height; y += 1) {
    row.fill(0);
    for (const layer of painted) {
      const ly = y - layer.y;
      if (ly < 0 || ly >= layer.h) continue;
      const from = Math.max(0, layer.x);
      const to = Math.min(width, layer.x + layer.w);
      for (let x = from; x < to; x += 1) {
        const at = (ly * layer.w + (x - layer.x)) * 4;
        const alpha = (layer.data[at + 3]! / 255) * layer.opacity;
        if (alpha === 0) continue;
        const out = x * 4;
        const keep = 1 - alpha;
        // Premultiplied source-over, in 0..255 units.
        row[out] = layer.data[at]! * alpha + row[out]! * keep;
        row[out + 1] = layer.data[at + 1]! * alpha + row[out + 1]! * keep;
        row[out + 2] = layer.data[at + 2]! * alpha + row[out + 2]! * keep;
        row[out + 3] = 255 * alpha + row[out + 3]! * keep;
      }
    }
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      const out = x * 4;
      const alpha = data[at + 3]!;
      if (Math.abs(alpha - row[out + 3]!) > COMPOSITE_TOLERANCE) return false;
      for (let channel = 0; channel < 3; channel += 1) {
        if (Math.abs((data[at + channel]! * alpha) / 255 - row[out + channel]!) > COMPOSITE_TOLERANCE) return false;
      }
    }
  }
  return true;
}
