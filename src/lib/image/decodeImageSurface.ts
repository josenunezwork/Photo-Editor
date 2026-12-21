import type { DecodedImagePayload, ImageDecodeRequest } from './decodeWorkerClient';
import { PNG_SIGNATURE } from './encodedDimensions';
import { isTiffSignature, readFtypBrands } from './openableImageFile';
import { declaresNoColorTransform } from './srgbSource';

export async function decodeImageSurface(request: ImageDecodeRequest, content?: Uint8Array): Promise<DecodedImagePayload> {
  const { file, width, height, resized, preview, deepSource } = request;
  const bytes = content ?? new Uint8Array(await file.arrayBuffer());
  if (isTiffSignature(bytes)) {
    if (deepSource && !preview && !resized) {
      const deep = await tryDecodeDeepTiffOrRawSurface(bytes, width, height, request);
      if (deep) return deep;
    }
    return decodeTiffSurface(bytes, width, height, preview);
  }
  if (!preview && !resized && PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)) {
    const {
      canDecodePng16WithoutColorConversion,
      canDecodePngWithoutColorConversion,
      decodePngPixels,
      decodePngPixels16,
    } = await import('./pngDecoder');
    if (deepSource && canDecodePng16WithoutColorConversion(bytes)) {
      const pixels16 = await decodePngPixels16(bytes);
      return {
        deepPixels: {
          format: 'rgba16-srgb',
          width: pixels16.width,
          height: pixels16.height,
          data: pixels16.data,
        },
      };
    }
    if (canDecodePngWithoutColorConversion(bytes)) {
      const pixels = await decodePngPixels(bytes);
      return { pixels };
    }
  }
  if (preview && bytes[0] === 0xff && bytes[1] === 0xd8) {
    const bitmap = await decodeScaledJpeg(bytes, width, height);
    if (bitmap) return { bitmap };
  }
  const bitmap = await createImageBitmap(file, {
    colorSpaceConversion: 'default', imageOrientation: 'from-image', premultiplyAlpha: 'none',
    ...((resized || preview) ? { resizeWidth: width, resizeHeight: height, resizeQuality: preview ? 'low' as const : 'high' as const } : {}),
  });
  if (declaresNoColorTransform(bytes)) {
    return { bitmap };
  }
  // Tagged sources use the same explicit sRGB destination as the import fallback.
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { colorSpace: 'srgb', alpha: true });
  if (!context) { bitmap.close(); throw new Error('An sRGB decode surface is unavailable in this browser.'); }
  try { context.drawImage(bitmap, 0, 0, width, height); } finally { bitmap.close(); }
  if (isJpeg(bytes)) {
    // JPEG has no alpha, so the premultiplied backing equals the straight values: keep the zero-copy bitmap.
    return { bitmap: canvas.transferToImageBitmap() };
  }
  // Any other source here may carry partial alpha (tagged PNG/WebP, GIF, AVIF, APNG). `transferToImageBitmap`
  // hands over the canvas's premultiplied backing, and the straight-alpha texture upload shows it darkened
  // (real Chromium: 200,120,40 at alpha 64 became 50,30,10); `getImageData` returns the straight values.
  let straight = null as ImageData | null;
  try {
    straight = context.getImageData(0, 0, width, height);
  } catch {
    // A photo near the texture limit can exceed what one ImageData may allocate. Opening it through the
    // bitmap beats refusing it: opaque pixels are exact there, only partly transparent edges darken.
  }
  if (!straight) return { bitmap: canvas.transferToImageBitmap() };
  const { data } = straight;
  return { pixels: { width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) } };
}

function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8;
}

/** ISO-BMFF `ftyp` whose major or compatible brands name AVIF (`avif` still, `avis` sequence). */
export function isAvif(bytes: Uint8Array): boolean {
  const brands = bytes.length < 16 ? null : readFtypBrands(bytes);
  return brands !== null && [brands.major, ...brands.compatible].some(brand => brand === 'avif' || brand === 'avis');
}

/** A PNG whose `acTL` chunk (before the first `IDAT`) makes it an animation. */
export function isAnimatedPng(bytes: Uint8Array): boolean {
  if (!PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)) return false;
  for (let at = 8; at + 8 <= bytes.length;) {
    const type = String.fromCharCode(bytes[at + 4]!, bytes[at + 5]!, bytes[at + 6]!, bytes[at + 7]!);
    if (type === 'acTL') return true;
    if (type === 'IDAT' || type === 'IEND') return false;
    const next = at + 12 + (((bytes[at]! << 24) | (bytes[at + 1]! << 16) | (bytes[at + 2]! << 8) | bytes[at + 3]!) >>> 0);
    if (next <= at) return false;
    at = next;
  }
  return false;
}

/** Same sensor ceiling as the 8-bit RAW open path (`MAX_FOREIGN_PIXELS` in foreignImageDecode.ts). */
const RAW_SENSOR_MAX_PIXELS = 268_435_456 / 4;

/**
 * Opt-in deep path for TIFF-signed containers (DNG RAW and >8-bit / float TIFF).
 * Sniffs DNG *before* TIFF so camera RAW files route to `decodeRawImageLinear16F` instead of the
 * baseline TIFF decoder. Returns `null` for 8-bit TIFFs or mismatched target dimensions so callers
 * fall straight through to the existing 8-bit path.
 */
async function tryDecodeDeepTiffOrRawSurface(
  bytes: Uint8Array,
  width: number,
  height: number,
  request: ImageDecodeRequest,
): Promise<DecodedImagePayload | null> {
  const { RAW_SNIFF_BYTES, sniffRawContainer } = await import('./foreignImageFormat');
  if (sniffRawContainer(bytes.subarray(0, RAW_SNIFF_BYTES)) === 'dng') {
    const { decodeRawImageLinear16F } = await import('./rawImageDecode');
    // The decoder checks the uncropped sensor size, so the output size (after ActiveArea/DefaultCrop)
    // cannot be the ceiling: the 8-bit RAW open path's ceiling applies, and the size match below
    // still rejects an image that does not decode to the requested surface.
    const decoded = await decodeRawImageLinear16F(bytes, {
      maxPixels: RAW_SENSOR_MAX_PIXELS,
      wasm: request.rawWasm,
      demosaic: request.rawDemosaic,
    });
    if (decoded.width === width && decoded.height === height) {
      return { deepPixels: decoded };
    }
    return null;
  }
  const { decodeTiffDeep, isDeepTiff } = await import('./tiffDecoder');
  if (!isDeepTiff(bytes)) return null;
  const decoded = decodeTiffDeep(bytes);
  if (decoded.width === width && decoded.height === height) {
    return {
      deepPixels: {
        format: decoded.format,
        width: decoded.width,
        height: decoded.height,
        data: decoded.data,
      },
    };
  }
  return null;
}

/**
 * TIFF has no browser decoder: the editor's own decoder (its own chunk, imported only here) gives
 * straight 8-bit RGBA with Orientation applied. At full size those exact pixels are the payload, as
 * for a plain PNG; a resized request is resampled by `createImageBitmap` from that surface.
 */
async function decodeTiffSurface(bytes: Uint8Array, width: number, height: number, preview: boolean): Promise<DecodedImagePayload> {
  const { decodeTiff } = await import('./tiffDecoder');
  const decoded = decodeTiff(bytes);
  if (decoded.width === width && decoded.height === height) {
    return { pixels: { width, height, data: decoded.data } };
  }
  const source = new ImageData(new Uint8ClampedArray(decoded.data.buffer as ArrayBuffer, decoded.data.byteOffset, decoded.data.byteLength), decoded.width, decoded.height, { colorSpace: 'srgb' });
  const bitmap = await createImageBitmap(source, {
    colorSpaceConversion: 'none', premultiplyAlpha: 'none',
    resizeWidth: width, resizeHeight: height, resizeQuality: preview ? 'low' : 'high',
  });
  return { bitmap };
}

interface FrameDecoder {
  decode(): Promise<{ image: VideoFrame }>;
  close(): void;
}
interface FrameDecoderConstructor {
  new (options: { data: Uint8Array; type: string; desiredWidth: number; desiredHeight: number; colorSpaceConversion: 'default'; preferAnimation: boolean }): FrameDecoder;
}

async function decodeScaledJpeg(bytes: Uint8Array, width: number, height: number): Promise<ImageBitmap | null> {
  const Decoder = (globalThis as { ImageDecoder?: FrameDecoderConstructor }).ImageDecoder;
  if (!Decoder) return null;

  let decoder: FrameDecoder | null = null;
  try {
    decoder = new Decoder({ data: bytes, type: 'image/jpeg', desiredWidth: width, desiredHeight: height, colorSpaceConversion: 'default', preferAnimation: false });
    const { image } = await decoder.decode();
    try {
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext('2d', { colorSpace: 'srgb', alpha: false });
      if (!context) return null;
      context.drawImage(image, 0, 0, width, height);
      return canvas.transferToImageBitmap();
    } finally { image.close(); }
  } catch {
    return null;
  } finally { decoder?.close(); }
}
