import { describe, expect, it } from 'vitest';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel } from './sceneModel';
import type { SceneRawSegmentMask } from './sceneModelTypes';

// A wood-like table (directional grain, long light grain streaks, sensor noise) with 30 small light crumbs and a
// protected mug that carries its own small bright highlights (the live w10-mug request, 2026-12-07).
const width = 320, height = 240;
const GOAL = 'Remove the crumbs from the table, keep the mug, spoon and plate exactly as they are.';
const mugCx = 160, mugCy = 120, mugR = 46;

function prng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

interface Fixture {
  data: Uint8Array;
  mug: Uint8Array;
  specks: { cx: number; cy: number; pixels: number[] }[];
  grain: number[][];
}

function fixture(speckCount: number, seed = 7): Fixture {
  const rand = prng(seed);
  const n = width * height;
  const mug = new Uint8Array(n);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if ((x - mugCx) ** 2 + (y - mugCy) ** 2 <= mugR * mugR) mug[y * width + x] = 255;
  }
  const lum = new Float32Array(n);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    lum[y * width + x] = 14 * Math.sin(y * 0.33 + 2.5 * Math.sin(x * 0.021)) + 6 * Math.sin(y * 1.7 + x * 0.05)
      + (rand() - 0.5) * 10;
  }
  // Natural grain: long thin light streaks along the grain. The control: they must not be selected.
  const grain: number[][] = [];
  for (let k = 0; k < 14; k++) {
    const y0 = 6 + Math.floor(rand() * (height - 12)), x0 = Math.floor(rand() * (width - 90));
    const length = 45 + Math.floor(rand() * 40), pixels: number[] = [];
    for (let t = 0; t < length; t++) {
      const x = x0 + t, y = Math.round(y0 + 2 * Math.sin(t * 0.05));
      const i = y * width + x;
      if (mug[i]) continue;
      lum[i]! += 34;
      pixels.push(i);
    }
    grain.push(pixels);
  }
  const specks: Fixture['specks'] = [];
  const taken = new Uint8Array(n);
  while (specks.length < speckCount) {
    const r = 1 + rand() * 2.2;
    const cx = 6 + Math.floor(rand() * (width - 12)), cy = 6 + Math.floor(rand() * (height - 12));
    if ((cx - mugCx) ** 2 + (cy - mugCy) ** 2 <= (mugR + 10) ** 2) continue;
    const pixels: number[] = [];
    let clash = false;
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) continue;
      const i = y * width + x;
      if (taken[i]) clash = true;
      pixels.push(i);
    }
    if (clash) continue;
    for (let y = cy - 8; y <= cy + 8; y++) for (let x = cx - 8; x <= cx + 8; x++) {
      if (x >= 0 && y >= 0 && x < width && y < height) taken[y * width + x] = 1;
    }
    specks.push({ cx, cy, pixels });
  }
  const data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const l = lum[i]!;
    data.set([118 + l, 70 + l * 0.7, 40 + l * 0.45, 255].map(v => Math.max(0, Math.min(255, Math.round(v)))), i * 4);
    if (mug[i]) data.set([108, 128, 78, 255], i * 4);
  }
  for (const speck of specks) for (const i of speck.pixels) data.set([222, 200, 158, 255], i * 4);
  // Specular highlights on the protected mug look exactly like crumbs.
  for (const [dx, dy] of [[-20, -10], [0, -30], [15, 20], [30, 0], [-35, 15], [44, 4]]) {
    for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
      const i = (mugCy + dy + y) * width + mugCx + dx + x;
      if (mug[i]) data.set([240, 236, 220, 255], i * 4);
    }
  }
  return { data, mug, specks, grain };
}

const mask = (alpha: Uint8Array, score = 0.95): SceneRawSegmentMask => ({ alpha, width, height, score, scoreKind: 'predicted-iou' });

function scene(f: Fixture, asked: string[] = [], tableHoldsMug = false, tableCutsCrumbs = false) {
  // A detector's "table" can include what stands on it; then only the goal's kept objects protect the mug.
  const table = Uint8Array.from(f.mug, v => v && !tableHoldsMug ? 0 : 255);
  // The live table mask left the larger crumbs out as objects of their own (w4-crumbs run, 2026-12-07).
  if (tableCutsCrumbs) for (const speck of f.specks) for (const i of speck.pixels) table[i] = 0;
  const answers: Record<string, readonly SceneRawSegmentMask[]> = { mug: [mask(f.mug)], table: [mask(table)] };
  return buildTier0SceneModel({
    pixels: encodeGeneralImagePixels(width, height, f.data)!, nativeSize: { width, height }, documentRevision: 'scattered-specks',
    tools: { segmentText: async noun => { asked.push(noun); return answers[noun] ?? []; } },
  })!;
}

const context = { goal: GOAL, primaryTarget: true as const, removalTarget: true as const };

describe('a removal target made of many tiny scattered objects', () => {
  it.each([[false, false], [true, false], [false, true]])('masks the crumbs, never the protected mug, and leaves the natural grain (table holds mug: %s, cuts crumbs: %s)', async (tableHoldsMug, tableCutsCrumbs) => {
    const f = fixture(30);
    const s = scene(f, [], tableHoldsMug, tableCutsCrumbs);
    const result = await s.groundPartQuery('crumbs', { kind: 'find', noun: 'crumbs on the table', count: 'all' },
      undefined, context);
    expect(result.status, result.status === 'missing' ? result.reason : '').toBe('resolved');
    const alpha = s.getPart('crumbs')!.mask.resolveWorkingMask();
    const found = f.specks.filter(speck => speck.pixels.filter(i => alpha[i]! >= 128).length >= speck.pixels.length / 2);
    expect(found.length, 'crumbs inside the mask').toBeGreaterThanOrEqual(27);
    let onMug = 0;
    for (let i = 0; i < alpha.length; i++) if (f.mug[i] && alpha[i]) onMug++;
    expect(onMug, 'pixels written on the protected mug').toBe(0);
    let grainSelected = 0, grainTotal = 0;
    for (const streak of f.grain) for (const i of streak) { grainTotal++; if (alpha[i]! >= 128) grainSelected++; }
    expect(grainSelected / grainTotal, 'natural grain selected').toBeLessThan(0.03);
    let selected = 0;
    for (const value of alpha) if (value >= 128) selected++;
    expect(selected / alpha.length, 'the mask is the crumbs, not the table').toBeLessThan(0.03);
  });

  it('refuses with a plain reason when the table has no crumbs', async () => {
    const s = scene(fixture(0));
    const result = await s.groundPartQuery('crumbs', { kind: 'find', noun: 'crumbs on the table', count: 'all' },
      undefined, context);
    expect(result.status).toBe('missing');
    expect(result.status === 'missing' && result.reason).toMatch(/crumbs/);
  });

  it('leaves an ordinary noun on the text detector', async () => {
    const asked: string[] = [];
    const f = fixture(30);
    const s = scene(f, asked);
    const result = await s.groundPartQuery('mug', { kind: 'find', noun: 'mug', count: 'one' });
    expect(result.status).toBe('resolved');
    expect(asked).toEqual(['mug']);
  });
});
