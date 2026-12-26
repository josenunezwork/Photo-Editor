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
const GAIN_MAP_TAIL_BYTES = 4 * 1024 * 1024;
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

/** Counts image descriptors before the trailer (`0x3b`). `complete` is false when scanning stops before the trailer. */
function gifFrameCount(bytes: Uint8Array): { readonly frames: number; readonly complete: boolean } {
  if (bytes.length < 13) return { frames: 0, complete: false };
  const colorTableBytes = (packed: number): number => (packed & 0x80) !== 0 ? 3 * 2 ** ((packed & 7) + 1) : 0;
  let at = 13 + colorTableBytes(bytes[10]!);
  let frames = 0;
  while (at < bytes.length) {
    const block = bytes[at]!;
    if (block === 0x2c) {
      frames += 1;
      if (at + 10 > bytes.length) return { frames, complete: false };
      at += 11 + colorTableBytes(bytes[at + 9]!);
    } else if (block === 0x21) at += 2;
    else return { frames, complete: block === 0x3b };
    while (at < bytes.length && bytes[at] !== 0) at += bytes[at]! + 1;
    if (at >= bytes.length) return { frames, complete: false };
    at += 1;
  }
  return { frames, complete: false };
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

/** What marks the second, brighter picture of an HDR photo: Ultra HDR, ISO 21496-1, Apple's own, and the `tmap` item of a HEIC or AVIF. */
const GAIN_MAP = /hdrgm:Version|urn:iso:std:iso:ts:21496:-1|HDRGainMap|aux:hdrgainmap|infe[^]{8,10}tmap/u;

async function holdsGainMap(file: File, head: Uint8Array): Promise<boolean> {
  const latin1 = new TextDecoder('latin1');
  const start = latin1.decode(head);
  if (GAIN_MAP.test(start)) return true;
  // An iPhone JPEG only says that more pictures follow (MPF). The mark is on the brighter one, near the end of the file.
  if (!isJpeg(head) || !start.includes('MPF\0')) return false;
  return GAIN_MAP.test(latin1.decode(await file.slice(Math.max(0, file.size - GAIN_MAP_TAIL_BYTES)).arrayBuffer()));
}

/** One sentence each for what an image lost on opening. Never throws; unsure reads as nothing. */
export async function openedImageNotes(file: File): Promise<string[]> {
  try {
    const head = await readHead(file, HEAD_BYTES);
    if (sniffForeignImageFormat(head) === 'raw') return [imageImportNoteCopy.rawDeveloped];
    if (ascii(head, 0, 4) === 'GIF8') {
      const scanned = gifFrameCount(file.size > head.length ? await readHead(file, GIF_SCAN_BYTES) : head);
      if (scanned.frames > 1) return [imageImportNoteCopy.firstFrameOnly(file.name, scanned.complete ? scanned.frames : undefined)];
    }
    const animated = isPng(head) ? pngIsAnimated(head)
      : isWebp(head) ? ascii(head, 12, 4) === 'VP8X' && (head[20]! & 0x02) !== 0
        : readFtypBrands(head)?.major === 'avis';
    if (animated) return [imageImportNoteCopy.firstFrameOnly(file.name)];
    // A TIFF whose layers can be read opens as layers and never comes here.
    if (isTiffSignature(head)) return await (await import('./tiffLayers')).tiffHoldsPhotoshopLayers(file) ? [imageImportNoteCopy.withoutLayers(file.name)] : [];
    const notes = isJpeg(head) && jpegIsUntaggedCmyk(head) ? [imageImportNoteCopy.cmykApproximated] : [];
    return await holdsGainMap(file, head) ? [...notes, imageImportNoteCopy.hdrLeftOut] : notes;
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
