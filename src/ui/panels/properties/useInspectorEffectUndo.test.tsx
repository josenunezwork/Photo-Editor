// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useCanvasDraftHistoryStore } from '@/lib/shell/canvasDraftHistory';
import { subscribeAppliedEffects, type AppliedEffectOfferV1 } from '@/lib/shell/lastAppliedEffect';
import { useEditorStore } from '@/state/editorStore';
import { useInspectorEffectUndo } from './useInspectorEffectUndo';

const store = () => useEditorStore.getState();
let root: HTMLDivElement;
const rootRef = { current: null as HTMLDivElement | null };
beforeEach(() => {
  store().setDocument(null);
  store().newDocument(40, 30, 'white');
  store().clearHistory();
  root = document.createElement('div');
  document.body.append(root);
  rootRef.current = root;
});
afterEach(() => {
  cleanup();
  root.remove();
  store().setDocument(null);
});

it('publishes Inspector ownership before the pill can offer the added effect', async () => {
  const offers: AppliedEffectOfferV1[] = [];
  const unsubscribe = subscribeAppliedEffects((offer) => offers.push(offer));
  const { result } = renderHook(() => useInspectorEffectUndo({
    active: true, documentId: store().document!.id, layerId: store().activeLayerId, rootRef,
  }));
  await act(async () => {
    expect(result.current.observeMutation(() => store().addEffectToActiveLayer('exposure'), 'Exposure')).toBe(true);
    await Promise.resolve();
  });
  expect(result.current.offerLabel).toBe('Exposure');
  expect(offers).toEqual([]);
  const refuseDocumentUndo = vi.fn();
  useCanvasDraftHistoryStore.setState({ draft: { stepLabel: 'Text edit', canUndo: false, canRedo: false, step: vi.fn(), refuseDocumentUndo } });
  act(() => result.current.undo());
  expect(refuseDocumentUndo).toHaveBeenCalledTimes(1);
  expect(store().document!.layers[0]!.effects).toHaveLength(1);
  expect(result.current.offerLabel).toBe('Exposure');
  useCanvasDraftHistoryStore.setState({ draft: null });
  act(() => result.current.undo());
  expect(store().document!.layers[0]!.effects).toEqual([]);
  await act(async () => { store().addEffectToActiveLayer('exposure'); await Promise.resolve(); });
  expect(offers).toHaveLength(1);
  unsubscribe();
});

it('does not offer Undo when the operation publishes no command or context is unavailable', () => {
  const { result, rerender } = renderHook(({ active }) => useInspectorEffectUndo({
    active, documentId: store().document!.id, layerId: store().activeLayerId, rootRef,
  }), { initialProps: { active: true } });
  act(() => { expect(result.current.observeMutation(() => {}, 'Exposure')).toBe(false); });
  expect(result.current.offerLabel).toBeNull();
  rerender({ active: false });
  act(() => { expect(result.current.observeMutation(() => store().addEffectToActiveLayer('exposure'), 'Exposure')).toBe(false); });
  expect(store().history.undoStack).toEqual([]);
});
