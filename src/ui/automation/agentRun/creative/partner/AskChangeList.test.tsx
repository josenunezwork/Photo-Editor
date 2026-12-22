// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AskChangeList, type AskChangeOpenRow } from './AskChangeList';
import { ASK_CHANGE_LIST_COPY } from './askChangeListCopy';
import { ASK_COPY, askWithdrawLabel } from './askCopy';

afterEach(cleanup);

function openRow(onWithdraw: (() => void) | null = null, id = 'clause-wall', wording = 'Make the wall cooler'): AskChangeOpenRow {
  return { id, wording, note: 'Needs your answer', onWithdraw };
}

describe('AskChangeList', () => {

  it('withdraws through the same call, once, from a named cross button', () => {
    const onWithdraw = vi.fn();
    render(<AskChangeList open={[openRow(onWithdraw), openRow(null, 'clause-made', 'Keep the sky')]} withdrawEnabled />);
    const button = screen.getByRole('button', { name: askWithdrawLabel('Make the wall cooler') });
    expect(button.getAttribute('title')).toBe(ASK_COPY.withdraw);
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
});
