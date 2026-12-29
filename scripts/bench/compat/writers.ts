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
  /** cICP: colour primaries, transfer function, matrix coefficients, full-range flag (ITU-T H.273). */
  readonly cicp?: readonly [number, number, number, number];
}

function chunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  Buffer.from(data).copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function pngRaw(spec: PngSpec): Buffer {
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
  return raw;
}

function pngHead(spec: PngSpec): Buffer[] {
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
  if (spec.cicp) parts.push(chunk('cICP', Uint8Array.from(spec.cicp)));
  if (spec.iccProfile) {
    parts.push(chunk('iCCP', Buffer.concat([Buffer.from(spec.iccProfile.name, 'latin1'), Buffer.from([0, 0]), deflateSync(spec.iccProfile.bytes)])));
  }
  if (spec.palette) parts.push(chunk('PLTE', spec.palette));
  if (spec.trns) parts.push(chunk('tRNS', spec.trns));
  return parts;
}

export function writePng(spec: PngSpec): Uint8Array {
  const parts = pngHead(spec);
  parts.push(chunk('IDAT', deflateSync(pngRaw(spec), { level: 9 })));
  parts.push(chunk('IEND', new Uint8Array(0)));
  return new Uint8Array(Buffer.concat(parts));
}

/**
 * Animated PNG: the first frame is also the default image (IDAT), so a decoder without APNG support
 * shows the same first frame. Every frame is full size, 1 second, no disposal, source blending.
 */
export function writeApng(spec: PngSpec, laterFrames: readonly (Uint8Array | Uint16Array)[]): Uint8Array {
  const parts = pngHead(spec);
  const actl = Buffer.alloc(8);
  actl.writeUInt32BE(1 + laterFrames.length, 0);
  actl.writeUInt32BE(0, 4);
  parts.splice(2, 0, chunk('acTL', actl));
  let sequence = 0;
  const fctl = () => {
    const b = Buffer.alloc(26);
    b.writeUInt32BE(sequence++, 0);
    b.writeUInt32BE(spec.width, 4);
    b.writeUInt32BE(spec.height, 8);
    b.writeUInt16BE(1, 20);
    b.writeUInt16BE(1, 22);
    return chunk('fcTL', b);
  };
  parts.push(fctl(), chunk('IDAT', deflateSync(pngRaw(spec), { level: 9 })));
  for (const samples of laterFrames) {
    parts.push(fctl());
    const data = deflateSync(pngRaw({ ...spec, samples }), { level: 9 });
    const fdat = Buffer.alloc(4 + data.length);
    fdat.writeUInt32BE(sequence++, 0);
    data.copy(fdat, 4);
    parts.push(chunk('fdAT', fdat));
  }
  parts.push(chunk('IEND', new Uint8Array(0)));
  return new Uint8Array(Buffer.concat(parts));
}

// ---------- TIFF (one strip, chunky) ----------

export interface TiffSpec {
  readonly width: number;
  readonly height: number;
  readonly bitsPerSample: 8 | 16 | 32;
  /** 1 min-is-black, 2 RGB, 5 separated (CMYK). */
  readonly photometric: 1 | 2 | 5;
  readonly samplesPerPixel: number;
  /** Count of trailing unassociated-alpha samples. */
  readonly extraAlpha: 0 | 1;
  /** 8/16-bit unsigned integers, or 32-bit IEEE floats (SampleFormat 3) in a Float32Array. */
  readonly samples: Uint8Array | Uint16Array | Float32Array;
  /** 1 none, 8 Adobe Deflate. */
  readonly compression: 1 | 8;
  /** Embedded ICC profile (tag 34675, InterColorProfile). */
  readonly iccProfile?: Uint8Array;
  /** Photoshop layer data (tag 37724, ImageSourceData), already wrapped by {@link photoshopImageSourceData}. */
  readonly imageSourceData?: Uint8Array;
  /** Write a big-endian ('MM') file. Default little-endian ('II'). */
  readonly bigEndian?: boolean;
}

export function writeTiff(spec: TiffSpec): Uint8Array {
  const le = !spec.bigEndian;
  const bytesPerSample = spec.bitsPerSample / 8;
  const raw = Buffer.alloc(spec.samples.length * bytesPerSample);
  for (let i = 0; i < spec.samples.length; i += 1) {
    const v = spec.samples[i]!;
    if (bytesPerSample === 1) raw[i] = v;
    else if (bytesPerSample === 2) { if (le) raw.writeUInt16LE(v, i * 2); else raw.writeUInt16BE(v, i * 2); }
    else if (le) raw.writeFloatLE(v, i * 4); else raw.writeFloatBE(v, i * 4);
  }
  const strip = spec.compression === 8 ? deflateSync(raw, { level: 9 }) : raw;
  type Entry = { tag: number; type: 3 | 4 | 5 | 7; values: number[]; bytes?: Uint8Array };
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
  if (spec.bitsPerSample === 32) entries.push({ tag: 339, type: 3, values: Array.from({ length: spec.samplesPerPixel }, () => 3) });
  if (spec.iccProfile) entries.push({ tag: 34675, type: 7, values: [], bytes: spec.iccProfile });
  if (spec.imageSourceData) entries.push({ tag: 37724, type: 7, values: [], bytes: spec.imageSourceData });
  entries.sort((a, b) => a.tag - b.tag);
  const size = (e: Entry) => (e.bytes ? e.bytes.length : (e.type === 3 ? 2 : 4) * e.values.length);
  const count = (e: Entry) => (e.bytes ? e.bytes.length : e.type === 5 ? e.values.length / 2 : e.values.length);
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
  const u16 = (v: number, at: number) => (le ? out.writeUInt16LE(v, at) : out.writeUInt16BE(v, at));
  const u32 = (v: number, at: number) => (le ? out.writeUInt32LE(v, at) : out.writeUInt32BE(v, at));
  out.write(le ? 'II' : 'MM', 0, 'latin1');
  u16(42, 2);
  u32(ifdOffset, 4);
  u16(entries.length, ifdOffset);
  entries.forEach((e, i) => {
    const at = ifdOffset + 2 + i * 12;
    u16(e.tag, at);
    u16(e.type, at + 2);
    u32(count(e), at + 4);
    const target = extraOffsets.get(e);
    let p = target ?? at + 8;
    if (target !== undefined) u32(target, at + 8);
    if (e.bytes) { Buffer.from(e.bytes).copy(out, p); return; }
    for (const v of e.values) {
      if (e.type === 3) { u16(v, p); p += 2; } else { u32(v, p); p += 4; }
    }
  });
  u32(0, ifdOffset + 2 + entries.length * 12);
  Buffer.from(strip).copy(out, stripOffset);
  return new Uint8Array(out);
}

/**
 * Wraps a PSD "layer info" block (the layer and mask section's layer info, without its length) as
 * the TIFF ImageSourceData payload Photoshop writes for a layered TIFF: the signature string, then
 * one `8BIMLayr` tagged block. Big-endian, for a big-endian TIFF.
 */
export function photoshopImageSourceData(layerInfo: Uint8Array): Uint8Array {
  const padded = Math.ceil(layerInfo.length / 4) * 4;
  const header = Buffer.from('Adobe Photoshop Document Data Block\0', 'latin1');
  const out = Buffer.alloc(header.length + 12 + padded);
  header.copy(out, 0);
  out.write('8BIMLayr', header.length, 'latin1');
  out.writeUInt32BE(padded, header.length + 8);
  Buffer.from(layerInfo).copy(out, header.length + 12);
  return new Uint8Array(out);
}

/** Extracts the layer info block (without its 4-byte length) from a PSD file written by ag-psd. */
export function psdLayerInfo(psd: Uint8Array): Uint8Array {
  const b = Buffer.from(psd);
  let p = 26;
  p += 4 + b.readUInt32BE(p); // colour mode data
  p += 4 + b.readUInt32BE(p); // image resources
  p += 4; // layer and mask information length
  const length = b.readUInt32BE(p);
  return new Uint8Array(b.subarray(p + 4, p + 4 + length));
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
  readonly depth: 8 | 16 | 32;
  /** 1 greyscale, 3 RGB, 4 CMYK. */
  readonly mode: 1 | 3 | 4;
  /** Planar channel data, one array per channel, in the file's stored sense. */
  readonly channels: readonly (Uint8Array | Uint16Array | Float32Array)[];
  readonly psb?: boolean;
  /** Embedded ICC profile (image resource 1039). */
  readonly iccProfile?: Uint8Array;
}

export function writeFlatPsd(spec: FlatPsdSpec): Uint8Array {
  const bps = spec.depth / 8;
  const plane = spec.width * spec.height * bps;
  let resources = Buffer.alloc(0);
  if (spec.iccProfile) {
    const icc = Buffer.from(spec.iccProfile);
    // 8BIM, id, empty Pascal name (padded to even), size, data (padded to even).
    resources = Buffer.alloc(4 + 2 + 2 + 4 + icc.length + (icc.length % 2));
    resources.write('8BIM', 0, 'latin1');
    resources.writeUInt16BE(1039, 4);
    resources.writeUInt32BE(icc.length, 8);
    icc.copy(resources, 12);
  }
  const header = 26 + 4 + 4 + resources.length + (spec.psb ? 8 : 4) + 2;
  const out = Buffer.alloc(header + plane * spec.channels.length);
  out.write('8BPS', 0, 'latin1');
  out.writeUInt16BE(spec.psb ? 2 : 1, 4);
  out.writeUInt16BE(spec.channels.length, 12);
  out.writeUInt32BE(spec.height, 14);
  out.writeUInt32BE(spec.width, 18);
  out.writeUInt16BE(spec.depth, 22);
  out.writeUInt16BE(spec.mode, 24);
  // Colour mode data and layer/mask info are empty; then compression 0 (raw).
  out.writeUInt32BE(resources.length, 30);
  resources.copy(out, 34);
  let p = header;
  spec.channels.forEach((channel) => {
    for (let i = 0; i < channel.length; i += 1) {
      if (bps === 1) out[p + i] = channel[i]!;
      else if (bps === 2) out.writeUInt16BE(channel[i]!, p + i * 2);
      else out.writeFloatBE(channel[i]!, p + i * 4);
    }
    p += plane;
  });
  return new Uint8Array(out);
}

// ---------- Layered PSD in any color mode (raw planes), for what ag-psd does not write ----------

export interface PlanarLayer {
  readonly name: string;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  /** One plane per color channel in the file's stored sense, then alpha. */
  readonly planes: readonly (readonly number[])[];
  /** What follows the name of the layer, such as the block of an adjustment. */
  readonly blocks?: Uint8Array;
}

export function writeLayeredPsd(spec: {
  readonly width: number; readonly height: number; readonly depth: 8 | 16; readonly mode: number;
  readonly colorModeData?: Uint8Array; readonly picture: readonly (readonly number[])[]; readonly layers: readonly PlanarLayer[];
}): Uint8Array {
  const bytes = spec.depth / 8;
  const u16 = (value: number): Buffer => { const out = Buffer.alloc(2); out.writeInt16BE(value << 16 >> 16); return out; };
  const u32 = (value: number): Buffer => { const out = Buffer.alloc(4); out.writeUInt32BE(value); return out; };
  const plane = (values: readonly number[]): Buffer => (bytes === 1 ? Buffer.from(values) : Buffer.concat(values.map((value) => u16(value))));
  const block = (data: Buffer): Buffer => Buffer.concat([u32(data.length), data]);
  const records = spec.layers.map(({ blocks = new Uint8Array(), height, left, name, planes, top, width }) => {
    const title = Buffer.alloc(Math.ceil((name.length + 1) / 4) * 4);
    title[0] = name.length;
    title.write(name, 1, 'latin1');
    return Buffer.concat([
      u32(top), u32(left), u32(top + height), u32(left + width), u16(planes.length),
      ...planes.map((_, index) => Buffer.concat([u16(index === planes.length - 1 ? -1 : index), u32(2 + width * height * bytes)])),
      Buffer.from('8BIMnorm', 'latin1'), Buffer.from([255, 0, 0, 0]), block(Buffer.concat([u32(0), u32(0), title, blocks])),
    ]);
  });
  let info = Buffer.concat([u16(spec.layers.length), ...records, ...spec.layers.flatMap(({ planes }) => planes.map((values) => Buffer.concat([u16(0), plane(values)])))]);
  if (info.length % 4) info = Buffer.concat([info, Buffer.alloc(4 - info.length % 4)]);
  // Photoshop keeps deeper layers in a block of their own and leaves the usual place empty.
  const layers = spec.layers.length === 0 ? Buffer.alloc(0)
    : spec.depth === 8 ? Buffer.concat([block(info), u32(0)]) : Buffer.concat([u32(0), u32(0), Buffer.from('8BIMLr16', 'latin1'), block(info)]);
  return new Uint8Array(Buffer.concat([
    Buffer.from('8BPS', 'latin1'), u16(1), Buffer.alloc(6), u16(spec.picture.length), u32(spec.height), u32(spec.width), u16(spec.depth), u16(spec.mode),
    block(Buffer.from(spec.colorModeData ?? [])), u32(0), block(layers), u16(0), ...spec.picture.map(plane),
  ]));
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

/** APP1 XMP segment whose only property is tiff:Orientation (no Exif segment). */
export function xmpOrientationSegment(orientation: number): Uint8Array {
  const packet = '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>'
    + '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
    + `<rdf:Description rdf:about="" xmlns:tiff="http://ns.adobe.com/tiff/1.0/" tiff:Orientation="${orientation.toString()}"/>`
    + '</rdf:RDF></x:xmpmeta><?xpacket end="w"?>';
  return segment(0xe1, Buffer.concat([Buffer.from('http://ns.adobe.com/xap/1.0/\0', 'latin1'), Buffer.from(packet, 'utf8')]));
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
