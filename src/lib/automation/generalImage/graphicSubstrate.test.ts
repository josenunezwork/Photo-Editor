import { describe, expect, it } from 'vitest';
import type { RgbaImage } from '@/lib/marketplace/types';
import { assetInkColours, sameColourSurface } from './graphicSubstrate';

const NAVY = [0x1b, 0x2a, 0x4a];
const ORANGE = [0xf2, 0x8c, 0x28];

/** Opaque logo card: white paper, a navy block (`navyShare` of the card) and an orange block. */
function logoCard(navyShare: number, alpha = false): RgbaImage {
  const width = 200, height = 100;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const x = i % width, y = Math.floor(i / width);
    const inside = x >= 10 && x < 190 && y >= 10 && y < 90;
    const t = (x - 10) / 180;
    const colour = !inside ? null : t < navyShare ? NAVY : t < navyShare + 0.2 ? ORANGE : null;
    if (colour) data.set([...colour, 255], i * 4);
    else data.set(alpha ? [0, 0, 0, 0] : [255, 255, 255, 255], i * 4);
  }
  return { width, height, data };
}

/** A woven-looking surface around `rgb`, ±6 levels of deterministic noise. */
function fabric(rgb: readonly number[], width = 300, height = 200): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  let seed = 3;
  for (let i = 0; i < width * height; i++) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    const n = Math.round((seed / 2 ** 32 - 0.5) * 12);
    data.set([rgb[0]! + n, rgb[1]! + n, rgb[2]! + n, 255].map(v => Math.max(0, Math.min(255, v))), i * 4);
  }
  return { width, height, data };
}

const region = { x: 50, y: 40, width: 200, height: 120 };

describe('assetInkColours', () => {
  it('finds the inks by area on an opaque card, ignoring the white paper', () => {
    const inks = assetInkColours(logoCard(0.6));
    expect(inks.map(i => i.hex)).toEqual(['#1b2a4a', '#f28c28']);
    expect(inks[0]!.share).toBeCloseTo(0.75, 2);
    expect(inks[1]!.share).toBeCloseTo(0.25, 2);
  });

  it('uses alpha as the ink mask when the asset is transparent', () => {
    expect(assetInkColours(logoCard(0.6, true)).map(i => i.hex)).toEqual(['#1b2a4a', '#f28c28']);
  });
});

describe('sameColourSurface', () => {
  it('refuses navy on navy (the probe backpack)', () => {
    const result = sameColourSurface(fabric([0x1c, 0x21, 0x30]), region, assetInkColours(logoCard(0.6)));
    expect(result.refused).toBe(true);
    expect(result.reason).toBe('same-colour-surface');
    expect(result.inks[0]!.clashes).toBe(true);
    expect(result.inks[0]!.deltaE).toBeLessThan(12);
  });

  it('accepts navy on kraft', () => {
    expect(sameColourSurface(fabric([0x60, 0x46, 0x32]), region, assetInkColours(logoCard(0.6))).refused).toBe(false);
  });

  it('does not refuse on a same-colour ink that covers under 15% of the graphic', () => {
    const inks = assetInkColours(logoCard(0.03));
    expect(inks[0]!.hex).toBe('#f28c28');
    const navy = inks.find(i => i.hex === '#1b2a4a')!;
    expect(navy.share).toBeLessThan(0.15);
    expect(sameColourSurface(fabric([0x1c, 0x21, 0x30]), region, inks).refused).toBe(false);
  });

  it('reads the region only, through its mask when one is given', () => {
    const image = fabric([0x60, 0x46, 0x32]);
    for (let y = 0; y < image.height; y++) for (let x = 0; x < 100; x++) image.data.set([0x1c, 0x21, 0x30, 255], (y * image.width + x) * 4);
    const inks = assetInkColours(logoCard(0.6));
    const mask = new Uint8Array(image.width * image.height);
    for (let y = 40; y < 160; y++) for (let x = 50; x < 100; x++) mask[y * image.width + x] = 1;
    expect(sameColourSurface(image, { ...region, mask }, inks).refused).toBe(true);
    expect(sameColourSurface(image, { x: 150, y: 40, width: 100, height: 120 }, inks).refused).toBe(false);
    expect(sameColourSurface(image, { x: 400, y: 0, width: 10, height: 10 }, inks).reason).toBe('empty-region');
  });
});
