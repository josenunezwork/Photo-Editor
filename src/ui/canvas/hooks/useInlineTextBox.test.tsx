// @vitest-environment jsdom
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useEditorStore } from '@/state/editorStore';
import { InlineTextInput } from '@/ui/canvas/overlay/InlineTextInput';
import { applyTextDraftMutation, createTextDraftSession, undoTextDraft, updateTextDraftLayout, type TextDraftSession } from '@/lib/text/textDraft';
import { createTextContent } from '@/model/Layer';
import { textStepOfKey } from '@/lib/text/textSteps';
import { textStylePatchToToolOptions } from '@/lib/text/textToolStyle';
import { judgeTextInkInSample } from '@/lib/text/textInk';
import { TEXT_STYLE_PRESETS } from '@/lib/text/textStylePresets';
import * as fontPresence from '@/lib/text/fontPresence';

import {
  TYPED_WORDS_PAUSE_MS,
  readStoredInlineTextDrafts,
  resetInlineTextDraftScheduler,
  whenInlineTextDraftStoreSettled,
} from './inlineTextDraftStore';
import type { InlineTextEditState } from './interactionTypes';
import { commitInlineTextPlacement, rebasedInlineText, useInlineTextBox, useInlineTextFocus, useInlineTextHistoryPublication, useInlineTextStylePublication, useSettledInlineText } from './useInlineTextBox';

beforeEach(() => {
  useEditorStore.setState({ resourceBridge: null });
  useEditorStore.getState().newDocument(320, 180, 'transparent');
});
afterEach(() => { cleanup(); document.body.replaceChildren(); vi.restoreAllMocks(); });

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

it('keeps new words when the photo changed while they were typed, with one Undo, and never puts them on another photo', () => {
  const context = harness();
  context.result.current.beginPlacement({ x: 0, y: 0, w: 120, h: 50 }, true);
  const edit = context.editRef.current!;
  useEditorStore.getState().addTextLayer({ content: 'Landed meanwhile' });
  const before = useEditorStore.getState();
  expect(commitInlineTextPlacement(edit, { ...edit.currentText, content: 'My words' })).toBe('committed');
  expect(useEditorStore.getState().document!.layers.flatMap(layer => layer.text?.content ?? [])).toEqual(expect.arrayContaining(['Landed meanwhile', 'My words']));
  useEditorStore.getState().undo();
  expect(useEditorStore.getState().document).toBe(before.document);

  useEditorStore.getState().newDocument(320, 180, 'transparent');
  const other = useEditorStore.getState().document;
  expect(commitInlineTextPlacement(edit, { ...edit.currentText, content: 'My words' })).toBe('document-stale');
  expect(useEditorStore.getState().document).toBe(other);
});

it('carries an open edit of a text layer past other changes, but not past a change to that text, and goes on as new text once the layer is gone', () => {
  useEditorStore.getState().addTextLayer({ content: 'Sale' });
  const document = useEditorStore.getState().document!;
  const layer = document.layers.find(candidate => candidate.text)!;
  const edit: InlineTextEditState = { bounds: { x: 0, y: 0, w: 1, h: 1 }, baseContent: 'Sale', baseRevision: document.revision, baseText: layer.text!,
    currentText: { ...layer.text!, content: 'Sale today' }, documentId: document.id, expectedDocument: document, draft: 'Sale today', layerId: layer.id, original: 'Sale', splices: [] };
  expect(rebasedInlineText(edit, document)).toBe(edit);
  useEditorStore.getState().addTextLayer({ content: 'Other' });
  const later = useEditorStore.getState().document!;
  const carried = rebasedInlineText(edit, later);
  expect(carried.expectedDocument).toBe(later);
  expect(carried).toMatchObject({ baseRevision: later.revision, layerId: layer.id });
  const changedText = { ...edit, baseText: { ...layer.text! } };
  expect(rebasedInlineText(changedText, later)).toBe(changedText);

  const without = rebasedInlineText(edit, { ...later, layers: later.layers.filter(candidate => candidate.id !== layer.id) });
  expect(without.newLayer?.text?.content).toBe('Sale today');
  expect(commitInlineTextPlacement(without, without.currentText)).toBe('committed');

  const editRef = { current: edit as InlineTextEditState | null };
  const opened = createTextDraftSession(layer.text!, { start: 4, end: 4, direction: 'forward' });
  const typed = applyTextDraftMutation(opened, { afterValue: 'Sale today', inputType: 'insertText', isComposing: false,
    selectionAfter: { start: 10, end: 10, direction: 'none' }, selectionBefore: { start: 4, end: 4, direction: 'none' }, splice: { start: 4, end: 4, insert: ' today' } });
  const sessionRef = { current: (typed.ok ? typed.session : null) as TextDraftSession | null };
  const { result } = renderHook(() => useSettledInlineText({ composingRef: { current: false }, editRef, sessionRef, setEdit: next => { editRef.current = next; },
    toastRef: { current: vi.fn() }, visibilityTargetRef: { current: {} } }));
  const settled = result.current({ ...later, layers: [] });
  expect(settled?.newLayer).toBeDefined();
  expect(settled?.initialSelection).toMatchObject({ start: 10, end: 10 });
  expect(sessionRef.current?.current.currentText.content).toBe('Sale today');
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
  let now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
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
  now += 1000;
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

it('sends keys pressed on a non-text control to the open draft, never to tool shortcuts or document Undo', () => {
  const host = document.createElement('div');
  host.innerHTML = '<textarea data-inline-text-input="true"></textarea><button type="button">Bold</button><input aria-label="Font size" />';
  document.body.append(host);
  const draft = host.querySelector('textarea')!;
  const bold = host.querySelector('button')!;
  const size = host.querySelector('input')!;
  const inputRef = { current: draft as HTMLTextAreaElement | null };
  const onHistoryIntent = vi.fn();
  // Stands in for the window keymap, which listens in the bubble phase.
  const globalKeys = vi.fn();
  window.addEventListener('keydown', globalKeys);
  useEditorStore.setState({ hubOpen: false });
  const before = useEditorStore.getState();
  try {
    const { rerender, result } = renderHook(({ active }) => useInlineTextFocus({ active, inputRef, onHistoryIntent }), { initialProps: { active: true } });

    bold.focus();
    fireEvent.keyDown(bold, { key: 'b' });
    expect(globalKeys).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(draft);

    bold.focus();
    const undoPress = fireEvent.keyDown(bold, { key: 'z', metaKey: true });
    expect(undoPress).toBe(false);
    expect(onHistoryIntent).toHaveBeenCalledExactlyOnceWith('undo');
    expect(document.activeElement).toBe(draft);
    bold.focus();
    fireEvent.keyDown(bold, { key: 'z', ctrlKey: true, shiftKey: true });
    expect(onHistoryIntent).toHaveBeenLastCalledWith('redo');
    expect(globalKeys).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history).toBe(before.history);

    // A field with its own typing keeps its keys and its focus.
    size.focus();
    fireEvent.keyDown(size, { key: '4' });
    expect(globalKeys).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(size);

    // After an options-bar choice, a popover handing focus back to its trigger is redirected once.
    result.current();
    expect(document.activeElement).toBe(draft);
    bold.focus();
    expect(document.activeElement).toBe(draft);
    // A deliberate later click on a control is not overridden.
    result.current();
    fireEvent.pointerDown(bold);
    bold.focus();
    expect(document.activeElement).toBe(bold);

    // Space keeps activating a focused button.
    fireEvent.keyDown(bold, { key: ' ' });
    expect(globalKeys).toHaveBeenCalledTimes(2);

    rerender({ active: false });
    bold.focus();
    fireEvent.keyDown(bold, { key: 'b' });
    expect(globalKeys).toHaveBeenCalledTimes(3);
    expect(document.activeElement).toBe(bold);
  } finally {
    window.removeEventListener('keydown', globalKeys);
    host.remove();
  }
});

describe('box resize drags', () => {
  function typeInto(context: ReturnType<typeof harness>, insert: string) {
    const session = context.sessionRef.current!;
    const value = session.current.currentText.content;
    const result = applyTextDraftMutation(session, {
      afterValue: value + insert, inputType: 'insertText', isComposing: false,
      selectionAfter: { start: value.length + insert.length, end: value.length + insert.length, direction: 'none' },
      selectionBefore: { start: value.length, end: value.length, direction: 'none' },
      splice: { start: value.length, end: value.length, insert },
    });
    if (!result.ok) throw new Error('typing was refused');
    context.sessionRef.current = result.session;
  }

  it('records one draft Undo step for a whole resize drag and keeps the typing before it', () => {
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const context = harness();
    context.result.current.beginPlacement({ x: 10, y: 10, w: 100, h: 40 }, true);
    typeInto(context, 'Hello');
    const typed = context.sessionRef.current!.current.currentText.content;
    const typedPast = context.sessionRef.current!.past.length;
    for (let step = 1; step <= 120; step += 1) {
      now += 16;
      context.result.current.changeLayout({ boxWidth: 100 + step, boxHeight: 40 + Math.floor(step / 4) });
    }
    const session = context.sessionRef.current!;
    expect(session.current.currentText).toMatchObject({ boxWidth: 220, boxHeight: 70 });
    expect(context.editRef.current?.currentText).toBe(session.current.currentText);
    expect(session.past).toHaveLength(typedPast + 1);
    const undone = undoTextDraft(session);
    expect(undone.current.currentText).toMatchObject({ content: typed, boxWidth: 100, boxHeight: 40 });
    expect(undoTextDraft(undone).current.currentText.content).toBe(typed.slice(0, -'Hello'.length));
  });

  it('starts a new step after a pause, a style change, or an Undo', () => {
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const context = harness();
    context.result.current.beginPlacement({ x: 10, y: 10, w: 100, h: 40 }, true);
    const pastAt = () => context.sessionRef.current!.past.length;
    context.result.current.changeLayout({ boxWidth: 110 });
    now += 16; context.result.current.changeLayout({ boxWidth: 120 });
    expect(pastAt()).toBe(1);
    now += 1000; context.result.current.changeLayout({ boxWidth: 130 });
    expect(pastAt()).toBe(2);
    now += 16; context.result.current.changeLayout({ fontSize: 30 });
    now += 16; context.result.current.changeLayout({ boxWidth: 140 });
    expect(pastAt()).toBe(4);
    context.sessionRef.current = undoTextDraft(context.sessionRef.current!);
    now += 16; context.result.current.changeLayout({ boxWidth: 150 });
    expect(pastAt()).toBe(4);
    expect(undoTextDraft(context.sessionRef.current!).current.currentText).toMatchObject({ boxWidth: 130, fontSize: 30 });
  });

  it('records one step for a scrubbed size, one for a dragged color, and one for each Bold press', () => {
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const context = harness();
    context.result.current.beginPlacement({ x: 10, y: 10, w: 0, h: 0 }, false);
    const past = () => context.sessionRef.current!.past.length;
    for (let size = 50; size < 90; size += 1) { now += 16; context.result.current.changeLayout({ fontSize: size }); }
    expect(past()).toBe(1);
    for (const color of ['#112233', '#223344', '#334455']) { now += 16; context.result.current.changeLayout({ color }); }
    expect(past()).toBe(2);
    const { bold } = context.sessionRef.current!.current.currentText;
    now += 16; context.result.current.changeLayout({ bold: !bold });
    now += 16; context.result.current.changeLayout({ bold });
    expect(past()).toBe(4);
  });

  it('moves an open edit as one draft step, commits it with the text in one History entry, and undoes both together', () => {
    const context = harness();
    context.result.current.beginPlacement({ x: 10, y: 10, w: 0, h: 0 }, false);
    typeInto(context, 'Sale');
    context.result.current.changeLayout({ x: 30, y: 10 }, 'start');
    context.result.current.changeLayout({ x: 60, y: 44 }, 'move');
    expect(context.sessionRef.current!.past).toHaveLength(2);
    expect(commitInlineTextPlacement(context.editRef.current!, context.sessionRef.current!.current.currentText)).toBe('committed');
    const layer = useEditorStore.getState().document!.layers.find(candidate => candidate.text)!;
    expect(layer.text).toMatchObject({ x: 60, y: 44 });
    const placed = useEditorStore.getState();
    const commit = (x: number) => placed.commitTextSplices(layer.id, {
      baseContent: layer.text!.content, baseRevision: placed.document!.revision, documentId: placed.document!.id,
      expectedDocument: placed.document!, finalContent: layer.text!.content, layout: { ...layer.text!, x }, splices: [],
    });
    expect(commit(60)).toBe('unchanged');
    expect(commit(90)).toBe('committed');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(placed.history.undoStack.length + 1);
    expect(useEditorStore.getState().document!.layers.find(candidate => candidate.text)!.text).toMatchObject({ x: 90, y: 44 });
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers.find(candidate => candidate.text)!.text!.x).toBe(60);
  });
});

it('turns Bold and Italic on and off from the keyboard, in the draft and in the options for new text', () => {
  const context = harness();
  context.result.current.beginPlacement({ x: 10, y: 10, w: 0, h: 0 }, false);
  const { bold, italic } = context.editRef.current!.currentText;
  function Input() {
    return <InlineTextInput ariaLabel="Edit" inputRef={{ current: null }} onEscape={() => undefined} onCommit={() => undefined}
      onInputMutation={() => ({ ok: true })} onToggleStyle={context.result.current.toggleStyle} origin={{ x: 0, y: 0 }} value="Sale">{null}</InlineTextInput>;
  }
  render(<Input />);
  const input = screen.getByRole('textbox', { name: 'Edit' });
  expect(fireEvent.keyDown(input, { key: 'b', metaKey: true })).toBe(false);
  expect(fireEvent.keyDown(input, { key: 'i', ctrlKey: true })).toBe(false);
  expect(context.editRef.current!.currentText).toMatchObject({ bold: !bold, fontWeight: bold ? 400 : 700, italic: !italic });
  expect(useEditorStore.getState().toolOptions).toMatchObject({ textBold: !bold, textItalic: !italic });
  expect(context.sessionRef.current!.past).toHaveLength(2);
  expect(fireEvent.keyDown(input, { key: 'b' })).toBe(true);
  fireEvent.keyDown(input, { key: 'b', metaKey: true });
  fireEvent.keyDown(input, { key: 'i', metaKey: true });
  expect(context.editRef.current!.currentText).toMatchObject({ bold, italic });
});

describe('styling the selected letters', () => {
  function selectionHarness(content: string) {
    const editRef = { current: null as InlineTextEditState | null };
    const sessionRef = { current: null as TextDraftSession | null };
    const input = document.createElement('textarea');
    document.body.append(input);
    const inputRef = { current: input as HTMLTextAreaElement | null };
    const { result } = renderHook(() => useInlineTextBox({ editRef, inputRef, sessionRef, setEdit: edit => { editRef.current = edit; } }));
    useEditorStore.setState({ toolOptions: { ...useEditorStore.getState().toolOptions, textBold: false, textItalic: false } });
    result.current.beginPlacement({ x: 10, y: 10, w: 0, h: 0 }, false);
    const worded = { ...editRef.current!.currentText, content };
    editRef.current = { ...editRef.current!, currentText: worded, draft: content };
    sessionRef.current = createTextDraftSession(worded, { start: 0, end: content.length, direction: 'forward' });
    input.value = content;
    const text = () => editRef.current!.currentText;
    return { editRef, input, result, sessionRef, text };
  }

  it('gives Bold, size and color to the selected letters only, one draft step each, and Undo brings the selection back', () => {
    const { input, result, sessionRef, text } = selectionHarness('Big sale');
    const { fontSize, color } = text();
    input.setSelectionRange(0, 3);
    result.current.toggleStyle('bold');
    result.current.changeLayout({ fontSize: 90 });
    useEditorStore.getState().setForegroundColor('#cc2211');
    expect(text()).toMatchObject({ bold: false, color, fontSize, fontWeight: 400 });
    expect(text().runs).toEqual([{ start: 0, end: 3, style: { bold: true, color: '#cc2211', fontSize: 90, fontWeight: 700 } }]);
    expect(sessionRef.current!.past).toHaveLength(3);
    input.setSelectionRange(5, 5);
    const undone = undoTextDraft(sessionRef.current!);
    expect(undone.current.selection).toMatchObject({ start: 0, end: 3 });
    expect(undone.current.currentText.runs?.[0]?.style.color).toBeUndefined();
  });

  it('steps large and small letters side by side from the keyboard, back again exactly, and leaves the arrows to a bare caret', () => {
    const { input, result, sessionRef, text } = selectionHarness('Big sale');
    result.current.changeLayout({ fontSize: 100 });
    input.setSelectionRange(0, 3);
    result.current.changeLayout({ fontSize: 400 });
    const before = text();
    const press = (key: string, code: string, keys: Partial<KeyboardEvent>, selected = true) => {
      const step = textStepOfKey({ altKey: false, code, ctrlKey: false, key, metaKey: false, shiftKey: false, ...keys }, selected);
      if (step) result.current.stepText(step);
      return step !== null;
    };
    input.setSelectionRange(0, 8);
    press('>', 'Period', { metaKey: true, shiftKey: true });
    expect(text()).toMatchObject({ fontSize: 102, runs: [{ start: 0, end: 3, style: { fontSize: 408 } }] });
    press('<', 'Comma', { metaKey: true, shiftKey: true });
    expect(text()).toEqual(before);
    // Letters that differ leave the size for new text alone; a held key is one Undo step.
    expect(useEditorStore.getState().toolOptions.textFontSize).not.toBe(102);
    expect(sessionRef.current!.past).toHaveLength(3);
    input.setSelectionRange(4, 8);
    press('ArrowRight', 'ArrowRight', { altKey: true });
    expect(text().runs).toEqual([{ start: 0, end: 3, style: { fontSize: 400 } }, { start: 4, end: 8, style: { letterSpacing: 2 } }]);
    expect(press('ArrowRight', 'ArrowRight', { altKey: true }, false)).toBe(false);
    expect(press('ArrowRight', 'ArrowRight', { altKey: true, shiftKey: true })).toBe(false);
  });

  it('turns a half-bold selection all bold first, and with only a caret styles every letter', () => {
    const { input, result, text } = selectionHarness('Big sale');
    input.setSelectionRange(0, 3);
    result.current.toggleStyle('bold');
    input.setSelectionRange(0, 6);
    result.current.toggleStyle('bold');
    expect(text().runs).toEqual([{ start: 0, end: 6, style: { bold: true, fontWeight: 700 } }]);
    input.setSelectionRange(2, 2);
    result.current.toggleStyle('bold');
    expect(text()).toMatchObject({ bold: true, fontWeight: 700 });
    expect(text().runs).toBeUndefined();
    result.current.toggleStyle('bold');
    expect(text()).toMatchObject({ bold: false, fontWeight: 400 });
  });

  it('keeps global defaults untouched when keyboard shortcuts or Type Style presets style only selected letters', () => {
    const { input, result, text } = selectionHarness('Big sale');
    const hero = TEXT_STYLE_PRESETS.find(({ id }) => id === 'text-hero')!;
    const beforeOptions = { ...useEditorStore.getState().toolOptions };
    useEditorStore.setState({ foregroundColor: '#123456' });
    input.setSelectionRange(0, 3);
    result.current.toggleStyle('bold');
    result.current.toggleStyle('italic');
    result.current.stepText({ field: 'fontSize', steps: 1 });
    result.current.stepText({ field: 'letterSpacing', steps: 1 });
    result.current.actions.wearInlineTextStyle(hero, { width: 1000, height: 1000 });
    expect(text().runs).toHaveLength(1);
    expect(useEditorStore.getState().foregroundColor).toBe('#123456');
    expect(useEditorStore.getState().toolOptions).toMatchObject({
      textBold: beforeOptions.textBold,
      textItalic: beforeOptions.textItalic,
      textFontFamily: beforeOptions.textFontFamily,
      textFontSize: beforeOptions.textFontSize,
      textLetterSpacing: beforeOptions.textLetterSpacing,
    });
  });

  it('keeps box and alignment changes on the whole text while letters are selected', () => {
    const { input, result, text } = selectionHarness('Big sale');
    input.setSelectionRange(0, 3);
    result.current.changeLayout({ align: 'right', boxWidth: 80, italic: true });
    expect(text()).toMatchObject({ align: 'right', boxWidth: 80, italic: false, runs: [{ start: 0, end: 3, style: { italic: true } }] });
  });

  it('places new text with its styled letters, and commits later ones with the typing as one Undo step', () => {
    const { editRef, input, result, sessionRef, text } = selectionHarness('Big sale');
    input.setSelectionRange(0, 3);
    result.current.changeLayout({ color: '#cc2200' });
    expect(commitInlineTextPlacement(editRef.current!, sessionRef.current!.current.currentText)).toBe('committed');
    const placed = useEditorStore.getState();
    const layer = placed.document!.layers.find(candidate => candidate.text)!;
    expect(layer.text!.runs).toEqual(text().runs);

    const live = () => useEditorStore.getState().document!.layers.find(candidate => candidate.id === layer.id)!.text!;
    const commit = (runs: typeof layer.text | null, content: string) => {
      const { document: current } = useEditorStore.getState();
      return useEditorStore.getState().commitTextSplices(layer.id, {
        baseContent: 'Big sale', baseRevision: current!.revision, documentId: current!.id, expectedDocument: current!,
        finalContent: content, runs: runs?.runs ?? null, splices: content === 'Big sale' ? [] : [{ start: 8, end: 8, insert: '!' }],
      });
    };
    expect(commit({ ...layer.text!, runs: [{ start: 4, end: 9, style: { fontSize: 60 } }] }, 'Big sale!')).toBe('committed');
    expect(live()).toMatchObject({ content: 'Big sale!', runs: [{ start: 4, end: 9, style: { fontSize: 60 } }] });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(placed.history.undoStack.length + 1);
    useEditorStore.getState().undo();
    expect(live()).toBe(layer.text);
    expect(commit(null, 'Big sale')).toBe('committed');
    expect(live().runs).toBeUndefined();
  });

  it('publishes which letters are selected as the selection moves', () => {
    const { editRef, input } = selectionHarness('Big sale');
    const publish = vi.fn();
    input.setSelectionRange(0, 3);
    const inputRef = { current: input as HTMLTextAreaElement | null };
    const { rerender } = renderHook(({ edit }) => useInlineTextStylePublication({ edit, inputRef, publish }), { initialProps: { edit: editRef.current } });
    expect(publish).toHaveBeenLastCalledWith(editRef.current!.currentText, { layerId: editRef.current!.layerId, range: { start: 0, end: 3 } });
    input.setSelectionRange(4, 4);
    document.dispatchEvent(new Event('selectionchange'));
    expect(publish).toHaveBeenLastCalledWith(editRef.current!.currentText, { layerId: editRef.current!.layerId, range: null });
    rerender({ edit: null });
    expect(publish).toHaveBeenLastCalledWith(null);
  });
});

describe('the color new text starts with', () => {
  const page = (value: number) => vi.fn((_document: unknown, rect: { w: number; h: number }) => ({ data: new Uint8Array(rect.w * rect.h * 4).fill(value).map((v, i) => (i % 4 === 3 ? 255 : v)) }));
  const place = (readUnder: ReturnType<typeof page>, bounded = false) => {
    const editRef = { current: null as InlineTextEditState | null };
    const sessionRef = { current: null as TextDraftSession | null };
    const { result } = renderHook(() => useInlineTextBox({ editRef, sessionRef, readUnder, setEdit: edit => { editRef.current = edit; } }));
    result.current.beginPlacement({ x: 300, y: 170, w: 900, h: 900 }, bounded);
    return editRef.current!.currentText.color;
  };
  beforeEach(() => { useEditorStore.setState({ foregroundColor: '#000000', recentColors: [] }); });

  it('is dark on a light photo and light on a dark one, and leaves the Foreground color alone', () => {
    expect(place(page(250))).toBe('#000000');
    expect(place(page(12), true)).toBe('#ffffff');
    expect(useEditorStore.getState().foregroundColor).toBe('#000000');
  });

  it('comes with a shadow in a style whose words would fall on both a dark and a light part', () => {
    const hero = TEXT_STYLE_PRESETS.find(({ id }) => id === 'text-hero')!;
    const { toolOptions } = useEditorStore.getState();
    useEditorStore.getState().newDocument(1500, 1000, 'transparent');
    useEditorStore.getState().updateToolOptions({ ...textStylePatchToToolOptions(hero.patch), textContent: 'Summer sale' });
    useEditorStore.setState({ foregroundColor: hero.patch.color });
    const shades = new Set<number>();
    for (let edge = 700; edge <= 1000; edge += 25) {
      const editRef = { current: null as InlineTextEditState | null };
      const readUnder = (_: unknown, { x, w, h }: { x: number; w: number; h: number }) => ({ data: new Uint8Array(w * h * 4).map((_v, i) => (i % 4 === 3 ? 255 : x + (i >> 2) % w < edge ? 20 : 240)) });
      const { result } = renderHook(() => useInlineTextBox({ editRef, sessionRef: { current: null }, readUnder: readUnder as never, setEdit: edit => { editRef.current = edit; } }));
      result.current.beginPlacement({ x: 500, y: 400, w: 0, h: 0 }, false);
      shades.add(editRef.current!.readable?.strength ?? 0);
    }
    useEditorStore.setState({ toolOptions });
    expect(Math.min(...shades)).toBeGreaterThan(0);
  });

  it('asks only for pixels inside the photo, even at its corner', () => {
    const read = page(250);
    place(read);
    for (const [, rect] of read.mock.calls as unknown as [unknown, { x: number; y: number; w: number; h: number }][]) {
      expect(rect.x + rect.w).toBeLessThanOrEqual(320);
      expect(rect.y + rect.h).toBeLessThanOrEqual(180);
    }
  });

  it('is the color the person chose, readable or not, including the default picked by hand', () => {
    const read = page(250);
    useEditorStore.getState().setForegroundColor('#ffee00');
    expect(place(read)).toBe('#ffee00');
    useEditorStore.getState().setForegroundColor('#000000');
    expect(place(read)).toBe('#000000');
    expect(read).not.toHaveBeenCalled();
  });

  it('keeps the default when the photo cannot be read', () => {
    expect(place(vi.fn(() => { throw new Error('The display was reset.'); }) as never)).toBe('#000000');
  });

  it('opens immediately, judges full patches on a 24 MP sample, and reuses the cached sample at the same revision', async () => {
    const read = page(12);
    const width = 512, height = 341;
    const data = new Uint8Array(width * height * 4).map((_v, i) => (i % 4 === 3 ? 255 : 12));
    // A single bright speck at the first patch corner must not trigger a veil when full patches are sampled.
    data[0] = 255; data[1] = 255; data[2] = 255;
    const sample = { width, height, data };
    expect(judgeTextInkInSample(sample, 6000, 4000, { x: 0, y: 0, w: 2000, h: 400 }, '#ffffff', '#000000')?.veil.light).toBe(0);

    const captureCompositeSampleAsync = vi.fn(async () => sample);
    const prevBridge = useEditorStore.getState().resourceBridge;
    useEditorStore.setState({ resourceBridge: { captureCompositeSampleAsync } as never });
    const editRef = { current: null as InlineTextEditState | null };
    const sessionRef = { current: null as TextDraftSession | null };
    try {
      const { result } = renderHook(() => useInlineTextBox({ editRef, sessionRef, readUnder: read, setEdit: edit => { editRef.current = edit; } }));
      result.current.beginPlacement({ x: 40, y: 40, w: 120, h: 60 }, true);
      expect(read).not.toHaveBeenCalled();
      expect(captureCompositeSampleAsync).toHaveBeenCalledTimes(1);
      expect(captureCompositeSampleAsync).toHaveBeenCalledWith(512);
      await Promise.resolve();
      await Promise.resolve();
      expect(editRef.current!.currentText.color).toBe('#ffffff');
      // A second click at the same revision uses the cached sample synchronously without flickering or re-sampling.
      result.current.beginPlacement({ x: 80, y: 80, w: 120, h: 60 }, true);
      expect(editRef.current!.currentText.color).toBe('#ffffff');
      expect(captureCompositeSampleAsync).toHaveBeenCalledTimes(1);
    } finally {
      useEditorStore.setState({ resourceBridge: prevBridge });
    }
  });
});

it('wraps a typed line where it would pass the photo\'s edge, and leaves a box a person pulled alone', () => {
  const words = 'words '.repeat(5);
  const draft = (text: Partial<ReturnType<typeof createTextContent>>) => {
    const from = { ...createTextContent(400, 400), content: '', fontSize: 10, x: 100, ...text };
    const next = applyTextDraftMutation({ ...createTextDraftSession(from, { direction: 'none', end: 0, start: 0 }), edges: { left: 10, top: 10, right: 200, bottom: 390 } },
      { afterValue: words, inputType: 'insertText', isComposing: false, selectionBefore: { direction: 'none', end: 0, start: 0 }, selectionAfter: { direction: 'none', end: words.length, start: words.length }, splice: { end: 0, insert: words, start: 0 } });
    return next.ok ? next.session : null;
  };
  const typed = (text: Partial<ReturnType<typeof createTextContent>>) => draft(text)?.current.currentText;
  expect(typed({})).toMatchObject({ boxWidth: 100, x: 100 });
  expect(typed({ align: 'justify' })).toMatchObject({ boxWidth: 100, x: 100 });
  expect(typed({ align: 'center', x: 90 })).toMatchObject({ boxWidth: 160, x: 10 });
  expect(typed({ boxWidth: 390 })).toMatchObject({ boxWidth: 390, x: 100 });
  // Too close to the edge for a paragraph, the line steps back from it.
  expect(typed({ x: 190 })).toMatchObject({ x: 20 });
  // One more line at the foot of the photo moves the words up; a drawn box stays where it is.
  expect(typed({ y: 385 })!.y).toBeLessThan(385);
  expect(typed({ y: 385, boxWidth: 90, boxHeight: 10 })).toMatchObject({ y: 385 });
  // Set smaller, words that stepped back and moved up stand where they were begun again.
  expect(updateTextDraftLayout(draft({ fontSize: 40, x: 150, y: 360 })!, { fontSize: 2 }).current.currentText).toMatchObject({ boxWidth: undefined, x: 150, y: 360 });
});

describe('inline text crash persistence and missing-font notice', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    resetInlineTextDraftScheduler();
  });
  afterEach(() => {
    resetInlineTextDraftScheduler();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('persists live draft words while open and clears them when the edit closes', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    useEditorStore.getState().addTextLayer({ content: 'Title', position: { x: 10, y: 10 } });
    const doc = useEditorStore.getState().document!;
    const layer = doc.layers.find((candidate) => candidate.text)!;
    const base = createTextDraftSession(layer.text!, { start: 5, end: 5, direction: 'forward' });
    const mutated = applyTextDraftMutation(base, {
      afterValue: 'Title draft',
      inputType: 'insertText',
      isComposing: false,
      selectionBefore: { start: 5, end: 5, direction: 'forward' },
      selectionAfter: { start: 11, end: 11, direction: 'forward' },
      splice: { start: 5, end: 5, insert: ' draft' },
    });
    if (!mutated.ok) throw new Error('mutation failed');
    const sessionRef = { current: mutated.session as TextDraftSession | null };
    const edit: InlineTextEditState = {
      bounds: { x: 10, y: 10, w: 80, h: 30 },
      baseContent: 'Title',
      baseRevision: doc.revision,
      baseText: layer.text!,
      currentText: mutated.session.current.currentText,
      readable: null,
      documentId: doc.id,
      expectedDocument: doc,
      draft: 'Title draft',
      layerId: layer.id,
      original: 'Title',
      splices: mutated.session.splices,
    };
    const { rerender } = renderHook(
      ({ currentEdit }) => useInlineTextHistoryPublication({ edit: currentEdit, sessionRef, showToast: vi.fn(), stepHistory: vi.fn() }),
      { initialProps: { currentEdit: edit as InlineTextEditState | null } },
    );

    // Let the first dynamic import settle before advancing the debounce clock.
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(TYPED_WORDS_PAUSE_MS + 50);
    await whenInlineTextDraftStoreSettled();
    const saved = await readStoredInlineTextDrafts(Date.now());
    expect(saved).toHaveLength(1);
    expect(saved[0]!.currentText.content).toBe('Title draft');

    sessionRef.current = null;
    rerender({ currentEdit: null });
    await vi.dynamicImportSettled();
    await whenInlineTextDraftStoreSettled();
    expect(await readStoredInlineTextDrafts(Date.now())).toEqual([]);
  });

  it('announces once at the open text when its font is not on this device, and stays quiet for built-in fallbacks', async () => {
    vi.spyOn(fontPresence, 'missingFontSubstitute').mockImplementation((family) =>
      family.includes('Acme Display') ? 'sans-serif' : null);
    useEditorStore.getState().addTextLayer({ content: 'Poster', fontFamily: '"Acme Display", sans-serif', position: { x: 10, y: 10 } });
    const doc = useEditorStore.getState().document!;
    const layer = doc.layers.find((candidate) => candidate.text)!;
    const sessionRef = { current: createTextDraftSession(layer.text!, { start: 0, end: 6, direction: 'forward' }) as TextDraftSession | null };
    const showToast = vi.fn();
    const edit: InlineTextEditState = {
      bounds: { x: 10, y: 10, w: 80, h: 30 },
      baseContent: 'Poster',
      baseRevision: doc.revision,
      baseText: layer.text!,
      currentText: layer.text!,
      readable: null,
      documentId: doc.id,
      expectedDocument: doc,
      draft: 'Poster',
      layerId: layer.id,
      original: 'Poster',
      splices: [],
    };
    const { rerender } = renderHook(
      ({ currentEdit }) => useInlineTextHistoryPublication({ edit: currentEdit, sessionRef, showToast, stepHistory: vi.fn() }),
      { initialProps: { currentEdit: edit } },
    );

    await vi.waitFor(() => {
      expect(showToast).toHaveBeenCalledTimes(1);
    });
    expect(showToast).toHaveBeenLastCalledWith(
      'Acme Display is not on this device. The text is drawn in the default sans serif font.',
      'info',
      undefined,
      undefined,
      expect.objectContaining({ replaceKey: 'inline-text-missing-font' }),
    );

    // Typing more letters with the same missing font does not repeat the notice.
    rerender({ currentEdit: { ...edit, draft: 'Posters', currentText: { ...edit.currentText, content: 'Posters' } } });
    await vi.dynamicImportSettled();
    expect(showToast).toHaveBeenCalledTimes(1);

    // Built-in fallback fonts stay quiet.
    rerender({ currentEdit: { ...edit, currentText: { ...edit.currentText, fontFamily: 'Inter, system-ui, sans-serif' } } });
    await vi.dynamicImportSettled();
    expect(showToast).toHaveBeenCalledTimes(1);
  });
});
