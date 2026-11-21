import { describe, expect, it } from 'vitest';
import { canvasFitInsets, manualDraftTop, sameCanvasInsets } from './canvasFitInsets';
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

it('seats a manual view in an available gutter and otherwise retains the overlay', () => {
  expect(manualDraftTop({ ...canvas, top: 80 }, canvas, 58, 56)).toBe(8);
  expect(manualDraftTop({ ...canvas, bottom: 650 }, canvas, 58, 56)).toBe(658);
  expect(manualDraftTop(canvas, canvas, 58, 56)).toBe(48);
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
