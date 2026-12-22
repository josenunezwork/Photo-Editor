// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { ShowNotification } from '@/lib/platform/notifications';
import { createTextDraftSession, updateTextDraftLayout, type TextDraftSession } from '@/lib/text/textDraft';
import { useEditorStore } from '@/state/editorStore';
import { inlineTextExitCopy } from '@/ui/canvas/textEditCopy';

import type { InlineTextEditState } from './interactionTypes';
import { useInlineTextExit } from './useInlineTextExit';

beforeEach(() => {
  useEditorStore.setState({ hubOpen: false, resourceBridge: null });
  useEditorStore.getState().newDocument(320, 180, 'transparent');
  useEditorStore.getState().addTextLayer({ content: 'Sale', position: { x: 10, y: 10 } });
});
afterEach(() => { cleanup(); document.body.replaceChildren(); vi.restoreAllMocks(); });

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
