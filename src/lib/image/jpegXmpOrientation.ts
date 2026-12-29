/**
 * A JPEG whose only orientation is XMP `tiff:Orientation` (no Exif Orientation tag). Browsers apply
 * only the Exif tag, so such a photo would open sideways. `withXmpOrientationAsExif` returns the
 * same bytes with a minimal Exif APP1 segment carrying that orientation, inserted after SOI and any
 * APP0 (JFIF) segments; every browser decode and header probe then reads it as it reads any Exif
 * orientation. Exif wins when both declare one: a file with an Exif Orientation tag is never changed.
 * The scan stops at the first SOS, so only the header is read.
 */

const XMP_HEADER = 'http://ns.adobe.com/xap/1.0/\0';
const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00] as const;
const TIFF_TAG_ORIENTATION = 0x0112;
const TIFF_NAMESPACE = 'http://ns.adobe.com/tiff/1.0/';
const MAX_IFD_ENTRIES = 512;

/** Bytes a caller reads from the head of a file before asking; a header past this is left alone. */
export const JPEG_XMP_ORIENTATION_HEAD_BYTES = 256 * 1024;

/** A real photo has about ten. Chromium gives up between 50 and 99 (measured 2026-12-22); other engines may not. */
const MAX_JPEG_SCANS = 100;

export class JpegScanLimitError extends Error {
  constructor() {
    super('This JPEG asks to be drawn in far more passes than a photo needs, so it was not opened.');
    this.name = 'JpegScanLimitError';
  }
}

/**
 * Throws for a JPEG that asks for more passes over its pixels than any photo: a few bytes each, and every one costs a
 * walk over the whole picture. Skips from marker to marker, so 85 MB takes milliseconds.
 */
export function assertJpegScanCount(bytes: Uint8Array): void {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return;
  let scans = 0;
  for (let at = bytes.indexOf(0xff, 2); at >= 0 && at + 4 <= bytes.length; at = bytes.indexOf(0xff, at)) {
    const marker = bytes[at + 1]!;
    if (marker === 0xd9) return;
    if (marker === 0xda && ++scans > MAX_JPEG_SCANS) throw new JpegScanLimitError();
    if (marker === 0xff) at += 1;
    else if (marker <= 1 || (marker >= 0xd0 && marker <= 0xd8)) at += 2;
    else at += 2 + Math.max(2, (bytes[at + 2]! << 8) | bytes[at + 3]!);
  }
}

interface JpegHeaderScan {
  /** Exif Orientation 1–8 when an Exif segment declares one. */
  readonly exifOrientation: number | null;
  /** XMP tiff:Orientation 1–8 when the XMP packet declares one. */
  readonly xmpOrientation: number | null;
  /** Offset just past SOI and any leading APP0 segments: where a new Exif segment goes. */
  readonly insertAt: number;
  /** The scan reached SOS (or EOI) inside `bytes`, so nothing later in the header was missed. */
  readonly complete: boolean;
  /** The first scan of a sequential JPEG holds every channel, so decoders stop after it. */
  readonly oneScan: boolean;
}

function scanJpegHeader(bytes: Uint8Array): JpegHeaderScan | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let exifOrientation = null as number | null;
  let xmpOrientation = null as number | null;
  let insertAt = 2;
  let leadingApp0 = true;
  let sequentialChannels = 0;
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1]!;
    if (marker === 0xff) { offset += 1; continue; }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { offset += 2; continue; }
    if (marker === 0xda || marker === 0xd9) {
      return { exifOrientation, xmpOrientation, insertAt, complete: true, oneScan: sequentialChannels > 0 && bytes[offset + 4] === sequentialChannels };
    }
    const length = (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
    if (length < 2) return null;
    const payload = offset + 4;
    const end = offset + 2 + length;
    if (end > bytes.length) break;
    if (marker === 0xe1) {
      if (startsWith(bytes, payload, EXIF_HEADER)) {
        exifOrientation ??= readExifOrientation(bytes, payload + EXIF_HEADER.length, end);
      } else if (startsWithText(bytes, payload, XMP_HEADER)) {
        xmpOrientation ??= readXmpOrientation(bytes.subarray(payload + XMP_HEADER.length, end));
      }
    }
    if (marker === 0xc0 || marker === 0xc1) sequentialChannels = bytes[payload + 5]!;
    if (leadingApp0 && marker === 0xe0) insertAt = end;
    else leadingApp0 = false;
    offset = end;
  }
  return { exifOrientation, xmpOrientation, insertAt, complete: false, oneScan: false };
}

/**
 * The XMP orientation a browser would ignore: XMP tiff:Orientation 2–8 when no Exif segment declares
 * an orientation. Null for anything else, including a header that does not end within `bytes`.
 */
export function jpegXmpOnlyOrientation(bytes: Uint8Array): number | null {
  const scan = scanJpegHeader(bytes);
  if (!scan?.complete || scan.exifOrientation !== null) return null;
  const xmp = scan.xmpOrientation;
  return xmp !== null && xmp !== 1 ? xmp : null;
}

/**
 * The JPEG with its XMP-only orientation carried as an Exif Orientation tag, or null when nothing
 * needs to change (not a JPEG, Exif already declares one, no XMP orientation, or it is 1).
 * `head` may be the first bytes of the file; `whole` is the full file the result is built from.
 */
export function withXmpOrientationAsExif(whole: Uint8Array, head: Uint8Array = whole): Uint8Array | null {
  const scan = scanJpegHeader(head);
  if (!scan?.complete || scan.exifOrientation !== null) return null;
  const orientation = scan.xmpOrientation;
  if (orientation === null || orientation === 1) return null;
  const segment = exifOrientationSegment(orientation);
  const out = new Uint8Array(whole.length + segment.length);
  out.set(whole.subarray(0, scan.insertAt), 0);
  out.set(segment, scan.insertAt);
  out.set(whole.subarray(scan.insertAt), scan.insertAt + segment.length);
  return out;
}

/**
 * `file` itself, or a File of the same name, type and modification time whose bytes carry its
 * XMP-only orientation as Exif. Reads the head first: an ordinary photo is read whole here only when it is
 * drawn in several passes, which are counted before any decoder gets the file ({@link assertJpegScanCount}).
 */
export async function jpegFileWithXmpOrientation(file: File): Promise<File> {
  const head = new Uint8Array(await file.slice(0, JPEG_XMP_ORIENTATION_HEAD_BYTES).arrayBuffer());
  if (head[0] !== 0xff || head[1] !== 0xd8) return file;
  const rewrite = jpegXmpOnlyOrientation(head) !== null;
  const count = scanJpegHeader(head)?.oneScan !== true;
  if (!rewrite && !count) return file;
  const whole = head.length >= file.size ? head : new Uint8Array(await file.arrayBuffer());
  if (count) assertJpegScanCount(whole);
  const rewritten = rewrite ? withXmpOrientationAsExif(whole, head) : null;
  if (!rewritten) return file;
  return new File([rewritten as Uint8Array<ArrayBuffer>], file.name, { type: file.type, lastModified: file.lastModified });
}

/** APP1 Exif segment: big-endian TIFF header, IFD0 with the one Orientation (SHORT) entry. */
function exifOrientationSegment(orientation: number): Uint8Array {
  const tiff = [
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08,
    0x00, 0x01,
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
  ];
  const length = 2 + EXIF_HEADER.length + tiff.length;
  return Uint8Array.from([0xff, 0xe1, length >> 8, length & 0xff, ...EXIF_HEADER, ...tiff]);
}

/** Orientation 1 to 8 of the Exif block at `start`, with or without its `Exif` heading, or null. */
export function readExifOrientation(bytes: Uint8Array, start: number, limit: number): number | null {
  const tiffBase = startsWith(bytes, start, EXIF_HEADER) ? start + EXIF_HEADER.length : start, end = Math.min(limit, bytes.length);
  if (tiffBase + 8 > end) return null;
  const little = bytes[tiffBase] === 0x49 && bytes[tiffBase + 1] === 0x49;
  const big = bytes[tiffBase] === 0x4d && bytes[tiffBase + 1] === 0x4d;
  if (!little && !big) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(tiffBase + 2, little) !== 42) return null;
  const ifd = tiffBase + view.getUint32(tiffBase + 4, little);
  if (ifd < tiffBase || ifd + 2 > end) return null;
  const count = Math.min(view.getUint16(ifd, little), MAX_IFD_ENTRIES);
  for (let index = 0; index < count; index += 1) {
    const entry = ifd + 2 + index * 12;
    if (entry + 12 > end) break;
    if (view.getUint16(entry, little) !== TIFF_TAG_ORIENTATION) continue;
    const type = view.getUint16(entry + 2, little);
    const value = type === 3 ? view.getUint16(entry + 8, little)
      : type === 4 ? view.getUint32(entry + 8, little)
        : type === 1 ? bytes[entry + 8]! : 0;
    return value >= 1 && value <= 8 ? value : null;
  }
  return null;
}

/** `prefix:Orientation="6"` or `<prefix:Orientation>6</prefix:Orientation>` for each prefix bound to the TIFF namespace. */
function readXmpOrientation(packetBytes: Uint8Array): number | null {
  const packet = new TextDecoder('utf-8', { fatal: false }).decode(packetBytes);
  const prefixes = new Set<string>();
  for (const match of packet.matchAll(/xmlns:([A-Za-z_][\w.-]*)\s*=\s*["']([^"']*)["']/g)) {
    if (match[2] === TIFF_NAMESPACE) prefixes.add(match[1]!);
  }
  for (const prefix of prefixes) {
    const name = prefix.replace(/[.-]/g, '\\$&');
    const found = new RegExp(`${name}:Orientation\\s*=\\s*["']\\s*(\\d+)\\s*["']|<${name}:Orientation>\\s*(\\d+)\\s*</${name}:Orientation>`).exec(packet);
    if (!found) continue;
    const value = Number(found[1] ?? found[2]);
    return Number.isInteger(value) && value >= 1 && value <= 8 ? value : null;
  }
  return null;
}

function startsWith(bytes: Uint8Array, at: number, expected: readonly number[]): boolean {
  return expected.every((byte, index) => bytes[at + index] === byte);
}

function startsWithText(bytes: Uint8Array, at: number, text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    if (bytes[at + index] !== text.charCodeAt(index)) return false;
  }
  return true;
}
