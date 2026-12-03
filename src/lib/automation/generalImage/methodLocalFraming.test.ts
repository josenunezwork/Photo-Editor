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

it.each([
  {
    label: 'locker 93',
    box: { x: 253, y: 56, width: 494, height: 888 },
    mark: { x: 742, y: 905, width: 247, height: 81 },
    previousCenterX: 402.5, centerY: 484, fill: 818,
  },
  {
    label: 'mailbox 06',
    box: { x: 246.6, y: 158.65, width: 506.8, height: 682.7 },
    mark: { x: 754, y: 928, width: 227, height: 53 },
    previousCenterX: 408.5, centerY: 495.5, fill: 841,
  },
])('centres $label above reserved logo ink', ({ box, mark, previousCenterX, centerY, fill }) => {
  const options = { reservedMark: mark, maxEnlargement: 1.25, whenTooSmall: 'keep-size' as const };
  const scaleFirst = planLocalMethodLayout(box, canvas, canvas, 0.075, undefined, options)!;
  const preferred = planLocalMethodLayout(box, canvas, canvas, 0.075, undefined, { ...options, preferVerticalClearance: true })!;
  expect((scaleFirst.placedBox.left + scaleFirst.placedBox.right) / 2).toBeCloseTo(previousCenterX);
  const { left, right, top, bottom } = preferred.placedBox;
  expect((left + right) / 2).toBeCloseTo(500);
  expect((top + bottom) / 2).toBeCloseTo(centerY);
  expect(bottom - top).toBeCloseTo(fill);
  expect(left).toBeGreaterThanOrEqual(75);
  expect(top).toBeGreaterThanOrEqual(75 - 1e-6);
  expect(right).toBeLessThanOrEqual(925);
  expect(bottom).toBeLessThanOrEqual(925);
  expect(overlapsMarkClearance(preferred.placedBox, mark, canvas)).toBe(false);
});

it('prefers vertical clearance at the scale floor and falls back below it', () => {
  const box = { x: 300, y: 100, width: 400, height: 800 };
  const place = (y: number, preferVerticalClearance: boolean) =>
    planLocalMethodLayout(box, canvas, canvas, 0.075, undefined, {
      reservedMark: { x: 650, y, width: 300, height: 100 }, preferVerticalClearance,
    })!;
  const vertical = place(852, true);
  expect(vertical.scale).toBeCloseTo(place(852, false).scale * 0.90);
  expect((vertical.placedBox.left + vertical.placedBox.right) / 2).toBeCloseTo(500);
  expect(place(851, true)).toEqual(place(851, false));

  for (const reservedMark of [null, { x: 900, y: 950, width: 80, height: 30 }]) {
    expect(planLocalMethodLayout(box, canvas, canvas, 0.075, undefined, { reservedMark, preferVerticalClearance: true }))
      .toEqual(planLocalMethodLayout(box, canvas, canvas, 0.075, undefined, { reservedMark }));
  }
});
