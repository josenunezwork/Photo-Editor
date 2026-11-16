// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { armAskSpotHeal } from './askSpotHealHandoff';

const store = () => useEditorStore.getState();
afterEach(() => { store().setDocument(null); vi.restoreAllMocks(); });

describe('Ask spot healing handoff', () => {
  it('arms without a document edit and returns after the one healing History command', async () => {
    store().setDocument(createDocument({ name: 'Photo', width: 100, height: 100 }));
    store().setActiveTool('move');
    const before = store().document;
    const history = store().history;
    const returned = vi.fn();
    const release = armAskSpotHeal({ id: 'tool:heal', title: 'Healing Brush', group: 'Tools', enabled: true, run: () => store().setActiveTool('heal') }, returned);
    expect(store().activeTool).toBe('heal');
    expect(store().toolOptions).toMatchObject({ healAutomatic: true, brushSize: 60 });
    expect(store().document).toBe(before);
    expect(store().history).toBe(history);
    const command = { label: 'Healing brush', do: () => {}, undo: () => {} };
    useEditorStore.setState({ history: { ...history, undoStack: [...history.undoStack, command] } });
    await Promise.resolve();
    expect(returned).toHaveBeenCalledOnce();
    expect(store().activeTool).toBe('move');
    expect(store().history.undoStack).toHaveLength(history.undoStack.length + 1);
    release?.();
  });

  it('does not steal the tool back after the person chooses another tool', async () => {
    store().setDocument(createDocument({ name: 'Photo', width: 100, height: 100 }));
    const returned = vi.fn();
    const release = armAskSpotHeal({ id: 'tool:heal', title: 'Healing Brush', group: 'Tools', enabled: true, run: () => store().setActiveTool('heal') }, returned);
    store().setActiveTool('clone');
    const history = store().history;
    useEditorStore.setState({ history: { ...history, undoStack: [{ label: 'Healing brush', do: () => {}, undo: () => {} }] } });
    await Promise.resolve();
    expect(returned).not.toHaveBeenCalled();
    expect(store().activeTool).toBe('clone');
    release?.();
  });

  it('does not arm without a photo or with a disabled command', () => {
    store().setDocument(null);
    const run = vi.fn();
    expect(armAskSpotHeal({ id: 'tool:heal', title: 'Healing Brush', group: 'Tools', enabled: true, run }, vi.fn())).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });
});
