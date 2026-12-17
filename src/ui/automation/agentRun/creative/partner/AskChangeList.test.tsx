// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AskChangeList, type AskChangeDoneRow, type AskChangeOpenRow } from './AskChangeList';
import { ASK_CHANGE_LIST_COPY } from './askChangeListCopy';
import { ASK_COPY, askWithdrawLabel } from './askCopy';

afterEach(cleanup);

const brighter: AskChangeDoneRow = { wording: 'Make it brighter', kind: 'exposure' };
const warmer: AskChangeDoneRow = { wording: 'Make it warmer', kind: 'temperature' };
function openRow(onWithdraw: (() => void) | null = null, id = 'clause-wall', wording = 'Make the wall cooler'): AskChangeOpenRow {
  return { id, wording, note: 'Needs your answer', onWithdraw };
}

describe('AskChangeList', () => {
  it('keeps both regions, their names and data hooks, in order, with no warning surface', () => {
    const { container } = render(<AskChangeList done={[brighter]} open={[openRow()]} partial={false} withdrawEnabled />);
    const steps = screen.getByRole('region', { name: ASK_COPY.draftSteps });
    const remaining = screen.getByRole('region', { name: ASK_COPY.remaining });
    expect(steps.getAttribute('data-ask-draft-steps')).toBe('true');
    expect(remaining.getAttribute('data-ask-unmet-steps')).toBe('true');
    expect(steps.compareDocumentPosition(remaining) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(steps).getAllByRole('listitem').map(row => row.textContent)).toEqual([brighter.wording]);
    expect(container.innerHTML).not.toMatch(/warn-surface|warn-border/u);
    expect(container.querySelector('[data-ask-partial-tally]')!.getAttribute('data-done')).toBe('1');
    expect(container.querySelector('[data-ask-partial-tally]')!.getAttribute('data-total')).toBe('2');
    expect(within(steps).getByText(ASK_CHANGE_LIST_COPY.doneOfTotal(1, 2))).not.toBeNull();
  });

  it('shows each list under the same rule as before', () => {
    const one = render(<AskChangeList done={[brighter]} open={[]} partial={false} withdrawEnabled />);
    expect(screen.queryByRole('region')).toBeNull();
    one.unmount();
    render(<AskChangeList done={[brighter, warmer]} open={[]} partial={false} withdrawEnabled />);
    expect(screen.getByRole('region', { name: ASK_COPY.draftSteps })).not.toBeNull();
    expect(screen.queryByRole('region', { name: ASK_COPY.remaining })).toBeNull();
    // Only one list: the tally stays, the "n of m" count does not.
    expect(screen.queryByText(ASK_CHANGE_LIST_COPY.doneOfTotal(2, 2))).toBeNull();
  });

  it('carries each done step kind on its tick, for the per-kind glyph swap', () => {
    const { container } = render(<AskChangeList done={[brighter, warmer]} open={[]} partial={false} withdrawEnabled />);
    expect([...container.querySelectorAll('[data-ask-change-mark="done"]')].map(mark => mark.getAttribute('data-ask-change-kind')))
      .toEqual(['exposure', 'temperature']);
  });

  it('puts the support note in the row tooltip and a screen-reader span, not on screen', () => {
    render(<AskChangeList done={[]} open={[openRow()]} partial={false} withdrawEnabled />);
    const remaining = screen.getByRole('region', { name: ASK_COPY.remaining });
    const note = within(remaining).getByText('Needs your answer');
    expect(note.className).toContain('sr-only');
    expect(within(remaining).getByRole('listitem').getAttribute('title')).toBe('Needs your answer');
    expect(within(remaining).getByRole('heading', { name: ASK_COPY.remaining })).not.toBeNull();
  });

  it('heads the open list Partial Draft only when the runtime said partial', () => {
    render(<AskChangeList done={[]} open={[openRow()]} partial withdrawEnabled />);
    const remaining = screen.getByRole('region', { name: ASK_COPY.remaining });
    expect(within(remaining).getByRole('heading', { name: ASK_COPY.partial })).not.toBeNull();
  });

  it('withdraws through the same call, once, from a named cross button', () => {
    const onWithdraw = vi.fn();
    render(<AskChangeList done={[]} open={[openRow(onWithdraw), openRow(null, 'clause-made', 'Keep the sky')]} partial={false} withdrawEnabled />);
    const button = screen.getByRole('button', { name: askWithdrawLabel('Make the wall cooler') });
    expect(button.getAttribute('title')).toBe(ASK_COPY.withdraw);
    expect(button.textContent).toBe(ASK_COPY.withdraw);
    fireEvent.click(button);
    expect(onWithdraw).toHaveBeenCalledOnce();
    // A row with no withdraw offers no control at all.
    expect(screen.queryByRole('button', { name: askWithdrawLabel('Keep the sky') })).toBeNull();
  });

  it('disables the withdraw rather than hiding it when the runtime cannot take it now', () => {
    const onWithdraw = vi.fn();
    render(<AskChangeList done={[]} open={[openRow(onWithdraw)]} partial={false} withdrawEnabled={false} />);
    const button = screen.getByRole('button', { name: askWithdrawLabel('Make the wall cooler') }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it('leaves rows on screen at mount still and lets later rows arrive in order', () => {
    const rendered = render(<AskChangeList done={[brighter]} open={[openRow()]} partial={false} withdrawEnabled />);
    for (const row of screen.getAllByRole('listitem')) expect(row.className).not.toContain('animate-slide-up-fade');
    rendered.rerender(<AskChangeList done={[brighter, warmer]} open={[openRow(), openRow(null, 'clause-sky', 'Keep the sky')]} partial={false} withdrawEnabled />);
    const rows = screen.getAllByRole('listitem');
    expect(rows.map(row => row.className.includes('animate-slide-up-fade'))).toEqual([false, true, false, true]);
    expect(rows[1]!.style.animationDelay).toBe('');
    expect(rows[3]!.style.animationDelay).toBe('40ms');
  });

  it('lets an open row be clicked to put its words in the box, and says why not while it cannot', () => {
    const onAnswer = vi.fn();
    const shown = render(<AskChangeList done={[brighter]} open={[openRow()]} partial={false} withdrawEnabled onAnswer={onAnswer} />);
    const row = screen.getByRole('button', { name: ASK_CHANGE_LIST_COPY.answerOpen('Make the wall cooler') });
    fireEvent.click(row);
    expect(onAnswer).toHaveBeenCalledWith('Make the wall cooler', row);
    shown.rerender(<AskChangeList done={[brighter]} open={[openRow()]} partial={false} withdrawEnabled onAnswer={onAnswer} answerDisabledReason="Send or clear your words first." />);
    const refused = screen.getByRole('button', { name: ASK_CHANGE_LIST_COPY.answerOpen('Make the wall cooler') });
    expect((refused as HTMLButtonElement).disabled).toBe(true);
    expect(refused.title).toBe('Send or clear your words first.');
    expect(onAnswer).toHaveBeenCalledOnce();
  });

  it('keeps open rows as plain words where no path writes into the box', () => {
    render(<AskChangeList done={[brighter]} open={[openRow()]} partial={false} withdrawEnabled />);
    expect(document.querySelector('[data-ask-change-answer]')).toBeNull();
  });
});
