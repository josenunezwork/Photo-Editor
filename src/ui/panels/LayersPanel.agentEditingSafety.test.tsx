// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { LayersPanel } from './LayersPanel';
import { LAYER_FIND_TOOLS_COPY as FIND_COPY } from './layerFindTools';
import { selectedLayersOutsideFilteredViewNotice } from './layerSelectionFilterCopy';

const bottom = createRasterLayer({ id: 'safety-bottom', name: 'Background', width: 20, height: 20 });
const top = createRasterLayer({ id: 'safety-top', name: 'Logo', width: 20, height: 20 });

function layers() {
  return useEditorStore.getState().document!.layers;
}

function renderPanel() {
  return render(<CanvasActionsProvider><TooltipProvider><LayersPanel /></TooltipProvider></CanvasActionsProvider>);
}

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 1; });
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined });
  useEditorStore.getState().setDocument(createDocument({
    id: 'safety-document', name: 'Safety', width: 20, height: 20,
    layers: [bottom, top], activeLayerId: top.id,
  }));
  useEditorStore.setState({ hubOpen: false, zenMode: false, showPanels: true, experienceMode: 'pro' });
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Layers panel editing safety', () => {
  it('undoes a multi-selection visibility change as one operation without affecting an unselected layer', async () => {
    const third = createRasterLayer({ id: 'safety-third', name: 'Notes', width: 20, height: 20 });
    act(() => {
      useEditorStore.getState().setDocument(createDocument({
        id: 'safety-three', name: 'Safety layers', width: 20, height: 20, layers: [bottom, top, third], activeLayerId: top.id,
      }));
      useEditorStore.getState().setLayerSelection([bottom.id, top.id], top.id);
    });
    const user = userEvent.setup();
    renderPanel();
    const historyCount = useEditorStore.getState().history.undoStack.length;

    await user.click(within(screen.getByRole('row', { name: 'Logo' })).getByRole('button', { name: 'Hide 2 selected layers' }));
    expect(layers().map((layer) => layer.visible)).toEqual([false, false, true]);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyCount + 1);
    expect(within(screen.getByRole('row', { name: 'Logo' })).getByRole('button', { name: 'Show 2 selected layers' })).toBeTruthy();

    act(() => useEditorStore.getState().undo());
    expect(layers().map((layer) => layer.visible)).toEqual([true, true, true]);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyCount);
    expect(within(screen.getByRole('row', { name: 'Logo' })).getByRole('button', { name: 'Hide 2 selected layers' })).toBeTruthy();
  });

  it('warns when the active layer is filtered out and restores it after deletion and undo', async () => {
    const user = userEvent.setup();
    renderPanel();
    const historyCount = useEditorStore.getState().history.undoStack.length;
    await user.click(screen.getByRole('button', { name: FIND_COPY.reveal }));
    const search = screen.getByRole('searchbox', { name: 'Search layers' });

    await user.type(search, 'Background');
    expect(screen.getByRole('row', { name: 'Background' })).toBeTruthy();
    expect(screen.queryByRole('row', { name: 'Logo' })).toBeNull();
    expect(screen.getByText(selectedLayersOutsideFilteredViewNotice(1).message)).toBeTruthy();
    expect(useEditorStore.getState().activeLayerId).toBe(top.id);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyCount);

    await user.click(screen.getByRole('button', { name: 'Delete layer Logo' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete Layer' });
    expect(dialog.textContent).toContain('Logo');
    await user.click(within(dialog).getByRole('button', { name: 'Delete Layer' }));
    expect(layers().map((layer) => layer.id)).toEqual([bottom.id]);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyCount + 1);

    act(() => useEditorStore.getState().undo());
    expect(layers().map((layer) => layer.id)).toEqual([bottom.id, top.id]);
    expect(screen.queryByRole('row', { name: 'Logo' })).toBeNull();
    expect(screen.getByText(selectedLayersOutsideFilteredViewNotice(1).message)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Clear Filters' }));
    expect((search as HTMLInputElement).value).toBe('');
    expect(screen.getByRole('row', { name: 'Logo' })).toBeTruthy();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyCount);
  });

  it('cancels deletion without history, then restores the confirmed layer through undo', async () => {
    const user = userEvent.setup();
    renderPanel();
    const historyCount = useEditorStore.getState().history.undoStack.length;

    await user.click(screen.getByRole('button', { name: 'Delete layer Logo' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete Layer' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(layers().map((layer) => layer.id)).toEqual([bottom.id, top.id]);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyCount);
    expect(screen.getByRole('row', { name: 'Logo' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Delete layer Logo' }));
    await user.click(within(await screen.findByRole('alertdialog', { name: 'Delete Layer' })).getByRole('button', { name: 'Delete Layer' }));
    expect(layers().map((layer) => layer.id)).toEqual([bottom.id]);
    expect(screen.queryByRole('row', { name: 'Logo' })).toBeNull();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyCount + 1);

    act(() => useEditorStore.getState().undo());
    expect(layers().map((layer) => layer.id)).toEqual([bottom.id, top.id]);
    expect(screen.getByRole('row', { name: 'Logo' })).toBeTruthy();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyCount);
  });
});
