import { expect, it } from 'vitest';
import { wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import type { Rect } from '@/lib/marketplace/types';
import { alignApprovedBaseline, measureProductContactY, overlapsMarkClearance, planLocalMethodLayout } from './methodLocalFraming';

const source = { width: 240, height: 200 }, canvas = { width: 1000, height: 1000 }, margin = 0.08;
function matteFrom(rects: readonly Rect[]) {
  const matte = new Uint8Array(source.width * source.height);
  for (const { x, y, width, height } of rects) {
    for (let row = y; row < y + height; row++) matte.fill(255, row * source.width + x, row * source.width + x + width);
  }
  return matte;
}

it('aligns bottle, flat case and tripod at the same scale while preserving the whole matte', () => {
  const shapes = [
    [{ x: 90, y: 25, width: 55, height: 144 }, { x: 107, y: 10, width: 21, height: 20 }],
    [{ x: 28, y: 90, width: 177, height: 54 }],
    [{ x: 58, y: 40, width: 124, height: 60 }, { x: 58, y: 98, width: 5, height: 65 },
      { x: 109, y: 98, width: 5, height: 64 }, { x: 170, y: 98, width: 5, height: 65 }],
  ];
  const samples = shapes.map((shape, index) => {
    const matte = matteFrom(shape);
    const box = wholeProductBounds(matte, source)!;
    const contact = measureProductContactY(matte, source, box);
    expect(contact).toBe([169, 144, 163][index]);
    const centre = planLocalMethodLayout(box, source, canvas, margin)!;
    const aligned = alignApprovedBaseline(centre, 0.92, contact, margin);
    expect(aligned.evidence).toMatchObject({ status: 'aligned', actual: expect.closeTo(0.92, 10) });
    expect(aligned.transform.scale).toBe(centre.scale);
    expect(aligned.transform.translateX).toBe(centre.translateX);
    expect(aligned.transform.placedBox.top).toBeGreaterThanOrEqual(80 - 1e-6);
    expect(aligned.transform.placedBox.bottom).toBeCloseTo(920);
    expect(aligned.transform.placedBox.bottom - aligned.transform.placedBox.top).toBeCloseTo(centre.scale * box.height);
    return { centre: centre.placedBox.bottom, aligned: aligned.transform.placedBox.bottom };
  });
  const spread = (key: 'centre' | 'aligned') => Math.max(...samples.map(sample => sample[key])) - Math.min(...samples.map(sample => sample[key]));
  expect(spread('centre')).toBeGreaterThan(250);
  expect(spread('aligned')).toBeCloseTo(0);
  expect(samples.filter(sample => Math.abs(sample.centre - sample.aligned) > 1e-6)).toHaveLength(2);
});

it('ignores a soft diagonal shadow and a narrow cord without clipping either part of the admitted matte', () => {
  const matte = matteFrom([{ x: 40, y: 80, width: 145, height: 60 }, { x: 80, y: 139, width: 3, height: 18 }]);
  for (let x = 120; x < 157; x++) matte[(130 + x - 120) * source.width + x] ||= 80;
  const box = wholeProductBounds(matte, source)!;
  const contact = measureProductContactY(matte, source, box);
  expect(contact).toBe(140);
  const centre = planLocalMethodLayout(box, source, canvas, margin)!;
  const result = alignApprovedBaseline(centre, 0.92, contact, margin);
  expect(result.evidence).toMatchObject({ status: 'clamped', sourceContactY: 140 });
  expect(result.transform.placedBox.bottom).toBeCloseTo(920);
  expect(result.transform.placedBox.bottom - result.transform.placedBox.top).toBeCloseTo(centre.scale * box.height);
});

it('reports uncertain and clipped views and clamps around a reserved mark or a tight top margin', () => {
  const shape = [{ x: 30, y: 20, width: 180, height: 45 }, { x: 110, y: 64, width: 4, height: 65 }];
  const matte = matteFrom(shape), box = wholeProductBounds(matte, source)!;
  const floating = measureProductContactY(matte, source, box);
  expect(floating).toBeNull();
  const centre = planLocalMethodLayout(box, source, canvas, margin)!;
  expect(alignApprovedBaseline(centre, 0.92, floating, margin)).toMatchObject({ transform: centre, evidence: { status: 'unavailable', reason: 'contact-uncertain' } });
  expect(alignApprovedBaseline(centre, 0.92, 129, margin, null, true)).toMatchObject({ transform: centre, evidence: { status: 'unavailable', reason: 'source-clip' } });
  const mark = { x: 770, y: 865, width: 145, height: 90 };
  const reserved = alignApprovedBaseline(centre, 0.92, 129, margin, mark);
  expect(reserved.evidence.status).toBe('clamped');
  expect(reserved.transform.placedBox.bottom).toBeCloseTo(853);
  expect(overlapsMarkClearance(reserved.transform.placedBox, mark, canvas)).toBe(false);
  const top = alignApprovedBaseline(centre, 0.4, 129, margin);
  expect(top.evidence.status).toBe('clamped');
  expect(top.transform.placedBox.top).toBeCloseTo(80);
  expect(alignApprovedBaseline(centre, 0.92, 129, margin, { x: 300, y: 0, width: 400, height: 1000 }).evidence)
    .toMatchObject({ status: 'unavailable', reason: 'mark-clearance' });
});
