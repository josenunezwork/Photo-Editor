/** Validates the exact carrier dimensions and confines JPEG decoding to a cancellable worker. */
import { Worker } from 'node:worker_threads';
import { ImageServiceFailure } from './imageServiceFailure';

const MAX_JPEG_BYTES = 16 * 1024 * 1024;
/** The ten documented 2K canvases of 2.1 (GEMINI_2K_CANVASES) and Nano Banana 3 (GEMINI_NANO_BANANA_3_2K_CANVASES); the decoder worker keeps the same list. */
const GEMINI_2K_DECODE_SIZES: ReadonlySet<string> = new Set(['2048x2048', '1696x2528', '2528x1696', '1792x2400', '2400x1792', '1856x2304', '2304x1856', '1536x2752', '2752x1536', '3168x1344',
  '1664x2496', '2496x1664', '1752x2336', '2336x1752', '1817x2272', '2272x1817', '1530x2720', '2720x1530', '3061x1312']);
const DECODE_TIMEOUT_MS = 15_000;
const FRAME_MARKERS = new Set([0xc0, 0xc1, 0xc2]);
const OTHER_FRAMES = new Set([0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

/** Returns dimensions only after the complete single-frame JPEG profile is validated. */
export function readGeminiJpegGeometry(bytes: Uint8Array): Readonly<{ width: number; height: number }> | null {
  if (bytes.length < 8 || bytes.length > MAX_JPEG_BYTES || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) return null;
  let offset = 2, inScan = false, foundScan = false;
  let frame: Readonly<{ width: number; height: number }> | null = null;
  while (offset + 1 < bytes.length) {
    if (inScan) {
      while (offset + 1 < bytes.length && bytes[offset] !== 0xff) offset++;
      if (offset + 1 >= bytes.length) return null;
      const markerStart = offset;
      while (offset < bytes.length && bytes[offset] === 0xff) offset++;
      const marker = bytes[offset++];
      if (marker === undefined) return null;
      if (marker === 0 || marker >= 0xd0 && marker <= 0xd7) continue;
      if (marker === 0xd9) return frame && foundScan && offset === bytes.length ? frame : null;
      offset = markerStart;
      inScan = false;
      continue;
    }
    if (bytes[offset] !== 0xff) return null;
    while (offset < bytes.length && bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === undefined || marker === 0 || marker === 0xd8 || marker === 0xd9 || marker === 0xdc || marker >= 0xd0 && marker <= 0xd7 || OTHER_FRAMES.has(marker)) return null;
    if (marker === 0x01) continue;
    if (offset + 1 >= bytes.length) return null;
    const length = (bytes[offset]! << 8) | bytes[offset + 1]!;
    if (length < 2 || offset + length > bytes.length) return null;
    if (FRAME_MARKERS.has(marker)) {
      if (frame || length < 11 || bytes[offset + 2] !== 8) return null;
      const actualHeight = (bytes[offset + 3]! << 8) | bytes[offset + 4]!;
      const actualWidth = (bytes[offset + 5]! << 8) | bytes[offset + 6]!;
      const components = bytes[offset + 7]!;
      if (actualWidth < 1 || actualHeight < 1 || ![1, 3, 4].includes(components) || length !== 8 + 3 * components) return null;
      frame = Object.freeze({ width: actualWidth, height: actualHeight });
    }
    if (marker === 0xda) {
      if (!frame || length < 6) return null;
      foundScan = true;
      inScan = true;
    }
    offset += length;
  }
  return null;
}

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
