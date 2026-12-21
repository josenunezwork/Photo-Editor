import { describe, expect, it } from 'vitest';

import { createTextContent } from '@/model/Layer';
import type { TextInputMutation, TextInputSelection } from '@/lib/text/textInputSplice';

import { updateTextDraftLayout, applyTextDraftMutation, beginTextDraftComposition, createTextDraftSession, finishTextDraftComposition, redoTextDraft, setTextDraftSelection, undoTextDraft } from './textDraft';

const selection = (start: number, end = start): TextInputSelection => ({ direction: start === end ? 'none' : 'forward', end, start });

function mutation(start: number, end: number, insert: string, afterValue: string, before = selection(start), after = selection(start + insert.length)): TextInputMutation {
  return { afterValue, inputType: 'insertText', isComposing: false, selectionAfter: after, selectionBefore: before, splice: { end, insert, start } };
}

describe('text draft session', () => {
  it('undoes and redoes exact styled frames without changing the document session', () => {
    const initial = { ...createTextContent(80, 40), content: 'ab', runs: [{ start: 0, end: 1, style: { bold: true } }, { start: 1, end: 2, style: { italic: true } }] };
    const created = createTextDraftSession(initial, selection(0, 2));
    const changed = applyTextDraftMutation(created, mutation(0, 2, 'ab', 'ab', selection(0, 2), selection(2)));

    expect(changed.ok).toBe(true);
    if (!changed.ok) return;
    expect(changed.session.current.currentText.runs).toEqual([{ start: 0, end: 2, style: { bold: true } }]);
    const undone = undoTextDraft(changed.session);
    expect(undone.current).toEqual(created.current);
    expect(undone.current.selection).toEqual(selection(0, 2));
    expect(redoTextDraft(undone).current).toEqual(changed.session.current);
  });

  it('groups provisional composition mutations and restores its exact checkpoint when cancelled', () => {
    const initial = { ...createTextContent(80, 40), content: 'a', runs: [{ start: 0, end: 1, style: { italic: true } }] };
    const composing = beginTextDraftComposition(createTextDraftSession(initial, selection(1)));
    const provisional = applyTextDraftMutation(composing, { ...mutation(1, 1, 'x', 'ax', selection(1), selection(2)), isComposing: true });
    expect(provisional.ok).toBe(true);
    if (!provisional.ok) return;
    const cancelled = finishTextDraftComposition({ ...provisional.session, current: { ...provisional.session.current, currentText: initial, selection: selection(1) } });
    expect(cancelled.current).toEqual(createTextDraftSession(initial, selection(1)).current);
    expect(cancelled.past).toEqual([]);
  });

  it('records a completed composition as one undo frame and truncates redo after a new edit', () => {
    const initial = { ...createTextContent(80, 40), content: 'a', runs: [{ start: 0, end: 1, style: { bold: true } }] };
    const composing = beginTextDraftComposition(createTextDraftSession(initial, selection(1)));
    const step = applyTextDraftMutation(composing, { ...mutation(1, 1, 'x', 'ax', selection(1), selection(2)), isComposing: true });
    expect(step.ok).toBe(true);
    if (!step.ok) return;
    const complete = finishTextDraftComposition(step.session);
    expect(complete.past).toHaveLength(1);
    expect(complete.current.spliceCount).toBe(1);
    const undone = undoTextDraft(complete);
    const edited = applyTextDraftMutation(undone, mutation(1, 1, 'y', 'ay', selection(1), selection(2)));
    expect(edited.ok && edited.session.future).toEqual([]);
    expect(edited.ok && edited.session.splices).toEqual([{ start: 1, end: 1, insert: 'y' }]);
  });

  it('captures a caret-only movement before undo, redo, and composition checkpoints', () => {
    const initial = { ...createTextContent(80, 40), content: 'ab' };
    const first = applyTextDraftMutation(createTextDraftSession(initial, selection(0)), mutation(0, 0, 'x', 'xab', selection(0), selection(1)));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const undone = undoTextDraft(setTextDraftSelection(first.session, selection(2)));
    expect(undone.future[0]?.selection).toEqual(selection(2));
    const redone = redoTextDraft(undone);
    expect(redone.current.selection).toEqual(selection(2));
    const composition = beginTextDraftComposition(setTextDraftSelection(redone, selection(1)));
    expect(composition.composition?.current.selection).toEqual(selection(1));
  });
});

it('undoes local box and font changes without losing the ordered content splices', () => {
  const initial = createTextDraftSession({ ...createTextContent(200, 100), content: 'Hello' }, { start: 5, end: 5, direction: 'forward' });
  const changed = updateTextDraftLayout(initial, { boxWidth: 80, boxHeight: 30, fontSize: 18 });
  expect(changed.current.currentText).toMatchObject({ boxWidth: 80, boxHeight: 30, fontSize: 18 });
  expect(undoTextDraft(changed).current).toBe(initial.current);
  expect(redoTextDraft(undoTextDraft(changed)).current).toBe(changed.current);
  expect(changed.splices).toEqual([]);
});

it('updates Bold, Italic, Align, and Font locally with fontWeight synced and skips no-op patches', () => {
  const initial = createTextDraftSession({ ...createTextContent(200, 100), content: 'Sale' }, { start: 4, end: 4, direction: 'forward' });
  const styled = updateTextDraftLayout(initial, {
    align: 'center',
    bold: false,
    fontFamily: 'Georgia, "Times New Roman", serif',
    italic: true,
  });
  expect(styled.current.currentText).toMatchObject({
    align: 'center',
    bold: false,
    fontFamily: 'Georgia, "Times New Roman", serif',
    fontWeight: 400,
    italic: true,
  });
  expect(styled.past).toHaveLength(1);
  // Repeating the same patch must not push a duplicate undo frame.
  expect(updateTextDraftLayout(styled, { bold: false, italic: true, align: 'center' })).toBe(styled);
  expect(undoTextDraft(styled).current).toBe(initial.current);
});

it('folds a continuous box resize into the frame before the drag, keeping typing history', () => {
  const created = createTextDraftSession({ ...createTextContent(200, 100), content: '', boxWidth: 100, boxHeight: 40 }, selection(0));
  const typed = applyTextDraftMutation(created, mutation(0, 0, 'Hi', 'Hi'));
  if (!typed.ok) throw new Error('typing was refused');
  let session = updateTextDraftLayout(typed.session, { boxWidth: 101 });
  for (let step = 2; step <= 150; step += 1) session = updateTextDraftLayout(session, { boxWidth: 100 + step }, { coalesce: true });
  expect(session.current.currentText.boxWidth).toBe(250);
  expect(session.past).toHaveLength(2);
  expect(undoTextDraft(session).current.currentText).toMatchObject({ content: 'Hi', boxWidth: 100 });
  expect(undoTextDraft(undoTextDraft(session)).current.currentText.content).toBe('');
});
