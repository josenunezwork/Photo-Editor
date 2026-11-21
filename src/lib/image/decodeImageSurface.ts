import type { DecodedImagePayload, ImageDecodeRequest } from './decodeWorkerClient';
import { PNG_SIGNATURE } from './encodedDimensions';
import { declaresNoColorTransform } from './srgbSource';

export async function decodeImageSurface(request: ImageDecodeRequest, content?: Uint8Array): Promise<DecodedImagePayload> {
  const { file, width, height, resized, preview } = request;
  const bytes = content ?? new Uint8Array(await file.arrayBuffer());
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
  return { bitmap: canvas.transferToImageBitmap() };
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
