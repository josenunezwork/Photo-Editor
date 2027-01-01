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

/** The brush with a finder of its own; `click` presses at a document point and lets go, after `drag` pixels. */
function brushWith(findThing: QuickSelectGesturePorts['findThing']) {
  const ports: QuickSelectGesturePorts = { source: () => null, preview: vi.fn(), failed: vi.fn(), prepareThing: () => Promise.resolve(), findThing };
  const { result } = renderHook(({ on }) => useQuickSelectGesture(on, { current: ports }), { initialProps: { on: true } });
  const place = Object.assign(document.createElement('canvas'), { setPointerCapture: () => undefined, hasPointerCapture: () => false });
  const click = async (x: number, { shiftKey = false, subtract = false, drag = 0 } = {}) => {
    const at = (clientX: number) => ({ pointerId: 1, clientX, clientY: 2, shiftKey, currentTarget: place }) as unknown as PointerEvent<HTMLCanvasElement>;
    await act(async () => {
      result.current.begin(at(2), { x, y: 2 }, { size: 2, subtract });
      if (drag) result.current.move(at(2 + drag), { x, y: 2 });
      result.current.end(at(2 + drag), false);
      await vi.dynamicImportSettled();
      await new Promise((resolve) => { setTimeout(resolve); });
    });
  };
  return click;
}
const rowsSelected = () => { const data = useEditorStore.getState().document?.selection?.data; return Array.from({ length: SIZE }, (_, y) => data?.[y * SIZE] ?? 0).join(''); };
/** Finds three rows, and six for a second click. */
const threeThenSix = () => {
  const larger = vi.fn(() => Promise.resolve<Selection | null>(row(6)));
  return { larger, find: vi.fn<QuickSelectGesturePorts['findThing']>((_, __, show) => { show(row(3), larger); return Promise.resolve(); }) };
};

it('a second click at the same place takes what the thing stands on, as a History step of its own', async () => {
  const { find, larger } = threeThenSix(), click = brushWith(find);
  await click(2);
  expect([rowsSelected(), larger.mock.calls.length]).toEqual(['11100000', 0]);
  useEditorStore.setState({ viewport: { zoom: 2, panX: 100, panY: 50 } });
  await click(3);
  expect([rowsSelected(), runSpy.mock.calls.length, find.mock.calls.length]).toEqual(['11111100', 1, 1]);
  act(() => { useEditorStore.getState().undo(); });
  expect(rowsSelected()).toBe('11100000');
  act(() => { useEditorStore.getState().undo(); });
  expect(useEditorStore.getState().document?.selection?.bounds ?? null).toBeNull();
});

it('a second Shift-click adds the larger thing to what was selected before', async () => {
  useEditorStore.getState().setSelectionDirect(bottomRow(1), 'Initial');
  const { find } = threeThenSix(), click = brushWith(find);
  await click(2, { shiftKey: true });
  expect(rowsSelected()).toBe('11100001');
  await click(2, { shiftKey: true });
  expect(rowsSelected()).toBe('11111101');
});

it.each([
  ['elsewhere', 1, 9, {}],
  ['with Alt', 2, 1, { subtract: true }],
  ['that turns into a drag', 2, 1, { drag: 12 }],
])('a second press %s paints as before', async (_, first, zoom, how) => {
  const { find, larger } = threeThenSix(), click = brushWith(find);
  await click(first);
  useEditorStore.setState({ viewport: { zoom, panX: 0, panY: 0 } });
  await click(2, how);
  expect([larger.mock.calls.length, runSpy.mock.calls.length]).toEqual([0, 2]);
});

it('offers nothing larger once anything in the document has changed', async () => {
  const { find, larger } = threeThenSix(), click = brushWith(find);
  await click(2);
  const before = useEditorStore.getState().document!;
  useEditorStore.setState({ document: { ...before, revision: before.revision + 1 } });
  await click(2);
  expect([larger.mock.calls.length, runSpy.mock.calls.length]).toEqual([0, 2]);
});

it('leaves the selection and History alone where nothing larger was found after all', async () => {
  const { find, larger } = threeThenSix(), click = brushWith(find);
  larger.mockResolvedValue(null);
  await click(2);
  const { id } = useEditorStore.getState().document!.selection!;
  await click(2);
  expect([larger.mock.calls.length, useEditorStore.getState().document!.selection!.id]).toEqual([1, id]);
  act(() => { useEditorStore.getState().undo(); });
  expect(useEditorStore.getState().document?.selection?.bounds ?? null).toBeNull();
});
