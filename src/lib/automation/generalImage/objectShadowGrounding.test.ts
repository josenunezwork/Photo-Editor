import { describe, expect, it } from 'vitest';
import { detectAttachedObjectShadow, detectAttachedReflection } from './objectShadowGrounding';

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

describe('mirrored reflection on a glossy surface', () => {
  const RW = 140, RH = 120;
  const BOX = { left: 50, top: 20, right: 90, bottom: 60 };
  const inBox = (x: number, y: number) => x >= BOX.left && x < BOX.right && y >= BOX.top && y < BOX.bottom;
  /** Grey glass table with a top-to-bottom and left-to-right light gradient. */
  const floor = (x: number, y: number): Pixel => {
    const v = 96 + 0.6 * y + 0.15 * x;
    return [Math.round(v * 0.94), Math.round(v * 0.98), Math.round(v * 1.04)];
  };
  /** A red and white striped prop (stripes run across, so its mirror image varies down the reflection). */
  const prop = (_x: number, y: number): Pixel => ((y - BOX.top) % 10 < 5 ? [214, 32, 40] : [244, 242, 236]);
  const DEPTH = 26;
  /** The prop mirrored about its contact line, attenuated (fading with distance) and softly blurred. */
  const reflection = (x: number, y: number, surface: Pixel): Pixel => {
    const k = y - BOX.bottom;
    if (k < 0 || k >= DEPTH || x < BOX.left || x >= BOX.right) return surface;
    const gain = 0.45 * (1 - k / DEPTH);
    const mirror = [0, 0, 0];
    for (let t = -1; t <= 1; t++) {
      const p = prop(x, Math.min(BOX.bottom - 1, Math.max(BOX.top, BOX.bottom - 1 - k + t)));
      for (let c = 0; c < 3; c++) mirror[c] += p[c]! / 3;
    }
    return surface.map((s, c) => Math.round(s + gain * (mirror[c]! - s))) as unknown as Pixel;
  };

  function glass(paint: (x: number, y: number, surface: Pixel) => Pixel) {
    const data = new Uint8Array(RW * RH * 4);
    const core = new Uint8Array(RW * RH);
    for (let y = 0; y < RH; y++) for (let x = 0; x < RW; x++) {
      const i = y * RW + x;
      const colour = inBox(x, y) ? prop(x, y) : paint(x, y, floor(x, y));
      data.set([...colour, 255], i * 4);
      if (inBox(x, y)) core[i] = 255;
    }
    return { source: { width: RW, height: RH, data }, core };
  }
  const inReflection = (x: number, y: number) => x >= BOX.left && x < BOX.right && y >= BOX.bottom && y < BOX.bottom + DEPTH;

  it('takes the attenuated mirror image under the prop, attached at the contact line', () => {
    const { source, core } = glass(reflection);
    const found = detectAttachedObjectShadow({ source, core });
    expect(found).not.toBeNull();
    let hit = 0, truth = 0, stray = 0;
    for (let y = 0; y < RH; y++) for (let x = 0; x < RW; x++) {
      const i = y * RW + x;
      // The faintest rows (under 8% of the prop) are indistinguishable from the glass and not counted.
      const visible = inReflection(x, y) && y - BOX.bottom < DEPTH * 0.82;
      if (visible) truth++;
      if (!found!.mask[i]) continue;
      if (visible) hit++;
      if (core[i] || y < BOX.bottom || y >= BOX.bottom + DEPTH + 3 || x < BOX.left - 4 || x >= BOX.right + 4) stray++;
    }
    expect(hit / truth).toBeGreaterThanOrEqual(0.85);
    expect(stray).toBe(0);
    expect(found!.reflectionPixels).toBeGreaterThan(0);
  });

  it('keeps the reflection off a protected dark product beside it', () => {
    const product = (x: number, y: number) => x >= 90 && x < 104 && y >= 50 && y < 80;
    const { source, core } = glass((x, y, surface) => product(x, y) ? [36, 34, 32] : reflection(x, y, surface));
    const protectedMask = new Uint8Array(RW * RH);
    for (let y = 0; y < RH; y++) for (let x = 0; x < RW; x++) if (product(x, y)) protectedMask[y * RW + x] = 255;
    const found = detectAttachedObjectShadow({ source, core, protectedMask });
    expect(found?.reflectionPixels ?? 0).toBeGreaterThan(0);
    for (let i = 0; i < RW * RH; i++) if (protectedMask[i]) expect(found!.mask[i]).toBe(0);
  });

  it('does not take a different object below the prop for its reflection', () => {
    // A green and black checked box sitting right under the prop: structured, but not the prop's mirror image.
    const other = (x: number, y: number) => x >= 54 && x < 86 && y >= BOX.bottom && y < BOX.bottom + 22;
    const { source, core } = glass((x, y, surface) => other(x, y)
      ? ((Math.floor(x / 4) + Math.floor(y / 4)) % 2 ? [40, 150, 60] : [20, 22, 20]) : surface);
    const found = detectAttachedObjectShadow({ source, core });
    if (found) for (let y = 0; y < RH; y++) for (let x = 0; x < RW; x++) if (other(x, y)) expect(found.mask[y * RW + x]).toBe(0);
    expect(detectAttachedReflection({ source, core })).toBeNull();
  });

  it('finds no reflection under a structured prop on a matte table', () => {
    const { source, core } = glass((x, y, surface) => surface.map(v => v + ((x * 7 + y * 3) % 5) - 2) as unknown as Pixel);
    expect(detectAttachedObjectShadow({ source, core })).toBeNull();
  });
});

describe('adaptive soft-shadow reach', () => {
  const LW = 200, LH = 160;
  const BOX = { left: 40, top: 40, right: 80, bottom: 80 };
  const inBox = (x: number, y: number) => x >= BOX.left && x < BOX.right && y >= BOX.top && y < BOX.bottom;
  const LENGTH = 28;
  /** A long soft shadow falling to the right: 0.45 of the light at contact, fading smoothly to none 28 px out. */
  const longShadow = (x: number, y: number) => {
    const d = x - BOX.right + 1;
    if (y < BOX.top + 2 || y >= BOX.bottom - 2 || d < 1 || d > LENGTH) return 1;
    return 0.45 + 0.55 * (d - 1) / LENGTH;
  };
  function long(paint: (x: number, y: number, surface: Pixel) => Pixel) {
    const data = new Uint8Array(LW * LH * 4);
    const core = new Uint8Array(LW * LH);
    for (let y = 0; y < LH; y++) for (let x = 0; x < LW; x++) {
      const i = y * LW + x;
      const surface: Pixel = (x + 2 * y) % 9 < 4 ? [168, 120, 78] : [180, 130, 86];
      const colour = inBox(x, y) ? [238, 238, 236] as Pixel : paint(x, y, surface);
      data.set([...colour, 255], i * 4);
      if (inBox(x, y)) core[i] = 255;
    }
    return { source: { width: LW, height: LH, data }, core };
  }

  it('follows a long soft shadow past the default reach', () => {
    const { source, core } = long((x, y, surface) => shade(surface, longShadow(x, y)));
    const shadow = detectAttachedObjectShadow({ source, core });
    expect(shadow).not.toBeNull();
    let found = 0, truth = 0, wrong = 0, farthest = 0;
    for (let y = 0; y < LH; y++) for (let x = 0; x < LW; x++) {
      const dark = longShadow(x, y) <= 0.85;
      if (dark) truth++;
      if (!shadow!.mask[y * LW + x]) continue;
      if (dark) found++;
      if (longShadow(x, y) >= 1) wrong++;
      farthest = Math.max(farthest, x - BOX.right + 1);
    }
    // The default reach on this frame is 8 px; the dark part of the shadow runs to 21 px.
    expect(farthest).toBeGreaterThanOrEqual(18);
    expect(found / truth).toBeGreaterThanOrEqual(0.8);
    expect(wrong).toBeLessThanOrEqual(found * 0.05);
  });

  it('stops the long shadow at a dark product standing in it', () => {
    // A hard-edged dark box of the wood's own hue, 18 px out from the object, inside the shadow's path.
    const box = (x: number, y: number) => x >= BOX.right + 18 && x < BOX.right + 34 && y >= 50 && y < 70;
    const { source, core } = long((x, y, surface) => box(x, y) ? shade(surface, 0.3) : shade(surface, longShadow(x, y)));
    const shadow = detectAttachedObjectShadow({ source, core });
    expect(shadow).not.toBeNull();
    // The reach was extended (the default here is 8 px) and stopped short of the box.
    expect(shadow!.reach).toBeGreaterThan(8);
    expect(shadow!.reach).toBeLessThanOrEqual(18);
    for (let y = 0; y < LH; y++) for (let x = 0; x < LW; x++) if (box(x, y)) expect(shadow!.mask[y * LW + x]).toBe(0);
  });
});
