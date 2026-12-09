import { describe, expect, it } from 'vitest';
import { canvasDraftRect, canvasDraftSeat, canvasFitInsets, sameCanvasInsets, seatsTouch } from './canvasFitInsets';
import { createViewportSlice, fitViewport, type ViewportSlice, type ViewportSliceState } from '@/state/slices/viewportSlice';
import type { Document } from '@/model/Document';

const canvas = { left: 0, right: 800, top: 0, bottom: 800 };
const bar = { left: 16, right: 784, top: 48, bottom: 106 };
const strip = { left: 16, right: 600, top: 700, bottom: 744 };
const document = { width: 800, height: 1200 } as Document;
const size = { width: 800, height: 800, dpr: 1 };

it('reserves visible top and bottom seats and releases absent or outside seats', () => {
  expect(canvasFitInsets(canvas, [bar], [strip])).toEqual({ top: 114, bottom: 108 });
  expect(canvasFitInsets(canvas, [], [])).toEqual({ top: 0, bottom: 0 });
  expect(canvasFitInsets(canvas, [{ ...bar, left: 800, right: 900 }], [{ ...strip, top: 801 }])).toEqual({ top: 0, bottom: 0 });
  expect(canvasFitInsets(canvas, [], [strip, { ...strip, top: 660 }])).toEqual({ top: 0, bottom: 148 });
});

describe('the draft bar\'s bottom-centre seat', () => {
  const wide = { left: 100, right: 1100, top: 0, bottom: 700 };
  it('takes the bottom row, centred and at most 640 px wide, when nothing else is there', () => {
    expect(canvasDraftSeat(wide, 0, 40, [])).toEqual({ bottom: 12, centerX: 500, width: 640 });
    // The vertical ruler moves the centre right by half its width and never under the bar.
    expect(canvasDraftSeat({ ...wide, right: 700 }, 28, 40, [])).toEqual({ bottom: 12, centerX: 314, width: 548 });
  });
  it('shares the row with a view bar at the right when the gap beside it holds the bar', () => {
    const viewBar = { left: 700, right: 1088, top: 650, bottom: 688 };
    expect(canvasDraftSeat(wide, 0, 40, [viewBar])).toEqual({ bottom: 12, centerX: 302, width: 580 });
  });
  it('is lifted just above a centred view bar that leaves no wide enough gap', () => {
    const viewBar = { left: 500, right: 900, top: 650, bottom: 688 };
    expect(canvasDraftSeat(wide, 0, 40, [viewBar])).toEqual({ bottom: 58, centerX: 500, width: 640 });
    expect(canvasDraftRect(wide, { bottom: 58, centerX: 500, width: 640 }, 40)).toEqual({ left: 280, right: 920, top: 602, bottom: 642 });
  });
  it('ignores seats that are hidden, off the canvas or above the row', () => {
    const seats = [{ left: 500, right: 900, top: 600, bottom: 600 }, { left: 1200, right: 1300, top: 650, bottom: 688 }, { left: 500, right: 900, top: 100, bottom: 140 }];
    expect(canvasDraftSeat(wide, 0, 40, seats)).toEqual({ bottom: 12, centerX: 500, width: 640 });
  });
  it('counts boxes closer than the seat gap as touching', () => {
    const box = { left: 0, right: 100, top: 0, bottom: 100 };
    expect(seatsTouch(box, { left: 0, right: 100, top: 107, bottom: 140 })).toBe(true);
    expect(seatsTouch(box, { left: 0, right: 100, top: 108, bottom: 140 })).toBe(false);
  });
});

it('compares insets with an absent value as zero', () => {
  expect(sameCanvasInsets(undefined, { top: 0, bottom: 0 })).toBe(true);
  expect(sameCanvasInsets(undefined, { top: 1, bottom: 0 })).toBe(false);
});

function store() {
  const slice = createViewportSlice<ViewportSliceState>({
    assertWorkspaceMutationAllowed() {},
    set(update) { Object.assign(state, typeof update === 'function' ? update(state) : update); },
  });
  const state: ViewportSliceState & ViewportSlice = { ...slice, document, canvasSize: size };
  state.fitToWindow();
  return state;
}

describe('fitted and manual views', () => {
  it('fits below the bar and above bottom seats, then restores the original fit', () => {
    const state = store();
    const original = state.viewport;
    state.setCanvasSize({ ...size, fitInsets: { top: 114, bottom: 108 } });
    expect(state.viewport.zoom).toBeCloseTo(578 / 1200);
    expect(state.viewport.panY).toBe(114);
    expect(state.viewportFollowsCanvas).toBe(true);
    state.fitToWindow();
    expect(state.viewport.panY).toBe(114);
    state.setCanvasSize({ ...size, fitInsets: { top: 0, bottom: 0 } });
    expect(state.viewport).toEqual(original);
  });

  it.each(['zoom', 'pan'] as const)('does not change a manual %s when seats appear or leave', kind => {
    const state = store();
    if (kind === 'zoom') state.zoomTo(1.4);
    else state.setViewport({ panX: 12, panY: -34 });
    const manual = state.viewport;
    state.setCanvasSize({ ...size, fitInsets: { top: 114, bottom: 108 } });
    expect(state.viewport).toBe(manual);
    state.setCanvasSize({ ...size, fitInsets: { top: 0, bottom: 0 } });
    expect(state.viewport).toBe(manual);
    state.fitToWindow();
    expect(state.viewport).toEqual(fitViewport(document, size));
  });

  it('retains measured seats when the canvas resize observer publishes a new box', () => {
    const state = store();
    state.setCanvasSize({ ...size, fitInsets: { top: 114, bottom: 108 } });
    state.setCanvasSize({ ...size, height: 700 });
    expect(state.viewport.zoom).toBeCloseTo(478 / 1200);
    expect(state.canvasSize.fitInsets).toEqual({ top: 114, bottom: 108 });
  });

  it('clears a transient overlay on Fit and holds the camera when a gesture dismisses it', () => {
    const state = store();
    state.setCanvasSize({ ...size, fitInsets: { top: 0, bottom: 108 } });
    const before = state.viewport;

    state.setCanvasSize({ ...size, transientFitBottom: 158 });
    expect(state.viewport).toBe(before);
    state.fitToWindow();
    expect(state.viewport.zoom).toBeCloseTo(586 / 1200);
    expect(state.viewport.panY + document.height * state.viewport.zoom).toBeCloseTo(642);
    const withOverlay = state.viewport;

    state.setCanvasSize({ ...size });
    expect(state.canvasSize.transientFitBottom).toBe(158);
    state.setCanvasSize({ ...size, transientFitBottom: 0 });
    expect(state.viewport).toBe(withOverlay);
    state.fitToWindow();
    expect(state.viewport).toEqual(before);
  });
});
