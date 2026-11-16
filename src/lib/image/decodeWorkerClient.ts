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

/** A worker owns decode and colour normalization; transferable pixels never visit a main-thread canvas. */
export async function decodeImageInWorker(request: ImageDecodeRequest): Promise<DecodedImageSurface | null> {
  if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function') return null;
  const worker = new Worker(new URL('./decode.worker.ts', import.meta.url), { type: 'module' });
  try {
    return await new Promise<DecodedImageSurface>((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<{ bitmap?: ImageBitmap; pixels?: { width: number; height: number; data: Uint8Array }; error?: string }>) => {
        const result = event.data;
        if (result.error) { reject(new Error(result.error)); return; }
        if (result.pixels) {
          const { width, height, data } = result.pixels;
          resolve({ bitmap: new ImageData(new Uint8ClampedArray(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength), width, height, { colorSpace: 'srgb' }), pixels: result.pixels });
        } else if (result.bitmap) resolve({ bitmap: result.bitmap });
        else reject(new Error('The image decoder returned no pixels.'));
      };
      worker.onerror = (event) => { event.preventDefault(); reject(new Error(event.message || 'The image decoder could not start.')); };
      worker.postMessage(request);
    });
  } finally {
    worker.terminate();
  }
}
