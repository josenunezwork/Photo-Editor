import { describe, expect, it } from 'vitest';

import type { CanvasSeatRect } from '@/lib/shell/canvasFitInsets';
import { cropHandlePoint, CROP_RESIZE_HANDLES, hitTransformHandle, rotateAround, transformRotateHandles, type TransformCorners } from '@/ui/canvas/geometry/rectTransform';
import { boxesOverlap, cropFrameCorners, cropHandleZones, pointerPillPlacement, pointerZone, sizeLabelPlacement, transformHandleZones } from './handleClearance';

/** The canvas at a 1280×720 window, near enough. */
const VIEW: CanvasSeatRect = { left: 0, top: 0, right: 900, bottom: 580 };
const LABEL = { width: 96, height: 20 };
const VIEW_BAR: CanvasSeatRect = { left: 640, top: 532, right: 888, bottom: 568 };

const frame = (x: number, y: number, w: number, h: number) => cropFrameCorners({ x, y, w, h });
const turned = (corners: TransformCorners, degrees: number) => {
  const center = { x: (corners[0].x + corners[2].x) / 2, y: (corners[0].y + corners[2].y) / 2 };
  return corners.map((corner) => rotateAround(corner, center, degrees * Math.PI / 180)) as unknown as TransformCorners;
};
const at = (point: { x: number; y: number }, size = LABEL): CanvasSeatRect => (
  { left: point.x, top: point.y, right: point.x + size.width, bottom: point.y + size.height }
);

function expectClear(box: CanvasSeatRect, avoid: readonly CanvasSeatRect[], view = VIEW) {
  expect(avoid.filter((zone) => boxesOverlap(box, zone))).toEqual([]);
  expect(box.left).toBeGreaterThanOrEqual(view.left);
  expect(box.top).toBeGreaterThanOrEqual(view.top);
  expect(box.right).toBeLessThanOrEqual(view.right);
  expect(box.bottom).toBeLessThanOrEqual(view.bottom);
}

const FRAMES: Readonly<Record<string, TransformCorners>> = {
  'room all round': frame(300, 200, 260, 160),
  'top-left corner': frame(0, 0, 240, 160),
  'top-right corner': frame(660, 0, 240, 160),
  'bottom-right corner': frame(660, 420, 240, 160),
  'bottom-left corner': frame(0, 420, 240, 160),
  'fills the view': frame(24, 24, 852, 500),
  'exactly the view': frame(0, 0, 900, 580),
  'larger than the view': frame(-400, -300, 1800, 1300),
  'larger, one corner in view': frame(-700, -500, 900, 700),
  'larger, one side in view': frame(-300, -500, 1500, 800),
  'very small': frame(430, 280, 14, 10),
  'very small in a corner': frame(4, 4, 14, 10),
  'thin strip': frame(200, 280, 500, 6),
  'turned 30 degrees': turned(frame(300, 200, 260, 160), 30),
  'turned 45 degrees, filling': turned(frame(200, 100, 480, 380), 45),
  'turned 200 degrees in a corner': turned(frame(680, 430, 200, 130), 200),
  'flipped': [{ x: 560, y: 200 }, { x: 300, y: 200 }, { x: 300, y: 360 }, { x: 560, y: 360 }],
  'perspective': [{ x: 320, y: 180 }, { x: 610, y: 240 }, { x: 560, y: 420 }, { x: 260, y: 390 }],
};

describe('size readout beside a frame', () => {
  it.each(Object.entries(FRAMES))('stays on the canvas, off all twelve handles and the view bar: %s', (_name, corners) => {
    const avoid = [...transformHandleZones(corners), VIEW_BAR];
    expectClear(at(sizeLabelPlacement(corners, LABEL, VIEW, avoid)), avoid);
  });

  it.each(Object.entries(FRAMES))('stays off the pointer while any handle is dragged: %s', (_name, corners) => {
    const zones = transformHandleZones(corners);
    for (const zone of zones) {
      const pointer = { x: (zone.left + zone.right) / 2, y: (zone.top + zone.bottom) / 2 };
      const avoid = [...zones, VIEW_BAR, pointerZone(pointer)];
      expectClear(at(sizeLabelPlacement(corners, LABEL, VIEW, avoid)), avoid);
    }
  });

  it('stays off the crop grips in the same places', () => {
    for (const [x, y, w, h] of [[0, 0, 900, 580], [24, 24, 852, 500], [0, 0, 120, 90], [780, 490, 120, 90], [400, 250, 20, 20], [-200, -200, 1400, 1000]] as const) {
      const avoid = [...cropHandleZones({ x, y, w, h }), VIEW_BAR];
      expectClear(at(sizeLabelPlacement(frame(x, y, w, h), LABEL, VIEW, avoid)), avoid);
    }
  });

  it('sits centred below the frame, and moves above it when there is no room below', () => {
    const middle = frame(300, 200, 260, 160);
    expect(sizeLabelPlacement(middle, LABEL, VIEW, transformHandleZones(middle))).toEqual({ x: 382, y: 374 });
    const low = frame(300, 400, 260, 170);
    expect(sizeLabelPlacement(low, LABEL, VIEW, transformHandleZones(low))).toEqual({ x: 382, y: 366 });
  });

  it('keeps its side when the far handle is grabbed, so pressing does not make it jump', () => {
    const corners = frame(300, 200, 260, 160);
    const zones = transformHandleZones(corners);
    const rest = sizeLabelPlacement(corners, LABEL, VIEW, zones);
    expect(sizeLabelPlacement(corners, LABEL, VIEW, [...zones, pointerZone(corners[1])])).toEqual(rest);
  });

  it('stays inside the rulers', () => {
    const ruled = { ...VIEW, left: 28, top: 24 };
    const corners = frame(28, 24, 872, 556);
    const avoid = transformHandleZones(corners);
    expectClear(at(sizeLabelPlacement(corners, LABEL, ruled, avoid)), avoid, ruled);
  });
});

describe('angle readout beside the pointer', () => {
  it('moves the angle to another side of the pointer when a floating control is where it would sit', () => {
    const pointer = { x: 600, y: 480 }, size = { width: 50, height: 20 };
    const viewBar = { left: 560, right: 820, top: 490, bottom: 530 };
    expectClear(at(pointerPillPlacement(pointer, size, VIEW, [viewBar]), size), [viewBar]);
    expect(pointerPillPlacement(pointer, size, VIEW, []).y).toBeGreaterThan(pointer.y);
  });

  it('leaves the corner next to the rotate handle being dragged uncovered', () => {
    const corners = frame(300, 200, 260, 160);
    const zones = transformHandleZones(corners);
    for (const pointer of transformRotateHandles(corners, 1)) {
      expectClear(at(pointerPillPlacement(pointer, { width: 50, height: 20 }, VIEW, zones), { width: 50, height: 20 }), zones);
    }
  });
});

describe('grab zones', () => {
  it('cover every point where a press takes a handle', () => {
    const corners = turned(frame(300, 200, 260, 160), 20);
    const zones = transformHandleZones(corners);
    expect(zones).toHaveLength(12);
    zones.forEach((zone, index) => {
      const hit = hitTransformHandle(corners, { x: (zone.left + zone.right) / 2, y: (zone.top + zone.bottom) / 2 }, 1);
      expect(hit).toEqual({ kind: index < 4 ? 'corner' : index < 8 ? 'edge' : 'rotate', index: index % 4 });
    });
  });

  it('cover all eight crop handles, including the middle ones a small frame does not draw', () => {
    const box = { x: 100, y: 100, w: 40, h: 40 };
    const zones = cropHandleZones(box);
    for (const handle of CROP_RESIZE_HANDLES) {
      const { x, y } = cropHandlePoint(box, handle);
      expect(zones.some((zone) => x > zone.left && x < zone.right && y > zone.top && y < zone.bottom)).toBe(true);
    }
  });
});
