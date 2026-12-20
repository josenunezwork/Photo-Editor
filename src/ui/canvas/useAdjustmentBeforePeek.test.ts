// @vitest-environment jsdom
import { act, cleanup, fireEvent, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createAdjustmentNode } from '@/engine/ops/registry';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useGlobalKeymap } from '@/lib/shell/keymap';
import { useEditorStore } from '@/state/editorStore';

import { adjustmentBeforePeek, useAdjustmentBeforePeek } from './useAdjustmentBeforePeek';

const initialState = useEditorStore.getState();
afterEach(() => {
  cleanup();
  useEditorStore.setState(initialState, true);
});

function dialogs(): Parameters<typeof useGlobalKeymap>[1] {
  return {
    toggleCommandPalette: vi.fn(), toggleShortcuts: vi.fn(), openNewDocument: vi.fn(),
    openNewLayer: vi.fn(), openExport: vi.fn(), openMergeDown: vi.fn(), copyEditorHandoffPack: vi.fn(),
  };
}

describe('selected adjustment before view', () => {
  it('bypasses only the selected enabled node without changing the source document', () => {
    const selected = createAdjustmentNode('exposure');
    const other = createAdjustmentNode('sharpen');
    const layer = createRasterLayer({ name: 'Photo', width: 40, height: 30 });
    layer.effects = [selected, other];
    const source = createDocument({ name: 'Photo', width: 40, height: 30, layers: [layer] });
    const witness = JSON.stringify(source);
    const peek = adjustmentBeforePeek(source, selected.id)!;
    expect(peek.source).toBe(source);
    expect(peek.before.layers[0]!.effects[0]!.enabled).toBe(false);
    expect(peek.before.layers[0]!.effects[1]).toBe(other);
    expect(JSON.stringify(source)).toBe(witness);
    expect(adjustmentBeforePeek(source, 'missing')).toBeNull();
    expect(adjustmentBeforePeek(peek.before, selected.id)).toBeNull();
  });

  it('keeps the selected comparison held when the shell refreshes its keymap callbacks', () => {
    const selected = createAdjustmentNode('exposure');
    const layer = createRasterLayer({ name: 'Photo', width: 40, height: 30 });
    layer.effects = [selected];
    const source = createDocument({ name: 'Photo', width: 40, height: 30, layers: [layer] });
    useEditorStore.getState().setDocument(source);
    useEditorStore.setState({ hubOpen: false, selectedEffectId: selected.id });
    const history = useEditorStore.getState().history;
    const { result, rerender, unmount } = renderHook(({ callbacks }) => {
      const document = useEditorStore(state => state.document);
      const selectedEffectId = useEditorStore(state => state.selectedEffectId);
      const peeking = useEditorStore(state => state.compareEffectsPeek);
      const peek = useAdjustmentBeforePeek(document, selectedEffectId, peeking);
      useGlobalKeymap(null, callbacks);
      return peek;
    }, { initialProps: { callbacks: dialogs() } });

    const slider = document.createElement('span');
    slider.setAttribute('role', 'slider');
    document.body.append(slider);
    fireEvent.keyDown(slider, { key: '\\', code: 'Backslash' });
    expect(useEditorStore.getState().compareEffectsPeek).toBe(true);
    expect(result.current).toBeNull();
    rerender({ callbacks: dialogs() });
    expect(useEditorStore.getState().compareEffectsPeek).toBe(true);
    fireEvent.keyUp(slider, { key: '\\', code: 'Backslash' });
    fireEvent.keyDown(slider, { key: 'Shift', code: 'ShiftLeft', shiftKey: true });
    fireEvent.keyDown(slider, { key: '|', code: 'Backslash', shiftKey: true });
    expect(result.current?.nodeId).toBe(selected.id);

    rerender({ callbacks: dialogs() });

    expect(useEditorStore.getState().compareEffectsPeek).toBe(true);
    expect(result.current?.nodeId).toBe(selected.id);
    expect(useEditorStore.getState().document).toBe(source);
    expect(useEditorStore.getState().history).toBe(history);
    fireEvent.keyDown(slider, { key: '|', code: 'Backslash', shiftKey: true, repeat: true });
    expect(result.current?.nodeId).toBe(selected.id);
    fireEvent.keyUp(slider, { key: '|', code: 'Backslash', shiftKey: true });
    expect(result.current).toBeNull();
    expect(useEditorStore.getState().compareEffectsPeek).toBe(false);

    fireEvent.keyDown(slider, { key: '|', code: 'Backslash', shiftKey: true });
    expect(result.current?.nodeId).toBe(selected.id);
    act(() => window.dispatchEvent(new Event('blur')));
    expect(result.current).toBeNull();
    fireEvent.keyDown(slider, { key: '|', code: 'Backslash', shiftKey: true });
    unmount();
    expect(useEditorStore.getState().compareEffectsPeek).toBe(false);
    slider.remove();
  });
  it('peeks the selected adjustment with Shift+Backslash after a panel checkbox took focus, but not from a text field', () => {
    const selected = createAdjustmentNode('exposure');
    const layer = createRasterLayer({ name: 'Photo', width: 40, height: 30 });
    layer.effects = [selected];
    const source = createDocument({ name: 'Photo', width: 40, height: 30, layers: [layer] });
    useEditorStore.getState().setDocument(source);
    useEditorStore.setState({ hubOpen: false, selectedEffectId: selected.id });
    const { result, unmount } = renderHook(() => {
      const document = useEditorStore(state => state.document);
      const selectedEffectId = useEditorStore(state => state.selectedEffectId);
      const peeking = useEditorStore(state => state.compareEffectsPeek);
      return useAdjustmentBeforePeek(document, selectedEffectId, peeking);
    });
    const field = document.createElement('input');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    document.body.append(field, checkbox);

    fireEvent.keyDown(field, { key: '|', code: 'Backslash', shiftKey: true });
    expect(result.current).toBeNull();
    expect(useEditorStore.getState().compareEffectsPeek).toBe(false);

    fireEvent.keyDown(checkbox, { key: '|', code: 'Backslash', shiftKey: true });
    expect(result.current?.nodeId).toBe(selected.id);
    fireEvent.keyUp(checkbox, { key: '|', code: 'Backslash', shiftKey: true });
    expect(result.current).toBeNull();
    unmount();
    field.remove();
    checkbox.remove();
  });
});
