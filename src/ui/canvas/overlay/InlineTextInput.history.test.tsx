// @vitest-environment jsdom

import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { openTextEditRefusesUndo, useCanvasDraftHistoryStore } from '@/lib/shell/canvasDraftHistory';
import { registerCanvasDrag } from '@/lib/shell/canvasDraftUndo';
import { applyTextDraftMutation, createTextDraftSession, type TextDraftSession } from '@/lib/text/textDraft';
import { createDocument } from '@/model/Document';
import { createTextContent } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { InlineTextEditState } from '@/ui/canvas/hooks/interactionTypes';
import { useInlineTextBox, useInlineTextHistoryPublication } from '@/ui/canvas/hooks/useInlineTextBox';
import { textPlacementCopy } from '@/ui/canvas/textEditCopy';

import { InlineTextEditor } from './InlineTextEditor';
import { InlineTextInput } from './InlineTextInput';

const live = {
  box: null as ReturnType<typeof useInlineTextBox> | null,
  edit: null as InlineTextEditState | null,
};

const showToast = vi.fn();

/** The draft wiring CanvasView mounts, over the real session, history hook and projected caret. */
function Draft({ content }: { readonly content: string }) {
  const [edit, setEditState] = useState<InlineTextEditState>(() => {
    const text = { ...createTextContent(400, 200), content, bold: false, fontWeight: 400 };
    const document = createDocument({ height: 200, name: 'Draft', width: 400 });
    return {
      baseContent: content, baseRevision: document.revision, bounds: { x: 0, y: 0, w: 160, h: 40 }, currentText: text,
      documentId: document.id, draft: content, expectedDocument: document, layerId: 'text', original: content, splices: [],
    };
  });
  const editRef = useRef<InlineTextEditState | null>(edit);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const sessionRef = useRef<TextDraftSession | null>(null);
  sessionRef.current ??= createTextDraftSession(edit.currentText, { direction: 'forward', end: content.length, start: 0 });
  const setEdit = (next: InlineTextEditState) => { editRef.current = next; setEditState(next); };
  const box = useInlineTextBox({ editRef, inputRef, sessionRef, setEdit });
  useInlineTextHistoryPublication({ edit, sessionRef, showToast, stepHistory: box.stepHistory });
  live.box = box;
  live.edit = edit;
  return <InlineTextInput
    ariaLabel="Edit text"
    inputRef={inputRef}
    onCancel={vi.fn()}
    onCommit={vi.fn()}
    onHistoryIntent={box.stepHistory}
    onInputMutation={(mutation) => {
      const applied = applyTextDraftMutation(sessionRef.current!, mutation);
      if (!applied.ok) throw new Error('typing was refused');
      sessionRef.current = applied.session;
      const { currentText, spliceCount } = applied.session.current;
      setEdit({ ...editRef.current!, currentText, draft: currentText.content, splices: applied.session.splices.slice(0, spliceCount) });
      return { ok: true };
    }}
    origin={{ x: 0, y: 0 }}
    restoreSelection={edit.restoreSelection}
    value={edit.draft}
  >
    <InlineTextEditor fallbackHeight={24} text={edit.currentText} value={edit.draft} zoom={1} />
  </InlineTextInput>;
}

const field = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Edit text' });
const caret = () => [field().selectionStart, field().selectionEnd];
const shownCaretX = () => Number.parseFloat(document.querySelector<HTMLElement>('[data-inline-text-caret]')!.style.left);

function placeCaret(offset: number) {
  field().setSelectionRange(offset, offset);
  fireEvent.select(field());
}

function type(character: string) {
  const input = field();
  const at = input.selectionStart;
  act(() => {
    input.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, data: character, inputType: 'insertText' }));
    input.setRangeText(character, at, input.selectionEnd, 'end');
    input.dispatchEvent(new InputEvent('input', { bubbles: true, data: character, inputType: 'insertText' }));
  });
}

/** Only the key arrives: after a programmatic value write the browser has no native undo step to announce. */
function press(key: string, init: KeyboardEventInit) {
  const event = createEvent.keyDown(field(), { key, ...init });
  fireEvent(field(), event);
  return event;
}

beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('undoes and redoes every typed step from the keyboard, with the caret where each edit happened', () => {
  render(<Draft content="Hello world" />);
  placeCaret(5);
  type('X');
  type('Y');
  expect(field().value).toBe('HelloXY world');

  expect(press('z', { metaKey: true }).defaultPrevented).toBe(true);
  expect([field().value, caret()]).toEqual(['HelloX world', [6, 6]]);
  press('z', { metaKey: true });
  expect([field().value, caret()]).toEqual(['Hello world', [5, 5]]);
  const middle = shownCaretX();

  press('Z', { metaKey: true, shiftKey: true });
  expect([field().value, caret()]).toEqual(['HelloX world', [6, 6]]);
  expect(shownCaretX()).toBeGreaterThan(middle);
  press('y', { ctrlKey: true });
  expect([field().value, caret()]).toEqual(['HelloXY world', [7, 7]]);
  expect(live.edit!.splices).toHaveLength(2);

  // A restored caret is applied once; typing and moving afterwards stay the person's own.
  press('z', { ctrlKey: true });
  placeCaret(0);
  type('A');
  expect([field().value, caret()]).toEqual(['AHelloX world', [1, 1]]);
});

it('undoes a style change on its own and puts the caret back where it stood', () => {
  render(<Draft content="Hello world" />);
  placeCaret(5);
  type('X');
  placeCaret(2);
  const shown = shownCaretX();
  act(() => live.box!.changeLayout({ bold: true }));
  expect(live.edit!.currentText).toMatchObject({ bold: true, fontWeight: 700 });
  placeCaret(9);

  press('z', { metaKey: true });
  expect(live.edit!.currentText).toMatchObject({ bold: false, content: 'HelloX world', fontWeight: 400 });
  expect(caret()).toEqual([2, 2]);
  expect(shownCaretX()).toBe(shown);

  press('z', { metaKey: true, shiftKey: true });
  expect(live.edit!.currentText.bold).toBe(true);
  expect(caret()).toEqual([9, 9]);
});

it('keeps an Undo with nothing left inside the draft, and leaves the caret alone', () => {
  render(<Draft content="Hello world" />);
  placeCaret(3);
  const before = useEditorStore.getState().history;
  const reachedWindow = vi.fn();
  window.addEventListener('keydown', reachedWindow);
  const event = press('z', { metaKey: true });
  window.removeEventListener('keydown', reachedWindow);
  expect(event.defaultPrevented).toBe(true);
  expect(reachedWindow).not.toHaveBeenCalled();
  expect(useEditorStore.getState().history).toBe(before);
  expect([field().value, caret()]).toEqual(['Hello world', [3, 3]]);
});

it('drops only the drag of the text box in progress, then steps the typing before it', () => {
  render(<Draft content="Hello" />);
  placeCaret(5);
  type('X');
  const x = live.edit!.currentText.x;
  let held = true;
  // What the handle does when the browser cancels its pointer.
  const release = registerCanvasDrag({
    label: () => (held ? 'Drag' : null),
    drop: () => { held = false; live.box!.changeLayout({ x }, 'move'); },
  });
  act(() => { live.box!.changeLayout({ x: x + 9 }, 'start'); live.box!.changeLayout({ x: x + 20 }, 'move'); });
  press('z', { metaKey: true });
  // The button is still down, so a drag that went on would move the text again.
  if (held) act(() => { live.box!.changeLayout({ x: x + 30 }, 'move'); });
  release();
  expect([live.edit!.currentText.x, field().value]).toEqual([x, 'HelloX']);
  press('z', { metaKey: true });
  expect(field().value).toBe('Hello');
});

it('leaves Undo to the input method while it is composing', () => {
  render(<Draft content="Hello" />);
  placeCaret(5);
  type('X');
  expect(press('z', { isComposing: true, metaKey: true }).defaultPrevented).toBe(false);
  expect(field().value).toBe('HelloX');
});

it('offers the same steps to Edit > Undo and the History panel, and takes the offer back when it closes', () => {
  const offered = () => useCanvasDraftHistoryStore.getState().draft;
  const { unmount } = render(<Draft content="Hello" />);
  const documentHistory = useEditorStore.getState().history;
  expect(offered()).toMatchObject({ stepLabel: 'Text edit', canUndo: false, canRedo: false });
  placeCaret(5);
  type('X');
  expect(offered()).toMatchObject({ canUndo: true, canRedo: false });
  act(() => offered()!.step('undo'));
  expect([field().value, caret()]).toEqual(['Hello', [5, 5]]);
  expect(offered()).toMatchObject({ canUndo: false, canRedo: true });
  act(() => offered()!.step('redo'));
  expect(field().value).toBe('HelloX');
  expect(useEditorStore.getState().history).toBe(documentHistory);
  // Every other Undo (Ask, a notice, the Adjust panel) asks this first, even with nothing of the text left to undo.
  act(() => useEditorStore.getState().setDocument(createDocument({ height: 200, name: 'Photo', width: 400 })));
  expect(openTextEditRefusesUndo()).toBe(true);
  expect(showToast.mock.calls.map(([message]) => message)).toEqual([textPlacementCopy.finishCanvasDraft]);
  unmount();
  expect(offered()).toBeNull();
  expect(openTextEditRefusesUndo()).toBe(false);
});
