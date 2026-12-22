// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useGlobalKeymap } from './keymap';

function makeDialogs() {
  return {
    toggleCommandPalette: vi.fn(),
    toggleShortcuts: vi.fn(),
    openNewDocument: vi.fn(),
    openNewLayer: vi.fn(),
    openExport: vi.fn(),
    quickExport: vi.fn(),
    openMergeDown: vi.fn(),
    openUngroupLayer: vi.fn(),
    openImageSize: vi.fn(),
    openCanvasSize: vi.fn(),
    copyEditorHandoffPack: vi.fn(),
  };
}

function Harness({ dialogs, onLayerKey }: { dialogs: ReturnType<typeof makeDialogs>; onLayerKey?: (key: string) => void }) {
  useGlobalKeymap(null, dialogs);

  return (
    <div>
      <div data-testid="canvas" tabIndex={-1} />
      <div role="treegrid" aria-label="Layers">
        <div
          data-testid="layer-row"
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget) return;
            if (event.key === 'ArrowDown' || event.key === 'b' && onLayerKey) {
              event.preventDefault();
              onLayerKey?.(event.key);
            }
          }}
          role="row"
          tabIndex={0}
        >
          <input aria-label="Rename layer" />
        </div>
      </div>
      <div role="listbox" aria-label="History timeline">
        <button aria-selected="true" data-history-index={0} role="option" type="button">Current history state</button>
      </div>
      <div role="listbox" aria-label="Blend modes">
        <button aria-selected="true" role="option" type="button">Normal</button>
      </div>
      <div role="dialog" aria-label="Export">
        <div data-testid="dialog-row" role="row" tabIndex={-1} />
        <div role="listbox" aria-label="History states">
          <button aria-selected="true" data-history-index={0} role="option" type="button">Review history state</button>
        </div>
      </div>
    </div>
  );
}

const initial = useEditorStore.getState();
const restore = {
  hubOpen: initial.hubOpen,
  redo: initial.redo,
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

  it('opens Export with Shift and quick exports with Alt+Shift, without leaking to Merge Down', () => {
    useEditorStore.setState({ hubOpen: false, document: { id: 'photo' } as NonNullable<ReturnType<typeof useEditorStore.getState>['document']> });
    const dialogs = makeDialogs();
    render(<Harness dialogs={dialogs} />);
    fireEvent.keyDown(screen.getByTestId('canvas'), { key: 'e', metaKey: true, shiftKey: true });
    expect(dialogs.openExport).toHaveBeenCalledOnce();
    expect(dialogs.quickExport).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByTestId('canvas'), { key: 'e', ctrlKey: true, shiftKey: true, altKey: true });
    expect(dialogs.quickExport).toHaveBeenCalledOnce();
    // macOS reports Option+E as a dead key; the physical key still triggers it.
    fireEvent.keyDown(screen.getByTestId('canvas'), { key: 'Dead', code: 'KeyE', metaKey: true, shiftKey: true, altKey: true });
    expect(dialogs.quickExport).toHaveBeenCalledTimes(2);
    expect(dialogs.openExport).toHaveBeenCalledOnce();
    expect(dialogs.openMergeDown).not.toHaveBeenCalled();
  });

  it('switches tools without moving focus away from the Layers row', () => {
    const setActiveTool = vi.fn();
    useEditorStore.setState({ hubOpen: false, setActiveTool });
    const dialogs = makeDialogs();
    render(<Harness dialogs={dialogs} />);

    const row = screen.getByTestId('layer-row');
    row.focus();
    fireEvent.keyDown(row, { key: 'b' });
    fireEvent.keyDown(row, { key: 'v' });
    fireEvent.keyDown(row, { key: 'G', shiftKey: true });

    expect(setActiveTool.mock.calls).toEqual([['brush'], ['move'], ['bucket']]);
    expect(document.activeElement).toBe(row);
  });

  it('honors a claimed Layers action and leaves text entry and dialogs alone', () => {
    const setActiveTool = vi.fn();
    const onLayerKey = vi.fn();
    useEditorStore.setState({ hubOpen: false, setActiveTool });
    const dialogs = makeDialogs();
    render(<Harness dialogs={dialogs} onLayerKey={onLayerKey} />);

    const row = screen.getByTestId('layer-row');
    fireEvent.keyDown(row, { key: 'ArrowDown' });
    fireEvent.keyDown(row, { key: 'b' });
    fireEvent.keyDown(row, { key: 'v', isComposing: true });
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Rename layer' }), { key: 'v' });
    fireEvent.keyDown(screen.getByTestId('dialog-row'), { key: 'v' });

    expect(onLayerKey.mock.calls).toEqual([['ArrowDown'], ['b']]);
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

describe('command chords inside an editor control', () => {
  it('allows document history without running the canvas shortcuts the control owns', () => {
    const undo = vi.fn();
    const redo = vi.fn();
    const setActiveTool = vi.fn();
    useEditorStore.setState({ hubOpen: false, undo, redo, setActiveTool });
    const dialogs = makeDialogs();
    render(<>
      <Harness dialogs={dialogs} />
      <div data-editor-control-shortcuts="true">
        <button type="button">Editor control</button>
        <svg><circle data-testid="point" tabIndex={0} /></svg>
      </div>
    </>);

    const button = screen.getByRole('button', { name: 'Editor control' });
    const point = screen.getByTestId('point');
    fireEvent.keyDown(button, { key: 'z', metaKey: true });
    fireEvent.keyDown(point, { key: 'Z', ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(point, { key: 'b' });
    fireEvent.keyDown(point, { key: 'k', metaKey: true });
    fireEvent.keyDown(point, { key: 'z', metaKey: true, altKey: true });

    expect(undo).toHaveBeenCalledOnce();
    expect(redo).toHaveBeenCalledOnce();
    expect(setActiveTool).not.toHaveBeenCalled();
    expect(dialogs.toggleCommandPalette).not.toHaveBeenCalled();
  });

  it('leaves text entry, modal surfaces, automation, and claimed or composing keys in control', () => {
    const undo = vi.fn();
    useEditorStore.setState({ hubOpen: false, undo });
    render(<>
      <Harness dialogs={makeDialogs()} />
      <div data-editor-control-shortcuts="true">
        <input aria-label="Numeric value" />
        <div contentEditable aria-label="Editable content" />
        <div role="dialog"><svg><circle data-testid="modal-point" tabIndex={0} /></svg></div>
        <button type="button" onKeyDown={event => event.preventDefault()}>Claims Undo</button>
        <button type="button">Composing</button>
      </div>
      <div data-automation-workspace-host="true">
        <div data-editor-control-shortcuts="true"><button type="button">Automation control</button></div>
      </div>
    </>);

    const editable = screen.getByLabelText('Editable content');
    const composing = screen.getByRole('button', { name: 'Composing' });
    // jsdom does not implement the browser's contenteditable reflection.
    Object.defineProperty(editable, 'isContentEditable', { value: true });
    for (const target of [
      screen.getByRole('textbox', { name: 'Numeric value' }),
      editable,
      screen.getByTestId('modal-point'),
      screen.getByRole('button', { name: 'Claims Undo' }),
      composing,
    ]) {
      const lookup = vi.spyOn(target, 'closest');
      fireEvent.keyDown(target, { key: 'z', metaKey: true, isComposing: target === composing });
      expect(lookup).toHaveBeenCalledWith('[data-editor-control-shortcuts]');
      lookup.mockRestore();
    }
    fireEvent.keyDown(screen.getByRole('button', { name: 'Automation control' }), { key: 'z', metaKey: true });

    expect(undo).not.toHaveBeenCalled();
  });
});

describe('command chords inside the History timeline', () => {
  it('routes editor command chords from a focused history entry and leaves bare keys to the timeline', () => {
    const undo = vi.fn();
    const redo = vi.fn();
    const setActiveTool = vi.fn();
    useEditorStore.setState({ hubOpen: false, undo, redo, setActiveTool });
    const dialogs = makeDialogs();
    render(<Harness dialogs={dialogs} />);
    const entry = screen.getByRole('option', { name: 'Current history state' });
    entry.focus();

    fireEvent.keyDown(entry, { key: 'z', metaKey: true });
    fireEvent.keyDown(entry, { key: 'Z', metaKey: true, shiftKey: true });
    fireEvent.keyDown(entry, { key: 'y', ctrlKey: true });
    fireEvent.keyDown(entry, { key: 'k', ctrlKey: true });
    fireEvent.keyDown(entry, { key: 'b' });

    expect(undo).toHaveBeenCalledOnce();
    expect(redo).toHaveBeenCalledTimes(2);
    expect(dialogs.toggleCommandPalette).toHaveBeenCalledOnce();
    expect(setActiveTool).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(entry);
  });

  it('leaves Undo with other listboxes and with history options inside dialogs', () => {
    const undo = vi.fn();
    useEditorStore.setState({ hubOpen: false, undo });
    render(<Harness dialogs={makeDialogs()} />);

    for (const name of ['Normal', 'Review history state']) {
      const option = screen.getByRole('option', { name });
      option.focus();
      fireEvent.keyDown(option, { key: 'z', ctrlKey: true });
    }

    expect(undo).not.toHaveBeenCalled();
  });
});

const settleTimers = () => new Promise<void>((resolve) => { window.setTimeout(resolve, 30); });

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

  it('clears alone and overlay mask views on Escape without leaving Zen mode, while staying behind Solo, Compare and local boundaries', async () => {
    const { createDocument } = await import('@/model/Document');
    const { createRasterLayer } = await import('@/model/Layer');
    const { useMaskViewStore } = await import('@/lib/layer/maskViewStore');
    const layer = createRasterLayer({ id: 'mask-esc', name: 'Cutout', width: 4, height: 4 });
    layer.hasMask = true;
    const document = createDocument({ name: 'MaskEsc', width: 4, height: 4, layers: [layer], activeLayerId: layer.id });
    useEditorStore.getState().setDocument(document);
    useEditorStore.setState({
      hubOpen: false,
      zenMode: true,
      effectSoloTarget: null,
      compareEffectsEnabled: false,
      compareEffectsPeek: false,
    });
    useMaskViewStore.setState({ mode: null, documentId: null, layerId: null });
    try {
      render(<Harness dialogs={makeDialogs()} />);
      const canvas = screen.getByTestId('canvas');

      // Clears 'alone' without leaving Zen mode.
      useMaskViewStore.getState().toggle(document.id, layer.id, 'alone');
      fireEvent.keyDown(canvas, { key: 'Escape' });
      await waitFor(() => expect(useMaskViewStore.getState().mode).toBeNull());
      expect(useEditorStore.getState().zenMode).toBe(true);

      // Clears 'overlay' without leaving Zen mode.
      useMaskViewStore.getState().toggle(document.id, layer.id, 'overlay');
      fireEvent.keyDown(canvas, { key: 'Escape' });
      await waitFor(() => expect(useMaskViewStore.getState().mode).toBeNull());
      expect(useEditorStore.getState().zenMode).toBe(true);

      // Stays behind Solo and Compare on successive Escape presses.
      useMaskViewStore.getState().toggle(document.id, layer.id, 'alone');
      useEditorStore.setState({
        effectSoloTarget: { documentId: document.id, layerId: layer.id, nodeId: 'node-1' },
        compareEffectsEnabled: true,
      });
      fireEvent.keyDown(canvas, { key: 'Escape' });
      expect(useEditorStore.getState().effectSoloTarget).toBeNull();
      expect(useEditorStore.getState().compareEffectsEnabled).toBe(true);
      await settleTimers();
      expect(useMaskViewStore.getState().mode).toBe('alone');

      fireEvent.keyDown(canvas, { key: 'Escape' });
      expect(useEditorStore.getState().compareEffectsEnabled).toBe(false);
      await settleTimers();
      expect(useMaskViewStore.getState().mode).toBe('alone');

      fireEvent.keyDown(canvas, { key: 'Escape' });
      await waitFor(() => expect(useMaskViewStore.getState().mode).toBeNull());
      expect(useEditorStore.getState().zenMode).toBe(true);

      // Respects local shortcut boundaries (e.g. a dialog or listbox) and already-handled Escape events.
      useMaskViewStore.getState().toggle(document.id, layer.id, 'overlay');
      fireEvent.keyDown(screen.getByTestId('dialog-row'), { key: 'Escape' });
      await settleTimers();
      expect(useMaskViewStore.getState().mode).toBe('overlay');

      const handled = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      handled.preventDefault();
      canvas.dispatchEvent(handled);
      await settleTimers();
      expect(useMaskViewStore.getState().mode).toBe('overlay');

      // A canvas gesture that cancels on Escape from its own listener keeps the key, whichever listener ran first.
      const gesture = (event: KeyboardEvent) => event.preventDefault();
      window.addEventListener('keydown', gesture);
      try {
        fireEvent.keyDown(canvas, { key: 'Escape' });
        await settleTimers();
        expect(useMaskViewStore.getState().mode).toBe('overlay');
      } finally {
        window.removeEventListener('keydown', gesture);
      }
    } finally {
      useMaskViewStore.getState().clear();
      useEditorStore.setState({
        zenMode: false,
        effectSoloTarget: null,
        compareEffectsEnabled: false,
        compareEffectsPeek: false,
      });
    }
  });
});

describe('audit shortcut bindings and modifier isolation', () => {
  it('routes Cmd+Alt+I/C, Cmd+Shift+G, Cmd+L/M/U/B/I, Cmd+[/], and Alt+[/] without modifier conflicts', async () => {
    const { createDocument } = await import('@/model/Document');
    const { createGroupLayer, createRasterLayer } = await import('@/model/Layer');
    const bottom = createRasterLayer({ id: 'bottom', name: 'Bottom', width: 4, height: 4 });
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 4, height: 4 });
    const document = createDocument({ name: 'Test', width: 4, height: 4, layers: [bottom, group], activeLayerId: group.id });
    const addEffectToActiveLayer = vi.fn();
    const groupActiveLayer = vi.fn();
    const invertSelection = vi.fn();
    const moveActiveLayer = vi.fn();
    const moveActiveLayerToBoundary = vi.fn();
    const setActiveLayer = vi.fn();
    const copyCompositeToClipboard = vi.fn(async () => undefined);
    const saved = {
      addEffectToActiveLayer: useEditorStore.getState().addEffectToActiveLayer,
      groupActiveLayer: useEditorStore.getState().groupActiveLayer,
      invertSelection: useEditorStore.getState().invertSelection,
      moveActiveLayer: useEditorStore.getState().moveActiveLayer,
      moveActiveLayerToBoundary: useEditorStore.getState().moveActiveLayerToBoundary,
      setActiveLayer: useEditorStore.getState().setActiveLayer,
    };
    useEditorStore.getState().setDocument(document);
    useEditorStore.setState({
      hubOpen: false,
      addEffectToActiveLayer,
      groupActiveLayer,
      invertSelection,
      moveActiveLayer,
      moveActiveLayerToBoundary,
      setActiveLayer,
    });
    const dialogs = makeDialogs();
    const actions = {
      previewEffectSolo: () => false,
      openFilePicker: async () => undefined,
      saveProject: async () => true,
      copyCompositeToClipboard,
      cutPixelsToClipboard: async () => undefined,
      fitToWindow: () => undefined,
      actualSize: () => undefined,
    };

    function AuditHarness() {
      useGlobalKeymap(actions, dialogs);
      return (
        <div>
          <div data-testid="audit-canvas" tabIndex={-1} />
          <input data-testid="audit-input" type="text" />
        </div>
      );
    }

    try {
      render(<AuditHarness />);
      const canvas = screen.getByTestId('audit-canvas');
      const input = screen.getByTestId('audit-input');

      fireEvent.keyDown(canvas, { key: 'c', metaKey: true, altKey: true });
      expect(dialogs.openCanvasSize).toHaveBeenCalledTimes(1);
      expect(copyCompositeToClipboard).not.toHaveBeenCalled();

      fireEvent.keyDown(canvas, { key: 'i', metaKey: true, altKey: true });
      expect(dialogs.openImageSize).toHaveBeenCalledTimes(1);

      fireEvent.keyDown(canvas, { key: 'g', metaKey: true, shiftKey: true });
      expect(dialogs.openUngroupLayer).toHaveBeenCalledTimes(1);
      expect(groupActiveLayer).not.toHaveBeenCalled();

      fireEvent.keyDown(canvas, { key: 'i', metaKey: true });
      expect(addEffectToActiveLayer).toHaveBeenCalledWith('invert-perceptual');
      expect(invertSelection).not.toHaveBeenCalled();

      fireEvent.keyDown(canvas, { key: 'l', metaKey: true });
      fireEvent.keyDown(canvas, { key: 'm', metaKey: true });
      fireEvent.keyDown(canvas, { key: 'u', metaKey: true });
      fireEvent.keyDown(canvas, { key: 'b', metaKey: true });
      fireEvent.keyDown(canvas, { key: 'u', metaKey: true, shiftKey: true });
      expect(addEffectToActiveLayer).toHaveBeenCalledWith('levels');
      expect(addEffectToActiveLayer).toHaveBeenCalledWith('curves');
      expect(addEffectToActiveLayer).toHaveBeenCalledWith('hue-saturation');
      expect(addEffectToActiveLayer).toHaveBeenCalledWith('color-balance');
      expect(addEffectToActiveLayer).toHaveBeenCalledWith('desaturate');

      fireEvent.keyDown(canvas, { key: '[', code: 'BracketLeft', metaKey: true });
      fireEvent.keyDown(canvas, { key: ']', code: 'BracketRight', metaKey: true });
      expect(moveActiveLayer).toHaveBeenCalledWith(-1);
      expect(moveActiveLayer).toHaveBeenCalledWith(1);

      fireEvent.keyDown(canvas, { key: '[', code: 'BracketLeft', metaKey: true, shiftKey: true });
      fireEvent.keyDown(canvas, { key: ']', code: 'BracketRight', metaKey: true, shiftKey: true });
      expect(moveActiveLayerToBoundary).toHaveBeenCalledWith(-1);
      expect(moveActiveLayerToBoundary).toHaveBeenCalledWith(1);

      fireEvent.keyDown(canvas, { key: '[', code: 'BracketLeft', altKey: true });
      expect(setActiveLayer).toHaveBeenCalledWith('bottom');

      // Typing in a text field must not trigger global shortcuts.
      addEffectToActiveLayer.mockClear();
      fireEvent.keyDown(input, { key: 'l', metaKey: true });
      fireEvent.keyDown(input, { key: 'b' });
      fireEvent.keyDown(input, { key: '5' });
      expect(addEffectToActiveLayer).not.toHaveBeenCalled();
    } finally {
      useEditorStore.setState(saved);
    }
  });

  it('Cmd/Ctrl+C copies the selected area when there is one, and the whole image when there is not', () => {
    const copyCompositeToClipboard = vi.fn(async () => undefined);
    const document = createBlankDocument(4, 4, 'Copy');
    useEditorStore.getState().setDocument(document);
    useEditorStore.setState({ hubOpen: false });
    const dialogs = makeDialogs();
    const actions = {
      previewEffectSolo: () => false,
      openFilePicker: async () => undefined,
      saveProject: async () => true,
      copyCompositeToClipboard,
      cutPixelsToClipboard: async () => undefined,
      fitToWindow: () => undefined,
      actualSize: () => undefined,
    };
    function CopyHarness() {
      useGlobalKeymap(actions, dialogs);
      return <div data-testid="copy-canvas" tabIndex={-1} />;
    }
    render(<CopyHarness />);
    const canvas = screen.getByTestId('copy-canvas');
    const selection = (bounds: { x: number; y: number; w: number; h: number } | null) => ({
      id: 'area', width: 4, height: 4, data: new Float32Array(16).fill(bounds ? 1 : 0), bounds, feather: 0,
    });

    fireEvent.keyDown(canvas, { key: 'c', metaKey: true });
    expect(copyCompositeToClipboard.mock.calls).toEqual([[]]);

    useEditorStore.setState({ document: { ...document, selection: selection(null) } });
    fireEvent.keyDown(canvas, { key: 'c', ctrlKey: true });
    expect(copyCompositeToClipboard.mock.calls).toEqual([[], []]);

    useEditorStore.setState({ document: { ...document, selection: selection({ x: 0, y: 0, w: 4, h: 4 }) } });
    fireEvent.keyDown(canvas, { key: 'c', metaKey: true });
    fireEvent.keyDown(canvas, { key: 'c', ctrlKey: true });
    expect(copyCompositeToClipboard.mock.calls.slice(2)).toEqual([[undefined, 'selection'], [undefined, 'selection']]);
  });

  it('Shift+1–0 sets the brush Flow from the physical digit, and only where nothing else owns the key', () => {
    useEditorStore.getState().setDocument(createBlankDocument(4, 4, 'Flow'));
    useEditorStore.setState({ hubOpen: false });
    const dialogs = makeDialogs();
    function FlowHarness() {
      useGlobalKeymap(null, dialogs);
      return <><div data-testid="flow-canvas" tabIndex={-1} /><input data-testid="flow-input" type="text" /></>;
    }
    render(<FlowHarness />);
    const canvas = screen.getByTestId('flow-canvas');
    const options = () => useEditorStore.getState().toolOptions;
    useEditorStore.getState().setActiveTool('brush');
    useEditorStore.getState().updateToolOptions({ brushFlow: 35, brushOpacity: 80 });

    // fireEvent returns false when the key was claimed.
    expect(fireEvent.keyDown(canvas, { key: '#', code: 'Digit3', shiftKey: true })).toBe(false);
    expect(options()).toMatchObject({ brushFlow: 30, brushOpacity: 80 });
    fireEvent.keyDown(canvas, { key: ')', code: 'Digit0', shiftKey: true });
    expect(options()).toMatchObject({ brushFlow: 100, brushOpacity: 80 });

    fireEvent.keyDown(screen.getByTestId('flow-input'), { key: '%', code: 'Digit5', shiftKey: true });
    fireEvent.keyDown(canvas, { key: '%', code: 'Digit5', shiftKey: true, metaKey: true });
    fireEvent.keyDown(canvas, { key: '%', code: 'Digit5', shiftKey: true, altKey: true });
    // On a Swiss keyboard Shift+1 prints "+", the next-blend-mode key.
    fireEvent.keyDown(canvas, { key: '+', code: 'Digit1', shiftKey: true });
    expect(options().brushFlow).toBe(100);

    useEditorStore.getState().setActiveTool('move');
    expect(fireEvent.keyDown(canvas, { key: '%', code: 'Digit5', shiftKey: true })).toBe(true);
    expect(options().brushFlow).toBe(100);
    expect(useEditorStore.getState().document!.layers[0]!.opacity).toBe(1);
  });
});
