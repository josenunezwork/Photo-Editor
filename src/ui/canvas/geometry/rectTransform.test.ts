import { describe, expect, it } from 'vitest';

import { isRenderableQuad } from '@/lib/homography';
import { createRasterLayer, type LayerQuad } from '@/model/Layer';

import {
  cornersRotated,
  cornersScaledFromHandle,
  cornersTranslated,
  cornersWithMovedCorner,
  cursorClassForTransformHandle,
  turningCursorClass,
  hitTransformHandle,
  pointInQuad,
  quadCentroid,
  shapeDragRect,
  transformCorners,
  transformEdgeMidpoints,
  transformRotateHandles,
  transformSideHasMark,
  type TransformCorners,
} from './rectTransform';

/** 200×100 box at (100, 50), unrotated. */
const BOX: TransformCorners = [
  { x: 100, y: 50 }, { x: 300, y: 50 }, { x: 300, y: 150 }, { x: 100, y: 150 },
];

describe('transformCorners', () => {
  it('reads the layer box for a plain layer and the quad for a warped one', () => {
    const layer = createRasterLayer({ name: 'Box', width: 200, height: 100, offset: { x: 100, y: 50 } });
    expect(transformCorners(layer)).toEqual(BOX);

    const quad = { corners: [{ x: 150, y: 50 }, { x: 250, y: 50 }, { x: 300, y: 150 }, { x: 100, y: 150 }] } as unknown as LayerQuad;
    expect(transformCorners({ ...layer, quad })).toEqual(quad.corners);
  });
});

describe('transform handle geometry', () => {
  it('places edge midpoints between consecutive corners', () => {
    expect(transformEdgeMidpoints(BOX)).toEqual([
      { x: 200, y: 50 }, { x: 300, y: 100 }, { x: 200, y: 150 }, { x: 100, y: 100 },
    ]);
  });

  it('outsets rotate handles from the centroid, scaled against zoom', () => {
    expect(quadCentroid(BOX)).toEqual({ x: 200, y: 100 });
    const atOne = transformRotateHandles(BOX, 1);
    const atFour = transformRotateHandles(BOX, 4);

    // Every handle sits further from the centroid than its corner…
    atOne.forEach((handle, index) => {
      const corner = BOX[index] as { x: number; y: number };
      expect(Math.hypot(handle.x - 200, handle.y - 100)).toBeGreaterThan(Math.hypot(corner.x - 200, corner.y - 100));
    });
    // …and the document-space outset shrinks as the view zooms in.
    expect(Math.hypot((atFour[0]?.x ?? 0) - 100, (atFour[0]?.y ?? 0) - 50))
      .toBeLessThan(Math.hypot((atOne[0]?.x ?? 0) - 100, (atOne[0]?.y ?? 0) - 50));
  });
});

describe('pointInQuad', () => {
  it('accepts interior points and rejects exterior ones for a warped quad', () => {
    const keystone: TransformCorners = [{ x: 150, y: 50 }, { x: 250, y: 50 }, { x: 300, y: 150 }, { x: 100, y: 150 }];
    expect(pointInQuad({ x: 200, y: 100 }, keystone)).toBe(true);
    expect(pointInQuad({ x: 110, y: 60 }, keystone)).toBe(false);
    expect(pointInQuad({ x: 200, y: 50 }, keystone)).toBe(true);
    expect(pointInQuad({ x: 200, y: 200 }, keystone)).toBe(false);
  });
});

describe('hitTransformHandle', () => {
  it('prefers corners, then edges, then rotate arcs, then the body', () => {
    expect(hitTransformHandle(BOX, { x: 100, y: 50 }, 1)).toEqual({ kind: 'corner', index: 0 });
    expect(hitTransformHandle(BOX, { x: 300, y: 150 }, 1)).toEqual({ kind: 'corner', index: 2 });
    expect(hitTransformHandle(BOX, { x: 200, y: 50 }, 1)).toEqual({ kind: 'edge', index: 0 });
    expect(hitTransformHandle(BOX, { x: 100, y: 100 }, 1)).toEqual({ kind: 'edge', index: 3 });
    expect(hitTransformHandle(BOX, { x: 200, y: 100 }, 1)).toEqual({ kind: 'body', index: 0 });
    // Everywhere outside the box turns it, by the nearest corner.
    expect(hitTransformHandle(BOX, { x: 1000, y: 1000 }, 1)).toEqual({ kind: 'rotate', index: 2 });
  });

  it('hits the rotate arc outside a corner and keeps the pre-quad outside-corner fallback', () => {
    const handle = transformRotateHandles(BOX, 1)[0] as { x: number; y: number };
    expect(hitTransformHandle(BOX, handle, 1)).toEqual({ kind: 'rotate', index: 0 });
    // Outside the box but within the generous corner radius: still rotate.
    expect(hitTransformHandle(BOX, { x: 80, y: 30 }, 1)).toEqual({ kind: 'rotate', index: 0 });
  });

  it('scales every hit radius by zoom, so handles stay the same screen size', () => {
    // About 10 document px from the corner: inside the handle at 1×, outside it at 4×.
    expect(hitTransformHandle(BOX, { x: 107, y: 57 }, 1)).toEqual({ kind: 'corner', index: 0 });
    expect(hitTransformHandle(BOX, { x: 107, y: 57 }, 4)).toEqual({ kind: 'body', index: 0 });
  });

  it('grabs a corner from 10 screen px away at every zoom', () => {
    for (const zoom of [0.5, 1, 4, 16]) {
      const slop = 10 / zoom;
      expect(hitTransformHandle(BOX, { x: 100 + slop, y: 50 }, zoom)).toEqual({ kind: 'corner', index: 0 });
      expect(hitTransformHandle(BOX, { x: 300, y: 150 - slop }, zoom)).toEqual({ kind: 'corner', index: 2 });
    }
  });

  it('stretches from anywhere along a side, not only the midpoint handle', () => {
    // Far from the midpoint (200, 50) and from both corners, 5 px either side of the line.
    expect(hitTransformHandle(BOX, { x: 140, y: 45 }, 1)).toEqual({ kind: 'edge', index: 0 });
    expect(hitTransformHandle(BOX, { x: 140, y: 55 }, 1)).toEqual({ kind: 'edge', index: 0 });
    expect(hitTransformHandle(BOX, { x: 305, y: 80 }, 1)).toEqual({ kind: 'edge', index: 1 });
    expect(hitTransformHandle(BOX, { x: 260, y: 154 }, 1)).toEqual({ kind: 'edge', index: 2 });
    expect(hitTransformHandle(BOX, { x: 96, y: 130 }, 1)).toEqual({ kind: 'edge', index: 3 });
    // Past the slop the body and the outside keep their meaning.
    expect(hitTransformHandle(BOX, { x: 140, y: 60 }, 1)).toEqual({ kind: 'body', index: 0 });
    expect(hitTransformHandle(BOX, { x: 190, y: 20 }, 1)).toEqual({ kind: 'rotate', index: 0 });
  });

  it('leaves the middle of a small box to move it by, and drops the marks that would cover its corners', () => {
    const small: TransformCorners = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }];
    expect(hitTransformHandle(small, { x: 10, y: 10 }, 1)).toEqual({ kind: 'body', index: 0 });
    expect(hitTransformHandle(small, { x: 1, y: 1 }, 1)).toEqual({ kind: 'corner', index: 0 });
    expect(hitTransformHandle(small, { x: -8, y: 0 }, 1)).toEqual({ kind: 'corner', index: 0 });
    expect(transformSideHasMark(small, 0, 1)).toBe(false);
    expect(transformSideHasMark(small, 0, 4)).toBe(true);
  });
});

describe('quad edits', () => {
  it('moves exactly one corner and copies the rest', () => {
    const moved = cornersWithMovedCorner(BOX, 1, { x: 260, y: 20 });
    expect(moved[1]).toEqual({ x: 260, y: 20 });
    expect(moved[0]).toEqual(BOX[0]);
    expect(moved[0]).not.toBe(BOX[0]);
    expect(isRenderableQuad(moved)).toBe(true);
  });

  it('translates and rotates every corner together', () => {
    expect(cornersTranslated(BOX, 10, -5)).toEqual([
      { x: 110, y: 45 }, { x: 310, y: 45 }, { x: 310, y: 145 }, { x: 110, y: 145 },
    ]);

    const spun = cornersRotated(BOX, quadCentroid(BOX), Math.PI / 2);
    expect(spun[0]?.x).toBeCloseTo(250, 9);
    expect(spun[0]?.y).toBeCloseTo(0, 9);
    expect(quadCentroid(spun).x).toBeCloseTo(200, 9);
    expect(quadCentroid(spun).y).toBeCloseTo(100, 9);
    expect(isRenderableQuad(spun)).toBe(true);
  });

  it('produces a degenerate quad the caller can detect and refuse', () => {
    // Dragging TL past BR folds the quad; isRenderableQuad is the gate.
    expect(isRenderableQuad(cornersWithMovedCorner(BOX, 0, { x: 400, y: 200 }))).toBe(false);
  });
});

describe('cursorClassForTransformHandle', () => {
  it('names the gesture for corner, edge, and body handles only', () => {
    expect(cursorClassForTransformHandle({ kind: 'corner', index: 0 })).toBe('cursor-crop-nwse');
    expect(cursorClassForTransformHandle({ kind: 'corner', index: 1 })).toBe('cursor-crop-nesw');
    expect(cursorClassForTransformHandle({ kind: 'edge', index: 0 })).toBe('cursor-crop-ns');
    expect(cursorClassForTransformHandle({ kind: 'edge', index: 1 })).toBe('cursor-crop-ew');
    expect(cursorClassForTransformHandle({ kind: 'body', index: 0 })).toBe('cursor-crop-move');
    expect(cursorClassForTransformHandle({ kind: 'rotate', index: 0 })).toBe('cursor-transform-rotate');
    expect(cursorClassForTransformHandle(null)).toBeNull();
  });

  it('points the resize arrow along the handle direction of a rotated photo', () => {
    const turned = cornersRotated(BOX, quadCentroid(BOX), Math.PI / 2);
    // Edge 0 was the top side; after a quarter turn it faces right.
    expect(cursorClassForTransformHandle({ kind: 'edge', index: 0 }, turned)).toBe('cursor-crop-ew');
    expect(cursorClassForTransformHandle({ kind: 'edge', index: 1 }, turned)).toBe('cursor-crop-ns');
    expect(cursorClassForTransformHandle({ kind: 'corner', index: 0 }, turned)).toBe('cursor-crop-nesw');
    expect(cursorClassForTransformHandle({ kind: 'corner', index: 0 }, BOX)).toBe('cursor-crop-nwse');
    expect(cursorClassForTransformHandle({ kind: 'edge', index: 3 }, BOX)).toBe('cursor-crop-ew');
    const tilted = cornersRotated(BOX, quadCentroid(BOX), Math.PI / 6);
    expect(cursorClassForTransformHandle({ kind: 'edge', index: 1 }, tilted)).toBe('cursor-resize-30');
    expect(cursorClassForTransformHandle({ kind: 'corner', index: 0 }, tilted)).toBe('cursor-resize-75');
  });

  it('keeps a diagonal arrow on the corners of a long thin photo', () => {
    const strip = [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 60 }, { x: 0, y: 60 }] as const;
    expect([0, 1, 2, 3].map((index) => cursorClassForTransformHandle({ kind: 'corner', index }, strip)))
      .toEqual(['cursor-crop-nwse', 'cursor-crop-nesw', 'cursor-crop-nwse', 'cursor-crop-nesw']);
  });

  it('wraps the turn arrow round the corner it is at, and follows the pointer through a turn', () => {
    const square = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }] as const;
    expect([0, 1, 2, 3].map((index) => cursorClassForTransformHandle({ kind: 'rotate', index }, square)))
      .toEqual(['cursor-rotate-225', 'cursor-rotate-315', 'cursor-rotate-45', 'cursor-rotate-135']);
    expect(turningCursorClass(square, { x: 50, y: -40 })).toBe('cursor-rotate-270');
  });
});

describe('scale and stretch gestures', () => {
  it('scales a corner proportionally about the opposite corner by default', () => {
    const next = cornersScaledFromHandle(BOX, 'corner', 0, -100, 0, true, false);
    expect(next).toEqual([{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 150 }, { x: 0, y: 150 }]);
  });
  it('frees proportions and scales about the centre when requested', () => {
    const next = cornersScaledFromHandle(BOX, 'corner', 2, 50, 0, false, true);
    expect(next).toEqual([{ x: 50, y: 50 }, { x: 350, y: 50 }, { x: 350, y: 150 }, { x: 50, y: 150 }]);
    expect(quadCentroid(next)).toEqual(quadCentroid(BOX));
  });
  it('stretches each edge along one axis and ignores tangential pointer motion', () => {
    for (let index = 0; index < 4; index += 1) {
      const next = cornersScaledFromHandle(BOX, 'edge', index, 20, 10, true, false);
      const opposite = (index + 2) % 4;
      expect(next[opposite]).toEqual(BOX[opposite]);
      if (index % 2 === 0) expect(next.map((p) => p.x)).toEqual(BOX.map((p) => p.x));
      else expect(next.map((p) => p.y)).toEqual(BOX.map((p) => p.y));
    }
  });
  it('uses the rotated photo axes and retains a distorted shape', () => {
    const rotated = cornersRotated(BOX, quadCentroid(BOX), Math.PI / 2);
    const next = cornersScaledFromHandle(rotated, 'corner', 2, 0, 100, true, false);
    expect(Math.hypot(next[1].x - next[0].x, next[1].y - next[0].y)).toBeCloseTo(300);
    const warped = cornersWithMovedCorner(BOX, 0, { x: 120, y: 60 });
    expect(isRenderableQuad(cornersScaledFromHandle(warped, 'corner', 2, 40, 20, true, false))).toBe(true);
  });
});

describe('a line drawn by hand', () => {
  const drawn = (x: number, y: number) => shapeDragRect('line', { x: 0, y: 0 }, { x, y }, false, false);
  it('is exactly level or upright when it was nearly so, and keeps every slope that was meant', () => {
    expect(drawn(400, 6)).toMatchObject({ w: 400, h: 0 });
    expect(drawn(-5, 400)).toMatchObject({ w: 0, h: 400 });
    expect(drawn(400, 16)).toMatchObject({ w: 400, h: 16 });
  });
});
