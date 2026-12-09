import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  auroc, backgroundDeparture, cropRgb, departureCrop, insidePatches, pythonRound, recallAtFpr,
} from './backgroundDeparture';
import { checkedOutputDirectory, parseRate, summarize } from './backgroundDepartureEval';

/** A unit vector along axis `axis` of `dim`. */
const axisToken = (axis: number, dim: number) => Array.from({ length: dim }, (_, d) => (d === axis ? 1 : 0));
/** Token grid from per-patch unit vectors. */
const grid = (tokens: readonly (readonly number[])[]) => Float32Array.from(tokens.flat());

describe('departureCrop (the study crop_box)', () => {
  it.each([
    // [width, height, roi, expected] from features.py crop_box run on the same inputs
    [1000, 1000, { x: 100, y: 300, width: 121, height: 50 }, { x: 10, y: 174, side: 302 }],
    [1000, 1000, { x: 400, y: 401, width: 123, height: 51 }, { x: 308, y: 272, side: 308 }],
    [1000, 1000, { x: 500, y: 500, width: 20, height: 20 }, { x: 398, y: 398, side: 224 }],
    [800, 300, { x: 700, y: 10, width: 200, height: 40 }, { x: 500, y: 0, side: 300 }],
    [1000, 700, { x: 990, y: 690, width: 5, height: 5 }, { x: 776, y: 476, side: 224 }],
  ])('%i x %i, roi %o -> %o', (width, height, roi, expected) => {
    expect(departureCrop(width, height, roi)).toEqual(expected);
  });

  it('rounds halves to even like Python', () => {
    expect([0.5, 1.5, 2.5, 302.5, 307.5, -2.5, -1.5, 9.5, 2.4, 2.6].map(pythonRound)).toEqual([0, 2, 2, 302, 308, -2, -2, 10, 2, 3]);
  });
});

describe('insidePatches', () => {
  const crop = { x: 0, y: 0, side: 37 * 4 };
  it('marks exactly the one patch a matte smaller than a patch falls in', () => {
    const inside = insidePatches({ roi: { x: 41, y: 9, width: 2, height: 2 }, alpha: new Uint8Array([0, 0, 0, 255]) }, crop);
    expect(inside.reduce((sum, v) => sum + v, 0)).toBe(1);
    expect(inside[(10 >> 2) * 37 + (42 >> 2)]).toBe(1);
  });

  it('ignores alpha 0 and matte pixels outside the crop', () => {
    const offset = { x: 100, y: 100, side: 148 };
    const alpha = new Uint8Array(4 * 1).fill(0); alpha[0] = 1; alpha[3] = 1; // pixels at x=98 (outside) and x=101 (inside)
    const inside = insidePatches({ roi: { x: 98, y: 120, width: 4, height: 1 }, alpha }, offset);
    expect(inside.reduce((sum, v) => sum + v, 0)).toBe(1);
    expect(inside[5 * 37 + 0]).toBe(1);
  });

  it('maps pixel p of a crop of side s to patch floor(p * 37 / s)', () => {
    const side = 302, alpha = new Uint8Array(side).fill(1);
    const inside = insidePatches({ roi: { x: 0, y: 0, width: side, height: 1 }, alpha }, { x: 0, y: 0, side });
    expect(inside.slice(0, 37).every(v => v === 1)).toBe(true);
    expect(inside.slice(37).every(v => v === 0)).toBe(true);
  });
});

describe('backgroundDeparture (E)', () => {
  const dim = 4;
  // Four patches: 0 and 1 are background, 2 and 3 inside the matte.
  const inside = new Uint8Array([0, 0, 1, 1]);
  const before = grid([axisToken(0, dim), axisToken(1, dim), axisToken(2, dim), axisToken(3, dim)]);

  it('scores 0 for a fill equal to background tokens', () => {
    const draft = grid([axisToken(2, dim), axisToken(3, dim), axisToken(1, dim), axisToken(0, dim)]);
    expect(backgroundDeparture(before, draft, inside, dim)).toBe(0);
  });

  it('scores 1 for a fill orthogonal to every background token', () => {
    const draft = grid([axisToken(0, dim), axisToken(1, dim), axisToken(2, dim), axisToken(3, dim)]);
    expect(backgroundDeparture(before, draft, inside, dim)).toBe(1);
  });

  it('averages over inside patches only: draft and before tokens elsewhere never count', () => {
    const draft = grid([axisToken(3, dim), axisToken(2, dim), axisToken(0, dim), axisToken(2, dim)]);
    // Inside: patch 2 matches background 0 (0), patch 3 is orthogonal to both keys (1): E = 0.5.
    expect(backgroundDeparture(before, draft, inside, dim)).toBe(0.5);
    const otherOutside = grid([axisToken(1, dim), axisToken(1, dim), axisToken(0, dim), axisToken(2, dim)]);
    const otherBeforeInside = grid([axisToken(0, dim), axisToken(1, dim), axisToken(0, dim), axisToken(0, dim)]);
    expect(backgroundDeparture(before, otherOutside, inside, dim)).toBe(0.5);
    expect(backgroundDeparture(otherBeforeInside, draft, inside, dim)).toBe(0.5);
  });

  it('a matte under one patch yields one inside patch and a score', () => {
    const one = new Uint8Array([0, 0, 0, 1]);
    const draft = grid([axisToken(0, dim), axisToken(1, dim), axisToken(2, dim), axisToken(3, dim)]);
    expect(backgroundDeparture(before, draft, one, dim)).toBe(1);
  });

  it('is null with no inside patch or no background patch', () => {
    expect(backgroundDeparture(before, before, new Uint8Array(4), dim)).toBeNull();
    expect(backgroundDeparture(before, before, new Uint8Array(4).fill(1), dim)).toBeNull();
  });

  it('refuses grids that do not match the flags', () => {
    expect(() => backgroundDeparture(before, before.subarray(0, 12), inside, dim)).toThrow(RangeError);
  });
});

describe('cropRgb', () => {
  it('copies the crop and drops alpha', () => {
    const data = new Uint8Array(3 * 2 * 4).map((_, i) => i);
    expect(Array.from(cropRgb({ width: 3, height: 2, data }, { x: 1, y: 0, side: 2 }))).toEqual([4, 5, 6, 8, 9, 10, 16, 17, 18, 20, 21, 22]);
    expect(() => cropRgb({ width: 3, height: 2, data }, { x: 2, y: 0, side: 2 })).toThrow(RangeError);
  });
});

describe('auroc and recallAtFpr (the study rules)', () => {
  it('counts ties half', () => {
    expect(auroc([1, 2, 3, 4], [false, false, true, true])).toBe(1);
    expect(auroc([1, 1], [false, true])).toBe(0.5);
    expect(auroc([3, 1, 2], [false, true, true])).toBe(0);
  });

  it('takes the lowest threshold whose good share is within the rate, matching a fraction exactly', () => {
    // 7 good at 1..7, 3 bad at 5, 6, 8. At FPR 3/7 the threshold is 5 (good 5, 6, 7 flagged).
    const scores = [1, 2, 3, 4, 5, 6, 7, 5, 6, 8], bad = [...Array(7).fill(false), true, true, true];
    expect(recallAtFpr(scores, bad, 3 / 7)).toEqual({ recall: 1, fpr: 3 / 7, threshold: 5 });
    expect(recallAtFpr(scores, bad, 2 / 7)).toEqual({ recall: 2 / 3, fpr: 2 / 7, threshold: 6 });
    expect(recallAtFpr(scores, bad, 0)).toEqual({ recall: 1 / 3, fpr: 0, threshold: 8 });
  });

  it('summarizes eval rows with E = -score', () => {
    const rows = [0.1, 0.2, 0.3, 0.4].map((e, i) => ({ group: 'p', score: -e, bad: i >= 2, family: 'f', case: 'c', draft: `d${i}` }));
    expect(summarize(rows, 0)).toMatchObject({ drafts: 4, bad: 2, auroc: 1, recall: 1, threshold: 0.3 });
  });
});

describe('backgroundDepartureEval paths and options', () => {
  it('reads a rate as a decimal or a fraction', () => {
    expect(parseRate('29/70')).toBe(29 / 70);
    expect(parseRate('0.414')).toBe(0.414);
    expect(() => parseRate('1.5')).toThrow();
    expect(() => parseRate('x')).toThrow();
  });

  it('refuses an output inside the repository or on a held-out path, and accepts a private folder', async () => {
    const repository = resolve(import.meta.dirname, '..', '..');
    await expect(checkedOutputDirectory(join(repository, '.tmp', 'departure-out'))).rejects.toThrow(/outside the repository/);
    await expect(checkedOutputDirectory(join(tmpdir(), 'heldout-bank', 'out'))).rejects.toThrow();
    await expect(checkedOutputDirectory(join(tmpdir(), 'hold-out', 'out'))).rejects.toThrow();
    await expect(checkedOutputDirectory('relative/out')).rejects.toThrow(/absolute/);
    const folder = await mkdtemp(join(tmpdir(), 'departure-'));
    try {
      await expect(checkedOutputDirectory(join(folder, 'out'))).resolves.toContain('departure-');
    } finally { await rm(folder, { recursive: true, force: true }); }
  });
});
