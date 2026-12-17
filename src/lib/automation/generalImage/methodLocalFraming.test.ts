import { describe, expect, it } from 'vitest';
import { wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import type { Rect, Size } from '@/lib/marketplace/types';
import { planLayout, type LayoutTransform } from '@/lib/marketplace/layout';
import { alignApprovedBaseline, isLocalMethodMarginAdjusted, measureLocalMethodPlacement, measureProductContactY,
  overlapsMarkClearance, planLocalMethodLayout, type LocalMethodFramingOptions } from './methodLocalFraming';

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

// Freeze the previous band's selection so over-cap, tie and null results retain their qualified framing.
interface ClippedEdges {
  readonly left: boolean;
  readonly right: boolean;
  readonly top: boolean;
  readonly bottom: boolean;
}

function originalMarkClearanceGap(canvas: Size): number {
  return Math.max(4, Math.round(Math.min(canvas.width, canvas.height) * 0.012));
}

function originalMarkClearanceZone(mark: Rect, canvas: Size) {
  const gap = originalMarkClearanceGap(canvas);
  return {
    left: Math.max(0, mark.x - gap),
    top: Math.max(0, mark.y - gap),
    right: Math.min(canvas.width, mark.x + mark.width + gap),
    bottom: Math.min(canvas.height, mark.y + mark.height + gap),
  };
}

function originalOverlapsMarkClearance(
  placedBox: LayoutTransform['placedBox'],
  mark: Rect,
  canvas: Size,
): boolean {
  const zone = originalMarkClearanceZone(mark, canvas);
  return placedBox.left < zone.right - 1e-6 && placedBox.right > zone.left + 1e-6
    && placedBox.top < zone.bottom - 1e-6 && placedBox.bottom > zone.top + 1e-6;
}

function originalFullMarginBand(canvas: Size, margin: number, clipped?: ClippedEdges): Rect {
  if (!clipped) {
    return { x: canvas.width * margin, y: canvas.height * margin, width: canvas.width * (1 - 2 * margin), height: canvas.height * (1 - 2 * margin) };
  }
  const x0 = clipped.left ? 0 : canvas.width * margin;
  const x1 = clipped.right ? canvas.width : canvas.width * (1 - margin);
  const y0 = clipped.top ? 0 : canvas.height * margin;
  const y1 = clipped.bottom ? canvas.height : canvas.height * (1 - margin);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

function originalPlaceSubjectInBand(
  box: Rect,
  canvas: Size,
  band: Rect,
  clipped: ClippedEdges | undefined,
  maxEnlargement: number,
  keepSize: boolean,
  forceNative = false,
): { readonly transform: LayoutTransform; readonly band: Rect; readonly clampedToNative: boolean } | null {
  if (band.width <= 1 || band.height <= 1) return null;
  const idealScale = Math.min(band.width / box.width, band.height / box.height);
  const clampedToNative = keepSize && (idealScale > maxEnlargement + 1e-6 || (forceNative && idealScale > 1 + 1e-6));
  const scale = clampedToNative ? 1 : idealScale;
  const width = box.width * scale, height = box.height * scale;
  if (width > band.width + 1e-5 || height > band.height + 1e-5) return null;
  if (!clipped) {
    const left = band.x + (band.width - width) / 2, top = band.y + (band.height - height) / 2;
    return {
      band,
      clampedToNative,
      transform: { scale, translateX: left - box.x * scale, translateY: top - box.y * scale, canvas, mode: 'centre',
        placedBox: { left, top, right: left + width, bottom: top + height } },
    };
  }
  const { left, right, top, bottom } = clipped;
  const xEdges = Number(left) + Number(right), yEdges = Number(top) + Number(bottom);
  if ((!xEdges && !yEdges) || xEdges + yEdges > 2) return null;
  if ((xEdges === 2 && Math.abs(width - band.width) > 1e-6) || (yEdges === 2 && Math.abs(height - band.height) > 1e-6)) return null;
  const x = left ? band.x : right ? band.x + band.width - width : band.x + (band.width - width) / 2;
  const y = top ? band.y : bottom ? band.y + band.height - height : band.y + (band.height - height) / 2;
  return {
    band,
    clampedToNative,
    transform: { scale, translateX: x - box.x * scale, translateY: y - box.y * scale, canvas, mode: 'centre',
      placedBox: { left: x, top: y, right: right ? band.x + band.width : x + width, bottom: bottom ? band.y + band.height : y + height } },
  };
}

function originalBandSelection(box: Rect, source: Size, canvas: Size, margin: number, clipped?: ClippedEdges, options?: LocalMethodFramingOptions) {
  const maxEnlargement = options?.maxEnlargement ?? 1;
  const keepSize = options?.whenTooSmall === 'keep-size';
  const fullBand = originalFullMarginBand(canvas, margin, clipped);
  const full = !clipped && !options?.reservedMark && (!keepSize || (1 - 2 * margin) * Math.min(canvas.width / box.width, canvas.height / box.height) <= maxEnlargement + 1e-6)
    ? { transform: planLayout(box, source, { fill: { min: null, targetMin: 0, targetMax: 1, layoutTarget: 1 - 2 * margin }, exportCanvas: canvas }), band: fullBand, clampedToNative: false }
    : originalPlaceSubjectInBand(box, canvas, fullBand, clipped, maxEnlargement, keepSize);
  if (!full || !options?.reservedMark || options.useFullBand) return full;
  const mark = options.reservedMark;
  if (!originalOverlapsMarkClearance(full.transform.placedBox, mark, canvas)) return full;

  const zone = originalMarkClearanceZone(mark, canvas);
  const isBottom = mark.y + mark.height / 2 >= canvas.height / 2;
  const isRight = mark.x + mark.width / 2 >= canvas.width / 2;
  let vPlaced: NonNullable<ReturnType<typeof originalPlaceSubjectInBand>> | null = null;
  let hPlaced: NonNullable<ReturnType<typeof originalPlaceSubjectInBand>> | null = null;
  if (isBottom ? !clipped?.bottom : !clipped?.top) {
    const vBand: Rect = isBottom
      ? { x: fullBand.x, y: fullBand.y, width: fullBand.width, height: zone.top - fullBand.y }
      : { x: fullBand.x, y: zone.bottom, width: fullBand.width, height: fullBand.y + fullBand.height - zone.bottom };
    const placed = originalPlaceSubjectInBand(box, canvas, vBand, clipped, maxEnlargement, keepSize, full.clampedToNative);
    if (placed && placed.transform.scale >= full.transform.scale * 0.75 && !originalOverlapsMarkClearance(placed.transform.placedBox, mark, canvas)) {
      vPlaced = placed;
    }
  }
  if (isRight ? !clipped?.right : !clipped?.left) {
    const hBand: Rect = isRight
      ? { x: fullBand.x, y: fullBand.y, width: zone.left - fullBand.x, height: fullBand.height }
      : { x: zone.right, y: fullBand.y, width: fullBand.x + fullBand.width - zone.right, height: fullBand.height };
    const placed = originalPlaceSubjectInBand(box, canvas, hBand, clipped, maxEnlargement, keepSize, full.clampedToNative);
    if (placed && placed.transform.scale >= full.transform.scale * 0.75 && !originalOverlapsMarkClearance(placed.transform.placedBox, mark, canvas)) {
      hPlaced = placed;
    }
  }
  if (vPlaced && hPlaced) {
    if (options?.preferVerticalClearance) {
      return vPlaced.transform.scale >= hPlaced.transform.scale * 0.90 ? vPlaced : hPlaced;
    }
    const candidates = [vPlaced, hPlaced];
    candidates.sort((a, b) => (b.transform.scale - a.transform.scale) || (b.band.width * b.band.height - a.band.width * a.band.height));
    return candidates[0]!;
  }
  return vPlaced ?? hPlaced ?? full;
}

const mailbox32 = { x: 266, y: 149, width: 500, height: 678 };
const mailboxMark = { x: 754, y: 928, width: 227, height: 53 };
const keepSize = { reservedMark: mailboxMark, maxEnlargement: 1.25, whenTooSmall: 'keep-size' as const };

it('uses the larger within-cap vertical needs-check placement for mailbox 32', () => {
  const options = { ...keepSize, preferVerticalClearance: true };
  const plain = planLocalMethodLayout(mailbox32, canvas, canvas, 0.075, undefined, { ...options, whenTooSmall: 'needs-check' });
  expect(plain?.scale).toBeCloseTo(841 / 678, 10);
  expect(planLocalMethodLayout(mailbox32, canvas, canvas, 0.075, undefined, options)).toEqual(plain);
  expect(isLocalMethodMarginAdjusted(mailbox32, canvas, canvas, 0.075, undefined, options)).toBe(false);
});

it('measures the former native mailbox 32 placement as underfilled on the vertical route', () => {
  const oldBox = { x: 250, y: 161, width: 500, height: 678 };
  const options = { ...keepSize, sourceBox: mailbox32, preferVerticalClearance: true };
  expect(measureLocalMethodPlacement(oldBox, canvas, 0.075, undefined, options).fillError).toBeGreaterThan(0.1);
});

it('keeps the original mailbox 32 placement when scale-first clearance exceeds the cap', () => {
  const plain = planLocalMethodLayout(mailbox32, canvas, canvas, 0.075, undefined, { ...keepSize, whenTooSmall: 'needs-check' });
  expect(plain?.scale).toBeCloseTo(850 / 678, 10);
  expect(planLocalMethodLayout(mailbox32, canvas, canvas, 0.075, undefined, keepSize)?.scale).toBe(1);
  expect(isLocalMethodMarginAdjusted(mailbox32, canvas, canvas, 0.075, undefined, keepSize)).toBe(true);
});

it('uses every strictly larger within-cap needs-check placement and otherwise preserves keep-size', () => {
  let withinCap = 0, overCap = 0, improved = 0, preserved = 0;
  const sizes = [300, 400, 500, 600, 700, 800, 900];
  const boxes = sizes.flatMap(width => sizes.map(height => ({ x: (1000 - width) / 2, y: (1000 - height) / 2, width, height })));
  const marks = [19, 754].flatMap(x => [19, 928].map(y => ({ x, y, width: 227, height: 53 })));
  const check = (box: Rect, options: LocalMethodFramingOptions, clipped?: ClippedEdges) => {
    const original = originalBandSelection(box, canvas, canvas, 0.075, clipped, options);
    const plain = originalBandSelection(box, canvas, canvas, 0.075, clipped, { ...options, whenTooSmall: 'needs-check' });
    const inside = plain !== null && plain.transform.scale <= (options.maxEnlargement ?? 1) + 1e-6;
    if (inside) withinCap++;
    else if (plain) overCap++;
    const usePlain = original && plain && inside && plain.transform.scale > original.transform.scale + 1e-6;
    if (usePlain) improved++;
    else preserved++;
    const expected = usePlain ? plain : original;
    const actual = planLocalMethodLayout(box, canvas, canvas, 0.075, clipped, options);
    expect(actual).toEqual(expected?.transform ?? null);
    expect(isLocalMethodMarginAdjusted(box, canvas, canvas, 0.075, clipped, options)).toBe(expected?.clampedToNative === true);
    if (actual && plain && inside) expect(actual.scale + 1e-6).toBeGreaterThanOrEqual(plain.transform.scale);
    if (usePlain && options.reservedMark) expect(overlapsMarkClearance(actual!.placedBox, options.reservedMark, canvas)).toBe(false);
  };
  for (const box of [...boxes, mailbox32]) for (const reservedMark of marks) {
    for (const maxEnlargement of [1, 1.25, 1.5]) for (const preferVerticalClearance of [false, true]) {
      check(box, { ...keepSize, reservedMark, maxEnlargement, preferVerticalClearance });
    }
  }
  check(mailbox32, { ...keepSize, reservedMark: null });
  check(mailbox32, { ...keepSize, preferVerticalClearance: true, useFullBand: true });
  check(mailbox32, { ...keepSize, preferVerticalClearance: true }, { left: true, top: false, right: false, bottom: false });
  check(mailbox32, keepSize, { left: true, top: true, right: true, bottom: false });
  console.info('Keep-size framing grid', { withinCap, overCap, improved, preserved });
  expect(withinCap + overCap).toBe(1203);
  expect(improved).toBeGreaterThan(0);
  expect(preserved).toBeGreaterThan(0);
  expect(overCap).toBeGreaterThan(0);
});

it.each([
  [{ x: 184, y: 95, width: 647, height: 636 }, { left: 176.5, top: 182, right: 823.5, bottom: 818 }],
  [{ x: 134, y: 223, width: 630, height: 582 }, { left: 185, top: 209, right: 815, bottom: 791 }],
  [{ x: 216, y: 226, width: 546, height: 528 }, { left: 227, top: 236, right: 773, bottom: 764 }],
])('retains native framing for a below-cap-floor mailbox geometry %j', (box, placedBox) => {
  const options = { ...keepSize, preferVerticalClearance: true };
  expect(planLocalMethodLayout(box, canvas, canvas, 0.075, undefined, options)).toMatchObject({ scale: 1, placedBox });
  expect(isLocalMethodMarginAdjusted(box, canvas, canvas, 0.075, undefined, options)).toBe(true);
});

describe('placement of the visible product, not of the outline', () => {
  const size = { width: 400, height: 400 }, canvas = { width: 400, height: 400 }, margin = 0.1;
  type Piece = readonly [x: number, y: number, w: number, h: number, value: number];
  const framed = (pieces: readonly Piece[]) => {
    const rgba = new Uint8Array(400 * 400 * 4).fill(255), mask = new Uint8Array(400 * 400);
    for (const [x, y, w, h, value] of pieces) for (let dy = 0; dy < h; dy += 1) for (let dx = 0; dx < w; dx += 1) {
      const i = (y + dy) * 400 + x + dx;
      rgba.fill(value, i * 4, i * 4 + 3); mask[i] = 255;
    }
    const box = wholeProductBounds(mask, size)!, scale = 320 / Math.max(box.width, box.height);
    const placed = { x: 200 - box.width * scale / 2, y: 200 - box.height * scale / 2, width: box.width * scale, height: box.height * scale };
    return measureLocalMethodPlacement(placed, { ...canvas, source: { ...size, rgba }, mask, transform: { scale } }, margin);
  };
  const product: Piece = [100, 60, 140, 240, 90];

  it('reports a faint speck that pushed the product off centre, and one on each side that shrank it', () => {
    expect(framed([product]).positionError).toBe(0);
    expect(framed([product, [370, 280, 3, 3, 240]]).positionError).toBeGreaterThan(0.1);
    const both = framed([[60, 150, 260, 120, 90], [4, 200, 2, 2, 240], [376, 200, 2, 2, 240]]);
    expect(both.positionError).toBeLessThan(0.01);
    expect(both.fillError).toBeGreaterThan(0.1);
  });

  it.each<[string, readonly Piece[]]>([
    ['a hair-thin aerial joined to the product', [product, [239, 100, 120, 1, 120]]],
    ['a loose dark screw', [product, [370, 280, 5, 5, 60]]],
    ['a white product on white with a faint edge', [[100, 60, 140, 240, 251], [240, 60, 60, 240, 254]]],
    ['a chain of links', [product, ...Array.from({ length: 14 }, (_, i): Piece => [246 + i * 9, 120, 6, 2, 100])]],
  ])('accepts %s', (_name, pieces) => {
    const placement = framed(pieces);
    expect(placement.positionError).toBeLessThan(0.025);
    expect(placement.fillError).toBeLessThan(0.04);
  });
});
