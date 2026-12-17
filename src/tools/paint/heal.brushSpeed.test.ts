/**
 * The Healing brush's sRGB membrane is solved by the multigrid byte solver
 * (`solveByteHealMembrane`) instead of hundreds of `solveLaplaceFill` sweeps.
 *
 * Pinned here: the brush route reaches the new solver, its result stays within
 * one level of the plain byte solve it replaced (a frozen copy below) on
 * synthetic patches, and the linear-light routes (spot heal, marked spot heal)
 * keep their exact bytes.
 */
import { describe, expect, it } from 'vitest';

import { solveLaplaceFill } from '@/lib/poisson';
import type { PixelBuffer } from '@/lib/export/encode';
import type { BrushStroke } from '@/tools/paint/brush';
import { healPixelsFromStroke } from '@/ui/canvas/pixelOps/strokeSamples';

import { healRegion } from './heal';
import { byteHealMembraneCalls } from './healMembraneMultigrid';

// ── frozen copy of the plain byte solve (heal.ts before the multigrid byte solver) ──

/** `settle` runs the plain solve far past its default sweep count, to its converged answer. */
interface PlainOptions { settle?: boolean }

function plainMembrane(source: ArrayLike<number>, destination: ArrayLike<number>, mask: Uint8Array, width: number, height: number, options: PlainOptions): Float32Array {
  const total = width * height;
  const diff = new Uint8ClampedArray(total * 4);
  for (let i = 0; i < total; i += 1) {
    for (let c = 0; c < 3; c += 1) diff[i * 4 + c] = 128 + (destination[i * 4 + c] ?? 0) - (source[i * 4 + c] ?? 0);
    diff[i * 4 + 3] = 255;
  }
  const solved = solveLaplaceFill({ width, height, data: diff }, mask, options.settle ? { iterations: 4000, omega: 1.98 } : {});
  const membrane = new Float32Array(total * 3);
  for (let i = 0; i < total; i += 1) for (let c = 0; c < 3; c += 1) membrane[i * 3 + c] = (solved.data[i * 4 + c] ?? 128) - 128;
  return membrane;
}

function plainHeal(source: ArrayLike<number>, destination: ArrayLike<number>, mask: Uint8Array, width: number, height: number, cap: number, options: PlainOptions = {}): Uint8ClampedArray {
  const total = width * height;
  const out = new Uint8ClampedArray(total * 4);
  for (let i = 0; i < total * 4; i += 1) out[i] = source[i] ?? 0;
  if (total === 0) return out;
  const longEdge = Math.max(width, height);
  const scale = cap > 0 && longEdge > cap ? cap / longEdge : 1;
  if (scale >= 1) {
    const membrane = plainMembrane(source, destination, mask, width, height, options);
    for (let i = 0; i < total; i += 1) if (mask[i]) for (let c = 0; c < 3; c += 1) out[i * 4 + c] = (source[i * 4 + c] ?? 0) + membrane[i * 3 + c]!;
    return out;
  }
  const dw = Math.max(1, Math.round(width * scale));
  const dh = Math.max(1, Math.round(height * scale));
  const src = new Uint8ClampedArray(dw * dh * 4);
  const dst = new Uint8ClampedArray(dw * dh * 4);
  const small = new Uint8Array(dw * dh);
  const sx = width / dw;
  const sy = height / dh;
  for (let y = 0; y < dh; y += 1) {
    const fy0 = Math.floor(y * sy);
    const fy1 = Math.min(height, Math.max(fy0 + 1, Math.floor((y + 1) * sy)));
    const cy = Math.min(height - 1, Math.floor((y + 0.5) * sy));
    for (let x = 0; x < dw; x += 1) {
      const fx0 = Math.floor(x * sx);
      const fx1 = Math.min(width, Math.max(fx0 + 1, Math.floor((x + 1) * sx)));
      const cx = Math.min(width - 1, Math.floor((x + 0.5) * sx));
      const di = (y * dw + x) * 4;
      const si = (cy * width + cx) * 4;
      for (let c = 0; c < 4; c += 1) { src[di + c] = source[si + c] ?? 0; dst[di + c] = destination[si + c] ?? 0; }
      let hole = 0;
      for (let by = fy0; by < fy1 && !hole; by += 1) for (let bx = fx0; bx < fx1; bx += 1) if (mask[by * width + bx]) { hole = 1; break; }
      small[y * dw + x] = hole;
    }
  }
  const membrane = plainMembrane(src, dst, small, dw, dh, options);
  const sample = (fx: number, fy: number, c: number) => {
    const x = Math.min(dw - 1, Math.max(0, fx));
    const y = Math.min(dh - 1, Math.max(0, fy));
    const x0 = Math.floor(x); const y0 = Math.floor(y);
    const x1 = Math.min(dw - 1, x0 + 1); const y1 = Math.min(dh - 1, y0 + 1);
    const tx = x - x0; const ty = y - y0;
    const v = (px: number, py: number) => membrane[(py * dw + px) * 3 + c] ?? 0;
    const top = v(x0, y0) + (v(x1, y0) - v(x0, y0)) * tx;
    const bottom = v(x0, y1) + (v(x1, y1) - v(x0, y1)) * tx;
    return top + (bottom - top) * ty;
  };
  for (let y = 0; y < height; y += 1) {
    const my = (y + 0.5) * (dh / height) - 0.5;
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (!mask[i]) continue;
      const mx = (x + 0.5) * (dw / width) - 0.5;
      for (let c = 0; c < 3; c += 1) out[i * 4 + c] = (source[i * 4 + c] ?? 0) + sample(mx, my, c);
    }
  }
  return out;
}

// ── synthetic patches ──

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

interface Patch { width: number; height: number; source: Uint8ClampedArray; destination: Uint8ClampedArray; mask: Uint8Array }

function patch(width: number, height: number, fill: (x: number, y: number, r: () => number) => { s: readonly number[]; d: readonly number[]; hole: boolean }, seed = 11): Patch {
  const r = rng(seed);
  const source = new Uint8ClampedArray(width * height * 4);
  const destination = new Uint8ClampedArray(width * height * 4);
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const { s, d, hole } = fill(x, y, r);
    const i = y * width + x;
    for (let c = 0; c < 4; c += 1) { source[i * 4 + c] = s[c]!; destination[i * 4 + c] = d[c]!; }
    mask[i] = hole ? 1 : 0;
  }
  return { width, height, source, destination, mask };
}

const disc = (width: number, height: number, x: number, y: number, fraction = 0.38) =>
  Math.hypot(x - (width - 1) / 2, y - (height - 1) / 2) < Math.min(width, height) * fraction;
const grey = (v: number, a = 255) => [v, v, v, a] as const;

const PATCHES: Record<string, () => Patch> = {
  'seeded noise': () => patch(97, 97, (x, y, r) => ({ s: [60 + r() * 120, 50 + r() * 140, 70 + r() * 100, 255], d: [90 + r() * 80, 80 + r() * 90, 100 + r() * 60, 255], hole: disc(97, 97, x, y) })),
  'hard tone step across the seam': () => patch(120, 90, (x, y, r) => ({ s: grey(110 + r() * 40), d: grey(x < 60 ? 15 + r() * 8 : 232 + r() * 8), hole: disc(120, 90, x, y, 0.42) })),
  'flat field': () => patch(64, 64, (x, y) => ({ s: grey(140), d: grey(60), hole: disc(64, 64, x, y) })),
  'alpha holes': () => patch(80, 80, (x, y, r) => {
    const clear = (x + y) % 7 === 0 || (x > 30 && x < 40);
    return { s: grey(100 + r() * 60, clear ? 0 : 255), d: [70 + r() * 30, 90, 160, clear ? 0 : 200], hole: disc(80, 80, x, y) };
  }),
  'hole touching the patch edge': () => patch(90, 70, (x, y, r) => ({ s: grey(90 + r() * 70), d: [30 + x, 200 - y, 120, 255], hole: x < 40 && y > 8 && y < 60 })),
  '1xN': () => patch(1, 40, (_x, y, r) => ({ s: grey(100 + r() * 50), d: grey(30 + y * 4), hole: y > 3 && y < 36 })),
  '2x2': () => patch(2, 2, (x, y) => ({ s: grey(150), d: grey(20 + 60 * x + 30 * y), hole: x === 0 && y === 0 })),
  'below the 320 cap': () => patch(300, 200, (x, y, r) => ({ s: [80 + r() * 90, 100 + r() * 60, 60 + r() * 120, 255], d: [40 + x / 3, 180 - y / 2, 90 + r() * 20, 255], hole: disc(300, 200, x, y, 0.4) })),
  'above the 320 cap': () => patch(523, 400, (x, y, r) => ({ s: [80 + r() * 90, 100 + r() * 60, 60 + r() * 120, 255], d: [20 + x / 3, 230 - y / 2, 90 + r() * 20, 255], hole: disc(523, 400, x, y, 0.42) })),
};

interface Comparison { max: number; mean: number; within: number; samples: number }

/** Hole RGB error between two heals; asserts everything outside the hole and every alpha is identical. */
function compare(p: Patch, a: Uint8ClampedArray, b: Uint8ClampedArray): Comparison {
  let max = 0;
  let sum = 0;
  let within = 0;
  let samples = 0;
  for (let i = 0; i < p.width * p.height; i += 1) {
    for (let c = 0; c < 4; c += 1) {
      const error = Math.abs(a[i * 4 + c]! - b[i * 4 + c]!);
      if (!p.mask[i] || c === 3) {
        // Outside the hole and alpha everywhere are copied, never solved.
        expect(error).toBe(0);
        continue;
      }
      samples += 1;
      sum += error;
      if (error <= 1) within += 1;
      if (error > max) max = error;
    }
  }
  return { max, mean: sum / Math.max(1, samples), within: within / Math.max(1, samples), samples };
}

const line = (name: string, label: string, r: Comparison) =>
  `[heal.brushSpeed] ${name} vs ${label}: max ${r.max}, mean ${r.mean.toFixed(4)}, within 1/255 ${(100 * r.within).toFixed(3)}% of ${r.samples}`;

/**
 * On this patch the plain solve's default sweep count (1.5 × the 320 px working
 * edge at SOR 1.9) stops before the wide tone gradient settles: it sits up to
 * two levels from its own converged answer. The multigrid solve reaches that
 * converged answer, so the one-level bar is held against it.
 */
const PLAIN_UNSETTLED = new Set(['above the 320 cap']);

describe('Healing brush byte membrane (multigrid)', () => {
  for (const [name, make] of Object.entries(PATCHES)) {
    it(`stays within one level of the plain byte solve: ${name}`, () => {
      const p = make();
      const plain = plainHeal(p.source, p.destination, p.mask, p.width, p.height, 320);
      const before = byteHealMembraneCalls.count;
      const fast = healRegion(p.source, p.destination, p.mask, p.width, p.height, { cap: 320 });
      expect(byteHealMembraneCalls.count).toBe(before + 1);
      const vsPlain = compare(p, fast, plain);
      console.info(line(name, 'plain', vsPlain));
      expect(vsPlain.max).toBeLessThanOrEqual(2);
      if (!PLAIN_UNSETTLED.has(name)) {
        expect(vsPlain.within).toBeGreaterThan(0.999);
        return;
      }
      const settled = plainHeal(p.source, p.destination, p.mask, p.width, p.height, 320, { settle: true });
      const plainDrift = compare(p, plain, settled);
      const vsSettled = compare(p, fast, settled);
      console.info(line(name, 'settled plain', vsSettled));
      console.info(line(name, 'plain vs settled plain', plainDrift));
      expect(plainDrift.within).toBeLessThan(0.999);
      expect(vsSettled.max).toBeLessThanOrEqual(1);
      expect(vsSettled.within).toBeGreaterThan(0.999);
    });
  }

  it('a 511 px brush dab reaches the multigrid byte solver through healPixelsFromStroke', () => {
    const side = 600;
    const coverage = new Float32Array(side * side);
    const centre = side / 2;
    let x0 = side; let y0 = side; let x1 = 0; let y1 = 0;
    for (let y = 0; y < side; y += 1) for (let x = 0; x < side; x += 1) {
      if (Math.hypot(x - centre, y - centre) > 255.5) continue;
      coverage[y * side + x] = 1;
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    }
    expect(x1 - x0 + 1).toBe(511);
    const stroke: BrushStroke = {
      width: side, height: side, documentOffset: { x: 0, y: 0 }, rotation: 0, displaySize: { w: side, h: side }, coverage,
      last: { x: centre, y: centre, pressure: 1 }, distanceSinceLastDab: 0, bounds: { x0, y0, x1, y1 },
    };
    const r = rng(3);
    const layer = (base: number): PixelBuffer => {
      const data = new Uint8Array(side * side * 4);
      for (let i = 0; i < data.length; i += 4) { data[i] = base + r() * 30; data[i + 1] = base + r() * 30; data[i + 2] = base + r() * 30; data[i + 3] = 255; }
      return { width: side, height: side, data };
    };
    const before = byteHealMembraneCalls.count;
    const out = healPixelsFromStroke(stroke, layer(150), layer(60), { x: 0, y: 0 }, 'layer', null);
    expect(byteHealMembraneCalls.count).toBe(before + 1);
    // The tone moved toward the destination: the centre is darker than the raw source.
    expect(out[(centre * side + centre) * 4]!).toBeLessThan(150);
  });

  it('keeps the linear-light routes (spot heal, marked spot heal) byte-identical', () => {
    // Hashes recorded from main's heal.ts before this change.
    const side = 61;
    const r = rng(5);
    const s = new Uint8ClampedArray(side * side * 4);
    const d = new Uint8ClampedArray(side * side * 4);
    const m = new Uint8Array(side * side);
    for (let i = 0; i < side * side; i++) {
      for (let c = 0; c < 4; c++) { s[i * 4 + c] = 40 + r() * 160; d[i * 4 + c] = (i % side < 30 ? 15 : 230) + r() * 10; }
      const x = i % side; const y = (i / side) | 0;
      m[i] = Math.hypot(x - 30, y - 30) < 22 ? 1 : 0;
    }
    const fnv = (a: ArrayLike<number>) => { let h = 0x811c9dc5; for (let i = 0; i < a.length; i++) { h ^= a[i]!; h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16); };
    const before = byteHealMembraneCalls.count;
    expect(fnv(healRegion(s, d, m, side, side, { linearLight: true }))).toBe('7cb032b6');
    expect(fnv(healRegion(s, d, m, side, side, { linearLight: true, multigrid: true }))).toBe('fc689956');
    expect(byteHealMembraneCalls.count).toBe(before);
  });
});
