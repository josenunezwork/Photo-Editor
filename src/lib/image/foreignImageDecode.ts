/**
 * Lazy HEIC/HEIF and camera RAW (DNG) decoder, formats Chromium cannot open itself. Imported only on demand, so it never
 * reaches the entry bundle. On the page the decode runs in the decode worker, which loads this file
 * (`decodeForeignImageForOpen`); the other functions decode in place where there is no worker.
 *
 * Browsers that natively decode HEIC via `createImageBitmap` (Safari/WebKit) take the native gate first for
 * `'surface'` and `'pixels'` requests, normalizing to straight-alpha sRGB via `OffscreenCanvas` and reading
 * embedded/nclx colour metadata directly from the ISO-BMFF `colr` box without downloading `libheif.wasm`.
 * Browsers without native HEIC support (Chromium via `ImageDecoder.isTypeSupported`, Firefox via one-shot fallback
 * latch), `'png'` requests, oversized photos and Node/CLI callers keep libheif.
 *
 * libheif (LGPL-3.0, via `libheif-js`, WebAssembly) applies the file's rotation and mirror
 * transforms, so the result is upright. The file's primary image is the one decoded.
 *
 * libheif does not colour-manage: an embedded ICC profile (Display P3 on iPhone photos) or wide-gamut
 * `nclx` colour box (Display P3 or BT.2020, SDR) is converted in place to sRGB by `iccTransformWasm.ts`
 * (`moxcms` WebAssembly, streamed in 4 MiB chunks) while keeping `iccProfile` on `foreign` so provenance
 * and colour-profile metadata stay unchanged. If the WASM transform is unavailable or refuses a profile
 * (e.g. a LUT profile), the photo falls back to the lossless straight-alpha stand-in PNG with `iCCP` so
 * the browser's PNG decoder converts it to sRGB as before. Callers that explicitly ask for a PNG file or
 * exceed `maxTextureSize` also use the stand-in PNG route.
 *
 * A DNG goes to `rawImageDecode.ts` (its own on-demand WebAssembly, refused over the same pixel
 * limit from its header) and comes back upright in sRGB with no profile, so it takes the HEIC
 * route below unchanged: the same lossless PNG, pixel and surface replies, size limits and provenance.
 *
 * Everything libheif allocates (the image handle, the decoded image and the context, which holds a
 * copy of the whole file) is released before returning. A failure is a `ForeignImageDecodeError`, except that a
 * decoder that could not be downloaded is a `HeicDecoderUnavailableError`: the photo is fine, so a retry can work.
 */
import { embedPngIccProfile } from '@/lib/export/metadata';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeImageSurface } from './decodeImageSurface';
import type { ForeignImageDecodeReply, ForeignImageDecodeRequest } from './decodeWorkerClient';
import { sniffForeignImageFile, type ForeignImageFormat } from './foreignImageFormat';
import { iccProfileForNclx } from './nclxColorProfile';

export class ForeignImageDecodeError extends Error {}

/** The HEIC decoder did not load. The open path matches this by `name` (`openDecodeReason`), never by import. */
export class HeicDecoderUnavailableError extends Error {
  override name = 'HeicDecoderUnavailableError';
}

export interface DecodedHeic {
  width: number;
  height: number;
  /** Straight-alpha RGBA, 8 bits per channel, upright. */
  data: Uint8Array;
  /**
   * The embedded ICC profile, or the profile equal to a wide-gamut `nclx` colour box when the file
   * has no ICC. The pixels are still in that profile's space. Null means the pixels are read as sRGB.
   */
  iccProfile: Uint8Array | null;
}

/** Mirrors the browser's own refusal size so a decoder cannot allocate unbounded memory. */
const MAX_FOREIGN_PIXELS = 268_435_456 / 4;
/** Larger profiles are not carried over (the PNG reader refuses 16 MiB; real RGB profiles are kilobytes). */
const MAX_ICC_PROFILE_BYTES = 4 * 1024 * 1024;
/**
 * WebAssembly memory only grows. Once a large photo has pushed the decoder's heap past this, the
 * instance is dropped after the decode so the memory can be collected; the next HEIC starts a new one.
 */
const MAX_RETAINED_HEAP_BYTES = 192 * 1024 * 1024;

const CANNOT_DECODE = 'This HEIC image could not be decoded.';

const NATIVE_HEIC_BITMAP_OPTIONS = {
  colorSpaceConversion: 'default',
  imageOrientation: 'from-image',
  premultiplyAlpha: 'none',
} as const;

interface ImageDecoderCapability {
  isTypeSupported?(type: string): Promise<boolean>;
}

/**
 * Whether this runtime's `createImageBitmap` decodes HEIC natively (Safari/WebKit: true; Chromium/Firefox: false;
 * unknown until checked: null). Latched false only from `ImageDecoder.isTypeSupported` or when native fails on a
 * valid HEIC that libheif subsequently decodes, so a single corrupt file never disables Safari's native path.
 */
let nativeHeicSupport = null as boolean | null;

async function canTryNativeHeic(): Promise<boolean> {
  if (nativeHeicSupport === false) return false;
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') return false;
  if (nativeHeicSupport === true) return true;
  const decoder = (globalThis as { ImageDecoder?: ImageDecoderCapability }).ImageDecoder;
  if (typeof decoder?.isTypeSupported === 'function') {
    try {
      const supported = await decoder.isTypeSupported('image/heic') || await decoder.isTypeSupported('image/heif');
      if (!supported) {
        nativeHeicSupport = false;
        return false;
      }
    } catch {
      // Probe threw: fall through to a single createImageBitmap attempt.
    }
  }
  return true;
}

type NativeHeicResult =
  | { readonly tried: boolean; readonly pixels: { width: number; height: number; data: Uint8Array }; readonly iccProfile: Uint8Array | null }
  | { readonly tried: boolean; readonly pixels: null };

/**
 * Decodes a HEIC natively via `createImageBitmap` + sRGB `OffscreenCanvas` readback when the platform supports it,
 * avoiding `libheif.wasm`. Returns `pixels: null` whenever the caller must fall back to libheif (unsupported runtime,
 * `maxTextureSize` overflow, or unavailable 2D context). Always closes the `ImageBitmap`.
 */
async function tryNativeHeicPixels(
  file: File,
  options: { maxTextureSize?: number; includeProfile: boolean },
): Promise<NativeHeicResult> {
  if (!await canTryNativeHeic()) return { tried: false, pixels: null };
  const source = file.type === 'image/heic' || file.type === 'image/heif' ? file : new Blob([file], { type: 'image/heic' });
  let bitmap = null as ImageBitmap | null;
  try {
    bitmap = await createImageBitmap(source, NATIVE_HEIC_BITMAP_OPTIONS);
  } catch {
    return { tried: true, pixels: null };
  }
  try {
    const { width, height } = bitmap;
    if (!(width > 0 && height > 0)) return { tried: true, pixels: null };
    if (width * height > MAX_FOREIGN_PIXELS) checkSize(width, height, 'This HEIC image');
    if (Boolean(options.maxTextureSize) && (width > options.maxTextureSize! || height > options.maxTextureSize!)) {
      nativeHeicSupport = true;
      return { tried: false, pixels: null };
    }
    let data = null as Uint8Array | null;
    try {
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext('2d', { colorSpace: 'srgb', alpha: true });
      if (context) {
        context.drawImage(bitmap, 0, 0, width, height);
        const imageData = context.getImageData(0, 0, width, height);
        if (imageData.width === width && imageData.height === height && imageData.data.byteLength === width * height * 4) {
          data = new Uint8Array(imageData.data.buffer, imageData.data.byteOffset, imageData.data.byteLength);
        }
      }
    } catch {
      data = null;
    }
    if (!data) return { tried: false, pixels: null };
    nativeHeicSupport = true;
    const iccProfile = options.includeProfile ? extractHeicColorProfile(new Uint8Array(await file.arrayBuffer())) : null;
    return { tried: true, pixels: { width, height, data }, iccProfile };
  } finally {
    bitmap.close();
  }
}

type StandInSource = Pick<DecodedHeic, 'width' | 'height' | 'data' | 'iccProfile'>;

async function standInPngBytes(image: StandInSource): Promise<Uint8Array> {
  const png = encodeRgba8Png({ width: image.width, height: image.height, data: image.data }, { level: 1 });
  return image.iccProfile ? embedPngIccProfile(png, image.iccProfile, 'Source ICC') : png;
}

/** The lossless PNG that stands in for `file`: same name and date, the colour profile carried as `iCCP`. */
async function heicPngFile(image: DecodedHeic, file: File): Promise<File> {
  return new File([await standInPngBytes(image) as Uint8Array<ArrayBuffer>], file.name, { type: 'image/png', lastModified: file.lastModified });
}

/**
 * A one-pixel stand-in PNG. The open path reads the colour profile and density from PNG chunks
 * alone, so this says what the full-size PNG would, without the page ever holding that PNG.
 */
export function standInPngHeader(iccProfile: Uint8Array | null): Promise<Uint8Array> {
  return standInPngBytes({ width: 1, height: 1, data: new Uint8Array(4), iccProfile });
}

export async function decodeForeignImageToPngFile(file: File, format: ForeignImageFormat): Promise<File> {
  return heicPngFile(await decodeForeignBytes(new Uint8Array(await file.arrayBuffer()), format), file);
}

/** A DNG through the RAW decoder, anything else through libheif. Both fail only as `ForeignImageDecodeError`. */
async function decodeForeignFile(file: File): Promise<DecodedHeic> {
  const format = await sniffForeignImageFile(file);
  return decodeForeignBytes(new Uint8Array(await file.arrayBuffer()), format ?? 'heic');
}

async function decodeForeignBytes(bytes: Uint8Array, format: ForeignImageFormat): Promise<DecodedHeic> {
  if (format !== 'raw') return decodeHeic(bytes);
  const { decodeRawImage } = await import('./rawImageDecode');
  try {
    // Developed to sRGB by the decoder, so there is no profile to carry.
    return { ...await decodeRawImage(bytes, { maxPixels: MAX_FOREIGN_PIXELS }), iccProfile: null };
  } catch (error) {
    throw new ForeignImageDecodeError(error instanceof Error ? error.message : 'This camera RAW file could not be decoded.', { cause: error });
  }
}

/** Converts profiled RGBA8 pixels to sRGB in place via lazy `icc_transform.wasm`; false leaves `data` untouched (a mid-raster failure re-decodes `image` so it is original again). */
async function convertProfiledPixelsInPlace(file: File, image: DecodedHeic, iccProfile: Uint8Array): Promise<boolean> {
  try {
    const { transformIccRgba8Wasm } = await import('./iccTransformWasm');
    return await transformIccRgba8Wasm(iccProfile, image.data);
  } catch (error) {
    // Part of the raster was converted and cannot be restored: decode the photo again so the fallback sees originals.
    // If that fails too, no caller may use the half-converted pixels, so the open fails like any undecodable photo.
    if ((error as Error | null)?.name === 'IccPartialConversionError') {
      try {
        Object.assign(image, await decodeForeignFile(file));
      } catch (redecodeError) {
        throw new ForeignImageDecodeError(CANNOT_DECODE, { cause: redecodeError });
      }
    }
    // A failed lazy chunk load (offline, post-deploy 404) falls back to the stand-in PNG route.
    return false;
  }
}

/**
 * The decode worker's HEIC job (`decodeForeignImageInWorker`). Profiled HEIC photos are converted to
 * sRGB in place via `iccTransformWasm.ts`, avoiding a full-raster JS PNG encode and browser re-decode
 * while preserving `foreign.iccProfile` for metadata. Unprofiled photos need no conversion. Only
 * `'png'` requests, oversized photos (`overLimit`), or WASM unavailability/unsupported profiles fall
 * back to the stand-in PNG route.
 */
export async function decodeForeignImageForOpen(request: ForeignImageDecodeRequest): Promise<ForeignImageDecodeReply> {
  const { file, maxTextureSize } = request;
  const format = await sniffForeignImageFile(file) ?? 'heic';
  let triedNative = false;
  if (format === 'heic' && request.foreign !== 'png') {
    const native = await tryNativeHeicPixels(file, { maxTextureSize, includeProfile: true });
    triedNative = native.tried;
    if (native.pixels) {
      return {
        pixels: native.pixels,
        foreign: { width: native.pixels.width, height: native.pixels.height, iccProfile: native.iccProfile },
      };
    }
  }
  const image = await decodeForeignBytes(new Uint8Array(await file.arrayBuffer()), format);
  if (triedNative && nativeHeicSupport === null) nativeHeicSupport = false;
  const { width, height, iccProfile } = image;
  const overLimit = Boolean(maxTextureSize) && (width > maxTextureSize! || height > maxTextureSize!);
  if (request.foreign === 'png' || overLimit) {
    return { png: await heicPngFile(image, file), width, height };
  }
  const foreign = { width, height, iccProfile };
  if (!iccProfile) return { pixels: { width, height, data: image.data }, foreign };
  if (await convertProfiledPixelsInPlace(file, image, iccProfile)) {
    return { pixels: { width, height, data: image.data }, foreign };
  }
  if (request.foreign === 'pixels') {
    return { png: await heicPngFile(image, file), width, height };
  }
  const png = await heicPngFile(image, file);
  const payload = await decodeImageSurface({ file: png, width, height, resized: false, preview: false }, new Uint8Array(await png.arrayBuffer()));
  return { ...payload, foreign };
}

/**
 * Full-size straight-alpha sRGB pixels of a HEIC, for callers outside the editor open path
 * (project previews, export of a linked file). Profiled files convert in place via `iccTransformWasm.ts`
 * (in the worker when `offThread` is given, or here); if the WASM path is unavailable or refuses the
 * profile, it falls back to the tagged stand-in PNG and browser conversion (or unconverted pixels where
 * no bitmap decoder exists).
 *
 * A caller on the page passes `decodeForeignImageOffThread` so the decode runs in a worker. It is a
 * parameter because the decode worker loads this file and must not load the page's worker client with it.
 */
export async function decodeForeignImageToSrgbPixels(
  file: File,
  offThread?: (request: ForeignImageDecodeRequest) => Promise<ForeignImageDecodeReply | null>,
): Promise<{ width: number; height: number; data: Uint8Array }> {
  const reply = await offThread?.({ foreign: 'pixels', file });
  if (reply && 'pixels' in reply) return reply.pixels;
  if (reply && 'png' in reply) {
    const converted = await srgbPixelsOfTaggedPng(reply.png, reply).catch(() => null);
    if (converted) return converted;
  }
  const format = await sniffForeignImageFile(file) ?? 'heic';
  let triedNative = false;
  if (format === 'heic') {
    const native = await tryNativeHeicPixels(file, { includeProfile: false });
    triedNative = native.tried;
    if (native.pixels) return native.pixels;
  }
  const image = await decodeForeignBytes(new Uint8Array(await file.arrayBuffer()), format);
  if (triedNative && nativeHeicSupport === null) nativeHeicSupport = false;
  if (!image.iccProfile) return { width: image.width, height: image.height, data: image.data };
  const converted = await convertProfiledPixelsInPlace(file, image, image.iccProfile);
  // Read only now: a partial conversion replaces `image.data` with a fresh decode.
  const plain = { width: image.width, height: image.height, data: image.data };
  if (converted) return plain;
  if (typeof createImageBitmap !== 'function' || (typeof OffscreenCanvas !== 'function' && typeof document === 'undefined')) return plain;
  try {
    return await srgbPixelsOfTaggedPng(await heicPngFile(image, file), image) ?? plain;
  } catch {
    return plain;
  }
}

/** The browser converts the PNG's profile to sRGB; null when the result is not the size that was decoded. */
async function srgbPixelsOfTaggedPng(png: File, size: { width: number; height: number }): Promise<{ width: number; height: number; data: Uint8Array } | null> {
  const bitmap = await createImageBitmap(png, { colorSpaceConversion: 'default', premultiplyAlpha: 'none' });
  try {
    const { readSrgbExportBitmapPixels } = await import('./readSrgbExportBitmapPixels');
    const converted = readSrgbExportBitmapPixels(bitmap);
    return converted.width === size.width && converted.height === size.height ? converted : null;
  } finally {
    bitmap.close();
  }
}

function checkSize(width: number, height: number, label: string): void {
  if (!(width > 0 && height > 0) || width * height > MAX_FOREIGN_PIXELS) {
    throw new ForeignImageDecodeError(`${label} is ${String(width)}×${String(height)}, which cannot be opened.`);
  }
}

/** An embind object; `$$.ptr` is its address in the WebAssembly heap, which the raw `_heif_*` exports take. */
interface HeifPointer { $$?: { ptr?: number } }
interface HeifImage {
  handle: HeifPointer | null;
  get_width(): number;
  get_height(): number;
  is_primary(): boolean;
  is_premultiplied_alpha(): boolean;
  free(): void;
}
interface HeifChannel { id: unknown; stride: number; width: number; height: number; data: Uint8Array }
interface HeifDecoded { code?: unknown; image?: unknown; channels?: HeifChannel[] }
interface HeifDecoder { decoder: unknown; decode(bytes: Uint8Array): HeifImage[] }
interface LibHeif {
  HeifDecoder: new () => HeifDecoder;
  HEAPU8: Uint8Array;
  heif_colorspace: { heif_colorspace_RGB: unknown };
  heif_chroma: { heif_chroma_interleaved_RGBA: unknown };
  heif_channel: { heif_channel_interleaved: unknown };
  heif_js_decode_image2(handle: unknown, colorspace: unknown, chroma: unknown): HeifDecoded | Promise<HeifDecoded> | null;
  heif_image_release(image: unknown): void;
  heif_context_free(context: unknown): void;
  _heif_image_handle_get_raw_color_profile_size(handle: number): number;
  _heif_image_handle_get_raw_color_profile(error: number, handle: number, out: number): void;
  _heif_image_handle_get_nclx_color_profile?(error: number, handle: number, out: number): void;
  _heif_nclx_color_profile_free?(profile: number): void;
  _malloc(bytes: number): number;
  _free(pointer: number): void;
}

let libheif: Promise<LibHeif> | null = null;

function loadLibheif(): Promise<LibHeif> {
  // Keep this exact import: the worker build rewrites it to the page's decoder file (`libheifFromPageChunk` in vite.config.ts).
  // Only the download is the person's connection; a decoder that arrives and will not start keeps its own error.
  libheif ??= import('./libheifWasm').then(module => module.default()).catch((cause: unknown): never => {
    throw new HeicDecoderUnavailableError('HEIC photos need a one-time download before they open.', { cause });
  }).then(start => start() as LibHeif).catch((error: unknown) => {
    libheif = null;
    throw error;
  });
  return libheif;
}

export async function decodeHeic(bytes: Uint8Array): Promise<DecodedHeic> {
  const lib = await loadLibheif();
  try {
    const decoded = await decodeWith(lib, bytes);
    if (lib.HEAPU8.byteLength > MAX_RETAINED_HEAP_BYTES) libheif = null;
    return decoded;
  } catch (error) {
    if (error instanceof ForeignImageDecodeError) throw error;
    // A WebAssembly trap or abort leaves the instance unusable: start a new one for the next file,
    // and refuse this file in the same plain way as any other HEIC that cannot be read.
    libheif = null;
    throw new ForeignImageDecodeError(CANNOT_DECODE, { cause: error });
  }
}

async function decodeWith(lib: LibHeif, bytes: Uint8Array): Promise<DecodedHeic> {
  const decoder = new lib.HeifDecoder();
  let images: HeifImage[] = [];
  try {
    images = decoder.decode(bytes);
    // Top-level images come in item order; the file names one of them as the picture to show.
    const image = images.find(each => each.is_primary()) ?? images[0];
    if (!image) throw new ForeignImageDecodeError('This HEIC file holds no image that can be opened.');
    const width = image.get_width();
    const height = image.get_height();
    checkSize(width, height, 'This HEIC image');
    // Decoded here rather than through `HeifImage.display`, which never calls back when the decode throws.
    const result = await lib.heif_js_decode_image2(image.handle, lib.heif_colorspace.heif_colorspace_RGB, lib.heif_chroma.heif_chroma_interleaved_RGBA);
    if (!result || result.code || !result.channels) throw new ForeignImageDecodeError(CANNOT_DECODE);
    try {
      const channel = result.channels.find(each => each.id === lib.heif_channel.heif_channel_interleaved);
      const rowBytes = width * 4;
      if (!channel || channel.width !== width || channel.height !== height || channel.stride < rowBytes
        || channel.data.byteLength < channel.stride * (height - 1) + rowBytes) {
        throw new ForeignImageDecodeError(CANNOT_DECODE);
      }
      // `channel.data` is a view of the decoder's heap, so it is copied out before the image is released.
      const data = new Uint8Array(rowBytes * height);
      if (channel.stride === rowBytes) data.set(channel.data.subarray(0, data.length));
      else for (let y = 0; y < height; y += 1) data.set(channel.data.subarray(y * channel.stride, y * channel.stride + rowBytes), y * rowBytes);
      if (image.is_premultiplied_alpha()) unpremultiply(data);
      return { width, height, data, iccProfile: readIccProfile(lib, image) ?? readNclxProfile(lib, image) };
    } finally {
      if (result.image) lib.heif_image_release(result.image);
    }
  } finally {
    for (const each of images) each.free();
    // `HeifDecoder` frees its context only when it decodes again, so a decoder used once would
    // keep the context and its copy of the whole file in the heap for the life of the page.
    if (decoder.decoder) { lib.heif_context_free(decoder.decoder); decoder.decoder = null; }
  }
}

/** The editor's surfaces are straight alpha. */
function unpremultiply(data: Uint8Array): void {
  for (let at = 0; at < data.length; at += 4) {
    const alpha = data[at + 3]!;
    if (alpha === 0 || alpha === 255) continue;
    data[at] = Math.min(255, Math.round((data[at]! * 255) / alpha));
    data[at + 1] = Math.min(255, Math.round((data[at + 1]! * 255) / alpha));
    data[at + 2] = Math.min(255, Math.round((data[at + 2]! * 255) / alpha));
  }
}

/** Validates an ICC profile's declared size and `acsp` signature at byte 36. */
function validIccProfile(bytes: Uint8Array): Uint8Array | null {
  const size = bytes.byteLength;
  if (!(size >= 128 && size <= MAX_ICC_PROFILE_BYTES)) return null;
  const declared = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, false);
  return declared === size && bytes[36] === 0x61 && bytes[37] === 0x63 && bytes[38] === 0x73 && bytes[39] === 0x70 ? bytes : null;
}

interface BoxRange {
  readonly type: string;
  readonly contentStart: number;
  readonly end: number;
}

function readBoxHeader(bytes: Uint8Array, view: DataView, offset: number, limit: number): BoxRange | null {
  if (offset + 8 > limit) return null;
  let size = view.getUint32(offset, false);
  let headerSize = 8;
  if (size === 1) {
    if (offset + 16 > limit) return null;
    size = view.getUint32(offset + 8, false) * 0x1_0000_0000 + view.getUint32(offset + 12, false);
    headerSize = 16;
  } else if (size === 0) {
    size = limit - offset;
  }
  if (!Number.isSafeInteger(size) || size < headerSize || offset + size > limit) return null;
  const type = String.fromCharCode(bytes[offset + 4]!, bytes[offset + 5]!, bytes[offset + 6]!, bytes[offset + 7]!);
  return { type, contentStart: offset + headerSize, end: offset + size };
}

/**
 * Extracts the primary image's embedded ICC (`prof`/`rICC`) or wide-gamut SDR `nclx` profile directly from an
 * ISO-BMFF HEIC container (`meta -> pitm / iprp -> (ipco, ipma)`), without loading `libheif.wasm`. Matches
 * `readIccProfile ?? readNclxProfile` precedence and never throws.
 */
export function extractHeicColorProfile(bytes: Uint8Array): Uint8Array | null {
  if (bytes.byteLength < 16) return null;
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let meta = null as BoxRange | null;
    for (let offset = 0; offset + 8 <= bytes.byteLength;) {
      const box = readBoxHeader(bytes, view, offset, bytes.byteLength);
      if (!box) break;
      if (box.type === 'meta') { meta = box; break; }
      offset = box.end;
    }
    if (!meta || meta.contentStart + 4 > meta.end) return null;

    let primaryItemId = null as number | null;
    let iprp = null as BoxRange | null;
    // `meta` is a FullBox (4 bytes of version + flags before child boxes).
    for (let offset = meta.contentStart + 4; offset + 8 <= meta.end;) {
      const box = readBoxHeader(bytes, view, offset, meta.end);
      if (!box) break;
      if (box.type === 'pitm' && box.contentStart + 6 <= box.end) {
        const version = bytes[box.contentStart]!;
        if (version === 0) primaryItemId = view.getUint16(box.contentStart + 4, false);
        else if (box.contentStart + 8 <= box.end) primaryItemId = view.getUint32(box.contentStart + 4, false);
      } else if (box.type === 'iprp') {
        iprp = box;
      }
      offset = box.end;
    }
    if (!iprp) return null;

    const properties: BoxRange[] = [];
    const primaryIndices: number[] = [];
    for (let offset = iprp.contentStart; offset + 8 <= iprp.end;) {
      const box = readBoxHeader(bytes, view, offset, iprp.end);
      if (!box) break;
      if (box.type === 'ipco') {
        for (let propOffset = box.contentStart; propOffset + 8 <= box.end;) {
          const prop = readBoxHeader(bytes, view, propOffset, box.end);
          if (!prop) break;
          properties.push(prop);
          propOffset = prop.end;
        }
      } else if (box.type === 'ipma' && primaryItemId !== null && box.contentStart + 8 <= box.end) {
        const version = bytes[box.contentStart]!;
        const largeIndex = (bytes[box.contentStart + 3]! & 1) !== 0;
        const entryCount = view.getUint32(box.contentStart + 4, false);
        let at = box.contentStart + 8;
        for (let entry = 0; entry < entryCount && at < box.end; entry += 1) {
          const idSize = version < 1 ? 2 : 4;
          if (at + idSize + 1 > box.end) break;
          const itemId = version < 1 ? view.getUint16(at, false) : view.getUint32(at, false);
          at += idSize;
          const assocCount = bytes[at]!;
          at += 1;
          const indexSize = largeIndex ? 2 : 1;
          if (at + assocCount * indexSize > box.end) break;
          if (itemId === primaryItemId) {
            for (let assoc = 0; assoc < assocCount; assoc += 1) {
              const propIndex = largeIndex ? (view.getUint16(at + assoc * 2, false) & 0x7fff) : (bytes[at + assoc]! & 0x7f);
              if (propIndex > 0) primaryIndices.push(propIndex);
            }
          }
          at += assocCount * indexSize;
        }
      }
      offset = box.end;
    }

    const candidates: BoxRange[] = primaryIndices.length > 0
      ? primaryIndices.map(index => properties[index - 1]).filter((box): box is BoxRange => box !== undefined)
      : properties;

    let nclxProfile = null as Uint8Array | null;
    for (const prop of candidates) {
      if (prop.type !== 'colr' || prop.contentStart + 4 > prop.end) continue;
      const subtype = String.fromCharCode(
        bytes[prop.contentStart]!, bytes[prop.contentStart + 1]!, bytes[prop.contentStart + 2]!, bytes[prop.contentStart + 3]!,
      );
      if (subtype === 'prof' || subtype === 'rICC') {
        const icc = validIccProfile(bytes.slice(prop.contentStart + 4, prop.end));
        if (icc) return icc;
      } else if (subtype === 'nclx' && !nclxProfile && prop.contentStart + 8 <= prop.end) {
        nclxProfile = iccProfileForNclx({
          colorPrimaries: view.getUint16(prop.contentStart + 4, false),
          transferCharacteristics: view.getUint16(prop.contentStart + 6, false),
        });
      }
    }
    return nclxProfile;
  } catch {
    return null;
  }
}

/** The raw ICC profile (`colr` box of type `prof` or `rICC`), or null. A profile is never worth failing the open for. */
function readIccProfile(lib: LibHeif, image: HeifImage): Uint8Array | null {
  const handle = image.handle?.$$?.ptr;
  if (typeof handle !== 'number' || handle === 0) return null;
  let profile = 0;
  let error = 0;
  try {
    const size = lib._heif_image_handle_get_raw_color_profile_size(handle);
    if (!(size >= 128 && size <= MAX_ICC_PROFILE_BYTES)) return null;
    profile = lib._malloc(size);
    error = lib._malloc(16); // struct heif_error, returned through a hidden first argument
    if (!profile || !error) return null;
    lib._heif_image_handle_get_raw_color_profile(error, handle, profile);
    if (new DataView(lib.HEAPU8.buffer, lib.HEAPU8.byteOffset + error, 4).getInt32(0, true) !== 0) return null;
    return validIccProfile(lib.HEAPU8.slice(profile, profile + size));
  } catch {
    return null;
  } finally {
    if (profile) lib._free(profile);
    if (error) lib._free(error);
  }
}

/** The ICC equivalent of the file's `nclx` colour box when that is a wide SDR gamut, or null. Never fails the open. */
function readNclxProfile(lib: LibHeif, image: HeifImage): Uint8Array | null {
  const handle = image.handle?.$$?.ptr;
  if (typeof handle !== 'number' || handle === 0 || !lib._heif_image_handle_get_nclx_color_profile) return null;
  let out = 0;
  let error = 0;
  let nclx = 0;
  try {
    out = lib._malloc(4); // struct heif_color_profile_nclx**
    error = lib._malloc(16);
    if (!out || !error) return null;
    new DataView(lib.HEAPU8.buffer, lib.HEAPU8.byteOffset + out, 4).setUint32(0, 0, true);
    lib._heif_image_handle_get_nclx_color_profile(error, handle, out);
    // The heap may have grown during the call, so the views are made afresh.
    const heap = lib.HEAPU8;
    nclx = new DataView(heap.buffer, heap.byteOffset + out, 4).getUint32(0, true);
    if (new DataView(heap.buffer, heap.byteOffset + error, 4).getInt32(0, true) !== 0 || !nclx || nclx + 12 > heap.byteLength) return null;
    // { uint8 version; int32 color_primaries; int32 transfer_characteristics; ... }
    const fields = new DataView(heap.buffer, heap.byteOffset + nclx, 12);
    return iccProfileForNclx({ colorPrimaries: fields.getInt32(4, true), transferCharacteristics: fields.getInt32(8, true) });
  } catch {
    return null;
  } finally {
    if (nclx) lib._heif_nclx_color_profile_free?.(nclx);
    if (out) lib._free(out);
    if (error) lib._free(error);
  }
}
