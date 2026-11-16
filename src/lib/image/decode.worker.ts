import type { ImageDecodeRequest } from './decodeWorkerClient';
import { PNG_SIGNATURE } from './encodedDimensions';
import { declaresNoColorTransform } from './srgbSource';

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<ImageDecodeRequest>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
};

scope.onmessage = (event) => {
  void decode(event.data).catch((error: unknown) => {
    scope.postMessage({ error: error instanceof Error ? error.message : 'The image could not be decoded.' });
  });
};

async function decode(request: ImageDecodeRequest): Promise<void> {
  const { file, width, height, resized, preview } = request;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!preview && !resized && PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)) {
    const { canDecodePngWithoutColorConversion, decodePngPixels } = await import('./pngDecoder');
    if (canDecodePngWithoutColorConversion(bytes)) {
      const pixels = await decodePngPixels(bytes);
      scope.postMessage({ pixels }, [pixels.data.buffer as ArrayBuffer]);
      return;
    }
  }
  if (preview && bytes[0] === 0xff && bytes[1] === 0xd8) {
    const bitmap = await decodeScaledJpeg(bytes, width, height);
    if (bitmap) { scope.postMessage({ bitmap }, [bitmap]); return; }
  }
  const bitmap = await createImageBitmap(file, {
    colorSpaceConversion: 'default', imageOrientation: 'from-image', premultiplyAlpha: 'none',
    ...((resized || preview) ? { resizeWidth: width, resizeHeight: height, resizeQuality: preview ? 'low' as const : 'high' as const } : {}),
  });
  if (declaresNoColorTransform(bytes)) {
    scope.postMessage({ bitmap }, [bitmap]);
    return;
  }
  // Tagged sources use the same explicit sRGB destination as the import fallback.
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { colorSpace: 'srgb', alpha: true });
  if (!context) { bitmap.close(); throw new Error('An sRGB decode surface is unavailable in this browser.'); }
  try { context.drawImage(bitmap, 0, 0, width, height); } finally { bitmap.close(); }
  const normalized = canvas.transferToImageBitmap();
  scope.postMessage({ bitmap: normalized }, [normalized]);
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
