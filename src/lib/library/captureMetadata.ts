/**
 * Bounded EXIF capture-metadata reader (IMP17 Lane I).
 *
 * Reads exactly four facts off an ingested photo — capture time, camera make,
 * camera model, and orientation — so the Library can sort a shoot the way a
 * photographer thinks about it. Nothing else is extracted: no GPS, no lens data,
 * no maker notes, no thumbnails.
 *
 * ## Threat model (this parses UNTRUSTED bytes)
 * Every file a user drops is hostile until proven otherwise, so this module is
 * written to the same discipline as `src/lib/image/encodedDimensions.ts`:
 *
 *   • **Bounded input.** The first {@link MAX_CAPTURE_SCAN_BYTES} of the file are
 *     read; a JPEG keeps its EXIF in the first APP1 segment and never needs more.
 *     A longer TIFF may keep a directory behind its pixels, so at most two further
 *     pieces of that size are read, one around each directory.
 *   • **Bounded work.** The JPEG marker walk is capped at
 *     {@link MAX_JPEG_SEGMENTS} segments and each IFD at {@link MAX_IFD_ENTRIES}
 *     entries. Both loops advance monotonically, so neither can spin.
 *   • **No recursion.** The IFD walk descends exactly one level (IFD0 → the Exif
 *     sub-IFD) as two straight-line calls. A sub-IFD pointer that loops back on
 *     itself therefore terminates by construction, not by a visited-set.
 *   • **No allocation proportional to claimed sizes.** An entry's `count` field is
 *     attacker-controlled, so it is range-checked against
 *     {@link MAX_CAPTURE_ASCII_COUNT} and the bytes actually copied are clamped to
 *     {@link MAX_CAPTURE_STRING_BYTES}. A 4 GB claimed string reads 64 bytes.
 *   • **Fail closed, never throw.** Anything malformed yields `null`. Ingest must
 *     never lose a photo because its metadata was junk.
 *
 * ## Privacy posture — this is INPUT-side display only
 * The values here are derived on-device, stored in the client-only
 * `gimpshop-library` IndexedDB database, and used solely to label and order tiles
 * in the Projects browser. They never leave the device: `toSyncableProject` in
 * `src/lib/hosted/syncEngine.ts` and the archive writer in
 * `src/lib/project/projectArchive.ts` both project a document ref through an
 * explicit field allowlist, so a field that is not named there cannot be uploaded
 * or exported by omission.
 *
 * Do not confuse this with the OUTPUT-side EXIF handling elsewhere in the repo.
 * `src/lib/referenceImages/encodedImage.ts` *strips* `eXIf`/`EXIF`/`XMP `/
 * `ICCP` from generated-reference blobs so nothing a user cannot see rides along
 * with an outbound artifact, and `src/lib/export/metadata.ts` *writes* an APP1
 * block the user opted into. Those govern bytes leaving the app; this module only
 * reads bytes coming in and keeps the result local.
 *
 * ## Chunk boundary
 * This module is imported by `bulkIngest.ts` and nothing else. `bulkIngest` is
 * reached exclusively through `await import()`, so the parser rides its lazy
 * chunk and never lands in the entry bundle. Keep it that way: importing this
 * file from `libraryDb.ts`, `types.ts`, or anything under `src/ui/projects/**`
 * would re-pin it onto the eager boot path.
 */

import type { LibraryCaptureMetadata } from './types';

/**
 * Longest piece of a file inspected at once. EXIF sits in the first APP1 segment, whose
 * payload is itself capped at 64 KiB by the JPEG segment-length field, so this
 * comfortably covers a legitimate file while bounding a hostile one.
 */
export const MAX_CAPTURE_SCAN_BYTES = 256 * 1024;

/** Hard cap on JPEG marker segments walked before giving up. */
export const MAX_JPEG_SEGMENTS = 64;

/** Hard cap on directory entries honoured in a single IFD. */
export const MAX_IFD_ENTRIES = 512;

/**
 * Hard cap on an ASCII entry's claimed `count`. No legitimate Make / Model /
 * DateTime value comes close; a larger claim is treated as malformed.
 */
export const MAX_CAPTURE_ASCII_COUNT = 256;

/** Hard cap on bytes copied out of an ASCII entry, whatever its claimed count. */
export const MAX_CAPTURE_STRING_BYTES = 64;

/** TIFF byte-order marks: `II` (little-endian) and `MM` (big-endian). */
const TIFF_LITTLE_ENDIAN = 0x4949;
const TIFF_BIG_ENDIAN = 0x4d4d;
const TIFF_MAGIC = 42;

/** Bytes per IFD entry: tag(2) + type(2) + count(4) + value-or-offset(4). */
const IFD_ENTRY_BYTES = 12;

/** TIFF field types this module understands. Everything else is ignored. */
const TYPE_ASCII = 2;
const TYPE_SHORT = 3;
const TYPE_LONG = 4;
/** Type 13 (`IFD`) — some writers tag the Exif sub-IFD pointer with it. */
const TYPE_IFD = 13;

/** The only tags read. Adding one here is a deliberate scope change. */
const TAG_MAKE = 0x010f;
const TAG_MODEL = 0x0110;
const TAG_ORIENTATION = 0x0112;
/** IFD0 `DateTime` — the fallback capture time for TIFF/scanner files. */
const TAG_DATE_TIME = 0x0132;
/** Pointer to the Exif sub-IFD (the only descent this parser performs). */
const TAG_EXIF_IFD_POINTER = 0x8769;
const TAG_DATE_TIME_ORIGINAL = 0x9003;
const TAG_DATE_TIME_DIGITIZED = 0x9004;

/** `Exif\0\0`, the six-byte APP1 identifier that precedes the TIFF stream. */
const EXIF_APP1_HEADER = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00] as const;

/**
 * `YYYY:MM:DD HH:MM:SS`, the only EXIF datetime spelling accepted. Unset fields
 * are conventionally written as spaces or NULs, which this deliberately rejects.
 */
const EXIF_DATE_TIME = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/;

/** The located TIFF stream inside a container, as absolute buffer offsets. */
interface TiffStream {
  start: number;
  end: number;
}

/** A positioned, endian-aware reader over one TIFF stream. */
interface TiffCursor {
  bytes: Uint8Array;
  /** Absolute buffer offset of the TIFF header (all IFD offsets are relative to it). */
  start: number;
  /** Absolute buffer offset one past the last readable byte. */
  end: number;
  littleEndian: boolean;
}

/** Mutable accumulator threaded through the two IFD passes. */
interface CaptureDraft {
  make: string | null;
  model: string | null;
  orientation: number | null;
  dateTimeOriginal: string | null;
  dateTimeDigitized: string | null;
  dateTime: string | null;
  exifIfdOffset: number | null;
}

/**
 * Reads capture metadata from a file, inspecting its first
 * {@link MAX_CAPTURE_SCAN_BYTES} and, for a longer TIFF, a piece of the same size
 * around each of its two directories. Returns `null` when the file is not a
 * JPEG/TIFF, carries no EXIF, or carries nothing this module extracts. Never
 * throws — a metadata failure must never cost the user the photo.
 */
export async function readCaptureMetadata(file: Blob): Promise<LibraryCaptureMetadata | null> {
  try {
    const head = file.size > MAX_CAPTURE_SCAN_BYTES ? file.slice(0, MAX_CAPTURE_SCAN_BYTES) : file;
    const bytes = new Uint8Array(await head.arrayBuffer());
    return head !== file && isTiffHeader(bytes, 0)
      ? await readLongTiffCaptureMetadata(file, bytes)
      : parseCaptureMetadata(bytes);
  } catch {
    return null;
  }
}

/**
 * A TIFF longer than the scanned prefix. macOS and libtiff write the main
 * directory after the pixels, and macOS leaves the Exif directory at the front:
 * each is looked up on its own, or the time of the last edit would pass for the
 * time the photo was taken.
 */
async function readLongTiffCaptureMetadata(file: Blob, head: Uint8Array): Promise<LibraryCaptureMetadata | null> {
  const cursor = openTiffCursor(head, { start: 0, end: head.length });
  if (!cursor) {
    return null;
  }

  const draft = emptyDraft();
  const mainOffset = readUint32(cursor, 4);
  if (!readIfd(await cursorAroundIfd(file, cursor, mainOffset), mainOffset, draft)) {
    return null;
  }

  if (draft.exifIfdOffset !== null) {
    readIfd(await cursorAroundIfd(file, cursor, draft.exifIfdOffset), draft.exifIfdOffset, draft);
  }

  return finalize(draft);
}

/** `head` itself, or a cursor over the piece of the file around a directory outside it. */
async function cursorAroundIfd(file: Blob, head: TiffCursor, ifdOffset: number): Promise<TiffCursor> {
  const half = MAX_CAPTURE_SCAN_BYTES / 2;
  if (ifdOffset <= half) {
    return head;
  }

  const from = ifdOffset - half;
  const bytes = new Uint8Array(await file.slice(from, from + MAX_CAPTURE_SCAN_BYTES).arrayBuffer());
  // Offsets stay relative to the file: the TIFF header lies `from` bytes before this piece.
  return { ...head, bytes, start: -from, end: bytes.length };
}

/**
 * Pure companion to {@link readCaptureMetadata} over an already-bounded buffer.
 * Exported so the parser is testable without a `Blob`. Never throws.
 */
export function parseCaptureMetadata(bytes: Uint8Array): LibraryCaptureMetadata | null {
  try {
    const stream = locateTiffStream(bytes);
    return stream ? readTiffCaptureMetadata(bytes, stream) : null;
  } catch {
    return null;
  }
}

/**
 * Finds the TIFF stream to walk: the payload of the first `Exif\0\0` APP1
 * segment for a JPEG, or the whole buffer for a bare TIFF container (the two are
 * the same format — an APP1 payload *is* a TIFF stream — so one walker serves
 * both). Returns `null` for anything else, including PNG and WebP.
 */
function locateTiffStream(bytes: Uint8Array): TiffStream | null {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    return locateJpegExifStream(bytes);
  }

  if (bytes.length >= 4 && isTiffHeader(bytes, 0)) {
    return { start: 0, end: bytes.length };
  }

  return null;
}

function isTiffHeader(bytes: Uint8Array, offset: number): boolean {
  const order = ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
  return order === TIFF_LITTLE_ENDIAN || order === TIFF_BIG_ENDIAN;
}

/**
 * Walks JPEG marker segments looking for the EXIF APP1. Bounded three ways: the
 * segment counter, the buffer length, and a bail at SOS/EOI (EXIF never appears
 * after entropy-coded scan data begins).
 */
function locateJpegExifStream(bytes: Uint8Array): TiffStream | null {
  let offset = 2;

  for (let segment = 0; segment < MAX_JPEG_SEGMENTS; segment += 1) {
    // Fill bytes (0xFF padding) may precede a marker; skipping them advances
    // `offset` monotonically, so this cannot loop.
    while (offset + 1 < bytes.length && bytes[offset] === 0xff && bytes[offset + 1] === 0xff) {
      offset += 1;
    }

    if (offset + 2 > bytes.length || bytes[offset] !== 0xff) {
      return null;
    }

    const marker = bytes[offset + 1] ?? 0;

    // SOI / TEM / RSTn are standalone: no length field, no payload.
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }

    // SOS begins compressed scan data and EOI ends the image; stop either way.
    if (marker === 0xda || marker === 0xd9) {
      return null;
    }

    if (offset + 4 > bytes.length) {
      return null;
    }

    // Segment length covers its own two bytes, so a value below 2 is malformed.
    const length = ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0);

    if (length < 2) {
      return null;
    }

    const payloadStart = offset + 4;
    const payloadEnd = payloadStart + (length - 2);

    if (payloadEnd > bytes.length) {
      return null;
    }

    if (marker === 0xe1 && hasExifHeader(bytes, payloadStart, payloadEnd)) {
      return { start: payloadStart + EXIF_APP1_HEADER.length, end: payloadEnd };
    }

    offset = payloadEnd;
  }

  return null;
}

function hasExifHeader(bytes: Uint8Array, start: number, end: number): boolean {
  if (end - start < EXIF_APP1_HEADER.length + 8) {
    return false;
  }
  return EXIF_APP1_HEADER.every((value, index) => bytes[start + index] === value);
}

/**
 * Walks IFD0 and then — at most once, without recursion — the Exif sub-IFD it
 * points at, collecting only the tags this module extracts.
 */
function readTiffCaptureMetadata(bytes: Uint8Array, stream: TiffStream): LibraryCaptureMetadata | null {
  const cursor = openTiffCursor(bytes, stream);

  if (!cursor) {
    return null;
  }

  const draft = emptyDraft();

  if (!readIfd(cursor, readUint32(cursor, 4), draft)) {
    return null;
  }

  // Exactly one descent. IFD1 (the embedded thumbnail directory) is deliberately
  // never followed — it carries no capture facts and doubles the walk.
  if (draft.exifIfdOffset !== null) {
    readIfd(cursor, draft.exifIfdOffset, draft);
  }

  return finalize(draft);
}

/** A cursor over a stream that opens with a whole TIFF header, else `null`. */
function openTiffCursor(bytes: Uint8Array, { start, end }: TiffStream): TiffCursor | null {
  if (end - start < 8) {
    return null;
  }

  const order = ((bytes[start] ?? 0) << 8) | (bytes[start + 1] ?? 0);

  if (order !== TIFF_LITTLE_ENDIAN && order !== TIFF_BIG_ENDIAN) {
    return null;
  }

  const cursor: TiffCursor = { bytes, start, end, littleEndian: order === TIFF_LITTLE_ENDIAN };

  return readUint16(cursor, 2) === TIFF_MAGIC ? cursor : null;
}

function emptyDraft(): CaptureDraft {
  return {
    make: null,
    model: null,
    orientation: null,
    dateTimeOriginal: null,
    dateTimeDigitized: null,
    dateTime: null,
    exifIfdOffset: null,
  };
}

/**
 * Reads one IFD's entries into `draft`. Returns `false` when the directory
 * header itself is unreadable or over the entry cap; a single unreadable entry
 * is skipped rather than failing the whole directory.
 */
function readIfd(cursor: TiffCursor, ifdOffset: number, draft: CaptureDraft): boolean {
  const available = cursor.end - cursor.start;

  if (!Number.isSafeInteger(ifdOffset) || ifdOffset < 8 || ifdOffset + 2 > available) {
    return false;
  }

  const entryCount = readUint16(cursor, ifdOffset);

  // Fail closed rather than clamping: a directory claiming more than
  // MAX_IFD_ENTRIES entries is not a camera file, it is an attack or corruption.
  if (entryCount > MAX_IFD_ENTRIES) {
    return false;
  }

  const entriesEnd = ifdOffset + 2 + entryCount * IFD_ENTRY_BYTES;

  if (entriesEnd > available) {
    return false;
  }

  for (let index = 0; index < entryCount; index += 1) {
    readEntry(cursor, ifdOffset + 2 + index * IFD_ENTRY_BYTES, draft);
  }

  return true;
}

/** Decodes one 12-byte directory entry, ignoring every tag outside the closed set. */
function readEntry(cursor: TiffCursor, entryOffset: number, draft: CaptureDraft): void {
  const tag = readUint16(cursor, entryOffset);

  switch (tag) {
    case TAG_MAKE:
      draft.make ??= readAscii(cursor, entryOffset);
      return;
    case TAG_MODEL:
      draft.model ??= readAscii(cursor, entryOffset);
      return;
    case TAG_ORIENTATION:
      draft.orientation ??= readShort(cursor, entryOffset);
      return;
    case TAG_DATE_TIME:
      draft.dateTime ??= readAscii(cursor, entryOffset);
      return;
    case TAG_DATE_TIME_ORIGINAL:
      draft.dateTimeOriginal ??= readAscii(cursor, entryOffset);
      return;
    case TAG_DATE_TIME_DIGITIZED:
      draft.dateTimeDigitized ??= readAscii(cursor, entryOffset);
      return;
    case TAG_EXIF_IFD_POINTER: {
      const type = readUint16(cursor, entryOffset + 2);

      if (draft.exifIfdOffset === null && (type === TYPE_LONG || type === TYPE_IFD)) {
        const pointer = readUint32(cursor, entryOffset + 8);
        draft.exifIfdOffset = Number.isSafeInteger(pointer) && pointer >= 8 ? pointer : null;
      }
      return;
    }
    default:
      return;
  }
}

/**
 * Reads an ASCII entry. The claimed `count` is attacker-controlled, so it is
 * range-checked first and the copy is clamped to {@link MAX_CAPTURE_STRING_BYTES}
 * regardless — a huge claim never sizes an allocation.
 */
function readAscii(cursor: TiffCursor, entryOffset: number): string | null {
  if (readUint16(cursor, entryOffset + 2) !== TYPE_ASCII) {
    return null;
  }

  const count = readUint32(cursor, entryOffset + 4);

  if (!Number.isSafeInteger(count) || count < 1 || count > MAX_CAPTURE_ASCII_COUNT) {
    return null;
  }

  const readable = Math.min(count, MAX_CAPTURE_STRING_BYTES);
  // Values of four bytes or fewer are stored inline in the value field itself.
  const valueOffset = count <= 4 ? entryOffset + 8 : readUint32(cursor, entryOffset + 8);

  if (!Number.isSafeInteger(valueOffset) || valueOffset < 0) {
    return null;
  }

  if (valueOffset + readable > cursor.end - cursor.start) {
    return null;
  }

  return decodePrintableAscii(cursor, valueOffset, readable);
}

/**
 * Copies at most `length` bytes into a string, stopping at the NUL terminator.
 * EXIF's ASCII type is 7-bit by definition, so any byte outside the printable
 * range rejects the whole value rather than being smuggled into the DOM.
 */
function decodePrintableAscii(cursor: TiffCursor, valueOffset: number, length: number): string | null {
  const base = cursor.start + valueOffset;
  let value = '';

  for (let index = 0; index < length; index += 1) {
    const code = cursor.bytes[base + index] ?? 0;

    if (code === 0) {
      break;
    }

    if (code < 0x20 || code > 0x7e) {
      return null;
    }

    value += String.fromCharCode(code);
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Reads a SHORT entry's first component. TIFF left-justifies inline values in
 * the four-byte value field, so the stream's endianness applies directly.
 */
function readShort(cursor: TiffCursor, entryOffset: number): number | null {
  if (readUint16(cursor, entryOffset + 2) !== TYPE_SHORT) {
    return null;
  }

  const count = readUint32(cursor, entryOffset + 4);

  if (!Number.isSafeInteger(count) || count < 1) {
    return null;
  }

  return readUint16(cursor, entryOffset + 8);
}

/**
 * Collapses the draft into the stored shape, dropping anything that fails
 * validation. Returns `null` when nothing survived, so an empty record is never
 * written to IndexedDB.
 */
function finalize(draft: CaptureDraft): LibraryCaptureMetadata | null {
  const capturedAt = parseExifDateTime(draft.dateTimeOriginal)
    ?? parseExifDateTime(draft.dateTimeDigitized)
    ?? parseExifDateTime(draft.dateTime);
  const orientation = draft.orientation !== null
    && Number.isInteger(draft.orientation)
    && draft.orientation >= 1
    && draft.orientation <= 8
    ? draft.orientation
    : null;

  const metadata: LibraryCaptureMetadata = {
    ...(capturedAt !== null ? { capturedAt } : {}),
    ...(draft.make !== null ? { make: draft.make } : {}),
    ...(draft.model !== null ? { model: draft.model } : {}),
    ...(orientation !== null ? { orientation } : {}),
  };

  return Object.keys(metadata).length > 0 ? metadata : null;
}

/**
 * Parses `YYYY:MM:DD HH:MM:SS` to epoch ms. EXIF's `DateTimeOriginal` carries no
 * timezone — it is the camera's wall clock — so it is interpreted in the
 * viewer's local zone. That keeps the rendered date equal to the string the
 * camera wrote, and relative ordering is zone-independent either way.
 *
 * The constructed date is round-tripped back through its own accessors so
 * JavaScript's silent overflow (`2024:02:31` → March 2nd) is rejected instead of
 * inventing a capture time.
 */
function parseExifDateTime(value: string | null): number | null {
  if (value === null) {
    return null;
  }

  const match = EXIF_DATE_TIME.exec(value);

  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);

  if (year < 1000 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  if (hour > 23 || minute > 59 || second > 59) {
    return null;
  }

  const date = new Date(year, month - 1, day, hour, minute, second);

  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return null;
  }

  const time = date.getTime();
  return Number.isFinite(time) ? time : null;
}

function readUint16(cursor: TiffCursor, offset: number): number {
  const base = cursor.start + offset;

  if (base < 0 || base + 2 > cursor.end) {
    return 0;
  }

  const first = cursor.bytes[base] ?? 0;
  const second = cursor.bytes[base + 1] ?? 0;
  return cursor.littleEndian ? first | (second << 8) : (first << 8) | second;
}

function readUint32(cursor: TiffCursor, offset: number): number {
  const base = cursor.start + offset;

  if (base < 0 || base + 4 > cursor.end) {
    return 0;
  }

  const a = cursor.bytes[base] ?? 0;
  const b = cursor.bytes[base + 1] ?? 0;
  const c = cursor.bytes[base + 2] ?? 0;
  const d = cursor.bytes[base + 3] ?? 0;
  return cursor.littleEndian
    ? ((a | (b << 8) | (c << 16)) >>> 0) + d * 0x1000000
    : ((d | (c << 8) | (b << 16)) >>> 0) + a * 0x1000000;
}
