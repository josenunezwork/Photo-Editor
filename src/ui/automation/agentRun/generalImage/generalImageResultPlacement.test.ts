import { describe, expect, it } from 'vitest';
import { fitTopForResultBar, fitViewport } from '@/state/slices/viewportSlice';
import { generalImageResultPlacement } from './generalImageResultPlacement';

describe('generalImageResultPlacement', () => {
  const photo = { left: 56, top: 94, width: 860, height: 572 };
  const bar = { width: 336, height: 62 };

  it('gives the drafts the room beside the bar, and stands the bar as far off the photo as the margin allows', () => {
    const seat = generalImageResultPlacement(photo, { width: 972, height: 762 }, bar);
    expect(seat).toMatchObject({ top: 8, grow: 'down', sideRoom: 304 });
    expect(seat.left - seat.sideRoom! - 6).toBeGreaterThanOrEqual(8);
  });

  it('stacks them with the bar when the canvas is too narrow for a side seat', () => {
    expect(generalImageResultPlacement(photo, { width: 700, height: 762 }, bar).sideRoom).toBeNull();
  });

  it('covers no part of a photo at Fit, with one line under it or, on a narrow canvas, a row with the drafts', () => {
    const wide = { width: 2496, height: 1664 }; const upright = { width: 1817, height: 2272 };
    for (const [size, width, height, hangsBelow] of [[wide, 812, 582, 34], [upright, 812, 582, 34], [wide, 732, 762, 102], [wide, 572, 582, 102], [upright, 572, 582, 102]] as const) {
      const canvas = { width, height, dpr: 2 }; const bottom = 56;
      const { zoom, panX, panY } = fitViewport(size, { ...canvas, fitInsets: { top: fitTopForResultBar(size, canvas, bottom, bar), bottom } });
      const seat = generalImageResultPlacement({ left: panX, top: panY, width: size.width * zoom, height: size.height * zoom }, canvas, bar);
      expect(seat.top).toBeGreaterThanOrEqual(8);
      expect(seat.top + bar.height + hangsBelow).toBeLessThanOrEqual(panY);
    }
  });
});
