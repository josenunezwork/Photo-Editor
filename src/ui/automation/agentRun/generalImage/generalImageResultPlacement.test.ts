import { describe, expect, it } from 'vitest';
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
});
