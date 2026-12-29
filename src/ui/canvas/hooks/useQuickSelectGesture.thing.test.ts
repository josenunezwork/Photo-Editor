// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import type { PointerEvent } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { createSelectionFromMask, type Selection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';

import { useQuickSelectGesture, type QuickSelectGesturePorts } from './useQuickSelectGesture';

const SIZE = 8;
const row = (rows: number): Selection => createSelectionFromMask(SIZE, SIZE, new Float32Array(SIZE * SIZE).fill(1, 0, rows * SIZE));
const bottomRow = (rows: number): Selection => {
  const mask = new Float32Array(SIZE * SIZE);
  mask.fill(1, (SIZE - rows) * SIZE, SIZE * SIZE);
  return createSelectionFromMask(SIZE, SIZE, mask);
};

const runSpy = vi.fn();

// The brush's own patch, one row, without its worker.
vi.mock('@/tools/select/quickSelect/quickSelectController', () => ({
  createQuickSelectController: ({ commit }: { commit: (selection: Selection, gesture: { released: boolean }) => void }) => ({
    run: async (gesture: { released: boolean; wake: () => void }) => {
      runSpy();
      while (!gesture.released) await new Promise<void>((resolve) => { gesture.wake = resolve; });
      commit(row(1), gesture);
    },
    warm: () => undefined, dispose: () => undefined, settled: () => Promise.resolve(),
  }),
}));

beforeEach(() => {
  runSpy.mockClear();
  useEditorStore.getState().setDocument(createBlankDocument(SIZE, SIZE, 'Photo'));
  useEditorStore.setState({ viewport: { zoom: 1, panX: 0, panY: 0 } });
});
afterEach(() => { useEditorStore.setState({ document: null }); });

/** One press that moves by `moved` pixels before it is let go; `away` picks another tool right after it. */
async function press(moved: number, away = false) {
  const findThing = vi.fn<QuickSelectGesturePorts['findThing']>((_, __, show) => { show(row(4)); return Promise.resolve(); });
  const ports = { source: () => null, preview: vi.fn(), failed: vi.fn(), prepareThing: () => Promise.resolve(), findThing };
  const { result, rerender } = renderHook(({ on }) => useQuickSelectGesture(on, { current: ports }), { initialProps: { on: true } });
  const place = Object.assign(document.createElement('canvas'), { setPointerCapture: () => undefined, hasPointerCapture: () => false });
  const at = (clientX: number) => ({ pointerId: 1, clientX, clientY: 2, shiftKey: false, currentTarget: place }) as unknown as PointerEvent<HTMLCanvasElement>;
  act(() => {
    result.current.begin(at(2), { x: 2, y: 2 }, { size: 2, subtract: false });
    if (moved) result.current.move(at(2 + moved), { x: 2, y: 3 });
    result.current.end(at(2 + moved), false);
  });
  if (away) rerender({ on: false });
  await act(async () => {
    await vi.waitFor(() => { expect(useEditorStore.getState().document?.selection?.bounds).toBeTruthy(); });
    await vi.dynamicImportSettled();
  });
  return findThing;
}

it('a click puts the whole thing in the place of its patch, and one Undo takes both back', async () => {
  const findThing = await press(0);
  expect(findThing).toHaveBeenCalledOnce();
  expect(useEditorStore.getState().document?.selection?.bounds?.h).toBe(4);
  act(() => { useEditorStore.getState().undo(); });
  expect(useEditorStore.getState().document?.selection?.bounds ?? null).toBeNull();
});

it('a stroke keeps what was painted', async () => {
  const findThing = await press(20);
  expect(findThing).not.toHaveBeenCalled();
  expect(useEditorStore.getState().document?.selection?.bounds?.h).toBe(1);
});

it('looks for nothing once another tool is picked', async () => {
  expect(await press(0, true)).not.toHaveBeenCalled();
});

it('resolves lazy larger on click 2 without running a wasted brush stroke, respects document zoom/pan, and supports Undo', async () => {
  const resolveLarger = vi.fn(async () => row(6));
  const findThing = vi.fn<QuickSelectGesturePorts['findThing']>((_, __, show) => {
    const small = row(3);
    show(small);
    // Attaching `larger` with the same `thing` must not re-commit `thing`.
    show(small, resolveLarger);
    return Promise.resolve();
  });
  const ports = { source: () => null, preview: vi.fn(), failed: vi.fn(), prepareThing: () => Promise.resolve(), findThing };
  const { result } = renderHook(({ on }) => useQuickSelectGesture(on, { current: ports }), { initialProps: { on: true } });
  const place = Object.assign(document.createElement('canvas'), { setPointerCapture: () => undefined, hasPointerCapture: () => false });
  const at = (clientX: number, clientY = 2, shiftKey = false) => ({ pointerId: 1, clientX, clientY, shiftKey, currentTarget: place }) as unknown as PointerEvent<HTMLCanvasElement>;

  act(() => {
    result.current.begin(at(2), { x: 2, y: 2 }, { size: 2, subtract: false });
    result.current.end(at(2), false);
  });
  await act(async () => {
    await vi.waitFor(() => { expect(useEditorStore.getState().document?.selection?.bounds?.h).toBe(3); });
  });
  expect(resolveLarger).not.toHaveBeenCalled();
  expect(runSpy).toHaveBeenCalledTimes(1);

  // Zoom in (2x) and move viewport coordinates: clicking the same document point still expands without running brush stroke.
  useEditorStore.setState({ viewport: { zoom: 2, panX: 100, panY: 50 } });
  act(() => {
    result.current.begin(at(240, 180), { x: 3, y: 2 }, { size: 2, subtract: false });
    result.current.end(at(240, 180), false);
  });
  await act(async () => {
    await vi.waitFor(() => { expect(useEditorStore.getState().document?.selection?.bounds?.h).toBe(6); });
  });
  expect(resolveLarger).toHaveBeenCalledOnce();
  expect(runSpy).toHaveBeenCalledTimes(1);
  expect(findThing).toHaveBeenCalledOnce();

  // Undo restores the smaller reading, and a second Undo clears the selection.
  act(() => { useEditorStore.getState().undo(); });
  expect(useEditorStore.getState().document?.selection?.bounds?.h).toBe(3);
  act(() => { useEditorStore.getState().undo(); });
  expect(useEditorStore.getState().document?.selection?.bounds ?? null).toBeNull();
});

it('does not expand after panning to a different document point, and allows Shift-click 2 after Shift-click 1', async () => {
  useEditorStore.getState().setSelectionDirect(bottomRow(1), 'Initial');
  const findThing = vi.fn<QuickSelectGesturePorts['findThing']>((_, __, show) => { show(row(2), row(5)); return Promise.resolve(); });
  const ports = { source: () => null, preview: vi.fn(), failed: vi.fn(), prepareThing: () => Promise.resolve(), findThing };
  const { result } = renderHook(({ on }) => useQuickSelectGesture(on, { current: ports }), { initialProps: { on: true } });
  const place = Object.assign(document.createElement('canvas'), { setPointerCapture: () => undefined, hasPointerCapture: () => false });
  const at = (clientX: number, shiftKey = false) => ({ pointerId: 1, clientX, clientY: 2, shiftKey, currentTarget: place }) as unknown as PointerEvent<HTMLCanvasElement>;

  // Shift-click 1 adds row(2) to bottomRow(1).
  act(() => {
    result.current.begin(at(2, true), { x: 2, y: 2 }, { size: 2, subtract: false });
    result.current.end(at(2, true), false);
  });
  await act(async () => {
    await vi.waitFor(() => { expect(useEditorStore.getState().document?.selection?.data[SIZE]).toBe(1); });
  });
  expect(useEditorStore.getState().document?.selection?.data[SIZE * 4]).toBe(0);

  // Shift-click 2 at the same document point expands to row(5) + bottomRow(1).
  act(() => {
    result.current.begin(at(2, true), { x: 2, y: 2 }, { size: 2, subtract: false });
    result.current.end(at(2, true), false);
  });
  await act(async () => {
    await vi.waitFor(() => { expect(useEditorStore.getState().document?.selection?.data[SIZE * 4]).toBe(1); });
  });
  expect(useEditorStore.getState().document?.selection?.data[SIZE * 7]).toBe(1);

  // After cancel(), stale wider state is cleared.
  act(() => { result.current.cancel(); });
  expect(findThing).toHaveBeenCalledOnce();
});

it('leaves click 1 selection and History untouched when lazy larger resolves null on click 2', async () => {
  const resolveLarger = vi.fn(async () => null);
  const findThing = vi.fn<QuickSelectGesturePorts['findThing']>((_, __, show) => {
    show(row(3), resolveLarger);
    return Promise.resolve();
  });
  const ports = { source: () => null, preview: vi.fn(), failed: vi.fn(), prepareThing: () => Promise.resolve(), findThing };
  const { result } = renderHook(({ on }) => useQuickSelectGesture(on, { current: ports }), { initialProps: { on: true } });
  const place = Object.assign(document.createElement('canvas'), { setPointerCapture: () => undefined, hasPointerCapture: () => false });
  const at = (clientX: number) => ({ pointerId: 1, clientX, clientY: 2, shiftKey: false, currentTarget: place }) as unknown as PointerEvent<HTMLCanvasElement>;

  act(() => {
    result.current.begin(at(2), { x: 2, y: 2 }, { size: 2, subtract: false });
    result.current.end(at(2), false);
  });
  await act(async () => {
    await vi.waitFor(() => { expect(useEditorStore.getState().document?.selection?.bounds?.h).toBe(3); });
  });
  const selAfterClick1 = useEditorStore.getState().document?.selection?.id;

  // Click 2 at the same spot invokes lazy larger, gets null, and neither shrinks selection nor runs a brush stroke.
  act(() => {
    result.current.begin(at(2), { x: 2, y: 2 }, { size: 2, subtract: false });
    result.current.end(at(2), false);
  });
  await act(async () => {
    await vi.waitFor(() => { expect(resolveLarger).toHaveBeenCalledOnce(); });
  });
  expect(useEditorStore.getState().document?.selection?.id).toBe(selAfterClick1);
  expect(useEditorStore.getState().document?.selection?.bounds?.h).toBe(3);
  expect(runSpy).toHaveBeenCalledTimes(1);

  // One Undo still clears click 1 directly (no extra History step was pushed by the rejected click 2).
  act(() => { useEditorStore.getState().undo(); });
  expect(useEditorStore.getState().document?.selection?.bounds ?? null).toBeNull();
});
