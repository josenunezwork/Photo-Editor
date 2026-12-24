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
