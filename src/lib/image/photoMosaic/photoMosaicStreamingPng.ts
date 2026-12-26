/**
 * Streaming 8-bit RGB PNG writer for ultra-large Photo Mosaic print exports (up to 20,000 px on the long side).
 *
 * Uses `fflate`'s incremental `Zlib` stream so rows are filtered, compressed, wrapped in PNG `IDAT` chunks,
 * and flushed to a writable stream (or Blob parts) strip-by-strip. Peak RAM is a single horizontal strip
 * plus one 60 KB scanline buffer — never the full uncompressed image.
 */

import { Zlib } from 'fflate';

import { pixelsPerMeterFromDpi } from '@/lib/export/resolution';
import { crc32 } from '@/lib/platform/archiveLimits';

import { MOSAIC_MAX_PRINT_EDGE } from './photoMosaicTypes';

const PNG_SIGNATURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const COLOR_TYPE_RGB = 2;
const BIT_DEPTH_8 = 8;
const IDAT_FLUSH_TARGET = 131_072; // 128 KB compressed IDAT chunks

function makePngChunk(type: string, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(data.byteLength + 12);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.byteLength, false);
  for (let i = 0; i < 4; i += 1) {
    out[4 + i] = type.charCodeAt(i);
  }
  out.set(data, 8);
  view.setUint32(data.byteLength + 8, crc32(out.subarray(4, data.byteLength + 8)), false);
  return out;
}

function buildIhdr(width: number, height: number): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(13);
  const view = new DataView(data.buffer);
  view.setUint32(0, width, false);
  view.setUint32(4, height, false);
  data[8] = BIT_DEPTH_8;
  data[9] = COLOR_TYPE_RGB;
  data[10] = 0; // deflate
  data[11] = 0; // adaptive filter
  data[12] = 0; // no interlace
  return makePngChunk('IHDR', data);
}

/** Writes PNG `pHYs` chunk so print apps open the mosaic at exact physical print DPI (default 300 DPI). */
function buildPhys(dpi: number): Uint8Array<ArrayBuffer> {
  const ppm = Math.max(1, pixelsPerMeterFromDpi(dpi));
  const data = new Uint8Array(9);
  const view = new DataView(data.buffer);
  view.setUint32(0, ppm, false);
  view.setUint32(4, ppm, false);
  data[8] = 1; // meters
  return makePngChunk('pHYs', data);
}

export interface StreamingPngOptions {
  readonly width: number;
  readonly height: number;
  readonly dpi?: number;
  /** Called sequentially with each ready PNG byte block (signature, IHDR, pHYs, IDATs, IEND). */
  readonly onChunk: (chunk: Uint8Array<ArrayBuffer>) => Promise<void> | void;
}

/**
 * Stateful streaming PNG encoder. Call `init()`, then `pushRgbaStrip(rgba, stripHeight)` for each
 * horizontal strip top-to-bottom until all `height` rows are written, then `finish()`.
 */
export class StreamingRgbPngWriter {
  readonly width: number;
  readonly height: number;
  private readonly dpi: number;
  private readonly onChunk: (chunk: Uint8Array<ArrayBuffer>) => Promise<void> | void;
  private readonly rowBuffer: Uint8Array;
  private readonly pendingCompressed: Uint8Array[] = [];
  private pendingBytes = 0;
  private rowsWritten = 0;
  private zlib: Zlib | null = null;
  private finished = false;
  private bytesEmitted = 0;

  constructor(options: StreamingPngOptions) {
    const { width, height } = options;
    if (
      !Number.isInteger(width) || !Number.isInteger(height)
      || width < 1 || height < 1
      || width > MOSAIC_MAX_PRINT_EDGE || height > MOSAIC_MAX_PRINT_EDGE
    ) {
      throw new Error(`PNG dimensions ${width.toString()}×${height.toString()} are outside the 1..${MOSAIC_MAX_PRINT_EDGE.toString()} px range.`);
    }
    this.width = width;
    this.height = height;
    this.dpi = options.dpi ?? 300;
    this.onChunk = options.onChunk;
    this.rowBuffer = new Uint8Array(1 + width * 3);
  }

  get totalBytesWritten(): number {
    return this.bytesEmitted;
  }

  async init(): Promise<void> {
    this.zlib = new Zlib({ level: 1 });
    this.zlib.ondata = (data: Uint8Array) => {
      if (data.byteLength === 0) return;
      // Copy slice out of fflate's internal buffer before retaining it until flush.
      const copy = new Uint8Array(data.byteLength);
      copy.set(data);
      this.pendingCompressed.push(copy);
      this.pendingBytes += copy.byteLength;
    };
    await this.emit(new Uint8Array(PNG_SIGNATURE));
    await this.emit(buildIhdr(this.width, this.height));
    await this.emit(buildPhys(this.dpi));
  }

  /** Appends one horizontal RGBA8 strip (`width * stripHeight * 4` bytes). */
  async pushRgbaStrip(rgba: Uint8Array, stripHeight: number): Promise<void> {
    if (!this.zlib || this.finished) {
      throw new Error('Streaming PNG writer is not initialized or already finished.');
    }
    const expected = this.width * stripHeight * 4;
    if (rgba.byteLength < expected) {
      throw new Error('RGBA strip buffer is smaller than width × stripHeight × 4.');
    }
    if (this.rowsWritten + stripHeight > this.height) {
      throw new Error('Streaming PNG received more rows than declared height.');
    }

    const rowBuf = this.rowBuffer;
    const width = this.width;
    const rowRgbaStride = width * 4;

    for (let y = 0; y < stripHeight; y += 1) {
      const srcRow = y * rowRgbaStride;
      // PNG Sub filter (type 1): each RGB byte stores (cur - left) mod 256.
      rowBuf[0] = 1;
      let prevR = 0;
      let prevG = 0;
      let prevB = 0;
      let dst = 1;

      for (let x = 0; x < width; x += 1) {
        const s = srcRow + x * 4;
        const r = rgba[s]!;
        const g = rgba[s + 1]!;
        const b = rgba[s + 2]!;
        rowBuf[dst] = (r - prevR) & 0xff;
        rowBuf[dst + 1] = (g - prevG) & 0xff;
        rowBuf[dst + 2] = (b - prevB) & 0xff;
        prevR = r;
        prevG = g;
        prevB = b;
        dst += 3;
      }

      this.rowsWritten += 1;
      const isFinal = this.rowsWritten === this.height;
      this.zlib.push(rowBuf, isFinal);

      if (this.pendingBytes >= IDAT_FLUSH_TARGET) {
        await this.flushIdat();
      }
    }

    await this.flushIdat();
  }

  async finish(): Promise<void> {
    if (this.finished) return;
    if (this.rowsWritten !== this.height) {
      throw new Error(`Streaming PNG finished early (${this.rowsWritten.toString()} of ${this.height.toString()} rows written).`);
    }
    await this.flushIdat();
    await this.emit(makePngChunk('IEND', new Uint8Array(0)));
    this.finished = true;
    this.zlib = null;
  }

  private async flushIdat(): Promise<void> {
    if (this.pendingBytes === 0) return;
    const combined = new Uint8Array(this.pendingBytes);
    let offset = 0;
    for (let i = 0; i < this.pendingCompressed.length; i += 1) {
      const part = this.pendingCompressed[i]!;
      combined.set(part, offset);
      offset += part.byteLength;
    }
    this.pendingCompressed.length = 0;
    this.pendingBytes = 0;
    await this.emit(makePngChunk('IDAT', combined));
  }

  private async emit(chunk: Uint8Array<ArrayBuffer>): Promise<void> {
    this.bytesEmitted += chunk.byteLength;
    await this.onChunk(chunk);
  }
}
