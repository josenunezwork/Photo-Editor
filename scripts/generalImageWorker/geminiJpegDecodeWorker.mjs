// The parent admits the encoded dimensions before starting this fixed decoder.
import { parentPort, workerData } from 'node:worker_threads';
import jpeg from 'jpeg-js';

try {
  const { bytes, width, height, imageSize } = workerData;
  if (!(bytes instanceof ArrayBuffer) || !Number.isSafeInteger(width) || !Number.isSafeInteger(height)) throw new Error('Invalid image data.');
  const twoK = imageSize === '2K';
  if (imageSize !== '1K' && !twoK || twoK && (width !== 2528 || height !== 1696)) throw new Error('Invalid decoder profile.');
  const decoded = jpeg.decode(new Uint8Array(bytes), { useTArray: true, formatAsRGBA: true, tolerantDecoding: false, maxResolutionInMP: twoK ? 4.3 : 2, maxMemoryUsageInMB: twoK ? 128 : 64 });
  if (decoded.width !== width || decoded.height !== height || decoded.data.length !== width * height * 4) throw new Error('Invalid decoded geometry.');
  const pixels = Uint8Array.from(decoded.data).buffer;
  parentPort.postMessage({ pixels }, [pixels]);
} catch {
  parentPort.postMessage({ failed: true });
}
