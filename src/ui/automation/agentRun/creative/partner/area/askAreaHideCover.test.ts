// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { askAreaHideCoverMask, isAskAreaPointPick, noteAskAreaPointEdit, noteAskAreaPointPick, useAskAreaShownMask } from './askAreaHideCover';

/** A 40 × 20 photo whose Point pick took a plate's paper (x 10..29, y 5..14) but not two letters cut into it. */
function platePick(): Float32Array {
  const width = 40, mask = new Float32Array(width * 20);
  for (let y = 5; y <= 14; y += 1) for (let x = 10; x <= 29; x += 1) mask[y * width + x] = 1;
  for (let y = 7; y <= 12; y += 1) { mask[y * width + 14] = 0; mask[y * width + 29] = 0; mask[y * width + 28] = 0; }
  return mask;
}

describe('Point mark cover for hide requests', () => {
  it('fills the picked extent, letters at the edge included, plus a margin scaled to the region', () => {
    const pick = platePick();
    const cover = askAreaHideCoverMask(pick, 40, 20)!;
    // Letters inside and at the right edge are covered.
    expect(cover[9 * 40 + 14]).toBe(1);
    expect(cover[9 * 40 + 29]).toBe(1);
    // Margin: a tenth of the 10 px short side rounds to 1, so the 2 px floor applies.
    expect(cover[3 * 40 + 8]).toBe(1);
    expect(cover[16 * 40 + 31]).toBe(1);
    expect(cover[2 * 40 + 8]).toBe(0);
    expect(cover[9 * 40 + 32]).toBe(0);
    // The pick itself is untouched, and the same pick gives the same cover (so its region is reused).
    expect(pick[9 * 40 + 14]).toBe(0);
    expect(askAreaHideCoverMask(pick, 40, 20)).toBe(cover);
  });

  it('clips to the photo and refuses an empty or mismatched mask', () => {
    const edge = new Float32Array(10 * 10); edge[0] = 1;
    const cover = askAreaHideCoverMask(edge, 10, 10)!;
    expect(cover[2 * 10 + 2]).toBe(1);
    expect(cover[3 * 10 + 3]).toBe(0);
    expect(askAreaHideCoverMask(new Float32Array(100), 10, 10)).toBeNull();
    expect(askAreaHideCoverMask(new Float32Array(99), 10, 10)).toBeNull();
  });

  it('knows a Point pick from any other mark', () => {
    const pick = noteAskAreaPointPick(platePick());
    expect(isAskAreaPointPick(pick)).toBe(true);
    expect(isAskAreaPointPick(platePick())).toBe(false);
    expect(isAskAreaPointPick(null)).toBe(false);
  });

  it('shows the pick until a hide request edits its cover, and the pick again after a request that does not', () => {
    const pick = noteAskAreaPointPick(platePick());
    const { result } = renderHook(() => useAskAreaShownMask(pick, 40, 20));
    expect(result.current).toBe(pick);
    act(() => noteAskAreaPointEdit(pick, true));
    expect(result.current).toBe(askAreaHideCoverMask(pick, 40, 20));
    act(() => noteAskAreaPointEdit(pick, false));
    expect(result.current).toBe(pick);
    // Another mark is never shown as a cover.
    const brushed = platePick();
    expect(renderHook(() => useAskAreaShownMask(brushed, 40, 20)).result.current).toBe(brushed);
  });
});
