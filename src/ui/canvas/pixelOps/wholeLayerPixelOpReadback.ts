import type { ReadbackPixels } from '@/engine/Compositor';

/** Every channel and dimension must round-trip before a raster mutation is published. */
export function wholeLayerPixelOpReadbackMatches(expected: ReadbackPixels, actual: ReadbackPixels | null): boolean {
  if (!actual || actual.width !== expected.width || actual.height !== expected.height
    || actual.data.length !== expected.data.length) {
    return false;
  }
  const byteLength = expected.data.byteLength;
  if ((expected.data.byteOffset & 3) === 0 && (actual.data.byteOffset & 3) === 0 && byteLength >= 4) {
    const wordCount = byteLength >>> 2;
    const expectedWords = new Uint32Array(expected.data.buffer, expected.data.byteOffset, wordCount);
    const actualWords = new Uint32Array(actual.data.buffer, actual.data.byteOffset, wordCount);
    for (let index = 0; index < wordCount; index += 1) {
      if (actualWords[index] !== expectedWords[index]) return false;
    }
    for (let index = wordCount << 2; index < byteLength; index += 1) {
      if (actual.data[index] !== expected.data[index]) return false;
    }
    return true;
  }
  for (let index = 0; index < byteLength; index += 1) {
    if (actual.data[index] !== expected.data[index]) return false;
  }
  return true;
}
