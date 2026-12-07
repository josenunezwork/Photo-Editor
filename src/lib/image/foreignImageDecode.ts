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
 *
 * Everything libheif allocates (the image handle, the decoded image and the context, which holds a
 * copy of the whole file) is released before returning. A failure is always a `ForeignImageDecodeError`.
 */
import { embedPngIccProfile } from '@/lib/export/metadata';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type { ForeignImageFormat } from './foreignImageFormat';

export class ForeignImageDecodeError extends Error {}

export interface DecodedHeic {
  width: number;
  height: number;
  /** Straight-alpha RGBA, 8 bits per channel, upright. */
  data: Uint8Array;
  /** The embedded ICC profile, when the file has one. The pixels are still in that profile's space. */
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

export async function decodeForeignImageToPngFile(file: File, _format: ForeignImageFormat): Promise<File> {
  const image = await decodeHeic(new Uint8Array(await file.arrayBuffer()));
  let png: Uint8Array = encodeRgba8Png({ width: image.width, height: image.height, data: image.data }, { level: 1 });
  if (image.iccProfile) png = await embedPngIccProfile(png, image.iccProfile, 'Source ICC');
  return new File([png as Uint8Array<ArrayBuffer>], file.name, { type: 'image/png', lastModified: file.lastModified });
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
  _malloc(bytes: number): number;
  _free(pointer: number): void;
}

let libheif: Promise<LibHeif> | null = null;

function loadLibheif(): Promise<LibHeif> {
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
      return { width, height, data, iccProfile: readIccProfile(lib, image) };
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
