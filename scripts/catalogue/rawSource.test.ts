import { PNG } from 'pngjs';
import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import { decodeSource } from '../marketplaceBatch/decode';
import { decodeSourceSrgbOrRaw } from './rawSource';

const W = 37, H = 23;

function raster(alpha: boolean): Buffer {
  const data = Buffer.alloc(W * H * 4);
  for (let i = 0; i < W * H; i++) data.set([(i * 7) & 255, (i * 13) & 255, (i * 29) & 255, alpha ? (i * 3) & 255 : 255], i * 4);
  return data;
}

function png(alpha: boolean, colorType: 0 | 2 | 6): Uint8Array {
  const image = new PNG({ width: W, height: H });
  image.data = raster(alpha);
  return new Uint8Array(PNG.sync.write(image, { colorType }));
}

function jpegWithOrientation(orientation: number): Uint8Array {
  const base = new Uint8Array(jpeg.encode({ width: W, height: H, data: raster(false) }, 90).data);
  const tiff = [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0];
  const payload = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  const length = payload.length + 2;
  return new Uint8Array([...base.subarray(0, 2), 0xff, 0xe1, length >> 8, length & 255, ...payload, ...base.subarray(2)]);
}

describe('decodeSourceSrgbOrRaw on PNG and JPEG', () => {
  // Review, proof-sheet and --hero moved from decodeSource to this reader: what decoded before must decode identically.
  const cases: [string, Uint8Array][] = [
    ['PNG with alpha', png(true, 6)],
    ['RGB PNG', png(false, 2)],
    ['grey PNG', png(false, 0)],
    ...[1, 2, 3, 4, 5, 6, 7, 8].map(orientation => [`JPEG orientation ${orientation}`, jpegWithOrientation(orientation)] as [string, Uint8Array]),
  ];
  it.each(cases)('%s keeps the size, orientation, alpha and pixels decodeSource gives, without a browser', async (_name, bytes) => {
    const before = decodeSource(bytes);
    expect(before.ok).toBe(true);
    const after = await decodeSourceSrgbOrRaw(bytes, () => { throw new Error('browser decoder requested'); });
    expect(after.ok).toBe(true);
    if (!before.ok || !after.ok) return;
    const { rgba: beforeRgba, ...beforeFacts } = before.source;
    const { rgba: afterRgba, ...afterFacts } = after.source;
    expect(afterFacts).toEqual(beforeFacts);
    expect(Buffer.compare(Buffer.from(afterRgba), Buffer.from(beforeRgba))).toBe(0);
  });
});
