export interface DecodedImageSurface {
  bitmap: TexImageSource;
  pixels?: { width: number; height: number; data: Uint8Array };
}

export interface ImageDecodeRequest {
  file: File;
  width: number;
  height: number;
  resized: boolean;
  preview: boolean;
}

export type DecodedImagePayload =
  | { pixels: NonNullable<DecodedImageSurface['pixels']> }
  | { bitmap: ImageBitmap };

export function unpackDecodedImageSurface(payload: DecodedImagePayload): DecodedImageSurface {
  if ('bitmap' in payload) return payload;
  const { width, height, data } = payload.pixels;
  return {
    bitmap: new ImageData(new Uint8ClampedArray(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength), width, height, { colorSpace: 'srgb' }),
    pixels: payload.pixels,
  };
}

/** A worker owns decode and colour normalization; transferable pixels never visit a main-thread canvas. */
export async function decodeImageInWorker(request: ImageDecodeRequest): Promise<DecodedImageSurface | null> {
  if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function') return null;
  const worker = new Worker(new URL('./decode.worker.ts', import.meta.url), { type: 'module' });
  try {
    return await new Promise<DecodedImageSurface>((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<DecodedImagePayload | { error: string }>) => {
        const result = event.data;
        if ('error' in result) reject(new Error(result.error));
        else if ('pixels' in result || 'bitmap' in result) resolve(unpackDecodedImageSurface(result));
        else reject(new Error('The image decoder returned no pixels.'));
      };
      worker.onerror = (event) => { event.preventDefault(); reject(new Error(event.message || 'The image decoder could not start.')); };
      worker.postMessage(request);
    });
  } finally {
    worker.terminate();
  }
}
