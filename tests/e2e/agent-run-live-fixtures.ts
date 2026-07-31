import { PNG } from 'pngjs';

export type RgbaPng = Readonly<{
  data: Uint8Array;
  height: number;
  width: number;
}>;

const PNG_DATA_URL_PREFIX = 'data:image/png;base64,';

/** Decodes an in-memory reviewed PNG without persisting its bytes. */
export function decodePngDataUrl(dataUrl: string): RgbaPng {
  if (!dataUrl.startsWith(PNG_DATA_URL_PREFIX)) {
    throw new Error('A PNG data URL is required.');
  }
  const image = PNG.sync.read(Buffer.from(dataUrl.slice(PNG_DATA_URL_PREFIX.length), 'base64'));
  return Object.freeze({
    data: new Uint8Array(image.data),
    height: image.height,
    width: image.width,
  });
}

/** A fixed asymmetric opaque source generated in memory, never read from disk. */
export function liveAgentFixtureDataUrl(): string {
  const image = new PNG({ width: 64, height: 48 });
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const offset = (y * image.width + x) * 4;
      image.data[offset] = (x * 17 + y * 3 + (x < 19 ? 71 : 0)) % 256;
      image.data[offset + 1] = (x * 5 + y * 13 + (y < 11 ? 109 : 0)) % 256;
      image.data[offset + 2] = (x * 11 + y * 7 + (x > y ? 43 : 0)) % 256;
      image.data[offset + 3] = 255;
    }
  }
  return 'data:image/png;base64,' + PNG.sync.write(image).toString('base64');
}

export function horizontallyMirroredRgba(input: Uint8Array, width: number, height: number): Uint8Array {
  const output = new Uint8Array(input.length);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const source = (y * width + x) * 4;
    const target = (y * width + (width - x - 1)) * 4;
    output.set(input.subarray(source, source + 4), target);
  }
  return output;
}

export function rgbaDelta(actual: Uint8Array, expected: Uint8Array): { maxDelta: number; mismatchRatio: number } {
  if (actual.length !== expected.length || actual.length % 4 !== 0) throw new Error('Comparable RGBA buffers are required.');
  let maxDelta = 0;
  let mismatches = 0;
  for (let offset = 0; offset < actual.length; offset += 4) {
    const delta = Math.max(...[0, 1, 2, 3].map(channel => Math.abs(actual[offset + channel]! - expected[offset + channel]!)));
    maxDelta = Math.max(maxDelta, delta);
    if (delta > 2) mismatches += 1;
  }
  return { maxDelta, mismatchRatio: mismatches / (actual.length / 4) };
}
