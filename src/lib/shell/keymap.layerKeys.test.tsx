// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import { createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import { rasterizeRectangle } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { createHistoryState } from '@/state/history';
import { useGlobalKeymap } from './keymap';

// Layer and selection keys of the global keymap: Cmd/Ctrl+I on a mask target, Cmd/Ctrl+Option+G
// over a multi-layer selection, and Arrow nudges of the selection outline under a selection tool.

function makeDialogs() {
  return {
    toggleCommandPalette: vi.fn(),
    toggleShortcuts: vi.fn(),
    openNewDocument: vi.fn(),
    openNewLayer: vi.fn(),
    openExport: vi.fn(),
    openMergeDown: vi.fn(),
    copyEditorHandoffPack: vi.fn(),
  };
}

function Harness() {
  useGlobalKeymap(null, makeDialogs());
  return <div data-testid="canvas" tabIndex={-1} />;
}

const initial = useEditorStore.getState();

function install(layers: Layer[], activeLayerId: string, extra: Partial<Document> = {}): void {
  useEditorStore.setState({ history: createHistoryState(), hubOpen: false, quickMaskActive: false, activeEditTarget: null });
  useEditorStore.getState().setDocument({
    ...createDocument({ activeLayerId, height: 100, layers, name: 'Keys', width: 100 }),
    ...extra,
  });
  useEditorStore.getState().setLayerSelection([activeLayerId], activeLayerId);
}

const layer = (id: string) => useEditorStore.getState().document!.layers.find((candidate) => candidate.id === id)!;
const press = (init: KeyboardEventInit) => fireEvent.keyDown(screen.getByTestId('canvas'), init);

beforeEach(() => {
  render(<Harness />);
});

afterEach(() => {
  cleanup();
  useEditorStore.setState({
    document: initial.document,
    history: initial.history,
    hubOpen: initial.hubOpen,
    activeTool: initial.activeTool,
    quickMaskActive: false,
    activeEditTarget: null,
  });
});

describe('Cmd/Ctrl+Option+G over several selected layers', () => {
  it('clips every selected layer in one History step', () => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 100, height: 100 });
    const a = createRasterLayer({ id: 'a', name: 'A', width: 100, height: 100 });
    const b = createRasterLayer({ id: 'b', name: 'B', width: 100, height: 100 });
    install([base, a, b], b.id);
    useEditorStore.getState().setLayerSelection([a.id, b.id], b.id);
    const depth = useEditorStore.getState().history.undoStack.length;

    press({ key: '©', code: 'KeyG', altKey: true, metaKey: true });

    expect(useEditorStore.getState().document!.layers.map((entry) => entry.clipToBelow)).toEqual([false, true, true]);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(depth + 1);
  });
});
