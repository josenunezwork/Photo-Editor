import { afterEach, describe, expect, it } from 'vitest';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { squaredDistanceTransform } from '@/lib/marketplace/morphology';
import { estimateStudioSweepField, sampleStudioSweepAt, type StudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import {
  decontaminateSubjectForeground, ENCLOSED_GAP_MIN_SHARE, findEnclosedBackdrop, frameRenderHelpersForTest, setFrameFastPathsForTest,
} from './subjectBackgroundFill';
import { measureRefractiveRimProfiles, withinRefractiveRim } from './subjectMattePreparation';

// `decontaminateSubjectForeground` visits only the box around the subject, samples each studio-sweep cell once per
// sweep row, scans for the rim band only near the half-covered pixels, and finds the look runner's opaque body by
// stamping discs along the outline instead of a whole-frame distance transform. Every output must stay the same byte:
// seeded synthetic scenes (glass and opaque, rim on and off, sweep fitted at full and working size, noisy mattes that
// overflow the stamp budget) are compared with a private copy of the function as it was before (below the tests).
// Synthetic pixels only.

const { coverageBounds, decontamFastPathCalls, findBackdropFlecks, islandsWithin, nearOutsideWithin, openGaps } = frameRenderHelpersForTest;
const WHITE = [255, 255, 255] as const;
const squaredDistanceLean = (sites: Uint8Array, width: number, height: number) => squaredDistanceTransform(sites, width, height);

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Box-averages RGBA8 by an integer factor, so a sweep can be fitted on a smaller working copy as the Method path does. */
function shrink(rgba: Uint8Array, width: number, height: number, factor: number) {
  const w = Math.floor(width / factor), h = Math.floor(height / factor), data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) for (let c = 0; c < 4; c += 1) {
    let sum = 0;
    for (let dy = 0; dy < factor; dy += 1) for (let dx = 0; dx < factor; dx += 1) sum += rgba[((y * factor + dy) * width + x * factor + dx) * 4 + c]!;
    data[(y * w + x) * 4 + c] = Math.round(sum / (factor * factor));
  }
  return { width: w, height: h, data };
}

interface Scene {
  readonly width: number; readonly height: number; readonly rgba: Uint8Array; readonly subjectAlpha: Uint8Array;
  readonly sweep: StudioSweepField | null; readonly glass: boolean;
}

/** A lit sweep with a soft product (pale, coloured or glass), an optional closed-over handle hole, edge contact and matte noise. */
function scene(seed: number): Scene {
  const random = mulberry32(seed);
  // The sweep model needs at least 160 px a side, so a sweep fitted on a half-size working copy needs a scene twice that.
  const pick = random(), coarse = pick >= 0.45 && pick < 0.85;
  const span = coarse ? 330 : 160;
  const width = span + Math.floor(random() * span * 0.3), height = span + Math.floor(random() * span * 0.3);
  const rgba = new Uint8Array(width * height * 4), subjectAlpha = new Uint8Array(width * height);
  const kind = Math.floor(random() * 3); // 0 coloured, 1 pale, 2 glass
  const edge = random() < 0.2;
  const cx = width * (0.35 + random() * 0.3), cy = height * (0.35 + random() * 0.3);
  const rx = width * (0.15 + random() * 0.2), ry = edge ? height : height * (0.15 + random() * 0.2);
  const soft = random() < 0.2 ? 0.01 : 0.6 + random() * 3;
  const hole = random() < 0.5, hr = Math.min(rx, ry) * (0.25 + random() * 0.2);
  const noise = random() < 0.15 ? 0.04 + random() * 0.2 : 0;
  const base = 205 + Math.floor(random() * 45), tilt = Math.floor(random() * 14);
  const body = [Math.floor(random() * 256), Math.floor(random() * 256), Math.floor(random() * 256)];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x, p = i * 4;
      const dx = (x - cx) / rx, dy = (y - cy) / ry;
      let a = Math.max(0, Math.min(1, (1 - Math.sqrt(dx * dx + dy * dy)) * Math.min(rx, ry) / soft + 0.5));
      const inHole = hole && Math.hypot(x - cx, y - cy) < hr;
      const backdrop = base + Math.round((tilt * y) / height);
      const seen = inHole ? 0 : a;
      for (let c = 0; c < 3; c += 1) {
        const product = kind === 2 ? backdrop - 3 - c + ((x + y) & 3) : kind === 1 ? Math.min(255, backdrop - 6 + ((x * 3 + c) & 3))
          : body[c]! + ((x * 3 + y * 5 + c * 11) & 15) - 8;
        rgba[p + c] = Math.max(0, Math.min(255, Math.round(seen * product + (1 - seen) * backdrop + (random() - 0.5) * 3)));
      }
      rgba[p + 3] = 255;
      if (noise && a > 0.5 && random() < noise) a = random() * 0.9;
      subjectAlpha[i] = Math.round(a * 255);
    }
  }
  const sweep = pick < 0.45 ? estimateStudioSweepField({ width, height, data: rgba })
    : coarse ? estimateStudioSweepField(shrink(rgba, width, height, 2)) : null;
  return { width, height, rgba, subjectAlpha, sweep, glass: kind === 2 };
}

type Options = Parameters<typeof decontaminateSubjectForeground>[0];

function variants(s: Scene, seed: number): { label: string; input: Options }[] {
  const random = mulberry32(seed ^ 0x9e3779b9);
  const toneLuts = [0, 1, 2].map((c) => Uint8Array.from({ length: 256 }, (_, v) => Math.min(255, Math.round(v * (0.9 + c * 0.05) + 6)))) as
    unknown as [Uint8Array, Uint8Array, Uint8Array];
  const straight = s.rgba.slice();
  for (let i = 0; i < s.subjectAlpha.length; i += 1) if (s.subjectAlpha[i]! > 0 && s.subjectAlpha[i]! < 255) straight[i * 4 + 3] = s.subjectAlpha[i]!;
  const background: [number, number, number] = [Math.floor(random() * 256), Math.floor(random() * 256), Math.floor(random() * 256)];
  const base = { width: s.width, height: s.height, rgba: s.rgba, subjectAlpha: s.subjectAlpha, sweep: s.sweep };
  return [
    { label: 'plain', input: { ...base } },
    { label: 'grey→white', input: { ...base, background: [255, 255, 255] } },
    { label: 'coloured', input: { ...base, background } },
    { label: 'look runner', input: { ...base, glassBodyOnlyWhenRecognised: true, toneLuts: random() < 0.5 ? toneLuts : null } },
    { label: 'look runner coloured', input: { ...base, glassBodyOnlyWhenRecognised: true, background } },
    { label: 'refractive', input: { ...base, refractiveTrimap: true, toneLuts } },
    { label: 'refractive look runner', input: { ...base, refractiveTrimap: true, glassBodyOnlyWhenRecognised: true, background } },
    { label: 'opaque interior', input: { ...base, preserveOpaqueInterior: true, background } },
    { label: 'straight alpha', input: { ...base, rgba: straight, sourceHasStraightAlpha: true, background } },
    { label: 'tone', input: { ...base, toneLuts, background } },
  ];
}

function same(a: ArrayBufferView | null | undefined, b: ArrayBufferView | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  const x = new Uint8Array(a.buffer, a.byteOffset, a.byteLength), y = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  if (x.length !== y.length) return false;
  for (let i = 0; i < x.length; i += 1) if (x[i] !== y[i]) return false;
  return true;
}

afterEach(() => setFrameFastPathsForTest(true));

describe('decontaminateSubjectForeground fast paths', () => {
  it('decontaminates seeded scenes through every option path byte-identically to the reference', () => {
    const before = { ...decontamFastPathCalls };
    let cases = 0, glassTouched = 0, rimLowered = 0, enclosedFound = 0, bodyAltered = 0, sweptCoarse = 0;
    for (let seed = 1; seed <= 40; seed += 1) {
      const s = scene(seed);
      if (s.sweep && s.sweep.width < s.width) sweptCoarse += 1;
      for (const { label, input } of variants(s, seed)) {
        const got = decontaminateSubjectForeground(input);
        const want = referenceDecontaminate(input);
        const tag = `seed ${seed} ${label}`;
        expect(same(got.foreground, want.foreground), `${tag} foreground`).toBe(true);
        expect(same(got.alpha, want.alpha), `${tag} alpha`).toBe(true);
        expect(same(got.glassModified, want.glassModified), `${tag} glass`).toBe(true);
        expect(got.bodyAltered, tag).toBe(want.bodyAltered);
        cases += 1;
        if (want.glassModified?.some((v) => v === 1)) glassTouched += 1;
        if (want.bodyAltered) bodyAltered += 1;
        if (!input.preserveOpaqueInterior && !input.refractiveTrimap) {
          for (let i = 0; i < want.alpha.length; i += 1) {
            if (want.alpha[i]! < input.subjectAlpha[i]! / 255 - 1e-6) { rimLowered += 1; break; }
          }
        }
      }
      if (s.sweep) {
        const reach = Math.max(3, Math.max(2, Math.min(10, Math.round(Math.min(s.width, s.height) / 400))));
        const args = { width: s.width, height: s.height, rgba: s.rgba, subjectAlpha: s.subjectAlpha, sweep: s.sweep, reach };
        const got = findEnclosedBackdrop(args), want = referenceEnclosedBackdrop(args);
        expect(same(got, want), `seed ${seed} enclosed`).toBe(true);
        if (want) enclosedFound += 1;
      }
    }
    const calls = Object.fromEntries(Object.entries(decontamFastPathCalls).map(([k, v]) => [k, v - before[k as keyof typeof before]]));
    console.info('decontam fast paths', JSON.stringify({ cases, glassTouched, rimLowered, enclosedFound, bodyAltered, sweptCoarse, calls }));
    // Every fast path ran, and the scenes reached the branches it feeds.
    expect(calls.glassCellCache).toBeGreaterThan(50);
    expect(calls.enclosedCellCache).toBeGreaterThan(20);
    expect(calls.bodyStamped).toBeGreaterThan(20);
    expect(calls.bodyTransformed).toBeGreaterThan(0);
    expect(glassTouched).toBeGreaterThan(20);
    expect(rimLowered).toBeGreaterThan(20);
    expect(enclosedFound).toBeGreaterThan(3);
    expect(sweptCoarse).toBeGreaterThan(10);
  });

  it('marks the pixels within reach of the outline exactly as the distance transform does', () => {
    const random = mulberry32(7);
    let checked = 0, nulls = 0;
    for (let k = 0; k < 80; k += 1) {
      const width = 1 + Math.floor(random() * 70), height = 1 + Math.floor(random() * 70), n = width * height;
      const coverage = new Uint8Array(n);
      const mode = k % 4;
      const cx = random() * width, cy = random() * height, r = random() * Math.max(width, height) * 0.6;
      for (let i = 0; i < n; i += 1) {
        const x = i % width, y = Math.floor(i / width);
        const inside = mode === 0 ? Math.hypot(x - cx, y - cy) < r : mode === 1 ? random() < 0.9 : mode === 2 ? true : Math.hypot(x - cx, y - cy) < r && random() < 0.97;
        coverage[i] = inside ? 250 + Math.floor(random() * 6) : Math.floor(random() * 250);
      }
      const reachSq = [36, 49, 100, 144, 196, 400, 37, 50][k % 8]!;
      const near = nearOutsideWithin(coverage, width, height, 250, reachSq);
      if (!near) { nulls += 1; continue; }
      const outside = new Uint8Array(n);
      for (let i = 0; i < n; i += 1) if (coverage[i]! < 250) outside[i] = 1;
      const depth = squaredDistanceTransform(outside, width, height);
      for (let i = 0; i < n; i += 1) {
        if (coverage[i]! < 250) continue;
        expect(near[i] === 1, `case ${k} pixel ${i}`).toBe(depth[i]! <= reachSq);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(20000);
    expect(nulls).toBeGreaterThan(0);
  });

  it('decides the look runner\'s altered body at and just past the body reach as the transform does', () => {
    const verdicts = new Set<string>();
    for (const span of [11, 12, 13, 14, 15]) {
      // A dark column `span` px wide with a soft centre column (inside the 250 outline) that the unmix darkens.
      const width = 40, height = 80, rgba = new Uint8Array(width * height * 4).fill(235), subjectAlpha = new Uint8Array(width * height);
      const left = 15, centre = left + Math.floor(span / 2);
      for (let y = 10; y <= 70; y += 1) {
        for (let x = left; x < left + span; x += 1) {
          const i = y * width + x;
          rgba[i * 4] = 20; rgba[i * 4 + 1] = 20; rgba[i * 4 + 2] = 20;
          subjectAlpha[i] = x === centre ? 252 : 255;
        }
      }
      const input = { width, height, rgba, subjectAlpha, glassBodyOnlyWhenRecognised: true };
      const got = decontaminateSubjectForeground(input), want = referenceDecontaminate(input);
      expect(got.bodyAltered, `span ${span}`).toBe(want.bodyAltered);
      expect(same(got.foreground, want.foreground), `span ${span} foreground`).toBe(true);
      verdicts.add(String(want.bodyAltered));
    }
    expect([...verdicts].sort()).toEqual(['true', 'undefined']);
  });

  it('bounds the covered pixels', () => {
    const coverage = new Uint8Array(7 * 5);
    expect(coverageBounds(coverage, 7, 5, 1, 1)).toEqual({ x0: 0, x1: -1, y0: 0, y1: -1 });
    coverage[2 * 7 + 3] = 200; coverage[3 * 7 + 5] = 100;
    expect(coverageBounds(coverage, 7, 5, 1, 0)).toEqual({ x0: 3, x1: 5, y0: 2, y1: 3 });
    expect(coverageBounds(coverage, 7, 5, 128, 1)).toEqual({ x0: 2, x1: 4, y0: 1, y1: 3 });
    expect(coverageBounds(coverage, 7, 5, 1, 9)).toEqual({ x0: 0, x1: 6, y0: 0, y1: 4 });
  });
});

// ---- Reference: `decontaminateSubjectForeground` and `findEnclosedBackdrop` as they were before the fast paths. ----

const ALPHA_SNAP = 1e-6;
const RIM_MIN_CONTRAST = 0.025;
const RIM_MAX_RESIDUAL = 0.004;
const RIM_MIN_BACKDROP_CHANGE = 0.02;
const RIM_HALO_MAX_GAIN = 1.35;
const RIM_HALO_MAX_SPREAD = 0.1;
const RIM_HALO_MIN_BACKDROP_CHANGE = 0.1;
const BODY_ALTERED_LEVELS = 16, BODY_ALTERED_SHARE = 0.005;
const ENCLOSED_BACKDROP_CONTRAST = 0.75;
const ENCLOSED_BACKDROP_OPEN = 0.1;
const COMPASS_DIRS = [
  [-1, 0], [1, 0], [0, -1], [0, 1],
  [-1, -1], [1, -1], [-1, 1], [1, 1],
] as const;

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - edge0) / Math.max(1e-6, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function linearBackground(background: readonly [number, number, number]): readonly [number, number, number] {
  return [SRGB8_TO_LINEAR[background[0]]!, SRGB8_TO_LINEAR[background[1]]!, SRGB8_TO_LINEAR[background[2]]!];
}

function unitCoverage(coverage8: Uint8Array): Float32Array {
  const out = new Float32Array(coverage8.length);
  for (let i = 0; i < out.length; i += 1) out[i] = coverage8[i]! / 255;
  return out;
}

function subjectRimDepth(width: number, height: number): number {
  return Math.max(2, Math.min(8, Math.min(width, height) / 500));
}

function subjectRimDepthSq(width: number, height: number, subjectAlpha: Uint8Array, rimDepth: number): Uint8Array {
  const depthSq = new Uint8Array(width * height);
  for (let i = 0; i < depthSq.length; i += 1) if (subjectAlpha[i]! >= 128) depthSq[i] = 255;
  const radius = Math.floor(rimDepth), limitSq = rimDepth * rimDepth;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (depthSq[i] !== 0) continue;
      const beside = (x > 0 && subjectAlpha[i - 1]! >= 128) || (x + 1 < width && subjectAlpha[i + 1]! >= 128)
        || (y > 0 && subjectAlpha[i - width]! >= 128) || (y + 1 < height && subjectAlpha[i + width]! >= 128);
      if (!beside) continue;
      const y0 = Math.max(0, y - radius), y1 = Math.min(height - 1, y + radius);
      const x0 = Math.max(0, x - radius), x1 = Math.min(width - 1, x + radius);
      for (let ny = y0; ny <= y1; ny += 1) {
        for (let nx = x0; nx <= x1; nx += 1) {
          const d = (nx - x) * (nx - x) + (ny - y) * (ny - y), j = ny * width + nx;
          if (d <= limitSq && d < depthSq[j]!) depthSq[j] = d;
        }
      }
    }
  }
  return depthSq;
}

function isBackdropHalo(rgba: Uint8Array, p: number, bgLin: Float64Array): boolean {
  let gMin = Infinity, gMax = -Infinity;
  for (let c = 0; c < 3; c += 1) {
    const gain = SRGB8_TO_LINEAR[rgba[p + c]!]! / Math.max(0.02, bgLin[c]!);
    gMin = Math.min(gMin, gain); gMax = Math.max(gMax, gain);
  }
  return gMin >= 0.99 && gMax <= RIM_HALO_MAX_GAIN && gMax - gMin <= RIM_HALO_MAX_SPREAD;
}

function referenceEnclosedBackdrop(input: {
  readonly width: number; readonly height: number; readonly rgba: Uint8Array | Uint8ClampedArray;
  readonly subjectAlpha: Uint8Array; readonly sweep: StudioSweepField; readonly reach: number;
}): Uint8Array | null {
  const { width, height, rgba, subjectAlpha, sweep, reach } = input;
  const n = width * height;
  const diff = new Uint8Array(n), label = new Int32Array(n), dist = new Uint8Array(n).fill(255);
  const threshold = sweep.sweepThreshold;
  const { gw, grid, x0T, x1T, fxT } = sweep;
  const sxScale = sweep.width / width, syScale = sweep.height / height;
  // The sweep is sampled as `sampleStudioSweepAt` does, with the same products in the same order, but the row's grid
  // rows and weights are read once per row.
  for (let y = 0; y < height; y += 1) {
    const wy = Math.min(sweep.height - 1, Math.floor((y + 0.5) * syScale));
    const y0 = sweep.y0T[wy]!, y1 = sweep.y1T[wy]!, fy = sweep.fyT[wy]!, gy = 1 - fy;
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      if (subjectAlpha[i]! < 200) { diff[i] = 255; continue; }
      const wx = Math.min(sweep.width - 1, Math.floor((x + 0.5) * sxScale));
      const x0 = x0T[wx]!, x1 = x1T[wx]!, fx = fxT[wx]!, gx = 1 - fx;
      const i00 = (y0 * gw + x0) * 3, i01 = (y0 * gw + x1) * 3, i10 = (y1 * gw + x0) * 3, i11 = (y1 * gw + x1) * 3;
      let d = 0;
      for (let c = 0; c < 3; c += 1) {
        const b = (grid[i00 + c]! * gx + grid[i01 + c]! * fx) * gy + (grid[i10 + c]! * gx + grid[i11 + c]! * fx) * fy;
        d = Math.max(d, Math.abs(rgba[i * 4 + c]! - b));
      }
      diff[i] = Math.min(254, Math.round(d));
    }
  }
  // Label each close-matching patch, then walk outward `reach` pixels carrying the label, past the soft edge.
  // One Int32 plane holds both the visit queue (from the front) and the flood's stack (from the back): a pixel is on
  // at most one of them, so they never meet. Neighbours go left, right, up, down, the order labels and steps rely on.
  const queue = new Int32Array(n);
  let tail = 0, top = n, labels = 0;
  for (let seed = 0; seed < n; seed += 1) {
    if (label[seed] || diff[seed]! > threshold) continue;
    labels += 1;
    label[seed] = labels;
    queue[--top] = seed;
    while (top < n) {
      const i = queue[top++]!;
      dist[i] = 0;
      queue[tail++] = i;
      const x = i % width;
      if (x > 0 && !label[i - 1] && diff[i - 1]! <= threshold) { label[i - 1] = labels; queue[--top] = i - 1; }
      if (x < width - 1 && !label[i + 1] && diff[i + 1]! <= threshold) { label[i + 1] = labels; queue[--top] = i + 1; }
      if (i >= width && !label[i - width] && diff[i - width]! <= threshold) { label[i - width] = labels; queue[--top] = i - width; }
      if (i + width < n && !label[i + width] && diff[i + width]! <= threshold) { label[i + width] = labels; queue[--top] = i + width; }
    }
  }
  if (!labels) return null;
  const ring = new Uint32Array(labels + 1), open = new Uint32Array(labels + 1), product = new Uint32Array(labels + 1), size = new Uint32Array(labels + 1);
  const productArea = subjectAlpha.reduce((sum, a) => sum + (a >= 200 ? 1 : 0), 0);
  for (let i = 0; i < tail; i += 1) size[label[queue[i]!]!]! += 1;
  for (let head = 0; head < tail; head += 1) {
    const i = queue[head]!, step = dist[i]!;
    if (step === reach) {
      ring[label[i]!]! += 1;
      if (diff[i] === 255) open[label[i]!]! += 1;
      else if (diff[i]! > sweep.sweepThreshold + 24) product[label[i]!]! += 1;
      continue;
    }
    const x = i % width, l = label[i]!, next = step + 1;
    if (x > 0 && dist[i - 1] === 255) { dist[i - 1] = next; label[i - 1] = l; queue[tail++] = i - 1; }
    if (x < width - 1 && dist[i + 1] === 255) { dist[i + 1] = next; label[i + 1] = l; queue[tail++] = i + 1; }
    if (i >= width && dist[i - width] === 255) { dist[i - width] = next; label[i - width] = l; queue[tail++] = i - width; }
    if (i + width < n && dist[i + width] === 255) { dist[i + width] = next; label[i + width] = l; queue[tail++] = i + width; }
  }
  // `diff` is not read again, so the result mask reuses it instead of a fifth plane.
  const gap = new Uint8Array(labels + 1);
  for (let l = 1; l <= labels; l += 1) {
    if (!ring[l] || size[l]! < productArea * ENCLOSED_GAP_MIN_SHARE || open[l]! > ring[l]! * ENCLOSED_BACKDROP_OPEN
      || product[l]! < ring[l]! * ENCLOSED_BACKDROP_CONTRAST) continue;
    const islands = islandsWithin(width, height, i => label[i] === l && dist[i] === 0);
    if (islands.length > size[l]! * 0.01) continue;
    gap[l] = 1;
    for (const i of islands) { label[i] = l; dist[i] = 0; }
  }
  const enclosed = diff.fill(0);
  let any = false;
  for (let i = 0; i < n; i += 1) {
    const l = label[i]!;
    if (!l || dist[i] === 255 || !gap[l]) continue;
    enclosed[i] = dist[i] === 0 ? 2 : 1;
    any = true;
  }
  return any ? enclosed : null;
}

function referenceDecontaminate(input: {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly subjectAlpha: Uint8Array;
  readonly background?: readonly [number, number, number];
  readonly sweep?: StudioSweepField | null;
  readonly sourceAlphaCutout?: boolean;
  readonly refractiveTrimap?: boolean;
  readonly toneLuts?: readonly [Uint8Array, Uint8Array, Uint8Array] | null;
  readonly sourceHasStraightAlpha?: boolean;
  readonly preserveOpaqueInterior?: boolean;
  readonly glassBodyOnlyWhenRecognised?: boolean;
}): { foreground: Uint8Array; alpha: Float32Array; glassModified?: Uint8Array | null; bodyAltered?: boolean } {
  const { width, height, rgba, sweep = null, toneLuts = null, refractiveTrimap = false } = input;
  let subjectAlpha = input.subjectAlpha;
  const n = width * height;
  if (rgba.length !== n * 4 || subjectAlpha.length !== n) {
    throw new RangeError('Source RGBA and subjectAlpha dimensions do not match.');
  }
  if (input.sourceAlphaCutout) {
    const foreground = rgba.slice();
    const alpha = unitCoverage(subjectAlpha);
    if (toneLuts) {
      for (let i = 0; i < foreground.length; i += 4) {
        foreground[i] = toneLuts[0][foreground[i]!]!;
        foreground[i + 1] = toneLuts[1][foreground[i + 1]!]!;
        foreground[i + 2] = toneLuts[2][foreground[i + 2]!]!;
      }
    }
    return { foreground, alpha };
  }
  const normalizeGlass = sweep && !input.preserveOpaqueInterior;
  const edgeWidth = Math.max(2, Math.min(10, Math.round(Math.min(width, height) / 400)));
  // The enclosed-backdrop search reads only the source, so it runs before any output plane exists: its working
  // planes (two of them Int32) are gone before the foreground, coverage and glass planes are made.
  const enclosedBackdrop = normalizeGlass && input.glassBodyOnlyWhenRecognised && !refractiveTrimap
    ? referenceEnclosedBackdrop({ width, height, rgba, subjectAlpha, sweep, reach: Math.max(3, edgeWidth) }) : null;
  const targetLin = linearBackground(input.background ?? WHITE);
  const foreground = rgba.slice();
  const alpha = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const sa = subjectAlpha[i]!;
    if (sa === 0) {
      foreground[i * 4 + 3] = 255;
      continue;
    }
    const raw = sa / 255;
    alpha[i] = raw < ALPHA_SNAP ? 0 : raw > 1 - ALPHA_SNAP ? 1 : raw;
    foreground[i * 4 + 3] = 255;
  }

  const search = Math.max(3, Math.min(10, Math.round(Math.min(width, height) / 450)));
  const bPix = new Float64Array(3), bgArr = new Float64Array(3);
  let interiorMatte: Int32Array | Float64Array | null = null;
  if (input.preserveOpaqueInterior) {
    const outside = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) if (subjectAlpha[i]! < 128) outside[i] = 1;
    interiorMatte = squaredDistanceLean(outside, width, height);
  }
  if (interiorMatte) {
    for (let i = 0; i < n; i++) if (interiorMatte[i]! > edgeWidth * edgeWidth) alpha[i] = 1;
  }

  // Normalize neutral backdrop transmission inside clear-glass containers when a verified sweep exists,
  // while leaving opaque labels, caps, dark refractive rims and coloured surfaces untouched.
  // `glassModified` marks every pixel this changes (exactly where the blend factor is above 0); the Float32 factor
  // is made only for the passes that read its value, the refractive rim test (`=== 1`) and the tone-curve blend.
  const glassModified = normalizeGlass ? new Uint8Array(n) : null;
  let glassFactor = normalizeGlass && (toneLuts || refractiveTrimap) ? new Float32Array(n) : null;
  if (sweep && glassModified) {
    const sxScale = sweep.width / width, syScale = sweep.height / height;
    const rim = refractiveTrimap ? measureRefractiveRimProfiles(width, height, subjectAlpha) : null;
    const bLin = new Float64Array(3);
    for (let y = 0; y < height; y += 1) {
      const wy = Math.min(sweep.height - 1, Math.floor((y + 0.5) * syScale));
      for (let x = 0; x < width; x += 1) {
        const i = y * width + x;
        const sa = subjectAlpha[i]!;
        if (!sa) continue;
        const boundary = rim !== null && withinRefractiveRim(rim, x, y);
        if (sa < 200 && !boundary) continue;
        const wx = Math.min(sweep.width - 1, Math.floor((x + 0.5) * sxScale));
        sampleStudioSweepAt(sweep, wx, wy, bPix);
        const p = i * 4;
        let srgbDiff = 0, rMax = 0, rMin = Infinity;
        for (let c = 0; c < 3; c += 1) {
          const bClamped = Math.max(1, Math.min(255, Math.round(bPix[c]!)));
          bLin[c] = Math.max(0.05, SRGB8_TO_LINEAR[bClamped]!);
          const lPix = SRGB8_TO_LINEAR[rgba[p + c]!]!;
          srgbDiff = Math.max(srgbDiff, Math.abs(rgba[p + c]! - bPix[c]!));
          const ratio = lPix / bLin[c]!;
          rMax = Math.max(rMax, ratio);
          rMin = Math.min(rMin, ratio);
        }
        const relChroma = rMax - rMin;
        if (rim && rMax > 1.025) continue;
        if (boundary && srgbDiff <= sweep.sweepThreshold + 12 && relChroma <= 0.075 && rMin >= 1 - 0.45 * alpha[i]!) {
          const a = alpha[i]!;
          // The rim sample already mixes covered glass with uncovered sweep. Solve that mix once
          // before the compositor applies coverage against the new backdrop.
          for (let c = 0; c < 3; c++) {
            const ratio = SRGB8_TO_LINEAR[rgba[p + c]!]! / bLin[c]!;
            const transmission = Math.min(1, 1 + (ratio - 1) / a);
            foreground[p + c] = encodeLinear(transmission * targetLin[c]!);
          }
          if (glassFactor) glassFactor[i] = 1;
          glassModified[i] = 1;
        } else if ((refractiveTrimap || !input.glassBodyOnlyWhenRecognised || enclosedBackdrop?.[i]) && sa >= 200 && srgbDiff <= sweep.sweepThreshold + 24 && relChroma <= 0.075 && rMin >= 0.62) {
          const glassBlend = (1 - smoothstep(sweep.sweepThreshold, sweep.sweepThreshold + 24, srgbDiff))
            * (1 - smoothstep(0.04, 0.075, relChroma));
          if (glassBlend > 0.015) {
            if (glassFactor) glassFactor[i] = glassBlend;
            glassModified[i] = 1;
            for (let c = 0; c < 3; c += 1) {
              const lPix = SRGB8_TO_LINEAR[rgba[p + c]!]!;
              const transmitted = Math.min(1, (lPix / bLin[c]!) * targetLin[c]!);
              const mixed = lPix * (1 - glassBlend) + transmitted * glassBlend;
              foreground[p + c] = encodeLinear(mixed);
            }
          }
        }
      }
    }
  }

  // A matte is placed on a coarser grid than the photo, so its outline can sit a pixel or two outside
  // the real edge. Those pixels are opaque in the matte yet hold backdrop: unseen where the new
  // background matches the old one, a pale stepped rim where it does not (a grey backdrop made white).
  // There, coverage in the rim band is re-measured from colour before the unmix. It is only ever
  // lowered, so a shadow or reflection outside the matte cannot be pulled in.
  let reach = search;
  let rimLowered: Uint8Array | null = null;
  if (!interiorMatte && !refractiveTrimap) {
    const rimDepth = subjectRimDepth(width, height), rimLimitSq = rimDepth * rimDepth;
    const flecks = sweep && !input.sourceHasStraightAlpha
      ? findBackdropFlecks(width, height, rgba, subjectAlpha, sweep, targetLin, rimDepth, { x0: 0, x1: width - 1, y0: 0, y1: height - 1 }) : null;
    if (flecks) {
      subjectAlpha = subjectAlpha.slice();
      for (let i = 0; i < n; i += 1) if (flecks[i]) { alpha[i] = 0; if (flecks[i] === 2) subjectAlpha[i] = 0; }
      rimLowered = flecks;
    }
    if (enclosedBackdrop && sweep) subjectAlpha = openGaps(width, height, rgba, subjectAlpha, alpha, foreground, enclosedBackdrop, glassModified, sweep, targetLin);
    reach = search + Math.ceil(rimDepth);
    const depthSq = subjectRimDepthSq(width, height, subjectAlpha, rimDepth);
    const rim: number[] = [], measured: number[] = [];
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = y * width + x;
        if (subjectAlpha[i] === 0 || depthSq[i]! > rimLimitSq) continue;
        if (input.sourceHasStraightAlpha && rgba[i * 4 + 3]! < 255) continue;
        // Clear glass keeps its rim; only a halo, which reads as glass to the sweep normalisation above, is re-measured.
        const glass = glassModified !== null && glassModified[i] === 1;
        const slot = rim.push(i) - 1;
        measured[slot] = alpha[i]!;
        // The product colour comes from behind the band and the backdrop colour from outside the matte.
        let core = -1, bestCore = Infinity, bg = -1, bestBg = Infinity, bgDir = 0, middle = -1, middleDepth = depthSq[i]!;
        for (let dIdx = 0; dIdx < COMPASS_DIRS.length; dIdx += 1) {
          const [ux, uy] = COMPASS_DIRS[dIdx]!;
          const stepSq = ux * ux + uy * uy;
          for (let step = 1; step <= reach; step += 1) {
            const d = step * step * stepSq;
            if (d >= bestCore && d >= bestBg) break;
            const nx = x + ux * step, ny = y + uy * step;
            if (nx < 0 || nx >= width || ny < 0 || ny >= height) break;
            const j = ny * width + nx, sa = subjectAlpha[j]!;
            if (sa === 255 && depthSq[j]! > rimLimitSq) { if (d < bestCore) { bestCore = d; core = j; } }
            else if (sa === 255 && d <= rimLimitSq && depthSq[j]! > middleDepth) { middleDepth = depthSq[j]!; middle = j; }
            else if (sa === 0 && d < bestBg) { bestBg = d; bg = j; bgDir = dIdx; }
          }
        }
        const thin = core < 0;
        if (thin) core = middle;
        if (core < 0 || (bg < 0 && !sweep)) continue;
        // The first pixel outside a matte is often itself a blend; read the backdrop up to two pixels further out.
        for (let extra = 0; bg >= 0 && extra < 2; extra += 1) {
          const nx = bg % width + COMPASS_DIRS[bgDir]![0], ny = Math.floor(bg / width) + COMPASS_DIRS[bgDir]![1];
          if (nx < 0 || nx >= width || ny < 0 || ny >= height || subjectAlpha[ny * width + nx] !== 0) break;
          bg = ny * width + nx;
        }
        if (sweep) {
          const wx = Math.min(sweep.width - 1, Math.floor((x + 0.5) * sweep.width / width));
          const wy = Math.min(sweep.height - 1, Math.floor((y + 0.5) * sweep.height / height));
          sampleStudioSweepAt(sweep, wx, wy, bPix);
          for (let c = 0; c < 3; c += 1) bgArr[c] = SRGB8_TO_LINEAR[Math.max(0, Math.min(255, Math.round(bPix[c]!)))]!;
        } else {
          for (let c = 0; c < 3; c += 1) bgArr[c] = SRGB8_TO_LINEAR[rgba[bg * 4 + c]!]!;
        }
        let projection = 0, contrast = 0, residual = 0, visible = 0;
        for (let c = 0; c < 3; c += 1) {
          const direction = SRGB8_TO_LINEAR[rgba[core * 4 + c]!]! - bgArr[c]!;
          const observed = SRGB8_TO_LINEAR[rgba[i * 4 + c]!]! - bgArr[c]!;
          contrast += direction * direction;
          projection += observed * direction;
          residual += observed * observed;
          visible += (bgArr[c]! - targetLin[c]!) ** 2;
        }
        // Backdrop left on a rim cannot be seen against a new background of the same colour, and
        // those photos keep the matte's coverage exactly.
        if (visible <= RIM_MIN_BACKDROP_CHANGE || (thin && visible < RIM_HALO_MIN_BACKDROP_CHANGE)) continue;
        // A sharpened photo rings: just outside a dark product the backdrop is brighter than itself.
        // That halo is the backdrop, so it gets no coverage, however far it sits off the mix line.
        if (visible >= RIM_HALO_MIN_BACKDROP_CHANGE && contrast > RIM_MIN_CONTRAST && projection < 0 && isBackdropHalo(rgba, i * 4, bgArr)) {
          measured[slot] = 0;
          continue;
        }
        if (glass) continue;
        // Only a pixel that reads as a mix of the local product and backdrop colours is re-measured;
        // a rim with a colour of its own (a highlight, a label edge) keeps the matte's coverage.
        const limit = visible >= RIM_HALO_MIN_BACKDROP_CHANGE ? Math.max(RIM_MAX_RESIDUAL, (depthSq[i] === 1 ? 0.08 : 0.02) * contrast) : RIM_MAX_RESIDUAL;
        if (contrast <= RIM_MIN_CONTRAST || residual - projection * projection / contrast >= limit) continue;
        measured[slot] = Math.min(measured[slot]!, Math.max(0, Math.min(1, projection / contrast)));
      }
    }
    // From the outside in: a pixel inside the outline may be as clear as its clearest neighbour nearer
    // the backdrop and no clearer, so a light bevel behind an opaque edge is never read as backdrop.
    const order = rim.map((_, slot) => slot).sort((a, b) => depthSq[rim[a]!]! - depthSq[rim[b]!]!);
    for (const slot of order) {
      const i = rim[slot]!, depth = depthSq[i]!;
      let floor = 0;
      if (depth > 0) {
        floor = 1;
        const x = i % width, y = (i - x) / width;
        for (let dIdx = 0; dIdx < COMPASS_DIRS.length; dIdx += 1) {
          const nx = x + COMPASS_DIRS[dIdx]![0], ny = y + COMPASS_DIRS[dIdx]![1];
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
          const j = ny * width + nx;
          // A neighbour the matte itself drew soft says nothing about backdrop; one outside the outline or re-measured does.
          if (depthSq[j]! < depth && alpha[j]! < floor && (depthSq[j] === 0 || (rimLowered !== null && rimLowered[j] === 1))) floor = alpha[j]!;
        }
      }
      const a = Math.max(measured[slot]!, floor);
      if (a < alpha[i]!) {
        alpha[i] = a < ALPHA_SNAP ? 0 : a;
        (rimLowered ??= new Uint8Array(n))[i] = 1;
      }
    }
  }

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      const saCenter = subjectAlpha[i]!;
      const lowered = rimLowered !== null && rimLowered[i] === 1;
      if (saCenter === 0 || (interiorMatte ? interiorMatte[i]! > edgeWidth * edgeWidth : saCenter === 255 && !lowered)) continue;
      if (input.sourceHasStraightAlpha && rgba[i * 4 + 3]! < 255) continue;
      if (refractiveTrimap && glassFactor?.[i] === 1) continue;
      let a = alpha[i]!;
      if (a <= 0) continue;
      let nearestCore = -1, bestCoreDist = Infinity;
      let nearestBg = -1, bestBgDist = Infinity;
      for (let dIdx = 0; dIdx < COMPASS_DIRS.length; dIdx += 1) {
        const [ux, uy] = COMPASS_DIRS[dIdx]!;
        const stepSq = ux * ux + uy * uy;
        // A re-measured rim pixel sits deeper in the matte, so its backdrop sample is further away.
        for (let step = 1, steps = lowered ? reach : search; step <= steps; step += 1) {
          const d = step * step * stepSq;
          if (d >= bestCoreDist && d >= bestBgDist) break;
          const nx = x + ux * step, ny = y + uy * step;
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) break;
          const j = ny * width + nx, sa = subjectAlpha[j]!;
          if ((interiorMatte ? interiorMatte[j]! > edgeWidth * edgeWidth : sa === 255 && !(rimLowered !== null && rimLowered[j] === 1)) && d < bestCoreDist) { bestCoreDist = d; nearestCore = j; }
          else if (sa === 0 && d < bestBgDist) { bestBgDist = d; nearestBg = j; }
        }
      }
      let bgLin0 = targetLin[0], bgLin1 = targetLin[1], bgLin2 = targetLin[2];
      if (sweep) {
        const wx = Math.min(sweep.width - 1, Math.floor((x + 0.5) * sweep.width / width));
        const wy = Math.min(sweep.height - 1, Math.floor((y + 0.5) * sweep.height / height));
        sampleStudioSweepAt(sweep, wx, wy, bPix);
        bgLin0 = SRGB8_TO_LINEAR[Math.max(0, Math.min(255, Math.round(bPix[0]!)))]!;
        bgLin1 = SRGB8_TO_LINEAR[Math.max(0, Math.min(255, Math.round(bPix[1]!)))]!;
        bgLin2 = SRGB8_TO_LINEAR[Math.max(0, Math.min(255, Math.round(bPix[2]!)))]!;
      } else if (nearestBg >= 0) {
        const bp = nearestBg * 4;
        bgLin0 = SRGB8_TO_LINEAR[rgba[bp]!]!;
        bgLin1 = SRGB8_TO_LINEAR[rgba[bp + 1]!]!;
        bgLin2 = SRGB8_TO_LINEAR[rgba[bp + 2]!]!;
      }
      const p = i * 4;
      bgArr[0] = bgLin0; bgArr[1] = bgLin1; bgArr[2] = bgLin2;
      if (interiorMatte && nearestCore >= 0 && nearestBg >= 0) {
        let projection = 0, contrast = 0, residual = 0;
        for (let c = 0; c < 3; c++) {
          const direction = SRGB8_TO_LINEAR[rgba[nearestCore * 4 + c]!]! - bgArr[c]!;
          const observed = SRGB8_TO_LINEAR[rgba[p + c]!]! - bgArr[c]!;
          contrast += direction * direction;
          projection += observed * direction;
          residual += observed * observed;
        }
        const coverage = Math.max(0, Math.min(1, projection / contrast));
        // Infer coverage only when the observed edge resembles a mix of the
        // local foreground and backdrop. Leave independent rim colours alone.
        if (contrast > 0.025 && residual - projection * projection / contrast < 0.004 && coverage < a) {
          a = coverage;
          alpha[i] = a;
        }
      }
      if (a === 0 || a >= 1) continue;
      const denom = Math.max(a, 0.08);
      const lowAlphaWeight = Math.max(0, Math.min(1, a / 0.28));
      for (let c = 0; c < 3; c += 1) {
        const pixLin = SRGB8_TO_LINEAR[rgba[p + c]!]!;
        let fgLin = Math.max(0, Math.min(1, (pixLin - (1 - a) * bgArr[c]!) / denom));
        if (nearestCore >= 0 && lowAlphaWeight < 1) {
          const coreLin = SRGB8_TO_LINEAR[foreground[nearestCore * 4 + c]!]!;
          fgLin = lowAlphaWeight * fgLin + (1 - lowAlphaWeight) * coreLin;
        }
        foreground[p + c] = encodeLinear(fgLin);
      }
    }
  }

  if (toneLuts) {
    const [lutR, lutG, lutB] = toneLuts;
    for (let i = 0; i < n; i += 1) {
      if (alpha[i]! <= 0) continue;
      const p = i * 4;
      const gf = glassFactor ? glassFactor[i]! : 0;
      if (gf <= 0) {
        foreground[p] = lutR[foreground[p]!]!;
        foreground[p + 1] = lutG[foreground[p + 1]!]!;
        foreground[p + 2] = lutB[foreground[p + 2]!]!;
      } else if (gf < 0.999) {
        const w = 1 - gf;
        foreground[p] = Math.round(foreground[p]! * gf + lutR[foreground[p]!]! * w);
        foreground[p + 1] = Math.round(foreground[p + 1]! * gf + lutG[foreground[p + 1]!]! * w);
        foreground[p + 2] = Math.round(foreground[p + 2]! * gf + lutB[foreground[p + 2]!]! * w);
      }
    }
  }

  glassFactor = null; // Released before the body check's distance plane.

  // Whatever the cause, an opaque product's body must leave this step as it entered: the same pixels, through the
  // tone curves at most. Measured only for the look runner, well inside the matte so edge unmixing does not count.
  let bodyAltered = false;
  if (input.glassBodyOnlyWhenRecognised && !refractiveTrimap) {
    const outside = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) if (subjectAlpha[i]! < 250) outside[i] = 1;
    const depth = squaredDistanceLean(outside, width, height);
    const reach = Math.max(6, 2 * edgeWidth) ** 2;
    let body = 0, altered = 0;
    for (let i = 0; i < n; i += 1) {
      if (depth[i]! <= reach || enclosedBackdrop?.[i]) continue;
      body += 1;
      for (let c = 0; c < 3; c += 1) {
        const expected = toneLuts ? toneLuts[c]![rgba[i * 4 + c]!]! : rgba[i * 4 + c]!;
        if (Math.abs(foreground[i * 4 + c]! - expected) >= BODY_ALTERED_LEVELS) { altered += 1; break; }
      }
    }
    bodyAltered = body > 0 && altered > body * BODY_ALTERED_SHARE;
  }
  return { foreground, alpha, glassModified, ...(bodyAltered ? { bodyAltered: true } : {}) };
}
