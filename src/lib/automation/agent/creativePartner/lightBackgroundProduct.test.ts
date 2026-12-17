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

const reference = (sample: LightBackgroundSample) => analyseLightBackground(sample)!;
const flood = (sample: LightBackgroundSample) => lightBackgroundSubjectMask(sample, reference(sample)).alpha;
const decide = (sample: LightBackgroundSample) => lightBackgroundProductMaskV1(sample, reference(sample), null);
/** The mask only ever adds to the flood by tone. */
const addsOnly = (alpha: Uint8Array, base: Uint8Array) => expect(alpha.every((value, p) => value >= base[p]!)).toBe(true);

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

describe('a white product on a white backdrop', () => {
  it('adds every panel of a white cabinet, where the flood by tone took all but the lock', () => {
    const { sample, truth } = panelledCabinet();
    expect(held(flood(sample), truth).product).toBeLessThan(0.1);
    const decided = decide(sample);
    expect(decided).toMatchObject({ added: true, whole: true });
    expect(held(decided.mask.alpha, truth)).toEqual({ product: 1, backdrop: 0 });
    addsOnly(decided.mask.alpha, flood(sample));
  });

  it('leaves a product the flood holds none of fully, inside a faint rim, exactly as the flood had it', () => {
    const { sample } = studio((x, y) => {
      const d = circle(x, y, 180, 120, 70);
      const v = line(250, 205, Math.abs(d + 1.2) - 0.8);
      return [v, v, v, cover(d)];
    });
    const decided = decide(sample);
    expect(decided.added).toBe(false);
    expect(decided.mask.alpha).toEqual(flood(sample));
  });

  it('adds the body of a product with a handle and leaves the hole through the handle as the flood had it', () => {
    const { sample, truth } = studio((x, y) => {
      const body = box(x, y, 160, 124, 40, 56);
      const ring = Math.max(circle(x, y, 200, 124, 34), -circle(x, y, 200, 124, 20), 200 - x);
      const v = line(236 + 12 * (1 - ((x - 160) / 40) ** 2), 90, box(x, y, 150, 124, 5, 5));
      return [v, v, v, cover(Math.min(body, ring))];
    });
    const decided = decide(sample);
    expect(decided.added).toBe(true);
    const base = flood(sample);
    // The flood cannot reach the enclosed hole, so it holds it; only the flood decides it.
    const hole = (p: number) => circle(p % W + 0.5, Math.floor(p / W) + 0.5, 200, 124, 18) < 0 && p % W >= 202;
    for (let p = 0; p < W * H; p++) if (hole(p)) expect(decided.mask.alpha[p]).toBe(base[p]);
    expect(base[124 * W + 210]).toBe(0);
    // All but the pixels beside the dark plate, which the flood holds in part and keeps as it had them.
    const { product, backdrop } = held(decided.mask.alpha, truth);
    expect(product).toBeGreaterThan(0.99);
    expect(backdrop).toBe(0);
  });

  it('leaves the white between letters of a caption beside the product to the backdrop', () => {
    // Dark letters, three pixels wide and two apart, closed above and open below by one pixel in each gap.
    const { sample } = studio((x, y) => {
      const letters = y >= 200 && y < 216 && x >= 60 && x < 300 && ((x - 60) % 5 < 3 || y < 202 || (y >= 214 && (x - 60) % 5 !== 3));
      if (letters) return [60, 60, 60, 1];
      if (box(x, y, 180, 100, 5, 5) <= 0) return [80, 80, 80, 1];
      return [246, 246, 246, cover(box(x, y, 180, 100, 60, 60))];
    }, 0);
    const decided = decide(sample);
    const base = flood(sample);
    addsOnly(decided.mask.alpha, base);
    for (let y = 190; y < H; y++) for (let x = 0; x < W; x++) expect(decided.mask.alpha[y * W + x]).toBe(base[y * W + x]);
  });

  it('leaves a faint patch walled by drawn lines as the flood had it', () => {
    // Thin grey lines from a dark product close a patch only three levels off the backdrop.
    const { sample } = studio((x, y) => {
      if (box(x, y, 90, 120, 30, 50) <= 0) return [70, 70, 70, 1];
      if (Math.abs(y - 70) < 0.6 && x > 120 && x < 260 || Math.abs(y - 170) < 0.6 && x > 120 && x < 260 || Math.abs(x - 260) < 0.6 && y > 70 && y < 170) return [150, 150, 150, 1];
      if (x > 120 && x < 260 && y > 70 && y < 170) return [252, 252, 252, 1];
      return [255, 255, 255, 0];
    }, 0);
    const decided = decide(sample);
    expect(decided.mask.alpha).toEqual(flood(sample));
  });

  it('leaves a coloured product with its shadow exactly as the flood by tone found it', () => {
    const { sample } = studio((x, y) => [190, 50, 45, cover(box(x, y, 180, 120, 60, 70))]);
    const shade = { ...sample, data: sample.data.slice() };
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4, g = 1 - 0.2 * Math.exp(-(((x - 180) / 90) ** 2 + ((y - 192) / 10) ** 2));
      if (shade.data[p] === 255 && shade.data[p + 1] === 255) shade.data.set([255 * g, 255 * g, 255 * g].map(Math.round), p);
    }
    for (const photo of [sample, shade]) {
      const decided = decide(photo);
      expect(decided).toMatchObject({ added: false, whole: true });
      expect(decided.mask.alpha).toEqual(flood(photo));
    }
  });

  it('keeps the flood by tone when a face fades into the backdrop, and says it does not hold the product whole', () => {
    const { sample } = studio((x, y) => {
      const v = line(244 + 11 * Math.max(0, Math.min(1, (x - 180) / 48)), 90, box(x, y, 140, 120, 5, 5));
      return [v, v, v, cover(box(x, y, 180, 120, 72, 60))];
    }, 0);
    const decided = decide(sample);
    expect(decided).toMatchObject({ added: false, whole: false });
    expect(decided.mask.alpha).toEqual(flood(sample));
    expect(lightBackgroundLookMaskV1(sample, reference(sample)).alpha).toEqual(flood(sample));
  });

  it('lets a stored subject mask keep a face out, never put one in', () => {
    const { sample, truth } = panelledCabinet();
    const none = { width: W, height: H, alpha: new Uint8Array(W * H) };
    const refused = lightBackgroundProductMaskV1(sample, reference(sample), none);
    expect(refused).toMatchObject({ added: false, whole: false });
    expect(refused.mask.alpha).toEqual(lightBackgroundSubjectMask(sample, reference(sample), none).alpha);
    const agrees = { width: W, height: H, alpha: truth.map(value => value * 255) };
    expect(lightBackgroundProductMaskV1(sample, reference(sample), agrees)).toMatchObject({ added: true, whole: true });
  });
});
