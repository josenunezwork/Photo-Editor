import type { DecodedImagePayload, ImageDecodeRequest } from './decodeWorkerClient';
import { PNG_SIGNATURE } from './encodedDimensions';
import { isTiffSignature } from './openableImageFile';
import { declaresNoColorTransform } from './srgbSource';

export async function decodeImageSurface(request: ImageDecodeRequest, content?: Uint8Array): Promise<DecodedImagePayload> {
  const { file, width, height, resized, preview } = request;
  const bytes = content ?? new Uint8Array(await file.arrayBuffer());
  if (isTiffSignature(bytes)) return decodeTiffSurface(bytes, width, height, preview);
  if (!preview && !resized && PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)) {
    const { canDecodePngWithoutColorConversion, decodePngPixels } = await import('./pngDecoder');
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
  if (isAvif(bytes) || isAnimatedPng(bytes)) {
    // AVIF always declares colour (nclx) and often alpha; an APNG (`acTL`) always takes this canvas path
    // (srgbSource). `transferToImageBitmap` would hand over the canvas's premultiplied backing, which a
    // straight-alpha upload shows darkened at partial alpha; `getImageData` returns the straight values.
    // Other formats keep their existing path unchanged.
    const { data } = context.getImageData(0, 0, width, height);
    return { pixels: { width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) } };
  }
  return { bitmap: canvas.transferToImageBitmap() };
}

/** ISO-BMFF `ftyp` whose major or compatible brands name AVIF (`avif` still, `avis` sequence). */
export function isAvif(bytes: Uint8Array): boolean {
  if (bytes.length < 16 || String.fromCharCode(bytes[4]!, bytes[5]!, bytes[6]!, bytes[7]!) !== 'ftyp') return false;
  const boxSize = Math.min(bytes.length, ((bytes[0]! << 24) | (bytes[1]! << 16) | (bytes[2]! << 8) | bytes[3]!) >>> 0, 256);
  for (let at = 8; at + 4 <= boxSize; at += at === 8 ? 8 : 4) {
    const brand = String.fromCharCode(bytes[at]!, bytes[at + 1]!, bytes[at + 2]!, bytes[at + 3]!);
    if (brand === 'avif' || brand === 'avis') return true;
  }
  return false;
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
