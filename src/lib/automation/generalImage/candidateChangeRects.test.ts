import { describe, expect, it } from 'vitest';
import { generalImageCandidateChangeRects } from './candidateChangeRects';
import { encodeGeneralImagePixels } from './pixels';
import type { GeneralImageInspectionRect } from './types';

const W = 600, H = 400;
const contains = (outer: GeneralImageInspectionRect, inner: GeneralImageInspectionRect) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
const fill = (bytes: Uint8Array, rect: GeneralImageInspectionRect, rgba: readonly number[]) => { for (let y = rect.y; y < rect.y + rect.height; y += 1) for (let x = rect.x; x < rect.x + rect.width; x += 1) bytes.set(rgba, (y * W + x) * 4); };
const big = { x: 50, y: 60, width: 40, height: 40 }, small = { x: 400, y: 200, width: 10, height: 10 }, outside = { x: 550, y: 300, width: 30, height: 30 }, hidden = { x: 250, y: 40, width: 60, height: 60 };
function scene() {
  const before = new Uint8Array(W * H * 4).fill(100); const after = new Uint8Array(W * H * 4).fill(100); const support = new Uint8Array(W * H * 4);
  fill(support, { x: 0, y: 0, width: 500, height: H }, [255, 255, 255, 255]);
  for (const bytes of [before, after]) fill(bytes, hidden, [100, 100, 100, 0]);
  fill(after, big, [160, 100, 100, 100]); fill(after, small, [100, 140, 100, 100]); fill(after, outside, [0, 0, 0, 100]); fill(after, hidden, [255, 0, 0, 0]);
  // Sub-threshold drift everywhere else never seeds a cluster.
  fill(after, { x: 0, y: 380, width: W, height: 20 }, [110, 110, 110, 100]);
  return { source: encodeGeneralImagePixels(W, H, before)!, candidate: encodeGeneralImagePixels(W, H, after)!, mask: encodeGeneralImagePixels(W, H, support)! };
}

describe('candidate change rects', () => {
  it('ranks visible change clusters inside the permission mask and sizes them into native crop limits', () => {
    const { source, candidate, mask } = scene();
    const rects = generalImageCandidateChangeRects(source, candidate, mask, 4);
    expect(rects).toHaveLength(2);
    expect(contains(rects[0]!, big)).toBe(true); expect(contains(rects[1]!, small)).toBe(true);
    for (const rect of rects) {
      expect(rect.width).toBe(128); expect(rect.height).toBe(128);
      expect(rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= W && rect.y + rect.height <= H).toBe(true);
      expect(rect.x).toBeLessThan(500);
    }
    expect(generalImageCandidateChangeRects(source, candidate, mask, 1)).toEqual([rects[0]]);
    expect(generalImageCandidateChangeRects(source, candidate, mask, 4)).toEqual(rects);
  });
  it('reports a change outside a missing mask, and nothing for identical or mismatched inputs', () => {
    const { source, candidate, mask } = scene();
    expect(generalImageCandidateChangeRects(source, candidate, null, 4).some(rect => contains(rect, outside))).toBe(true);
    expect(generalImageCandidateChangeRects(source, source, mask, 4)).toEqual([]);
    expect(generalImageCandidateChangeRects(source, encodeGeneralImagePixels(1, 1, new Uint8Array(4))!, null, 4)).toEqual([]);
    expect(generalImageCandidateChangeRects(source, candidate, mask, 0)).toEqual([]);
  });
  it('merges touching cells into one cluster and caps a large change at 512 px', () => {
    const before = new Uint8Array(W * H * 4).fill(100); const after = before.slice();
    fill(after, { x: 0, y: 0, width: W, height: 8 }, [200, 100, 100, 100]);
    const rects = generalImageCandidateChangeRects(encodeGeneralImagePixels(W, H, before)!, encodeGeneralImagePixels(W, H, after)!, null, 4);
    expect(rects).toEqual([{ x: 44, y: 0, width: 512, height: 128 }]);
  });
});
