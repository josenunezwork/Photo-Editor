import { describe, expect, it } from 'vitest';
import {
  deltaE2000Lab,
  encodeLinear,
  labToLinearRgb,
  linearRgbToLab,
  srgb8ToLab,
  SRGB8_TO_LINEAR,
  type CieLab,
} from '@/lib/marketplace/color';
import {
  harmonizeAppearance,
  replayHarmonizeAppearance,
  type HarmonizeAppearanceParams,
  type HarmonizeReplayMeasurements,
  type HarmonizeSpatialParams,
} from './harmonizeAppearance';

// Independent reference implementation using `@/lib/marketplace/color` directly and Float64/Float32 chamfer.
// Verifies bit-identical (`maxDiff === 0`) parity of the zero-alloc hot path, Int32 chamfer, encodeLinear
// bracket LUT, hoisted spatial coordinates, and RGB24 interior memo cache across all modes and edge cases.

type Vec3 = [number, number, number];
const LUMA: Vec3 = [0.2126, 0.7152, 0.0722];
const clamp01 = (v: number): number => (v > 0 ? (v < 1 ? v : 1) : 0);
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const round6 = (v: number): number => Math.round(v * 1e6) / 1e6;

function refChamfer(mask: Uint8Array, width: number, height: number): Float32Array {
  const INF = 1e9;
  const d = new Float64Array(width * height);
  for (let p = 0; p < d.length; p++) d[p] = mask[p] === 1 ? INF : 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      let v = d[p]!;
      if (v === 0) continue;
      if (x > 0) v = Math.min(v, d[p - 1]! + 3);
      if (y > 0) {
        v = Math.min(v, d[p - width]! + 3);
        if (x > 0) v = Math.min(v, d[p - width - 1]! + 4);
        if (x < width - 1) v = Math.min(v, d[p - width + 1]! + 4);
      }
      d[p] = v;
    }
  }
  for (let y = height - 1; y >= 0; y--) {
    for (let x = width - 1; x >= 0; x--) {
      const p = y * width + x;
      let v = d[p]!;
      if (v === 0) continue;
      if (x < width - 1) v = Math.min(v, d[p + 1]! + 3);
      if (y < height - 1) {
        v = Math.min(v, d[p + width]! + 3);
        if (x < width - 1) v = Math.min(v, d[p + width + 1]! + 4);
        if (x > 0) v = Math.min(v, d[p + width - 1]! + 4);
      }
      d[p] = v;
    }
  }
  const out = new Float32Array(d.length);
  for (let p = 0; p < d.length; p++) out[p] = d[p]! >= INF ? Number.MAX_VALUE : d[p]! / 3;
  return out;
}

function refIsSkin(r: number, g: number, b: number, lab: CieLab): boolean {
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  const c = Math.hypot(lab.a, lab.b);
  const h = (Math.atan2(lab.b, lab.a) * 180) / Math.PI;
  return cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173 && lab.l >= 20 && lab.l <= 92
    && lab.a >= 3 && lab.a <= 35 && lab.b >= 4 && lab.b <= 45 && c >= 7 && c <= 52 && h >= 18 && h <= 76;
}

function refSpecular(lin: Vec3): number {
  const y = dot(lin, LUMA);
  const cMax = Math.max(lin[0], lin[1], lin[2]);
  const cMin = Math.min(lin[0], lin[1], lin[2]);
  const sat = (cMax - cMin) / Math.max(cMax, 1e-6);
  let tl = clamp01((y - 0.72) / 0.24);
  tl = tl * tl * (3 - 2 * tl);
  return tl * (1 - clamp01(sat / 0.35));
}

function refSpatial(model: HarmonizeSpatialParams, x: number, y: number, w: number, h: number, strength: number, skin: boolean): Vec3 {
  const u = ((x + 0.5) / w - model.cx) / model.rx - model.meanU;
  const v = ((y + 0.5) / h - model.cy) / model.ry - model.meanV;
  const cosH = Math.min(1, Math.max(-1, u * model.dx + v * model.dy));
  const lg: Vec3 = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const combined = 0.7 * (u * model.gx[c]! + v * model.gy[c]!) + 0.3 * cosH * model.hemiShift[c]!;
    lg[c] = Math.min(Math.min(model.hemiHi[c]!, 0.37), Math.max(Math.max(model.hemiLo[c]!, -0.37), combined));
  }
  if (skin) {
    const luma = dot(lg, LUMA);
    lg[0] = luma; lg[1] = luma; lg[2] = luma;
  }
  return [Math.exp(strength * lg[0]), Math.exp(strength * lg[1]), Math.exp(strength * lg[2])];
}

function refReplay(
  params: HarmonizeAppearanceParams,
  width: number,
  height: number,
  rgba: Uint8ClampedArray,
  subject: Uint8Array,
  protect?: Uint8Array,
): { rgba: Uint8ClampedArray; measurements: HarmonizeReplayMeasurements } {
  const inside = new Uint8Array(width * height);
  for (let p = 0; p < inside.length; p++) inside[p] = subject[p]! >= 128 ? 1 : 0;
  const depthIn = refChamfer(inside, width, height);
  const out = new Uint8ClampedArray(rgba);
  let edited = 0; let clamped = 0; let changed = 0; let maxDelta = 0;
  if (!params.identity) {
    const feather = params.featherPx * (width / params.workingWidth);
    const [muL, muA, muB] = params.subjectMean;
    for (let p = 0; p < inside.length; p++) {
      if (!inside[p] || rgba[p * 4 + 3]! === 0 || (protect && protect[p]! >= 128)) continue;
      let ramp = 1;
      if (feather > 0) {
        const t = Math.min(1, Math.max(0, (depthIn[p]! - 0.5) / feather));
        ramp = t * t * (3 - 2 * t);
      }
      if (ramp <= 0) continue;
      edited++;
      const r8 = rgba[p * 4]!; const g8 = rgba[p * 4 + 1]!; const b8 = rgba[p * 4 + 2]!;
      const src: Vec3 = [SRGB8_TO_LINEAR[r8]!, SRGB8_TO_LINEAR[g8]!, SRGB8_TO_LINEAR[b8]!];
      const gain = params.channelGain;
      const base: Vec3 = gain ? [clamp01(src[0] * gain[0]), clamp01(src[1] * gain[1]), clamp01(src[2] * gain[2])] : src;
      const lab = gain ? linearRgbToLab(base[0], base[1], base[2]) : srgb8ToLab(r8, g8, b8);
      let L = (lab.l - muL) * params.lGain + muL + params.lShift;
      let A = (lab.a - muA) * params.chromaGain + muA + params.aShift;
      let B = (lab.b - muB) * params.chromaGain + muB + params.bShift;
      const skin = params.protectSkin && (gain
        ? refIsSkin(encodeLinear(base[0]), encodeLinear(base[1]), encodeLinear(base[2]), lab)
        : refIsSkin(r8, g8, b8, lab));
      if (skin) {
        const shift = Math.hypot(params.aShift, params.bShift);
        const k = shift > 1e-6 ? Math.min(1, 2 / shift) : 1;
        const sa = lab.a + params.aShift * k;
        const sb = lab.b + params.bShift * k;
        const c0 = Math.hypot(lab.a, lab.b);
        const c1 = Math.hypot(sa, sb);
        const h0 = Math.atan2(lab.b, lab.a);
        const h1 = Math.atan2(sb, sa);
        const wrapped = ((((h1 - h0 + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI;
        const dh = Math.min(0.0698, Math.max(-0.0698, wrapped));
        const cc = Math.max(c1, c0 * 0.92);
        A = cc * Math.cos(h0 + dh);
        B = cc * Math.sin(h0 + dh);
      }
      L = Math.min(100, Math.max(0, L));
      const raw = labToLinearRgb({ l: L, a: A, b: B });
      const next: Vec3 = [clamp01(raw[0]), clamp01(raw[1]), clamp01(raw[2])];
      const spec = refSpecular(base);
      if (params.spatial) {
        const sg = refSpatial(params.spatial, p % width, Math.floor(p / width), width, height, params.strength, skin);
        for (let c = 0; c < 3; c++) next[c] = clamp01(next[c]! * (1 + (sg[c]! - 1) * (1 - 0.85 * spec)));
      }
      const keep = 0.85 * spec;
      for (let c = 0; c < 3; c++) next[c] = src[c]! * (1 - ramp) + (next[c]! * (1 - keep) + base[c]! * keep) * ramp;

      const ref: Vec3 = gain
        ? [src[0] * (1 - ramp) + base[0] * ramp, src[1] * (1 - ramp) + base[1] * ramp, src[2] * (1 - ramp) + base[2] * ramp]
        : src;
      const ref8: Vec3 = gain ? [encodeLinear(ref[0]), encodeLinear(ref[1]), encodeLinear(ref[2])] : [r8, g8, b8];
      const refLab = srgb8ToLab(ref8[0], ref8[1], ref8[2]);
      const full: Vec3 = [encodeLinear(next[0]), encodeLinear(next[1]), encodeLinear(next[2])];
      let rgb = full;
      let wasClamped = false;
      if (deltaE2000Lab(refLab, srgb8ToLab(full[0], full[1], full[2])) > params.maxCoreDeltaE) {
        wasClamped = true;
        let lo = 0; let hi = 1;
        rgb = ref8;
        for (let i = 0; i < 14; i++) {
          const t = 0.5 * (lo + hi);
          const cand: Vec3 = [
            encodeLinear(ref[0] + t * (next[0] - ref[0])),
            encodeLinear(ref[1] + t * (next[1] - ref[1])),
            encodeLinear(ref[2] + t * (next[2] - ref[2])),
          ];
          if (deltaE2000Lab(refLab, srgb8ToLab(cand[0], cand[1], cand[2])) <= params.maxCoreDeltaE) {
            lo = t; rgb = cand;
          } else {
            hi = t;
          }
        }
      }
      if (wasClamped) clamped++;
      let pixelDelta = 0;
      for (let c = 0; c < 3; c++) {
        out[p * 4 + c] = rgb[c]!;
        pixelDelta = Math.max(pixelDelta, Math.abs(rgb[c]! - rgba[p * 4 + c]!));
      }
      if (pixelDelta > 0) changed++;
      maxDelta = Math.max(maxDelta, pixelDelta);
    }
  }
  return {
    rgba: out,
    measurements: {
      editedPixels: edited,
      clampedPixels: clamped,
      clampedPct: edited ? round6(clamped / edited) : 0,
      changedPixels: changed,
      maxChannelDelta: maxDelta,
    },
  };
}

function makeRichSyntheticScene(width: number, height: number, seed = 17): {
  rgba: Uint8ClampedArray;
  subject: Uint8Array;
  protect: Uint8Array;
} {
  const n = width * height;
  const rgba = new Uint8ClampedArray(n * 4);
  const subject = new Uint8Array(n);
  const protect = new Uint8Array(n);
  let state = seed >>> 0;
  const x0 = Math.floor(width * 0.2);
  const x1 = Math.floor(width * 0.8);
  const y0 = Math.floor(height * 0.2);
  const y1 = Math.floor(height * 0.8);
  for (let y = 0; y < height; y++) {
    const grad = 1.0 - 0.34 * (y / height);
    for (let x = 0; x < width; x++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      const noise = ((state >>> 24) - 128) * 0.16;
      const p = y * width + x;
      const p4 = p * 4;
      const inSub = x >= x0 && x < x1 && y >= y0 && y < y1;
      rgba[p4 + 3] = (x === x0 + 5 && y === y0 + 5) ? 0 : 255;
      if (inSub) {
        subject[p] = 255;
        if (x >= Math.floor(width * 0.48) && x < Math.floor(width * 0.51)) protect[p] = 255;
        if (x < x0 + 18) {
          // Skin-tone patch (repeated quantized tones + slight noise to exercise both cache hits and skin guard)
          rgba[p4] = Math.max(0, Math.min(255, Math.round(212 + (x % 3) * 2)));
          rgba[p4 + 1] = Math.max(0, Math.min(255, Math.round(158 + (y % 3) * 2)));
          rgba[p4 + 2] = Math.max(0, Math.min(255, Math.round(126 + ((x + y) % 2) * 2)));
        } else if ((x & 15) === 7 && (y & 15) === 7) {
          // Specular highlight
          rgba[p4] = 250; rgba[p4 + 1] = 249; rgba[p4 + 2] = 246;
        } else {
          const base = 136 + ((x * 5 + y * 3) & 31) * 0.9 + noise;
          rgba[p4] = Math.max(0, Math.min(255, Math.round(base * 1.18)));
          rgba[p4 + 1] = Math.max(0, Math.min(255, Math.round(base * 1.02)));
          rgba[p4 + 2] = Math.max(0, Math.min(255, Math.round(base * 0.78)));
        }
      } else {
        const base = (120 + ((x * 11 + y * 7) & 31) + noise) * grad;
        rgba[p4] = Math.max(0, Math.min(255, Math.round(base * 0.95)));
        rgba[p4 + 1] = Math.max(0, Math.min(255, Math.round(base)));
        rgba[p4 + 2] = Math.max(0, Math.min(255, Math.round(base * 1.07)));
      }
    }
  }
  return { rgba, subject, protect };
}

function expectBitIdentical(
  actual: { readonly rgba: Uint8ClampedArray; readonly measurements: HarmonizeReplayMeasurements },
  expected: { readonly rgba: Uint8ClampedArray; readonly measurements: HarmonizeReplayMeasurements },
): void {
  expect(actual.rgba.length).toBe(expected.rgba.length);
  let maxDiff = 0;
  let mismatches = 0;
  for (let i = 0; i < actual.rgba.length; i++) {
    const d = Math.abs(actual.rgba[i]! - expected.rgba[i]!);
    if (d > 0) {
      mismatches++;
      if (d > maxDiff) maxDiff = d;
    }
  }
  expect({ maxDiff, mismatches }).toEqual({ maxDiff: 0, mismatches: 0 });
  expect(actual.measurements).toEqual(expected.measurements);
}

describe('harmonizeAppearance bit-identical parity against reference', () => {
  // Odd dimensions above COLOR_CACHE_MIN_PIXELS (16,384) so both the RGB24 memo cache and odd-width chamfer borders run.
  const W = 193;
  const H = 117;
  const scene = makeRichSyntheticScene(W, H, 19);

  it('matches reference bit-for-bit on wb-and-tone (unclamped, heavily clamped, protectSkin on/off, featherPx=0)', () => {
    const solved = harmonizeAppearance({
      width: W, height: H, rgba: scene.rgba, subject: scene.subject, protect: scene.protect,
      mode: 'wb-and-tone', maxCoreDeltaE: 25, featherPx: 3,
    });
    expect(solved.ok).toBe(true);
    if (!solved.ok) return;

    const cases: HarmonizeAppearanceParams[] = [
      solved.params,
      { ...solved.params, maxCoreDeltaE: 3 },
      { ...solved.params, maxCoreDeltaE: 3, protectSkin: false },
      { ...solved.params, featherPx: 0 },
      { ...solved.params, identity: true },
    ];
    for (const p of cases) {
      const actual = replayHarmonizeAppearance(p, { width: W, height: H, rgba: scene.rgba }, scene.subject, scene.protect);
      const expected = refReplay(p, W, H, scene.rgba, scene.subject, scene.protect);
      expectBitIdentical(actual, expected);
    }
  });

  it('matches reference bit-for-bit on directional-relight (hoisted spatial field, skin luma gradient, clamping)', () => {
    const solved = harmonizeAppearance({
      width: W, height: H, rgba: scene.rgba, subject: scene.subject, protect: scene.protect,
      mode: 'directional-relight', maxCoreDeltaE: 20, featherPx: 2.5,
    });
    expect(solved.ok).toBe(true);
    if (!solved.ok) return;
    expect(solved.params.spatial).not.toBeNull();

    for (const maxCoreDeltaE of [20, 3.5]) {
      const p: HarmonizeAppearanceParams = { ...solved.params, maxCoreDeltaE };
      const actual = replayHarmonizeAppearance(p, { width: W, height: H, rgba: scene.rgba }, scene.subject, scene.protect);
      const expected = refReplay(p, W, H, scene.rgba, scene.subject, scene.protect);
      expectBitIdentical(actual, expected);
      expect(actual.measurements.editedPixels).toBeGreaterThan(0);
    }
  });

  it('matches reference bit-for-bit with channelGain (von Kries), feathering, skin protection, and all-inside replay', () => {
    const solved = harmonizeAppearance({
      width: W, height: H, rgba: scene.rgba, subject: scene.subject, protect: scene.protect,
      mode: 'wb-and-tone', maxCoreDeltaE: 12, featherPx: 3,
    });
    expect(solved.ok).toBe(true);
    if (!solved.ok) return;

    const gainedParams: HarmonizeAppearanceParams = {
      ...solved.params,
      identity: false,
      channelGain: [0.82, 1.05, 1.38],
      lShift: 8,
      aShift: -4,
      bShift: 5,
      maxCoreDeltaE: 3,
    };
    const actual = replayHarmonizeAppearance(gainedParams, { width: W, height: H, rgba: scene.rgba }, scene.subject, scene.protect);
    const expected = refReplay(gainedParams, W, H, scene.rgba, scene.subject, scene.protect);
    expectBitIdentical(actual, expected);
    expect(actual.measurements.clampedPixels).toBeGreaterThan(0);

    // All-inside subject mask exercises CHAMFER_INF -> Number.MAX_VALUE -> ramp = 1.
    const allInside = new Uint8Array(W * H).fill(255);
    const actualAll = replayHarmonizeAppearance(gainedParams, { width: W, height: H, rgba: scene.rgba }, allInside);
    const expectedAll = refReplay(gainedParams, W, H, scene.rgba, allInside);
    expectBitIdentical(actualAll, expectedAll);
  });
});
