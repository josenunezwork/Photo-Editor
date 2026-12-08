import { probeImageDimensionsFast } from './fastHeaderProbe';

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

/**
 * A decode worker that died without an error event (out of memory, killed by the
 * browser) never answers. This error settles that wait so the open's busy state
 * clears; the next decode starts a fresh worker, so trying again can succeed.
 */
export class ImageDecodeStalledError extends Error {
  readonly retryable = true;
  constructor(readonly fileName: string, readonly waitedMs: number) {
    super(`Opening ${fileName} stopped responding.`);
    this.name = 'ImageDecodeStalledError';
  }
}

/**
 * Silence allowed before a decode counts as stalled. Measured 2026-12-07 on an
 * Apple-silicon Mac: a 100 MP PNG or 85 MB JPEG decodes in the worker in under
 * 1 s, so 30 s + 1 s per source megapixel (130 s at 100 MP) leaves two orders of
 * magnitude for a slow machine. Scale on the SOURCE size, never the target: a
 * preview asks for a small target but the worker still decodes every pixel.
 */
export const DECODE_STALL_BASE_MS = 30_000;
export const DECODE_STALL_PER_MEGAPIXEL_MS = 1_000;
const DECODE_STALL_MAX_MS = 10 * 60_000;
/** Without a readable header, a byte count stands in: 0.25 bytes per pixel over-reads every common photo format. */
const ESTIMATED_BYTES_PER_PIXEL = 0.25;

export function decodeStallTimeoutMs(sourceMegapixels: number): number {
  return Math.min(DECODE_STALL_MAX_MS, DECODE_STALL_BASE_MS + Math.ceil(Math.max(0, sourceMegapixels)) * DECODE_STALL_PER_MEGAPIXEL_MS);
}

async function sourceMegapixels(request: ImageDecodeRequest): Promise<number> {
  const target = (request.width * request.height) / 1e6;
  const probed = await probeImageDimensionsFast(request.file);
  if (probed) return Math.max(target, (probed.width * probed.height) / 1e6);
  return Math.max(target, request.file.size / ESTIMATED_BYTES_PER_PIXEL / 1e6);
}

/** Reuses the decoder for sequential batch reads. A corrupt file leaves it available for the next photo; a dead, silent or garbled worker is replaced on the next decode. */
export function createImageDecodeSession(): { decode: ImageWorkerDecoder; dispose: () => void } {
  let worker: Worker | undefined;
  const dispose = () => {
    worker?.terminate();
    worker = undefined;
  };
  return {
    async decode(request) {
      if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function') return null;
      const stallMs = decodeStallTimeoutMs(await sourceMegapixels(request));
      const active = worker ??= new Worker(new URL('./decode.worker.ts', import.meta.url), { type: 'module' });
      if (active.onmessage) throw new Error('The image decoder is busy.');
      let watchdog: ReturnType<typeof setTimeout> | undefined;
      try {
        return await new Promise<DecodedImageSurface>((resolve, reject) => {
          const fail = (error: Error) => {
            // Terminated, not reused: a silent or garbled worker may still be holding the last file.
            dispose();
            reject(error);
          };
          const arm = () => {
            clearTimeout(watchdog);
            watchdog = setTimeout(() => fail(new ImageDecodeStalledError(request.file.name, stallMs)), stallMs);
          };
          active.onmessage = (event: MessageEvent<DecodedImagePayload | { error: string }>) => {
            arm();
            const result = event.data;
            if ('error' in result) reject(new Error(result.error));
            else if ('pixels' in result || 'bitmap' in result) resolve(unpackDecodedImageSurface(result));
            else reject(new Error('The image decoder returned no pixels.'));
          };
          active.onmessageerror = () => fail(new Error('The image decoder reply could not be read.'));
          active.onerror = (event) => {
            event.preventDefault();
            fail(new Error(event.message || 'The image decoder could not start.'));
          };
          arm();
          active.postMessage(request);
        });
      } finally {
        clearTimeout(watchdog);
        active.onmessage = null;
        active.onmessageerror = null;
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
