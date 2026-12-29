// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { forgetFullResolutionUpgrade, registerPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { FULL_RESOLUTION_COPY } from '@/lib/image/fullResolutionCopy';
import { createBlankDocument } from '@/model/Document';
import { createAdjustmentLayer } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { beginHubKeep, HUB_KEEP_WAIT } from './agentWorkspaceLayout';
import { useGlobalKeymap } from './keymap';

const initialEditor = useEditorStore.getState();
const initialTabs = useDocumentTabsStore.getState();
const { undo, redo, setActiveTool, hubOpen, automationDocumentIsolationActive } = initialEditor;
const { busy, transitioning, automationLease, automationIsolation } = initialTabs;

beforeEach(() => {
  useEditorStore.setState({ document: createBlankDocument(8, 8, 'Photo') });
});

afterEach(() => {
  cleanup();
  window.getSelection()?.removeAllRanges();
  useEditorStore.setState({ document: initialEditor.document, undo, redo, setActiveTool, hubOpen, automationDocumentIsolationActive });
  useDocumentTabsStore.setState({ busy, transitioning, automationLease, automationIsolation });
});

it('refuses Search Commands, New, Open and Save from the hub while Ask keeps photos behind it, and says why', () => {
  const calls = { toggleCommandPalette: vi.fn(), openNewDocument: vi.fn() }, openFilePicker = vi.fn(), save = vi.fn(), showToast = vi.fn();
  function Host() {
    useGlobalKeymap({ showToast, openFilePicker, saveCurrentDocument: save, canSaveCurrentDocumentInHub: () => true } as unknown as CanvasActions, {
      ...calls, toggleShortcuts: vi.fn(), openNewLayer: vi.fn(), openExport: vi.fn(), openMergeDown: vi.fn(), copyEditorHandoffPack: vi.fn(),
    });
    return <button type="button">Hub tile</button>;
  }
  useEditorStore.setState({ hubOpen: true });
  render(<Host />);
  const tile = screen.getByRole('button', { name: 'Hub tile' });
  const end = beginHubKeep();
  try {
    for (const key of ['k', 'n', 'o', 's']) expect(fireEvent.keyDown(tile, { key, metaKey: true })).toBe(false);
    expect(showToast.mock.calls).toEqual(Array.from({ length: 4 }, () => [HUB_KEEP_WAIT, 'info']));
    for (const call of [calls.toggleCommandPalette, calls.openNewDocument, openFilePicker, save]) expect(call).not.toHaveBeenCalled();
  } finally { end(); }
  fireEvent.keyDown(tile, { key: 'k', metaKey: true });
  expect(calls.toggleCommandPalette).toHaveBeenCalledOnce();
});

it('saves, exports and searches while the cursor is in a text field, and leaves the writing keys to it', () => {
  const save = vi.fn(), openExport = vi.fn(), toggleCommandPalette = vi.fn();
  const documentUndo = vi.fn();
  useEditorStore.setState({ undo: documentUndo, hubOpen: false });
  function Host() {
    useGlobalKeymap({ saveCurrentDocument: save } as unknown as CanvasActions, {
      toggleCommandPalette, openExport, toggleShortcuts: vi.fn(), openNewDocument: vi.fn(), openNewLayer: vi.fn(), openMergeDown: vi.fn(), copyEditorHandoffPack: vi.fn(),
    });
    return <><input aria-label="Layer name" /><div data-automation-workspace-host="true"><textarea aria-label="Ask" /></div></>;
  }
  render(<Host />);
  const press = (name: string, key: string, shiftKey = false) => {
    const field = screen.getByRole('textbox', { name });
    field.focus();
    return { taken: !fireEvent.keyDown(field, { key, ctrlKey: true, shiftKey }), stays: document.activeElement === field };
  };
  for (const name of ['Layer name', 'Ask']) {
    // A name just typed is taken over by leaving its field; the cursor stays among Ask's words.
    expect(press(name, 's')).toEqual({ taken: true, stays: name === 'Ask' });
    expect(press(name, 'E', true)).toEqual({ taken: true, stays: name === 'Ask' });
    expect(press(name, 'k')).toEqual({ taken: true, stays: true });
    for (const key of ['z', 'a', 'j']) expect(press(name, key), key).toEqual({ taken: false, stays: true });
  }
  expect([save, openExport, toggleCommandPalette].map(call => call.mock.calls.length)).toEqual([2, 2, 2]);
  expect(documentUndo).not.toHaveBeenCalled();
});

it('keeps Photoshop’s key for Export As from the browser, which would close all its windows, also where it does nothing', () => {
  const runCommand = vi.fn();
  function Host({ dialog = false }: { dialog?: boolean }) {
    useGlobalKeymap(null, {
      runCommand, toggleCommandPalette: vi.fn(), toggleShortcuts: vi.fn(), openNewDocument: vi.fn(), openNewLayer: vi.fn(), openExport: vi.fn(), openMergeDown: vi.fn(), copyEditorHandoffPack: vi.fn(),
    });
    const button = <button type="button">Here</button>;
    return dialog ? <div role="dialog">{button}</div> : button;
  }
  const isTaken = () => !fireEvent.keyDown(screen.getByRole('button', { name: 'Here' }), { key: 'W', code: 'KeyW', altKey: true, ctrlKey: true, shiftKey: true });
  useEditorStore.setState({ hubOpen: false });
  const { rerender } = render(<Host dialog />);
  expect(isTaken()).toBe(true);
  rerender(<Host />);
  useEditorStore.setState({ hubOpen: true });
  expect(isTaken()).toBe(true);
  expect(runCommand).not.toHaveBeenCalled();
  useEditorStore.setState({ hubOpen: false });
  expect(isTaken()).toBe(true);
  expect(runCommand.mock.calls).toEqual([['editor.file.export-as']]);
});

it('focuses the active roving menuitem on F10 and ignores hidden or inert menu bars', () => {
  function Host({ inertBar = false }: { inertBar?: boolean }) {
    useGlobalKeymap(null, {
      toggleCommandPalette: vi.fn(), toggleShortcuts: vi.fn(), openNewDocument: vi.fn(), openNewLayer: vi.fn(), openExport: vi.fn(), openMergeDown: vi.fn(), copyEditorHandoffPack: vi.fn(),
    });
    return (
      <>
        <div ref={node => { if (node) node.toggleAttribute('inert', inertBar); }} role="menubar">
          <button role="menuitem" tabIndex={-1} type="button">File</button>
          <button role="menuitem" tabIndex={0} type="button">Edit</button>
        </div>
        <button type="button">Stage</button>
      </>
    );
  }
  useEditorStore.setState({ hubOpen: false });
  const { rerender } = render(<Host />);
  const stage = screen.getByRole('button', { name: 'Stage' });
  const edit = screen.getByRole('menuitem', { name: 'Edit' });

  // Hidden (no client rects): F10 does not preventDefault or steal focus.
  stage.focus();
  expect(fireEvent.keyDown(stage, { key: 'F10' })).toBe(true);
  expect(document.activeElement).toBe(stage);

  // Visible: F10 prefers [tabindex="0"] (Edit) over DOM-first (File).
  const rects = vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  try {
    expect(fireEvent.keyDown(stage, { key: 'F10' })).toBe(false);
    expect(document.activeElement).toBe(edit);

    // Inert menu bar: F10 does not focus or preventDefault.
    rerender(<Host inertBar />);
    stage.focus();
    expect(fireEvent.keyDown(stage, { key: 'F10' })).toBe(true);
    expect(document.activeElement).toBe(stage);
  } finally {
    rects.mockRestore();
  }
});

it('inverts an adjustment layer mask on Cmd+I, says when it has no mask, and keeps color Invert on a photo layer', () => {
  const showToast = vi.fn();
  const addEffectToActiveLayer = vi.fn();
  const setLayerMaskProperties = vi.fn();
  const baseDoc = createBlankDocument(8, 8, 'Photo');
  const photoLayer = baseDoc.layers[0]!;
  const maskedAdj = { ...createAdjustmentLayer({ effects: [], name: 'Levels', width: 8, height: 8 }), hasMask: true, maskProperties: { inverted: false } };
  const unmaskedAdj = createAdjustmentLayer({ effects: [], name: 'Curves', width: 8, height: 8 });
  const docWith = (layer: typeof photoLayer) => ({ ...baseDoc, layers: [photoLayer, ...(layer.id === photoLayer.id ? [] : [layer])], activeLayerId: layer.id });

  function Host() {
    useGlobalKeymap({ showToast } as unknown as CanvasActions, {
      toggleCommandPalette: vi.fn(), toggleShortcuts: vi.fn(), openNewDocument: vi.fn(), openNewLayer: vi.fn(), openExport: vi.fn(), openMergeDown: vi.fn(), copyEditorHandoffPack: vi.fn(),
    });
    return <button type="button">Canvas</button>;
  }

  const prevAdd = useEditorStore.getState().addEffectToActiveLayer;
  const prevMask = useEditorStore.getState().setLayerMaskProperties;
  try {
    useEditorStore.setState({ hubOpen: false, activeEditTarget: null, addEffectToActiveLayer, setLayerMaskProperties, document: docWith(maskedAdj) });
    render(<Host />);
    const canvas = screen.getByRole('button', { name: 'Canvas' });

    fireEvent.keyDown(canvas, { key: 'i', metaKey: true });
    expect(setLayerMaskProperties).toHaveBeenCalledWith(maskedAdj.id, { inverted: true });
    expect(addEffectToActiveLayer).not.toHaveBeenCalled();

    useEditorStore.setState({ document: docWith(unmaskedAdj) });
    fireEvent.keyDown(canvas, { key: 'i', metaKey: true });
    expect(showToast).toHaveBeenCalledWith('This adjustment layer has no mask to invert.', 'info');
    expect(addEffectToActiveLayer).not.toHaveBeenCalled();

    // During a full-resolution hold, admitEdit() runs first and shows the hold notice instead of the no-mask toast.
    showToast.mockClear();
    registerPendingFullResolutionUpgrade(baseDoc.id, new Promise<void>(() => undefined));
    try {
      fireEvent.keyDown(canvas, { key: 'i', metaKey: true });
      expect(showToast).toHaveBeenCalledWith(FULL_RESOLUTION_COPY.pending, 'info');
      expect(addEffectToActiveLayer).not.toHaveBeenCalled();
    } finally {
      forgetFullResolutionUpgrade(baseDoc.id);
    }

    useEditorStore.setState({ document: docWith(photoLayer) });
    fireEvent.keyDown(canvas, { key: 'i', metaKey: true });
    expect(addEffectToActiveLayer).toHaveBeenCalledWith('invert-perceptual');
  } finally {
    useEditorStore.setState({ addEffectToActiveLayer: prevAdd, setLayerMaskProperties: prevMask, activeEditTarget: null });
  }
});

it('routes menu-backed keys through runCommand so disabled keys report their menu reason, while held keys, text fields and already-satisfied keys stay quiet', () => {
  const runCommand = vi.fn();
  const showToast = vi.fn();
  useEditorStore.setState({ hubOpen: false });
  useEditorStore.getState().clearHistory();

  function Host() {
    useGlobalKeymap({ showToast } as unknown as CanvasActions, {
      runCommand, toggleCommandPalette: vi.fn(), toggleShortcuts: vi.fn(), openNewDocument: vi.fn(), openNewLayer: vi.fn(), openExport: vi.fn(), openMergeDown: vi.fn(), copyEditorHandoffPack: vi.fn(),
    });
    return <><button type="button">Canvas</button><input aria-label="Name" /></>;
  }

  render(<Host />);
  const canvas = screen.getByRole('button', { name: 'Canvas' });
  const field = screen.getByRole('textbox', { name: 'Name' });

  const routed: Array<[KeyboardEventInit, string]> = [
    [{ key: 'l', metaKey: true }, 'editor.image.levels'],
    [{ key: 'm', metaKey: true }, 'editor.image.curves'],
    [{ key: 'u', metaKey: true }, 'editor.image.hue-saturation'],
    [{ key: 'b', metaKey: true }, 'editor.image.color-balance'],
    [{ key: 'i', metaKey: true }, 'editor.image.invert'],
    [{ key: 'U', metaKey: true, shiftKey: true }, 'editor.image.desaturate'],
    [{ key: '©', code: 'KeyG', metaKey: true, altKey: true }, 'editor.layer.create-clipping-mask'],
    [{ key: 'G', metaKey: true, shiftKey: true }, 'editor.layer.ungroup-layer'],
    [{ key: 'I', metaKey: true, shiftKey: true }, 'editor.select.invert'],
    [{ key: 'D', metaKey: true, shiftKey: true }, 'editor.select.reselect'],
    [{ key: 'y' }, 'editor.view.toggle-before-after-compare'],
    [{ key: 'h', ctrlKey: true }, 'editor.view.toggle-selection-edges'],
    [{ key: '/', code: 'Slash' }, 'editor.layer.toggle-transparency-lock'],
    [{ key: 'z', metaKey: true }, 'editor.edit.undo'],
    [{ key: 'Z', metaKey: true, shiftKey: true }, 'editor.edit.redo'],
    [{ key: 'y', ctrlKey: true }, 'editor.edit.redo'],
    [{ key: '\\', code: 'Backslash' }, 'editor.layer.show-mask-overlay'],
  ];

  for (const [init, id] of routed) {
    runCommand.mockClear();
    fireEvent.keyDown(canvas, init);
    expect(runCommand.mock.calls, id).toEqual([[id]]);
  }

  // Cmd+H with nothing selected keeps macOS Hide (not prevented, no Selection Edges notice).
  runCommand.mockClear();
  expect(fireEvent.keyDown(canvas, { key: 'h', metaKey: true })).toBe(true);
  expect(runCommand).not.toHaveBeenCalled();

  // Shift+Y with a single open photo reports why Two Up cannot open yet.
  showToast.mockClear();
  fireEvent.keyDown(canvas, { key: 'Y', shiftKey: true });
  expect(showToast).toHaveBeenCalledWith('Open another photo to see two at once', 'info');

  // Already-satisfied keys (Cmd+D, Cmd+[, Cmd+], Shift+Cmd+[, Shift+Cmd+]) never invoke runCommand or toast.
  runCommand.mockClear();
  showToast.mockClear();
  for (const init of [
    { key: 'd', metaKey: true },
    { key: '[', code: 'BracketLeft', metaKey: true },
    { key: ']', code: 'BracketRight', metaKey: true },
    { key: '{', code: 'BracketLeft', metaKey: true, shiftKey: true },
    { key: '}', code: 'BracketRight', metaKey: true, shiftKey: true },
  ]) fireEvent.keyDown(canvas, init);
  expect(runCommand).not.toHaveBeenCalled();
  expect(showToast).not.toHaveBeenCalled();

  // Held keys (repeat: true) and keys inside a text field never trigger a refusal notice.
  for (const [init] of [...routed, [{ key: 'Y', shiftKey: true }, 'two-up'] as [KeyboardEventInit, string]]) {
    fireEvent.keyDown(canvas, { ...init, repeat: true });
    field.focus();
    fireEvent.keyDown(field, init);
  }
  expect(runCommand).not.toHaveBeenCalled();
  expect(showToast).not.toHaveBeenCalled();
});

it('runs a held command key once, and lets Undo go on', () => {
  const openMergeDown = vi.fn(), documentUndo = vi.fn();
  useEditorStore.setState({ undo: documentUndo, hubOpen: false });
  function Host() {
    // New callbacks on every render, as after each edit in the app.
    useGlobalKeymap(null, {
      openMergeDown, toggleCommandPalette: vi.fn(), openExport: vi.fn(), toggleShortcuts: vi.fn(), openNewDocument: vi.fn(), openNewLayer: vi.fn(), copyEditorHandoffPack: vi.fn(),
    });
    return <button type="button">Canvas</button>;
  }
  const { rerender } = render(<Host />);
  const canvas = screen.getByRole('button', { name: 'Canvas' });
  const hold = (key: string, code: string) => [false, true, true].map((repeat) => {
    const taken = !fireEvent.keyDown(canvas, { key, code, metaKey: true, repeat });
    rerender(<Host />);
    return taken;
  });
  expect(hold('e', 'KeyE')).toEqual([true, true, true]);
  expect(openMergeDown).toHaveBeenCalledTimes(1);
  hold('e', 'KeyE');
  expect(openMergeDown).toHaveBeenCalledTimes(2);
  hold('z', 'KeyZ');
  expect(documentUndo).toHaveBeenCalledTimes(3);
});

it('leaves Control with Command to the Mac', () => {
  const openMergeDown = vi.fn();
  useEditorStore.setState({ hubOpen: false });
  function Host() {
    useGlobalKeymap(null, {
      openMergeDown, toggleCommandPalette: vi.fn(), openExport: vi.fn(), toggleShortcuts: vi.fn(), openNewDocument: vi.fn(), openNewLayer: vi.fn(), copyEditorHandoffPack: vi.fn(),
    });
    return <button type="button">Canvas</button>;
  }
  render(<Host />);
  const canvas = screen.getByRole('button', { name: 'Canvas' });
  for (const [key, code] of [['e', 'KeyE'], ['f', 'KeyF'], ['m', 'KeyM']]) expect(fireEvent.keyDown(canvas, { key, code, metaKey: true, ctrlKey: true })).toBe(true);
  expect(openMergeDown).not.toHaveBeenCalled();
});
