// @vitest-environment jsdom
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { ShowNotification } from '@/lib/platform/notifications';
import { applyTextDraftMutation, createTextDraftSession, updateTextDraftLayout, type TextDraftSession } from '@/lib/text/textDraft';
import { remapImportedDocumentIds } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { inlineTextExitCopy } from '@/ui/canvas/textEditCopy';

import {
  buildStoredInlineTextDraft,
  putStoredInlineTextDraft,
  readStoredInlineTextDrafts,
  resetInlineTextDraftScheduler,
  whenInlineTextDraftStoreSettled,
} from './inlineTextDraftStore';
import type { InlineTextEditState } from './interactionTypes';
import { useInlineTextExit } from './useInlineTextExit';

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  resetInlineTextDraftScheduler();
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null, busy: false, transitioning: false });
  useEditorStore.setState({ hubOpen: false, resourceBridge: null });
  useEditorStore.getState().newDocument(320, 180, 'transparent');
  useEditorStore.getState().addTextLayer({ content: 'Sale', position: { x: 10, y: 10 } });
});
afterEach(() => { resetInlineTextDraftScheduler(); cleanup(); document.body.replaceChildren(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const textLayer = () => useEditorStore.getState().document!.layers.find(layer => layer.text)!;

function harness() {
  const canvas = document.createElement('section');
  canvas.tabIndex = -1;
  document.body.append(canvas);
  const editRef = { current: null as InlineTextEditState | null };
  const showToast = vi.fn<ShowNotification>();
  const reopen = vi.fn();
  const { result } = renderHook(() => useInlineTextExit({ containerRef: { current: canvas }, editRef, reopen, showToast }));
  const open = (): { edit: InlineTextEditState; session: TextDraftSession } => {
    const state = useEditorStore.getState();
    const text = textLayer().text!;
    return {
      edit: { bounds: { x: 10, y: 10, w: 40, h: 20 }, baseContent: text.content, baseRevision: state.document!.revision, currentText: text, documentId: state.document!.id,
        draft: text.content, expectedDocument: state.document!, layerId: textLayer().id, original: text.content, splices: [] },
      session: createTextDraftSession(text, { start: 0, end: 4, direction: 'forward' }),
    };
  };
  return { canvas, editRef, open, reopen, result, showToast, press: () => act(() => showToast.mock.lastCall![2]!.run()) };
}

it('borrows the Text tool for the edit and hands the earlier tool back, unless another was chosen meanwhile', () => {
  const { result } = harness();
  useEditorStore.getState().setActiveTool('move');
  result.current.borrowTextTool();
  expect(useEditorStore.getState().activeTool).toBe('text');
  result.current.leave();
  expect(useEditorStore.getState().activeTool).toBe('move');

  result.current.borrowTextTool();
  useEditorStore.getState().setActiveTool('brush');
  result.current.leave();
  expect(useEditorStore.getState().activeTool).toBe('brush');

  useEditorStore.getState().setActiveTool('text');
  result.current.borrowTextTool();
  result.current.leave();
  expect(useEditorStore.getState().activeTool).toBe('text');
});

it('moves the keyboard from the closing editor to the canvas and leaves any other focus alone', () => {
  const { canvas, result } = harness();
  const editor = document.createElement('div');
  editor.dataset.inlineTextEditor = 'true';
  const input = document.createElement('textarea');
  const elsewhere = document.createElement('button');
  editor.append(input);
  document.body.append(editor, elsewhere);
  input.focus();
  result.current.leave();
  expect(document.activeElement).toBe(canvas);
  elsewhere.focus();
  result.current.leave();
  expect(document.activeElement).toBe(elsewhere);
});

it('offers a cancelled edit back only when something was changed, and reopens it once', () => {
  const { open, press, reopen, result, showToast } = harness();
  const { edit, session } = open();
  result.current.offerBringBack(edit, session);
  expect(showToast).not.toHaveBeenCalled();

  const changed = updateTextDraftLayout(session, { fontSize: 30 });
  result.current.offerBringBack(edit, changed);
  expect(showToast).toHaveBeenLastCalledWith(inlineTextExitCopy.cancelled, 'info', expect.objectContaining({ label: 'Bring Back' }), undefined, expect.anything());
  const { history } = useEditorStore.getState();
  const bringBack = showToast.mock.lastCall![2]!.run;
  act(bringBack);
  const live = useEditorStore.getState().document!;
  expect(reopen).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ expectedDocument: live, baseRevision: live.revision, initialSelection: changed.current.selection }), changed);
  expect(useEditorStore.getState().history).toBe(history);
  act(bringBack);
  expect(reopen).toHaveBeenCalledOnce();

  result.current.offerBringBack(edit, changed);
  act(() => useEditorStore.getState().setTextContent(textLayer().id, { content: 'Sold' }));
  press();
  expect(reopen).toHaveBeenCalledOnce();
  expect(showToast).toHaveBeenLastCalledWith(inlineTextExitCopy.cannotBringBack, 'info');
});

it('never replaces an open draft with the cancelled one', () => {
  const { editRef, open, press, reopen, result } = harness();
  const { edit, session } = open();
  result.current.offerBringBack(edit, updateTextDraftLayout(session, { fontSize: 30 }));
  editRef.current = edit;
  press();
  expect(reopen).not.toHaveBeenCalled();
});

it('names a text layer applied empty and deletes it only on request, only while it is still empty', () => {
  const { press, result, showToast } = harness();
  const { id, name } = textLayer();
  const documentId = useEditorStore.getState().document!.id;
  result.current.noticeEmptied(documentId, id);
  expect(showToast).not.toHaveBeenCalled();

  act(() => useEditorStore.getState().setTextContent(id, { content: '' }));
  result.current.noticeEmptied(documentId, id);
  expect(showToast).toHaveBeenLastCalledWith(inlineTextExitCopy.emptied(name), 'info', expect.anything(), undefined, expect.anything());
  act(() => useEditorStore.getState().setTextContent(id, { content: 'Back' }));
  press();
  expect(textLayer().id).toBe(id);

  act(() => useEditorStore.getState().setTextContent(id, { content: '' }));
  const steps = useEditorStore.getState().history.undoStack.length;
  press();
  expect(textLayer()).toBeUndefined();
  expect(useEditorStore.getState().history.undoStack).toHaveLength(steps + 1);
  act(() => useEditorStore.getState().undo());
  expect(textLayer().id).toBe(id);
});

it('reopens saved crash-recovery typed words as a draft when a recovered photo lands, and clears them on leave', async () => {
  const beforeDoc = useEditorStore.getState().document!;
  const layer = textLayer();
  const baseSession = createTextDraftSession(layer.text!, { start: 4, end: 4, direction: 'forward' });
  const typed = applyTextDraftMutation(baseSession, {
    afterValue: 'Sale today',
    inputType: 'insertText',
    isComposing: false,
    selectionBefore: { start: 4, end: 4, direction: 'forward' },
    selectionAfter: { start: 10, end: 10, direction: 'forward' },
    splice: { start: 4, end: 4, insert: ' today' },
  });
  if (!typed.ok) throw new Error('mutation refused');
  const preCrashEdit: InlineTextEditState = {
    bounds: { x: 10, y: 10, w: 40, h: 20 },
    baseContent: 'Sale',
    baseRevision: beforeDoc.revision,
    baseText: layer.text!,
    currentText: typed.session.current.currentText,
    readable: null,
    documentId: beforeDoc.id,
    expectedDocument: beforeDoc,
    draft: 'Sale today',
    layerId: layer.id,
    original: 'Sale',
    splices: typed.session.splices,
  };
  await putStoredInlineTextDraft(buildStoredInlineTextDraft(preCrashEdit, typed.session, beforeDoc, typed.session.current.selection)!);

  // Restore installs a remapped copy of the document in a recovered tab.
  const restoredDoc = remapImportedDocumentIds(beforeDoc).document;
  useEditorStore.getState().setActiveTool('move');
  useEditorStore.getState().setDocument(restoredDoc, { dirty: true });
  const historyBefore = useEditorStore.getState().history;
  const { reopen, result } = harness();
  act(() => {
    useDocumentTabsStore.setState({
      tabs: [{ id: 'tab-recovered', title: restoredDoc.name, kind: 'document', dirty: true, memoryBytes: 0, session: null, origin: { kind: 'recovered', name: restoredDoc.name } }],
      activeTabId: 'tab-recovered',
      busy: false,
      transitioning: false,
    });
  });

  await vi.waitFor(() => {
    expect(reopen).toHaveBeenCalledTimes(1);
  });
  const [reopenedEdit, reopenedSession] = reopen.mock.calls[0] as [InlineTextEditState, TextDraftSession];
  expect(reopenedEdit.draft).toBe('Sale today');
  expect(reopenedEdit.documentId).toBe(restoredDoc.id);
  expect(reopenedSession.past).toHaveLength(1);
  // Stays a draft: History is untouched and Text tool is borrowed.
  expect(useEditorStore.getState().history).toBe(historyBefore);
  expect(useEditorStore.getState().activeTool).toBe('text');

  // Leaving (Apply or Cancel) clears the pre-crash draft record.
  act(() => result.current.leave());
  await vi.waitFor(async () => {
    await whenInlineTextDraftStoreSettled();
    expect(await readStoredInlineTextDrafts()).toEqual([]);
  });
});
