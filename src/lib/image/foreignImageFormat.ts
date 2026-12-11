/**
 * HEIC/HEIF (iPhone photos), which Chromium cannot decode itself, sniffed from the first bytes so
 * a mislabelled or extension-less file still routes correctly. This file stays tiny and
 * decoder-free: it is on the open path. The decoder lives in `foreignImageDecode.ts`, which is only
 * fetched once such a file is actually opened. TIFF is not handled here: it has its own on-demand
 * decoder (`tiffDecoder.ts`, routed by `openableImageFile.ts`).
 */
import type { ForeignImageDecodeReply, ForeignImageDecodeRequest } from './decodeWorkerClient';
import { jpegFileWithXmpOrientation } from './jpegXmpOrientation';

export type ForeignImageFormat = 'heic';
export type ForeignImageSurface = Exclude<ForeignImageDecodeReply, { png: File }>;

/** Brands that say the picture is HEVC-coded (still, sequence and their multi-layer and scalable forms). */
const HEVC_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'hevm', 'hevs']);
/** Structural HEIF brands any codec may use as its major brand, so the compatible brands decide. */
const GENERIC_HEIF_BRANDS = new Set(['mif1', 'msf1']);
const AVIF_BRANDS = new Set(['avif', 'avis']);

/**
 * Extensions the editor's open path accepts in addition to the shared single-image list.
 * `.hif` is what Canon, Sony and Fujifilm cameras name their HEIF files.
 */
export const FOREIGN_IMAGE_EXTENSIONS = ['.heic', '.heif', '.hif'] as const;

/** How much of the file `sniffForeignImageFormat` can use: the `ftyp` box with its compatible brands. */
export const FOREIGN_IMAGE_SNIFF_BYTES = 256;

/**
 * Reads the `ftyp` box. A shorter head (16 bytes holds only the major brand) still works: the
 * compatible brands are then unknown and a generic major brand is taken as HEIC, as libheif would try.
 */
export function sniffForeignImageFormat(head: Uint8Array): ForeignImageFormat | null {
  if (head.length < 12 || brandAt(head, 4) !== 'ftyp') return null;
  const major = brandAt(head, 8);
  if (HEVC_BRANDS.has(major)) return 'heic';
  if (!GENERIC_HEIF_BRANDS.has(major)) return null;
  // AVIF may also be written with a generic major brand; Chromium decodes it natively and this
  // decoder has no AV1, so a compatible AVIF brand without an HEVC one stays with the browser.
  const declared = ((head[0]! << 24) | (head[1]! << 16) | (head[2]! << 8) | head[3]!) >>> 0;
  const end = Math.min(head.length, declared >= 16 ? declared : head.length);
  let avif = false;
  for (let at = 16; at + 4 <= end; at += 4) {
    const brand = brandAt(head, at);
    if (HEVC_BRANDS.has(brand)) return 'heic';
    if (AVIF_BRANDS.has(brand)) avif = true;
  }
  return avif ? null : 'heic';
}

function brandAt(bytes: Uint8Array, at: number): string {
  return String.fromCharCode(bytes[at]!, bytes[at + 1]!, bytes[at + 2]!, bytes[at + 3]!);
}

export function hasForeignImageExtension(name: string): boolean {
  const lower = name.toLowerCase();
  return FOREIGN_IMAGE_EXTENSIONS.some(ext => lower.endsWith(ext));
}

const decodable = new WeakMap<File, Promise<File>>();

async function sniffFile(file: File): Promise<ForeignImageFormat | null> {
  return sniffForeignImageFormat(new Uint8Array(await file.slice(0, FOREIGN_IMAGE_SNIFF_BYTES).arrayBuffer()));
}

/**
 * Decodes in a worker of the page's own. Null means decode in place: there is no page here (code
 * already in a worker, or a test), or the worker failed, and decoding in place then either opens the
 * photo or refuses it with the decoder's own error.
 */
export async function decodeForeignImageOffThread(request: ForeignImageDecodeRequest): Promise<ForeignImageDecodeReply | null> {
  if (typeof document === 'undefined' || typeof Worker !== 'function') return null;
  try {
    return await (await import('./decodeWorkerClient')).decodeForeignImageInWorker(request);
  } catch (error) {
    if (error instanceof Error && error.name === 'ImageDecodeStalledError') throw error;
    return null;
  }
}

/**
 * Returns `file` unchanged when the browser can decode it, or a lossless PNG of its first image
 * (same name, `image/png`) when it is HEIC. One conversion per `File` object, made in a worker
 * where there is one: on the page's thread a phone photo blocks input for seconds. A JPEG whose only
 * orientation is XMP comes back with it as Exif, which is the only orientation browsers apply.
 */
export function toBrowserDecodableImageFile(file: File): Promise<File> {
  let pending = decodable.get(file);
  if (!pending) {
    pending = (async () => {
      const format = await sniffFile(file);
      if (!format) return jpegFileWithXmpOrientation(file);
      const reply = await decodeForeignImageOffThread({ foreign: 'png', file });
      if (reply && 'png' in reply) return reply.png;
      const { decodeForeignImageToPngFile } = await import('./foreignImageDecode');
      return decodeForeignImageToPngFile(file, format);
    })();
    remember(file, pending);
  }
  return pending;
}

function remember(file: File, pending: Promise<File>): void {
  decodable.set(file, pending);
  pending.catch(() => { if (decodable.get(file) === pending) decodable.delete(file); });
}

/**
 * The opened surface of a HEIC, decoded and colour-converted in a worker with no PNG crossing to the
 * page. Null sends the caller to `toBrowserDecodableImageFile`: the file is not HEIC, was already
 * converted, is larger than `maxTextureSize` (its PNG is then ready for the resize), or there is no worker.
 */
export async function decodeForeignImageSurface(file: File, maxTextureSize: number | undefined): Promise<ForeignImageSurface | null> {
  if (decodable.has(file) || typeof document === 'undefined' || typeof Worker !== 'function' || !(await sniffFile(file))) return null;
  const reply = await decodeForeignImageOffThread({ foreign: 'surface', file, ...(maxTextureSize ? { maxTextureSize } : {}) });
  if (!reply || !('png' in reply)) return reply;
  if (!decodable.has(file)) remember(file, Promise.resolve(reply.png));
  return null;
}
