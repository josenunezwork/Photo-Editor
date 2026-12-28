import { describe, expect, it } from 'vitest';

import { rotatePointAround } from '@/lib/layer/layerTransform';
import type { PointShape } from '@/model/Selection';
import { printKeepsItsShape } from './cropSession';
import { findPrintOnBed, frameInPrint } from './printOnBed';

const SIZE = { width: 640, height: 448 };
const MIDDLE = { x: 320, y: 224 };
const LEAN = 3 * Math.PI / 180;

/** Where a point of the scan lies on a print that leans clockwise, from the print's own middle. */
function onPrint({ x, y }: PointShape, lean = LEAN): PointShape {
  const [dx, dy] = [x - 330, y - 230];
  return { x: dx * Math.cos(lean) + dy * Math.sin(lean), y: dy * Math.cos(lean) - dx * Math.sin(lean) };
}
const picture = ({ x, y }: PointShape): number => 90 + 60 * Math.sin(x / 40) * Math.cos(y / 30);
const grain = ({ x, y }: PointShape): number => Math.sin(Math.floor(x) * 12.9898 + Math.floor(y) * 78.233) * 43758.5453 % 1 * 4;

function scan(tone: (point: PointShape) => number) {
  const data = new Uint8ClampedArray(SIZE.width * SIZE.height * 4).fill(255);
  for (let y = 0; y < SIZE.height; y += 1) for (let x = 0; x < SIZE.width; x += 1) {
    const [a, b, c, d] = [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]].map(([dx, dy]) => tone({ x: x + dx!, y: y + dy! }));
    const at = (y * SIZE.width + x) * 4;
    data.fill((a! + b! + c! + d!) / 4, at, at + 3);
  }
  return { ...SIZE, data };
}

describe('a print on a scanner bed', () => {
  it('is found by its edges though a corner is torn off, and its frame shows no bed', () => {
    const print = findPrintOnBed(scan((point) => {
      const at = onPrint(point);
      const paper = Math.abs(at.x) < 230 && Math.abs(at.y) < 150 && at.x + at.y < 330;
      return !paper ? 205 + grain(point) : Math.abs(at.x) > 220 || Math.abs(at.y) > 140 ? 238 : picture(at);
    }))!;
    expect(Math.abs(print.lean - LEAN)).toBeLessThan(0.1 * Math.PI / 180);
    const frame = frameInPrint(print, SIZE, -print.lean, null);
    expect(frame.w).toBeGreaterThan(448);
    expect(frame.h).toBeGreaterThan(288);
    for (const [x, y] of [[0, 0], [frame.w, 0], [frame.w, frame.h], [0, frame.h]] as const) {
      const corner = onPrint(rotatePointAround({ x: frame.x + x, y: frame.y + y }, MIDDLE, print.lean));
      expect(Math.abs(corner.x)).toBeLessThan(230);
      expect(Math.abs(corner.y)).toBeLessThan(150);
    }
    // A print of another shape than the glass keeps its sides, unless a shape was chosen.
    expect([printKeepsItsShape('original'), printKeepsItsShape('1:1')]).toEqual([true, false]);
    const square = frameInPrint(print, SIZE, -print.lean, 1);
    expect([square.w, square.h]).toEqual([frame.h, frame.h]);
  });

  it('is not seen in an ordinary photo, and on clean white only where it leans: a level one is a cutout for a shop', () => {
    const onWhite = (lean: number) => scan((point) => {
      const at = onPrint(point, lean);
      return Math.abs(at.x) < 230 && Math.abs(at.y) < 150 ? picture(at) : 255;
    });
    expect(findPrintOnBed(scan(picture))).toBeNull();
    expect(findPrintOnBed(onWhite(0))).toBeNull();
    expect(findPrintOnBed(onWhite(LEAN))).not.toBeNull();
  });
});
