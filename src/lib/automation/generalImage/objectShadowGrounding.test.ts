import { describe, expect, it } from 'vitest';
import { detectAttachedObjectShadow } from './objectShadowGrounding';

const W = 120, H = 100;
const OBJECT = { left: 45, top: 35, right: 75, bottom: 65 };
const inObject = (x: number, y: number) => x >= OBJECT.left && x < OBJECT.right && y >= OBJECT.top && y < OBJECT.bottom;
/** Chebyshev distance from the object box. */
const gap = (x: number, y: number) => Math.max(OBJECT.left - x, x - OBJECT.right + 1, OBJECT.top - y, y - OBJECT.bottom + 1, 0);

type Pixel = readonly [number, number, number];

function scene(paint: (x: number, y: number, surface: Pixel) => Pixel) {
  const data = new Uint8Array(W * H * 4);
  const core = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      // Warm wood grain surface.
      const surface: Pixel = (x + 2 * y) % 9 < 4 ? [168, 120, 78] : [180, 130, 86];
      const colour = inObject(x, y) ? [238, 238, 236] as Pixel : paint(x, y, surface);
      data.set([...colour, 255], i * 4);
      if (inObject(x, y)) core[i] = 255;
    }
  }
  return { source: { width: W, height: H, data }, core };
}

const shade = (surface: Pixel, k: number): Pixel => surface.map(v => Math.round(v * k)) as unknown as Pixel;
/** A soft ambient shadow on every side: 0.55 of the surface at contact, fading to none 9 px out. */
const softShadow = (x: number, y: number) => {
  const d = gap(x, y);
  return d >= 1 && d <= 9 ? 0.55 + 0.45 * (d - 1) / 9 : 1;
};

describe('detectAttachedObjectShadow', () => {
  it('attaches a soft shadow on every side of the object', () => {
    const { source, core } = scene((x, y, surface) => shade(surface, softShadow(x, y)));
    const shadow = detectAttachedObjectShadow({ source, core });
    expect(shadow).not.toBeNull();
    let truth = 0, found = 0, outside = 0;
    const sides = new Set<string>();
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const dark = softShadow(x, y) <= 0.85;
        if (dark) truth++;
        if (shadow!.mask[i]) {
          if (dark) found++;
          if (gap(x, y) > 10 || core[i]) outside++;
          if (gap(x, y) <= 2) sides.add(x < OBJECT.left ? 'left' : x >= OBJECT.right ? 'right' : y < OBJECT.top ? 'top' : 'bottom');
        }
      }
    }
    expect(found / truth).toBeGreaterThanOrEqual(0.8);
    expect(outside).toBe(0);
    expect(sides).toEqual(new Set(['left', 'right', 'top', 'bottom']));
    expect(shadow!.pixels).toBeGreaterThan(0);
  });

  it('attaches a one-sided diagonal cast shadow', () => {
    // Light from the top left: the shadow falls below and to the right.
    const k = (x: number, y: number) => {
      const dx = x - OBJECT.right + 1, dy = y - OBJECT.bottom + 1;
      const d = Math.max(dx, dy);
      if (x < OBJECT.left + 4 || y < OBJECT.top + 4 || d < 1 || d > 12) return 1;
      return 0.5 + 0.5 * (d - 1) / 12;
    };
    const { source, core } = scene((x, y, surface) => shade(surface, k(x, y)));
    const shadow = detectAttachedObjectShadow({ source, core });
    expect(shadow).not.toBeNull();
    let found = 0, wrong = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (!shadow!.mask[y * W + x]) continue;
      if (k(x, y) < 1) found++; else wrong++;
    }
    expect(found).toBeGreaterThan(100);
    expect(wrong).toBeLessThanOrEqual(found * 0.05);
  });

  it('does not take a dark product touching the object for its shadow', () => {
    // A hard-edged dark leather strap touching the object's right side.
    const strap = (x: number, y: number) => x >= OBJECT.right && x < OBJECT.right + 14 && y >= 40 && y < 60;
    const { source, core } = scene((x, y, surface) => strap(x, y) ? [58, 40, 30] : surface);
    const shadow = detectAttachedObjectShadow({ source, core });
    if (shadow) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (strap(x, y)) expect(shadow.mask[y * W + x]).toBe(0);
  });

  it('does not take a neutral dark product with the surface chromaticity for its shadow', () => {
    // Same hue as the wood, uniformly dark, hard-edged: a product, not a shadow.
    const box = (x: number, y: number) => x >= OBJECT.right && x < OBJECT.right + 14 && y >= 40 && y < 60;
    const { source, core } = scene((x, y, surface) => box(x, y) ? shade(surface, 0.4) : surface);
    const shadow = detectAttachedObjectShadow({ source, core });
    if (shadow) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (box(x, y)) expect(shadow.mask[y * W + x]).toBe(0);
  });

  it('keeps a soft shadow out of a protected neighbour and inside the bound', () => {
    const { source, core } = scene((x, y, surface) => shade(surface, softShadow(x, y)));
    const protectedMask = new Uint8Array(W * H);
    const bound = new Uint8Array(W * H).fill(255);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (x >= OBJECT.right) protectedMask[y * W + x] = 255;
      if (y >= OBJECT.bottom + 3) bound[y * W + x] = 0;
    }
    const shadow = detectAttachedObjectShadow({ source, core, protectedMask, bound });
    expect(shadow).not.toBeNull();
    for (let i = 0; i < W * H; i++) {
      if (protectedMask[i]) expect(shadow!.mask[i]).toBe(0);
      if (!bound[i]) expect(shadow!.mask[i]).toBe(0);
    }
  });

  it('returns null on an unshadowed surface', () => {
    const { source, core } = scene((_x, _y, surface) => surface);
    expect(detectAttachedObjectShadow({ source, core })).toBeNull();
  });
});
