import { describe, expect, it } from 'vitest';
import { constrainRotatedCrop, cropOutputRect, cropTurnAngle, documentForCropRotation, drawnCropRect, horizonAngle, horizonCorrection, moveConstrainedRotatedCrop, resizedCropRect, slideRotatedCrop } from './cropGeometry';
import { rotatePointAround, layerDocumentCorners } from '@/lib/layer/layerTransform';
import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer } from '@/model/Layer';
import { planDocumentGeometry } from '@/lib/document/documentGeometry';

describe('constrained crop rotation', () => {
  it.each([-45, -15, -3, 0, 3, 15, 45])('keeps every corner within the source at %s degrees', degrees => {
    const size = { width: 6000, height: 4000 }, angle = degrees * Math.PI / 180;
    for (const rect of [{ x: 0, y: 0, w: 6000, h: 4000 }, { x: 5000, y: 100, w: 700, h: 1000 }]) {
      const crop = constrainRotatedCrop(rect, size, angle);
      expect(crop.w / crop.h).toBeCloseTo(rect.w / rect.h);
      for (const corner of [{ x: crop.x, y: crop.y }, { x: crop.x + crop.w, y: crop.y }, { x: crop.x, y: crop.y + crop.h }, { x: crop.x + crop.w, y: crop.y + crop.h }]) {
        const source = rotatePointAround(corner, { x: 3000, y: 2000 }, -angle);
        expect(source.x).toBeGreaterThanOrEqual(-1e-8);
        expect(source.y).toBeGreaterThanOrEqual(-1e-8);
        expect(source.x).toBeLessThanOrEqual(6000 + 1e-8);
        expect(source.y).toBeLessThanOrEqual(4000 + 1e-8);
      }
    }
  });
  it('uses inward integer edges for both the readout and commit without shrinking twice', () => {
    const size = { width: 4592, height: 3064 }, angle = -.02618;
    expect(cropOutputRect({ x: 0, y: 0, w: 0, h: 0 }, size, angle).w).toBe(0);
    const output = cropOutputRect({ x: 0, y: 0, w: 4592, h: 3064 }, size, angle);
    expect(Object.values(output).every(Number.isSafeInteger)).toBe(true);
    expect(cropOutputRect(output, size, angle)).toEqual(output);
    expect(cropOutputRect({ x: 0, y: 0, w: 4592, h: 3064 }, size, angle, false)).toEqual({ x: 0, y: 0, w: 4592, h: 3064 });
  });
  it('corrects either direction of a horizon or a strong vertical', () => {
    const tilt = Math.atan2(10, 100);
    expect(horizonCorrection({ x: 0, y: 0 }, { x: 100, y: 10 })).toBeCloseTo(-tilt);
    expect(horizonCorrection({ x: 100, y: 10 }, { x: 0, y: 0 })).toBeCloseTo(-tilt);
    expect(horizonCorrection({ x: 0, y: 0 }, { x: -10, y: 100 })).toBeCloseTo(-tilt);
  });
  it('adds a line drawn over a turned photo to the turn it already has', () => {
    const tilt = Math.atan2(10, 100);
    expect(horizonAngle(0.2, { x: 0, y: 0 }, { x: 100, y: 10 })).toBeCloseTo(0.2 - tilt);
    expect(horizonAngle(0.2, { x: 0, y: 0 }, { x: 100, y: 0 })).toBeCloseTo(0.2);
    expect(horizonAngle(-0.75, { x: 0, y: 0 }, { x: 100, y: 10 })).toBeCloseTo(Math.PI / 2 - 0.75 - tilt);
  });
  it('turns the mask of a look with the photo, also one that was moved, with its look or apart from it', () => {
    const look = { ...createAdjustmentLayer({ id: 'look', name: 'Look', width: 600, height: 400, effects: [] }), hasMask: true, maskProperties: { inverted: true } };
    const before = createDocument({ width: 600, height: 400, name: 'Mask', layers: [look] });
    const crop = { kind: 'crop' as const, x: 50, y: 50, width: 500, height: 300, angle: Math.PI / 4 };
    const planned = planDocumentGeometry(before, crop);
    if (planned.kind !== 'planned') throw new Error('Expected crop plan');
    expect(planned.resourceEntries[0]!.mask).toEqual({ from: { w: 600, h: 400 }, to: { w: 500, h: 300 }, documentGrid: true });
    const preview = documentForCropRotation(before, crop.angle).layers[0]!;
    expect(preview).toMatchObject({ offset: { x: 0, y: 0 }, rotation: crop.angle });
    for (const layer of [planned.after.layers[0]!, preview]) expect(layer.maskProperties).toEqual({ inverted: true });
    // Wherever the mask was moved to, the crop puts it back on the frame's grid and leaves nothing of the move.
    for (const moved of [{ offset: { x: 10, y: 0 } }, { maskProperties: { inverted: true, offset: { x: 10, y: 0 } } }, { offset: { x: 4, y: 0 }, maskProperties: { inverted: true, offset: { x: 6, y: 0 } } }]) {
      const document = createDocument({ width: 600, height: 400, name: 'Mask', layers: [{ ...look, ...moved }] });
      const result = planDocumentGeometry(document, crop);
      if (result.kind !== 'planned') throw new Error('Expected crop plan');
      expect(result.resourceEntries[0]!.movedMaskCrop!.x).toBeCloseTo(50 - Math.SQRT1_2 * 10);
      expect(result.resourceEntries[0]!.movedMaskCrop!.y).toBeCloseTo(50 - Math.SQRT1_2 * 10);
      expect(result.after.layers[0]).toMatchObject({ offset: { x: 0, y: 0 }, rotation: 0, maskProperties: { inverted: true } });
      expect(result.after.layers[0]!.maskProperties!.offset).toBeUndefined();
    }
    expect(planned.resourceEntries[0]!.movedMaskCrop).toBeUndefined();
    expect(planDocumentGeometry(before, { ...crop, angle: NaN }).kind).toBe('refused');
  });
  it('cuts a moved mask in place on a smaller canvas, and keeps the move on a larger one', () => {
    const look = { ...createAdjustmentLayer({ id: 'look', name: 'Look', width: 600, height: 400, effects: [] }), hasMask: true };
    const resize = (layer: typeof look, width: number, height: number, anchor: 'center' | 'bottom-right') => {
      const result = planDocumentGeometry(createDocument({ width: 600, height: 400, name: 'Mask', layers: [layer] }), { kind: 'resize-canvas', width, height, anchor });
      if (result.kind !== 'planned') throw new Error('Expected resize plan');
      return { layer: result.after.layers[0]!, cut: result.resourceEntries[0]!.movedMaskCrop };
    };
    const moved = { ...look, maskProperties: { inverted: true, offset: { x: 10, y: -5 } } };
    for (const [width, height, x, y] of [[500, 300, 50, 50], [500, 500, 50, -50]] as const) {
      const { layer, cut } = resize(moved, width, height, 'center');
      expect(cut).toMatchObject({ x: x - 10, y: y + 5, width, height });
      expect(layer.maskProperties).toEqual({ inverted: true, offset: undefined });
    }
    // Nothing is cut off a larger canvas, so the part of the mask outside the photo stays for a later move.
    const larger = resize(moved, 700, 400, 'bottom-right');
    expect(larger.cut).toBeUndefined();
    expect(larger.layer.maskProperties).toEqual(moved.maskProperties);
    const still = resize(look, 500, 300, 'center');
    expect(still.cut).toBeUndefined();
    expect(still.layer.offset).toEqual({ x: 0, y: 0 });
  });
  it('keeps native resources and matches preview corners to the committed crop', () => {
    const before = createDocument({ width: 600, height: 400, name: 'Geometry', layers: [createRasterLayer({ width: 600, height: 400, name: 'Photo' })] });
    const angle = .1;
    const preview = documentForCropRotation(before, angle);
    const planned = planDocumentGeometry(before, { kind: 'crop', x: 50, y: 50, width: 500, height: 300, angle });
    expect(planned.kind).toBe('planned');
    if (planned.kind !== 'planned') throw new Error('Expected crop plan');
    expect(planned.expectedDocument).toBe(before);
    expect(planned.resourceEntries[0]!.source).toBeNull();
    expect(planned.after.layers[0]!.sourceSize).toEqual(before.layers[0]!.sourceSize);
    const corners = layerDocumentCorners(preview.layers[0]!);
    layerDocumentCorners(planned.after.layers[0]!).forEach((point, i) => {
      expect(point.x).toBeCloseTo(corners[i]!.x - 50);
      expect(point.y).toBeCloseTo(corners[i]!.y - 50);
    });
    expect(before.layers[0]!.rotation).toBe(0);
    expect(documentForCropRotation(before, angle)).toBe(preview);
  });
});

describe('nudging a straightened crop', () => {
  it('slides to the rotated edge and stops there, never changing size', () => {
    const size = { width: 600, height: 400 }, angle = 0.2;
    let rect = cropOutputRect({ x: 200, y: 150, w: 200, h: 100 }, size, angle);
    const start = rect;
    for (let press = 0; press < 80; press++) rect = moveConstrainedRotatedCrop(rect, 10, 0, size, angle);
    expect([rect.w, rect.h]).toEqual([start.w, start.h]);
    expect(rect.x).toBeGreaterThan(start.x);
    expect(cropOutputRect(rect, size, angle)).toEqual(rect);
    // One more pixel to the right would leave the photo.
    expect(moveConstrainedRotatedCrop(rect, 1, 0, size, angle)).toEqual(rect);
    for (const corner of [{ x: rect.x, y: rect.y }, { x: rect.x + rect.w, y: rect.y }, { x: rect.x, y: rect.y + rect.h }, { x: rect.x + rect.w, y: rect.y + rect.h }]) {
      const source = rotatePointAround(corner, { x: 300, y: 200 }, -angle);
      expect(source.x).toBeGreaterThanOrEqual(-1e-8);
      expect(source.y).toBeGreaterThanOrEqual(-1e-8);
      expect(source.x).toBeLessThanOrEqual(600 + 1e-8);
      expect(source.y).toBeLessThanOrEqual(400 + 1e-8);
    }
  });
});

describe('dragging a crop', () => {
  const size = { width: 600, height: 400 };
  const free = { ratio: null, shiftKey: false, altKey: false, size, angle: 0 };
  const angle = 0.2;
  const base = { x: 250, y: 150, w: 100, h: 80 };
  const fits = (rect: { x: number; y: number; w: number; h: number }) => {
    const output = cropOutputRect(rect, size, angle);
    return output.x === rect.x && output.y === rect.y && output.w === rect.w && output.h === rect.h;
  };

  it('moves a straightened crop along the edge of the photo without changing its size', () => {
    const moved = slideRotatedCrop(base, 900, 40, size, angle);
    expect([moved.w, moved.h]).toEqual([base.w, base.h]);
    expect(moved.x).toBeGreaterThan(base.x + 50);
    expect(fits(moved)).toBe(true);
    expect(moveConstrainedRotatedCrop(moved, 1, 0, size, angle)).toEqual(moved);
  });

  it('keeps the far corner still when a handle of a straightened crop is dragged past the photo', () => {
    for (const ratio of [null, 1.25]) {
      const grown = resizedCropRect(base, 900, 700, 'se', { ...free, ratio, angle });
      expect([grown.x, grown.y]).toEqual([base.x, base.y]);
      expect(grown.w).toBeGreaterThan(base.w);
      expect(fits(grown)).toBe(true);
      if (ratio) expect(Math.abs(grown.w - grown.h * ratio)).toBeLessThan(2.5);
    }
    const west = resizedCropRect(base, -900, 0, 'w', { ...free, angle });
    expect([west.x + west.w, west.y, west.h]).toEqual([base.x + base.w, base.y, base.h]);
  });

  it('keeps a locked ratio whole when a box is drawn past the edge of the photo', () => {
    const square = drawnCropRect({ x: 500, y: 300 }, { x: 900, y: 390 }, { ...free, ratio: 1 });
    expect(square).toEqual({ x: 500, y: 300, w: 100, h: 100 });
    const centered = drawnCropRect({ x: 100, y: 200 }, { x: 400, y: 380 }, { ...free, ratio: 2, altKey: true });
    expect(centered).toEqual({ x: 0, y: 150, w: 200, h: 100 });
  });

  it('never lets Shift break a locked ratio; in Free it draws a square and resizes in proportion', () => {
    expect(drawnCropRect({ x: 0, y: 0 }, { x: 160, y: 10 }, { ...free, ratio: 16 / 9, shiftKey: true })).toMatchObject({ w: 160, h: 90 });
    expect(drawnCropRect({ x: 0, y: 0 }, { x: 160, y: 10 }, { ...free, shiftKey: true })).toMatchObject({ w: 160, h: 160 });
    expect(resizedCropRect(base, 100, 0, 'se', { ...free, shiftKey: true })).toEqual({ x: 250, y: 150, w: 200, h: 160 });
    expect(resizedCropRect(base, 50, 0, 'se', { ...free, ratio: 1.25, shiftKey: true })).toEqual({ x: 250, y: 150, w: 150, h: 120 });
  });

  it('resizes from the center with Alt and stops both sides at the photo', () => {
    expect(resizedCropRect(base, 20, 10, 'se', { ...free, altKey: true })).toEqual({ x: 230, y: 140, w: 140, h: 100 });
    expect(resizedCropRect({ ...base, x: 20 }, 300, 0, 'e', { ...free, altKey: true })).toEqual({ x: 0, y: 150, w: 140, h: 80 });
  });
});

it('turns with the pointer round the middle of the photo, in tenths, up to 45° and across the ±180° seam', () => {
  const size = { width: 200, height: 200 }, degrees = (radians: number) => radians * 180 / Math.PI;
  expect(degrees(cropTurnAngle(0, { x: 200, y: 100 }, { x: 200, y: 110 }, size, false))).toBeCloseTo(5.7);
  expect(degrees(cropTurnAngle(0, { x: 0, y: 99 }, { x: 0, y: 101 }, size, false))).toBeCloseTo(-1.1);
  expect(degrees(cropTurnAngle(0, { x: 200, y: 100 }, { x: 100, y: 200 }, size, false))).toBeCloseTo(45);
  expect(degrees(cropTurnAngle(0.1, { x: 200, y: 100 }, { x: 200, y: 120 }, size, true))).toBeCloseTo(15);
});
