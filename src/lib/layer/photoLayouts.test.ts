import { describe, expect, it } from 'vitest';

import { coveringPlacement } from './photoFrame';
import { LAYOUT_LEAST, LAYOUT_MOST, layoutsForCount, PHOTO_LAYOUTS, photoLayoutCells } from './photoLayouts';

const overlaps = (a: { x: number; y: number; w: number; h: number }, b: typeof a) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe('collage layouts', () => {
  it('offers four or more layouts for every count from two to nine', () => {
    for (let count = LAYOUT_LEAST; count <= LAYOUT_MOST; count += 1) expect(layoutsForCount(count).length).toBeGreaterThanOrEqual(4);
  });

  it('gives each layout one frame per photo, inside the margin, none over another, on any shape', () => {
    for (const canvas of [{ w: 4000, h: 4000 }, { w: 1080, h: 1920 }, { w: 3000, h: 2000 }]) {
      for (const layout of PHOTO_LAYOUTS) {
        const cells = photoLayoutCells(layout.id, canvas, { gap: 40, margin: 60 });
        expect(cells, layout.id).toHaveLength(layout.count);
        for (const [index, cell] of cells.entries()) {
          expect(cell.x >= 60 && cell.y >= 60 && cell.x + cell.w <= canvas.w - 60 && cell.y + cell.h <= canvas.h - 60, layout.id).toBe(true);
          expect(cells.slice(index + 1).some((other) => overlaps(cell, other)), layout.id).toBe(false);
        }
      }
    }
  });
});

describe('a photo placed in a frame at a chosen part', () => {
  it('still covers the whole frame at either end, and is centred without one', () => {
    const box = { x: 100, y: 50, w: 400, h: 400 }, image = { w: 3000, h: 2000 };
    const left = coveringPlacement(image, box, { x: 0, y: 0.5 }), right = coveringPlacement(image, box, { x: 1, y: 0.5 });
    expect(left.offset.x).toBe(box.x);
    expect(right.offset.x + right.size.w).toBe(box.x + box.w);
    expect(coveringPlacement(image, box).offset).toEqual(coveringPlacement(image, box, { x: 0.5, y: 0.5 }).offset);
    expect(left.offset.y).toBe(box.y);
  });
});
