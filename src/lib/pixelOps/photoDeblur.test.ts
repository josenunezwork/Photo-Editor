import { describe, expect, it } from 'vitest';
import { blurFitsSharpness, edgeWidths, fitBlur, isBlurSlight } from '@/lib/photoBlurReading';
import { photoDeblurHalo, type PhotoBlur } from '@/lib/photoBlurShape';
import { photoDeblur } from './photoDeblur';
import type { RgbaImage } from './rgbaImage';

const SIZE = 144, NOISE = Array.from({ length: 34 }, () => '1').join(',');

/** Round and straight shapes with edges in every direction, smeared by `blur` in linear light the slow, obvious way. */
function shapes(blur: PhotoBlur | null): RgbaImage {
  const fine = 4, tone = (x: number, y: number) => {
    const u = ((x % 48) + 48) % 48 - 24, v = ((y % 48) + 48) % 48 - 24;
    return Math.hypot(u, v) < 15 ? 0.5 : Math.abs(u + v) < 4 ? 0.02 : 0.12;
  };
  const points: [number, number][] = [];
  if (!blur) points.push([0, 0]);
  else if (blur.kind === 'disk') { for (let a = -8; a <= 8; a += 2) for (let b = -8; b <= 8; b += 2) if (a * a + b * b <= 64) points.push([a / 8 * blur.radius, b / 8 * blur.radius]); }
  else for (let a = -8; a <= 8; a += 1) points.push([a / 16 * blur.length * Math.cos(blur.degrees * Math.PI / 180), a / 16 * blur.length * Math.sin(blur.degrees * Math.PI / 180)]);
  const data = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let i = 0; i < SIZE * SIZE; i += 1) {
    let sum = 0;
    for (const [dx, dy] of points) for (let a = 0; a < fine; a += 2) for (let b = 0; b < fine; b += 2) sum += tone(i % SIZE + (a + 0.5) / fine + dx, Math.floor(i / SIZE) + (b + 0.5) / fine + dy);
    const light = sum / points.length / 4;
    data.fill(255 * (1.055 * light ** (1 / 2.4) - 0.055), i * 4, i * 4 + 3); data[i * 4 + 3] = 255;
  }
  return { width: SIZE, height: SIZE, data };
}
const distance = (a: RgbaImage, b: RgbaImage) => {
  let sum = 0, n = 0;
  for (let y = 16; y < SIZE - 16; y += 1) for (let x = 16; x < SIZE - 16; x += 1) { sum += (a.data[(y * SIZE + x) * 4]! - b.data[(y * SIZE + x) * 4]!) ** 2; n += 1; }
  return Math.sqrt(sum / n);
};
const furthest = (a: Uint8ClampedArray, b: Uint8ClampedArray) => a.reduce((most, value, i) => Math.max(most, Math.abs(value - b[i]!)), 0);

describe('undoing a blur', () => {
  const blurs: readonly PhotoBlur[] = [{ kind: 'disk', radius: 2 }, { kind: 'smear', length: 8, degrees: 30 }];

  it.each(blurs)('reads $kind from the photo and brings its detail back', (blur) => {
    const sharp = shapes(null), soft = shapes(blur), read = fitBlur(edgeWidths([soft]));
    expect(fitBlur(edgeWidths([sharp]))).toBeNull();
    expect(read?.kind).toBe(blur.kind);
    if (read?.kind === 'smear' && blur.kind === 'smear') expect(Math.abs(read.degrees - blur.degrees)).toBeLessThanOrEqual(10);
    expect(distance(photoDeblur(soft, { blur: read!, amount: 1, noise: NOISE }), sharp)).toBeLessThan(0.75 * distance(soft, sharp));
  });

  it('gives a band the same pixels as the whole photo, and the plain loop the same as SIMD', () => {
    for (const blur of blurs) {
      const soft = shapes(blur), options = { blur, amount: 1, noise: NOISE }, whole = photoDeblur(soft, options), halo = Math.min(56, photoDeblurHalo(blur));
      const rows = (from: number, to: number) => ({ width: SIZE, height: to - from, data: soft.data.slice(from * SIZE * 4, to * SIZE * 4) });
      const band = photoDeblur(rows(62 - halo, 82 + halo), options).data.slice(halo * SIZE * 4, (halo + 20) * SIZE * 4);
      expect(furthest(band, whole.data.slice(62 * SIZE * 4, 82 * SIZE * 4))).toBeLessThanOrEqual(1);
      expect(furthest(photoDeblur(soft, options, true).data, whole.data)).toBeLessThanOrEqual(1);
    }
  });

  it('leaves a strongly blurred photo to the usual sharpening, because undoing that much draws rims', () => {
    const slight = (blur: PhotoBlur) => isBlurSlight(fitBlur(edgeWidths([shapes(blur)]))!);
    expect([{ kind: 'disk', radius: 1.5 } as const, { kind: 'smear', length: 5, degrees: 30 } as const].map(slight)).toEqual([true, true]);
    expect([{ kind: 'disk', radius: 3 } as const, { kind: 'smear', length: 10, degrees: 30 } as const].map(slight)).toEqual([false, false]);
  });

  it('does not believe in a blur that one crisp edge contradicts', () => {
    expect(blurFitsSharpness({ kind: 'disk', radius: 2.2 }, 0.52)).toBe(false);
    expect(blurFitsSharpness({ kind: 'disk', radius: 1.5 }, 0.38)).toBe(true);
  });

  it('leaves hidden pixels and transparency as they were', () => {
    const soft = shapes(blurs[0]!), data = soft.data.slice();
    for (let i = 0; i < 40; i += 1) { data[i * 4 + 3] = 0; data[4000 + i * 4 + 3] = 90; }
    const out = photoDeblur({ ...soft, data }, { blur: blurs[0]!, amount: 1, noise: NOISE }).data;
    expect(out.slice(0, 160)).toEqual(data.slice(0, 160));
    expect(out[4003]).toBe(90);
  });
});
