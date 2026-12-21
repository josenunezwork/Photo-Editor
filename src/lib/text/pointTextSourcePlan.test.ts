import { describe, expect, it } from 'vitest';
import { createRasterLayer, createTextContent, type Layer } from '@/model/Layer';
import { sourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { planPointTextPlacementV1, planPointTextSourceV1, pointTextHasClippedDependentsV1, pointTextPlacementEligibleV1 } from './pointTextSourcePlan';

function fixture() {
  const layer = createRasterLayer({ id: 'title', name: 'Title', width: 20, height: 10 });
  layer.offset = { x: 100, y: 70 };
  layer.text = { ...createTextContent(20, 10), x: 3, y: 2, boxWidth: undefined, boxHeight: undefined };
  return layer;
}

describe('point text source growth geometry', () => {
  it('preserves the document anchor and old source while growing in every direction', () => {
    const layer = fixture();
    const result = planPointTextSourceV1(layer, layer.text!, { left: -4.2, top: -2, right: 35.1, bottom: 14.8 }, false);
    expect(result.kind).toBe('grow');
    if (result.kind !== 'grow') return;
    expect(result.layer.offset).toEqual({ x: 95, y: 68 });
    expect(result.layer.size).toEqual({ w: 41, h: 17 });
    expect(result.layer.sourceSize).toEqual(result.layer.size);
    expect(result.layer.offset.x + result.layer.text!.x).toBe(layer.offset.x + layer.text!.x);
    expect(result.layer.offset.y + result.layer.text!.y).toBe(layer.offset.y + layer.text!.y);
    expect(layer.size).toEqual({ w: 20, h: 10 });
  });
  it('contains the logical point anchor even when measured ink fits', () => {
    const layer = fixture();
    const requested = { ...layer.text!, x: 30.25, y: 11.5 };
    const result = planPointTextSourceV1(layer, requested, { left: 2, top: 1, right: 18, bottom: 9 }, false);
    expect(result.kind).toBe('grow');
    if (result.kind !== 'grow') return;
    expect(result.layer.text!.x).toBeLessThanOrEqual(result.layer.sourceSize.w - 1);
    expect(result.layer.text!.y).toBeLessThanOrEqual(result.layer.sourceSize.h - 1);
  });

  it('contains negative fractional anchors while preserving their document position', () => {
    const layer = fixture();
    const requested = { ...layer.text!, x: -5.5, y: -3.5 };
    const result = planPointTextSourceV1(layer, requested, { left: 1, top: 1, right: 18, bottom: 9 }, false);
    expect(result.kind).toBe('grow');
    if (result.kind !== 'grow') return;
    expect(result.layer.text!.x).toBe(0.5);
    expect(result.layer.text!.y).toBe(0.5);
    expect(result.layer.offset.x + result.layer.text!.x).toBe(layer.offset.x + requested.x);
    expect(result.layer.offset.y + result.layer.text!.y).toBe(layer.offset.y + requested.y);
  });

  it('does not shrink or disturb the source for fitting text', () => {
    const layer = fixture();
    expect(planPointTextSourceV1(layer, layer.text!, { left: 0, top: 0, right: 4, bottom: 4 }, false)).toEqual({ kind: 'fit', layer });
  });

  it.each([0, Math.PI / 3])('preserves nonuniform display scale and placement while growing at %f radians', rotation => {
    const layer = { ...fixture(), rotation, size: { w: 30, h: 7.5 } };
    const plan = planPointTextSourceV1(layer, layer.text!, { left: -4.2, top: -2, right: 35.1, bottom: 14.8 }, false);
    expect(plan.kind).toBe('grow');
    if (plan.kind !== 'grow') return;
    expect(plan.layer.sourceSize).toEqual({ w: 41, h: 17 });
    expect(plan.layer.size).toEqual({ w: 61.5, h: 12.75 });
    expect(plan.layer.rotation).toBe(rotation);
    expect(pointTextPlacementEligibleV1(layer, layer.text!, false)).toBe(false);

    // Check the old source and the overflowing draft against the same source-to-document map.
    for (const point of [{ x: 0, y: 0 }, { x: 20, y: 10 }, { x: -4.2, y: -2 }, { x: 35.1, y: 14.8 }]) {
      const before = sourceToDocumentPoint(layer, point);
      const after = sourceToDocumentPoint(plan.layer, { x: point.x + 5, y: point.y + 2 });
      expect(after.x).toBeCloseTo(before.x, 10);
      expect(after.y).toBeCloseTo(before.y, 10);
    }
  });

  it('keeps the original geometry when rotated text already fits', () => {
    const layer = { ...fixture(), rotation: Math.PI / 2 };
    const requested = { ...layer.text!, content: 'OK' };
    const plan = planPointTextSourceV1(layer, requested, { left: 2, top: 1, right: 18, bottom: 9 }, false);
    expect(plan).toEqual({ kind: 'fit', layer: { ...layer, text: requested } });
    if (plan.kind !== 'fit') return;
    expect(plan.layer.offset).toBe(layer.offset);
    expect(plan.layer.size).toBe(layer.size);
    expect(plan.layer.sourceSize).toBe(layer.sourceSize);
    expect(pointTextPlacementEligibleV1(layer, requested, false)).toBe(false);
  });

  it('distinguishes its own clipping run from an unrelated sibling run', () => {
    const title = fixture();
    const product = createRasterLayer({ id: 'product', name: 'Product', width: 20, height: 10 });
    const clipped = createRasterLayer({ id: 'shade', name: 'Shade', width: 20, height: 10, clipToBelow: true });
    expect(pointTextHasClippedDependentsV1(title, [title, product, clipped])).toBe(false);
    expect(pointTextHasClippedDependentsV1(title, [product, title, clipped])).toBe(true);
    expect(planPointTextSourceV1(title, title.text!, { left: 0, top: 0, right: 30, bottom: 10 }, pointTextHasClippedDependentsV1(title, [title, product, clipped])).kind).toBe('grow');
  });
  it('grows styled point text so added words and larger sizes are not chopped off', () => {
    const layer = { ...fixture(), styles: [
      { id: 'shadow', type: 'drop-shadow', enabled: true },
      { id: 'outline', type: 'stroke', enabled: true },
    ] as unknown as Layer['styles'] };
    expect(pointTextPlacementEligibleV1(layer, layer.text!, false)).toBe(true);
    const result = planPointTextSourceV1(layer, layer.text!, { left: -4, top: 0, right: 80, bottom: 20 }, false);
    expect(result.kind).toBe('grow');
    if (result.kind !== 'grow') return;
    expect(result.layer.sourceSize).toEqual({ w: 84, h: 20 });
    expect(result.layer.size).toEqual({ w: 84, h: 20 });
    expect(result.layer.offset).toEqual({ x: 96, y: 70 });
    expect(result.layer.text!.x).toBe(7);
    expect(result.layer.offset.x + result.layer.text!.x).toBe(layer.offset.x + layer.text!.x);
    expect(result.layer.offset.y + result.layer.text!.y).toBe(layer.offset.y + layer.text!.y);
    expect(result.layer.styles).toBe(layer.styles);
  });
  it('keeps excluded geometry on the legacy source path', () => {
    const layer = fixture();
    const ink = { left: 0, top: 0, right: 21, bottom: 10 };
    for (const variant of [
      { ...layer, hasMask: true }, { ...layer, clipToBelow: true },
      { ...layer, quad: { corners: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 22, y: 10 }, { x: 0, y: 10 }] } },
      { ...layer, effects: [{ enabled: true }] as Layer['effects'] },
      { ...layer, text: { ...layer.text!, boxWidth: 20 } },
    ] satisfies Layer[]) {
      expect(planPointTextSourceV1(variant, variant.text!, ink, false)).toMatchObject({ kind: 'legacy-source' });
    }
    expect(planPointTextSourceV1(layer, layer.text!, ink, true)).toMatchObject({ kind: 'legacy-source' });
    expect(planPointTextSourceV1(layer, layer.text!, { ...ink, right: Number.NaN }, false)).toMatchObject({ kind: 'refused' });
  });
});

describe('point text measured fit', () => {
  it('remeasures the rounded italic size before fitting full ink to the canvas', () => {
    const layer = fixture();
    layer.text = { ...layer.text!, fontSize: 96, italic: true };
    const measured = (text: NonNullable<Layer['text']>) => {
      const width = text.fontSize === 96 ? 2209.40625 : text.fontSize === 42 ? 966.615234375 : text.fontSize * 23;
      return { left: text.x - 5, right: text.x - 5 + width, top: text.y, bottom: text.y + text.fontSize };
    };
    const target = { x: 0, y: 0, w: 960, h: 640 };
    const result = planPointTextPlacementV1(layer, target, 'fit-bounds', 6, 400, measured);
    expect(result?.fontSize).toBe(41);
    const ink = measured(result!);
    expect(ink.left + layer.offset.x).toBeGreaterThanOrEqual(target.x);
    expect(ink.right + layer.offset.x).toBeLessThanOrEqual(target.x + target.w);
  });

  it.each(['fit-width', 'fit-bounds'] as const)('corrects nonlinear and nonmonotonic metrics for %s', operation => {
    const layer = fixture();
    layer.text = { ...layer.text!, fontSize: 40 };
    const visited: number[] = [];
    const measure = (text: NonNullable<Layer['text']>) => {
      visited.push(text.fontSize);
      const width = text.fontSize === 40 ? 80 : text.fontSize === 19 ? 52 : text.fontSize > 19 ? 54 : 48;
      return { left: text.x - 3.5, right: text.x - 3.5 + width, top: text.y - 2, bottom: text.y + 8 };
    };
    const target = { x: 35.25, y: 8.5, w: 50, h: 20 };
    const result = planPointTextPlacementV1(layer, target, operation, 6, 400, measure);
    expect(result?.fontSize).toBe(18);
    expect(visited).toEqual([40, 25, 24, 23, 22, 21, 20, 19, 18]);
    const ink = measure(result!);
    expect(ink.left + layer.offset.x).toBeGreaterThanOrEqual(target.x);
    expect(ink.right + layer.offset.x).toBeLessThanOrEqual(target.x + target.w);
    if (operation === 'fit-width') expect(result!.y).toBe(layer.text!.y);
  });

  it('checks height for fit-bounds and refuses when the minimum cannot fit', () => {
    const layer = fixture();
    layer.text = { ...layer.text!, fontSize: 40 };
    const measure = (text: NonNullable<Layer['text']>) => ({ left: text.x, right: text.x + text.fontSize,
      top: text.y - 2, bottom: text.y - 2 + text.fontSize * 2 });
    const target = { x: 0, y: 0, w: 100, h: 30 };
    const result = planPointTextPlacementV1(layer, target, 'fit-bounds', 6, 400, measure);
    expect(result?.fontSize).toBe(15);
    const ink = measure(result!);
    expect(ink.top + layer.offset.y).toBeGreaterThanOrEqual(target.y);
    expect(ink.bottom + layer.offset.y).toBeLessThanOrEqual(target.y + target.h);
    expect(planPointTextPlacementV1(layer, { ...target, h: 3 }, 'fit-bounds', 6, 400, measure)).toBeNull();
  });

  it.each(['left', 'center', 'right'] as const)('contains %s aligned ink with asymmetric bearings and fractional target coordinates', align => {
    const layer = fixture();
    layer.offset = { x: -12.25, y: 7.5 };
    layer.text = { ...layer.text!, fontSize: 40, align };
    const measure = (text: NonNullable<Layer['text']>) => {
      const left = text.align === 'left' ? 2 : text.align === 'center' ? text.fontSize * 0.4 : text.fontSize - 2;
      return { left: text.x - left - 1.25, right: text.x - left + text.fontSize + 2.5,
        top: text.y - 3.25, bottom: text.y - 3.25 + text.fontSize * 0.7 };
    };
    const target = { x: 13.25, y: 9.5, w: 45.5, h: 25.5 };
    const result = planPointTextPlacementV1(layer, target, 'fit-bounds', 6, 400, measure);
    expect(result).not.toBeNull();
    const ink = measure(result!);
    expect(ink.left + layer.offset.x).toBeGreaterThanOrEqual(target.x);
    expect(ink.right + layer.offset.x).toBeLessThanOrEqual(target.x + target.w);
    expect(ink.top + layer.offset.y).toBeGreaterThanOrEqual(target.y);
    expect(ink.bottom + layer.offset.y).toBeLessThanOrEqual(target.y + target.h);
  });

  it('refuses invalid or unavailable metrics and invalid search bounds', () => {
    const layer = fixture();
    const target = { x: 0, y: 0, w: 50, h: 50 };
    const invalid = () => ({ left: 0, right: Number.NaN, top: 0, bottom: 10 });
    expect(planPointTextPlacementV1(layer, target, 'fit-bounds', 6, 400, invalid)).toBeNull();
    expect(planPointTextPlacementV1(layer, target, 'fit-bounds', 6, 400, () => null)).toBeNull();
    expect(planPointTextPlacementV1(layer, target, 'fit-bounds', 6, 5000, () => ({ left: 0, right: 10, top: 0, bottom: 10 }))).toBeNull();
  });
});
