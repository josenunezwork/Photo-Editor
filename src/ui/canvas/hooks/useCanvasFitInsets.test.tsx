// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { fitViewport, type ViewportSliceState } from '@/state/slices/viewportSlice';
import type { InsetCanvasSize } from '@/lib/shell/canvasFitInsets';
import { useCanvasFitInsets } from './useCanvasFitInsets';

const store = vi.hoisted(() => ({ getState: vi.fn(), subscribe: vi.fn(() => () => undefined) }));
vi.mock('@/state/editorStore', () => ({ useEditorStore: store }));
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); document.body.replaceChildren(); });

function setup(reduced = true, manual = false, withDraft = true) {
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
  vi.spyOn(draft, 'getBoundingClientRect').mockReturnValue({ height: 58 } as DOMRect);
  const state: ViewportSliceState & { setCanvasSize: (size: InsetCanvasSize) => void } = {
    document: { width: 800, height: 1200 } as ViewportSliceState['document'],
    canvasSize: { width: 800, height: 800, dpr: 1 }, viewport: { zoom: 1, panX: 0, panY: 100 },
    viewportFollowsCanvas: !manual, pendingInitialFit: false, measuredCanvasSize: null,
    setCanvasSize: vi.fn(size => { state.canvasSize = size; if (state.viewportFollowsCanvas) state.viewport = fitViewport(state.document, size); }),
  };
  store.getState.mockReturnValue(state);
  renderHook(() => useCanvasFitInsets({ current: host }));
  return { host, draft, state };
}

it('reserves the measured bar immediately with reduced motion and offsets toasts instead of the bar', async () => {
  const { host, draft, state } = setup();
  expect(state.canvasSize.fitInsets).toEqual({ top: 114, bottom: 0 });
  expect(host.style.getPropertyValue('--canvas-toast-top')).toBe('114px');
  const toast = document.createElement('div'); toast.dataset.canvasToastStack = 'true';
  await act(async () => { host.append(toast); });
  act(() => { vi.advanceTimersByTime(20); });
  expect(state.canvasSize.fitInsets).toEqual({ top: 114, bottom: 0 });
  await act(async () => { draft.remove(); });
  act(() => { vi.advanceTimersByTime(20); });
  expect(state.canvasSize.fitInsets).toEqual({ top: 0, bottom: 0 });
  expect(host.style.getPropertyValue('--canvas-toast-top')).toBe('12px');
});

it('eases a fitted view and reaches its exact final inset', () => {
  const { state } = setup(false);
  expect(state.canvasSize.fitInsets).toBeUndefined();
  act(() => { vi.advanceTimersByTime(80); });
  expect(state.canvasSize.fitInsets!.top).toBeGreaterThan(0);
  expect(state.canvasSize.fitInsets!.top).toBeLessThan(114);
  act(() => { vi.advanceTimersByTime(100); });
  expect(state.canvasSize.fitInsets).toEqual({ top: 114, bottom: 0 });
});

it('uses the existing manual gutter without moving the view', () => {
  const { host, state } = setup(false, true);
  expect(host.style.getPropertyValue('--canvas-draft-top')).toBe('8px');
  expect(state.viewport).toEqual({ zoom: 1, panX: 0, panY: 100 });
  expect(state.canvasSize.fitInsets).toEqual({ top: 74, bottom: 0 });
});

it('places the manual draft bar below a visible ruler and reclaims the gutter when it closes', async () => {
  const { host, state } = setup(false, true);
  const ruler = document.createElement('div');
  ruler.dataset.canvasHorizontalRuler = 'true';
  vi.spyOn(ruler, 'getBoundingClientRect').mockReturnValue({ top: 0, bottom: 24, height: 24 } as DOMRect);
  await act(async () => { host.append(ruler); });
  act(() => { vi.advanceTimersByTime(20); });
  expect(host.style.getPropertyValue('--canvas-draft-top')).toBe('32px');
  expect(state.canvasSize.fitInsets).toEqual({ top: 98, bottom: 0 });
  expect(state.viewport).toEqual({ zoom: 1, panX: 0, panY: 100 });
  await act(async () => { ruler.remove(); });
  act(() => { vi.advanceTimersByTime(20); });
  expect(host.style.getPropertyValue('--canvas-draft-top')).toBe('8px');
});

function addSeat(name: string, top: number, parent = document.body) {
  const element = document.createElement('section'); element.setAttribute(name, 'true');
  const rect = { left: 20, right: 700, top, bottom: top + 40 } as DOMRect;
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
  expect(state.canvasSize.fitInsets).toEqual({ top: 114, bottom: 108 });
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
