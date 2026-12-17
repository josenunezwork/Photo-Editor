import { describe, expect, it } from 'vitest';
import { encodeLinear } from '@/lib/marketplace/color';
import {
  harmonizeAppearance,
  replayHarmonizeAppearance,
  type HarmonizeAppearanceParams,
} from './harmonizeAppearance';

// Synthetic truth only: a neutral scene texture, part of it pasted back under a planted diagonal
// (von Kries) illuminant change. No photographs are read.

const W = 160;
const H = 120;
const RECT = { x0: 50, y0: 30, x1: 110, y1: 90 };
/** Four grey levels on a 2 x 2 lattice: equal counts in any even box, and identical across the edge at even offsets. */
const LEVELS = [0.06, 0.13, 0.24, 0.42];

const inRect = (x: number, y: number) => x >= RECT.x0 && x < RECT.x1 && y >= RECT.y0 && y < RECT.y1;

function scene(): Float64Array {
  const linear = new Float64Array(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const v = LEVELS[(x % 2) + 2 * (y % 2)]!;
      linear.set([v, v, v], (y * W + x) * 3);
    }
  }
  return linear;
}

function encode(linear: Float64Array): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let p = 0; p < W * H; p++) {
    for (let c = 0; c < 3; c++) rgba[p * 4 + c] = encodeLinear(linear[p * 3 + c]!);
    rgba[p * 4 + 3] = 255;
  }
  return rgba;
}

function pasted(gain: readonly [number, number, number], scribble = false): { truth: Uint8ClampedArray; source: Uint8ClampedArray; subject: Uint8Array } {
  const clean = scene();
  const shifted = Float64Array.from(clean);
  const subject = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!inRect(x, y)) continue;
      const p = y * W + x;
      subject[p] = 255;
      for (let c = 0; c < 3; c++) shifted[p * 3 + c] = Math.min(1, clean[p * 3 + c]! * gain[c]!);
      // Local damage: a saturated stroke across the layer that no single illuminant explains.
      if (scribble && Math.abs(y - RECT.y0 - 0.6 * (x - RECT.x0)) < 6) shifted.set([0.9, 0.02, 0.6], p * 3);
    }
  }
  return { truth: encode(clean), source: encode(shifted), subject };
}

/** Core pixels: inside the layer, away from the feathered edge. */
function coreError(a: Uint8ClampedArray, b: Uint8ClampedArray): { max: number; meanSigned: number[] } {
  let max = 0;
  const sum = [0, 0, 0];
  let n = 0;
  for (let y = RECT.y0 + 6; y < RECT.y1 - 6; y++) {
    for (let x = RECT.x0 + 6; x < RECT.x1 - 6; x++) {
      const p = (y * W + x) * 4;
      for (let c = 0; c < 3; c++) {
        const d = a[p + c]! - b[p + c]!;
        max = Math.max(max, Math.abs(d));
        sum[c] += d;
      }
      n++;
    }
  }
  return { max, meanSigned: sum.map(s => s / n) };
}

const PLANTED: [number, number, number] = [1.55 * 0.55, 0.55, 0.6 * 0.55]; // about -0.9 EV and a warm (low-K) cast

describe('harmonize-appearance channel gain (von Kries)', () => {
  it('undoes a planted diagonal cast and exposure step to within one level', () => {
    const { truth, source, subject } = pasted(PLANTED);
    const result = harmonizeAppearance({ width: W, height: H, rgba: source, subject, mode: 'wb-and-tone', strength: 1 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.measurements.channelGainSource).not.toBe('none');
    expect(result.params.channelGain).toBeDefined();
    expect(result.measurements.clampedPct).toBeLessThanOrEqual(0.02);
    const after = coreError(result.rgba, truth);
    expect(after.max).toBeLessThanOrEqual(1);
    expect(coreError(source, truth).max).toBeGreaterThan(20);
  });

  it('still counts a change beyond the recorded gain (a scribbled layer, a Lab step) against the ΔE cap', () => {
    const { source, subject } = pasted(PLANTED, true);
    const result = harmonizeAppearance({ width: W, height: H, rgba: source, subject, mode: 'wb-and-tone', strength: 1 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.params.channelGain).toBeDefined();
    // A stroke in the input is the layer's content: the gain carries it like every other pixel (not counted).
    // Replaying the same gain with a Lab step the gain does not explain trips the per-pixel hold.
    const damaged: HarmonizeAppearanceParams = { ...result.params, lShift: 30, aShift: 25 };
    const replay = replayHarmonizeAppearance(damaged, { width: W, height: H, rgba: source }, subject);
    expect(replay.measurements.clampedPct).toBeGreaterThan(0.02);
  });

  it('leaves an object placed on a scene (no content across its edge) on the Lab-only path', () => {
    const clean = scene();
    const subject = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (!inRect(x, y)) continue;
        subject[y * W + x] = 255;
        // A different, darker and warm object with its own smooth texture.
        const v = 0.03 + 0.02 * Math.sin(x / 5) * Math.cos(y / 7);
        clean.set([v * 1.5, v, v * 0.5], (y * W + x) * 3);
      }
    }
    const result = harmonizeAppearance({ width: W, height: H, rgba: encode(clean), subject, mode: 'wb-and-tone', strength: 1 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.measurements.seamCorrelation).toBeLessThan(0.5);
    expect(result.params.channelGain).toBeUndefined();
    expect(result.measurements.channelGainSource).toBe('none');
  });

  it('directional-relight never fits a channel gain', () => {
    const { source, subject } = pasted(PLANTED);
    const result = harmonizeAppearance({ width: W, height: H, rgba: source, subject, mode: 'directional-relight', strength: 1 });
    expect(result.ok && result.params.channelGain).toBeFalsy();
  });

  it('replays recorded params through JSON, and old-format params without the field as before', () => {
    const { source, subject } = pasted(PLANTED);
    const solved = harmonizeAppearance({ width: W, height: H, rgba: source, subject, mode: 'wb-and-tone', strength: 0.75 });
    expect(solved.ok).toBe(true);
    if (!solved.ok) return;
    const parsed = JSON.parse(JSON.stringify(solved.params)) as HarmonizeAppearanceParams;
    expect(Array.from(replayHarmonizeAppearance(parsed, { width: W, height: H, rgba: source }, subject).rgba)).toEqual(Array.from(solved.rgba));
    // An old receipt has no channelGain key; it replays the Lab terms alone, exactly as an explicit absence does.
    const { channelGain: _dropped, ...old } = parsed;
    const oldJson = JSON.parse(JSON.stringify(old)) as HarmonizeAppearanceParams;
    expect('channelGain' in oldJson).toBe(false);
    const a = replayHarmonizeAppearance(oldJson, { width: W, height: H, rgba: source }, subject);
    const b = replayHarmonizeAppearance({ ...oldJson, channelGain: undefined }, { width: W, height: H, rgba: source }, subject);
    expect(Array.from(a.rgba)).toEqual(Array.from(b.rgba));
    expect(a.measurements.changedPixels).toBeGreaterThan(0);
  });
});
