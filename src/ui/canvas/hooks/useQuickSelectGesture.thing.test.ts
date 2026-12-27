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

// The brush's own patch, one row, without its worker.
vi.mock('@/tools/select/quickSelect/quickSelectController', () => ({
  createQuickSelectController: ({ commit }: { commit: (selection: Selection, gesture: { released: boolean }) => void }) => ({
    run: async (gesture: { released: boolean; wake: () => void }) => {
      while (!gesture.released) await new Promise<void>((resolve) => { gesture.wake = resolve; });
      commit(row(1), gesture);
    },
    warm: () => undefined, dispose: () => undefined, settled: () => Promise.resolve(),
  }),
}));

beforeEach(() => { useEditorStore.getState().setDocument(createBlankDocument(SIZE, SIZE, 'Photo')); });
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
