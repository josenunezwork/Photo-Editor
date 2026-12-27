import { describe, expect, it } from 'vitest';
import { constrainRotatedCrop, cropOutputRect, cropTurnAngle, documentForCropRotation, drawnCropRect, horizonAngle, horizonCorrection, moveConstrainedRotatedCrop, resizedCropRect, slideRotatedCrop } from './cropGeometry';
import { rotatePointAround, layerDocumentCorners } from '@/lib/layer/layerTransform';
import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer } from '@/model/Layer';
import { planDocumentGeometry } from '@/lib/document/documentGeometry';
import { proposeStraighten, straightenAbstentions } from './autoStraighten';
import { rememberCutPhoto, sessionCropRect } from './cropSession';
import { proposeSureStraighten } from './sureStraighten';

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

describe('a straightened crop to a ratio', () => {
  it('keeps the ratio to the nearest whole pixel', () => {
    const size = { width: 3024, height: 4032 };
    for (let tenths = 1; tenths <= 450; tenths++) {
      const output = cropOutputRect({ x: 0, y: 126, w: 3024, h: 3780 }, size, tenths * Math.PI / 1800);
      expect(Math.min(Math.abs(output.h - output.w * 5 / 4), Math.abs(output.w - output.h * 4 / 5))).toBeLessThanOrEqual(0.5);
      expect(cropOutputRect(output, size, tenths * Math.PI / 1800)).toEqual(output);
    }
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

describe('autoStraighten', () => {
  it.each([-12, -5, 0, 3, 10])('finds a synthetic horizon tilted %s degrees', degrees => {
    const width = 320, height = 240, data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const value = y > height / 2 + Math.tan(degrees * Math.PI / 180) * (x - width / 2) ? 220 : 40;
      const i = (y * width + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = value; data[i + 3] = 255;
    }
    const result = proposeStraighten({ width, height, data });
    expect(result).not.toBeNull();
    expect(result!.axis).toBe('horizontal');
    expect(Math.abs(result!.angle * 180 / Math.PI + degrees)).toBeLessThan(1);
  });
  it.each([-10, 0, 8])('finds strong synthetic verticals tilted %s degrees', degrees => {
    const width = 320, height = 240, data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const across = x + Math.tan(degrees * Math.PI / 180) * (y - height / 2);
      const value = Math.floor(across / 50) % 2 ? 210 : 30;
      const i = (y * width + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = value; data[i + 3] = 255;
    }
    const result = proposeStraighten({ width, height, data });
    expect(result).not.toBeNull();
    expect(result!.axis).toBe('vertical');
    expect(Math.abs(result!.angle * 180 / Math.PI + degrees)).toBeLessThan(1);
  });
  it.each([0, -4, 4])('prefers plumb verticals over receding perspective horizontals at roll %s degrees', rollDegrees => {
    const width = 360, height = 240, data = new Uint8Array(width * height * 4);
    const rad = rollDegrees * Math.PI / 180;
    const c = Math.cos(rad), s = Math.sin(rad);
    const slope = Math.tan(2.5 * Math.PI / 180);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const dx = x - width / 2, dy = y - height / 2;
      const ux = dx * c + dy * s + width / 2;
      const uy = -dx * s + dy * c + height / 2;
      // Strong receding hallway ceiling and floor rails (slope +2.5 deg) plus architectural vertical locker panels (0 deg).
      const railTop = height * 0.25 + slope * (ux - width / 2);
      const railBot = height * 0.75 + slope * (ux - width / 2);
      let value = Math.floor((ux + 1000) / 45) % 2 ? 195 : 115;
      if (uy < railTop) value = 245;
      else if (uy > railBot) value = 35;
      const i = (y * width + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = value; data[i + 3] = 255;
    }
    const auto = proposeStraighten({ width, height, data });
    expect(auto).not.toBeNull();
    expect(auto!.axis).toBe('vertical');
    expect(Math.abs(auto!.angle * 180 / Math.PI + rollDegrees)).toBeLessThan(1);
    // Explicit axis query still measures the perspective horizontal slope separately.
    const horiz = proposeStraighten({ width, height, data }, 'horizontal');
    expect(horiz).not.toBeNull();
    expect(horiz!.axis).toBe('horizontal');
    expect(Math.abs((horiz!.angle - auto!.angle) * 180 / Math.PI)).toBeGreaterThan(1.5);
  });
  it('declines a flat image', () => {
    expect(proposeStraighten({ width: 100, height: 100, data: new Uint8Array(40000).fill(255) })).toBeNull();
  });

  // A product placed at an angle (a pen or key lying diagonally on a plain sweep) is not camera roll. Its edges
  // are outside the +-15 degree vote window, but the alignment gate still lets them vote at the window's last
  // step, so the score maximum lands on the boundary. A boundary maximum is not a peak: abstain.
  type Paint = (ux: number, uy: number) => number;
  function render(width: number, height: number, rollDegrees: number, paint: Paint) {
    const data = new Uint8Array(width * height * 4);
    const rad = rollDegrees * Math.PI / 180, c = Math.cos(rad), s = Math.sin(rad);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      let sum = 0;
      // 3x3 supersampling gives anti-aliased edges like a resampled photo.
      for (let sy = 0; sy < 3; sy++) for (let sx = 0; sx < 3; sx++) {
        const dx = x + (sx + .5) / 3 - width / 2, dy = y + (sy + .5) / 3 - height / 2;
        sum += paint(dx * c + dy * s, -dx * s + dy * c);
      }
      const i = (y * width + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = Math.round(sum / 9); data[i + 3] = 255;
    }
    return { width, height, data };
  }
  /** Long thin dark bar through the centre, its long axis `degrees` from horizontal (screen, y down). */
  const bar = (degrees: number, length = 300, thickness = 22): Paint => {
    const a = degrees * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    return (ux, uy) => Math.abs(ux * c + uy * s) < length / 2 && Math.abs(-ux * s + uy * c) < thickness / 2 ? 60 : -1;
  };
  const backdrop = (paint: Paint): Paint => (ux, uy) => { const v = paint(ux, uy); return v >= 0 ? v : 240; };
  const degreesOf = (result: { angle: number } | null) => result === null ? null : result.angle * 180 / Math.PI;

  it.each([20, 30, 45, -30, 60, 70, -70])('abstains on one thin bar at %s degrees on a flat backdrop', degrees => {
    const before = Object.values(straightenAbstentions).reduce((a, b) => a + b, 0);
    expect(proposeStraighten(render(400, 400, 0, backdrop(bar(degrees))))).toBeNull();
    // The null comes from the angled-product guard, not from the older confidence floor.
    expect(Object.values(straightenAbstentions).reduce((a, b) => a + b, 0)).toBe(before + 1);
  });
  it.each([30, 60])('still finds a 5 degree roll from a level horizon beside a bar at %s degrees', degrees => {
    const horizon: Paint = (ux, uy) => { const v = bar(degrees)(ux - 40, uy - 30); return v >= 0 ? v : uy > 70 ? 150 : 235; };
    expect(degreesOf(proposeStraighten(render(400, 400, 5, horizon)))).toBeCloseTo(-5, 0);
  });
  it.each([30, 60])('still finds a 5 degree roll from box edges beside a bar at %s degrees', degrees => {
    const scene: Paint = (ux, uy) => {
      const v = bar(degrees, 220, 18)(ux + 90, uy + 60); if (v >= 0) return v;
      return Math.abs(ux - 70) < 90 && Math.abs(uy - 40) < 110 ? 130 : 240;
    };
    expect(degreesOf(proposeStraighten(render(420, 420, 5, scene)))).toBeCloseTo(-5, 0);
  });
  it.each([3, 8, 12, -3, -8, -12])('still straightens an upright box rolled %s degrees on a flat backdrop', degrees => {
    const box: Paint = (ux, uy) => Math.abs(ux) < 80 && Math.abs(uy) < 110 ? 120 : 240;
    const result = degreesOf(proposeStraighten(render(400, 400, degrees, box)));
    expect(result).not.toBeNull();
    expect(Math.abs(result! + degrees)).toBeLessThan(.5);
  });

  // Crop's Auto once turned such a photo by -7.5 degrees, following the side of the vase; the table edge says +2.6.
  it.each([-2.6, 0, 7.5])('Crop levels a photo rolled %s degrees by its table edge, not by a tapering vase', degrees => {
    const scene: Paint = (ux, uy) => uy > -120 && uy < 110 && Math.abs(ux - 30) < 45 + (uy + 120) * .15 ? 60 : uy > 60 ? 150 : 190;
    const result = degreesOf(proposeSureStraighten(render(480, 340, degrees, scene)));
    expect(result).not.toBeNull();
    expect(Math.abs(result! + degrees)).toBeLessThan(.5);
  });
  // The ribs stand so close together that they once counted as a single line, which proves nothing.
  it('Crop levels a crooked photo by the ribs of a vase', () => {
    const ribs: Paint = (ux, uy) => Math.abs(ux) < 72 && Math.abs(uy) < 130 ? (Math.floor((ux + 72) / 12) % 2 ? 90 : 170) : 215;
    const result = degreesOf(proposeSureStraighten(render(400, 400, 3.5, ribs)));
    expect(result).not.toBeNull();
    expect(Math.abs(result! + 3.5)).toBeLessThan(.5);
  });
  it('Crop leaves the angle alone when nothing in the photo says what is level', () => {
    expect(proposeSureStraighten(render(400, 300, 0, backdrop(bar(8, 240, 18))))).toBeNull();
    const taper: Paint = (ux, uy) => Math.abs(uy) < 110 && Math.abs(ux) < 60 + uy * .15 ? 60 : -1;
    expect(proposeSureStraighten(render(400, 300, 3, backdrop(taper)))).toBeNull();
  });
});

it('starts from the whole photo right after a crop to the same ratio, so a second Enter cuts nothing', () => {
  const photo = { id: 'cut', width: 1004, height: 1256 };
  expect(sessionCropRect('4:5', photo).h).toBe(1255);
  rememberCutPhoto('4:5', photo);
  expect(sessionCropRect('4:5', photo)).toEqual({ x: 0, y: 0, w: 1004, h: 1256 });
  expect(sessionCropRect('1:1', photo).h).toBe(1004);
  expect(sessionCropRect('4:5', { ...photo, id: 'other' }).h).toBe(1255);
});
