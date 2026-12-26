// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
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
