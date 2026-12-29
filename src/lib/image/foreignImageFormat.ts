/**
 * HEIC/HEIF (iPhone photos) and camera RAW (DNG, NEF, ARW), which Chromium cannot decode itself, sniffed from
 * the first bytes so a mislabelled or extension-less file still routes correctly. This file stays tiny
 * and decoder-free: it is on the open path. The decoders live in `foreignImageDecode.ts` and
 * `rawImageDecode.ts`, which are only fetched once such a file is actually opened. TIFF is not handled
 * here: it has its own on-demand decoder (`tiffDecoder.ts`, routed by `openableImageFile.ts`). These
 * RAW files are TIFFs too, so they are sniffed here, ahead of that routing, or the TIFF decoder would open
 * the small IFD0 preview instead of the photo.
 */
import type { PlatformImageSection } from '@/lib/platform/host/platformHost';

import type { ForeignImageDecodeReply, ForeignImageDecodeRequest } from './decodeWorkerClient';
import { jpegFileWithXmpOrientation } from './jpegXmpOrientation';

/** `'turned-webp'`: a WebP stored turned by its Exif Orientation, which browsers ignore (`turnedWebp.ts`). */
export type ForeignImageFormat = 'heic' | 'raw' | 'turned-webp';
export type ForeignImageSurface = Exclude<ForeignImageDecodeReply, { png: File }>;

/** Brands that say the picture is HEVC-coded (still, sequence and their multi-layer and scalable forms). */
const HEVC_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'hevm', 'hevs']);
/** Structural HEIF brands any codec may use as its major brand, so the compatible brands decide. */
const GENERIC_HEIF_BRANDS = new Set(['mif1', 'msf1']);
const AVIF_BRANDS = new Set(['avif', 'avis']);

/** How much of the file `sniffForeignImageFormat` can use for HEIC: the `ftyp` box with its compatible brands. */
export const FOREIGN_IMAGE_SNIFF_BYTES = 256;

/** How much of a TIFF-signed file a RAW sniff reads: DNG and the TIFF-based containers keep IFD0 near the start. */
export const RAW_SNIFF_BYTES = 64 * 1024;

/** Extensions of the camera RAW containers the editor decodes (`rawImageDecode.ts`). */
export const RAW_DECODED_EXTENSIONS = ['.dng', '.nef', '.arw'] as const;
/** Camera RAW extensions recognised but not decoded: reported as unsupported, never dropped silently. */
export const RAW_UNDECODED_EXTENSIONS = ['.raw', '.cr2', '.cr3', '.crw', '.nrw', '.srf', '.sr2', '.orf', '.rw2', '.raf', '.pef', '.srw', '.3fr', '.iiq', '.erf', '.kdc', '.mrw', '.x3f'] as const;

/**
 * Extensions the editor's open path accepts in addition to the shared single-image list.
 * `.hif` is what Canon, Sony and Fujifilm cameras name their HEIF files.
 */
export const FOREIGN_IMAGE_EXTENSIONS = ['.heic', '.heif', '.hif', ...RAW_DECODED_EXTENSIONS] as const;

export type RawContainer = 'dng' | 'cr2' | 'cr3' | 'nef' | 'arw' | 'orf' | 'rw2' | 'raf' | 'pef';

/** The containers `rawImageDecode.ts` decodes; the others are named and refused. */
export const isDecodedRawContainer = (container: RawContainer | null): boolean =>
  container === 'dng' || container === 'nef' || container === 'arw';

/**
 * Reads the `ftyp` box, or a camera RAW's first IFD. For HEIC a shorter head (16 bytes holds only the major
 * brand) still works: the compatible brands are then unknown and a generic major brand is taken as
 * HEIC, as libheif would try. A DNG is recognised only when its `DNGVersion` tag lies inside `head`
 * (`RAW_SNIFF_BYTES` always holds it for a real file). A RAW container that is not decoded is not a
 * foreign format here.
 */
export function sniffForeignImageFormat(head: Uint8Array): ForeignImageFormat | null {
  if (isDecodedRawContainer(sniffRawContainer(head))) return 'raw';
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

const DNG_VERSION_TAG = 50706;
const MAKE_TAG = 0x010f;
const NEW_SUBFILE_TYPE_TAG = 0x00fe;
const SUB_IFDS_TAG = 0x014a;

/**
 * The camera RAW container `head` starts, or null, without decoding anything. DNG is a TIFF whose
 * first IFD carries `DNGVersion` (tag 50706). The other TIFF-based containers are told apart by their
 * header (CR2 `CR\x02` at byte 8) or the first IFD's `Make`; RAF, CR3, ORF and RW2 by their magic.
 *
 * A TIFF exported by the camera maker's own software carries the same `Make`. In a NEF or ARW the first IFD is a
 * reduced-size preview (`NewSubfileType` bit 0) with the sensor data in a `SubIFDs` entry, so both are required.
 */
export function sniffRawContainer(head: Uint8Array): RawContainer | null {
  if (head.length < 16) return null;
  const ascii = (at: number, length: number) => String.fromCharCode(...head.subarray(at, at + length));
  if (ascii(0, 15) === 'FUJIFILMCCD-RAW') return 'raf';
  if (ascii(4, 8) === 'ftypcrx ') return 'cr3';
  const order = ascii(0, 2);
  if (order === 'II' && head[2] === 0x55 && head[3] === 0x00) return 'rw2';
  if ((order === 'II' && (ascii(2, 2) === 'RO' || ascii(2, 2) === 'RS')) || (order === 'MM' && ascii(2, 2) === 'OR')) return 'orf';
  const little = order === 'II';
  if (!(little || order === 'MM')) return null;
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  if (view.getUint16(2, little) !== 42) return null;
  if (ascii(8, 3) === 'CR\x02') return 'cr2';
  const ifd = view.getUint32(4, little);
  if (ifd < 8 || ifd + 2 > head.length) return null;
  const count = view.getUint16(ifd, little);
  let make = '';
  let preview = false;
  let subIfds = false;
  for (let index = 0; index < count; index += 1) {
    const entry = ifd + 2 + index * 12;
    if (entry + 12 > head.length) break;
    const tag = view.getUint16(entry, little);
    if (tag === DNG_VERSION_TAG) return 'dng';
    if (tag === MAKE_TAG) make = tiffAscii(head, view, entry, little);
    if (tag === NEW_SUBFILE_TYPE_TAG) preview = (view.getUint32(entry + 8, little) & 1) === 1;
    if (tag === SUB_IFDS_TAG) subIfds = true;
  }
  const upper = make.toUpperCase();
  if (preview && subIfds && upper.startsWith('NIKON')) return 'nef';
  if (preview && subIfds && upper.startsWith('SONY')) return 'arw';
  if (upper.startsWith('PENTAX') || upper.startsWith('RICOH')) return 'pef';
  return null;
}

/** An ASCII TIFF entry's value, inline or at its offset when it lies inside `head`; empty otherwise. */
function tiffAscii(head: Uint8Array, view: DataView, entry: number, little: boolean): string {
  if (view.getUint16(entry + 2, little) !== 2) return '';
  const length = view.getUint32(entry + 4, little);
  const at = length <= 4 ? entry + 8 : view.getUint32(entry + 8, little);
  if (length > 256 || at + length > head.length) return '';
  let text = '';
  for (let i = 0; i < length && head[at + i] !== 0; i += 1) text += String.fromCharCode(head[at + i]!);
  return text;
}

export function hasUndecodedRawExtension(name: string): boolean {
  const lower = name.toLowerCase();
  return RAW_UNDECODED_EXTENSIONS.some(ext => lower.endsWith(ext));
}

export function hasRawImageExtension(name: string): boolean {
  const lower = name.toLowerCase();
  return RAW_DECODED_EXTENSIONS.some(ext => lower.endsWith(ext)) || hasUndecodedRawExtension(name);
}

function brandAt(bytes: Uint8Array, at: number): string {
  return String.fromCharCode(bytes[at]!, bytes[at + 1]!, bytes[at + 2]!, bytes[at + 3]!);
}

export function hasForeignImageExtension(name: string): boolean {
  const lower = name.toLowerCase();
  return FOREIGN_IMAGE_EXTENSIONS.some(ext => lower.endsWith(ext));
}

const decodable = new WeakMap<File, Promise<File>>();

/**
 * Opt-in for the desktop editor's own open path, which passes `getPlatformHost().image`: a HEIC goes to
 * the system decoder first. Every other caller (bulk ingest, project previews, workers, scripts) passes
 * nothing and keeps libheif, so Method output does not depend on the platform. Taken as a parameter, not
 * read from the host here, so the CLI's decode closure never reaches the platform seam.
 */
export interface ForeignImageRouteOptions {
  readonly systemImage?: PlatformImageSection | null;
  /** See {@link ForeignImageDecodeRequest.browserColour}. */
  readonly browserColour?: boolean;
}

/** Host-decoded PNGs, kept apart from `decodable` so a libheif caller of the same File never gets one. */
const systemDecoded = new WeakMap<File, Promise<File | null>>();

/**
 * The host's sRGB PNG of a HEIC `file`, or null: no host image section, not HEIC, or any refusal,
 * throw or malformed reply. Null always means "decode it as the web does", silently.
 */
function systemHeicPng(file: File, image: PlatformImageSection): Promise<File | null> {
  let pending = systemDecoded.get(file);
  if (!pending) {
    pending = (async () => {
      try {
        if (await sniffFile(file) !== 'heic') return null;
        const reply = await image.decodeHeic({ bytes: new Uint8Array(await file.arrayBuffer()) });
        return reply.ok ? new File([reply.value.png as Uint8Array<ArrayBuffer>], file.name, { type: 'image/png', lastModified: file.lastModified }) : null;
      } catch {
        return null;
      }
    })();
    systemDecoded.set(file, pending);
  }
  return pending;
}

/**
 * The format of `file`; a TIFF-signed head is read further so a RAW's first IFD is in view. A TIFF-signed file under a
 * RAW name is always `'raw'`: the RAW decoder then refuses one it does not know, where the TIFF decoder would open the
 * thumbnail many RAW files keep in their first IFD.
 */
export async function sniffForeignImageFile(file: Blob): Promise<ForeignImageFormat | null> {
  const head = new Uint8Array(await file.slice(0, FOREIGN_IMAGE_SNIFF_BYTES).arrayBuffer());
  const tiff = head.length >= 4 && ((head[0] === 0x49 && head[1] === 0x49 && head[2] === 0x2a && head[3] === 0)
    || (head[0] === 0x4d && head[1] === 0x4d && head[2] === 0 && head[3] === 0x2a));
  if (tiff && 'name' in file && hasRawImageExtension(file.name as string)) return 'raw';
  // `VP8X` with its Exif flag: whether the block turns the photo is read from the file.
  if (head.length > 20 && brandAt(head, 0) === 'RIFF' && brandAt(head, 12) === 'VP8X' && head[20]! & 8) {
    return await (await import('./turnedWebp')).webpTurn(file) ? 'turned-webp' : null;
  }
  if (!tiff || file.size <= head.length) return sniffForeignImageFormat(head);
  return sniffForeignImageFormat(new Uint8Array(await file.slice(0, RAW_SNIFF_BYTES).arrayBuffer()));
}

const sniffFile = sniffForeignImageFile;

/**
 * Decodes in a worker of the page's own. Null means decode in place: there is no page here (code
 * already in a worker, or a test), or the worker failed, and decoding in place then either opens the
 * photo or refuses it with the decoder's own error. A RAW refusal is the answer already, so it is not tried twice.
 */
export async function decodeForeignImageOffThread(request: ForeignImageDecodeRequest): Promise<ForeignImageDecodeReply | null> {
  if (typeof document === 'undefined' || typeof Worker !== 'function') return null;
  try {
    return await (await import('./decodeWorkerClient')).decodeForeignImageInWorker(request);
  } catch (error) {
    if (error instanceof Error && ['ImageDecodeStalledError', 'RawImageDecodeError', 'RawDecoderUnavailableError'].includes(error.name)) throw error;
    return null;
  }
}

/**
 * Returns `file` unchanged when the browser can decode it, or a lossless PNG of its first image
 * (same name, `image/png`) when it is HEIC or a camera RAW. One conversion per `File` object, made in a worker
 * where there is one: on the page's thread a phone photo blocks input for seconds. A JPEG whose only
 * orientation is XMP comes back with it as Exif, which is the only orientation browsers apply.
 */
export async function toBrowserDecodableImageFile(file: File, options: ForeignImageRouteOptions = {}): Promise<File> {
  if (options.systemImage) {
    const system = await systemHeicPng(file, options.systemImage);
    if (system) return system;
  }
  return toWebDecodableImageFile(file);
}

function toWebDecodableImageFile(file: File): Promise<File> {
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
 * The opened surface of a HEIC or camera RAW, decoded and colour-converted in a worker with no PNG crossing
 * to the page. Null sends the caller to `toBrowserDecodableImageFile`: the file is neither, was already
 * converted, is larger than `maxTextureSize` (its PNG is then ready for the resize), or there is no worker.
 */
export async function decodeForeignImageSurface(
  file: File,
  maxTextureSize: number | undefined,
  options: ForeignImageRouteOptions = {},
): Promise<ForeignImageSurface | null> {
  // A system-decoded HEIC opens from its PNG, through `toBrowserDecodableImageFile` with the same option.
  if (options.systemImage && await systemHeicPng(file, options.systemImage)) return null;
  if (decodable.has(file) || typeof document === 'undefined' || typeof Worker !== 'function' || !(await sniffFile(file))) return null;
  const reply = await decodeForeignImageOffThread({ foreign: 'surface', file, ...(maxTextureSize ? { maxTextureSize } : {}), ...(options.browserColour ? { browserColour: true } : {}) });
  if (!reply || !('png' in reply)) return reply;
  if (!decodable.has(file)) remember(file, Promise.resolve(reply.png));
  return null;
}
