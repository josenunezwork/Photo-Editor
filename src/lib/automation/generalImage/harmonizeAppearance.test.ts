import { describe, expect, it } from 'vitest';
import { deltaE2000Lab, encodeLinear, srgb8ToLab, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import {
  harmonizeAppearance,
  replayHarmonizeAppearance,
  type HarmonizeAppearanceInput,
  type HarmonizeAppearanceResult,
} from './harmonizeAppearance';

// Synthetic composites only: a textured scene, a pasted rectangle carrying its own cast or lighting,
// and a protected strip inside the paste. No photographs are read.

const W = 160;
const H = 120;
const RECT = { x0: 50, y0: 30, x1: 110, y1: 90 };
const STRIP = { x0: 76, x1: 82 }; // protected 6 px column inside the paste

function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** Neutral-ish textured material in linear light, with optional scene illumination per pixel. */
function makeScene(
  width: number,
  height: number,
  illumination: (x: number, y: number) => readonly [number, number, number],
  seed = 7,
): Float64Array {
  const random = lcg(seed);
  const linear = new Float64Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // A grey material with grain and a few mildly coloured flecks so chroma statistics are non-trivial.
      const grain = 0.85 + 0.3 * random();
      const fleck = random() < 0.08 ? 1 : 0;
      const base = 0.22 * grain;
      const [ir, ig, ib] = illumination(x, y);
      const i = (y * width + x) * 3;
      linear[i] = base * (1 + 0.25 * fleck) * ir;
      linear[i + 1] = base * ig;
      linear[i + 2] = base * (1 - 0.15 * fleck) * ib;
    }
  }
  return linear;
}

function encode(linear: Float64Array, width: number, height: number): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < width * height; p++) {
    rgba[p * 4] = encodeLinear(linear[p * 3]!);
    rgba[p * 4 + 1] = encodeLinear(linear[p * 3 + 1]!);
    rgba[p * 4 + 2] = encodeLinear(linear[p * 3 + 2]!);
    rgba[p * 4 + 3] = 255;
  }
  return rgba;
}

function rectMask(width: number, height: number, scale = 1): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (let y = RECT.y0 * scale; y < RECT.y1 * scale; y++) {
    for (let x = RECT.x0 * scale; x < RECT.x1 * scale; x++) mask[y * width + x] = 255;
  }
  return mask;
}

function stripMask(width: number, height: number, scale = 1): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (let y = RECT.y0 * scale; y < RECT.y1 * scale; y++) {
    for (let x = STRIP.x0 * scale; x < STRIP.x1 * scale; x++) mask[y * width + x] = 255;
  }
  return mask;
}

/** Paste: inside the rectangle the truth texture is re-lit by a cast (per-channel linear gains). */
function pasteWithCast(
  truth: Float64Array,
  width: number,
  height: number,
  gains: readonly [number, number, number],
  scale = 1,
): Float64Array {
  const out = truth.slice();
  const mask = rectMask(width, height, scale);
  for (let p = 0; p < width * height; p++) {
    if (!mask[p]) continue;
    for (let c = 0; c < 3; c++) out[p * 3 + c] = Math.min(1, truth[p * 3 + c]! * gains[c]!);
  }
  return out;
}

const flat = () => [1, 1, 1] as const;
// Warm cast plus +0.6 EV on the pasted object (red up, blue down in linear light).
const WARM_CAST = [1.55 * 1.12, 1.55, 1.55 * 0.84] as const;

function interiorDeltaE(result: Uint8ClampedArray, truth: Uint8ClampedArray, width: number, subject: Uint8Array, protect: Uint8Array): number {
  let sum = 0;
  let count = 0;
  for (let p = 0; p < subject.length; p++) {
    if (!subject[p] || protect[p]) continue;
    const x = p % width;
    const y = Math.floor(p / width);
    if (x < RECT.x0 + 4 || x >= RECT.x1 - 4 || y < RECT.y0 + 4 || y >= RECT.y1 - 4) continue;
    sum += deltaE2000Lab(
      srgb8ToLab(result[p * 4]!, result[p * 4 + 1]!, result[p * 4 + 2]!),
      srgb8ToLab(truth[p * 4]!, truth[p * 4 + 1]!, truth[p * 4 + 2]!),
    );
    count++;
  }
  return sum / count;
}

function maxDeltaOutside(a: Uint8ClampedArray, b: Uint8ClampedArray, allowed: (p: number) => boolean): number {
  let max = 0;
  for (let p = 0; p < a.length / 4; p++) {
    if (allowed(p)) continue;
    for (let c = 0; c < 4; c++) max = Math.max(max, Math.abs(a[p * 4 + c]! - b[p * 4 + c]!));
  }
  return max;
}

function maxSubjectDeltaE(a: Uint8ClampedArray, b: Uint8ClampedArray, subject: Uint8Array): number {
  let max = 0;
  for (let p = 0; p < subject.length; p++) {
    if (!subject[p]) continue;
    max = Math.max(max, deltaE2000Lab(
      srgb8ToLab(a[p * 4]!, a[p * 4 + 1]!, a[p * 4 + 2]!),
      srgb8ToLab(b[p * 4]!, b[p * 4 + 1]!, b[p * 4 + 2]!),
    ));
  }
  return max;
}

function expectApplied(result: HarmonizeAppearanceResult): asserts result is Extract<HarmonizeAppearanceResult, { ok: true }> {
  if (!result.ok) throw new Error(`refused: ${result.reason}`);
}

function castComposite() {
  const truthLinear = makeScene(W, H, flat);
  const truth = encode(truthLinear, W, H);
  const composite = encode(pasteWithCast(truthLinear, W, H, WARM_CAST), W, H);
  const subject = rectMask(W, H);
  const protect = stripMask(W, H);
  return { truth, composite, subject, protect };
}

describe('harmonizeAppearance wb-and-tone', () => {
  it('pulls a warm, over-exposed paste toward the scene without touching outside or protected pixels', () => {
    const { truth, composite, subject, protect } = castComposite();
    const input: HarmonizeAppearanceInput = { width: W, height: H, rgba: composite, subject, protect, mode: 'wb-and-tone', maxCoreDeltaE: 20 };
    const result = harmonizeAppearance(input);
    expectApplied(result);
    const before = interiorDeltaE(composite, truth, W, subject, protect);
    const after = interiorDeltaE(result.rgba, truth, W, subject, protect);
    // eslint-disable-next-line no-console
    console.log(`[harmonize] wb-and-tone interior dE00 to truth ${before.toFixed(2)} -> ${after.toFixed(2)}; edited=${result.measurements.editedPixels} clamped=${result.measurements.clampedPixels}`);
    expect(before).toBeGreaterThan(8);
    expect(after).toBeLessThan(before * 0.5);
    expect(result.measurements.castDeltaEAfter).toBeLessThan(result.measurements.castDeltaEBefore);
    expect(result.params.identity).toBe(false);
    expect(result.params.spatial).toBeNull();
    expect(maxDeltaOutside(result.rgba, composite, p => subject[p]! >= 128 && protect[p]! < 128)).toBe(0);
    // Protected strip and alpha are untouched byte for byte.
    let protectedChanged = 0;
    for (let p = 0; p < protect.length; p++) {
      if (!protect[p]) continue;
      for (let c = 0; c < 4; c++) if (result.rgba[p * 4 + c] !== composite[p * 4 + c]) protectedChanged++;
    }
    expect(protectedChanged).toBe(0);
  });

  it('keeps every subject pixel within the stated CIEDE2000 clamp and reports how many it held back', () => {
    const { composite, subject, protect } = castComposite();
    const unclamped = harmonizeAppearance({ width: W, height: H, rgba: composite, subject, protect, mode: 'wb-and-tone', maxCoreDeltaE: 30 });
    expectApplied(unclamped);
    const freeMax = maxSubjectDeltaE(unclamped.rgba, composite, subject);
    expect(freeMax).toBeGreaterThan(4);
    const clamp = 4;
    const clamped = harmonizeAppearance({ width: W, height: H, rgba: composite, subject, protect, mode: 'wb-and-tone', maxCoreDeltaE: clamp });
    expectApplied(clamped);
    const heldMax = maxSubjectDeltaE(clamped.rgba, composite, subject);
    // eslint-disable-next-line no-console
    console.log(`[harmonize] clamp ${clamp}: unclamped max dE00 ${freeMax.toFixed(2)}, clamped max dE00 ${heldMax.toFixed(2)}, clampedPixels=${clamped.measurements.clampedPixels}`);
    expect(heldMax).toBeLessThanOrEqual(clamp);
    expect(clamped.measurements.clampedPixels).toBeGreaterThan(0);
    expect(clamped.measurements.clampedPct).toBeGreaterThan(0);
  });

  it('is deterministic: identical bytes and parameters on repeat runs', () => {
    const { composite, subject, protect } = castComposite();
    const input: HarmonizeAppearanceInput = { width: W, height: H, rgba: composite, subject, protect, mode: 'directional-relight' };
    const a = harmonizeAppearance(input);
    const b = harmonizeAppearance(input);
    expectApplied(a);
    expectApplied(b);
    expect(JSON.stringify(a.params)).toBe(JSON.stringify(b.params));
    expect(Buffer.from(a.rgba).equals(Buffer.from(b.rgba))).toBe(true);
    expect(JSON.stringify(a.measurements)).toBe(JSON.stringify(b.measurements));
  });

  it('returns the source bytes unchanged when the paste already matches the scene', () => {
    const truth = encode(makeScene(W, H, flat), W, H);
    const subject = rectMask(W, H);
    for (const mode of ['wb-and-tone', 'directional-relight'] as const) {
      const result = harmonizeAppearance({ width: W, height: H, rgba: truth, subject, mode });
      expectApplied(result);
      expect(result.params.identity).toBe(true);
      expect(Buffer.from(result.rgba).equals(Buffer.from(truth))).toBe(true);
      expect(result.measurements.changedPixels).toBe(0);
    }
  });

  it('refuses instead of guessing when the scene ring or subject is too small', () => {
    const rgba = new Uint8ClampedArray(W * H * 4).fill(128);
    const all = new Uint8Array(W * H).fill(255);
    expect(harmonizeAppearance({ width: W, height: H, rgba, subject: all, mode: 'wb-and-tone' })).toMatchObject({ ok: false });
    const none = new Uint8Array(W * H);
    expect(harmonizeAppearance({ width: W, height: H, rgba, subject: none, mode: 'wb-and-tone' })).toMatchObject({ ok: false });
    expect(() => harmonizeAppearance({ width: W, height: H, rgba, subject: none, mode: 'wb-and-tone', strength: 2 })).toThrow(RangeError);
  });
});

describe('harmonizeAppearance directional-relight', () => {
  // Scene lit from above: linear illumination falls 1.4x from the paste's top edge to its bottom edge.
  const overhead = (x: number, y: number) => {
    void x;
    const k = 1.2 * Math.exp(-Math.log(1.4) * (y - (RECT.y0 + RECT.y1) / 2) / (RECT.y1 - RECT.y0));
    return [k, k, k] as const;
  };

  function rowLogMeans(rgba: Uint8ClampedArray, subject: Uint8Array, protect: Uint8Array, skip: ReadonlySet<number>): { y: number; log: number }[] {
    const rows: { y: number; log: number }[] = [];
    for (let y = RECT.y0 + 3; y < RECT.y1 - 3; y++) {
      let sum = 0;
      let count = 0;
      for (let x = RECT.x0 + 3; x < RECT.x1 - 3; x++) {
        const p = y * W + x;
        if (!subject[p] || protect[p] || skip.has(p)) continue;
        sum += 0.2126 * SRGB8_TO_LINEAR[rgba[p * 4]!]! + 0.7152 * SRGB8_TO_LINEAR[rgba[p * 4 + 1]!]! + 0.0722 * SRGB8_TO_LINEAR[rgba[p * 4 + 2]!]!;
        count++;
      }
      rows.push({ y, log: Math.log(sum / count) });
    }
    return rows;
  }

  function slope(rows: { y: number; log: number }[]): { slope: number; r2: number } {
    const n = rows.length;
    const my = rows.reduce((s, r) => s + r.y, 0) / n;
    const ml = rows.reduce((s, r) => s + r.log, 0) / n;
    let sxy = 0; let sxx = 0; let syy = 0;
    for (const r of rows) { sxy += (r.y - my) * (r.log - ml); sxx += (r.y - my) ** 2; syy += (r.log - ml) ** 2; }
    const b = sxy / sxx;
    return { slope: b, r2: syy > 0 ? (sxy * sxy) / (sxx * syy) : 0 };
  }

  it('transfers the scene top-to-bottom gradient onto a flatly lit paste, preserving highlights', () => {
    const lit = makeScene(W, H, overhead, 11);
    // The paste is the same material lit flatly at the scene's mean level, with a few specular dots.
    const flatLit = makeScene(W, H, () => [1.2, 1.2, 1.2] as const, 11);
    const composite = lit.slice();
    const subject = rectMask(W, H);
    const protect = new Uint8Array(W * H);
    const specular: number[] = [];
    for (let p = 0; p < W * H; p++) {
      if (!subject[p]) continue;
      for (let c = 0; c < 3; c++) composite[p * 3 + c] = flatLit[p * 3 + c]!;
      const x = p % W;
      const y = Math.floor(p / W);
      if ((x - RECT.x0) % 13 === 6 && (y - RECT.y0) % 11 === 5) {
        composite[p * 3] = 0.93; composite[p * 3 + 1] = 0.93; composite[p * 3 + 2] = 0.92;
        specular.push(p);
      }
    }
    const rgba = encode(composite, W, H);
    // Row means measure the diffuse material; the specular dots are checked separately below.
    const specularSet = new Set(specular);
    const sceneSlope = slope(
      Array.from({ length: H }, (_, y) => {
        let s = 0;
        for (let x = 0; x < 30; x++) {
          const i = (y * W + x) * 3;
          s += 0.2126 * lit[i]! + 0.7152 * lit[i + 1]! + 0.0722 * lit[i + 2]!;
        }
        return { y, log: Math.log(s / 30) };
      }),
    ).slope;
    const flatResult = harmonizeAppearance({ width: W, height: H, rgba, subject, protect, mode: 'wb-and-tone' });
    const relit = harmonizeAppearance({ width: W, height: H, rgba, subject, protect, mode: 'directional-relight' });
    expectApplied(flatResult);
    expectApplied(relit);
    expect(relit.params.spatial).not.toBeNull();
    const before = slope(rowLogMeans(rgba, subject, protect, specularSet));
    const wb = slope(rowLogMeans(flatResult.rgba, subject, protect, specularSet));
    const after = slope(rowLogMeans(relit.rgba, subject, protect, specularSet));
    // eslint-disable-next-line no-console
    console.log(`[harmonize] scene slope ${sceneSlope.toFixed(5)}; paste slope before ${before.slope.toFixed(5)}, wb-and-tone ${wb.slope.toFixed(5)}, relit ${after.slope.toFixed(5)} (R2 ${after.r2.toFixed(3)}, fit R2 ${relit.measurements.directionalR2.toFixed(3)})`);
    expect(Math.abs(before.slope)).toBeLessThan(Math.abs(sceneSlope) * 0.2);
    expect(Math.abs(wb.slope)).toBeLessThan(Math.abs(sceneSlope) * 0.2);
    // Light comes from the top: brightness falls with y, like the scene.
    expect(after.slope).toBeLessThan(0);
    expect(after.slope / sceneSlope).toBeGreaterThan(0.5);
    expect(after.r2).toBeGreaterThanOrEqual(0.85);
    // Specular highlights (Y > 0.85) are held near their source value.
    for (const p of specular) {
      const y = 0.2126 * SRGB8_TO_LINEAR[relit.rgba[p * 4]!]! + 0.7152 * SRGB8_TO_LINEAR[relit.rgba[p * 4 + 1]!]! + 0.0722 * SRGB8_TO_LINEAR[relit.rgba[p * 4 + 2]!]!;
      expect(y).toBeGreaterThan(0.85);
    }
  });
});

describe('replayHarmonizeAppearance at native resolution', () => {
  it('replays the working-size parameters on a 2x native image with the same look, scope and clamp', () => {
    const scale = 2;
    const NW = W * scale;
    const NH = H * scale;
    const truthNative = makeScene(NW, NH, flat, 23);
    const compositeNative = encode(pasteWithCast(truthNative, NW, NH, WARM_CAST, scale), NW, NH);
    const subjectNative = rectMask(NW, NH, scale);
    const protectNative = stripMask(NW, NH, scale);
    // Working copy: 2x2 box average in linear light.
    const working = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        for (let c = 0; c < 3; c++) {
          let s = 0;
          for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) s += SRGB8_TO_LINEAR[compositeNative[((y * 2 + dy) * NW + x * 2 + dx) * 4 + c]!]!;
          working[(y * W + x) * 4 + c] = encodeLinear(s / 4);
        }
        working[(y * W + x) * 4 + 3] = 255;
      }
    }
    const maxCoreDeltaE = 6;
    const preview = harmonizeAppearance({ width: W, height: H, rgba: working, subject: rectMask(W, H), protect: stripMask(W, H), mode: 'directional-relight', maxCoreDeltaE });
    expectApplied(preview);
    // Parameters survive a JSON round trip (they are what a Keep would store).
    const params = JSON.parse(JSON.stringify(preview.params)) as typeof preview.params;
    const native = replayHarmonizeAppearance(params, { width: NW, height: NH, rgba: compositeNative }, subjectNative, protectNative);
    expect(maxDeltaOutside(native.rgba, compositeNative, p => subjectNative[p]! >= 128 && protectNative[p]! < 128)).toBe(0);
    expect(maxSubjectDeltaE(native.rgba, compositeNative, subjectNative)).toBeLessThanOrEqual(maxCoreDeltaE);
    // Down-sample the native replay and compare it with the preview on the subject interior.
    let diff = 0;
    let count = 0;
    for (let y = RECT.y0 + 3; y < RECT.y1 - 3; y++) {
      for (let x = RECT.x0 + 3; x < RECT.x1 - 3; x++) {
        if (x >= STRIP.x0 - 1 && x < STRIP.x1 + 1) continue;
        for (let c = 0; c < 3; c++) {
          let s = 0;
          for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) s += SRGB8_TO_LINEAR[native.rgba[((y * 2 + dy) * NW + x * 2 + dx) * 4 + c]!]!;
          diff += Math.abs(encodeLinear(s / 4) - preview.rgba[(y * W + x) * 4 + c]!);
          count++;
        }
      }
    }
    const mae = diff / count;
    // eslint-disable-next-line no-console
    console.log(`[harmonize] native replay vs preview interior MAE ${mae.toFixed(3)} codes; native edited=${native.measurements.editedPixels}`);
    expect(mae).toBeLessThan(1.5);
    expect(native.measurements.editedPixels).toBeGreaterThan(preview.measurements.editedPixels * 3);
  });
});
