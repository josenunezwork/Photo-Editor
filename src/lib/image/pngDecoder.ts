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
  // The writer's own format lands here bit-for-bit, so unfilter straight into
  // the result and skip the expansion copy entirely.
  const direct = colorType === 6 && bitDepth === 8 && interlace === 0;
  const raw = direct ? data : new Uint8Array(expected - passes.reduce((total, pass) => total + pass.height, 0));
  const scanlines = await inflateImageData(bytes, parsed.firstDataOffset, expected);

  let source = 0;
  let rawOffset = 0;
  const unit = Math.max(1, Math.ceil(channels * bitDepth / 8));

  for (const pass of passes) {
    source = unfilterPass(scanlines, source, raw, rawOffset, pass, unit);
    if (!direct) expandPass(raw, rawOffset, pass, header, palette, transparency, data);
    rawOffset += pass.height * pass.rowBytes;
  }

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
async function inflateImageData(bytes: Uint8Array, firstDataOffset: number, expected: number): Promise<Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const scanlines = new Uint8Array(expected);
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
      scanlines.set(part.value, written);
      written += part.value.length;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  if (written !== expected) throw new PngDecodeError('PNG decoded data does not match its dimensions.');

  return scanlines;
}

/** Reverse the per-scanline filters of one pass, returning the next read offset. */
function unfilterPass(
  scanlines: Uint8Array,
  start: number,
  raw: Uint8Array,
  rawOffset: number,
  pass: Pass,
  unit: number,
): number {
  let source = start;
  const rowBytes = pass.rowBytes;

  for (let y = 0; y < pass.height; y += 1) {
    const filter = scanlines[source++]!;
    if (filter > 4) throw new PngDecodeError('Invalid PNG scanline filter.');
    const row = rawOffset + y * rowBytes;
    if (filter === 0) {
      raw.set(scanlines.subarray(source, source + rowBytes), row);
      source += rowBytes;
    } else if (filter === 1) {
      for (let x = 0; x < unit && x < rowBytes; x += 1) {
        raw[row + x] = scanlines[source++]!;
      }
      for (let x = unit; x < rowBytes; x += 1) {
        raw[row + x] = scanlines[source++]! + raw[row + x - unit]!;
      }
    } else if (filter === 2) {
      if (y === 0) {
        raw.set(scanlines.subarray(source, source + rowBytes), row);
        source += rowBytes;
      } else {
        const prev = row - rowBytes;
        for (let x = 0; x < rowBytes; x += 1) {
          raw[row + x] = scanlines[source++]! + raw[prev + x]!;
        }
      }
    } else if (filter === 3) {
      if (y === 0) {
        for (let x = 0; x < unit && x < rowBytes; x += 1) {
          raw[row + x] = scanlines[source++]!;
        }
        for (let x = unit; x < rowBytes; x += 1) {
          raw[row + x] = scanlines[source++]! + (raw[row + x - unit]! >>> 1);
        }
      } else {
        const prev = row - rowBytes;
        for (let x = 0; x < unit && x < rowBytes; x += 1) {
          raw[row + x] = scanlines[source++]! + (raw[prev + x]! >>> 1);
        }
        for (let x = unit; x < rowBytes; x += 1) {
          raw[row + x] = scanlines[source++]! + ((raw[row + x - unit]! + raw[prev + x]!) >>> 1);
        }
      }
    } else if (y === 0) {
      for (let x = 0; x < unit && x < rowBytes; x += 1) {
        raw[row + x] = scanlines[source++]!;
      }
      for (let x = unit; x < rowBytes; x += 1) {
        raw[row + x] = scanlines[source++]! + raw[row + x - unit]!;
      }
    } else {
      const prev = row - rowBytes;
      for (let x = 0; x < unit && x < rowBytes; x += 1) {
        raw[row + x] = scanlines[source++]! + raw[prev + x]!;
      }
      for (let x = unit; x < rowBytes; x += 1) {
        const left = raw[row + x - unit]!;
        const up = raw[prev + x]!;
        const corner = raw[prev + x - unit]!;
        const estimate = left + up - corner;
        const dl = Math.abs(estimate - left);
        const du = Math.abs(estimate - up);
        const dc = Math.abs(estimate - corner);
        raw[row + x] = scanlines[source++]! + (dl <= du && dl <= dc ? left : du <= dc ? up : corner);
      }
    }
  }

  return source;
}

/** Scatter one unfiltered pass into the straight RGBA8 result. */
function expandPass(
  raw: Uint8Array,
  rawOffset: number,
  pass: Pass,
  header: PngHeader,
  palette: Uint8Array | null,
  transparency: Uint8Array | null,
  data: Uint8Array,
): void {
  const { width, bitDepth, colorType } = header;
  const channels = CHANNELS[colorType]!;
  // Sub-byte samples only occur for greyscale and palette, where `scale` lifts
  // a `2**bitDepth - 1` maximum onto 255 exactly (x255, x85, x17, x1).
  const maximum = (1 << bitDepth) - 1;
  const scale = 255 / maximum;
  const keyed = transparency && colorType !== 3
    ? readTransparencyKey(transparency, channels)
    : null;

  for (let y = 0; y < pass.height; y += 1) {
    const row = rawOffset + y * pass.rowBytes;
    const targetRow = (pass.yStart + y * pass.yStep) * width;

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
