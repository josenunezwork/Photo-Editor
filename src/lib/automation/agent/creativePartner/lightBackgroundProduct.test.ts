import { describe, expect, it } from 'vitest';
import { analyseLightBackground, lightBackgroundLookMaskV1, lightBackgroundProductMaskV1, lightBackgroundSubjectMask, type LightBackgroundSample } from './lightBackground';

const W = 360, H = 240;
type Pixel = readonly [number, number, number, number];

/** Paints `paint(x, y)` (colour and coverage) over a 255 backdrop with a little grain on the product; truth 1 is product. */
function studio(paint: (x: number, y: number) => Pixel, grain = 1, seed = 7) {
  let state = seed;
  const noise = () => { state = (state * 1664525 + 1013904223) >>> 0; return (state / 4294967296 - 0.5) * 2 * grain; };
  const data = new Uint8Array(W * H * 4), truth = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [r, g, b, cover] = paint(x + 0.5, y + 0.5), n = cover > 0 ? noise() : 0, i = (y * W + x) * 4;
    data.set([r, g, b].map(v => Math.round(Math.max(0, Math.min(255, 255 * (1 - cover) + (v + n) * cover)))), i);
    data[i + 3] = 255;
    truth[y * W + x] = cover >= 0.5 ? 1 : 0;
  }
  return { sample: { width: W, height: H, data } as LightBackgroundSample, truth };
}
const cover = (distance: number) => Math.max(0, Math.min(1, 0.5 - distance));
const box = (x: number, y: number, cx: number, cy: number, hw: number, hh: number) => Math.max(Math.abs(x - cx) - hw, Math.abs(y - cy) - hh);
const circle = (x: number, y: number, cx: number, cy: number, r: number) => Math.hypot(x - cx, y - cy) - r;
const line = (base: number, value: number, distance: number) => base + (value - base) * cover(distance);

/** Share of product and backdrop pixels, two pixels clear of the outline, that the mask holds. */
function held(alpha: Uint8Array, truth: Uint8Array) {
  let product = 0, productHeld = 0, backdrop = 0, backdropHeld = 0;
  for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) {
    const p = y * W + x, t = truth[p]!;
    if (![p - 2, p + 2, p - 2 * W, p + 2 * W].every(q => truth[q] === t)) continue;
    if (t) { product++; if (alpha[p]! >= 128) productHeld++; } else { backdrop++; if (alpha[p]! > 0) backdropHeld++; }
  }
  return { product: productHeld / product, backdrop: backdropHeld / backdrop };
}

function decide(sample: LightBackgroundSample) {
  return lightBackgroundProductMaskV1(sample, analyseLightBackground(sample)!, null);
}

/** A white cabinet of six panels with faint bevels and a dark lock; only a faint line marks its sides. */
const panelledCabinet = () => studio((x, y) => {
  let v = line(246, 228, Math.abs(box(x, y, 180, 122, 92, 86)) - 0.5);
  for (let col = 0; col < 3; col++) for (let row = 0; row < 2; row++) {
    const cx = 119 + col * 61, cy = 79 + row * 86;
    v = line(v, 253, Math.abs(box(x, y, cx, cy, 26, 39)) - 0.4);
  }
  v = line(v, 95, box(x, y, 180, 120, 4, 6));
  return [v, v, v, cover(box(x, y, 180, 122, 92, 86))];
});
/** A round white product with a thin light-grey rim, which the backdrop flood used to cross. */
const thinRim = () => studio((x, y) => {
  const d = circle(x, y, 180, 120, 70);
  const v = line(250, 205, Math.abs(d + 1.2) - 0.8);
  return [v, v, v, cover(d)];
});

describe('a white product on a white backdrop', () => {
  it('holds every panel of a white cabinet, where the backdrop flood took most of it', () => {
    const { sample, truth } = panelledCabinet();
    expect(held(lightBackgroundSubjectMask(sample, analyseLightBackground(sample)!).alpha, truth).product).toBeLessThan(0.1);
    const decided = decide(sample);
    expect(decided.code).toBe('product');
    if (decided.code !== 'product') return;
    expect(held(decided.mask.alpha, truth)).toEqual({ product: 1, backdrop: 0 });
  });

  it('holds a round product inside a thin light-grey rim', () => {
    const { sample, truth } = thinRim();
    expect(held(lightBackgroundSubjectMask(sample, analyseLightBackground(sample)!).alpha, truth).product).toBeLessThan(0.1);
    const decided = decide(sample);
    expect(decided.code).toBe('product');
    if (decided.code !== 'product') return;
    expect(held(decided.mask.alpha, truth)).toEqual({ product: 1, backdrop: 0 });
  });

  it('keeps the hole through a handle as backdrop', () => {
    const { sample, truth } = studio((x, y) => {
      const body = box(x, y, 160, 124, 40, 56);
      const ring = Math.max(circle(x, y, 200, 124, 34), -circle(x, y, 200, 124, 20), 200 - x);
      const v = 236 + 12 * (1 - ((x - 160) / 40) ** 2);
      return [v, v, v, cover(Math.min(body, ring))];
    });
    const decided = decide(sample);
    expect(decided.code).toBe('product');
    if (decided.code !== 'product') return;
    expect(held(decided.mask.alpha, truth)).toEqual({ product: 1, backdrop: 0 });
    expect(decided.mask.alpha[124 * W + 210]).toBe(0);
  });

  it('leaves a coloured product with its shadow exactly as the backdrop flood found it', () => {
    const { sample } = studio((x, y) => [190, 50, 45, cover(box(x, y, 180, 120, 60, 70))]);
    const shade = { ...sample, data: sample.data.slice() };
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4, g = 1 - 0.2 * Math.exp(-(((x - 180) / 90) ** 2 + ((y - 192) / 10) ** 2));
      if (shade.data[p] === 255 && shade.data[p + 1] === 255) shade.data.set([255 * g, 255 * g, 255 * g].map(Math.round), p);
    }
    for (const photo of [sample, shade]) {
      const reference = analyseLightBackground(photo)!;
      const decided = lightBackgroundProductMaskV1(photo, reference, null);
      expect(decided.code).toBe('product');
      if (decided.code === 'product') expect(decided.mask.alpha).toEqual(lightBackgroundSubjectMask(photo, reference).alpha);
    }
  });

  it('puts the look on the whole photo when a face fades into the backdrop, unless a stored subject mask holds it', () => {
    const { sample, truth } = studio((x, y) => {
      const v = 244 + 11 * Math.max(0, Math.min(1, (x - 180) / 48));
      return [v, v, v, cover(box(x, y, 180, 120, 72, 60))];
    }, 0);
    expect(decide(sample)).toEqual({ code: 'whole-photo', reason: 'backdrop-inside-product' });
    expect(lightBackgroundLookMaskV1(sample, analyseLightBackground(sample)!).alpha.every(value => value === 255)).toBe(true);
    const stored = { width: W, height: H, alpha: truth.map(value => value * 255) };
    const settled = lightBackgroundProductMaskV1(sample, analyseLightBackground(sample)!, stored);
    expect(settled.code).toBe('product');
  });

  it('puts the look on the whole photo when the product comes apart', () => {
    const { sample } = studio((x, y) => {
      const v = Math.abs(x - 180) < 6 ? 255 : 240;
      return [v, v, v, cover(box(x, y, 180, 120, 68, 56))];
    }, 0);
    expect(decide(sample)).toEqual({ code: 'whole-photo', reason: 'product-in-pieces' });
  });
});
