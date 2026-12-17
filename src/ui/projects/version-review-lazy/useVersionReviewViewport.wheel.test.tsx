// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { useVersionReviewViewport } from './useVersionReviewViewport';
import type { VersionReviewPreview } from './versionReviewModel';

const readyPreview: VersionReviewPreview = {
  status: 'ready',
  metadata: { width: 400, height: 300, fidelity: 'original' },
};

function setup() {
  const hook = renderHook(() =>
    useVersionReviewViewport({
      headTileId: '',
      versionTileId: '',
      headPreview: readyPreview,
      versionPreview: readyPreview,
      current: () => true,
      prepare: () => undefined,
    }),
  );
  const stage = document.createElement('div');
  act(() => hook.result.current.stageRef(stage));
  const wheel = (deltaY: number, ctrlKey = false) => {
    act(() => {
      stage.dispatchEvent(new WheelEvent('wheel', { deltaY, ctrlKey, cancelable: true }));
    });
  };
  return { result: hook.result, wheel };
}

describe('useVersionReviewViewport wheel zoom', () => {
  afterEach(cleanup);

  it('keeps Fit at 1 for a small photo on the default stage', () => {
    const { result } = setup();
    expect(result.current.fitScale).toBe(1);
    expect(result.current.zoomMode).toBe('fit');
  });

  it('wheel-down from 50% keeps shrinking instead of jumping up to Fit', () => {
    const { result, wheel } = setup();
    act(() => result.current.setZoomScale(0.5));
    wheel(100);
    expect(result.current.zoomMode).toBe('scale');
    expect(result.current.effectiveScale).toBeLessThan(0.5);
    expect(result.current.effectiveScale).toBeCloseTo(0.5 / 1.2, 6);
  });

  it('wheel-down below Fit stops at the 5% floor', () => {
    const { result, wheel } = setup();
    act(() => result.current.setZoomScale(0.1));
    for (let i = 0; i < 10; i += 1) wheel(100);
    expect(result.current.zoomMode).toBe('scale');
    expect(result.current.effectiveScale).toBeCloseTo(0.05, 6);
  });

  it('wheel-down from 2x lands on Fit when it crosses Fit', () => {
    const { result, wheel } = setup();
    act(() => result.current.setZoomScale(2));
    // 2 -> 1.667 -> 1.389 -> 1.157 stay above Fit; the fourth step crosses Fit and snaps to it.
    wheel(100);
    wheel(100);
    wheel(100);
    expect(result.current.zoomMode).toBe('scale');
    expect(result.current.effectiveScale).toBeGreaterThan(1);
    wheel(100);
    expect(result.current.zoomMode).toBe('fit');
    expect(result.current.effectiveScale).toBe(1);
  });

  it('pinch-out from 2x crossing Fit lands on Fit', () => {
    const { result, wheel } = setup();
    act(() => result.current.setZoomScale(2));
    wheel(100, true);
    expect(result.current.zoomMode).toBe('fit');
    expect(result.current.effectiveScale).toBe(1);
  });

  it('wheel-up from below Fit passes back through Fit', () => {
    const { result, wheel } = setup();
    act(() => result.current.setZoomScale(0.5));
    for (let i = 0; i < 4; i += 1) wheel(-100);
    expect(result.current.zoomMode).toBe('scale');
    expect(result.current.effectiveScale).toBeCloseTo(0.5 * 1.2 ** 4, 6);
    expect(result.current.effectiveScale).toBeGreaterThan(1);
  });
});
