/** Validates the exact carrier dimensions and confines JPEG decoding to a cancellable worker. */
import { Worker } from 'node:worker_threads';

const MAX_JPEG_BYTES = 16 * 1024 * 1024;
const DECODE_TIMEOUT_MS = 15_000;
const FRAME_MARKERS = new Set([0xc0, 0xc1, 0xc2]);
const OTHER_FRAMES = new Set([0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

/** Reject any other frame geometry before the decoder can allocate pixel buffers. */
export function hasExpectedGeminiJpegGeometry(bytes: Uint8Array, width: number, height: number): boolean {
  if (bytes.length < 8 || bytes.length > MAX_JPEG_BYTES || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) return false;
  let offset = 2, foundFrame = false, inScan = false, foundScan = false;
  while (offset + 1 < bytes.length) {
    if (inScan) {
      while (offset + 1 < bytes.length && bytes[offset] !== 0xff) offset++;
      if (offset + 1 >= bytes.length) return false;
      const markerStart = offset;
      while (offset < bytes.length && bytes[offset] === 0xff) offset++;
      const marker = bytes[offset++];
      if (marker === undefined) return false;
      if (marker === 0 || marker >= 0xd0 && marker <= 0xd7) continue;
      if (marker === 0xd9) return foundFrame && foundScan && offset === bytes.length;
      offset = markerStart;
      inScan = false;
      continue;
    }
    if (bytes[offset] !== 0xff) return false;
    while (offset < bytes.length && bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === undefined || marker === 0 || marker === 0xd8 || marker === 0xd9 || marker === 0xdc || marker >= 0xd0 && marker <= 0xd7 || OTHER_FRAMES.has(marker)) return false;
    if (marker === 0x01) continue;
    if (offset + 1 >= bytes.length) return false;
    const length = (bytes[offset]! << 8) | bytes[offset + 1]!;
    if (length < 2 || offset + length > bytes.length) return false;
    if (FRAME_MARKERS.has(marker)) {
      if (foundFrame || length < 11 || bytes[offset + 2] !== 8) return false;
      const actualHeight = (bytes[offset + 3]! << 8) | bytes[offset + 4]!;
      const actualWidth = (bytes[offset + 5]! << 8) | bytes[offset + 6]!;
      const components = bytes[offset + 7]!;
      if (actualWidth !== width || actualHeight !== height || ![1, 3, 4].includes(components) || length !== 8 + 3 * components) return false;
      foundFrame = true;
    }
    if (marker === 0xda) {
      if (!foundFrame || length < 6) return false;
      foundScan = true;
      inScan = true;
    }
    offset += length;
  }
  return false;
}

export async function decodeGeminiJpeg(bytes: Uint8Array, width: number, height: number, signal: AbortSignal, imageSize: '1K' | '2K' = '1K'): Promise<Uint8Array> {
  if (signal.aborted) throw new DOMException('Request cancelled.', 'AbortError');
  if (imageSize !== '1K' && imageSize !== '2K' || imageSize === '2K' && (width !== 2528 || height !== 1696) || !hasExpectedGeminiJpegGeometry(bytes, width, height)) throw new Error('Gemini returned invalid JPEG geometry.');
  const encoded = Uint8Array.from(bytes).buffer;
  return new Promise<Uint8Array>((resolve, reject) => {
    const worker = new Worker(new URL('./geminiJpegDecodeWorker.mjs', import.meta.url), {
      workerData: { bytes: encoded, width, height, imageSize }, transferList: [encoded], env: {}, execArgv: [], argv: [],
      resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 16, stackSizeMb: 4 },
    });
    let settled = false;
    const finish = (pixels: Uint8Array | null, error: Error | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      void worker.terminate().then(() => {
        if (signal.aborted) reject(new DOMException('Request cancelled.', 'AbortError'));
        else if (error) reject(error);
        else if (pixels) resolve(pixels);
        else reject(new Error('Gemini JPEG decode failed.'));
      }, () => reject(new Error('Gemini JPEG decoder could not stop.')));
    };
    const abort = () => finish(null, new DOMException('Request cancelled.', 'AbortError'));
    const timer = setTimeout(() => finish(null, new Error('Gemini JPEG decode timed out.')), DECODE_TIMEOUT_MS);
    signal.addEventListener('abort', abort, { once: true });
    worker.once('message', (message: unknown) => {
      const data = typeof message === 'object' && message !== null && 'pixels' in message ? message.pixels : null;
      finish(data instanceof ArrayBuffer && data.byteLength === width * height * 4 ? new Uint8Array(data) : null, null);
    });
    worker.once('error', () => finish(null, new Error('Gemini JPEG decode failed.')));
    worker.once('exit', () => finish(null, new Error('Gemini JPEG decoder exited before returning pixels.')));
    if (signal.aborted) abort();
  });
}
