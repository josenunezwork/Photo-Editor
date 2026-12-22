import { Unzlib } from 'fflate';

import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { crc32 } from '@/lib/platform/archiveLimits';
import { MAX_IDLE_DEFLATE_BYTES } from './oversizedArchive';

/**
 * A PNG decoder that never holds the picture: rows are unfiltered as they arrive and averaged into a smaller one. It
 * reads only the format this app's own writers use (8-bit RGBA, not interlaced, no color profile), so any other PNG has
 * to be opened whole or not at all.
 */

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
/** Chunks that change what the stored samples mean. */
const COLOR_CHUNKS = new Set(['iCCP', 'gAMA', 'cHRM', 'cICP', 'eXIf', 'acTL']);
/** Deflate expands at most about 1,032:1, so one slice is at most about 16 MB of rows, a fraction of a second's work. */
const INFLATE_SLICE_BYTES = 16 * 1024;
const YIELD_AFTER_MS = 50;
const SRGB8_TO_LINEAR = Float64Array.from({ length: 256 }, (_, code) => srgbToLinearChannel(code / 255));
let linearToSrgb8 = null as Uint8Array | null;

/** 65,536 steps: twenty per 8-bit code even in the darkest codes, where they lie closest. */
function linearTable(): Uint8Array {
  return linearToSrgb8 ??= Uint8Array.from({ length: 65_536 }, (_, step) => Math.round(linearToSrgbChannel(step / 65_535) * 255));
}

const damagedPng = () => new Error('A picture in this file is damaged.');

export interface PngProbe {
  readonly width: number;
  readonly height: number;
  /** Whether `decodeReducedPng` can read it. */
  readonly reducible: boolean;
}

/** Reads a PNG's size and format from its first bytes. */
export function probePng(head: Uint8Array): PngProbe {
  if (head.byteLength < 33 || !SIGNATURE.every((byte, index) => head[index] === byte)) throw damagedPng();
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  if (view.getUint32(8) !== 13 || chunkType(head, 12) !== 'IHDR') throw damagedPng();
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  if (width === 0 || height === 0) throw damagedPng();
  return { width, height, reducible: isPlainRgba8(head) && reachesPlainData(head, view) };
}

const isPlainRgba8 = (head: Uint8Array): boolean =>
  head[24] === 8 && head[25] === 6 && head[26] === 0 && head[27] === 0 && head[28] === 0;

/** True when image data starts inside `head` with no color chunk before it. */
function reachesPlainData(head: Uint8Array, view: DataView): boolean {
  for (let at = 33; at + 8 <= head.byteLength; at += view.getUint32(at) + 12) {
    const type = chunkType(head, at + 4);
    if (type === 'IDAT') return true;
    if (COLOR_CHUNKS.has(type)) return false;
  }
  return false;
}

function chunkType(bytes: Uint8Array, at: number): string {
  return String.fromCharCode(bytes[at]!, bytes[at + 1]!, bytes[at + 2]!, bytes[at + 3]!);
}

export interface ReducedPicture {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/** The size `decodeReducedPng` produces. Squares cut off by the right or bottom edge still make a pixel. */
export function reducedSize(size: { readonly w: number; readonly h: number }, factor: number): { w: number; h: number } {
  return { w: Math.ceil(size.w / factor), h: Math.ceil(size.h / factor) };
}

/**
 * Decodes a PNG `factor` times smaller on each side. Memory is the result, one row of sums and two rows of the source.
 * `color` averages in linear light weighted by alpha, so edges pick up no hidden color; `coverage` averages a mask's
 * stored values as they are.
 */
export async function decodeReducedPng(
  chunks: AsyncIterable<Uint8Array>,
  expected: { readonly width: number; readonly height: number },
  factor: number,
  kind: 'color' | 'coverage',
): Promise<ReducedPicture> {
  const { width, height } = expected;
  const reducer = new RowReducer(width, height, factor, kind);
  const rows = new RgbaRows(width, height, (row) => { reducer.add(row); });
  const parser = new PngStream(expected, (data, last) => { rows.inflate(data, last); });
  let busySince = performance.now();
  for await (const chunk of chunks) {
    for (let at = 0; at < chunk.byteLength; at += INFLATE_SLICE_BYTES) {
      parser.push(chunk.subarray(at, at + INFLATE_SLICE_BYTES));
      // A plain picture packs so well that one chunk can hold a gigabyte of rows; the page must stay alive meanwhile.
      if (performance.now() - busySince < YIELD_AFTER_MS) continue;
      await new Promise((resolve) => { setTimeout(resolve, 0); });
      busySince = performance.now();
    }
  }
  parser.finish();
  rows.finish();
  return reducer.finish();
}

/** Splits a PNG into chunks as its bytes arrive and passes on the image data. Checks every chunk's CRC. */
class PngStream {
  private readonly small = new Uint8Array(17);
  private filled = 0;
  private stage: 'signature' | 'header' | 'data' | 'crc' | 'done' = 'signature';
  private type = '';
  private left = 0;
  private crc = 0;
  private sawHeader = false;
  private dataState: 'before' | 'inside' | 'after' = 'before';

  constructor(
    private readonly expected: { readonly width: number; readonly height: number },
    private readonly onData: (data: Uint8Array, last: boolean) => void,
  ) {}

  push(bytes: Uint8Array): void {
    let at = 0;
    while (at < bytes.byteLength) {
      if (this.stage === 'done') throw damagedPng();
      if (this.stage === 'data' && this.type !== 'IHDR') {
        const part = bytes.subarray(at, at + this.left);
        this.crc = crc32(part, this.crc);
        if (this.type === 'IDAT') this.onData(part, false);
        at += part.byteLength;
        this.left -= part.byteLength;
        if (this.left === 0) this.stage = 'crc';
        continue;
      }
      const need = this.stage === 'data' ? 13 : this.stage === 'crc' ? 4 : 8;
      const part = bytes.subarray(at, at + need - this.filled);
      this.small.set(part, this.filled);
      this.filled += part.byteLength;
      at += part.byteLength;
      if (this.filled < need) return;
      this.filled = 0;
      this.step();
    }
  }

  finish(): void {
    if (this.stage !== 'done' || this.dataState === 'before') throw damagedPng();
  }

  private step(): void {
    const view = new DataView(this.small.buffer);
    if (this.stage === 'signature') {
      if (!SIGNATURE.every((byte, index) => this.small[index] === byte)) throw damagedPng();
      this.stage = 'header';
    } else if (this.stage === 'header') {
      this.left = view.getUint32(0);
      this.type = chunkType(this.small, 4);
      this.crc = crc32(this.small.subarray(4, 8));
      this.enterChunk();
      this.stage = this.left === 0 ? 'crc' : 'data';
    } else if (this.stage === 'data') {
      const header = this.small.subarray(0, 13);
      if (view.getUint32(0) !== this.expected.width || view.getUint32(4) !== this.expected.height
        || header[8] !== 8 || header[9] !== 6 || header[10] !== 0 || header[11] !== 0 || header[12] !== 0) throw damagedPng();
      this.crc = crc32(header, this.crc);
      this.stage = 'crc';
    } else {
      if (view.getUint32(0) !== this.crc) throw damagedPng();
      this.stage = this.type === 'IEND' ? 'done' : 'header';
    }
  }

  private enterChunk(): void {
    const { type } = this;
    if ((type === 'IHDR') === this.sawHeader || (type === 'IHDR' && this.left !== 13)) throw damagedPng();
    if (type === 'IHDR') {
      this.sawHeader = true;
      return;
    }
    if (type === 'IDAT') {
      if (this.dataState === 'after') throw damagedPng();
      this.dataState = 'inside';
      return;
    }
    if (this.dataState === 'inside') {
      this.dataState = 'after';
      this.onData(new Uint8Array(0), true);
    }
    if (type === 'IEND' ? this.left !== 0 : COLOR_CHUNKS.has(type) || (type !== 'PLTE' && (type.charCodeAt(0) & 32) === 0)) throw damagedPng();
  }
}

/** Inflates the image data and reverses each row's filter. Refuses more or fewer rows than the picture has. */
class RgbaRows {
  private readonly rowBytes: number;
  private current: Uint8Array;
  private previous: Uint8Array;
  private filter = -1;
  private x = 0;
  private y = 0;
  private a = 1;
  private b = 0;
  private readonly tail = new Uint8Array(4);
  /** Image data waiting for a full slice: fflate copies its 32 KB window on every push, however small. */
  private readonly slice = new Uint8Array(INFLATE_SLICE_BYTES);
  private held = 0;
  private idle = 0;
  private readonly stream = new Unzlib((part) => {
    if (part.byteLength > 0) this.idle = 0;
    this.write(part);
  });

  constructor(width: number, private readonly height: number, private readonly onRow: (row: Uint8Array) => void) {
    this.rowBytes = width * 4;
    this.current = new Uint8Array(this.rowBytes);
    this.previous = new Uint8Array(this.rowBytes);
  }

  inflate(data: Uint8Array, last: boolean): void {
    for (const byte of data.subarray(Math.max(0, data.byteLength - 4))) {
      this.tail.copyWithin(0, 1);
      this.tail[3] = byte;
    }
    for (let at = 0; at < data.byteLength;) {
      const part = data.subarray(at, at + this.slice.byteLength - this.held);
      this.slice.set(part, this.held);
      this.held += part.byteLength;
      at += part.byteLength;
      if (this.held === this.slice.byteLength) this.flush(false);
    }
    if (last) this.flush(true);
  }

  private flush(last: boolean): void {
    this.idle += this.held;
    try {
      this.stream.push(this.slice.slice(0, this.held), last);
    } catch {
      throw damagedPng();
    }
    this.held = 0;
    if (this.idle > MAX_IDLE_DEFLATE_BYTES) throw damagedPng();
  }

  /** fflate checks neither that the stream ended nor its Adler-32, so both are checked here. */
  finish(): void {
    const stored = new DataView(this.tail.buffer).getUint32(0);
    if (this.y !== this.height || this.filter !== -1 || ((this.b << 16) | this.a) >>> 0 !== stored) throw damagedPng();
  }

  private write(part: Uint8Array): void {
    // 5,552 bytes is the longest span whose sums cannot pass 32 bits.
    for (let start = 0; start < part.byteLength; start += 5_552) {
      const end = Math.min(part.byteLength, start + 5_552);
      for (let i = start; i < end; i += 1) {
        this.a += part[i]!;
        this.b += this.a;
      }
      this.a %= 65_521;
      this.b %= 65_521;
    }
    let at = 0;
    while (at < part.byteLength) {
      if (this.y >= this.height) throw damagedPng();
      if (this.filter < 0) {
        this.filter = part[at]!;
        at += 1;
        if (this.filter > 4) throw damagedPng();
        continue;
      }
      const take = Math.min(part.byteLength - at, this.rowBytes - this.x);
      this.unfilter(part, at, take);
      at += take;
      this.x += take;
      if (this.x < this.rowBytes) continue;
      this.onRow(this.current);
      [this.current, this.previous] = [this.previous, this.current];
      this.filter = -1;
      this.x = 0;
      this.y += 1;
    }
  }

  private unfilter(part: Uint8Array, at: number, length: number): void {
    const { current: row, previous: above, filter, x: from } = this;
    if (filter === 0) {
      row.set(part.subarray(at, at + length), from);
      return;
    }
    for (let i = 0; i < length; i += 1) {
      const x = from + i;
      const left = x >= 4 ? row[x - 4]! : 0;
      const up = above[x]!;
      let guess = left;
      if (filter === 2) guess = up;
      else if (filter === 3) guess = (left + up) >> 1;
      else if (filter === 4) {
        const corner = x >= 4 ? above[x - 4]! : 0;
        const toLeft = Math.abs(up - corner);
        const toUp = Math.abs(left - corner);
        const toCorner = Math.abs(left + up - 2 * corner);
        guess = toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? up : corner;
      }
      row[x] = part[at + i]! + guess;
    }
  }
}

/** Averages squares of `factor` × `factor` pixels, one row of squares at a time. */
class RowReducer {
  private readonly out: { w: number; h: number };
  private readonly data: Uint8Array;
  private readonly sums: Float64Array;
  private held = 0;
  private y = 0;

  constructor(private readonly width: number, height: number, private readonly factor: number, private readonly kind: 'color' | 'coverage') {
    this.out = reducedSize({ w: width, h: height }, factor);
    this.data = new Uint8Array(this.out.w * this.out.h * 4);
    this.sums = new Float64Array(this.out.w * 4);
  }

  add(row: Uint8Array): void {
    const { sums, factor, width } = this;
    const color = this.kind === 'color';
    for (let x = 0, to = 0; x < width; to += 4) {
      for (const end = Math.min(width, x + factor); x < end; x += 1) {
        const at = x * 4;
        const alpha = row[at + 3]!;
        if (color) {
          sums[to] = sums[to]! + SRGB8_TO_LINEAR[row[at]!]! * alpha;
          sums[to + 1] = sums[to + 1]! + SRGB8_TO_LINEAR[row[at + 1]!]! * alpha;
          sums[to + 2] = sums[to + 2]! + SRGB8_TO_LINEAR[row[at + 2]!]! * alpha;
        } else {
          sums[to] = sums[to]! + row[at]!;
          sums[to + 1] = sums[to + 1]! + row[at + 1]!;
          sums[to + 2] = sums[to + 2]! + row[at + 2]!;
        }
        sums[to + 3] = sums[to + 3]! + alpha;
      }
    }
    this.held += 1;
    if (this.held === factor) this.flush();
  }

  finish(): ReducedPicture {
    if (this.held > 0) this.flush();
    return { width: this.out.w, height: this.out.h, data: this.data };
  }

  private flush(): void {
    const { sums, data, factor, width } = this;
    const table = linearTable();
    const color = this.kind === 'color';
    for (let x = 0; x < this.out.w; x += 1) {
      const from = x * 4;
      const to = (this.y * this.out.w + x) * 4;
      const count = Math.min(factor, width - x * factor) * this.held;
      const alpha = sums[from + 3]!;
      for (let channel = 0; channel < 3; channel += 1) {
        const sum = sums[from + channel]!;
        data[to + channel] = !color ? Math.round(sum / count) : alpha > 0 ? table[Math.round(Math.min(1, sum / alpha) * 65_535)]! : 0;
      }
      data[to + 3] = Math.round(alpha / count);
    }
    sums.fill(0);
    this.held = 0;
    this.y += 1;
  }
}
