import { describe, expect, it } from 'vitest';
import { computeOutsideChangeReport, type RgbaImage } from './imageIo';
import { compareFollowupMeasures, scoreEvalMeasures, type EvalMeasure } from './measures';
import type { EvalTaskDefinition } from './types';

const rgb = (value: number) => [value, value, value] as const;
const raster = (fn: (x: number, y: number) => readonly [number, number, number], width = 24, height = 24): RgbaImage => {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) data.set([...fn(x, y), 255], (y * width + x) * 4);
  }
  return { width, height, data };
};

const detail = { label: 'detail', x: 3, y: 3, width: 14, height: 14 };
const task: EvalTaskDefinition = {
  id: 'test', status: 'frontier', category: 'overlay-text', photoPaths: ['test.png'], prompt: 'Test the metrics.',
  approvedArea: 'engine-finds-it', evaluationTargetBoxes: [detail], cropBoxes: [detail], paidCallCap: 0, rubric: [],
};
const diff = (source: RgbaImage, result: RgbaImage) => computeOutsideChangeReport(source, result, {
  approvedBoxes: null, evaluationTargetBoxes: [detail], engineMaskAlpha8: null,
});
const calculate = (measure: EvalMeasure, source: RgbaImage, result: RgbaImage) =>
  scoreEvalMeasures({ ...task, measures: [measure] }, source, result, measure.kind === 'outside' ? diff(source, result) : null)[0]!;

describe('deterministic bench measures', () => {
  it('counts a single changed pixel outside the approved evaluation box and ignores changes inside', () => {
    const source = raster(() => rgb(240));
    const inside = raster((x, y) => rgb(x === 4 && y === 4 ? 100 : 240));
    const spilled = raster((x, y) => rgb((x === 4 && y === 4) || (x === 22 && y === 22) ? 100 : 240));
    const rule = { id: 'outside', kind: 'outside', full: 0, zero: 0.25 } as const;
    expect(calculate(rule, source, inside)).toMatchObject({ value: 0, score: 1 });
    expect(calculate(rule, source, spilled)).toMatchObject({ score: 0, details: { changed: 1, pixels: 380 } });
    expect(calculate(rule, source, raster(() => rgb(240), 25))).toMatchObject({ value: null, score: 0 });
  });

  it('detects residual overlay color and reports count independently of color outside its crop', () => {
    const clean = raster((x, y) => x === 23 && y === 23 ? [200, 70, 50] : rgb(180));
    const marked = raster((x, y) => x === 7 && y === 7 ? [194, 74, 54] : rgb(180));
    const rule = { id: 'red', kind: 'overlay', crop: detail.label, color: [200, 70, 50], tolerance: 10, full: 0, zero: 0.4 } as const;
    expect(calculate(rule, marked, clean)).toMatchObject({ value: 0, score: 1 });
    expect(calculate(rule, marked, marked)).toMatchObject({ score: 0, details: { count: 1, pixels: 196 } });
  });

  it('flags lost edge energy in the named native crop', () => {
    const sharp = raster(x => rgb(x < 10 ? 40 : 200));
    const soft = raster(x => rgb(Math.min(200, Math.max(40, (x - 10) * 16 + 120))));
    const rule = { id: 'edges', kind: 'edge', crop: detail.label, full: 5, zero: 50 } as const;
    expect(calculate(rule, sharp, sharp)).toMatchObject({ value: 0, score: 1, details: { ratio: 1 } });
    const blurred = calculate(rule, sharp, soft);
    expect(blurred.score).toBe(0);
    expect(blurred.details!.ratio).toBeLessThan(0.5);
  });

  it('distinguishes balanced margins from an off-center or clipped product', () => {
    const centered = raster((x, y) => rgb(x >= 2 && x < 22 && y >= 4 && y < 20 ? 110 : 255));
    const shifted = raster((x, y) => rgb(x >= 4 && x < 24 && y >= 4 && y < 20 ? 110 : 255));
    const rule = { id: 'padding', kind: 'margin', inset: 8, full: 1, zero: 10 } as const;
    expect(calculate(rule, centered, centered)).toMatchObject({ score: 1, details: { imbalance: 0 } });
    expect(calculate(rule, centered, shifted)).toMatchObject({ score: 0, details: { right: 0 } });
    expect(calculate(rule, centered, raster(() => rgb(255)))).toMatchObject({ score: 0, value: null });
  });

  it('flags an off-target color at the median using CIEDE2000', () => {
    const target = [40, 70, 115] as const;
    const navy = raster(() => target);
    const brick = raster(() => [170, 58, 33]);
    const rule = { id: 'paint', kind: 'color', crop: detail.label, target, full: 1, zero: 12 } as const;
    expect(calculate(rule, brick, navy)).toMatchObject({ value: 0, score: 1, details: { r: 40, g: 70, b: 115 } });
    const offTarget = calculate(rule, brick, brick);
    expect(offTarget.score).toBe(0);
    expect(offTarget.value).toBeGreaterThan(30);
  });

  it('detects the wrong output dimension even for otherwise identical images', () => {
    const source = raster(() => rgb(50));
    const short = raster(() => rgb(50), 24, 23);
    const rule = { id: 'size', kind: 'size', width: 24, height: 24, full: 0, zero: 1 } as const;
    expect(calculate(rule, source, source)).toMatchObject({ value: 0, score: 1, details: { width: 24, height: 24 } });
    expect(calculate(rule, source, short)).toMatchObject({ value: 1, score: 0, details: { width: 24, height: 23 } });
  });

  it('detects a dirty white border and underexposed midtones', () => {
    const rule = { id: 'white', kind: 'white', full: 0, zero: 10 } as const;
    const white = raster(() => rgb(255));
    const dirty = raster((x, y) => rgb(x === 0 || y === 0 ? 215 : 255));
    expect(calculate(rule, white, white)).toMatchObject({ value: 0, score: 1 });
    expect(calculate(rule, white, dirty).score).toBe(0);
    const tone = { id: 'tone', kind: 'tone', crop: detail.label, target: 130, full: 1, zero: 10 } as const;
    expect(calculate(tone, white, raster(() => rgb(130))).score).toBe(1);
    expect(calculate(tone, white, raster(() => rgb(119))).score).toBe(0);
  });

  it('requires measured improvement over the saved draft and refuses new collateral', () => {
    const nearMiss = raster((x, y) => rgb(x === 10 && y === 10 ? 211 : 255));
    const fixed = raster(() => rgb(255));
    const spill = raster((x, y) => rgb(x === 22 && y === 22 ? 211 : 255));
    const rules = [
      { id: 'white', kind: 'white', crop: detail.label, full: 0, zero: 2 },
      { id: 'outside', kind: 'outside', full: 0, zero: 0.2 },
    ] as const;
    const read = (output: RgbaImage) => scoreEvalMeasures({ ...task, measures: rules }, nearMiss, output, diff(nearMiss, output));
    const before = read(nearMiss);
    expect(compareFollowupMeasures('white', before, read(fixed))).toMatchObject({ improved: true, primaryImproved: true, preservationHeld: true });
    expect(compareFollowupMeasures('white', before, read(spill))).toMatchObject({ improved: false, primaryImproved: true, preservationHeld: false });
    expect(compareFollowupMeasures('white', before, before)).toMatchObject({ improved: false, primaryImproved: false });
  });
});
