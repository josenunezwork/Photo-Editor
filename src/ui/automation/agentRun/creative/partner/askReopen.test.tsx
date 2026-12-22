// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { StoredAskKeep } from '@/lib/library/askPhotoEditMemory';
import { askAdjustmentPrint } from '@/lib/library/askPhotoEditMemory';
import { writeAskPhotoConversation, type StoredAskPhotoMessage } from '@/lib/library/askPhotoConversations';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { AskConversation, type AskConversationProps } from './AskConversation';
import { AskStepStack } from './AskStepRow';
import type { AskMessage } from './askPresentationTypes';
import { clearAskTurns, nextAskMessageId, putBackAskTurns } from './askSessionMessages';
import { ASK_STEP_COPY } from './askStepCopy';
import { AskDocumentConversations, isAskRestoredTurn, withAskRestoredKeeps } from './host/askDocumentConversations';

const KEY = JSON.stringify(['project', 1, 'photo-reopened']);
const view = creativeAssignmentViewFixtureV1();
const NONE = { standing: new Set<string>(), undone: new Set<string>() };
const ask = (n: number, text: string, reply?: string): StoredAskPhotoMessage => ({ id: `ask-message-${n}`, role: 'user', text, ...(reply ? { reply } : {}) });

beforeEach(() => { localStorage.clear(); });
afterEach(cleanup);

/** The thread as a fresh page reads it back. */
function reopen(messages: readonly StoredAskPhotoMessage[]): readonly AskMessage[] {
  writeAskPhotoConversation(KEY, messages);
  return new AskDocumentConversations().visit('photo', KEY).messages;
}
const rows = () => [...document.querySelectorAll<HTMLElement>('li[data-ask-step]')];
const words = () => rows().map(row => row.querySelector('[data-ask-step-primary]')!.textContent);
const thread = (props: Partial<AskConversationProps>) => <AskConversation view={view} {...props} />;

describe('a thread reopened on its photo', () => {
  it('is one line a step, the last request too, under a heading that claims nothing about the photo', () => {
    const messages = reopen([ask(1, 'Make it brighter', 'Brighter, a little'), ask(2, 'Add a balloon')]);
    render(thread({ messages, reply: 'Brighter, a little.' }));
    expect(words()).toEqual(['Make it brighter', 'Add a balloon']);
    expect(document.querySelector('[data-ask-turn-bubble]')).toBeNull();
    expect(document.querySelector('[data-ask-reply="true"]')).toBeNull();
    // Nothing stored says what became of either, so neither row claims an outcome ("No change" included).
    expect(document.querySelector('[data-ask-step-state]')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Earlier session' })).toBeTruthy();
    expect(document.body.textContent).not.toContain('already part of the photo');
  });

  it('draws the next request in full under the record', () => {
    const messages = reopen([ask(1, 'Make it brighter', 'Brighter')]);
    render(thread({ messages: [...messages, { id: 'ask-message-2', role: 'user', text: 'Blur it' }] }));
    expect(words()).toEqual(['Make it brighter']);
    expect(document.querySelector('[data-ask-turn-bubble]')!.textContent).toBe('Blur it');
  });

  it('shows the newest six of a long session and folds the rest into one line', () => {
    const messages = reopen(Array.from({ length: 20 }, (_, index) => ask(index + 1, `Request ${index + 1}`, 'Done')));
    render(thread({ messages }));
    expect(words()).toEqual([15, 16, 17, 18, 19, 20].map(n => `Request ${n}`));
    fireEvent.click(screen.getByRole('button', { name: ASK_STEP_COPY.older(14) }));
    expect(rows()).toHaveLength(20);
  });

  it('leaves out "A bit more" after the step it refined', () => {
    render(thread({ messages: reopen([ask(1, 'Make it brighter', 'Brighter'), ask(2, 'A bit more', 'Brighter still'), ask(3, 'A bit less', 'Brighter'), ask(4, 'Blur it', 'Blurred')]) }));
    expect(words()).toEqual(['Make it brighter', 'Blur it']);
  });

  it('names the photo while several are open', () => {
    render(thread({ messages: reopen([ask(1, 'Make it brighter', 'Brighter')]), photoName: 'Mug.jpg' }));
    expect(screen.getByRole('heading', { name: 'Earlier session on “Mug.jpg”' })).toBeTruthy();
  });

  it('does not mark another photo\'s new turn with the same id and words as an earlier session', () => {
    reopen([ask(1, 'Make it brighter', 'Brighter')]);
    expect(isAskRestoredTurn({ id: 'ask-message-1', role: 'user', text: 'Make it brighter' } as AskMessage)).toBe(false);
  });
});

describe('Kept on a reopened thread', () => {
  const node = (id: string, temperature: number): AdjustmentNode => ({ id, type: 'color-temperature', params: { temperature, tint: 0 }, enabled: true });
  const photo = (effects: readonly AdjustmentNode[]) => createDocument({ id: 'doc', name: 'Photo', width: 40, height: 30,
    layers: [{ ...createRasterLayer({ id: 'base', name: 'Photo', width: 40, height: 30 }), effects: [...effects] }] });
  const keep = (...wordings: string[]): StoredAskKeep => ({ visit: 'v', operations: [], wordings,
    effects: [{ id: 'old', type: 'color-temperature', print: askAdjustmentPrint(node('old', 0.24)) }] });
  const states = (messages: readonly AskMessage[], stored: readonly StoredAskKeep[], effects: readonly AdjustmentNode[]) => {
    render(<AskStepStack turns={messages} keeps={withAskRestoredKeeps(NONE, messages, stored, photo(effects))} />);
    return rows().map(row => row.dataset.askStep);
  };
  const two = [ask(1, 'Make it warmer', 'Warmer, +12'), ask(2, 'Blur it', 'Blurred')];

  it('says Kept, in the person\'s words, for the one step the photo still carries, with no way into a History that is gone', () => {
    expect(states(reopen(two), [keep('Make it warmer')], [node('new-id', 0.24)])).toEqual(['kept', 'earlier']);
    expect(words()[0]).toBe('Make it warmer');
    expect(rows()[0]!.querySelector('[data-ask-step-state]')!.textContent).toBe('Kept');
    expect(document.querySelector('[data-ask-turn-history]')).toBeNull();
    fireEvent.click(rows()[0]!.querySelector('[data-ask-step-toggle]')!);
    expect(document.querySelector('[data-ask-step-show-history]')).toBeNull();
  });

  it('claims nothing once the edit is off the photo or changed by hand', () => {
    expect(states(reopen(two), [keep('Make it warmer')], [])).toEqual(['earlier', 'earlier']);
    cleanup();
    expect(states(reopen(two), [keep('Make it warmer')], [node('n', 0.5)])).toEqual(['earlier', 'earlier']);
  });

  it('claims nothing where the same words were asked twice, or the Keep\'s requests were stepped back', () => {
    expect(states(reopen([...two, ask(3, 'Make it warmer', 'Warmer')]), [keep('Make it warmer')], [node('n', 0.24)])).toEqual(['earlier', 'earlier', 'earlier']);
    cleanup();
    expect(states(reopen(two), [keep('Make it warmer', 'undo that', 'Blur it')], [node('n', 0.24)])).toEqual(['earlier', 'earlier']);
  });
});

describe('reusing an earlier request', () => {
  it('takes one click on the closed row, and never opens it', () => {
    const onUseRequestAsDraft = vi.fn();
    render(thread({ messages: reopen([ask(1, 'Make it brighter', 'Brighter'), ask(2, 'Blur it', 'Blurred')]), onUseRequestAsDraft }));
    const button = screen.getByRole('button', { name: 'Ask Again: puts these words in the box: “Make it brighter”' });
    fireEvent.click(button);
    expect(onUseRequestAsDraft).toHaveBeenCalledExactlyOnceWith('ask-message-1', button);
    expect(document.querySelector('[data-ask-step-open]')).toBeNull();
    // Opened, the row says Ask Again in words: one control for one thing.
    fireEvent.click(rows()[0]!.querySelector('[data-ask-step-toggle]')!);
    expect(rows()[0]!.querySelector('[data-ask-step-reuse]')).toBeNull();
    expect(rows()[0]!.querySelector('[data-ask-turn-again]')).not.toBeNull();
  });

  it('goes to the review over unsent words, and does nothing while reuse is refused', () => {
    const messages = reopen([ask(1, 'Make it brighter', 'Brighter')]);
    const review = vi.fn(), use = vi.fn();
    const shown = render(thread({ messages, onUseRequestAsDraft: use, onReviewRequestReplacement: review }));
    fireEvent.click(document.querySelector('[data-ask-step-reuse]')!);
    expect(review).toHaveBeenCalledOnce();
    shown.rerender(thread({ messages, onUseRequestAsDraft: use, requestDraftDisabledReason: 'Finish typing first.' }));
    const refused = document.querySelector('[data-ask-step-reuse]')!;
    expect(refused.getAttribute('title')).toBe('Finish typing first.');
    fireEvent.click(refused);
    expect(use).not.toHaveBeenCalled();
  });
});

describe('Clear', () => {
  const kept: AskMessage = { id: 'ask-message-1', role: 'user', text: 'Warmer', reply: 'Warmer', replyDrafted: true, unkept: false };
  const draft: AskMessage = { id: 'ask-message-2', role: 'user', text: 'Blur it', reply: 'Blurred', replyDrafted: true, unkept: true };
  const latest: AskMessage = { id: 'ask-message-3', role: 'user', text: 'Sharper', unkept: true };

  it('names only settled turns, never the draft on the photo or the request in progress', () => {
    const onClearEarlier = vi.fn();
    render(thread({ messages: [kept, draft, latest], onClearEarlier }));
    fireEvent.click(screen.getByRole('button', { name: ASK_STEP_COPY.clearName }));
    expect(onClearEarlier).toHaveBeenCalledExactlyOnceWith([kept.id]);
    expect(clearAskTurns([kept, draft, latest], [kept.id, draft.id])).toEqual([draft, latest]);
  });

  it('puts the cleared turns back in their places beside what the thread holds now', () => {
    const settled = { ...draft, unkept: false }, note: AskMessage = { id: 'note', role: 'assistant', text: 'Kept 1 photo.' };
    expect(putBackAskTurns([kept, draft, latest], [settled, latest, note], [kept.id])).toEqual([kept, settled, latest, note]);
  });

  it('never hands a cleared turn\'s id to a new request', () => {
    expect(nextAskMessageId([latest])).toBe('ask-message-4');
  });

  it('moves focus to Undo after the press, and leaves focus alone when the line comes back later', () => {
    const onUndo = vi.fn();
    const cleared = { line: ASK_STEP_COPY.cleared, onUndo };
    const shown = render(thread({ messages: [kept, latest], onClearEarlier: vi.fn() }));
    fireEvent.click(screen.getByRole('button', { name: ASK_STEP_COPY.clearName }));
    shown.rerender(thread({ messages: [latest], onClearEarlier: vi.fn(), cleared }));
    const undo = document.querySelector<HTMLButtonElement>('[data-ask-cleared-undo]')!;
    expect(document.activeElement).toBe(undo);
    fireEvent.click(undo);
    expect(onUndo).toHaveBeenCalledOnce();
    shown.rerender(thread({ messages: [latest], cleared: null }));
    shown.rerender(thread({ messages: [latest], cleared }));
    expect(document.activeElement).toBe(document.body);
  });
});
