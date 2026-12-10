// The parent admits the encoded dimensions before starting this fixed decoder.
import { parentPort, workerData } from 'node:worker_threads';
import jpeg from 'jpeg-js';

// The ten documented 2K canvases of 2.1 and of Nano Banana 3 (GEMINI_2K_CANVASES and GEMINI_NANO_BANANA_3_2K_CANVASES in
// geminiImageService.ts); the largest is 2400x1792 = 4.3008 MP.
const TWO_K_SIZES = new Set(['2048x2048', '1696x2528', '2528x1696', '1792x2400', '2400x1792', '1856x2304', '2304x1856', '1536x2752', '2752x1536', '3168x1344',
  '1664x2496', '2496x1664', '1752x2336', '2336x1752', '1817x2272', '2272x1817', '1530x2720', '2720x1530', '3061x1312']);

try {
  const { bytes, width, height, imageSize } = workerData;
  if (!(bytes instanceof ArrayBuffer) || !Number.isSafeInteger(width) || !Number.isSafeInteger(height)) throw new Error('Invalid image data.');
  const twoK = imageSize === '2K';
  if (imageSize !== '1K' && !twoK || twoK && !TWO_K_SIZES.has(`${width}x${height}`)) throw new Error('Invalid decoder profile.');
  const decoded = jpeg.decode(new Uint8Array(bytes), { useTArray: true, formatAsRGBA: true, tolerantDecoding: false, maxResolutionInMP: twoK ? 4.31 : 2, maxMemoryUsageInMB: twoK ? 128 : 64 });
  if (decoded.width !== width || decoded.height !== height || decoded.data.length !== width * height * 4) throw new Error('Invalid decoded geometry.');
  const pixels = Uint8Array.from(decoded.data).buffer;
  parentPort.postMessage({ pixels }, [pixels]);
} catch {
  parentPort.postMessage({ failed: true });
}
