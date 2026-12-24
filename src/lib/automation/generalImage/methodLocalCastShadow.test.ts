import { describe, expect, it } from 'vitest';
import { planLayout } from '@/lib/marketplace/layout';
import type { Rect } from '@/lib/marketplace/types';
import { wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import { prepareShadowPlacement } from '@/../scripts/catalogue/editorRuntime';
import { placeProductBesideShadow, productBesideCastShadow } from './methodLocalCastShadow';
import { measureLocalMethodPlacement, planLocalMethodLayout } from './methodLocalFraming';
import { finishLocalMethodReview, runLocalMethod, type LocalMethodSource } from './methodLocalRunner';
import { sampleTestVersion } from './methodSampleTestFixtures';

const SIZE = 400, WHITE = [250, 250, 250] as const, source = { width: SIZE, height: SIZE };
type Shape = readonly [x: number, y: number, width: number, height: number, paint: (x: number, y: number) => readonly number[]];
const BODY: Shape = [100, 80, 80, 220, () => [150, 60, 40]];
const flat = (grey: number) => () => [grey, grey, grey];

/** Shapes on a plain backdrop; the outline holds all of them. */
function drawn(...shapes: readonly Shape[]) {
  const data = new Uint8Array(SIZE * SIZE * 4), alpha = new Uint8Array(SIZE * SIZE);
  for (let i = 0; i < alpha.length; i++) data.set([...WHITE, 255], i * 4);
  for (const [left, top, width, height, paint] of shapes) for (let y = top; y < top + height; y++) for (let x = left; x < left + width; x++) {
    data.set(paint(x, y), (y * SIZE + x) * 4); alpha[y * SIZE + x] = 255;
  }
  const whole = wholeProductBounds(alpha, source)!;
  return { whole, data, product: productBesideCastShadow({ ...source, data }, alpha, whole, null, WHITE) };
}

describe('the product beside its cast shadow', () => {
  it('leaves a long floor shadow out of the box, on either side', () => {
    expect(drawn([180, 276, 90, 22, flat(200)], BODY).product).toEqual({ x: 100, y: 80, width: 80, height: 220 });
    expect(drawn([10, 276, 90, 22, flat(200)], BODY).product).toEqual({ x: 100, y: 80, width: 80, height: 220 });
  });

  const parts: readonly (readonly [string, readonly Shape[]])[] = [
    ['a short shadow', [[180, 276, 20, 18, flat(200)], BODY]],
    ['a grey base on both sides', [[60, 276, 200, 22, flat(200)], BODY]],
    ['a grey block higher than it is long', [[250, 220, 60, 78, flat(200)], [60, 80, 190, 220, () => [150, 60, 40]]]],
    ['a shadow of too few pixels to judge', [[116, 132, 20, 7, flat(200)], [92, 100, 24, 40, () => [150, 60, 40]]]],
    ['a grey arm held above the floor', [[180, 200, 90, 22, flat(200)], BODY]],
    ['a grey part with texture', [[180, 270, 90, 28, (x, y) => flat(x + y & 4 ? 215 : 150)()], BODY]],
    ['a pale body with a coloured tower at its end', [[160, 220, 200, 80, flat(215)], [100, 100, 60, 200, () => [150, 60, 40]]]],
    ['a second grey product standing close', [[192, 240, 100, 60, flat(180)], BODY]],
    ['a second grey product standing apart', [[240, 240, 80, 60, flat(180)], BODY]],
    ['a thin grey arm rising from the floor', [...Array.from({ length: 150 }, (_, i): Shape => [180 + i, 288 - Math.floor(i * 0.85), 1, 12, flat(180)]), BODY]],
    ['a grey foot with a coloured stripe', [[180, 276, 90, 22, flat(200)], [180, 283, 90, 8, () => [230, 170, 200]], BODY]],
    ['a grey cord with a plug', [[180, 280, 90, 3, flat(150)], [180, 294, 90, 3, flat(150)], [256, 283, 14, 12, flat(150)], BODY]],
    ['a coloured part', [[180, 276, 90, 22, () => [230, 200, 120]], BODY]],
    ['thin grey wires', [[180, 280, 90, 3, flat(150)], [180, 290, 90, 3, flat(150)], BODY]],
  ];
  it.each(parts)('keeps %s in the box', (_name, shapes) => {
    expect(drawn(...shapes).product).toBeNull();
  });

  it('keeps a thin spout on the lit side in the box', () => {
    const spout: Shape = [88, 120, 12, 8, () => [150, 60, 40]];
    expect(drawn([180, 276, 90, 22, flat(200)], spout, BODY).product).toEqual({ x: 88, y: 80, width: 92, height: 220 });
  });
});

describe('placing the product', () => {
  const canvas = { width: 1000, height: 1000 }, margin = 0.075;
  const frame = (whole: Rect, product: Rect) => {
    const base = planLocalMethodLayout(whole, { width: 2000, height: 2000 }, canvas, margin)!;
    const { scale, translateX, placedBox } = placeProductBesideShadow(base, whole, product, margin);
    return { base, scale, middle: (product.x + product.width / 2) * scale + translateX, placedBox };
  };

  it('centres and sizes the product when its shadow has room', () => {
    const { scale, middle, base } = frame({ x: 200, y: 200, width: 700, height: 1200 }, { x: 200, y: 200, width: 400, height: 1200 });
    expect(middle).toBeCloseTo(500);
    expect(scale).toBeCloseTo(base.scale);
  });

  it('keeps a shadow that is too long inside the canvas, never smaller or farther off than before', () => {
    const whole = { x: 200, y: 200, width: 1600, height: 900 }, product = { x: 200, y: 200, width: 800, height: 900 };
    const { base, scale, middle, placedBox } = frame(whole, product);
    expect(scale).toBeCloseTo(base.scale);
    expect(placedBox.right).toBeCloseTo(980);
    const before = 600 * base.scale + base.translateX;
    expect(before).toBeLessThan(middle);
    expect(middle).toBeLessThan(500);
  });

  it('does not enlarge a small photo for it', () => {
    expect(frame({ x: 10, y: 100, width: 860, height: 300 }, { x: 10, y: 100, width: 800, height: 300 }).scale).toBe(1);
  });

  it('is the same in Prepare and in a Look, and is what the position check expects', () => {
    const whole = { x: 200, y: 200, width: 700, height: 1200 }, productBox = { ...whole, width: 400 }, size = { width: 2000, height: 2000 };
    const options = { productBox, sourceBox: whole };
    const look = planLocalMethodLayout(whole, size, canvas, margin, undefined, options)!;
    expect(prepareShadowPlacement(size, whole, productBox, { name: 'square', ...canvas, outputPutUrl: '' }, margin)).toEqual(look);
    const at = ({ left, top, right, bottom }: typeof look.placedBox) => ({ x: left, y: top, width: right - left, height: bottom - top });
    expect(measureLocalMethodPlacement(at(look.placedBox), canvas, margin, undefined, options)).toEqual({ positionError: expect.closeTo(0, 9), fillError: expect.closeTo(0, 9) });
    const old = planLayout(whole, size, { fill: { min: null, targetMin: 0, targetMax: 1, layoutTarget: 0.85 }, exportCanvas: canvas });
    expect(measureLocalMethodPlacement(at(old.placedBox), canvas, margin, undefined, options).positionError).toBeGreaterThan(0.025);
  });

  it('gives a retained logo its room first', () => {
    const whole = { x: 200, y: 200, width: 700, height: 1200 }, productBox = { ...whole, width: 400 }, size = { width: 2000, height: 2000 };
    const reservedMark = { x: 850, y: 860, width: 120, height: 100 };
    expect(planLocalMethodLayout(whole, size, canvas, margin, undefined, { productBox, reservedMark }))
      .toEqual(planLocalMethodLayout(whole, size, canvas, margin, undefined, { reservedMark }));
  });
});

it('a saved Look delivers the product in the middle with its shadow kept, also when Review draws it first', async () => {
  const { definition } = await sampleTestVersion(700);
  if (definition.schema !== 'general-image-method-v6') throw new Error('Expected a local Look.');
  const { data } = drawn([180, 276, 90, 22, flat(200)], BODY), scale = 3, edge = SIZE * scale;
  const rgba = new Uint8Array(edge * edge * 4);
  for (let y = 0; y < edge; y++) for (let x = 0; x < edge; x++) {
    const from = (Math.floor(y / scale) * SIZE + Math.floor(x / scale)) * 4;
    rgba.set(data.subarray(from, from + 4), (y * edge + x) * 4);
  }
  const photo: LocalMethodSource = { width: edge, height: edge, rgba, identity: 'drawn', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' };
  const direct = await runLocalMethod(definition, photo);
  const review = await runLocalMethod(definition, photo, {}, undefined, undefined, 'review');
  if (review.status !== 'review-draft') throw new Error('Expected a reduced draft.');
  const kept = await finishLocalMethodReview(review.candidate, review.receipt, definition.artifact.checks, { margin: 0.1 });
  if (direct.status !== 'checks-passed' || kept.status !== 'checks-passed') throw new Error(`Held: ${JSON.stringify([direct.receipt.failures, kept.receipt.failures])}`);
  expect(kept.receipt.outputPixelDigest).toBe(direct.receipt.outputPixelDigest);
  const { rgba: out, width, height } = direct.candidate.preview;
  let left = width, right = 0, shaded = 0;
  for (let i = 0; i < width * height; i++) {
    const x = i % width, r = out[i * 4]!, b = out[i * 4 + 2]!;
    if (r - b > 60) { left = Math.min(left, x); right = Math.max(right, x); } else if (r < 235) shaded++;
  }
  expect(Math.abs((left + right + 1) / 2 / width - 0.5)).toBeLessThan(0.01);
  expect(shaded).toBeGreaterThan(5000);
});
