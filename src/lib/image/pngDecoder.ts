import { checkedRgba16BufferByteLength, checkedRgba8BufferByteLength } from '@/lib/dimensions';
import type { Rgba8Pixels } from '@/lib/export/pngWriter';
import { Unzlib } from 'fflate';

export interface Rgba16Pixels {
  readonly width: number;
  readonly height: number;
  /** Straight-alpha sRGB RGBA, 16 bits per channel (0..65535), row-major. */
  readonly data: Uint16Array;
}

export class PngDecodeError extends Error {}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
/** Slicing-by-8 CRC32 tables: 8 x 256 entries; table 0 is the classic byte table. */
const CRC_TABLES = /* @__PURE__ */ (() => {
  const tables = new Uint32Array(8 * 256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    tables[index] = value >>> 0;
  }
  for (let index = 0; index < 256; index += 1) {
    let value = tables[index]!;
    for (let table = 1; table < 8; table += 1) {
      value = tables[value & 255]! ^ (value >>> 8);
      tables[table * 256 + index] = value >>> 0;
    }
  }
  return tables;
})();

/**
 * Adam7 pass geometry: x origin, y origin, x step, y step. A pass with no
 * pixels at this image size contributes no scanlines at all — not an empty
 * one — which is why every consumer below tests `passWidth`/`passHeight` first.
 */
const ADAM7_PASSES = [
  [0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2],
] as const;

/**
 * The colour types this decoder can reproduce byte-exactly in RGBA8, with the
 * bit depths it accepts for each. 16-bit samples are deliberately absent: the
 * destination is an 8-bit surface, so any 16-bit source needs a reduction rule,
 * and this decoder will not invent one and call the result exact. Those images
 * keep the browser decode path (see `canDecodePngWithoutColorConversion`).
 */
const SUPPORTED_DEPTHS: Readonly<Record<number, readonly number[]>> = {
  0: [1, 2, 4, 8],
  2: [8],
  3: [1, 2, 4, 8],
  4: [8],
  6: [8],
};

/** Colour types that may carry 16-bit samples in PNG (palette type 3 is 8-bit max by spec). */
const SUPPORTED_DEPTHS_16: Readonly<Record<number, readonly number[]>> = {
  0: [16],
  2: [16],
  4: [16],
  6: [16],
};

const CHANNELS: Readonly<Record<number, number>> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
/** Deflate expands at most about 1032:1, so one 64 KiB slice can emit at most about 64 MiB before the size check. */
const INFLATE_SLICE_BYTES = 64 * 1024;
const MAX_DEFLATE_EXPANSION = 1_032;

interface PngHeader {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  interlace: number;
}

interface ParsedPng {
  header: PngHeader;
  palette: Uint8Array | null;
  transparency: Uint8Array | null;
  /** Offset of the first IDAT chunk's length field. */
  firstDataOffset: number;
  /** Total IDAT payload bytes. */
  compressedLength: number;
}

interface Pass {
  xStart: number;
  yStart: number;
  xStep: number;
  yStep: number;
  width: number;
  height: number;
  rowBytes: number;
}

function crc32(bytes: Uint8Array): number {
  const t = CRC_TABLES;
  let crc = 0xffffffff;
  let i = 0;
  const end8 = bytes.length - 7;
  for (; i < end8; i += 8) {
    const lo = crc ^ (bytes[i]! | (bytes[i + 1]! << 8) | (bytes[i + 2]! << 16) | (bytes[i + 3]! << 24));
    crc = t[1792 + (lo & 255)]! ^ t[1536 + ((lo >>> 8) & 255)]! ^ t[1280 + ((lo >>> 16) & 255)]! ^ t[1024 + (lo >>> 24)]!
      ^ t[768 + bytes[i + 4]!]! ^ t[512 + bytes[i + 5]!]! ^ t[256 + bytes[i + 6]!]! ^ t[bytes[i + 7]!]!;
  }
  for (; i < bytes.length; i += 1) crc = t[(crc ^ bytes[i]!) & 255]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** The writer's exact format. Other PNG encodings still use {@link decodePngPixels}. */
export function isRgba8Png(bytes: Uint8Array): boolean {
  return bytes.length >= 33 && SIGNATURE.every((byte, index) => bytes[index] === byte)
    && bytes[24] === 8 && bytes[25] === 6 && bytes[26] === 0 && bytes[27] === 0 && bytes[28] === 0;
}

/**
 * Native project assets are already sRGB, non-interlaced RGBA8 PNGs. Decode
 * their stored samples without color conversion or premultiplication, including
 * RGB beneath zero alpha. No DOM, bitmap, canvas, or test codec is involved.
 *
 * Kept strict on purpose: a native asset outside the writer's format is an
 * archive integrity failure, and must be rejected rather than quietly widened
 * to the interchange decoder.
 */
export async function decodeRgba8Png(bytes: Uint8Array): Promise<Rgba8Pixels> {
  if (!isRgba8Png(bytes)) throw new PngDecodeError('Expected a non-interlaced RGBA8 PNG image.');
  return decodeParsedPng(bytes, parsePngStructure(bytes, { exactEnd: true }));
}

/**
 * Decode any still PNG this module supports — greyscale, truecolour, palette,
 * greyscale+alpha and RGBA, at bit depths 1/2/4/8, interlaced or not, with
 * `tRNS` transparency — into straight (non-premultiplied) RGBA8, including RGB
 * beneath zero alpha. No DOM, bitmap, canvas, or test codec is involved.
 *
 * Colour management is the caller's boundary, not this decoder's: it reads the
 * stored samples and applies no transform, so it is only correct for a source
 * that declares none. `canDecodePngWithoutColorConversion` is that gate.
 */
export async function decodePngPixels(bytes: Uint8Array): Promise<Rgba8Pixels> {
  return decodeParsedPng(bytes, parsePngStructure(bytes));
}

async function decodeParsedPng(bytes: Uint8Array, parsed: ParsedPng): Promise<Rgba8Pixels> {
  const { header, palette, transparency } = parsed;
  const { width, height, bitDepth, colorType, interlace } = header;
  const byteLength = checkedRgba8BufferByteLength(width, height, 'PNG image');
  const channels = CHANNELS[colorType]!;
  const passes = passLayout(width, height, interlace, channels * bitDepth);
  const expected = passes.reduce((total, pass) => total + pass.height * (1 + pass.rowBytes), 0);
  // The header is untrusted: a few bytes of image data under a huge declared size are refused here,
  // before the result and scanline buffers (up to 1 GiB together) are allocated for them.
  if ((parsed.compressedLength + 64) * MAX_DEFLATE_EXPANSION < expected) {
    throw new PngDecodeError('PNG image data is too short for its dimensions.');
  }
  const data = new Uint8Array(byteLength);
  // Rows are unfiltered as the inflater hands them over, so no whole-image scanline buffer is held beside
  // the result. The writer's own format (RGBA8, not interlaced) unfilters straight into the result; any
  // other format keeps only the current and the previous row and expands each row as it completes.
  const direct = colorType === 6 && bitDepth === 8 && interlace === 0;
  const unit = Math.max(1, Math.ceil(channels * bitDepth / 8));
  const keyed = transparency && colorType !== 3 ? readTransparencyKey(transparency, channels) : null;
  const rows = new ScanlineRows(passes, unit, direct ? data : null, (raw, pass, y) => {
    expandRow(raw, pass, y, header, palette, transparency, keyed, data);
  });
  // The inflate is synchronous now; yield one macrotask first, as the old stream reads did, so a caller that
  // staged several decodes (collection runtime, UI) keeps its scheduling order and the page can paint.
  await new Promise<void>(resolve => { setTimeout(resolve, 0); });
  inflateImageData(bytes, parsed.firstDataOffset, expected, parsed.compressedLength, part => { rows.write(part); });
  rows.finish();

  return { width, height, data };
}

/**
 * Opt-in 16-bit PNG gate (companion to {@link canDecodePngWithoutColorConversion}).
 * Returns true only for 16-bit still PNGs (greyscale, truecolour, greyscale+alpha, RGBA)
 * that declare no colour transform, orientation, animation, or unknown critical chunk.
 */
export function canDecodePng16WithoutColorConversion(bytes: Uint8Array): boolean {
  if (bytes.length < 33 || !SIGNATURE.every((byte, index) => bytes[index] === byte)) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (String.fromCharCode(...bytes.subarray(12, 16)) !== 'IHDR' || view.getUint32(8) !== 13) return false;
  const bitDepth = bytes[24]!;
  const colorType = bytes[25]!;
  if (!SUPPORTED_DEPTHS_16[colorType]?.includes(bitDepth)) return false;
  if (bytes[26] !== 0 || bytes[27] !== 0 || bytes[28]! > 1) return false;

  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if (type === 'IEND') break;
    if (['iCCP', 'gAMA', 'cHRM', 'cICP', 'eXIf', 'acTL'].includes(type)) return false;
    if (type !== 'IHDR' && type !== 'IDAT' && type !== 'PLTE'
      && (bytes[offset + 4]! & 32) === 0) return false;
    offset += length + 12;
  }
  return true;
}

/**
 * Opt-in 16-bit PNG decoder: decodes 16-bit greyscale, truecolour, greyscale+alpha, or RGBA
 * PNGs (interlaced or non-interlaced, with optional `tRNS` transparency) into straight-alpha
 * 16-bit RGBA (`Uint16Array`, 0..65535) without reducing to 8 bits.
 */
export async function decodePngPixels16(bytes: Uint8Array): Promise<Rgba16Pixels> {
  const parsed = parsePngStructure(bytes, { only16Bit: true });
  const { header, transparency } = parsed;
  const { width, height, bitDepth, colorType, interlace } = header;
  if (bitDepth !== 16) throw new PngDecodeError('Expected a 16-bit PNG image.');
  const byteLength = checkedRgba16BufferByteLength(width, height, 'PNG image');
  const channels = CHANNELS[colorType]!;
  const passes = passLayout(width, height, interlace, channels * 16);
  const expected = passes.reduce((total, pass) => total + pass.height * (1 + pass.rowBytes), 0);
  if ((parsed.compressedLength + 64) * MAX_DEFLATE_EXPANSION < expected) {
    throw new PngDecodeError('PNG image data is too short for its dimensions.');
  }
  const data = new Uint16Array(byteLength / 2);
  const unit = channels * 2;
  const keyed = transparency ? readTransparencyKey(transparency, channels) : null;
  const rows = new ScanlineRows(passes, unit, null, (raw, pass, y) => {
    expandRow16(raw, pass, y, header, keyed, data);
  });
  await yieldMacrotask();
  inflateImageData(bytes, parsed.firstDataOffset, expected, parsed.compressedLength, part => { rows.write(part); });
  rows.finish();

  return { width, height, data };
}

/**
 * Conservatively retain browser colour and orientation handling for authored
 * PNGs. A PNG that declares a colour transform (`iCCP`, `gAMA`, `cHRM`,
 * `cICP`), an orientation (`eXIf`) or animation (`acTL`), or that this module
 * cannot reproduce exactly (16-bit samples, an unknown critical chunk), is not
 * this decoder's to interpret and keeps its existing browser-decode path.
 */
export function canDecodePngWithoutColorConversion(bytes: Uint8Array): boolean {
  if (bytes.length < 33 || !SIGNATURE.every((byte, index) => bytes[index] === byte)) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (String.fromCharCode(...bytes.subarray(12, 16)) !== 'IHDR' || view.getUint32(8) !== 13) return false;
  const bitDepth = bytes[24]!;
  const colorType = bytes[25]!;
  if (!SUPPORTED_DEPTHS[colorType]?.includes(bitDepth)) return false;
  if (bytes[26] !== 0 || bytes[27] !== 0 || bytes[28]! > 1) return false;

  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if (type === 'IEND') break;
    if (['iCCP', 'gAMA', 'cHRM', 'cICP', 'eXIf', 'acTL'].includes(type)) return false;
    // An unknown critical chunk changes the pixels in a way this module cannot
    // model; `decodePngPixels` rejects it, so do not route the file here.
    if (type !== 'IHDR' && type !== 'IDAT' && type !== 'PLTE'
      && (bytes[offset + 4]! & 32) === 0) return false;
    offset += length + 12;
  }
  return true;
}

/**
 * Walk and validate every chunk once, collecting what the pixel pass needs. A picture ends at `IEND`: screenshot
 * croppers and web pages leave bytes behind it, and every viewer ignores them. `exactEnd` refuses them.
 */
function parsePngStructure(bytes: Uint8Array, { only16Bit = false, exactEnd = false } = {}): ParsedPng {
  if (bytes.length < 33 || !SIGNATURE.every((byte, index) => bytes[index] === byte)) {
    throw new PngDecodeError('Expected a PNG image.');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let header: PngHeader | null = null;
  let palette: Uint8Array | null = null;
  let transparency: Uint8Array | null = null;
  let firstDataOffset = 0;
  let sawEnd = false;
  let endedData = false;
  let compressedLength = 0;

  for (let offset = 8; offset < bytes.length;) {
    if (offset + 12 > bytes.length) throw new PngDecodeError('Truncated PNG chunk.');
    const length = view.getUint32(offset);
    const end = offset + 12 + length;
    if (end > bytes.length) throw new PngDecodeError('Truncated PNG chunk.');
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if (crc32(bytes.subarray(offset + 4, end - 4)) !== view.getUint32(end - 4)) {
      throw new PngDecodeError('PNG chunk checksum does not match.');
    }
    if (!header && type !== 'IHDR') throw new PngDecodeError('PNG header must be first.');
    if (type === 'IHDR') {
      if (header || length !== 13) throw new PngDecodeError('Invalid PNG header.');
      header = readHeader(view, offset + 8, only16Bit);
    } else if (type === 'IDAT') {
      if (endedData) throw new PngDecodeError('PNG image data must be consecutive.');
      if (firstDataOffset === 0) firstDataOffset = offset;
      compressedLength += length;
    } else {
      if (firstDataOffset !== 0) endedData = true;
      if (type === 'IEND') {
        if (length !== 0 || (exactEnd && end !== bytes.length)) throw new PngDecodeError('Invalid PNG end chunk.');
        sawEnd = true;
        break;
      } else if (type === 'PLTE') {
        if (palette || length === 0 || length % 3 !== 0) throw new PngDecodeError('Invalid PNG palette.');
        palette = bytes.subarray(offset + 8, end - 4);
      } else if (type === 'tRNS') {
        transparency = bytes.subarray(offset + 8, end - 4);
      } else if ((bytes[offset + 4]! & 32) === 0) {
        throw new PngDecodeError('Unsupported critical PNG chunk.');
      }
    }
    offset = end;
  }

  if (!header) throw new PngDecodeError('PNG header must be first.');
  if (!sawEnd || compressedLength === 0) throw new PngDecodeError('PNG image data is incomplete.');
  if (header.colorType === 3 && !palette) throw new PngDecodeError('Invalid PNG palette.');

  return { header, palette, transparency, firstDataOffset, compressedLength };
}

function readHeader(view: DataView, offset: number, only16Bit = false): PngHeader {
  const header: PngHeader = {
    width: view.getUint32(offset),
    height: view.getUint32(offset + 4),
    bitDepth: view.getUint8(offset + 8),
    colorType: view.getUint8(offset + 9),
    interlace: view.getUint8(offset + 12),
  };

  const allowed = only16Bit ? SUPPORTED_DEPTHS_16 : SUPPORTED_DEPTHS;
  if (!allowed[header.colorType]?.includes(header.bitDepth)
    || view.getUint8(offset + 10) !== 0 || view.getUint8(offset + 11) !== 0 || header.interlace > 1) {
    // 16-bit samples land here deliberately on the 8-bit path: see SUPPORTED_DEPTHS.
    throw new PngDecodeError('Unsupported PNG image format.');
  }

  return header;
}

function passLayout(width: number, height: number, interlace: number, bitsPerPixel: number): Pass[] {
  const geometry = interlace === 1 ? ADAM7_PASSES : ([[0, 0, 1, 1]] as const);
  const passes: Pass[] = [];

  for (const [xStart, yStart, xStep, yStep] of geometry) {
    const passWidth = Math.ceil(Math.max(0, width - xStart) / xStep);
    const passHeight = Math.ceil(Math.max(0, height - yStart) / yStep);
    if (passWidth === 0 || passHeight === 0) continue;
    passes.push({
      xStart, yStart, xStep, yStep,
      width: passWidth,
      height: passHeight,
      rowBytes: Math.ceil(passWidth * bitsPerPixel / 8),
    });
  }

  return passes;
}

/**
 * Synchronous bounded inflate of the IDAT payloads (a second pass avoids retaining one JS object per chunk).
 * Input is pushed in 64 KiB slices and output is size-checked before it is consumed, so a small bomb cannot
 * expand past the declared dimensions. fflate's Unzlib neither verifies the zlib Adler-32 nor detects
 * trailing bytes, so the Adler-32 of the output is computed here and compared with the last four payload
 * bytes: a tampered, truncated or over-long stream cannot decode.
 */
function inflateImageData(
  bytes: Uint8Array,
  firstDataOffset: number,
  expected: number,
  compressedLength: number,
  consume: (part: Uint8Array) => void,
): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let written = 0;
  let a = 1;
  let b = 0;
  const tail = new Uint8Array(4);
  let fed = 0;
  const stream = new Unzlib((chunk) => {
    if (written + chunk.length > expected) throw new PngDecodeError('PNG decoded data exceeds its dimensions.');
    // Adler-32, reduced every 5,552 bytes (the largest span that cannot overflow 32 bits).
    for (let start = 0; start < chunk.length; start += 5552) {
      const end = Math.min(chunk.length, start + 5552);
      for (let i = start; i < end; i += 1) {
        a += chunk[i]!;
        b += a;
      }
      a %= 65521;
      b %= 65521;
    }
    consume(chunk);
    written += chunk.length;
  });
  try {
    let dataOffset = firstDataOffset;
    while (dataOffset + 12 <= bytes.length) {
      const length = view.getUint32(dataOffset);
      if (
        bytes[dataOffset + 4] !== 0x49 || bytes[dataOffset + 5] !== 0x44 ||
        bytes[dataOffset + 6] !== 0x41 || bytes[dataOffset + 7] !== 0x54
      ) break;
      for (let payloadOffset = 0; payloadOffset < length;) {
        const size = Math.min(INFLATE_SLICE_BYTES, length - payloadOffset);
        const start = dataOffset + 8 + payloadOffset;
        const slice = bytes.subarray(start, start + size);
        for (let i = Math.max(0, size - 4); i < size; i += 1) {
          tail[0] = tail[1]!; tail[1] = tail[2]!; tail[2] = tail[3]!; tail[3] = slice[i]!;
        }
        fed += size;
        payloadOffset += size;
        stream.push(slice, fed === compressedLength);
      }
      dataOffset += length + 12;
    }
    if (fed !== compressedLength || fed < 6) throw new PngDecodeError('Invalid compressed PNG data.');
  } catch (error) {
    if (error instanceof PngDecodeError) throw error;
    throw new PngDecodeError('Invalid compressed PNG data.', { cause: error });
  }
  if (written !== expected) throw new PngDecodeError('PNG decoded data does not match its dimensions.');
  const adler = (((b << 16) | a) >>> 0);
  const stored = ((tail[0]! << 24) | (tail[1]! << 16) | (tail[2]! << 8) | tail[3]!) >>> 0;
  if (adler !== stored) throw new PngDecodeError('Invalid compressed PNG data.');
}

/**
 * Takes the inflated scanline stream in arbitrary pieces and reverses each row's filter as its bytes
 * arrive. A wrong filter byte or palette index is reported by `finish`, after the compressed stream
 * itself has been checked, in the order a pass-at-a-time decode reports them: within one pass a bad
 * filter byte anywhere outranks a bad palette index.
 */
class ScanlineRows {
  private passIndex = 0;
  private y = 0;
  /** Bytes of the current row already unfiltered; -1 while the row's filter byte is still to come. */
  private x = -1;
  private filter = 0;
  private current: Uint8Array;
  private previous: Uint8Array;
  private failure: PngDecodeError | null = null;
  private paletteFailure: PngDecodeError | null = null;

  constructor(
    private readonly passes: readonly Pass[],
    private readonly unit: number,
    /** The result itself when rows land in it unexpanded; otherwise two row buffers are used. */
    private readonly direct: Uint8Array | null,
    private readonly completeRow: (raw: Uint8Array, pass: Pass, y: number) => void,
  ) {
    const widest = direct ? 0 : passes.reduce((most, pass) => Math.max(most, pass.rowBytes), 0);
    this.current = direct ?? new Uint8Array(widest);
    this.previous = direct ?? new Uint8Array(widest);
  }

  write(part: Uint8Array): void {
    const length = part.length;
    let offset = 0;

    while (offset < length && !this.failure) {
      const pass = this.passes[this.passIndex];
      if (!pass) return;
      if (this.x < 0) {
        this.filter = part[offset++]!;
        if (this.filter > 4) {
          this.failure = new PngDecodeError('Invalid PNG scanline filter.');
          return;
        }
        this.x = 0;
        continue;
      }
      const rowBytes = pass.rowBytes;
      const take = Math.min(length - offset, rowBytes - this.x);
      const row = this.direct ? this.y * rowBytes : 0;
      unfilterSpan(
        this.filter, this.y === 0, part, offset,
        this.current, row, this.previous, row - (this.direct ? rowBytes : 0),
        this.x, this.x + take, this.unit,
      );
      offset += take;
      this.x += take;
      if (this.x === rowBytes) this.endRow(pass);
    }
  }

  finish(): void {
    const failure = this.failure ?? this.paletteFailure;
    if (failure) throw failure;
  }

  private endRow(pass: Pass): void {
    if (!this.direct) {
      if (!this.paletteFailure) {
        try {
          this.completeRow(this.current, pass, this.y);
        } catch (error) {
          if (!(error instanceof PngDecodeError)) throw error;
          this.paletteFailure = error;
        }
      }
      const finished = this.current;
      this.current = this.previous;
      this.previous = finished;
    }
    this.x = -1;
    this.y += 1;
    if (this.y === pass.height) {
      this.y = 0;
      this.passIndex += 1;
      this.failure = this.paletteFailure;
    }
  }
}

/**
 * Reverse one row's filter for bytes `from`..`to` of that row, reading the filtered bytes at
 * `source[offset]` onward. `first` marks the first row of a pass, which has no row above it.
 */
function unfilterSpan(
  filter: number,
  first: boolean,
  source: Uint8Array,
  offset: number,
  raw: Uint8Array,
  row: number,
  above: Uint8Array,
  prev: number,
  from: number,
  to: number,
  unit: number,
): void {
  let read = offset;
  const head = Math.min(to, unit);

  if (filter === 0 || (filter === 2 && first)) {
    raw.set(source.subarray(read, read + to - from), row + from);
  } else if (filter === 1 || (filter === 4 && first)) {
    let x = from;
    for (; x < head; x += 1) raw[row + x] = source[read++]!;
    for (; x < to; x += 1) raw[row + x] = source[read++]! + raw[row + x - unit]!;
  } else if (filter === 2) {
    for (let x = from; x < to; x += 1) raw[row + x] = source[read++]! + above[prev + x]!;
  } else if (filter === 3) {
    let x = from;
    if (first) {
      for (; x < head; x += 1) raw[row + x] = source[read++]!;
      for (; x < to; x += 1) raw[row + x] = source[read++]! + (raw[row + x - unit]! >>> 1);
    } else {
      for (; x < head; x += 1) raw[row + x] = source[read++]! + (above[prev + x]! >>> 1);
      for (; x < to; x += 1) raw[row + x] = source[read++]! + ((raw[row + x - unit]! + above[prev + x]!) >>> 1);
    }
  } else {
    let x = from;
    for (; x < head; x += 1) raw[row + x] = source[read++]! + above[prev + x]!;
    for (; x < to; x += 1) {
      const left = raw[row + x - unit]!;
      const up = above[prev + x]!;
      const corner = above[prev + x - unit]!;
      // |p-left| = |up-corner|, |p-up| = |left-corner|, |p-corner| = |(up-corner)+(left-corner)|.
      const pa0 = up - corner;
      const pb0 = left - corner;
      const pc0 = pa0 + pb0;
      const pa = (pa0 ^ (pa0 >> 31)) - (pa0 >> 31);
      const pb = (pb0 ^ (pb0 >> 31)) - (pb0 >> 31);
      const pc = (pc0 ^ (pc0 >> 31)) - (pc0 >> 31);
      raw[row + x] = source[read++]! + (pa <= pb && pa <= pc ? left : pb <= pc ? up : corner);
    }
  }
}

/** Scatter one unfiltered row of a pass into the straight RGBA8 result. */
function expandRow(
  raw: Uint8Array,
  pass: Pass,
  y: number,
  header: PngHeader,
  palette: Uint8Array | null,
  transparency: Uint8Array | null,
  keyed: number[] | null,
  data: Uint8Array,
): void {
  const { width, bitDepth, colorType } = header;
  const channels = CHANNELS[colorType]!;
  // Sub-byte samples only occur for greyscale and palette, where `scale` lifts
  // a `2**bitDepth - 1` maximum onto 255 exactly (x255, x85, x17, x1).
  const maximum = (1 << bitDepth) - 1;
  const scale = 255 / maximum;
  const row = 0;
  const targetRow = (pass.yStart + y * pass.yStep) * width;

  // Opaque 8-bit truecolour is what a photograph saved as PNG holds: copy the three samples and set alpha.
  if (colorType === 2 && bitDepth === 8 && !keyed) {
    const step = pass.xStep * 4;
    let target = (targetRow + pass.xStart) * 4;
    for (let source = 0, end = pass.width * 3; source < end; source += 3, target += step) {
      data[target] = raw[source]!;
      data[target + 1] = raw[source + 1]!;
      data[target + 2] = raw[source + 2]!;
      data[target + 3] = 255;
    }
    return;
  }

  for (let x = 0; x < pass.width; x += 1) {
    const target = (targetRow + pass.xStart + x * pass.xStep) * 4;
    const first = x * channels;
    let red = 0;
    let green = 0;
    let blue = 0;
    let alpha = 255;

    if (colorType === 3) {
      const index = readSample(raw, row, first, bitDepth);
      if (!palette || index * 3 + 2 >= palette.length) throw new PngDecodeError('PNG palette index is out of range.');
      red = palette[index * 3]!;
      green = palette[index * 3 + 1]!;
      blue = palette[index * 3 + 2]!;
      alpha = transparency?.[index] ?? 255;
    } else if (colorType === 0 || colorType === 4) {
      const grey = readSample(raw, row, first, bitDepth);
      red = green = blue = grey * scale;
      alpha = colorType === 4 ? readSample(raw, row, first + 1, bitDepth) : keyed?.[0] === grey ? 0 : 255;
    } else {
      const sourceRed = readSample(raw, row, first, bitDepth);
      const sourceGreen = readSample(raw, row, first + 1, bitDepth);
      const sourceBlue = readSample(raw, row, first + 2, bitDepth);
      red = sourceRed * scale;
      green = sourceGreen * scale;
      blue = sourceBlue * scale;
      alpha = colorType === 6
        ? readSample(raw, row, first + 3, bitDepth)
        : keyed && keyed[0] === sourceRed && keyed[1] === sourceGreen && keyed[2] === sourceBlue ? 0 : 255;
    }

    data[target] = red;
    data[target + 1] = green;
    data[target + 2] = blue;
    data[target + 3] = alpha;
  }
}

/**
 * `tRNS` for greyscale and truecolour stores each key sample as a big-endian
 * 16-bit value regardless of the image's bit depth. Compare against the raw
 * stored sample, never the value scaled up to 8 bits.
 */
function readTransparencyKey(transparency: Uint8Array, channels: number): number[] | null {
  if (transparency.length < channels * 2) return null;
  return Array.from({ length: channels }, (_, index) => (transparency[index * 2]! << 8) | transparency[index * 2 + 1]!);
}

function readSample(raw: Uint8Array, row: number, index: number, bitDepth: number): number {
  if (bitDepth === 8) return raw[row + index]!;
  const perByte = 8 / bitDepth;
  const shift = 8 - bitDepth * (index % perByte) - bitDepth;
  return (raw[row + Math.floor(index / perByte)]! >> shift) & ((1 << bitDepth) - 1);
}

/** Yield one macrotask without relying on `setTimeout` when timers are mocked (`toFake: ['setTimeout']`). */
function yieldMacrotask(): Promise<void> {
  if (typeof setImmediate === 'function') {
    return new Promise<void>(resolve => { setImmediate(resolve); });
  }
  if (typeof MessageChannel === 'function') {
    return new Promise<void>(resolve => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.close();
        channel.port2.close();
        resolve();
      };
      channel.port2.postMessage(null);
    });
  }
  return new Promise<void>(resolve => { setTimeout(resolve, 0); });
}

/** Scatter one unfiltered 16-bit big-endian row of a pass into straight RGBA16 (`0..65535`). */
function expandRow16(
  raw: Uint8Array,
  pass: Pass,
  y: number,
  header: PngHeader,
  keyed: number[] | null,
  data: Uint16Array,
): void {
  const { width, colorType } = header;
  const channels = CHANNELS[colorType]!;
  const targetRow = (pass.yStart + y * pass.yStep) * width;
  const step = pass.xStep * 4;
  let target = (targetRow + pass.xStart) * 4;

  if (colorType === 6) {
    for (let src = 0, end = pass.width * 8; src < end; src += 8, target += step) {
      data[target] = (raw[src]! << 8) | raw[src + 1]!;
      data[target + 1] = (raw[src + 2]! << 8) | raw[src + 3]!;
      data[target + 2] = (raw[src + 4]! << 8) | raw[src + 5]!;
      data[target + 3] = (raw[src + 6]! << 8) | raw[src + 7]!;
    }
    return;
  }

  if (colorType === 2 && !keyed) {
    for (let src = 0, end = pass.width * 6; src < end; src += 6, target += step) {
      data[target] = (raw[src]! << 8) | raw[src + 1]!;
      data[target + 1] = (raw[src + 2]! << 8) | raw[src + 3]!;
      data[target + 2] = (raw[src + 4]! << 8) | raw[src + 5]!;
      data[target + 3] = 65_535;
    }
    return;
  }

  for (let x = 0; x < pass.width; x += 1, target += step) {
    const src = x * channels * 2;
    if (colorType === 0) {
      const grey = (raw[src]! << 8) | raw[src + 1]!;
      data[target] = grey;
      data[target + 1] = grey;
      data[target + 2] = grey;
      data[target + 3] = keyed?.[0] === grey ? 0 : 65_535;
    } else if (colorType === 4) {
      const grey = (raw[src]! << 8) | raw[src + 1]!;
      const alpha = (raw[src + 2]! << 8) | raw[src + 3]!;
      data[target] = grey;
      data[target + 1] = grey;
      data[target + 2] = grey;
      data[target + 3] = alpha;
    } else {
      const red = (raw[src]! << 8) | raw[src + 1]!;
      const green = (raw[src + 2]! << 8) | raw[src + 3]!;
      const blue = (raw[src + 4]! << 8) | raw[src + 5]!;
      data[target] = red;
      data[target + 1] = green;
      data[target + 2] = blue;
      data[target + 3] = keyed && keyed[0] === red && keyed[1] === green && keyed[2] === blue ? 0 : 65_535;
    }
  }
}
