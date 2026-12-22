// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { fitViewport, type ViewportSliceState } from '@/state/slices/viewportSlice';
import type { InsetCanvasSize } from '@/lib/shell/canvasFitInsets';
import { useCanvasFitInsets } from './useCanvasFitInsets';

const store = vi.hoisted(() => ({ getState: vi.fn(), subscribe: vi.fn(() => () => undefined) }));
vi.mock('@/state/editorStore', () => ({ useEditorStore: store }));
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); document.body.replaceChildren(); });

function setup(reduced = true, manual = false, withDraft = true, page = { width: 800, height: 1200 }) {
  vi.useFakeTimers();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
  const host = document.createElement('section');
  document.body.append(host);
  const rect = { left: 0, right: 800, top: 0, bottom: 800, width: 800, height: 800 } as DOMRect;
  vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(rect);
  vi.spyOn(host, 'getClientRects').mockImplementation(() =>
    (host.closest('[hidden]') ? [] : [rect]) as unknown as DOMRectList);
  const draft = document.createElement('section'); draft.dataset.askDraftBar = 'true';
  if (withDraft) host.append(draft);
  vi.spyOn(draft, 'getBoundingClientRect').mockReturnValue({ height: 40 } as DOMRect);
  const state: ViewportSliceState & { setCanvasSize: (size: InsetCanvasSize) => void } = {
    document: page as ViewportSliceState['document'],
    canvasSize: { width: 800, height: 800, dpr: 1 }, viewport: { zoom: 1, panX: 0, panY: 100 },
    viewportFollowsCanvas: !manual, pendingInitialFit: false, measuredCanvasSize: null,
    setCanvasSize: vi.fn(size => { state.canvasSize = size; if (state.viewportFollowsCanvas) state.viewport = fitViewport(state.document, size); }),
  };
  store.getState.mockReturnValue(state);
  renderHook(() => useCanvasFitInsets({ current: host }));
  return { host, draft, state };
}

const seat = (host: HTMLElement) => ['--canvas-draft-bottom', '--canvas-draft-x', '--canvas-draft-width'].map(name => host.style.getPropertyValue(name));

it('floats the bar in the bottom-centre seat and grows only the bottom inset when it would cover the fitted photo', async () => {
  const { host, draft, state } = setup();
  // A tall photo fitted to 56..744 reaches the bar's row (748..788): the bottom inset takes the bar and its gap.
  expect(seat(host)).toEqual(['12px', '400px', '640px']);
  expect(state.canvasSize.fitInsets).toEqual({ top: 0, bottom: 60 });
  expect(state.viewport.panY).toBe(56);
  const toast = document.createElement('div'); toast.dataset.canvasToastStack = 'true';
  await act(async () => { host.before(toast); });
  act(() => { vi.advanceTimersByTime(20); });
  expect(state.canvasSize.fitInsets).toEqual({ top: 0, bottom: 60 });
  await act(async () => { draft.remove(); });
  act(() => { vi.advanceTimersByTime(20); });
  expect(state.canvasSize.fitInsets).toEqual({ top: 0, bottom: 0 });
});

function askPanel() {
  const panel = document.createElement('div'); panel.dataset.creativePartnerHost = 'true';
  vi.spyOn(panel, 'getClientRects').mockImplementation(() => (panel.hidden ? [] : [new DOMRect(800, 0, 360, 800)]) as unknown as DOMRectList);
  return panel;
}

it('keeps the bar\'s room for as long as Ask is open on the photo, so the photo holds still between drafts', async () => {
  const { host, draft, state } = setup();
  const panel = askPanel();
  await act(async () => { document.body.append(panel); });
  act(() => { vi.advanceTimersByTime(20); });
  expect(state.canvasSize.fitInsets).toEqual({ top: 0, bottom: 60 });
  // Keep or Discard takes the bar away; Ask is still open, so the photo does not move.
  await act(async () => { draft.remove(); });
  act(() => { vi.advanceTimersByTime(20); });
  expect(state.canvasSize.fitInsets).toEqual({ top: 0, bottom: 60 });
  expect(state.viewport.panY).toBe(56);
  // The next draft's bar takes the room already held.
  await act(async () => { host.append(draft); });
  act(() => { vi.advanceTimersByTime(20); });
  expect(state.canvasSize.fitInsets).toEqual({ top: 0, bottom: 60 });
  await act(async () => { draft.remove(); panel.remove(); });
  act(() => { vi.advanceTimersByTime(20); });
  expect(state.canvasSize.fitInsets).toEqual({ top: 0, bottom: 0 });
});

it('reserves a one-row bar\'s room when Ask opens, before any draft, and only for a photo the bar would cover', async () => {
  const { state } = setup(true, false, false);
  expect(state.canvasSize.fitInsets).toBeUndefined();
  const panel = askPanel();
  await act(async () => { document.body.append(panel); });
  act(() => { vi.advanceTimersByTime(20); });
  // The one-row bar is 36 px: 12 px edge + 36 px = 752, exactly the 8 px gap below the tall photo's 744, so it covers nothing and the fit does not move.
  expect(state.canvasSize.fitInsets).toBeUndefined();
  cleanup(); document.body.replaceChildren(); vi.useRealTimers();
  const wide = setup(true, false, false, { width: 1600, height: 400 });
  await act(async () => { document.body.append(askPanel()); });
  act(() => { vi.advanceTimersByTime(20); });
  expect(wide.state.canvasSize.fitInsets).toBeUndefined();
});

it('leaves a fitted photo the bar does not cover exactly where it was', () => {
  const page = { width: 1600, height: 400 };
  const before = fitViewport(page as ViewportSliceState['document'], { width: 800, height: 800, dpr: 1 });
  const { host, state } = setup(true, false, true, page);
  expect(seat(host)).toEqual(['12px', '400px', '640px']);
  expect(state.canvasSize.fitInsets).toBeUndefined();
  expect(state.viewport).toEqual({ zoom: 1, panX: 0, panY: 100 });
  expect(fitViewport(state.document, state.canvasSize)).toEqual(before);
});

it('eases a fitted view to its exact final bottom inset over 200 ms', () => {
  const { state } = setup(false);
  expect(state.canvasSize.fitInsets).toBeUndefined();
  act(() => { vi.advanceTimersByTime(100); });
  expect(state.canvasSize.fitInsets!.top).toBe(0);
  expect(state.canvasSize.fitInsets!.bottom).toBeGreaterThan(0);
  expect(state.canvasSize.fitInsets!.bottom).toBeLessThan(60);
  act(() => { vi.advanceTimersByTime(120); });
  expect(state.canvasSize.fitInsets).toEqual({ top: 0, bottom: 60 });
});

it('keeps a manual view and centres the bar clear of a visible ruler', async () => {
  const { host, state } = setup(false, true);
  expect(state.viewport).toEqual({ zoom: 1, panX: 0, panY: 100 });
  expect(state.canvasSize.fitInsets).toEqual({ top: 0, bottom: 60 });
  const ruler = document.createElement('div');
  ruler.dataset.canvasHorizontalRuler = 'true';
  await act(async () => { host.append(ruler); });
  act(() => { vi.advanceTimersByTime(20); });
  expect(seat(host)).toEqual(['12px', '414px', '640px']);
  expect(state.viewport).toEqual({ zoom: 1, panX: 0, panY: 100 });
  await act(async () => { ruler.remove(); });
  act(() => { vi.advanceTimersByTime(20); });
  expect(seat(host)[1]).toBe('400px');
});

function addSeat(name: string, top: number, parent = document.body, left = 20, right = 700) {
  const element = document.createElement('section'); element.setAttribute(name, 'true');
  const rect = { left, right, top, bottom: top + 40 } as DOMRect;
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(rect);
  vi.spyOn(element, 'getClientRects').mockImplementation(() =>
    (element.closest('[hidden]') ? [] : [rect]) as unknown as DOMRectList);
  parent.append(element);
  return element;
}

it('fits above visible portal and canvas seats before, during and after a draft', async () => {
  const { host, draft, state } = setup(true, false, false);
  const portal = document.body.appendChild(document.createElement('div'));
  let pill!: HTMLElement;
  await act(async () => {
    addSeat('data-canvas-bottom-controls', 750, host);
    addSeat('data-contextual-action-seat', 700, portal);
    pill = addSeat('data-instant-effect-pill', 650, portal);
  });
  act(() => { vi.advanceTimersByTime(20); });
  expect(state.canvasSize.fitInsets).toEqual({ top: 0, bottom: 108 });
  expect(state.canvasSize.transientFitBottom).toBe(158);
  await act(async () => { pill.remove(); });
  act(() => { vi.advanceTimersByTime(20); });
  expect(state.canvasSize.fitInsets).toEqual({ top: 0, bottom: 108 });
  expect(state.canvasSize.transientFitBottom).toBe(0);
  await act(async () => { host.append(draft); });
  act(() => { vi.advanceTimersByTime(20); });
  // The view bar fills the bottom row; rather than stack over it, the bar takes the row and the view bar yields. The
  // photo fitted above the strip ends at 692, clear of the bar at 748, so the bar adds nothing.
  expect(host.style.getPropertyValue('--canvas-draft-bottom')).toBe('12px');
  expect(state.canvasSize.fitInsets).toEqual({ top: 0, bottom: 108 });
  await act(async () => { draft.remove(); });
  act(() => { vi.advanceTimersByTime(20); });
  expect(state.canvasSize.fitInsets).toEqual({ top: 0, bottom: 108 });
  await act(async () => { portal.hidden = true; });
  act(() => { vi.advanceTimersByTime(20); });
  expect(state.canvasSize.fitInsets).toEqual({ top: 0, bottom: 58 });
  await act(async () => { portal.hidden = false; });
  act(() => { vi.advanceTimersByTime(20); });
  expect(state.canvasSize.fitInsets).toEqual({ top: 0, bottom: 108 });
});

it('takes the bottom row from a centred view bar, which fades while the draft shows, and keeps the same fit', async () => {
  const { host, draft, state } = setup(true, false, false);
  let viewBar!: HTMLElement;
  await act(async () => { viewBar = addSeat('data-canvas-bottom-controls', 750, host, 300, 500); });
  const cancel = vi.fn();
  const animate = vi.fn(() => ({ cancel }) as unknown as Animation);
  viewBar.animate = animate;
  act(() => { vi.advanceTimersByTime(20); });
  expect(state.canvasSize.fitInsets).toEqual({ top: 0, bottom: 58 });
  expect(animate).not.toHaveBeenCalled();
  await act(async () => { host.append(draft); });
  act(() => { vi.advanceTimersByTime(20); });
  expect(seat(host)).toEqual(['12px', '400px', '640px']);
  // The view bar keeps its box and only fades (leaving the tab order); the inset grows by the bar's 2 px over the row.
  expect(state.canvasSize.fitInsets).toEqual({ top: 0, bottom: 60 });
  expect(animate).toHaveBeenCalledTimes(1);
  expect((animate.mock.calls[0] as unknown as [Keyframe[]])[0]).toEqual([{ opacity: 1, visibility: 'visible' }, { opacity: 0, visibility: 'hidden' }]);
  await act(async () => { draft.remove(); });
  act(() => { vi.advanceTimersByTime(20); });
  expect(cancel).toHaveBeenCalled();
  expect(state.canvasSize.fitInsets).toEqual({ top: 0, bottom: 58 });
  await act(async () => { host.append(draft); });
  act(() => { vi.advanceTimersByTime(20); });
  // A bell beside the view bar is a row seat too, but it reserves no fit space of its own.
  await act(async () => { draft.remove(); addSeat('data-canvas-notification-seat', 750, host, 600, 640); });
  act(() => { vi.advanceTimersByTime(20); });
  expect(state.canvasSize.fitInsets).toEqual({ top: 0, bottom: 58 });
});

it('keeps the manual camera when tool chrome appears or disappears', async () => {
  const { state } = setup(true, true, false);
  const manual = state.viewport;
  let seat!: HTMLElement;
  await act(async () => { seat = addSeat('data-contextual-action-seat', 700); });
  act(() => { vi.advanceTimersByTime(20); });
  expect(state.canvasSize.fitInsets).toEqual({ top: 0, bottom: 108 });
  expect(state.viewport).toBe(manual);
  await act(async () => { seat.remove(); });
  act(() => { vi.advanceTimersByTime(20); });
  expect(state.canvasSize.fitInsets).toEqual({ top: 0, bottom: 0 });
  expect(state.viewport).toBe(manual);
});

it('keeps the fitted camera while the canvas is hidden and measures the visible controls on return', async () => {
  const { host, state } = setup(true, false, false);
  let seat!: HTMLElement;
  await act(async () => { seat = addSeat('data-canvas-bottom-controls', 700, host); });
  act(() => { vi.advanceTimersByTime(20); });
  const fitted = state.viewport;
  expect(state.canvasSize.fitInsets).toEqual({ top: 0, bottom: 108 });

  await act(async () => { host.hidden = true; });
  act(() => { vi.advanceTimersByTime(20); });
  expect(state.canvasSize.fitInsets).toEqual({ top: 0, bottom: 108 });
  expect(state.viewport).toBe(fitted);

  await act(async () => {
    seat.remove();
    addSeat('data-canvas-bottom-controls', 750, host);
    host.hidden = false;
  });
  act(() => { vi.advanceTimersByTime(20); });
  expect(state.canvasSize.fitInsets).toEqual({ top: 0, bottom: 58 });
});

it('skips layout reads on viewport and cursor store updates when no draft bar is mounted', () => {
  vi.useFakeTimers();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  let subscriber: ((next: unknown) => void) | null = null;
  store.subscribe.mockImplementation(((listener: (next: unknown) => void) => {
    subscriber = listener;
    return () => { subscriber = null; };
  }) as unknown as typeof store.subscribe);
  const host = document.createElement('section');
  document.body.append(host);
  const rectSpy = vi.spyOn(host, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 800, top: 0, bottom: 800, width: 800, height: 800 } as DOMRect);
  const state: ViewportSliceState & { setCanvasSize: (size: InsetCanvasSize) => void } = {
    document: { width: 800, height: 1200 } as ViewportSliceState['document'],
    canvasSize: { width: 800, height: 800, dpr: 1 }, viewport: { zoom: 1, panX: 0, panY: 0 },
    viewportFollowsCanvas: false, pendingInitialFit: false, measuredCanvasSize: null,
    setCanvasSize: vi.fn(),
  };
  store.getState.mockReturnValue(state);
  renderHook(() => useCanvasFitInsets({ current: host }));
  act(() => { vi.advanceTimersByTime(20); });
  expect(rectSpy).not.toHaveBeenCalled();

  state.viewport = { zoom: 2, panX: -120, panY: -80 };
  act(() => {
    subscriber?.(state);
    vi.advanceTimersByTime(20);
  });
  expect(rectSpy).not.toHaveBeenCalled();
});

it('seats the draft bar clear of the editor\'s selection bar instead of under it', async () => {
  const { host } = setup(true, false, true);
  act(() => { vi.advanceTimersByTime(20); });
  expect(seat(host)[0]).toBe('12px');
  // The selection bar sits at the bottom left of the canvas, in the draft bar's row.
  await act(async () => { addSeat('data-selection-hud', 750, host, 12, 400); });
  act(() => { vi.advanceTimersByTime(20); });
  const [bottom, centerX, width] = seat(host).map(value => Number.parseFloat(value));
  const left = centerX! - width! / 2;
  // Either beside it in the row, or lifted above it.
  expect(left >= 400 || bottom! >= 800 - 750).toBe(true);
});

it('lifts the draft bar again over a selection bar that sits one row up, above the view bar', async () => {
  const { host } = setup(true, false, true);
  await act(async () => { addSeat('data-canvas-bottom-controls', 750, host, 300, 500); });
  act(() => { vi.advanceTimersByTime(20); });
  expect(seat(host)[0]).toBe('12px');
  await act(async () => { addSeat('data-selection-hud', 702, host, 12, 400); });
  act(() => { vi.advanceTimersByTime(20); });
  expect(Number.parseFloat(seat(host)[0]!)).toBeGreaterThanOrEqual(800 - 702);
});

it('seats an engine result’s Kept pill as it seats Ask’s bar, though no bar stands around it', async () => {
  const { host } = setup(true, false, false);
  expect(seat(host)).toEqual(['', '', '']);
  const settled = document.createElement('div'); settled.dataset.generalImageSettled = 'kept';
  const pill = document.createElement('div'); pill.dataset.askKeptPill = 'kept'; settled.append(pill);
  vi.spyOn(pill, 'getBoundingClientRect').mockReturnValue({ height: 36 } as DOMRect);
  await act(async () => { host.append(settled); });
  act(() => { vi.advanceTimersByTime(20); });
  expect(seat(host)).toEqual(['12px', '400px', '640px']);
});
