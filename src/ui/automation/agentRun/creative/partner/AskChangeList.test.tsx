// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AskChangeList, type AskChangeOpenRow } from './AskChangeList';
import { ASK_CHANGE_LIST_COPY } from './askChangeListCopy';
import { ASK_COPY, askWithdrawLabel } from './askCopy';
import { ASK_STEP_COPY } from './askStepCopy';

afterEach(cleanup);

function openRow(onWithdraw: (() => void) | null = null, id = 'clause-wall', wording = 'Make the wall cooler'): AskChangeOpenRow {
  return { id, wording, note: 'Needs your answer', onWithdraw };
}

describe('AskChangeList', () => {
  it('lists only what the draft has not done, under one heading, with no ledger of done steps and no warning surface', () => {
    const { container } = render(<AskChangeList open={[openRow()]} withdrawEnabled />);
    const open = screen.getByRole('region', { name: ASK_STEP_COPY.notDone });
    expect(open.getAttribute('data-ask-unmet-steps')).toBe('true');
    expect(within(open).getByRole('heading', { name: ASK_STEP_COPY.notDone })).not.toBeNull();
    expect(container.querySelector('[data-ask-draft-steps]')).toBeNull();
    expect(container.querySelector('[data-ask-partial-tally]')).toBeNull();
    expect(container.textContent).not.toContain(ASK_COPY.draftSteps);
    expect(container.textContent).not.toContain(ASK_COPY.remaining);
    expect(container.innerHTML).not.toMatch(/warn-surface|warn-border/u);
  });

  it('draws no second line for a part with no next step to name', () => {
    render(<AskChangeList open={[{ ...openRow(), note: '' }]} withdrawEnabled />);
    const item = within(screen.getByRole('region', { name: ASK_STEP_COPY.notDone })).getByRole('listitem');
    expect(item.querySelector('.text-\\[11px\\]')).toBeNull();
  });

  it('renders no region when nothing is open', () => {
    render(<AskChangeList open={[]} withdrawEnabled />);
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('shows the support note on screen as a second line under the wording, with no row tooltip', () => {
    render(<AskChangeList open={[openRow(vi.fn())]} withdrawEnabled />);
    const open = screen.getByRole('region', { name: ASK_STEP_COPY.notDone });
    const note = within(open).getByText('Needs your answer');
    expect(note.className).not.toContain('sr-only');
    expect(note.className).toContain('text-[11px] leading-4 text-secondary');
    expect(note.parentElement?.textContent).toBe('Make the wall coolerNeeds your answer');
    expect(within(open).getByRole('listitem').hasAttribute('title')).toBe(false);
    // The cross is always on screen, not only on hover.
    const cross = within(open).getByRole('button', { name: askWithdrawLabel('Make the wall cooler') });
    expect(cross.className).toContain('opacity-100 ');
    expect(cross.className).not.toContain('opacity-0');
  });

  it('withdraws through the same call, once, from a named cross button', () => {
    const onWithdraw = vi.fn();
    render(<AskChangeList open={[openRow(onWithdraw), openRow(null, 'clause-made', 'Keep the sky')]} withdrawEnabled />);
    const button = screen.getByRole('button', { name: askWithdrawLabel('Make the wall cooler') });
    fireEvent.focus(button);
    expect(screen.getByRole('tooltip').textContent).toBe(ASK_COPY.withdraw);
    fireEvent.blur(button);
    expect(button.textContent).toBe(ASK_COPY.withdraw);
    fireEvent.click(button);
    expect(onWithdraw).toHaveBeenCalledOnce();
    // A row with no withdraw offers no control at all.
    expect(screen.queryByRole('button', { name: askWithdrawLabel('Keep the sky') })).toBeNull();
  });

  it('disables the withdraw rather than hiding it when the runtime cannot take it now', () => {
    render(<AskChangeList open={[openRow(vi.fn())]} withdrawEnabled={false} />);
    expect((screen.getByRole('button', { name: askWithdrawLabel('Make the wall cooler') }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('leaves rows on screen at mount still and lets later rows arrive in order', () => {
    const rendered = render(<AskChangeList open={[openRow()]} withdrawEnabled />);
    for (const row of screen.getAllByRole('listitem')) expect(row.className).not.toContain('animate-slide-up-fade');
    rendered.rerender(<AskChangeList open={[openRow(), openRow(null, 'clause-sky', 'Keep the sky'), openRow(null, 'clause-door', 'Darken the door')]} withdrawEnabled />);
    const rows = screen.getAllByRole('listitem');
    expect(rows.map(row => row.className.includes('animate-slide-up-fade'))).toEqual([false, true, true]);
    expect(rows[1]!.style.animationDelay).toBe('');
    expect(rows[2]!.style.animationDelay).toBe('40ms');
  });

  it('lets an open row be clicked to put its words in the box, and says why not while it cannot', () => {
    const onAnswer = vi.fn();
    const shown = render(<AskChangeList open={[openRow()]} withdrawEnabled onAnswer={onAnswer} />);
    const row = screen.getByRole('button', { name: ASK_CHANGE_LIST_COPY.answerOpen('Make the wall cooler') });
    fireEvent.click(row);
    expect(onAnswer).toHaveBeenCalledWith('Make the wall cooler', row);
    shown.rerender(<AskChangeList open={[openRow()]} withdrawEnabled onAnswer={onAnswer} answerDisabledReason="Send or clear your words first." />);
    const refused = screen.getByRole('button', { name: ASK_CHANGE_LIST_COPY.answerOpen('Make the wall cooler') });
    expect((refused as HTMLButtonElement).disabled).toBe(true);
    expect(refused.title).toBe('Send or clear your words first.');
    expect(onAnswer).toHaveBeenCalledOnce();
  });

  it('keeps open rows as plain words where no path writes into the box', () => {
    render(<AskChangeList open={[openRow()]} withdrawEnabled />);
    expect(document.querySelector('[data-ask-change-answer]')).toBeNull();
  });
});
