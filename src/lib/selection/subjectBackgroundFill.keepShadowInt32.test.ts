import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as morphology from '@/lib/marketplace/morphology';
import { estimateStudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import {
  frameRenderHelpersForTest, frameSubjectOnBackground, replaceSubjectBackground, type FramedSubjectInput, type SubjectBackgroundFillOptions,
} from './subjectBackgroundFill';

// The keep-shadow routes of `replaceSubjectBackground` and `frameSubjectOnBackground` read their squared distance field
// from an Int32 plane (4 B/px) instead of a Float64 one. The reference run makes `squaredDistanceTransformInto` hand back
// the Float64 transform, so every distance plane in the file is Float64 exactly as it was; the lean run uses the real
// Int32 plane. Output RGBA, alpha and shadow footprint must be the same bytes. Synthetic pixels only.

let reference = false;
vi.mock('@/lib/marketplace/morphology', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/marketplace/morphology')>();
  return {
    ...original,
    squaredDistanceTransform: vi.fn(original.squaredDistanceTransform),
    squaredDistanceTransformInto: vi.fn((sites: Uint8Array, w: number, h: number, out: Int32Array) =>
      (reference ? original.squaredDistanceTransform(sites, w, h) : original.squaredDistanceTransformInto(sites, w, h, out))),
  };
});

const into = () => vi.mocked(morphology.squaredDistanceTransformInto);
const f64 = () => vi.mocked(morphology.squaredDistanceTransform);

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A sweep backdrop with one ellipse product, optional floor shade under it, optional dark rule inside the shade. */
function frame(seed: number): { opts: SubjectBackgroundFillOptions; shade: Uint8Array; features: string[] } {
  const rnd = mulberry32(seed * 6151 + 7);
  const pick = (p: number) => rnd() < p;
  const width = 160 + Math.floor(rnd() * 60), height = 160 + Math.floor(rnd() * 60);
  const base = 205 + Math.floor(rnd() * 35), rule = pick(0.4), soft = pick(0.3) ? 0 : 0.5 + rnd() * 4;
  const cx = width * (0.4 + rnd() * 0.2), cy = height * (0.35 + rnd() * 0.15);
  const rx = width * (0.15 + rnd() * 0.15), ry = height * (0.18 + rnd() * 0.15);
  const col = [Math.floor(rnd() * 200), Math.floor(rnd() * 200), Math.floor(rnd() * 200)];
  const rgba = new Uint8Array(width * height * 4), subjectAlpha = new Uint8Array(width * height), shade = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x, p = i * 4;
      let bg = base + Math.round(12 * (y / height));
      const footY = cy + ry;
      if (y > footY && y < footY + height * 0.12 && Math.abs(x - cx) < rx * 1.2) {
        bg -= Math.round(34 * (1 - (y - footY) / (height * 0.12)));
        shade[i] = 255;
        if (rule && y % 7 === 0 && Math.abs(x - cx) < rx) bg -= 40;
      }
      const dx = (x - cx) / rx, dy = (y - cy) / ry, r = Math.sqrt(dx * dx + dy * dy);
      const a = soft === 0 ? (r <= 1 ? 1 : 0) : Math.max(0, Math.min(1, (1 - r) * Math.min(rx, ry) / soft + 0.5));
      for (let c = 0; c < 3; c += 1) {
        rgba[p + c] = Math.max(0, Math.min(255, Math.round(a * (col[c]! + ((x * 3 + y) & 15)) + (1 - a) * Math.min(255, bg + c) + (rnd() - 0.5) * 3)));
      }
      rgba[p + 3] = 255;
      subjectAlpha[i] = Math.round(a * 255);
    }
  }
  const sweep = pick(0.92) ? estimateStudioSweepField({ width, height, data: rgba }) : null;
  const filter = pick(0.5), glass = pick(0.3);
  const opts: SubjectBackgroundFillOptions = {
    width, height, rgba, subjectAlpha, sweep, shadow: 'keep',
    background: pick(0.6) ? [255, 255, 255] : [210, 214, 226],
    filterStudioShadowStrokes: filter, refractiveTrimap: glass, glassBodyOnlyWhenRecognised: pick(0.5),
  };
  return { opts, shade, features: [sweep ? 'sweep' : 'no-sweep', filter ? 'filter' : 'plain', glass ? 'glass' : 'opaque', rule ? 'rule' : '', soft ? 'soft' : 'hard'].filter(Boolean) };
}

function run<T>(fn: () => T): { lean: T; ref: T } {
  reference = false;
  const lean = fn();
  reference = true;
  try { return { lean, ref: fn() }; } finally { reference = false; }
}

function same(a: Uint8Array | Float32Array, b: Uint8Array | Float32Array, label: string): void {
  expect(Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength)), label).toBe(true);
}

describe('keep-shadow routes with an Int32 distance field', () => {
  beforeEach(() => { into().mockClear(); f64().mockClear(); reference = false; });

  it('replaceSubjectBackground: same bytes as the Float64 field on 200 seeded frames, and the keep field is Int32', () => {
    const seen = new Map<string, number>();
    let shadowPixels = 0;
    for (let seed = 0; seed < 200; seed += 1) {
      const { opts, features } = frame(seed);
      for (const f of features) seen.set(f, (seen.get(f) ?? 0) + 1);
      const { lean, ref } = run(() => replaceSubjectBackground(opts));
      same(lean.rgba, ref.rgba, `seed ${seed} rgba`);
      same(lean.alpha, ref.alpha, `seed ${seed} alpha`);
      same(lean.shadowFootprint, ref.shadowFootprint, `seed ${seed} footprint`);
      expect(lean.shadowStrokeDetected, `seed ${seed} stroke`).toBe(ref.shadowStrokeDetected);
      for (const v of lean.shadowFootprint) shadowPixels += v;
    }
    console.log(`keepShadowInt32 replace coverage: ${[...seen].map(([k, v]) => `${k}=${v}`).join(' ')}; footprint px ${shadowPixels}`);
    for (const f of ['sweep', 'no-sweep', 'filter', 'plain', 'glass', 'opaque', 'rule']) expect(seen.get(f) ?? 0, f).toBeGreaterThanOrEqual(10);
    expect(shadowPixels).toBeGreaterThan(1000);
  });

  it('replaceSubjectBackground: the keep route takes exactly one more Int32 plane than shadow none, and no Float64 one', () => {
    const { opts } = frame(3);
    const sweepOpts = { ...opts, sweep: estimateStudioSweepField({ width: opts.width, height: opts.height, data: opts.rgba }) };
    replaceSubjectBackground({ ...sweepOpts, shadow: 'none' });
    const none = into().mock.calls.length, noneF64 = f64().mock.calls.length;
    into().mockClear(); f64().mockClear();
    replaceSubjectBackground({ ...sweepOpts, shadow: 'keep' });
    expect(into().mock.calls.length - none).toBe(1);
    expect(f64().mock.calls.length - noneF64).toBe(0);
  });

  it('frameSubjectOnBackground: same bytes as the Float64 field on 200 seeded frames, and the keep field is Int32', () => {
    let shadowPixels = 0, cast = 0;
    for (let seed = 0; seed < 200; seed += 1) {
      const { opts, shade, features } = frame(seed + 1000);
      const rnd = mulberry32(seed + 5);
      const size = 110 + Math.floor(rnd() * 80);
      const withCast = seed % 3 === 0;
      const input: FramedSubjectInput = {
        ...opts, targetSize: { width: size, height: size + Math.floor(rnd() * 20) },
        ...(withCast ? { castShadow: { width: opts.width, height: opts.height, alpha: shade, backdrop: [225, 225, 225] as const } } : {}),
      };
      if (withCast) cast += 1;
      const { lean, ref } = run(() => frameSubjectOnBackground(input, false));
      same(lean.rgba, ref.rgba, `seed ${seed} [${features.join(' ')}] rgba`);
      same(lean.alpha, ref.alpha, `seed ${seed} alpha`);
      same(lean.shadowFootprint, ref.shadowFootprint, `seed ${seed} footprint`);
      expect(lean.shadowStrokeDetected, `seed ${seed} stroke`).toBe(ref.shadowStrokeDetected);
      for (const v of lean.shadowFootprint) shadowPixels += v;
    }
    console.log(`keepShadowInt32 frame: cast-shadow frames ${cast}; footprint px ${shadowPixels}`);
    expect(cast).toBeGreaterThanOrEqual(20);
    expect(shadowPixels).toBeGreaterThan(1000);
  });

  it('frameSubjectOnBackground: the keep route takes one more Int32 plane than shadow none, and no Float64 one', () => {
    const { opts } = frame(1003);
    const sweep = estimateStudioSweepField({ width: opts.width, height: opts.height, data: opts.rgba });
    const input: FramedSubjectInput = { ...opts, sweep, targetSize: { width: 140, height: 140 } };
    frameSubjectOnBackground({ ...input, shadow: 'none' }, false);
    const none = into().mock.calls.length, noneF64 = f64().mock.calls.length;
    into().mockClear(); f64().mockClear();
    // The Int32 plane comes from `squaredDistanceTransformInto` or, on the fast path, the in-place grown-box transform.
    const boxedBefore = frameRenderHelpersForTest.frameBoxCalls.distanceBoxed;
    frameSubjectOnBackground({ ...input, shadow: 'keep' }, false);
    const boxed = frameRenderHelpersForTest.frameBoxCalls.distanceBoxed - boxedBefore;
    expect(into().mock.calls.length - none + boxed).toBe(1);
    expect(f64().mock.calls.length - noneF64).toBe(0);
  });

  it('the no-site sentinel (46341 as a distance) and a single corner site both answer like Float64 Infinity', () => {
    const width = 90, height = 70, n = width * height;
    const rgba = new Uint8Array(n * 4).fill(228);
    for (let i = 0; i < n; i += 1) rgba[i * 4 + 3] = 255;
    const sweep = estimateStudioSweepField({ width, height, data: rgba });
    const empty = new Uint8Array(n);
    const corner = new Uint8Array(n);
    corner[0] = 255; rgba[0] = 30; rgba[1] = 30; rgba[2] = 30;
    for (const [label, subjectAlpha] of [['no site', empty], ['corner site', corner]] as const) {
      for (const filter of [false, true]) {
        const opts: SubjectBackgroundFillOptions = { width, height, rgba, subjectAlpha, sweep, shadow: 'keep', filterStudioShadowStrokes: filter };
        const { lean, ref } = run(() => replaceSubjectBackground(opts));
        same(lean.rgba, ref.rgba, `${label} filter=${filter} rgba`);
        same(lean.alpha, ref.alpha, `${label} filter=${filter} alpha`);
        same(lean.shadowFootprint, ref.shadowFootprint, `${label} filter=${filter} footprint`);
      }
    }
    // No site: the half matte is empty, so the Int32 plane is the sentinel everywhere, and it exceeds any reach bound.
    expect(Math.sqrt(morphology.SQUARED_DISTANCE_NO_SITE)).toBeGreaterThan(Math.max(width, height) * 0.065 + 1);
    expect(Math.sqrt(morphology.SQUARED_DISTANCE_NO_SITE) ** 2).toBeGreaterThan(2 ** 30);
  });
});
