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
    const size = { width: 2496, height: 1664 };
    for (const [width, height, bottom, hangsBelow] of [[812, 582, 56, 34], [732, 762, 56, 102], [572, 582, 100, 102]] as const) {
      const canvas = { width, height, dpr: 2 };
      const { zoom, panX, panY } = fitViewport(size, { ...canvas, fitInsets: { top: fitTopForResultBar(size, canvas, bottom, bar), bottom } });
      const seat = generalImageResultPlacement({ left: panX, top: panY, width: size.width * zoom, height: size.height * zoom }, canvas, bar);
      expect(seat.top).toBeGreaterThanOrEqual(8);
      expect(seat.top + bar.height + hangsBelow).toBeLessThanOrEqual(panY);
    }
  });
});
