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
const TAG = { width: 0x0100, height: 0x0101, make: 0x010f, model: 0x0110, orientation: 0x0112, details: 0x8769, place: 0x8825, taken: 0x9003, pixelWidth: 0xa002, pixelHeight: 0xa003 } as const;
/** Where the small preview lies and how long it is: as a JPEG, or as strips. */
const PREVIEW_TAGS = [[0x0201, 0x0202], [0x0111, 0x0117]] as const;

const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const fourLetters = (bytes: Uint8Array, at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));

/** The entries of one directory of a TIFF by tag, and where the pointer to the next directory is. */
function readDirectory(bytes: Uint8Array, at: number): { entries: Map<number, number>; next: number } | null {
  const view = viewOf(bytes), little = bytes[0] === 0x49;
  if (at < 8 || at + 2 > bytes.length) return null;
  const next = at + 2 + view.getUint16(at, little) * 12;
  if (next + 4 > bytes.length) return null;
  const entries = new Map<number, number>();
  for (let entry = at + 2; entry < next; entry += 12) entries.set(view.getUint16(entry, little), entry);
  return { entries, next };
}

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
    if (!isTiffSignature(block)) return null;
    return block.length <= MAX_BLOCK_BYTES ? block : 'left-out';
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

/** The whole numbers one entry holds, in itself or where it points. */
function entryNumbers(tiff: Uint8Array, entry: number | undefined): number[] {
  if (entry === undefined) return [];
  const view = viewOf(tiff), little = tiff[0] === 0x49;
  const size = view.getUint16(entry + 2, little) === 3 ? 2 : 4, count = view.getUint32(entry + 4, little);
  const at = count * size <= 4 ? entry + 8 : view.getUint32(entry + 8, little);
  if (at + count * size > tiff.length) return [];
  return Array.from({ length: count }, (_, i) => size === 2 ? view.getUint16(at + i * 2, little) : view.getUint32(at + i * 4, little));
}

/**
 * Writes zeros over the small preview. Unlinking it is not enough: it shows the photo as it was before the edit. Its
 * directory stays as it is: it shows nothing, and a damaged pointer to it can point at the place and camera data.
 */
function erasePreview(tiff: Uint8Array, at: number): void {
  const preview = readDirectory(tiff, at);
  if (!preview) return;
  for (const [starts, lengths] of PREVIEW_TAGS) {
    const sizes = entryNumbers(tiff, preview.entries.get(lengths));
    entryNumbers(tiff, preview.entries.get(starts)).forEach((start, i) => { if (start >= 8) tiff.fill(0, start, start + (sizes[i] ?? 0)); });
  }
}

/** The block as it is true of the new file: upright pixels, their new number, and no thumbnail of the old one. */
function blockFor(block: Uint8Array, width: number, height: number): Uint8Array {
  const out = block.slice(), view = viewOf(out), little = out[0] === 0x49;
  const write = (entry: number | undefined, value: number) => {
    if (entry === undefined) return;
    const type = view.getUint16(entry + 2, little);
    if (type === 3) view.setUint16(entry + 8, value, little);
    else if (type === 4) view.setUint32(entry + 8, value, little);
  };
  const { main, details } = directories(out);
  if (!main) return out;
  write(main.entries.get(TAG.orientation), 1);
  write(main.entries.get(TAG.width), width);
  write(main.entries.get(TAG.height), height);
  erasePreview(out, view.getUint32(main.next, little));
  view.setUint32(main.next, 0, little);
  write(details?.entries.get(TAG.pixelWidth), width);
  write(details?.entries.get(TAG.pixelHeight), height);
  return out;
}

/** A finished JPEG, PNG or WebP with the block in it. */
export async function withCameraData(file: Blob, format: 'jpeg' | 'png' | 'webp', block: Uint8Array, width: number, height: number): Promise<Blob> {
  const data = blockFor(block, width, height);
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
