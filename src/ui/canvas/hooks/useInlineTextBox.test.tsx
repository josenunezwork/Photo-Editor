// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useEditorStore } from '@/state/editorStore';
import type { TextDraftSession } from '@/lib/text/textDraft';

import type { InlineTextEditState } from './interactionTypes';
import { commitInlineTextPlacement, useInlineTextBox } from './useInlineTextBox';

beforeEach(() => {
  useEditorStore.setState({ resourceBridge: null });
  useEditorStore.getState().newDocument(320, 180, 'transparent');
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function harness() {
  const editRef = { current: null as InlineTextEditState | null };
  const sessionRef = { current: null as TextDraftSession | null };
  const { result } = renderHook(() => useInlineTextBox({ editRef, sessionRef, setEdit: edit => { editRef.current = edit; } }));
  return { result, editRef, sessionRef };
}

it('stages a bounded box without changing the document or History, then commits once', () => {
  const context = harness();
  const before = useEditorStore.getState();
  context.result.current.beginPlacement({ x: 24, y: 32, w: 120, h: 50 }, true);
  const edit = context.editRef.current!;
  expect(edit.currentText).toMatchObject({ x: 24, y: 32, boxWidth: 120, boxHeight: 50, overflow: 'clip' });
  expect(useEditorStore.getState().document).toBe(before.document);
  expect(useEditorStore.getState().history).toBe(before.history);
  context.result.current.changeLayout({ fontSize: 24, boxHeight: 100 });
  expect(useEditorStore.getState().document).toBe(before.document);
  expect(commitInlineTextPlacement(edit, { ...context.sessionRef.current!.current.currentText, content: 'A caption' })).toBe('committed');
  expect(useEditorStore.getState().history.undoStack.length).toBe(before.history.undoStack.length + 1);
  expect(useEditorStore.getState().document?.layers.find(layer => layer.text)?.text).toMatchObject({ content: 'A caption', boxWidth: 120, boxHeight: 100 });
  useEditorStore.getState().undo();
  expect(useEditorStore.getState().document).toBe(before.document);
  useEditorStore.getState().redo();
  expect(useEditorStore.getState().document?.layers.find(layer => layer.text)?.text?.content).toBe('A caption');
});

it('retains a new draft when another document replaces its exact predecessor', () => {
  const context = harness();
  context.result.current.beginPlacement({ x: 0, y: 0, w: 120, h: 50 }, true);
  const edit = context.editRef.current!;
  useEditorStore.getState().setDocument({ ...edit.expectedDocument });
  const before = useEditorStore.getState();
  expect(commitInlineTextPlacement(edit, edit.currentText)).toBe('document-stale');
  expect(useEditorStore.getState().document).toBe(before.document);
  expect(useEditorStore.getState().history).toBe(before.history);
});

it('updates a live draft immediately when the Text tool font size changes', () => {
  const context = harness();
  context.result.current.beginPlacement({ x: 0, y: 0, w: 120, h: 50 }, true);
  const before = useEditorStore.getState().document;
  useEditorStore.getState().updateToolOptions({ textFontSize: 32 });
  expect(context.editRef.current?.currentText.fontSize).toBe(32);
  expect(useEditorStore.getState().document).toBe(before);
});

it('applies Bold, Italic, Align, and Font to a live inline draft at once without writing History until Commit', () => {
  const context = harness();
  context.result.current.beginPlacement({ x: 0, y: 0, w: 160, h: 60 }, true);
  const before = useEditorStore.getState();

  useEditorStore.getState().updateToolOptions({ textBold: false });
  useEditorStore.getState().updateToolOptions({ textItalic: true });
  useEditorStore.getState().updateToolOptions({ textAlign: 'center' });
  useEditorStore.getState().updateToolOptions({ textFontFamily: 'Georgia, "Times New Roman", serif' });

  expect(context.editRef.current?.currentText).toMatchObject({
    align: 'center',
    bold: false,
    fontFamily: 'Georgia, "Times New Roman", serif',
    fontWeight: 400,
    italic: true,
  });
  expect(useEditorStore.getState().document).toBe(before.document);
  expect(useEditorStore.getState().history).toBe(before.history);

  // Calling changeLayout followed by the matching updateToolOptions (as ToolOptionsBar does) pushes only one draft frame.
  const pastBefore = context.sessionRef.current!.past.length;
  context.result.current.changeLayout({ align: 'right' });
  useEditorStore.getState().updateToolOptions({ textAlign: 'right' });
  expect(context.sessionRef.current!.past.length).toBe(pastBefore + 1);
  expect(context.editRef.current?.currentText.align).toBe('right');

  expect(commitInlineTextPlacement(context.editRef.current!, {
    ...context.sessionRef.current!.current.currentText,
    content: 'Headline',
  })).toBe('committed');
  expect(useEditorStore.getState().document?.layers.find(layer => layer.text)?.text).toMatchObject({
    align: 'right',
    bold: false,
    content: 'Headline',
    fontFamily: 'Georgia, "Times New Roman", serif',
    fontWeight: 400,
    italic: true,
  });
});

it('syncs foregroundColor changes to a live inline draft without writing History and dedupes matching changeLayout + setForegroundColor into one draft frame', () => {
  const context = harness();
  context.result.current.beginPlacement({ x: 10, y: 20, w: 160, h: 60 }, true);
  const before = useEditorStore.getState();

  // Picking a colour in the Color panel or Toolbar updates the live draft immediately.
  const pastBeforeStorePick = context.sessionRef.current!.past.length;
  useEditorStore.getState().setForegroundColor('#112233');
  expect(context.editRef.current?.currentText.color).toBe('#112233');
  expect(context.sessionRef.current!.past.length).toBe(pastBeforeStorePick + 1);
  expect(useEditorStore.getState().document).toBe(before.document);
  expect(useEditorStore.getState().history).toBe(before.history);

  // Calling changeLayout followed by setForegroundColor (as ToolOptionsBar does) pushes only one draft frame.
  const pastBeforeBarPick = context.sessionRef.current!.past.length;
  context.result.current.changeLayout({ color: '#cc2200' });
  useEditorStore.getState().setForegroundColor('#cc2200');
  expect(context.editRef.current?.currentText.color).toBe('#cc2200');
  expect(context.sessionRef.current!.past.length).toBe(pastBeforeBarPick + 1);
  expect(useEditorStore.getState().document).toBe(before.document);
  expect(useEditorStore.getState().history).toBe(before.history);

  expect(commitInlineTextPlacement(context.editRef.current!, {
    ...context.sessionRef.current!.current.currentText,
    content: 'Dark ink',
  })).toBe('committed');
  expect(useEditorStore.getState().history.undoStack.length).toBe(before.history.undoStack.length + 1);
  expect(useEditorStore.getState().document?.layers.find(layer => layer.text)?.text).toMatchObject({
    color: '#cc2200',
    content: 'Dark ink',
  });
});
