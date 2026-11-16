// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useEditorStore } from '@/state/editorStore';
import { useGlobalKeymap } from './keymap';

/**
 * The predicate is pinned in `keymap.test.ts`; this file proves the whole path.
 * Clicking a layer row is the most common gesture in the editor and it focuses a
 * `tabIndex=0` `role="row"` div, so every command chord silently died there until
 * the user clicked the canvas again. What the row must KEEP owning is the bare
 * key: `b` inside the grid must not switch tools, while the same press on the
 * canvas still does — the control case below, which is what makes the first two
 * assertions mean anything.
 */
function makeDialogs() {
  return {
    toggleCommandPalette: vi.fn(),
    toggleShortcuts: vi.fn(),
    openNewDocument: vi.fn(),
    openNewLayer: vi.fn(),
    openExport: vi.fn(),
    quickExport: vi.fn(),
    openMergeDown: vi.fn(),
    copyEditorHandoffPack: vi.fn(),
  };
}

function Harness({ dialogs }: { dialogs: ReturnType<typeof makeDialogs> }) {
  useGlobalKeymap(null, dialogs);

  return (
    <div>
      <div data-testid="canvas" tabIndex={-1} />
      <div role="treegrid" aria-label="Layers">
        <div data-testid="layer-row" role="row" tabIndex={0} />
      </div>
      <div role="dialog" aria-label="Export">
        <div data-testid="dialog-row" role="row" tabIndex={-1} />
      </div>
    </div>
  );
}

const initial = useEditorStore.getState();
const restore = {
  hubOpen: initial.hubOpen,
  setActiveTool: initial.setActiveTool,
  undo: initial.undo,
};

afterEach(() => {
  cleanup();
  useEditorStore.setState(restore);
});

describe('command chords inside the Layers treegrid', () => {
  it('undoes the document on Cmd+Z while a layer row holds focus', () => {
    const undo = vi.fn();
    useEditorStore.setState({ hubOpen: false, undo });
    const dialogs = makeDialogs();
    render(<Harness dialogs={dialogs} />);

    fireEvent.keyDown(screen.getByTestId('layer-row'), { key: 'z', metaKey: true });

    expect(undo).toHaveBeenCalledTimes(1);
  });

  it('opens the command palette on Cmd+K while a layer row holds focus', () => {
    useEditorStore.setState({ hubOpen: false });
    const dialogs = makeDialogs();
    render(<Harness dialogs={dialogs} />);

    fireEvent.keyDown(screen.getByTestId('layer-row'), { key: 'k', metaKey: true });

    expect(dialogs.toggleCommandPalette).toHaveBeenCalledTimes(1);
  });

  it('quick exports with Shift and opens settings with Alt+Shift', () => {
    useEditorStore.setState({ hubOpen: false, document: { id: 'photo' } as NonNullable<ReturnType<typeof useEditorStore.getState>['document']> });
    const dialogs = makeDialogs();
    render(<Harness dialogs={dialogs} />);
    fireEvent.keyDown(screen.getByTestId('canvas'), { key: 'e', metaKey: true, shiftKey: true });
    expect(dialogs.quickExport).toHaveBeenCalledOnce();
    expect(dialogs.openExport).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByTestId('canvas'), { key: 'e', ctrlKey: true, shiftKey: true, altKey: true });
    expect(dialogs.openExport).toHaveBeenCalledOnce();
  });

  it('leaves the bare tool keys with the grid', () => {
    const setActiveTool = vi.fn();
    useEditorStore.setState({ hubOpen: false, setActiveTool });
    const dialogs = makeDialogs();
    render(<Harness dialogs={dialogs} />);

    fireEvent.keyDown(screen.getByTestId('layer-row'), { key: 'b' });

    expect(setActiveTool).not.toHaveBeenCalled();
  });

  it('still switches tools for the same press on the canvas', () => {
    const setActiveTool = vi.fn();
    useEditorStore.setState({ hubOpen: false, setActiveTool });
    const dialogs = makeDialogs();
    render(<Harness dialogs={dialogs} />);

    fireEvent.keyDown(screen.getByTestId('canvas'), { key: 'b' });

    expect(setActiveTool).toHaveBeenCalledWith('brush');
  });

  it('keeps Cmd+Z away from a row rendered inside a dialog', () => {
    const undo = vi.fn();
    useEditorStore.setState({ hubOpen: false, undo });
    const dialogs = makeDialogs();
    render(<Harness dialogs={dialogs} />);

    fireEvent.keyDown(screen.getByTestId('dialog-row'), { key: 'z', metaKey: true });

    expect(undo).not.toHaveBeenCalled();
  });
});

describe('mask inspection shortcut routing', () => {
  it('toggles rubylith from the focused mask row without starting the effects peek', async () => {
    const { createDocument } = await import('@/model/Document');
    const { createRasterLayer } = await import('@/model/Layer');
    const { useMaskViewStore } = await import('@/lib/layer/maskViewStore');
    const layer = createRasterLayer({ id: 'mask-target', name: 'Mask', width: 2, height: 2 });
    layer.hasMask = true;
    const document = createDocument({ name: 'Mask', width: 2, height: 2, layers: [layer], activeLayerId: layer.id });
    useEditorStore.getState().setDocument(document);
    useEditorStore.setState({ hubOpen: false, activeEditTarget: { kind: 'mask', layerId: layer.id } });
    useMaskViewStore.setState({ mode: null, documentId: null, layerId: null });
    render(<Harness dialogs={makeDialogs()} />);
    const before = useEditorStore.getState().history;
    fireEvent.keyDown(screen.getByTestId('layer-row'), { key: '\\', code: 'Backslash' });
    expect(useMaskViewStore.getState().mode).toBe('overlay');
    expect(useEditorStore.getState().compareEffectsPeek).toBe(false);
    fireEvent.keyUp(screen.getByTestId('layer-row'), { key: '\\', code: 'Backslash' });
    expect(useMaskViewStore.getState().mode).toBe('overlay');
    fireEvent.keyDown(screen.getByTestId('layer-row'), { key: '\\', code: 'Backslash' });
    expect(useMaskViewStore.getState().mode).toBeNull();
    expect(useEditorStore.getState().history).toBe(before);
  });
});
