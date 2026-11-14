// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useInspectorEffectSelection } from './useInspectorEffectSelection';

const frames = new Map<number, FrameRequestCallback>();
let sequence = 0;
function flush() {
  const pending = [...frames.values()];
  frames.clear();
  act(() => pending.forEach((callback) => callback(0)));
}
function fixture() {
  const layer = createRasterLayer({ name: 'Photo', width: 10, height: 10 });
  layer.effects = [{ id: 'blur', type: 'gaussian-blur', enabled: true, params: { sizeX: 1.5, sizeY: 1.5 } }];
  const document = createDocument({ name: 'Saved photo', width: 10, height: 10, layers: [layer], activeLayerId: layer.id });
  return { document, layer };
}
beforeEach(() => {
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => { frames.set(++sequence, callback); return sequence; });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => { frames.delete(id); });
  useEditorStore.getState().setDocument(null);
});
afterEach(() => { cleanup(); frames.clear(); vi.restoreAllMocks(); useEditorStore.getState().setDocument(null); });

it('waits through document publication and selects only after transition admission opens, without History', () => {
  const { document, layer } = fixture();
  const token = useEditorStore.getState().acquireDocumentTransition();
  try {
    useEditorStore.getState().setDocument(document, { transitionToken: token });
    renderHook(() => useInspectorEffectSelection(document, layer, null));
    flush();
    expect(useEditorStore.getState().selectedEffectId).toBeNull();
    expect(() => useEditorStore.getState().selectEffect(layer.effects[0]!.id)).toThrow();
  } finally { useEditorStore.getState().releaseDocumentTransition(token); }
  flush();
  expect(useEditorStore.getState().selectedEffectId).toBe(layer.effects[0]!.id);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
});
it('selects immediately when admission is open and preserves an explicit selection', () => {
  const { document, layer } = fixture();
  useEditorStore.getState().setDocument(document);
  const hook = renderHook(() => useInspectorEffectSelection(document, layer, null));
  expect(useEditorStore.getState().selectedEffectId).toBe(layer.effects[0]!.id);
  act(() => useEditorStore.getState().selectEffect('chosen'));
  hook.rerender();
  expect(useEditorStore.getState().selectedEffectId).toBe('chosen');
});
it('does not carry a deferred selection into a replacement or after unmount', () => {
  const first = fixture(), replacement = fixture();
  const token = useEditorStore.getState().acquireDocumentTransition();
  try {
    useEditorStore.getState().setDocument(first.document, { transitionToken: token });
    const hook = renderHook(() => useInspectorEffectSelection(first.document, first.layer, null));
    act(() => useEditorStore.getState().setDocument(replacement.document, { transitionToken: token }));
    flush();
    expect(frames.size).toBe(0);
    hook.unmount();
  } finally { useEditorStore.getState().releaseDocumentTransition(token); }
  flush();
  expect(useEditorStore.getState().selectedEffectId).toBeNull();
});

it('cancels a pending frame on unmount and skips layers without effects or with a chosen effect', () => {
  const { document, layer } = fixture();
  const token = useEditorStore.getState().acquireDocumentTransition();
  try {
    useEditorStore.getState().setDocument(document, { transitionToken: token });
    const hook = renderHook(() => useInspectorEffectSelection(document, layer, null));
    expect(frames.size).toBe(1);
    hook.unmount();
    expect(frames.size).toBe(0);
    renderHook(() => useInspectorEffectSelection(document, layer, 'chosen'));
    renderHook(() => useInspectorEffectSelection(document, { ...layer, effects: [] }, null));
    expect(frames.size).toBe(0);
  } finally { useEditorStore.getState().releaseDocumentTransition(token); }
});
