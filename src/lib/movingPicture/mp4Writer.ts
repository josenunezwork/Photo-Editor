import { concatenateBytes } from '@/lib/bytes';

/** ISO/IEC 23091-4 / H.273 nclx colour parameters for the MP4 `colr` box. */
export interface Mp4ColorSpace {
  readonly primaries: number;
  readonly transfer: number;
  readonly matrix: number;
  readonly fullRange: boolean;
}

export interface Mp4Sample {
  readonly data: Uint8Array;
  readonly durationTicks: number;
  readonly ctsOffsetTicks?: number;
  readonly isKey: boolean;
}

export interface Mp4WriteOptions {
  readonly width: number;
  readonly height: number;
  readonly timescale: number;
  readonly samples: readonly Mp4Sample[];
  readonly avcC: Uint8Array;
  readonly colorSpace: Mp4ColorSpace;
  /** Optional UTF-8 XMP metadata packet (written as a standard top-level Adobe XMP `uuid` box). */
  readonly xmpPacket?: string | null;
}

/** Standard Adobe XMP UUID for ISO Base Media File Format (XMP Spec Part 3, §1.2.2). */
export const MP4_XMP_UUID = new Uint8Array([
  0xbe, 0x7a, 0xcf, 0xcb, 0x97, 0xa9, 0x42, 0xe8,
  0x9c, 0x71, 0x99, 0x94, 0x91, 0xe3, 0xaf, 0xac,
]);

const textEncoder = new TextEncoder();

function ascii(value: string): Uint8Array {
  const out = new Uint8Array(value.length);
  for (let i = 0; i < value.length; i += 1) out[i] = value.charCodeAt(i) & 0xff;
  return out;
}

function u16(value: number): Uint8Array {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, value & 0xffff, false);
  return b;
}

function u32(value: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, value >>> 0, false);
  return b;
}

function i32(value: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setInt32(0, value | 0, false);
  return b;
}

function box(type: string, parts: readonly Uint8Array[]): Uint8Array {
  const payloadLength = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const totalLength = 8 + payloadLength;
  const header = new Uint8Array(8);
  new DataView(header.buffer).setUint32(0, totalLength >>> 0, false);
  header.set(ascii(type), 4);
  return concatenateBytes([header, ...parts]);
}

function fullBox(type: string, version: number, flags: number, parts: readonly Uint8Array[]): Uint8Array {
  const vf = new Uint8Array(4);
  vf[0] = version & 0xff;
  vf[1] = (flags >>> 16) & 0xff;
  vf[2] = (flags >>> 8) & 0xff;
  vf[3] = flags & 0xff;
  return box(type, [vf, ...parts]);
}

const IDENTITY_MATRIX = concatenateBytes([
  u32(0x0001_0000), u32(0), u32(0),
  u32(0), u32(0x0001_0000), u32(0),
  u32(0), u32(0), u32(0x4000_0000),
]);

/** Maps WebCodecs `VideoColorSpaceInit` names to ISO/IEC 23091-4 / H.273 numeric codes. */
export function mapWebCodecsColorSpace(cs: VideoColorSpaceInit | null | undefined): Mp4ColorSpace {
  const primaries = cs?.primaries === 'bt470bg' ? 5
    : cs?.primaries === 'smpte170m' ? 6
    : 1; // bt709 (same chromaticities as sRGB)
  const transfer = cs?.transfer === 'iec61966-2-1' ? 13
    : cs?.transfer === 'smpte170m' ? 6
    : 1; // bt709
  const matrix = cs?.matrix === 'rgb' ? 0
    : cs?.matrix === 'bt470bg' ? 5
    : cs?.matrix === 'smpte170m' ? 6
    : 1; // bt709
  return {
    primaries,
    transfer,
    matrix,
    fullRange: cs?.fullRange === true,
  };
}

function buildStts(samples: readonly Mp4Sample[]): Uint8Array {
  const runs: Array<{ count: number; delta: number }> = [];
  for (const sample of samples) {
    const delta = Math.max(1, Math.round(sample.durationTicks));
    const prev = runs[runs.length - 1];
    if (prev && prev.delta === delta) {
      prev.count += 1;
    } else {
      runs.push({ count: 1, delta });
    }
  }
  const parts: Uint8Array[] = [u32(runs.length)];
  for (const run of runs) parts.push(u32(run.count), u32(run.delta));
  return fullBox('stts', 0, 0, parts);
}

/**
 * Emits a universally compatible `ctts` v0 box (unsigned offsets) only when
 * true B-frame reordering is present, paired with a `mediaTimeShift` for `edts`
 * so presentation always starts cleanly at PTS 0.
 */
function buildCttsAndShift(samples: readonly Mp4Sample[]): { readonly ctts: Uint8Array | null; readonly mediaTimeShift: number } {
  const rawOffsets = samples.map((sample) => Math.round(sample.ctsOffsetTicks ?? 0));
  if (!rawOffsets.some((offset) => offset !== 0)) {
    return { ctts: null, mediaTimeShift: 0 };
  }
  const minOffset = Math.min(...rawOffsets);
  const shift = minOffset < 0 ? -minOffset : 0;
  const runs: Array<{ count: number; offset: number }> = [];
  for (const raw of rawOffsets) {
    const offset = raw + shift;
    const prev = runs[runs.length - 1];
    if (prev && prev.offset === offset) {
      prev.count += 1;
    } else {
      runs.push({ count: 1, offset });
    }
  }
  const parts: Uint8Array[] = [u32(runs.length)];
  for (const run of runs) parts.push(u32(run.count), u32(run.offset));
  const firstPresentationOffset = rawOffsets[0]! + shift;
  return {
    ctts: fullBox('ctts', 0, 0, parts),
    mediaTimeShift: firstPresentationOffset,
  };
}

function buildEdts(totalDuration: number, mediaTimeShift: number): Uint8Array {
  const elst = fullBox('elst', 0, 0, [
    u32(1), // entry_count
    u32(totalDuration), // segment_duration
    i32(mediaTimeShift), // media_time
    u16(1), // media_rate_integer
    u16(0), // media_rate_fraction
  ]);
  return box('edts', [elst]);
}

function buildStss(samples: readonly Mp4Sample[]): Uint8Array {
  const keys: number[] = [];
  for (let i = 0; i < samples.length; i += 1) {
    if (samples[i]!.isKey) keys.push(i + 1);
  }
  if (keys.length === 0 && samples.length > 0) keys.push(1);
  const parts: Uint8Array[] = [u32(keys.length)];
  for (const index of keys) parts.push(u32(index));
  return fullBox('stss', 0, 0, parts);
}

function buildStsz(samples: readonly Mp4Sample[]): Uint8Array {
  const parts: Uint8Array[] = [u32(0), u32(samples.length)];
  for (const sample of samples) parts.push(u32(sample.data.byteLength));
  return fullBox('stsz', 0, 0, parts);
}

function buildColr(colorSpace: Mp4ColorSpace): Uint8Array {
  return box('colr', [
    ascii('nclx'),
    u16(colorSpace.primaries),
    u16(colorSpace.transfer),
    u16(colorSpace.matrix),
    new Uint8Array([colorSpace.fullRange ? 0x80 : 0x00]),
  ]);
}

function buildMoov(options: Mp4WriteOptions, chunkOffset: number): Uint8Array {
  const { width, height, timescale, samples, avcC, colorSpace } = options;
  const totalDuration = samples.reduce((sum, sample) => sum + Math.max(1, Math.round(sample.durationTicks)), 0);

  const mvhd = fullBox('mvhd', 0, 0, [
    u32(0), // creation_time
    u32(0), // modification_time
    u32(timescale),
    u32(totalDuration),
    u32(0x0001_0000), // rate 1.0
    u16(0x0100), // volume 1.0
    new Uint8Array(10), // reserved
    IDENTITY_MATRIX,
    new Uint8Array(24), // pre_defined
    u32(2), // next_track_ID
  ]);

  const tkhd = fullBox('tkhd', 0, 0x000003, [
    u32(0), // creation_time
    u32(0), // modification_time
    u32(1), // track_ID
    u32(0), // reserved
    u32(totalDuration),
    new Uint8Array(8), // reserved
    u16(0), // layer
    u16(0), // alternate_group
    u16(0), // volume (video)
    u16(0), // reserved
    IDENTITY_MATRIX,
    u32((width & 0xffff) << 16),
    u32((height & 0xffff) << 16),
  ]);

  const mdhd = fullBox('mdhd', 0, 0, [
    u32(0),
    u32(0),
    u32(timescale),
    u32(totalDuration),
    u16(0x55c4), // language 'und'
    u16(0),
  ]);

  const hdlr = fullBox('hdlr', 0, 0, [
    u32(0),
    ascii('vide'),
    new Uint8Array(12),
    ascii('VideoHandler\0'),
  ]);

  const vmhd = fullBox('vmhd', 0, 1, [new Uint8Array(8)]);
  const dref = fullBox('dref', 0, 0, [u32(1), fullBox('url ', 0, 1, [])]);
  const dinf = box('dinf', [dref]);

  const avc1 = box('avc1', [
    new Uint8Array(6), // reserved
    u16(1), // data_reference_index
    new Uint8Array(16), // pre_defined + reserved
    u16(width),
    u16(height),
    u32(0x0048_0000), // horizresolution 72 dpi
    u32(0x0048_0000), // vertresolution 72 dpi
    u32(0), // reserved
    u16(1), // frame_count
    new Uint8Array(32), // compressorname
    u16(0x0018), // depth 24-bit
    u16(0xffff), // pre_defined -1
    box('avcC', [avcC]),
    buildColr(colorSpace),
    box('pasp', [u32(1), u32(1)]),
  ]);

  const stsd = fullBox('stsd', 0, 0, [u32(1), avc1]);
  const stts = buildStts(samples);
  const { ctts, mediaTimeShift } = buildCttsAndShift(samples);
  const stss = buildStss(samples);
  const stsc = fullBox('stsc', 0, 0, [u32(1), u32(1), u32(samples.length), u32(1)]);
  const stsz = buildStsz(samples);
  const stco = fullBox('stco', 0, 0, [u32(1), u32(chunkOffset)]);

  const stbl = box('stbl', ctts ? [stsd, stts, ctts, stss, stsc, stsz, stco] : [stsd, stts, stss, stsc, stsz, stco]);
  const minf = box('minf', [vmhd, dinf, stbl]);
  const mdia = box('mdia', [mdhd, hdlr, minf]);
  const trakParts: Uint8Array[] = [tkhd];
  if (mediaTimeShift > 0) trakParts.push(buildEdts(totalDuration, mediaTimeShift));
  trakParts.push(mdia);
  const trak = box('trak', trakParts);
  return box('moov', [mvhd, trak]);
}

/**
 * Muxes H.264 AVCC samples into a fast-start ISO BMFF MP4 (`ftyp` + `moov` +
 * optional top-level Adobe XMP `uuid` + `mdat`).
 */
export function writeMp4File(options: Mp4WriteOptions): Uint8Array {
  if (options.samples.length === 0) {
    throw new Error('Cannot write an MP4 with zero frames.');
  }
  if (options.avcC.byteLength < 7) {
    throw new Error('Cannot write an MP4 without a valid avcC configuration.');
  }

  const ftyp = box('ftyp', [
    ascii('isom'),
    u32(0x0000_0200),
    ascii('isom'),
    ascii('iso2'),
    ascii('avc1'),
    ascii('mp41'),
  ]);

  const xmpBox = options.xmpPacket
    ? box('uuid', [MP4_XMP_UUID, textEncoder.encode(options.xmpPacket)])
    : null;

  // Compute exact moov length first so stco points straight at mdat's first payload byte.
  const moovSize = buildMoov(options, 0).byteLength;
  const mdatPayloadOffset = ftyp.byteLength + moovSize + (xmpBox?.byteLength ?? 0) + 8;
  const moov = buildMoov(options, mdatPayloadOffset);

  const mdatPayloadSize = options.samples.reduce((sum, sample) => sum + sample.data.byteLength, 0);
  const mdatHeader = new Uint8Array(8);
  new DataView(mdatHeader.buffer).setUint32(0, (8 + mdatPayloadSize) >>> 0, false);
  mdatHeader.set(ascii('mdat'), 4);

  const parts: Uint8Array[] = [ftyp, moov];
  if (xmpBox) parts.push(xmpBox);
  parts.push(mdatHeader);
  for (const sample of options.samples) parts.push(sample.data);
  return concatenateBytes(parts);
}
