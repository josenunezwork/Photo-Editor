import { describe, expect, it } from 'vitest';
import {
  CONFIDENT_SHADOW_MAX_CORE_MULTIPLE, detectAttachedObjectShadow, measureAttachedShadowConfidence,
} from './objectShadowGrounding';

type Pixel = readonly [number, number, number];
const shade = (surface: Pixel, k: number): Pixel => surface.map(v => Math.round(v * k)) as unknown as Pixel;
const wood = (x: number, y: number): Pixel => (x + 2 * y) % 9 < 4 ? [168, 120, 78] : [180, 130, 86];

function paint(width: number, height: number, inCore: (x: number, y: number) => boolean, light: (x: number, y: number) => number) {
  const data = new Uint8Array(width * height * 4);
  const core = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    const colour = inCore(x, y) ? [238, 238, 236] as Pixel : shade(wood(x, y), light(x, y));
    data.set([...colour, 255], i * 4);
    if (inCore(x, y)) core[i] = 255;
  }
  return { source: { width, height, data }, core };
}

describe('adaptive reach past 80 px', () => {
  // 640x480: the default reach is 24 px; the bound is now min(160 px, 20% of 480 = 96 px). It was 80 px.
  const W = 640, H = 480;
  const box = (x: number, y: number) => x >= 100 && x < 160 && y >= 200 && y < 280;
  const LENGTH = 120;
  /** A low-angle shadow falling right: 0.45 of the light at contact, fading to none 120 px out. */
  const lowSun = (x: number, y: number) => {
    const d = x - 159;
    if (y < 202 || y >= 278 || d < 1 || d > LENGTH) return 1;
    return 0.45 + 0.55 * (d - 1) / LENGTH;
  };

  it('follows a long low-angle shadow beyond 80 px and stops at the stated bound', () => {
    const { source, core } = paint(W, H, box, lowSun);
    const shadow = detectAttachedObjectShadow({ source, core });
    expect(shadow).not.toBeNull();
    let farthest = 0, wrong = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (!shadow!.mask[y * W + x]) continue;
      farthest = Math.max(farthest, x - 159);
      if (lowSun(x, y) >= 1) wrong++;
    }
    expect(shadow!.reach).toBeGreaterThan(80);
    expect(shadow!.reach).toBeLessThanOrEqual(96);
    expect(farthest).toBeGreaterThan(80);
    expect(wrong).toBe(0);
  });
});

describe('measureAttachedShadowConfidence', () => {
  const W = 120, H = 100;
  const object = (x: number, y: number) => x >= 45 && x < 75 && y >= 35 && y < 50;
  const cast = (x: number, y: number) => x >= 47 && x < 73 && y >= 50 && y < 58;
  const mask = (keep: (x: number, y: number) => boolean) => {
    const plane = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (keep(x, y)) plane[y * W + x] = 255;
    return plane;
  };

  it('is confident about a planted cast shadow', () => {
    const { source, core } = paint(W, H, object, (x, y) => cast(x, y) ? 0.6 : 1);
    const result = measureAttachedShadowConfidence({ source, core, shadow: mask(cast) });
    expect(result.confident).toBe(true);
    expect(result.ratio).toBeLessThan(0.7);
    expect(result.pixels).toBe(26 * 8);
  });

  it('is not confident about a mask over lit surface, a tiny mask or one far larger than the object', () => {
    const { source, core } = paint(W, H, object, (x, y) => cast(x, y) ? 0.6 : 1);
    const lit = measureAttachedShadowConfidence({ source, core, shadow: mask((x, y) => x >= 47 && x < 73 && y >= 70 && y < 78) });
    expect(lit.confident).toBe(false);
    expect(lit.ratio).toBeGreaterThan(0.9);
    const tiny = measureAttachedShadowConfidence({ source, core, shadow: mask((x, y) => x >= 50 && x < 54 && y >= 50 && y < 53) });
    expect(tiny.confident).toBe(false);
    const { source: wide } = paint(W, H, object, (x, y) => !object(x, y) && y >= 50 ? 0.6 : 1);
    const huge = measureAttachedShadowConfidence({ source: wide, core, shadow: mask((x, y) => y >= 50 && y < 99) });
    expect(huge.pixels).toBeGreaterThan(CONFIDENT_SHADOW_MAX_CORE_MULTIPLE * huge.corePixels);
    expect(huge.confident).toBe(false);
  });

  it('refuses mismatched grids', () => {
    const { source, core } = paint(W, H, object, () => 1);
    expect(measureAttachedShadowConfidence({ source, core, shadow: new Uint8Array(10) }).confident).toBe(false);
  });
});
