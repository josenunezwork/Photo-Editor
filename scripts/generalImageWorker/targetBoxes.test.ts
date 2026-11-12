import { describe, expect, it } from 'vitest';
import { requestTargetRects, selectiveTargetBoxes, squaredDistanceTransform } from './targetBoxes';

const W = 160, H = 120;
const box = { x: 60, y: 40, width: 20, height: 20 };

describe('collateral gate target boxes', () => {
  it('reads target boxes defensively from targetRects or a finding-scoped footprint', () => {
    expect(requestTargetRects({ targetRects: [box] })).toEqual([box]);
    expect(requestTargetRects({ repairInput: { footprint: { kind: 'finding-scoped', boxes: [box], base: {}, outwardPx: 4 } } })).toEqual([box]);
    expect(requestTargetRects({ repairInput: { footprint: { kind: 'mask' } } })).toBeNull();
    expect(requestTargetRects(null)).toBeNull();
    expect(requestTargetRects({ targetRects: 'nope' })).toBeNull();
  });
  it('clips boxes to the frame and drops malformed ones', () => {
    expect(selectiveTargetBoxes([{ x: -5, y: 100, width: 20, height: 50 }, { x: 1, y: 1, width: 0, height: 4 }, { x: NaN, y: 0, width: 1, height: 1 }, null, 'x'], W, H)).toEqual([{ x: 0, y: 100, width: 15, height: 20 }]);
    expect(selectiveTargetBoxes(undefined, W, H)).toEqual([]);
  });
  it('computes exact squared Euclidean distances', () => {
    const sites = new Uint8Array(25); sites[12] = 1;
    const d = squaredDistanceTransform(sites, 5, 5);
    expect(d[0]).toBe(8); expect(d[12]).toBe(0); expect(d[14]).toBe(4);
    expect(squaredDistanceTransform(new Uint8Array(4), 2, 2)[0]).toBe(Infinity);
  });
});
