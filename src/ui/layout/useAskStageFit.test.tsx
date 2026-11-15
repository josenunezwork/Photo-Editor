// @vitest-environment jsdom
import { StrictMode, type ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useAskStageFit } from './useAskStageFit';

const state = vi.hoisted(() => ({ document: {}, canvasSize: { width: 640, height: 600, dpr: 1 }, setCanvasSize: vi.fn(), fitToWindow: vi.fn() }));
vi.mock('@/state/editorStore', () => ({ useEditorStore: { getState: () => state } }));
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); document.body.replaceChildren(); });

function setup(initial = false, strict = false) {
  vi.useFakeTimers();
  const stage = document.createElement('div');
  const canvas = document.createElement('section'); canvas.id = 'canvas-workspace'; stage.append(canvas); document.body.append(stage);
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ width: 980, height: 760 } as DOMRect);
  const ref = { current: stage };
  const rendered = renderHook(({ open }) => useAskStageFit(open, ref), {
    initialProps: { open: initial }, wrapper: strict ? ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode> : undefined,
  });
  return rendered;
}

it('measures and refits on open and close, never on an ordinary render or edit', () => {
  const rendered = setup();
  act(() => vi.advanceTimersByTime(20));
  expect(state.fitToWindow).not.toHaveBeenCalled();
  rendered.rerender({ open: true }); act(() => vi.advanceTimersByTime(20));
  expect(state.setCanvasSize).toHaveBeenLastCalledWith({ width: 980, height: 760, dpr: 1 });
  expect(state.fitToWindow).toHaveBeenCalledTimes(1);
  rendered.rerender({ open: true }); act(() => vi.advanceTimersByTime(20));
  expect(state.fitToWindow).toHaveBeenCalledTimes(1);
  rendered.rerender({ open: false }); act(() => vi.advanceTimersByTime(20));
  expect(state.fitToWindow).toHaveBeenCalledTimes(2);
});

it('still refits an initially open Ask through Strict Mode effect replay', () => {
  setup(true, true); act(() => vi.advanceTimersByTime(20));
  expect(state.fitToWindow).toHaveBeenCalledTimes(1);
});
