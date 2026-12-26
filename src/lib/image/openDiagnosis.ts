/**
 * What an opened image left out, and why one did not open, read from the file's own bytes. Loaded on
 * demand by the editor's open path; it never decodes pixels.
 */
import { probeImageDimensionsFast } from './fastHeaderProbe';
import { imageImportNoteCopy, imageOpenProblemCopy } from './imageOpenCopy';
import { sniffForeignImageFormat } from './foreignImageFormat';
import { isTiffSignature, readFtypBrands } from './openableImageFile';

const HEAD_BYTES = 512 * 1024;
/** A GIF's second frame can sit anywhere after its first: read no further than this to look for it. */
const GIF_SCAN_BYTES = 16 * 1024 * 1024;
/** The largest area Chromium will draw. Only consulted once a decode has failed. */
const BROWSER_MAX_PIXELS = 268_435_456;

export type ImageOpenProblem = 'empty' | 'too-large' | 'unsupported' | 'not-image' | 'damaged';

const ascii = (bytes: Uint8Array, at: number, length: number): string => String.fromCharCode(...bytes.subarray(at, at + length));

async function readHead(file: File, bytes: number): Promise<Uint8Array> {
  return new Uint8Array(await file.slice(0, bytes).arrayBuffer());
}

function isPng(bytes: Uint8Array): boolean {
  return bytes[0] === 0x89 && ascii(bytes, 1, 3) === 'PNG';
}

function isJpeg(bytes: Uint8Array): boolean {
  return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

function isWebp(bytes: Uint8Array): boolean {
  return ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP';
}

/** Two image descriptors before the trailer. Stops at the end of `bytes`. */
function gifHasSecondFrame(bytes: Uint8Array): boolean {
  if (bytes.length < 13) return false;
  const colorTableBytes = (packed: number): number => (packed & 0x80) !== 0 ? 3 * 2 ** ((packed & 7) + 1) : 0;
  let at = 13 + colorTableBytes(bytes[10]!);
  let frames = 0;
  while (at < bytes.length) {
    const block = bytes[at]!;
    if (block === 0x2c) {
      frames += 1;
      if (frames > 1) return true;
      if (at + 10 > bytes.length) return false;
      at += 11 + colorTableBytes(bytes[at + 9]!);
    } else if (block === 0x21) at += 2;
    else return false;
    while (at < bytes.length && bytes[at] !== 0) at += bytes[at]! + 1;
    at += 1;
  }
  return false;
}

/** An `acTL` chunk that declares more than one frame, before the image data as APNG requires. */
function pngIsAnimated(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 8; at + 12 <= bytes.length;) {
    const type = ascii(bytes, at + 4, 4);
    if (type === 'acTL') return view.getUint32(at + 8) > 1;
    if (type === 'IDAT') return false;
    at += 12 + view.getUint32(at);
  }
  return false;
}

/** A four-channel JPEG with no ICC profile: the browser guesses its colors. */
function jpegIsUntaggedCmyk(bytes: Uint8Array): boolean {
  let fourChannels = false;
  for (let at = 2; at + 4 <= bytes.length && bytes[at] === 0xff;) {
    const marker = bytes[at + 1]!;
    if (marker === 0xff) { at += 1; continue; }
    if (marker === 0xda) return fourChannels;
    if (marker === 0xe2 && ascii(bytes, at + 4, 11) === 'ICC_PROFILE') return false;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) fourChannels = bytes[at + 9] === 4;
    at += 2 + ((bytes[at + 2]! << 8) | bytes[at + 3]!);
  }
  // The headers run past `bytes`, so a profile may still follow: say nothing.
  return false;
}

const GAIN_MAP_XMP_MARKERS = [
  'hdrgm:Version',
  'hdr-gain-map/',
  'Item:Semantic="GainMap"',
  "Item:Semantic='GainMap'",
  'HDRGainMapVersion',
  'HDRGainMap/',
] as const;

const SECONDARY_JPEG_HEAD_BYTES = 64 * 1024;
const MAX_MPF_SECONDARY_IMAGES = 8;

/** Extracts secondary-image byte offsets from a CIPA DC-007 MPF APP2 payload (`MPF\0` + TIFF IFD). */
function readMpfSecondaryOffsets(bytes: Uint8Array, payloadStart: number, payloadEnd: number): number[] {
  const tiffStart = payloadStart + 4;
  if (tiffStart + 8 > payloadEnd) return [];
  const endian = ascii(bytes, tiffStart, 2);
  if (endian !== 'II' && endian !== 'MM') return [];
  const little = endian === 'II';
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(tiffStart + 2, little) !== 42) return [];
  const ifdOffset = view.getUint32(tiffStart + 4, little);
  const ifdStart = tiffStart + ifdOffset;
  if (ifdStart + 2 > payloadEnd) return [];
  const entryCount = view.getUint16(ifdStart, little);
  const offsets: number[] = [];
  for (let entry = 0; entry < entryCount; entry += 1) {
    const at = ifdStart + 2 + entry * 12;
    if (at + 12 > payloadEnd) break;
    if (view.getUint16(at, little) !== 0xb002) continue;
    const countBytes = view.getUint32(at + 4, little);
    const mpEntriesStart = tiffStart + view.getUint32(at + 8, little);
    const images = Math.min(Math.floor(countBytes / 16), MAX_MPF_SECONDARY_IMAGES + 1);
    for (let index = 1; index < images; index += 1) {
      const mpAt = mpEntriesStart + index * 16;
      if (mpAt + 16 > payloadEnd) break;
      const imageSize = view.getUint32(mpAt + 4, little);
      const relOffset = view.getUint32(mpAt + 8, little);
      if (imageSize > 0 && relOffset > 0) offsets.push(tiffStart + relOffset);
    }
    break;
  }
  return offsets;
}

/** Checks a JPEG's own header segments for Ultra HDR, Apple HDR, or ISO 21496-1 gain-map markers, and collects MPF secondary offsets. */
function scanJpegGainMapHeader(bytes: Uint8Array): { hasGainMap: boolean; mpfSecondaryOffsets: number[] } {
  const decoder = new TextDecoder('latin1');
  const mpfSecondaryOffsets: number[] = [];
  for (let at = 2; at + 4 <= bytes.length && bytes[at] === 0xff;) {
    const marker = bytes[at + 1]!;
    if (marker === 0xff) { at += 1; continue; }
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { at += 2; continue; }
    const length = (bytes[at + 2]! << 8) | bytes[at + 3]!;
    if (length < 2 || at + 2 + length > bytes.length) break;
    if (marker === 0xe1 && length > 30 && ascii(bytes, at + 11, 22) === 'ns.adobe.com/xap/1.0/\0') {
      const xmp = decoder.decode(bytes.subarray(at + 33, at + 2 + length));
      if (GAIN_MAP_XMP_MARKERS.some((needle) => xmp.includes(needle))) return { hasGainMap: true, mpfSecondaryOffsets };
    } else if (marker === 0xe2 && length > 30 && ascii(bytes, at + 4, 28) === 'urn:iso:std:iso:ts:21496:-1\0') {
      return { hasGainMap: true, mpfSecondaryOffsets };
    } else if (marker === 0xe2 && length > 14 && ascii(bytes, at + 4, 4) === 'MPF\0') {
      mpfSecondaryOffsets.push(...readMpfSecondaryOffsets(bytes, at + 4, at + 2 + length));
    }
    at += 2 + length;
  }
  return { hasGainMap: false, mpfSecondaryOffsets };
}

/** A JPEG with an Ultra HDR, ISO 21496-1, or Apple HDR secondary-JPEG gain map. */
async function jpegFileHasHdrGainMap(file: File, head: Uint8Array): Promise<boolean> {
  const primary = scanJpegGainMapHeader(head);
  if (primary.hasGainMap) return true;
  for (const offset of primary.mpfSecondaryOffsets) {
    if (offset <= 0 || offset >= file.size) continue;
    const end = Math.min(file.size, offset + SECONDARY_JPEG_HEAD_BYTES);
    const secondary = end <= head.length
      ? head.subarray(offset, end)
      : new Uint8Array(await file.slice(offset, end).arrayBuffer());
    if (isJpeg(secondary) && scanJpegGainMapHeader(secondary).hasGainMap) return true;
  }
  return false;
}

/** An AVIF or HEIC whose ISO-BMFF header declares a tone-map (`tmap`) `infe` v2/v3 entry or Apple HDR gain-map auxiliary item. */
function isobmffHasHdrGainMap(bytes: Uint8Array): boolean {
  const brands = readFtypBrands(bytes);
  if (!brands) return false;
  const limit = Math.min(bytes.length, 64 * 1024);
  if (new TextDecoder('latin1').decode(bytes.subarray(0, limit)).includes('urn:com:apple:photo:2020:aux:hdrgainmap')) return true;
  // ISO/IEC 14496-12 `infe` v2 (`infe` + v2 + flags(3) + item_ID(2) + prot(2)=0 + `tmap`) or v3 (item_ID(4)).
  for (let i = 12; i + 4 <= limit; i += 1) {
    if (bytes[i] !== 0x74 || bytes[i + 1] !== 0x6d || bytes[i + 2] !== 0x61 || bytes[i + 3] !== 0x70) continue;
    if (bytes[i - 2] !== 0 || bytes[i - 1] !== 0) continue;
    const isInfeV2 = ascii(bytes, i - 12, 4) === 'infe' && bytes[i - 8] === 2;
    const isInfeV3 = i >= 14 && ascii(bytes, i - 14, 4) === 'infe' && bytes[i - 10] === 3;
    if (isInfeV2 || isInfeV3) return true;
  }
  return false;
}

/** True when `bytes` unmistakably identify non-image content (HTML, PDF, non-picture MP4/MOV, or plain UTF-8 text). */
export function isClearlyNonImageHead(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return false;
  if (ascii(bytes, 0, 5) === '%PDF-') return true;
  const brands = readFtypBrands(bytes);
  if (brands) {
    return ![brands.major, ...brands.compatible].some((brand) => /^(?:mif1|msf1|avi[fs]|he[iv].)$/u.test(brand));
  }
  if (/^\s*(?:<!doctype html|<html)/iu.test(new TextDecoder('latin1').decode(bytes))) return true;
  // Trim up to 3 trailing incomplete UTF-8 sequence bytes if `bytes` was sliced mid-character.
  let end = bytes.length;
  while (end > 0 && end > bytes.length - 4 && (bytes[end - 1]! & 0xc0) === 0x80) end -= 1;
  if (end > 0 && (bytes[end - 1]! & 0x80) !== 0) end -= 1;
  if (end === 0) return false;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, end));
    // Reject NUL and non-whitespace control bytes; require at least one visible character.
    return !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text) && /\S/u.test(text);
  } catch {
    return false;
  }
}

/** One sentence each for what an image lost on opening. Never throws; unsure reads as nothing. */
export async function openedImageNotes(file: File): Promise<string[]> {
  try {
    const head = await readHead(file, HEAD_BYTES);
    if (sniffForeignImageFormat(head) === 'raw') return [imageImportNoteCopy.rawDeveloped];
    const notes: string[] = [];
    const animated = ascii(head, 0, 4) === 'GIF8'
      ? gifHasSecondFrame(file.size > head.length ? await readHead(file, GIF_SCAN_BYTES) : head)
      : isPng(head) ? pngIsAnimated(head)
        : isWebp(head) ? ascii(head, 12, 4) === 'VP8X' && (head[20]! & 0x02) !== 0
          : readFtypBrands(head)?.major === 'avis';
    if (animated) notes.push(imageImportNoteCopy.firstFrameOnly(file.name));
    // A TIFF whose layers can be read opens as layers and never comes here.
    if (isTiffSignature(head)) {
      if (await (await import('./tiffLayers')).tiffHoldsPhotoshopLayers(file)) notes.push(imageImportNoteCopy.withoutLayers(file.name));
      return notes;
    }
    if (isJpeg(head)) {
      if (jpegIsUntaggedCmyk(head)) notes.push(imageImportNoteCopy.cmykApproximated);
      if (await jpegFileHasHdrGainMap(file, head)) notes.push(imageImportNoteCopy.gainMapLeftOut);
    } else if (isobmffHasHdrGainMap(head)) {
      notes.push(imageImportNoteCopy.gainMapLeftOut);
    }
    return notes;
  } catch {
    return [];
  }
}

function errorSaysTooLarge(error: unknown): boolean {
  for (let at = error, depth = 0; at instanceof Error && depth < 4; at = at.cause, depth += 1) {
    if (at.name === 'TiffDecodeError' && (at as { code?: unknown }).code === 'too-large') return true;
    // `foreignImageDecode.checkSize`: libheif read the size and the photo is over the pixel limit.
    if (/^This HEIC image is \d+×\d+, which cannot be opened\.$/u.test(at.message)) return true;
  }
  return false;
}

/** Why `file` did not open, as a reason for a batch notice and a full message for a single file. */
export async function diagnoseImageFailure(file: File, error: unknown): Promise<{ reason: ImageOpenProblem; message: string }> {
  const { name } = file;
  if (file.size === 0) return { reason: 'empty', message: imageOpenProblemCopy.empty(name) };
  if (error instanceof Error && error.name === 'JpegScanLimitError') return { reason: 'damaged', message: imageOpenProblemCopy.tooManyPasses(name) };
  const damaged = { reason: 'damaged', message: imageOpenProblemCopy.damaged(name) } as const;
  try {
    const size = await probeImageDimensionsFast(file);
    if (errorSaysTooLarge(error) || (size && size.width * size.height > BROWSER_MAX_PIXELS)) {
      return { reason: 'too-large', message: imageOpenProblemCopy.tooLarge(name, size) };
    }
    const head = await readHead(file, 1024);
    if (/^(?:II\x2b\0|MM\0\x2b)$/u.test(ascii(head, 0, 4))) return { reason: 'unsupported', message: imageOpenProblemCopy.bigTiff(name) };
    if (/^\s*(?:<!doctype html|<html)/iu.test(new TextDecoder().decode(head))) {
      return { reason: 'not-image', message: imageOpenProblemCopy.webPage(name) };
    }
    const brands = readFtypBrands(head);
    if (brands) {
      const picture = [brands.major, ...brands.compatible].some(brand => /^(?:mif1|msf1|avi[fs]|he[iv].)$/u.test(brand));
      return picture ? damaged : { reason: 'not-image', message: imageOpenProblemCopy.video(name) };
    }
    const known = isPng(head) || isJpeg(head) || isWebp(head) || isTiffSignature(head)
      || ascii(head, 0, 4) === 'GIF8' || ascii(head, 0, 2) === 'BM' || (head[0] === 0 && head[1] === 0 && head[2] === 1 && head[3] === 0);
    return known ? damaged : { reason: 'not-image', message: imageOpenProblemCopy.noImage(name) };
  } catch {
    return damaged;
  }
}
