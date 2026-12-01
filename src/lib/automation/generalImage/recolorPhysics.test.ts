import { describe, expect, it } from 'vitest';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { Rgb, RgbCrop } from './layerProgramTypes';
import { recolorDiffuseSurface } from './recolorPhysics';
import type { RecolorFinish } from './targetColorResolver';

const width = 128;
const height = 96;
const roi = { x: 0, y: 0, width, height };
const alpha = new Uint8Array(width * height).fill(255);

function image(pixel: (x: number, y: number) => Rgb): RgbCrop {
  const data = new Uint8Array(alpha.length * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([...pixel(x, y), 255], (y * width + x) * 4);
  return { width, height, roi, data };
}

const recolor = (source: RgbCrop, target: Rgb, finish: RecolorFinish = 'preserve') =>
  recolorDiffuseSurface(source, alpha, { target, finish, strength: 1, protectHardware: false });

describe('diffuse paint transfer', () => {
  it('rolls off a light blue along one linear RGB ray and keeps the median swatch', () => {
    const source = image(x => {
      const c = 70 + Math.round(135 * x / 127);
      return [c, c, c];
    });
    const target = [190, 210, 245] as const;
    const result = recolor(source, target);
    const ratio = SRGB8_TO_LINEAR[190]! / SRGB8_TO_LINEAR[245]!;
    for (let x = 4; x < 128; x += 5) {
      const i = (48 * width + x) * 4;
      const actual = SRGB8_TO_LINEAR[result.data[i]!]! / SRGB8_TO_LINEAR[result.data[i + 2]!]!;
      expect(actual).toBeCloseTo(ratio, 1);
    }
    expect(result.data.slice((48 * width + 64) * 4, (48 * width + 64) * 4 + 3)).toEqual(Uint8Array.from(target));
    expect(result.data[(48 * width + 126) * 4 + 2]).toBeGreaterThan(result.data[(48 * width + 22) * 4 + 2]!);
  });

  it('bounds block noise on a dark-to-light lift', () => {
    const source = image((x, y) => {
      const c = (Math.floor(x / 8) + Math.floor(y / 8)) % 2 ? 9 : 7;
      return [c, c, c];
    });
    const result = recolor(source, [235, 222, 195]);
    const delta = Math.abs(result.data[(48 * width + 12) * 4]! - result.data[(48 * width + 20) * 4]!);
    expect(delta).toBeLessThanOrEqual(3);
    expect(result.data[(48 * width + 12) * 4]).toBeGreaterThan(220);
  });

  it('keeps a neutral reflection above dark paint and attenuates it for matte', () => {
    const source = image(x => {
      const gloss = 0.5 * Math.exp(-((x - 59) ** 2) / 18);
      return [0.28, 0.07, 0.025].map(c => encodeLinear(c + gloss)) as unknown as Rgb;
    });
    const out = recolor(source, [34, 46, 80]);
    const matte = recolor(source, [34, 46, 80], 'matte');
    const glint = (48 * width + 59) * 4;
    const diffuse = (48 * width + 28) * 4;
    expect(out.data[glint]).toBeGreaterThan(out.data[diffuse]! + 60);
    expect(out.data[glint]).toBeGreaterThan(matte.data[glint]! + 45);
    expect(out.data.slice(diffuse, diffuse + 3)).toEqual(Uint8Array.from([34, 46, 80]));
  });
});
