/**
 * Place and camera data: the Exif block of a photo, carried into the file made from it. The block moves whole, because
 * a camera's own notes point into it by position; only what the new file makes untrue is written over in place.
 */
import { concatenateBytes } from '@/lib/bytes';
import { bytesStartWith, PNG_HEADER_BYTES } from '@/lib/export/metadata';
import { PNG_SIGNATURE } from '@/lib/image/encodedDimensions';
import { readBoxHeader } from '@/lib/image/isobmffColorProfile';
import { isTiffSignature } from '@/lib/image/openableImageFile';
import { crc32 } from '@/lib/platform/archiveLimits';

const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0, 0] as const;
/** What one JPEG segment holds after its length and the header above. */
const MAX_BLOCK_BYTES = 0xffff - 2 - EXIF_HEADER.length;
const TAG = {
  width: 0x0100, height: 0x0101, make: 0x010f, model: 0x0110, orientation: 0x0112,
  details: 0x8769, place: 0x8825, taken: 0x9003, makerNote: 0x927c,
  pixelWidth: 0xa002, pixelHeight: 0xa003, interop: 0xa005,
} as const;
/** Where the small preview lies and how long it is: as a JPEG, as strips, or as tiles. */
const PREVIEW_TAGS = [[0x0201, 0x0202], [0x0111, 0x0117], [0x0144, 0x0145]] as const;
const PREVIEW_TAG_SET = new Set<number>([0x0201, 0x0202, 0x0111, 0x0117, 0x0144, 0x0145, 0x014a]);
/** Bytes of one value by TIFF type (1..13). */
const TYPE_BYTES: Readonly<Record<number, number>> = {
  1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4,
};

const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const fourLetters = (bytes: Uint8Array, at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));

interface Directory {
  readonly at: number;
  readonly entries: Map<number, number>;
  readonly next: number;
}

/** The entries of one directory of a TIFF by tag, and where the pointer to the next directory is. */
function readDirectory(bytes: Uint8Array, at: number): Directory | null {
  const view = viewOf(bytes), little = bytes[0] === 0x49;
  if (at < 8 || at + 2 > bytes.length) return null;
  const next = at + 2 + view.getUint16(at, little) * 12;
  if (next > bytes.length) return null;
  const entries = new Map<number, number>();
  for (let entry = at + 2; entry < next; entry += 12) entries.set(view.getUint16(entry, little), entry);
  return { at, entries, next };
}

/** Where the directory after this one lies, or 0. Some cameras leave this pointer out at the end of the block. */
const nextOf = (tiff: Uint8Array, dir: Directory) => dir.next + 4 <= tiff.length ? viewOf(tiff).getUint32(dir.next, tiff[0] === 0x49) : 0;

const directoryFrom = (tiff: Uint8Array, pointer: number) => readDirectory(tiff, viewOf(tiff).getUint32(pointer, tiff[0] === 0x49));
/** What the photo is, and the finer points of how it was taken. */
function directories(tiff: Uint8Array) {
  const main = directoryFrom(tiff, 4);
  const details = main?.entries.get(TAG.details);
  return { main, details: details === undefined ? null : directoryFrom(tiff, details + 8) };
}

/**
 * The photo's Exif block, or null when it has none. `'left-out'` when the photo has such data in a form that cannot be
 * moved: a TIFF and a camera RAW keep it between the picture's own records, and a block can be too long for a file.
 */
export function readCameraData(photo: Uint8Array): Uint8Array | 'left-out' | null {
  try {
    if (isTiffSignature(photo)) {
      const { main, details } = directories(photo);
      return main && [TAG.make, TAG.model, TAG.place].some((tag) => main.entries.has(tag)) || details?.entries.has(TAG.taken) ? 'left-out' : null;
    }
    const found = jpegExif(photo) ?? pngExif(photo) ?? webpExif(photo) ?? heifExif(photo);
    if (!found) return null;
    const block = found.subarray(bytesStartWith(found, EXIF_HEADER) ? EXIF_HEADER.length : 0);
    if (!isTiffSignature(block)) return block.length > 0 ? 'left-out' : null;
    return block.length <= MAX_BLOCK_BYTES && blockFor(block, 1, 1) !== null ? block : 'left-out';
  } catch {
    return null;
  }
}

/**
 * When the photo was taken, by the camera's own clock, like `2026-03-09 14:05:33`; null when it does not say. Only the
 * moment of the shutter counts: the dates of saving (0x0132) and of scanning (0x9004) are no such thing.
 */
export function readDateTaken(photo: Uint8Array): string | null {
  try {
    const tiff = isTiffSignature(photo) ? photo : readCameraData(photo);
    if (!tiff || tiff === 'left-out') return null;
    const entry = directories(tiff).details?.entries.get(TAG.taken);
    if (entry === undefined) return null;
    const at = viewOf(tiff).getUint32(entry + 8, tiff[0] === 0x49);
    const [, year, month, day, time] = /^(\d{4}):(\d\d):(\d\d) (\d\d:\d\d:\d\d)$/u.exec(String.fromCharCode(...tiff.subarray(at, at + 19))) ?? [];
    const taken = `${year}-${month}-${day} ${time}`;
    // A day that no calendar has is no date: February 31 would come back as March 3.
    return new Date(`${taken.replace(' ', 'T')}Z`).toISOString().startsWith(taken.replace(' ', 'T')) ? taken : null;
  } catch {
    return null;
  }
}

function jpegExif(bytes: Uint8Array): Uint8Array | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  for (let at = 2; at + 4 <= bytes.length && bytes[at] === 0xff;) {
    const marker = bytes[at + 1]!;
    if (marker === 0xda || marker === 0xd9) return null;
    if (marker === 0xff) { at += 1; continue; }
    const end = at + 2 + ((bytes[at + 2]! << 8) | bytes[at + 3]!);
    if (marker === 0xe1 && bytesStartWith(bytes, EXIF_HEADER, at + 4)) return bytes.subarray(at + 4, end);
    at = end;
  }
  return null;
}

function pngExif(bytes: Uint8Array): Uint8Array | null {
  if (!bytesStartWith(bytes, PNG_SIGNATURE)) return null;
  for (let at: number = PNG_SIGNATURE.length; at + 12 <= bytes.length;) {
    const end = at + 12 + viewOf(bytes).getUint32(at);
    if (fourLetters(bytes, at + 4) === 'eXIf') return bytes.subarray(at + 8, end - 4);
    at = end;
  }
  return null;
}

/** Where a WebP's part of this name begins, or null. */
function webpPart(bytes: Uint8Array, name: string): number | null {
  const view = viewOf(bytes);
  for (let at = 12; at + 8 <= bytes.length;) {
    if (fourLetters(bytes, at) === name) return at;
    const size = view.getUint32(at + 4, true);
    at += 8 + size + (size % 2);
  }
  return null;
}

function webpExif(bytes: Uint8Array): Uint8Array | null {
  if (fourLetters(bytes, 0) !== 'RIFF' || fourLetters(bytes, 8) !== 'WEBP') return null;
  const at = webpPart(bytes, 'EXIF');
  return at === null ? null : bytes.subarray(at + 8, at + 8 + viewOf(bytes).getUint32(at + 4, true));
}

/** HEIC and AVIF: a list of what is in the file (`iinf`) and a list of where each thing lies (`iloc`). */
function heifExif(bytes: Uint8Array): Uint8Array | null {
  if (fourLetters(bytes, 4) !== 'ftyp') return null;
  const view = viewOf(bytes);
  const boxes = (from: number, to: number) => {
    const found: NonNullable<ReturnType<typeof readBoxHeader>>[] = [];
    for (let box = readBoxHeader(bytes, view, from, to); box; box = readBoxHeader(bytes, view, box.end, to)) found.push(box);
    return found;
  };
  const meta = boxes(0, bytes.length).find((box) => box.type === 'meta');
  if (!meta) return null;
  const inside = boxes(meta.contentStart + 4, meta.end);
  const [things, places, own] = ['iinf', 'iloc', 'idat'].map((type) => inside.find((box) => box.type === type));
  if (!things || !places) return null;
  const wideId = (at: number) => bytes[at]! >= 3;
  const exif = boxes(things.contentStart + (bytes[things.contentStart] === 0 ? 6 : 8), things.end)
    .find(({ contentStart }) => fourLetters(bytes, contentStart + (wideId(contentStart) ? 10 : 8)) === 'Exif');
  if (!exif) return null;
  const id = wideId(exif.contentStart) ? view.getUint32(exif.contentStart + 4) : view.getUint16(exif.contentStart + 4);

  const version = bytes[places.contentStart]!;
  let at = places.contentStart + 4;
  const number = (size: number) => {
    let value = 0;
    for (const end = at + size; at < end; at += 1) value = value * 256 + bytes[at]!;
    return value;
  };
  const sizes = number(2);
  const [offsetSize, lengthSize, baseSize, indexSize] = [sizes >> 12, (sizes >> 8) & 15, (sizes >> 4) & 15, version > 0 ? sizes & 15 : 0];
  const idSize = version < 2 ? 2 : 4;
  for (let left = number(idSize); left > 0 && at < places.end; left -= 1) {
    const item = number(idSize);
    const inOwnBox = version > 0 && (number(2) & 15) === 1;
    at += 2;
    const base = number(baseSize) + (inOwnBox && own ? own.contentStart : 0);
    const parts: Uint8Array[] = [];
    for (let count = number(2); count > 0 && at < places.end; count -= 1) {
      at += indexSize;
      const start = base + number(offsetSize);
      parts.push(bytes.subarray(start, start + number(lengthSize)));
    }
    if (item !== id) continue;
    const data = concatenateBytes(parts);
    return data.subarray(4 + viewOf(data).getUint32(0));
  }
  return null;
}

/** What {@link withCameraData} adds to a file: the block, and its frame in any of the three formats. */
export const cameraDataBytes = (block: Uint8Array): number => block.length + 32;

/** The whole numbers one entry holds, in itself or where it points, or null when malformed. */
function entryNumbers(tiff: Uint8Array, entry: number | undefined): number[] | null {
  if (entry === undefined) return [];
  const view = viewOf(tiff), little = tiff[0] === 0x49;
  const type = view.getUint16(entry + 2, little);
  if (type !== 3 && type !== 4) return null;
  const size = type === 3 ? 2 : 4, count = view.getUint32(entry + 4, little);
  const bytes = count * size;
  const at = bytes <= 4 ? entry + 8 : view.getUint32(entry + 8, little);
  if (bytes > 4 && at < 8) return null;
  if (at + bytes > tiff.length) return null;
  return Array.from({ length: count }, (_, i) => size === 2 ? view.getUint16(at + i * 2, little) : view.getUint32(at + i * 4, little));
}

/** A sub-directory named by `tag` in `parent`; `ok` is false when the pointer is present but damaged. */
function subDirectory(block: Uint8Array, parent: Directory, tag: number): { ok: boolean; dir: Directory | null } {
  const entry = parent.entries.get(tag);
  if (entry === undefined) return { ok: true, dir: null };
  const view = viewOf(block), little = block[0] === 0x49;
  const type = view.getUint16(entry + 2, little), count = view.getUint32(entry + 4, little);
  if ((type !== 4 && type !== 13) || count !== 1) return { ok: false, dir: null };
  const at = view.getUint32(entry + 8, little);
  if (at === 0) return { ok: true, dir: null };
  const dir = readDirectory(block, at);
  return dir ? { ok: true, dir } : { ok: false, dir: null };
}

/** Exclusive end of a complete JPEG stream starting at `start`, or null if none begins there. */
function jpegStreamEnd(bytes: Uint8Array, start: number): number | null {
  if (start + 4 > bytes.length || bytes[start] !== 0xff || bytes[start + 1] !== 0xd8 || bytes[start + 2] !== 0xff) return null;
  let at = start + 2;
  while (at < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    while (at < bytes.length && bytes[at] === 0xff) at += 1;
    if (at >= bytes.length) return null;
    const marker = bytes[at++]!;
    if (marker === 0xd9) return at;
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
    if (at + 2 > bytes.length) return null;
    const length = (bytes[at]! << 8) | bytes[at + 1]!;
    if (length < 2 || at + length > bytes.length) return null;
    at += length;
    if (marker === 0xda) {
      // Entropy-coded scan: 0xff 0x00 is a literal 0xff, 0xff 0xd0..0xd7 are restart markers.
      while (at + 1 < bytes.length) {
        if (bytes[at] !== 0xff) { at += 1; continue; }
        let next = at + 1;
        while (next < bytes.length && bytes[next] === 0xff) next += 1;
        if (next >= bytes.length) return null;
        const code = bytes[next]!;
        if (code === 0x00 || (code >= 0xd0 && code <= 0xd7)) { at = next + 1; continue; }
        at = next - 1;
        break;
      }
    }
  }
  return null;
}

/**
 * The block as it is true of the new file: upright pixels, their new number, and no thumbnail of the old one.
 * Only bytes claimed by the photo's own directories survive, so a damaged preview table cannot wipe maker, place or
 * date, nor hide an old preview behind a broken pointer. Returns null when the tables are too damaged to be sure that
 * kept records and preview bytes do not overlap.
 */
function blockFor(block: Uint8Array, width: number, height: number): Uint8Array | null {
  if (!isTiffSignature(block)) return null;
  const view = viewOf(block), little = block[0] === 0x49;
  const main = directoryFrom(block, 4);
  if (!main) return null;
  const details = subDirectory(block, main, TAG.details);
  const place = subDirectory(block, main, TAG.place);
  const interop = details.dir ? subDirectory(block, details.dir, TAG.interop) : { ok: true, dir: null };
  if (!details.ok || !place.ok) return null;
  /** What a person would miss: an entry of these that cannot be followed leaves the whole block out, by name. */
  const missed = (dir: Directory, tag: number) => dir === place.dir || tag === TAG.make || tag === TAG.model || tag === TAG.taken;

  const kept = [main, details.dir, place.dir, interop.dir].filter((dir): dir is Directory => dir !== null);
  // 0 = unclaimed (zeroed), 1 = header or kept directory table, 2 = kept entry value, 3 = MakerNote (may hold a preview).
  const claimed = new Uint8Array(block.length);
  claimed.fill(1, 0, 8);
  for (const dir of kept) {
    // Without the pointer behind it: it is written anew, and some cameras put values there instead.
    for (let i = dir.at; i < dir.next; i += 1) if (claimed[i] !== 0) return null;
    claimed.fill(1, dir.at, dir.next);
  }
  for (const dir of kept) {
    for (let entry = dir.at + 2; entry < dir.next; entry += 12) {
      const tag = view.getUint16(entry, little);
      if (PREVIEW_TAG_SET.has(tag)) return null;
      const unit = TYPE_BYTES[view.getUint16(entry + 2, little)];
      const size = (unit ?? NaN) * view.getUint32(entry + 4, little);
      if (size <= 4) continue;
      const at = view.getUint32(entry + 8, little);
      if (!(at >= 8 && at + size <= block.length)) {
        if (missed(dir, tag)) return null;
        continue; // Padding, or a type of a later standard: what it points at is not claimed, so it is erased.
      }
      const mark = tag === TAG.makerNote ? 3 : 2;
      for (let i = at; i < at + size; i += 1) {
        if (claimed[i] === 1) return null;
        if (claimed[i] === 0 || mark === 2) claimed[i] = mark;
      }
    }
  }

  const overlapsKept = (from: number, to: number) => {
    for (let i = from; i < to; i += 1) if (claimed[i] === 1 || claimed[i] === 2) return true;
    return false;
  };
  const eraseRanges: [number, number][] = [];

  // Any complete JPEG stream inside the block (even behind a broken IFD1 pointer or in MakerNote) cannot overlap kept records.
  for (let pos = 8; pos + 4 <= block.length; pos += 1) {
    if (block[pos] !== 0xff || block[pos + 1] !== 0xd8 || block[pos + 2] !== 0xff) continue;
    let end = jpegStreamEnd(block, pos);
    if (end === null) {
      // A torn picture in the maker's notes can still show its upper part: it goes to the end of the notes.
      if (claimed[pos] !== 3) continue;
      end = pos;
      while (claimed[end] === 3) end += 1;
    }
    if (overlapsKept(pos, end)) return null;
    eraseRanges.push([pos, end]);
    pos = end - 1;
  }

  // Walk preview directories chained from main.next, skipping kept directories (such as a loop back to main).
  const visited = new Set<number>(kept.map((dir) => dir.at));
  for (let at = nextOf(block, main); at !== 0;) {
    if (visited.has(at)) break;
    visited.add(at);
    const preview = readDirectory(block, at);
    if (!preview) break; // No table there. A preview it might have named is erased as unclaimed.
    if (overlapsKept(preview.at, preview.next)) return null;
    for (const [startsTag, lengthsTag] of PREVIEW_TAGS) {
      const startEntry = preview.entries.get(startsTag), lenEntry = preview.entries.get(lengthsTag);
      if ((startEntry === undefined) !== (lenEntry === undefined)) return null;
      if (startEntry === undefined) continue;
      const starts = entryNumbers(block, startEntry), sizes = entryNumbers(block, lenEntry);
      if (!starts || !sizes || starts.length !== sizes.length) return null;
      for (let i = 0; i < starts.length; i += 1) {
        const start = starts[i]!, size = sizes[i]!;
        if (size === 0) continue;
        if (start >= block.length) continue;
        if (start < 8) return null;
        const end = Math.min(block.length, start + size);
        if (overlapsKept(start, end)) {
          // A damaged JPEG preview length running past EOI into kept records: trust the real JPEG end when it stays clear.
          const realEnd = startsTag === 0x0201 ? jpegStreamEnd(block, start) : null;
          if (realEnd === null || realEnd > end || overlapsKept(start, realEnd)) return null;
          eraseRanges.push([start, realEnd]);
        } else {
          eraseRanges.push([start, end]);
        }
      }
    }
    at = nextOf(block, preview);
  }

  const out = new Uint8Array(block.length);
  for (let i = 0; i < block.length; i += 1) if (claimed[i] !== 0) out[i] = block[i]!;
  for (const [from, to] of eraseRanges) out.fill(0, from, to);

  const outView = viewOf(out);
  const write = (entry: number | undefined, value: number) => {
    if (entry === undefined || outView.getUint32(entry + 4, little) !== 1) return;
    const type = outView.getUint16(entry + 2, little);
    if (type === 3) outView.setUint16(entry + 8, value, little);
    else if (type === 4) outView.setUint32(entry + 8, value, little);
  };
  write(main.entries.get(TAG.orientation), 1);
  write(main.entries.get(TAG.width), width);
  write(main.entries.get(TAG.height), height);
  write(details.dir?.entries.get(TAG.pixelWidth), width);
  write(details.dir?.entries.get(TAG.pixelHeight), height);
  return out;
}

/** A finished JPEG, PNG or WebP with the block in it. */
export async function withCameraData(file: Blob, format: 'jpeg' | 'png' | 'webp', block: Uint8Array, width: number, height: number): Promise<Blob> {
  const data = blockFor(block, width, height);
  if (!data) return file;
  const framed = (before: ArrayLike<number>, after = 0) => {
    const out = new Uint8Array(before.length + data.length + after);
    out.set(before);
    out.set(data, before.length);
    return out;
  };
  const insert = (at: number, part: Uint8Array) => new Blob([file.slice(0, at), part as BlobPart, file.slice(at)], { type: file.type });
  if (format === 'jpeg') {
    const length = 2 + EXIF_HEADER.length + data.length;
    const head = new Uint8Array(await file.slice(0, 6).arrayBuffer());
    // After the JFIF segment, which has to come first.
    const at = head[3] === 0xe0 ? 4 + ((head[4]! << 8) | head[5]!) : 2;
    return insert(at, framed([0xff, 0xe1, length >> 8, length & 255, ...EXIF_HEADER]));
  }
  if (format === 'png') {
    const chunk = framed([0, 0, 0, 0, ...new TextEncoder().encode('eXIf')], 4);
    viewOf(chunk).setUint32(0, data.length);
    viewOf(chunk).setUint32(chunk.length - 4, crc32(chunk.subarray(4, chunk.length - 4)));
    return insert(PNG_HEADER_BYTES, chunk);
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const part = framed([...new TextEncoder().encode('EXIF'), 0, 0, 0, 0], data.length % 2);
  viewOf(part).setUint32(4, data.length, true);
  viewOf(bytes).setUint32(4, bytes.length + part.length - 8, true);
  // Every WebP written here carries a color profile, so its first part is the `VP8X` that lists what else is in it.
  bytes[20]! |= 0x08;
  const at = webpPart(bytes, 'XMP ') ?? bytes.length;
  return new Blob([bytes.subarray(0, at), part as BlobPart, bytes.subarray(at)], { type: file.type });
}
