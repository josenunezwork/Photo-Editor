// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearAskPhotoConversation, writeAskPhotoConversation } from '@/lib/library/askPhotoConversations';
import type { AskMessage } from './askPresentationTypes';
import { AskStepStack } from './AskStepRow';
import { ASK_STEP_COPY } from './askStepCopy';
import { askTurnKey, readAskKeepStanding, type AskKeepSightings } from './askTurnFate';
import { AskDocumentConversations } from './host/askDocumentConversations';

afterEach(cleanup);

const turn = (n: number, reply: string): AskMessage => ({ id: `ask-message-${n}`, role: 'user', text: `request ${n}`, reply, replyDrafted: true, unkept: false });
const first = turn(1, 'Warmer, +12');
const second = turn(2, 'More vivid, +30 %');
const third = turn(3, 'Sharper, 0.4');
const receipts = new Map<string, readonly string[]>([['k1', [askTurnKey(first)]], ['k23', [askTurnKey(second), askTurnKey(third)]]]);
const turnsOf = (command: string) => receipts.get(command);

describe('AskStepStack Undo and Redo', () => {
  it('draws Undo only on the newest standing kept row, and calls onUndo once', () => {
    const onUndo = vi.fn();
    render(<AskStepStack turns={[first, second, third]} keeps={readAskKeepStanding(['k1', 'k23'], [], turnsOf)} history={{ onUndo }} />);
    const undo = screen.getAllByRole('button', { name: ASK_STEP_COPY.undo });
    expect(undo).toHaveLength(1);
    expect(undo[0]!.closest('[data-ask-row-id]')!.getAttribute('data-ask-row-id')).toBe(third.id);
    fireEvent.click(undo[0]!);
    expect(onUndo).toHaveBeenCalledOnce();
  });

  it('draws no Undo while the host does not offer it, nor on a kept row whose Keep is not the top of History', () => {
    const shown = render(<AskStepStack turns={[first, second]} keeps={readAskKeepStanding(['k1', 'edit'], [], turnsOf)} history={{ onUndo: vi.fn() }} />);
    expect(screen.queryByRole('button', { name: ASK_STEP_COPY.undo })).toBeNull();
    shown.rerender(<AskStepStack turns={[first]} keeps={readAskKeepStanding(['k1'], [], turnsOf)} history={{ onUndo: vi.fn(), undoAvailable: false }} />);
    expect(screen.queryByRole('button', { name: ASK_STEP_COPY.undo })).toBeNull();
  });

  it('turns the row to Undone with Redo while its Keep waits in Redo, and to No change once Redo is cleared', () => {
    const onRedo = vi.fn();
    const sightings: AskKeepSightings = new Map();
    const shown = render(<AskStepStack turns={[first]} keeps={readAskKeepStanding([], ['k1'], turnsOf, sightings)} history={{ onUndo: vi.fn(), onRedo }} />);
    const row = () => document.querySelector(`[data-ask-row-id="${first.id}"]`)!;
    expect(row().getAttribute('data-ask-step')).toBe('undone');
    expect(row().querySelector('[data-ask-step-state]')!.textContent).toBe(ASK_STEP_COPY.state.undone);
    fireEvent.click(screen.getByRole('button', { name: ASK_STEP_COPY.redo }));
    expect(onRedo).toHaveBeenCalledOnce();
    shown.rerender(<AskStepStack turns={[first]} keeps={readAskKeepStanding(['edit'], [], turnsOf, sightings)} history={{ onUndo: vi.fn(), onRedo }} />);
    expect(row().getAttribute('data-ask-step')).toBe('no-change');
    expect(row().querySelector('[data-ask-step-state]')!.textContent).toBe(ASK_STEP_COPY.state['no-change']);
    expect(screen.queryByRole('button', { name: ASK_STEP_COPY.redo })).toBeNull();
  });

  it('offers Show in History in an older kept row once opened, not on the row that carries Undo', () => {
    render(<AskStepStack turns={[first, second]} keeps={readAskKeepStanding(['k1', 'k23'], [], turnsOf)} history={{ onUndo: vi.fn() }} />);
    const toggles = document.querySelectorAll<HTMLButtonElement>('[data-ask-step-toggle]');
    expect(document.querySelector('[data-ask-step-show-history]')).toBeNull();
    fireEvent.click(toggles[0]!);
    const show = document.querySelector('[data-ask-step-show-history]')!;
    expect(show.textContent).toBe(ASK_STEP_COPY.showInHistory);
    expect(show.closest('[data-ask-row-id]')!.getAttribute('data-ask-row-id')).toBe(first.id);
    fireEvent.click(toggles[1]!);
    expect(document.querySelector('[data-ask-step-show-history]')).toBeNull();
  });
});

describe('AskStepStack read back from storage', () => {
  it('says once that the steps are an earlier session, and marks no row with a tick', () => {
    const key = JSON.stringify(['project', 1, 'photo-earlier']);
    writeAskPhotoConversation(key, [{ id: 'ask-message-1', role: 'user', text: 'warmer', reply: 'Warmer, +12' }, { id: 'ask-message-2', role: 'user', text: 'more vivid', reply: 'More vivid, +30 %' }]);
    try {
      const restored = new AskDocumentConversations().visit('photo-earlier', key).messages;
      render(<AskStepStack turns={restored} keeps={readAskKeepStanding([], [], () => undefined)} history={{ onUndo: vi.fn() }} />);
      expect(screen.getAllByText(ASK_STEP_COPY.earlierSession)).toHaveLength(1);
      expect(document.querySelectorAll('[data-ask-step-toggle]')).toHaveLength(2);
      expect(document.querySelector('[data-ask-turn-glyph="kept"]')).toBeNull();
      expect(document.querySelector('[data-ask-step="kept"]')).toBeNull();
      expect(screen.queryByRole('button', { name: ASK_STEP_COPY.undo })).toBeNull();
    } finally {
      clearAskPhotoConversation(key);
    }
  });

  it('says nothing about an earlier session for a live thread', () => {
    render(<AskStepStack turns={[first]} keeps={readAskKeepStanding(['k1'], [], turnsOf)} />);
    expect(screen.queryByText(ASK_STEP_COPY.earlierSession)).toBeNull();
  });
});

describe('AskStepStack: a refine is the same step at another amount', () => {
  const asked: AskMessage = { id: 'ask-message-10', role: 'user', text: 'Make it brighter', via: 'picked', label: 'Brighter', reply: 'Brighter, a little', replyDrafted: true, unkept: false };
  const more: AskMessage = { id: 'ask-message-11', role: 'user', text: 'A bit more', reply: 'Brighter, a fair amount', replyDrafted: true, unkept: false };
  const later: AskMessage = { id: 'ask-message-12', role: 'user', text: 'blur the background', reply: 'Blurred', replyDrafted: true, discarded: true };
  const refined = new Map<string, readonly string[]>([['keep', [askTurnKey(asked), askTurnKey(more)]], ['first', [askTurnKey(asked)]], ['second', [askTurnKey(more)]]]);
  const of = (command: string) => refined.get(command);
  const rows = () => [...document.querySelectorAll('[data-ask-step-stack] li[data-ask-row-id]')].map(row => row.getAttribute('data-ask-row-id'));

  it('Brighter then More, kept together, is one kept row named by the amount kept, with one Undo', () => {
    render(<AskStepStack turns={[asked, more, later]} keeps={readAskKeepStanding(['keep'], [], of)} history={{ onUndo: vi.fn() }} />);
    expect(rows()).toEqual([more.id, later.id]);
    expect(document.querySelector(`[data-ask-row-id="${more.id}"] [data-ask-step-primary]`)!.textContent).toBe('Brighter, a fair amount');
    expect(screen.getAllByRole('button', { name: ASK_STEP_COPY.undo })).toHaveLength(1);
  });

  it('with the refine still the turn in progress, the step it refined draws no row of its own', () => {
    const shown = render(<AskStepStack turns={[asked]} next={more} keeps={readAskKeepStanding(['keep'], [], of)} history={{ onUndo: vi.fn() }} />);
    expect(shown.container.querySelector('[data-ask-step-stack]')).toBeNull();
  });

  it('a step whose Keep left History before its refine was kept leaves no "No change" row behind', () => {
    const sightings: AskKeepSightings = new Map();
    readAskKeepStanding([], ['first'], of, sightings);
    render(<AskStepStack turns={[asked, more, later]} keeps={readAskKeepStanding(['second'], [], of, sightings)} history={{ onUndo: vi.fn() }} />);
    expect(rows()).toEqual([more.id, later.id]);
    expect(screen.queryByText(ASK_STEP_COPY.state['no-change'])).toBeNull();
  });

  it('a step kept by its own Keep stays its own row when the refine after it was kept apart', () => {
    render(<AskStepStack turns={[asked, more, later]} keeps={readAskKeepStanding(['first', 'second'], [], of)} history={{ onUndo: vi.fn() }} />);
    expect(rows()).toEqual([asked.id, more.id, later.id]);
  });
});
