// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useGlobalKeymap, type GlobalKeymapActions } from '@/lib/shell/keymap';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';
import { GeneralImageCanvasResult } from './GeneralImageCanvasResult';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY } from './generalImageCanvasResultCopy';

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

it('keeps editor shortcuts off the focused Before/After split slider', async () => {
  const workspace = document.createElement('div');
  workspace.id = 'canvas-workspace';
  document.body.append(workspace);
  const doc = createBlankDocument(200, 100, 'Product');
  const prevState = useEditorStore.getState();
  act(() => {
    useEditorStore.getState().setDocument(doc);
    useEditorStore.setState({ viewport: { zoom: 2, panX: 30, panY: 40 }, hubOpen: false, activeTool: 'move' });
  });
  const undo = vi.fn();
  act(() => useEditorStore.setState({ undo }));
  const dialogs = {
    toggleCommandPalette: vi.fn(), toggleShortcuts: vi.fn(), openNewDocument: vi.fn(),
    openNewLayer: vi.fn(), openExport: vi.fn(), openMergeDown: vi.fn(), copyEditorHandoffPack: vi.fn(),
  };
  const actions: GlobalKeymapActions = {
    previewEffectSolo: () => false, openFilePicker: async () => undefined, saveProject: async () => true,
    copyCompositeToClipboard: async () => undefined, cutPixelsToClipboard: async () => undefined,
    fitToWindow: () => undefined, actualSize: () => undefined,
  };
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: vi.fn(() => 'blob:result') });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: vi.fn() });

  function Harness() {
    useGlobalKeymap(actions, dialogs);
    return <TooltipProvider><GeneralImageCanvasResult candidateId="c1" pixels={{ width: 2, height: 1, rgbaBase64: 'AAAA/wAAAP8=' }}
      documentId={doc.id} keepLabel="Keep" busy={false} onKeep={vi.fn()} onDiscard={vi.fn()} onTryAgain={vi.fn()} /></TooltipProvider>;
  }

  try {
    render(<Harness />);
    // The divider is always there, resting on the photo's left edge: there is no Compare to open first.
    const slider = await screen.findByRole('slider', { name: COPY.slider });
    slider.focus();
    const before = useEditorStore.getState();
    const undoCount = before.history.undoStack.length;
    const zoom = before.viewport.zoom;
    const opacity = before.document!.layers[0]!.opacity;

    fireEvent.keyDown(slider, { key: '5' });

    const after = useEditorStore.getState();
    expect(after.history.undoStack.length).toBe(undoCount);
    expect(after.document!.layers[0]!.opacity).toBe(opacity);
    expect(after.viewport.zoom).toBe(zoom);

    fireEvent.keyDown(slider, { key: 'z', metaKey: true });
    expect(undo).not.toHaveBeenCalled();
  } finally {
    act(() => useEditorStore.setState(prevState, true));
  }
});
