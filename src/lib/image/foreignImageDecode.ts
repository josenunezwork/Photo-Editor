/**
 * Lazy HEIC/HEIF decoder, a format Chromium cannot open itself. Loaded only through
 * `toBrowserDecodableImageFile`, so it never reaches the entry bundle.
 *
 * libheif (LGPL-3.0, via `libheif-js`, WebAssembly) applies the file's rotation and mirror
 * transforms, so the result is upright. The file's primary image is the one decoded.
 *
 * The output is a lossless straight-alpha PNG that the existing open path then decodes exactly
 * like a PNG the person picked, so size limits, colour handling and provenance stay in one place.
 * libheif does not colour-manage: an embedded ICC profile (Display P3 on iPhone photos) is carried
 * into the PNG as `iCCP`, and the open path converts it to sRGB as it does for any tagged PNG.
 * A file with no ICC profile but a wide-gamut `nclx` colour box (Display P3 or BT.2020, SDR) gets
 * the equivalent ICC profile, so it takes the same route. Callers that want pixels rather than a
 * file use `decodeForeignImageToSrgbPixels`, which makes the same conversion.
 *
 * Everything libheif allocates (the image handle, the decoded image and the context, which holds a
 * copy of the whole file) is released before returning. A failure is always a `ForeignImageDecodeError`.
 */
import { embedPngIccProfile } from '@/lib/export/metadata';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type { ForeignImageFormat } from './foreignImageFormat';
import { iccProfileForNclx } from './nclxColorProfile';

export class ForeignImageDecodeError extends Error {}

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

async function pngFileOf(image: DecodedHeic, file: File): Promise<File> {
  let png: Uint8Array = encodeRgba8Png({ width: image.width, height: image.height, data: image.data }, { level: 1 });
  if (image.iccProfile) png = await embedPngIccProfile(png, image.iccProfile, 'Source ICC');
  return new File([png as Uint8Array<ArrayBuffer>], file.name, { type: 'image/png', lastModified: file.lastModified });
}

export async function decodeForeignImageToPngFile(file: File, _format: ForeignImageFormat): Promise<File> {
  return pngFileOf(await decodeHeic(new Uint8Array(await file.arrayBuffer())), file);
}

/**
 * Full-size straight-alpha sRGB pixels of a HEIC, for callers outside the editor open path
 * (project previews, export of a linked file). A file with a colour profile goes through the same
 * tagged PNG as the open path and the browser converts it; a file without one needs no conversion.
 * Where the browser cannot do that (no bitmap decoder or no WebGL2, as in a worker), the pixels are
 * returned unconverted rather than refusing a photo.
 */
export async function decodeForeignImageToSrgbPixels(file: File): Promise<{ width: number; height: number; data: Uint8Array }> {
  const image = await decodeHeic(new Uint8Array(await file.arrayBuffer()));
  const plain = { width: image.width, height: image.height, data: image.data };
  if (!image.iccProfile || typeof createImageBitmap !== 'function' || typeof document === 'undefined') return plain;
  try {
    const bitmap = await createImageBitmap(await pngFileOf(image, file), { colorSpaceConversion: 'default', premultiplyAlpha: 'none' });
    try {
      const { readExportBitmapPixels } = await import('@/engine/readExportBitmapPixels');
      const converted = readExportBitmapPixels(bitmap);
      return converted.width === image.width && converted.height === image.height ? converted : plain;
    } finally {
      bitmap.close();
    }
  } catch {
    return plain;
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
  // Keep this exact import: the worker build rewrites it to the page's precached decoder file (`libheifFromPageChunk` in vite.config.ts).
  libheif ??= import('libheif-js/libheif-wasm/libheif-bundle.mjs').then(module => {
    // The factory returns the ready module synchronously when the WebAssembly binary is inlined.
    const factory = (module as { default: () => LibHeif }).default;
    return factory();
  }).catch((error: unknown) => {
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
    const bytes = lib.HEAPU8.slice(profile, profile + size);
    // An ICC profile starts with its own length and carries `acsp` at byte 36.
    const declared = new DataView(bytes.buffer).getUint32(0, false);
    return declared === size && bytes[36] === 0x61 && bytes[37] === 0x63 && bytes[38] === 0x73 && bytes[39] === 0x70 ? bytes : null;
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
