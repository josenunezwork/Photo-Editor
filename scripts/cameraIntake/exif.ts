import { BOUNDS, refuse, type Orientation } from './contract';

export interface Exif { orientation: Orientation; srgb: boolean; ycbcrEnvelope: boolean }
export interface AppearanceExif extends Exif { uncalibrated: boolean }
type Directory = 'image' | 'exif' | 'gps' | 'interop' | 'thumbnail';
const SIZES = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];
const COLOUR = new Set([0x012d, 0x013e, 0x013f, 0x0211, 0x0214, 0x8773, 0xa500]);
const IMAGE_TAGS = new Set([0x100, 0x101, 0x103, 0x106, 0x10e, 0x10f, 0x110, 0x112, 0x11a, 0x11b,
  0x128, 0x131, 0x132, 0x13b, 0x213, 0x8298, 0x8769, 0x8825]);
const EXIF_TAGS = new Set([0x829a, 0x829d, 0x8822, 0x8824, 0x8827, 0x8828, 0x8830, 0x8831, 0x8832, 0x8833,
  0x8834, 0x8835, 0x9000, 0x9003, 0x9004, 0x9010, 0x9011, 0x9012, 0x9101, 0x9102,
  0x9201, 0x9202, 0x9203, 0x9204, 0x9205, 0x9206, 0x9207, 0x9208, 0x9209, 0x920a, 0x9214,
  0x927c, 0x9286, 0x9290, 0x9291, 0x9292, 0xa000, 0xa001, 0xa002, 0xa003, 0xa004, 0xa005,
  0xa20b, 0xa20c, 0xa20e, 0xa20f, 0xa210, 0xa214, 0xa215, 0xa217, 0xa300, 0xa301, 0xa302,
  0xa401, 0xa402, 0xa403, 0xa404, 0xa405, 0xa406, 0xa407, 0xa408, 0xa409, 0xa40a, 0xa40b, 0xa40c,
  0xa420, 0xa430, 0xa431, 0xa432, 0xa433, 0xa434, 0xa435]);
const ASCII = new Set([0x10e, 0x10f, 0x110, 0x131, 0x132, 0x13b, 0x8298, 0x8824, 0x9003, 0x9004,
  0x9010, 0x9011, 0x9012, 0x9290, 0x9291, 0x9292, 0xa004, 0xa420, 0xa430, 0xa431, 0xa433, 0xa434, 0xa435]);
const RATIONAL = new Set([0x11a, 0x11b, 0x829a, 0x829d, 0x9102, 0x9202, 0x9205, 0x9206, 0x920a,
  0xa20b, 0xa20e, 0xa20f, 0xa215, 0xa404]);
const SIGNED_RATIONAL = new Set([0x9201, 0x9203, 0x9204]);
const LONG = new Set([0x8831, 0x8832, 0x8833, 0x8834, 0x8835]);
const UNDEFINED = new Set([0x8828, 0x9000, 0x9101, 0x927c, 0x9286, 0xa000, 0xa20c, 0xa300, 0xa301, 0xa302, 0xa40b]);

/** TIFF offsets are relative to this APP1 only. Private values are bounded but never returned. */
export function readExif(payload: Buffer): Exif {
  const { uncalibrated: _uncalibrated, ...result } = parseExif(payload);
  return result;
}

export function readAppearanceExif(payload: Buffer, thumbnail: (bytes: Buffer) => void): AppearanceExif {
  return parseExif(payload, thumbnail);
}

function parseExif(payload: Buffer, thumbnail?: (bytes: Buffer) => void): AppearanceExif {
  if (payload.length < 14 || !payload.subarray(0, 6).equals(Buffer.from('Exif\0\0'))) refuse('malformed-exif');
  const tiff = payload.subarray(6), endian = tiff.toString('latin1', 0, 2);
  if (endian !== 'II' && endian !== 'MM') refuse('malformed-exif');
  const little = endian === 'II';
  const span = (offset: number, bytes: number): void => {
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(bytes) || offset < 0 || bytes < 0
      || offset + bytes > tiff.length) refuse('malformed-exif');
  };
  const u16 = (offset: number): number => { span(offset, 2); return little ? tiff.readUInt16LE(offset) : tiff.readUInt16BE(offset); };
  const u32 = (offset: number): number => { span(offset, 4); return little ? tiff.readUInt32LE(offset) : tiff.readUInt32BE(offset); };
  if (u16(2) !== 42 || u32(4) < 8) refuse('malformed-exif');
  const visited = new Set<number>(), ranges: { start: number; end: number; structure: boolean }[] = [{ start: 0, end: 8, structure: true }];
  let entries = 0, orientation: Orientation = 1, srgb = false, uncalibrated = false, version = '', components = false, interop = false, interopVersion = false, positioning = false;
  const add = (start: number, size: number, structure: boolean): void => {
    span(start, size);
    if (ranges.some(r => start < r.end && start + size > r.start && (structure || r.structure))) refuse('malformed-exif-overlap');
    ranges.push({ start, end: start + size, structure });
  };
  const walk = (offset: number, kind: Directory): void => {
    if (!offset || visited.has(offset) || visited.size >= BOUNDS.ifds) refuse('malformed-exif-graph');
    visited.add(offset);
    const count = u16(offset);
    entries += count;
    if (entries > BOUNDS.tags) refuse('exif-tag-limit');
    add(offset, 2 + count * 12 + 4, true);
    const seen = new Set<number>(), children: { offset: number; kind: Directory }[] = [];
    let thumbOffset: number | null = null, thumbLength: number | null = null, thumbOrientation: number | null = null, thumbCompression = false;
    for (let i = 0; i < count; i++) {
      const entry = offset + 2 + i * 12, tag = u16(entry), type = u16(entry + 2), n = u32(entry + 4);
      if (seen.has(tag) || !SIZES[type] || !n) refuse('malformed-exif-tag');
      seen.add(tag);
      const size = SIZES[type]! * n, at = size <= 4 ? entry + 8 : u32(entry + 8);
      span(at, size);
      if (size > 4) add(at, size, false);
      const scalar = (wanted: number): number => {
        if (type !== wanted || n !== 1) refuse('malformed-exif-tag');
        return wanted === 3 ? u16(at) : u32(at);
      };
      if (COLOUR.has(tag)) refuse('exif-colour-evidence-unsupported');
      const allowed = kind === 'gps' ? tag <= 0x1f : kind === 'interop' ? [1, 2, 0x1000, 0x1001, 0x1002].includes(tag)
        : kind === 'exif' ? EXIF_TAGS.has(tag) : kind === 'thumbnail' ? IMAGE_TAGS.has(tag) || tag === 0x201 || tag === 0x202 : IMAGE_TAGS.has(tag);
      if (!allowed) refuse('exif-tag-unsupported');
      const requireShape = (types: number[], count?: number): void => {
        if (!types.includes(type) || count !== undefined && n !== count) refuse('malformed-exif-tag-shape');
      };
      if (kind === 'gps') {
        if (tag === 0) requireShape([1], 4);
        else if (tag === 5) requireShape([1], 1);
        else if (tag === 30) requireShape([3], 1);
        else if ([27, 28].includes(tag)) requireShape([7]);
        else if ([1, 3, 8, 9, 10, 12, 14, 16, 18, 19, 21, 23, 25, 29].includes(tag)) requireShape([2], [8, 18].includes(tag) ? undefined : tag === 29 ? 11 : 2);
        else requireShape([5], [2, 4, 7, 20, 22].includes(tag) ? 3 : 1);
      } else if (kind === 'interop') {
        if (tag === 1 || tag === 0x1000) requireShape([2]);
        else if (tag === 2) requireShape([7], 4);
        else requireShape([3, 4], 1);
      } else if (ASCII.has(tag)) requireShape([2], [0x132, 0x9003, 0x9004].includes(tag) ? 20 : tag === 0xa420 ? 33 : undefined);
      else if (RATIONAL.has(tag)) requireShape([5], 1);
      else if (SIGNED_RATIONAL.has(tag)) requireShape([10], 1);
      else if (LONG.has(tag) || [0x8769, 0x8825, 0xa005, 0x201, 0x202].includes(tag)) requireShape([4], 1);
      else if ([0x100, 0x101, 0xa002, 0xa003].includes(tag)) requireShape([3, 4], 1);
      else if (tag === 0xa432) requireShape([5], 4);
      else if (tag === 0x9214 || tag === 0xa214 || tag === 0x8827) requireShape([3]);
      else if (UNDEFINED.has(tag)) requireShape([7], [0x9000, 0x9101, 0xa000].includes(tag) ? 4 : [0xa300, 0xa301].includes(tag) ? 1 : undefined);
      else requireShape([3], 1);
      if (type === 2 && tiff[at + size - 1] !== 0) refuse('malformed-exif-ascii');
      if (type === 5 || type === 10) for (let r = at; r < at + size; r += 8) {
        if (!u32(r + 4)) refuse('malformed-exif-rational');
      }
      if (tag === 0x0112) {
        const value = scalar(3);
        if (kind !== 'image' && kind !== 'thumbnail') refuse('ambiguous-exif-orientation');
        if (value < 1 || value > 8) refuse('malformed-exif-orientation');
        if (kind === 'image') orientation = value as Orientation;
        else if (thumbnail) thumbOrientation = value;
        else if (value !== orientation) refuse('conflicting-exif-orientation');
      } else if (tag === 0xa001) {
        const value = scalar(3);
        if (kind !== 'exif' || (value !== 1 && !(thumbnail && value === 65535))) refuse('exif-colour-evidence-unsupported');
        srgb = value === 1; uncalibrated = value === 65535;
      } else if (tag === 0x8769 || tag === 0x8825 || tag === 0xa005) {
        if ((tag === 0xa005 ? kind !== 'exif' : kind !== 'image')) refuse('malformed-exif-graph');
        const child = scalar(4);
        if (!child) refuse('malformed-exif-graph');
        children.push({ offset: child, kind: tag === 0x8769 ? 'exif' : tag === 0x8825 ? 'gps' : 'interop' });
      } else if (tag === 0x9000) {
        if (kind !== 'exif' || type !== 7 || n !== 4) refuse('malformed-exif-tag');
        version = tiff.toString('latin1', at, at + size);
        if (!['0200', '0210', '0220', '0230', '0231', '0232'].includes(version)) refuse('exif-version-unsupported');
      } else if (tag === 0x9101) {
        if (kind !== 'exif' || type !== 7 || n !== 4 || !tiff.subarray(at, at + size).equals(Buffer.from([1, 2, 3, 0]))) refuse('exif-colour-model-unsupported');
        components = true;
      } else if (kind === 'interop' && tag === 1) {
        if (type !== 2 || n !== 4 || !tiff.subarray(at, at + size).equals(Buffer.from('R98\0'))) refuse('exif-colour-evidence-unsupported');
        interop = true;
      } else if (kind === 'interop' && tag === 2) {
        if (type !== 7 || n !== 4 || !tiff.subarray(at, at + size).equals(Buffer.from('0100'))) refuse('exif-interop-unsupported');
        interopVersion = true;
      } else if (tag === 0x0106 && kind !== 'gps') {
        if (scalar(3) !== 6) refuse('exif-colour-model-unsupported');
      } else if (tag === 0x0213) {
        if (![1, 2].includes(scalar(3))) refuse('exif-colour-model-unsupported');
        if (kind === 'image') positioning = true;
      } else if (tag === 0x0103) {
        if (scalar(3) !== 6) refuse('exif-compression-unsupported');
        if (kind === 'thumbnail') thumbCompression = true;
      } else if (tag === 0x0201 || tag === 0x0202) {
        if (kind !== 'thumbnail') refuse('exif-thumbnail-unsupported');
        if (tag === 0x0201) thumbOffset = scalar(4); else thumbLength = scalar(4);
      }
    }
    if (thumbOffset !== null || thumbLength !== null) {
      if (thumbOffset === null || thumbLength === null || !thumbLength) refuse('malformed-exif-thumbnail');
      if (thumbnail && ranges.some(r => thumbOffset! < r.end && thumbOffset! + thumbLength! > r.start)) refuse('malformed-exif-thumbnail');
      add(thumbOffset, thumbLength, false);
      if (thumbnail) {
        if (!thumbCompression) refuse('malformed-exif-thumbnail');
        thumbnail(tiff.subarray(thumbOffset, thumbOffset + thumbLength));
      }
    }
    if (thumbnail && kind === 'thumbnail' && (thumbOffset === null || thumbLength === null || !thumbCompression)
      && thumbOrientation !== null) refuse('ambiguous-exif-thumbnail-orientation');
    for (const child of children) walk(child.offset, child.kind);
    const next = u32(offset + 2 + count * 12);
    if (next) {
      if (kind !== 'image') refuse('exif-directory-chain-unsupported');
      walk(next, 'thumbnail');
    }
  };
  walk(u32(4), 'image');
  if (thumbnail && interop && !srgb) refuse('exif-interop-colour-conflict');
  return { orientation, srgb, uncalibrated, ycbcrEnvelope: version === '0220' && srgb && components && interop && interopVersion && positioning };
}
