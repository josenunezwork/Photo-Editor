import { describe, expect, it } from 'vitest';

import { createRasterLayer } from '@/model/Layer';
import { createVectorFill, createVectorStroke, shapePathFromRect, type VectorPath } from '@/model/VectorContent';

import { draggedCornerRadius, hitCornerGrip, rectCornerGrips, roundedRectOf, withCornerRadius } from './rectCorners';

const box = { x: 10, y: 20, w: 100, h: 60 };
const drawn = (cornerRadius: number) => shapePathFromRect('rect', box, undefined, { cornerRadius });
const content = (path: VectorPath) => ({ shapes: [{ id: 's', path, fill: createVectorFill(), stroke: createVectorStroke() }] });

describe('rectCorners', () => {
  it.each([0, 12, 30])('reads back a drawn rectangle with a %s px radius', (radius) => {
    expect(roundedRectOf(drawn(radius))).toEqual({ ...box, radius });
  });

  it('is null for any other path, and once one anchor has moved', () => {
    expect(roundedRectOf(shapePathFromRect('ellipse', box))).toBeNull();
    expect(roundedRectOf(shapePathFromRect('polygon', box, 4))).toBeNull();
    const path = structuredClone(drawn(12));
    path.subpaths[0]!.anchors[3]!.x += 4;
    expect(roundedRectOf(path)).toBeNull();
    expect(withCornerRadius(content(path), 0, 5).shapes[0]!.path).toBe(path);
  });

  it('changes only the path, stops at half the short side, and goes back to square exactly', () => {
    const square = content(drawn(0));
    const round = withCornerRadius(square, 0, 500);
    expect(roundedRectOf(round.shapes[0]!.path)?.radius).toBe(30);
    expect(round.shapes[0]!.fill).toBe(square.shapes[0]!.fill);
    expect(withCornerRadius(round, 0, 0)).toEqual(square);
  });

  it('puts a grip inside each corner, and none in a box too small on screen', () => {
    const layer = createRasterLayer({ name: 'R', width: 200, height: 100 });
    const grips = rectCornerGrips(layer, content(drawn(24)), 1);
    expect(grips.map((grip) => grip.documentPoint)).toEqual([{ x: 34, y: 44 }, { x: 86, y: 44 }, { x: 86, y: 56 }, { x: 34, y: 56 }]);
    expect(hitCornerGrip(grips, { x: 88, y: 45 }, 7)?.ref.anchorIndex).toBe(1);
    expect(rectCornerGrips(layer, content(drawn(24)), 0.5)).toEqual([]);
  });

  it('rounds more toward the middle from every corner', () => {
    const rect = { ...box, radius: 10 };
    expect(draggedCornerRadius(rect, 0, { x: 0, y: 0 }, { x: 6, y: 6 })).toBe(16);
    expect(draggedCornerRadius(rect, 2, { x: 0, y: 0 }, { x: -6, y: -6 })).toBe(16);
    expect(draggedCornerRadius(rect, 1, { x: 0, y: 0 }, { x: 50, y: -50 })).toBe(0);
  });
});
