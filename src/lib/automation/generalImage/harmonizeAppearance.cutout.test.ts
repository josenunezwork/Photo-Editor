import { describe, expect, it } from 'vitest';
import { encodeLinear } from '@/lib/marketplace/color';
import { harmonizeAppearance } from './harmonizeAppearance';

// Synthetic truth only, no photographs. The failing kind: a dark, textured product cut out onto a flat
// neutral backdrop sweep that sits just below studio white (sRGB ~236, L* ~93), with a small planted
// exposure error on the product. The backdrop's level is its own reflectance, so matching the product's
// mean lightness to it reads albedo as exposure and lifts the product far from truth. Property: product
// L* ~25-40 with texture and a faint warm tint; backdrop flat (L* spread < 1), neutral, below L* 96.

const W = 160;
const H = 120;
const inProduct = (x: number, y: number) => ((x - 80) / 42) ** 2 + ((y - 60) / 40) ** 2 <= 1;

/** Deterministic hash noise in [-1, 1]. */
const noise = (x: number, y: number, k: number) => {
  const s = Math.sin(x * 12.9898 + y * 78.233 + k * 37.719) * 43758.5453;
  return 2 * (s - Math.floor(s)) - 1;
};

type Backdrop = (x: number, y: number) => [number, number, number];

function cutout(backdrop: Backdrop, plantedEv: number) {
  const truth = new Uint8ClampedArray(W * H * 4);
  const source = new Uint8ClampedArray(W * H * 4);
  const subject = new Uint8Array(W * H);
  const gain = 2 ** plantedEv;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = y * W + x;
      truth[p * 4 + 3] = 255;
      source[p * 4 + 3] = 255;
      if (inProduct(x, y)) {
        subject[p] = 255;
        // A dark product (L* ~25-40) with panel texture and a faint warm tint.
        const v = 0.05 + 0.025 * Math.sign(Math.sin(x / 3)) * Math.sign(Math.sin(y / 5)) + 0.01 * noise(x, y, 1);
        const lin = [v * 1.04, v, v * 0.93];
        for (let c = 0; c < 3; c++) {
          truth[p * 4 + c] = encodeLinear(lin[c]!);
          source[p * 4 + c] = encodeLinear(Math.min(1, lin[c]! * gain));
        }
      } else {
        const rgb = backdrop(x, y);
        for (let c = 0; c < 3; c++) { truth[p * 4 + c] = rgb[c]!; source[p * 4 + c] = rgb[c]!; }
      }
    }
  }
  return { truth, source, subject };
}

function productMae(a: Uint8ClampedArray, b: Uint8ClampedArray, subject: Uint8Array): number {
  let sum = 0;
  let n = 0;
  for (let p = 0; p < subject.length; p++) {
    if (!subject[p]) continue;
    for (let c = 0; c < 3; c++) sum += Math.abs(a[p * 4 + c]! - b[p * 4 + c]!);
    n += 3;
  }
  return sum / n;
}

const flat = (level: number): Backdrop => (x, y) => {
  const v = Math.round(level + 0.6 * noise(x, y, 2));
  return [v, v, v];
};
/** A textured neutral scene: lightness spread far above a sweep's. */
const textured: Backdrop = (x, y) => {
  const v = Math.round(150 + 60 * Math.sign(Math.sin(x / 4) * Math.sin(y / 4)) + 8 * noise(x, y, 3));
  return [v, v, v];
};

function run(backdrop: Backdrop, plantedEv: number) {
  const { truth, source, subject } = cutout(backdrop, plantedEv);
  const result = harmonizeAppearance({ width: W, height: H, rgba: source, subject, mode: 'wb-and-tone', strength: 0.75 });
  if (!result.ok) throw new Error(result.reason);
  return {
    before: productMae(source, truth, subject),
    after: productMae(result.rgba, truth, subject),
    result,
  };
}

describe('harmonize-appearance on a cut-out over a flat sweep below studio white', () => {
  for (const plantedEv of [0.24, -0.36, 0.48]) {
    it(`does not push the product further from truth than the input (planted ${plantedEv} EV)`, () => {
      const { before, after, result } = run(flat(236), plantedEv);
      // Reaches the new rule: the ring is a flat sweep, so neither exposure nor cast is read from it.
      expect(result.measurements.flatSweepRing).toBe(true);
      expect(result.params.identity).toBe(true);
      expect(after).toBeLessThanOrEqual(before);
    });
  }

  it('treats a flat grey sweep the same way (its level is reflectance, not exposure)', () => {
    const { before, after, result } = run(flat(150), 0.24);
    expect(result.measurements.flatSweepRing).toBe(true);
    expect(after).toBeLessThanOrEqual(before);
  });

  it('keeps the studio-white path for a sweep at studio white', () => {
    const { result } = run(flat(254), 0.24);
    expect(result.measurements.studioWhiteRing).toBe(true);
    expect(result.measurements.flatSweepRing).toBe(false);
  });

  it('still reads exposure when the layer is as flat as the ring (the same material pasted back)', () => {
    const subject = new Uint8Array(W * H);
    const source = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const p = y * W + x;
        const inside = inProduct(x, y);
        if (inside) subject[p] = 255;
        const v = Math.round((inside ? 190 : 150) + 0.6 * noise(x, y, 5));
        source.set([v, v, v, 255], p * 4);
      }
    }
    const result = harmonizeAppearance({ width: W, height: H, rgba: source, subject, mode: 'wb-and-tone', strength: 0.75 });
    if (!result.ok) throw new Error(result.reason);
    expect(result.measurements.flatSweepRing).toBe(false);
    expect(result.params.lShift).toBeLessThan(0);
  });

  it('still reads exposure from a textured scene ring', () => {
    const { result } = run(textured, 0.24);
    expect(result.measurements.flatSweepRing).toBe(false);
    expect(result.params.lShift).not.toBe(0);
  });

  it('does not class a flat coloured backdrop as a neutral sweep', () => {
    const { result } = run((x, y) => [Math.round(90 + 0.6 * noise(x, y, 4)), 140, 210], 0.24);
    expect(result.measurements.flatSweepRing).toBe(false);
    expect(result.params.identity).toBe(false);
  });
});
