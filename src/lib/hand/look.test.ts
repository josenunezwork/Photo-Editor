import { isLineLeft } from './lineLeft';
import { describe, expect, it } from 'vitest';
import { applyHandStrokeAdjustment } from './adjustEntry';
import { readHandPlan } from './contract';
import { ignoredStrokeFields } from './ignoredFields';
import { composeRiskSheet, HAND_METER_LIMIT, lookAt, lookSeen, measurePoints, riskCrops } from './look';
import type { HandWork } from './play';
import type { HandPhoto } from './snapPath';

function solidPhoto(width: number, height: number, rgb: readonly [number, number, number]): HandPhoto {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgb[0]; data[i + 1] = rgb[1]; data[i + 2] = rgb[2]; data[i + 3] = 255;
  }
  return { data, height, width };
}

describe('hand meter, risk crops, ignoredFields, and adjustEntry', () => {
  it('measures color, stops, and spread without crossing a sharp edge', () => {
    const photo = solidPhoto(200, 100, [120, 120, 120]);
    for (let y = 0; y < 100; y += 1) for (let x = 0; x < 200; x += 1) {
      const p = (y * 200 + x) * 4;
      if (x < 100) { photo.data[p] = 180; photo.data[p + 1] = 60; photo.data[p + 2] = 50; }
      else { photo.data[p] = 240; photo.data[p + 1] = 235; photo.data[p + 2] = 220; }
    }
    const readings = measurePoints(photo, [[98, 50], [102, 50]], { radius: 10 });
    expect(readings[0]!.color).toBe('#b43c32');
    expect(readings[1]!.color).toBe('#f0ebdc');
    expect(readings[0]!.vary).toBe(0);
    expect(readings[1]!.stops - readings[0]!.stops).toBeGreaterThan(2);
  });

  it('maps meter points through seen and caps at 12 points', () => {
    const photo = solidPhoto(400, 200, [80, 100, 120]);
    for (let y = 0; y < 200; y += 1) for (let x = 200; x < 400; x += 1) {
      const p = (y * 400 + x) * 4;
      photo.data[p] = 200; photo.data[p + 1] = 200; photo.data[p + 2] = 200;
    }
    const looked = lookAt(photo, { x: 200, y: 0, w: 200, h: 200 }, { maxEdge: 100 });
    expect(lookSeen(photo, { x: 200, y: 0, w: 200, h: 200 }, { maxEdge: 100 })).toEqual(looked.seen);
    const readings = measurePoints(photo, Array.from({ length: 16 }, () => [50, 50] as const), { seen: looked.seen });
    expect(readings).toHaveLength(HAND_METER_LIMIT);
    expect(readings[0]!.color).toBe('#c8c8c8');
    expect(readings[0]!.photo).toEqual([300, 100]);

    const mask = solidPhoto(16, 16, [255, 255, 255]);
    for (let i = 3; i < mask.data.length; i += 4) mask.data[i] = 128;
    const lookedMask = lookAt(mask, undefined, { maxEdge: 16, maxEnlarge: 1 });
    expect(lookedMask.pixels[0]).toBeGreaterThanOrEqual(126);
    expect(lookedMask.pixels[0]).toBeLessThanOrEqual(130);
    expect(lookedMask.pixels[3]).toBe(255);
  });

  it('produces 100% 1:1 before-beside-after risk crops and packs a sheet', () => {
    const before = solidPhoto(1200, 800, [140, 140, 140]);
    const after = solidPhoto(1200, 800, [140, 140, 140]);
    for (let x = 100; x <= 1000; x += 1) {
      const p = (400 * 1200 + x) * 4;
      after.data[p] = 220; after.data[p + 1] = 220; after.data[p + 2] = 220;
    }
    const parsed = readHandPlan({ strokes: [{ tool: 'paint', color: '#dcdcdc', size: 12, path: [[100, 400], [550, 400], [1000, 400]] }] }, before);
    expect('plan' in parsed).toBe(true);
    if (!('plan' in parsed)) return;
    const works: HandWork[] = [{ patch: { data: new Uint8ClampedArray(4), rect: { x: 100, y: 400, w: 1, h: 1 } }, report: { tool: 'paint', done: true, say: 'Painted.', path: parsed.plan.strokes[0]!.path, numbers: {} } }];
    const crops = riskCrops(before, after, parsed.plan.strokes, works, { cropSize: 128, limit: 4 });
    expect(crops.length).toBeGreaterThanOrEqual(2);
    for (const crop of crops) {
      expect(crop.seen.size[0]).toBe(crop.seen.box[2]);
      expect(crop.width).toBe(crop.seen.size[0] * 2 + crop.gap);
    }
    expect(composeRiskSheet(crops)!.width).toBeGreaterThan(crops[0]!.width);
  });

  it('names ignored fields and adjusts stored stroke entries including single-stroke redo plans', () => {
    const parsed = readHandPlan({
      strokes: [
        { tool: 'heal', path: [[50, 50]], size: 10, corners: true, seen: { box: [200, 100, 200, 200], size: [100, 100] } },
        { tool: 'heal', path: [[10, 50], [90, 50]], size: 12 },
      ],
    }, { width: 1000, height: 1000 });
    expect('plan' in parsed).toBe(true);
    if (!('plan' in parsed)) return;
    expect(ignoredStrokeFields(parsed.plan.strokes[0]!, { spotFound: true }).map((i) => i.field)).toEqual(['size', 'corners']);
    expect(ignoredStrokeFields(parsed.plan.strokes[1]!, { lineFound: true }).map((i) => i.field)).toEqual(['size']);
    expect(ignoredStrokeFields(parsed.plan.strokes[1]!, { lineFound: false }).map((i) => i.field)).toEqual([]);
    const sel = readHandPlan({ strokes: [{ tool: 'select', area: true, amount: 0.6, path: [[10, 10], [80, 10], [80, 80]] }] }, { width: 200, height: 200 });
    expect('plan' in sel && ignoredStrokeFields(sel.plan.strokes[0]!).length === 0).toBe(true);
    const lvl = readHandPlan({ strokes: [{ tool: 'level', area: true, size: 8, soft: 24, path: [[10, 10], [80, 10], [80, 80]] }] }, { width: 200, height: 200 });
    expect('plan' in lvl && lvl.plan.strokes[0]!.amount === 0.6 && ignoredStrokeFields(lvl.plan.strokes[0]!).length === 0).toBe(true);

    const entry = { stroke: { tool: 'darken', area: true, amount: 0.5, path: [[10, 10], [80, 10], [80, 80]] }, strength: 1 };
    const off = applyHandStrokeAdjustment(entry, { off: true });
    expect('entry' in off && off.entry.strength === 0).toBe(true);
    if (!('entry' in off)) return;
    const on = applyHandStrokeAdjustment(off.entry, { off: false });
    expect('entry' in on && on.entry.strength === 1 && on.needsReplay).toBe(true);
    const redo = applyHandStrokeAdjustment(entry, { replace: { seen: { box: [0, 0, 100, 100], size: [50, 50] }, strokes: [{ tool: 'lighten', area: true, amount: 0.3, path: [[5, 5], [40, 5], [40, 40]] }] } });
    expect('entry' in redo && redo.entry.stroke.tool === 'lighten' && redo.entry.seen?.size[0] === 50).toBe(true);
  });

  it('knows that a cable still lies there when only one of its loops was healed', () => {
    const draw = (rows: readonly number[]) => { const data = new Uint8ClampedArray(200 * 200 * 4).fill(40); for (const y of rows) for (let x = 20; x < 180; x += 1) for (let t = -1; t <= 1; t += 1) data.set([220, 215, 205, 255], ((y + t) * 200 + x) * 4); return { width: 200, height: 200, data }; };
    const line = (y: number) => Array.from({ length: 17 }, (_, i) => ({ x: 20 + i * 9.5, y: y + 0.5, press: 1 })), healed = { tool: 'heal' as const, path: line(100), area: false };
    const place = (y: number) => ({ outline: line(y), soft: 0, score: 1 });
    expect(isLineLeft(draw([100, 106]), draw([106]), healed, [place(106)])).toBe(true);
    expect(isLineLeft(draw([100, 180]), draw([180]), healed, [place(180)])).toBe(false);
    expect(isLineLeft(draw([100]), draw([]), healed, [place(104)])).toBe(false);
  });
});
