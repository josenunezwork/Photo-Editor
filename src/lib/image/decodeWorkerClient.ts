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

export type ImageWorkerDecoder = (request: ImageDecodeRequest) => Promise<DecodedImageSurface | null>;

/** Reuses the decoder for sequential batch reads. A corrupt file leaves it available for the next photo. */
export function createImageDecodeSession(): { decode: ImageWorkerDecoder; dispose: () => void } {
  let worker: Worker | undefined;
  const dispose = () => {
    worker?.terminate();
    worker = undefined;
  };
  return {
    async decode(request) {
      if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function') return null;
      const active = worker ??= new Worker(new URL('./decode.worker.ts', import.meta.url), { type: 'module' });
      if (active.onmessage) throw new Error('The image decoder is busy.');
      try {
        return await new Promise<DecodedImageSurface>((resolve, reject) => {
          active.onmessage = (event: MessageEvent<DecodedImagePayload | { error: string }>) => {
            const result = event.data;
            if ('error' in result) reject(new Error(result.error));
            else if ('pixels' in result || 'bitmap' in result) resolve(unpackDecodedImageSurface(result));
            else reject(new Error('The image decoder returned no pixels.'));
          };
          active.onerror = (event) => {
            event.preventDefault();
            dispose();
            reject(new Error(event.message || 'The image decoder could not start.'));
          };
          active.postMessage(request);
        });
      } finally {
        active.onmessage = null;
        active.onerror = null;
      }
    },
    dispose,
  };
}

/** A worker owns decode and colour normalization; transferable pixels never visit a main-thread canvas. */
export async function decodeImageInWorker(request: ImageDecodeRequest): Promise<DecodedImageSurface | null> {
  const session = createImageDecodeSession();
  try {
    return await session.decode(request);
  } finally {
    session.dispose();
  }
}
