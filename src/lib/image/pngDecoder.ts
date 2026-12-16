import { checkedRgba8BufferByteLength } from '@/lib/dimensions';
import type { Rgba8Pixels } from '@/lib/export/pngWriter';

export class PngDecodeError extends Error {}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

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

const CHANNELS: Readonly<Record<number, number>> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
/** Deflate expands at most about 1032:1, so one 16 KiB slice can emit at most about 16 MiB before the size check. */
const INFLATE_SLICE_BYTES = 16 * 1024;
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
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 255]! ^ (crc >>> 8);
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
  return decodePngPixels(bytes);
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
  const parsed = parsePngStructure(bytes);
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
  await inflateImageData(bytes, parsed.firstDataOffset, expected, part => { rows.write(part); });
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
    if (['iCCP', 'gAMA', 'cHRM', 'cICP', 'eXIf', 'acTL'].includes(type)) return false;
    // An unknown critical chunk changes the pixels in a way this module cannot
    // model; `decodePngPixels` rejects it, so do not route the file here.
    if (type !== 'IHDR' && type !== 'IDAT' && type !== 'IEND' && type !== 'PLTE'
      && (bytes[offset + 4]! & 32) === 0) return false;
    offset += length + 12;
  }
  return true;
}

/** Walk and validate every chunk once, collecting what the pixel pass needs. */
function parsePngStructure(bytes: Uint8Array): ParsedPng {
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
      header = readHeader(view, offset + 8);
    } else if (type === 'IDAT') {
      if (endedData) throw new PngDecodeError('PNG image data must be consecutive.');
      if (firstDataOffset === 0) firstDataOffset = offset;
      compressedLength += length;
    } else {
      if (firstDataOffset !== 0) endedData = true;
      if (type === 'IEND') {
        if (length !== 0 || end !== bytes.length) throw new PngDecodeError('Invalid PNG end chunk.');
        sawEnd = true;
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

function readHeader(view: DataView, offset: number): PngHeader {
  const header: PngHeader = {
    width: view.getUint32(offset),
    height: view.getUint32(offset + 4),
    bitDepth: view.getUint8(offset + 8),
    colorType: view.getUint8(offset + 9),
    interlace: view.getUint8(offset + 12),
  };

  if (!SUPPORTED_DEPTHS[header.colorType]?.includes(header.bitDepth)
    || view.getUint8(offset + 10) !== 0 || view.getUint8(offset + 11) !== 0 || header.interlace > 1) {
    // 16-bit samples land here deliberately: see SUPPORTED_DEPTHS.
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
 * A second pass over the IDAT payloads avoids retaining one JS object per
 * chunk. Native streaming decompression validates the zlib checksum and the
 * exact end of stream, so a truncated or tampered payload cannot decode.
 */
async function inflateImageData(
  bytes: Uint8Array,
  firstDataOffset: number,
  expected: number,
  consume: (part: Uint8Array) => void,
): Promise<void> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let written = 0;
  let dataOffset = firstDataOffset;
  let payloadOffset = 0;
  const compressed = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      while (dataOffset + 12 <= bytes.length) {
        const length = view.getUint32(dataOffset);
        if (
          bytes[dataOffset + 4] !== 0x49 ||
          bytes[dataOffset + 5] !== 0x44 ||
          bytes[dataOffset + 6] !== 0x41 ||
          bytes[dataOffset + 7] !== 0x54
        ) {
          break;
        }
        // Browsers inflate a whole input chunk before the reader can check the size, so bounded slices keep a
        // small decompression bomb from expanding past the declared dimensions in one step.
        if (payloadOffset < length) {
          const size = Math.min(INFLATE_SLICE_BYTES, length - payloadOffset);
          const start = dataOffset + 8 + payloadOffset;
          const chunkView = bytes.subarray(start, start + size);
          const payload = bytes.buffer instanceof ArrayBuffer
            ? (chunkView as Uint8Array<ArrayBuffer>)
            : new Uint8Array(chunkView);
          payloadOffset += size;
          controller.enqueue(payload);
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
      const part = await reader.read().catch((error: unknown) => {
        if (error instanceof TypeError) throw new PngDecodeError('Invalid compressed PNG data.', { cause: error });
        throw error;
      });
      if (part.done) break;
      if (written + part.value.length > expected) throw new PngDecodeError('PNG decoded data exceeds its dimensions.');
      consume(part.value);
      written += part.value.length;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  if (written !== expected) throw new PngDecodeError('PNG decoded data does not match its dimensions.');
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
      const estimate = left + up - corner;
      const dl = Math.abs(estimate - left);
      const du = Math.abs(estimate - up);
      const dc = Math.abs(estimate - corner);
      raw[row + x] = source[read++]! + (dl <= du && dl <= dc ? left : du <= dc ? up : corner);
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
