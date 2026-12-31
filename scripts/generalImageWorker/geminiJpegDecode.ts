/** Validates the exact carrier dimensions and confines JPEG decoding to a cancellable worker. */
import { Worker } from 'node:worker_threads';
import { readGeminiJpegGeometry } from './geminiJpegGeometry';
import { ImageServiceFailure } from './imageServiceFailure';

/** The ten documented 2K canvases of 2.1 (GEMINI_2K_CANVASES) and Nano Banana 3 (GEMINI_NANO_BANANA_3_2K_CANVASES); the decoder worker keeps the same list. */
const GEMINI_2K_DECODE_SIZES: ReadonlySet<string> = new Set(['2048x2048', '1696x2528', '2528x1696', '1792x2400', '2400x1792', '1856x2304', '2304x1856', '1536x2752', '2752x1536', '3168x1344',
  '1664x2496', '2496x1664', '1752x2336', '2336x1752', '1817x2272', '2272x1817', '1530x2720', '2720x1530', '3061x1312']);
const DECODE_TIMEOUT_MS = 15_000;

/** Exact expected dimensions remain mandatory before any decoder allocation. */
export function hasExpectedGeminiJpegGeometry(bytes: Uint8Array, width: number, height: number): boolean {
  const frame = readGeminiJpegGeometry(bytes);
  return frame !== null && frame.width === width && frame.height === height;
}

/** Only an explicit codec refusal with established worker cleanup is conclusive. */
export class GeminiJpegDecodeFailure extends Error {
  constructor() { super('Gemini JPEG decode failed.'); this.name = 'GeminiJpegDecodeFailure'; }
}

export async function decodeGeminiJpeg(bytes: Uint8Array, width: number, height: number, signal: AbortSignal, imageSize: '1K' | '2K' = '1K'): Promise<Uint8Array> {
  if (signal.aborted) throw new DOMException('Request cancelled.', 'AbortError');
  if (imageSize !== '1K' && imageSize !== '2K' || imageSize === '2K' && !GEMINI_2K_DECODE_SIZES.has(`${String(width)}x${String(height)}`) || !hasExpectedGeminiJpegGeometry(bytes, width, height)) throw new Error('Gemini returned invalid JPEG geometry.');
  const encoded = Uint8Array.from(bytes).buffer;
  return new Promise<Uint8Array>((resolve, reject) => {
    // Decoding starts after the provider response arrives; local failures cannot erase dispatch certainty.
    const localFailure = (message: string) => new ImageServiceFailure('unknown', 'sent', message);
    let worker: Worker;
    try {
      worker = new Worker(new URL('./geminiJpegDecodeWorker.mjs', import.meta.url), {
        workerData: { bytes: encoded, width, height, imageSize }, transferList: [encoded], env: {}, execArgv: [], argv: [],
        resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 16, stackSizeMb: 4 },
      });
    } catch {
      reject(signal.aborted ? new DOMException('Request cancelled.', 'AbortError') : localFailure('Gemini JPEG decoder could not start.'));
      return;
    }
    let settled = false;
    const finish = (pixels: Uint8Array | null, error: Error | null, refused = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      void worker.terminate().then(() => {
        if (signal.aborted) reject(new DOMException('Request cancelled.', 'AbortError'));
        else if (error) reject(error);
        else if (pixels) resolve(pixels);
        else reject(refused ? new GeminiJpegDecodeFailure() : localFailure('Gemini JPEG decode failed.'));
      }, () => reject(localFailure('Gemini JPEG decoder could not stop.')));
    };
    const abort = () => finish(null, new DOMException('Request cancelled.', 'AbortError'));
    const timer = setTimeout(() => finish(null, localFailure('Gemini JPEG decode timed out.')), DECODE_TIMEOUT_MS);
    signal.addEventListener('abort', abort, { once: true });
    worker.once('message', (message: unknown) => {
      const data = typeof message === 'object' && message !== null && 'pixels' in message ? message.pixels : null;
      const refused = typeof message === 'object' && message !== null && Object.keys(message).length === 1 && 'failed' in message && message.failed === true;
      finish(data instanceof ArrayBuffer && data.byteLength === width * height * 4 ? new Uint8Array(data) : null, null, refused);
    });
    worker.once('error', () => finish(null, localFailure('Gemini JPEG decode failed.')));
    worker.once('exit', () => finish(null, localFailure('Gemini JPEG decoder exited before returning pixels.')));
    if (signal.aborted) abort();
  });
}
