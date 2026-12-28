import { expect, it } from 'vitest';

import { findCrossingSet } from './crossingRims';
import type { FoundLine } from './findLines';
import { mendLines } from './mendLines';
import { boundsOfPatches, layPatches, type Patch } from './patches';
import type { RestoreImage } from './restoreTypes';

const WIDTH = 320, HEIGHT = 320;
const DIRT = [38, 34, 30] as const;
const PAPER = [238, 234, 224] as const;

/** Draws a realistic deep scratch with a dark rim over `data` along a straight line through `(cx, cy)`. */
function paintDeepScratch(
  data: RestoreImage['data'],
  width: number,
  height: number,
  cx: number,
  cy: number,
  angleRad: number,
  halfLen: number,
  whiteHalf: number,
  rimPx: number,
  rimStrength: number,
): FoundLine {
  const dx = Math.cos(angleRad), dy = Math.sin(angleRad), nx = -dy, ny = dx;
  const reach = whiteHalf + rimPx * 2.2 + 2;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const ux = x + 0.5 - cx, uy = y + 0.5 - cy;
    const along = ux * dx + uy * dy, far = Math.abs(ux * nx + uy * ny);
    if (Math.abs(along) > halfLen || far > reach) continue;
    const at = (y * width + x) * 4;
    if (far > whiteHalf * 0.7) {
      const peak = whiteHalf + 0.55 * rimPx, sigma = Math.max(0.75, 0.72 * rimPx);
      const rimAlpha = rimStrength * Math.exp(-(((far - peak) / sigma) ** 2));
      for (let c = 0; c < 3; c += 1) data[at + c] = Math.round(data[at + c]! + (DIRT[c]! - data[at + c]!) * rimAlpha);
    }
    const whiteAlpha = Math.min(1, Math.max(0, whiteHalf + 0.5 - far)) * 0.95;
    if (whiteAlpha > 0) for (let c = 0; c < 3; c += 1) data[at + c] = Math.round(data[at + c]! + (PAPER[c]! - data[at + c]!) * whiteAlpha);
  }
  return {
    points: [
      { x: cx - dx * halfLen, y: cy - dy * halfLen },
      { x: cx, y: cy },
      { x: cx + dx * halfLen, y: cy + dy * halfLen },
    ],
    halfWidth: whiteHalf,
    certainty: 1,
    among: 1,
    weighed: 1,
    isDeep: true,
  };
}

/** Mid-tone textured ground (lively enough that `acrossRim` uses lifted rims + narrow bridge). */
function texturedGround(width = WIDTH, height = HEIGHT): RestoreImage {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const grain = ((x * 7919 + y * 104729) % 19) - 9, at = (y * width + x) * 4;
    data[at] = Math.max(0, Math.min(255, 182 + grain));
    data[at + 1] = Math.max(0, Math.min(255, 146 + grain));
    data[at + 2] = Math.max(0, Math.min(255, 132 + grain));
    data[at + 3] = 255;
  }
  return { width, height, data };
}

function worstDropNear(clean: RestoreImage, after: RestoreImage, cx: number, cy: number, half: number): { readonly worstDark: number; readonly darkOver15: number } {
  const luma = (d: RestoreImage['data'], at: number) => 0.2126 * d[at]! + 0.7152 * d[at + 1]! + 0.0722 * d[at + 2]!;
  let worstDark = 0, darkOver15 = 0;
  for (let y = cy - half; y <= cy + half; y += 1) for (let x = cx - half; x <= cx + half; x += 1) {
    const diff = luma(after.data, (y * clean.width + x) * 4) - luma(clean.data, (y * clean.width + x) * 4);
    if (diff < worstDark) worstDark = diff;
    if (diff < -15) darkOver15 += 1;
  }
  return { worstDark, darkOver15 };
}

/** Replays patches onto an empty transparent repair layer and composites over `original`, matching `keepRestoredPhoto`. */
function compositeTransparentPatches(original: RestoreImage, patches: readonly Patch[]): Uint8Array {
  const out = new Uint8Array(original.data), bounds = boundsOfPatches(patches);
  if (!bounds) return out;
  const layer = new Uint8Array(bounds.width * bounds.height * 4);
  layPatches({ width: bounds.width, height: bounds.height, data: layer }, patches, bounds);
  for (let v = 0; v < bounds.height; v += 1) for (let u = 0; u < bounds.width; u += 1) {
    const from = (v * bounds.width + u) * 4;
    if (layer[from + 3] !== 255) continue;
    const to = ((bounds.y + v) * original.width + bounds.x + u) * 4;
    out[to] = layer[from]!; out[to + 1] = layer[from + 1]!; out[to + 2] = layer[from + 2]!;
  }
  return out;
}

it('leaves no dark star at 2-way or 3-way crossings, deduplicates tiles, replays via transparent layer, and reports Pass-1 progress', () => {
  const clean = texturedGround(), damaged: RestoreImage = { width: WIDTH, height: HEIGHT, data: new Uint8Array(clean.data) };
  const lines = [
    paintDeepScratch(damaged.data, WIDTH, HEIGHT, 160, 160, 0.12, 130, 5, 5.5, 0.42),
    paintDeepScratch(damaged.data, WIDTH, HEIGHT, 160, 160, Math.PI / 2 + 0.08, 130, 5, 5.5, 0.42),
  ];
  const untouched: RestoreImage = { width: WIDTH, height: HEIGHT, data: new Uint8Array(damaged.data) };
  const steps: number[] = [];
  const patches = mendLines(damaged, lines, null, (share) => steps.push(share));
  const { worstDark, darkOver15 } = worstDropNear(clean, damaged, 160, 160, 26);
  expect(worstDark).toBeGreaterThan(-18);
  expect(darkOver15).toBeLessThan(8);
  // No duplicate tile rects between Pass 1 and Pass 2.
  const tileKeys = patches.map((p) => `${p.x},${p.y},${p.width},${p.height}`);
  expect(new Set(tileKeys).size).toBe(patches.length);
  // Transparent-layer Keep/Undo replay matches in-place photo byte-for-byte.
  expect(compositeTransparentPatches(untouched, patches)).toEqual(damaged.data);
  // Progress advances smoothly during Pass 1 before Pass 2 finishes.
  expect(steps.some((s) => s > 0 && s < 0.4)).toBe(true);
  expect(steps.every((s, i) => i === 0 || s >= steps[i - 1]!)).toBe(true);
  expect(steps.at(-1)).toBe(1);

  // Three-way crossing
  const damaged3: RestoreImage = { width: WIDTH, height: HEIGHT, data: new Uint8Array(clean.data) };
  const lines3 = [
    paintDeepScratch(damaged3.data, WIDTH, HEIGHT, 160, 160, -0.45, 130, 4.5, 5, 0.40),
    paintDeepScratch(damaged3.data, WIDTH, HEIGHT, 160, 160, 0.55, 130, 3.8, 4.5, 0.38),
    paintDeepScratch(damaged3.data, WIDTH, HEIGHT, 160, 160, 1.52, 130, 3.2, 4, 0.36),
  ];
  const untouched3: RestoreImage = { width: WIDTH, height: HEIGHT, data: new Uint8Array(damaged3.data) };
  const patches3 = mendLines(damaged3, lines3, null);
  const m3 = worstDropNear(clean, damaged3, 160, 160, 26);
  expect(m3.worstDark).toBeGreaterThan(-20);
  expect(m3.darkOver15).toBeLessThan(12);
  expect(compositeTransparentPatches(untouched3, patches3)).toEqual(damaged3.data);
});

it('handles fold+scratch and liftable+unliftable crossings without order-dependent Pass-1 rim corruption', () => {
  // 1) Fold crossing a deep scratch: neither order corrupts the fold crack or loses transparent-layer parity.
  const clean = texturedGround(), foldImg: RestoreImage = { width: WIDTH, height: HEIGHT, data: new Uint8Array(clean.data) };
  const foldLine: FoundLine = { ...paintDeepScratch(foldImg.data, WIDTH, HEIGHT, 160, 160, 0.05, 130, 3.5, 0, 0), isFold: true };
  const deepLine = paintDeepScratch(foldImg.data, WIDTH, HEIGHT, 160, 160, Math.PI / 2 - 0.06, 130, 5, 5.5, 0.42);
  const orderA: RestoreImage = { width: WIDTH, height: HEIGHT, data: new Uint8Array(foldImg.data) };
  const orderB: RestoreImage = { width: WIDTH, height: HEIGHT, data: new Uint8Array(foldImg.data) };
  const pA = mendLines(orderA, [foldLine, deepLine], null);
  const pB = mendLines(orderB, [deepLine, foldLine], null);
  expect(compositeTransparentPatches(foldImg, pA)).toEqual(orderA.data);
  expect(compositeTransparentPatches(foldImg, pB)).toEqual(orderB.data);
  expect(orderA.data).toEqual(orderB.data);
  expect(worstDropNear(clean, foldImg, 160, 160, 24).darkOver15).toBeGreaterThan(500);
  expect(worstDropNear(clean, orderA, 160, 160, 24).darkOver15).toBeLessThan(12);

  // 2) Liftable scratch crossing an unliftable dense-rim scratch (> NO_RIM = 0.5): Pass 1 never lifts across the unliftable rim.
  const mixImg: RestoreImage = { width: WIDTH, height: HEIGHT, data: new Uint8Array(clean.data) };
  const liftable = paintDeepScratch(mixImg.data, WIDTH, HEIGHT, 160, 160, 0.1, 130, 5, 5.5, 0.40);
  const unliftable = paintDeepScratch(mixImg.data, WIDTH, HEIGHT, 160, 160, Math.PI / 2 + 0.1, 130, 5, 5.5, 0.72);
  const mixA: RestoreImage = { width: WIDTH, height: HEIGHT, data: new Uint8Array(mixImg.data) };
  const mixB: RestoreImage = { width: WIDTH, height: HEIGHT, data: new Uint8Array(mixImg.data) };
  const pmA = mendLines(mixA, [liftable, unliftable], null);
  const pmB = mendLines(mixB, [unliftable, liftable], null);
  expect(compositeTransparentPatches(mixImg, pmA)).toEqual(mixA.data);
  expect(compositeTransparentPatches(mixImg, pmB)).toEqual(mixB.data);
  // Both orders keep dark-star count in line with each other (no order-dependent rim lifting regression).
  const dropA = worstDropNear(clean, mixA, 160, 160, 26).darkOver15;
  const dropB = worstDropNear(clean, mixB, 160, 160, 26).darkOver15;
  expect(Math.abs(dropA - dropB)).toBeLessThanOrEqual(3);
  expect(Math.max(dropA, dropB)).toBeLessThan(35);
});

it('detects crossing pairs (including wideEnd tip proximity) while leaving single and distant lines untouched', () => {
  const base = { halfWidth: 3, certainty: 1, among: 1, weighed: 1 };
  const a: FoundLine = { ...base, points: [{ x: 20, y: 100 }, { x: 220, y: 100 }] };
  const b: FoundLine = { ...base, points: [{ x: 120, y: 10 }, { x: 120, y: 210 }] };
  const tipNear: FoundLine = { ...base, points: [{ x: 120, y: 145 }, { x: 120, y: 260 }] };
  const far: FoundLine = { ...base, points: [{ x: 20, y: 290 }, { x: 220, y: 290 }] };
  expect([...findCrossingSet([a], 24)]).toEqual([]);
  expect([...findCrossingSet([a, far], 24, 36)]).toEqual([]);
  expect([...findCrossingSet([a, b, far], 24)].sort((x, y) => x - y)).toEqual([0, 1]);
  expect([...findCrossingSet([a, tipNear], 24, 36)].sort((x, y) => x - y)).toEqual([0, 1]);
});
