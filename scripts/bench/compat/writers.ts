/**
 * Minimal byte writers for the corpus formats that need control the stock CLI encoders do not give:
 * PNG chunk layouts, TIFF tag sets, flat PSD/PSB, BMP, and JPEG APP segments. Each follows the
 * published format specification; none is used by the editor.
 */
import { crc32, deflateSync } from 'node:zlib';

// ---------- PNG ----------

export interface PngSpec {
  readonly width: number;
  readonly height: number;
  readonly bitDepth: 8 | 16;
  /** 0 grey, 2 RGB, 3 palette, 4 grey+alpha, 6 RGBA. */
  readonly colorType: 0 | 2 | 3 | 4 | 6;
  /** Row-major samples: 8-bit in a Uint8Array, 16-bit in a Uint16Array (host order). */
  readonly samples: Uint8Array | Uint16Array;
  readonly palette?: Uint8Array;
  readonly trns?: Uint8Array;
  readonly iccProfile?: { readonly name: string; readonly bytes: Uint8Array };
  /** gAMA value times 100000. */
  readonly gamma?: number;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  Buffer.from(data).copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

export function writePng(spec: PngSpec): Uint8Array {
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[spec.colorType];
  const bytesPerSample = spec.bitDepth / 8;
  const rowBytes = spec.width * channels * bytesPerSample;
  const raw = Buffer.alloc((rowBytes + 1) * spec.height);
  for (let y = 0; y < spec.height; y += 1) {
    const rowStart = y * (rowBytes + 1);
    raw[rowStart] = 0;
    for (let i = 0; i < spec.width * channels; i += 1) {
      const v = spec.samples[y * spec.width * channels + i]!;
      if (bytesPerSample === 1) raw[rowStart + 1 + i] = v;
      else raw.writeUInt16BE(v, rowStart + 1 + i * 2);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(spec.width, 0);
  ihdr.writeUInt32BE(spec.height, 4);
  ihdr[8] = spec.bitDepth;
  ihdr[9] = spec.colorType;
  const parts: Buffer[] = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr)];
  if (spec.gamma !== undefined) {
    const g = Buffer.alloc(4);
    g.writeUInt32BE(spec.gamma, 0);
    parts.push(chunk('gAMA', g));
  }
  if (spec.iccProfile) {
    parts.push(chunk('iCCP', Buffer.concat([Buffer.from(spec.iccProfile.name, 'latin1'), Buffer.from([0, 0]), deflateSync(spec.iccProfile.bytes)])));
  }
  if (spec.palette) parts.push(chunk('PLTE', spec.palette));
  if (spec.trns) parts.push(chunk('tRNS', spec.trns));
  parts.push(chunk('IDAT', deflateSync(raw, { level: 9 })));
  parts.push(chunk('IEND', new Uint8Array(0)));
  return new Uint8Array(Buffer.concat(parts));
}

// ---------- TIFF (little-endian, one strip, chunky) ----------

export interface TiffSpec {
  readonly width: number;
  readonly height: number;
  readonly bitsPerSample: 8 | 16;
  /** 1 min-is-black, 2 RGB, 5 separated (CMYK). */
  readonly photometric: 1 | 2 | 5;
  readonly samplesPerPixel: number;
  /** Count of trailing unassociated-alpha samples. */
  readonly extraAlpha: 0 | 1;
  readonly samples: Uint8Array | Uint16Array;
  /** 1 none, 8 Adobe Deflate. */
  readonly compression: 1 | 8;
}

export function writeTiff(spec: TiffSpec): Uint8Array {
  const bytesPerSample = spec.bitsPerSample / 8;
  const raw = Buffer.alloc(spec.samples.length * bytesPerSample);
  for (let i = 0; i < spec.samples.length; i += 1) {
    if (bytesPerSample === 1) raw[i] = spec.samples[i]!;
    else raw.writeUInt16LE(spec.samples[i]!, i * 2);
  }
  const strip = spec.compression === 8 ? deflateSync(raw, { level: 9 }) : raw;
  type Entry = { tag: number; type: 3 | 4 | 5; values: number[] };
  const entries: Entry[] = [
    { tag: 256, type: 4, values: [spec.width] },
    { tag: 257, type: 4, values: [spec.height] },
    { tag: 258, type: 3, values: Array.from({ length: spec.samplesPerPixel }, () => spec.bitsPerSample) },
    { tag: 259, type: 3, values: [spec.compression] },
    { tag: 262, type: 3, values: [spec.photometric] },
    { tag: 273, type: 4, values: [0] },
    { tag: 277, type: 3, values: [spec.samplesPerPixel] },
    { tag: 278, type: 4, values: [spec.height] },
    { tag: 279, type: 4, values: [strip.length] },
    { tag: 282, type: 5, values: [72, 1] },
    { tag: 283, type: 5, values: [72, 1] },
    { tag: 284, type: 3, values: [1] },
    { tag: 296, type: 3, values: [2] },
  ];
  if (spec.photometric === 5) entries.push({ tag: 332, type: 3, values: [1] });
  if (spec.extraAlpha) entries.push({ tag: 338, type: 3, values: [2] });
  entries.sort((a, b) => a.tag - b.tag);
  const size = (e: Entry) => (e.type === 3 ? 2 : 4) * e.values.length;
  const ifdOffset = 8;
  const ifdSize = 2 + entries.length * 12 + 4;
  let extra = ifdOffset + ifdSize;
  const extraOffsets = new Map<Entry, number>();
  for (const e of entries) {
    if (size(e) > 4) {
      extraOffsets.set(e, extra);
      extra += size(e) + (size(e) % 2);
    }
  }
  const stripOffset = extra;
  entries.find((e) => e.tag === 273)!.values = [stripOffset];
  const out = Buffer.alloc(stripOffset + strip.length);
  out.write('II', 0, 'latin1');
  out.writeUInt16LE(42, 2);
  out.writeUInt32LE(ifdOffset, 4);
  out.writeUInt16LE(entries.length, ifdOffset);
  entries.forEach((e, i) => {
    const at = ifdOffset + 2 + i * 12;
    out.writeUInt16LE(e.tag, at);
    out.writeUInt16LE(e.type, at + 2);
    out.writeUInt32LE(e.type === 5 ? e.values.length / 2 : e.values.length, at + 4);
    const target = extraOffsets.get(e);
    let p = target ?? at + 8;
    if (target !== undefined) out.writeUInt32LE(target, at + 8);
    for (const v of e.values) {
      if (e.type === 3) { out.writeUInt16LE(v, p); p += 2; } else { out.writeUInt32LE(v, p); p += 4; }
    }
  });
  out.writeUInt32LE(0, ifdOffset + 2 + entries.length * 12);
  Buffer.from(strip).copy(out, stripOffset);
  return new Uint8Array(out);
}

// ---------- BMP (24-bit, bottom-up) ----------

export function writeBmp(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const rowBytes = Math.ceil((width * 3) / 4) * 4;
  const size = 54 + rowBytes * height;
  const out = Buffer.alloc(size);
  out.write('BM', 0, 'latin1');
  out.writeUInt32LE(size, 2);
  out.writeUInt32LE(54, 10);
  out.writeUInt32LE(40, 14);
  out.writeInt32LE(width, 18);
  out.writeInt32LE(height, 22);
  out.writeUInt16LE(1, 26);
  out.writeUInt16LE(24, 28);
  out.writeUInt32LE(rowBytes * height, 34);
  out.writeInt32LE(2835, 38);
  out.writeInt32LE(2835, 42);
  for (let y = 0; y < height; y += 1) {
    const row = 54 + (height - 1 - y) * rowBytes;
    for (let x = 0; x < width; x += 1) {
      const s = (y * width + x) * 4;
      out[row + x * 3] = rgba[s + 2]!;
      out[row + x * 3 + 1] = rgba[s + 1]!;
      out[row + x * 3 + 2] = rgba[s]!;
    }
  }
  return new Uint8Array(out);
}

// ---------- Flat PSD / PSB (composite image data only, raw) ----------

export interface FlatPsdSpec {
  readonly width: number;
  readonly height: number;
  readonly depth: 8 | 16;
  /** 1 greyscale, 3 RGB, 4 CMYK. */
  readonly mode: 1 | 3 | 4;
  /** Planar channel data, one array per channel, in the file's stored sense. */
  readonly channels: readonly (Uint8Array | Uint16Array)[];
  readonly psb?: boolean;
}

export function writeFlatPsd(spec: FlatPsdSpec): Uint8Array {
  const bps = spec.depth / 8;
  const plane = spec.width * spec.height * bps;
  const header = 26 + 4 + 4 + (spec.psb ? 8 : 4) + 2;
  const out = Buffer.alloc(header + plane * spec.channels.length);
  out.write('8BPS', 0, 'latin1');
  out.writeUInt16BE(spec.psb ? 2 : 1, 4);
  out.writeUInt16BE(spec.channels.length, 12);
  out.writeUInt32BE(spec.height, 14);
  out.writeUInt32BE(spec.width, 18);
  out.writeUInt16BE(spec.depth, 22);
  out.writeUInt16BE(spec.mode, 24);
  // Colour mode data, image resources, and layer/mask info are all empty; then compression 0 (raw).
  let p = header;
  spec.channels.forEach((channel) => {
    for (let i = 0; i < channel.length; i += 1) {
      if (bps === 1) out[p + i] = channel[i]!;
      else out.writeUInt16BE(channel[i]!, p + i * 2);
    }
    p += plane;
  });
  return new Uint8Array(out);
}

// ---------- JPEG APP segments ----------

/** Inserts `segments` (each a full marker segment) right after SOI and any JFIF APP0. */
export function insertJpegSegments(jpeg: Uint8Array, segments: readonly Uint8Array[]): Uint8Array {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error('not a JPEG');
  let at = 2;
  if (jpeg[2] === 0xff && jpeg[3] === 0xe0) at = 4 + ((jpeg[4]! << 8) | jpeg[5]!);
  return new Uint8Array(Buffer.concat([Buffer.from(jpeg.subarray(0, at)), ...segments.map((s) => Buffer.from(s)), Buffer.from(jpeg.subarray(at))]));
}

function segment(marker: number, payload: Uint8Array): Uint8Array {
  const out = Buffer.alloc(4 + payload.length);
  out[0] = 0xff;
  out[1] = marker;
  out.writeUInt16BE(payload.length + 2, 2);
  Buffer.from(payload).copy(out, 4);
  return new Uint8Array(out);
}

/** APP1 Exif segment carrying only IFD0 Orientation. */
export function exifOrientationSegment(orientation: number): Uint8Array {
  const tiff = Buffer.alloc(8 + 2 + 12 + 4);
  tiff.write('II', 0, 'latin1');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8);
  tiff.writeUInt16LE(0x0112, 10);
  tiff.writeUInt16LE(3, 12);
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt16LE(orientation, 18);
  tiff.writeUInt32LE(0, 22);
  return segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]));
}

/** APP2 ICC_PROFILE segment (single chunk; the corpus profiles are well under 64 KB). */
export function iccSegment(profile: Uint8Array): Uint8Array {
  return segment(0xe2, Buffer.concat([Buffer.from('ICC_PROFILE\0', 'latin1'), Buffer.from([1, 1]), Buffer.from(profile)]));
}

// ---------- PNM (input for cjpeg) ----------

export function writePnm(width: number, height: number, rgba: Uint8Array, grey: boolean): Uint8Array {
  const header = Buffer.from(`${grey ? 'P5' : 'P6'}\n${width.toString()} ${height.toString()}\n255\n`, 'latin1');
  const channels = grey ? 1 : 3;
  const body = Buffer.alloc(width * height * channels);
  for (let i = 0; i < width * height; i += 1) {
    for (let c = 0; c < channels; c += 1) body[i * channels + c] = rgba[i * 4 + c]!;
  }
  return new Uint8Array(Buffer.concat([header, body]));
}
