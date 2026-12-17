// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AskRefineRow, type AskRefineRowProps } from './AskRefineRow';
import { ASK_REFINE_ROW_COPY as COPY } from './askRefineRowCopy';

afterEach(cleanup);

function makeProps(over: Partial<AskRefineRowProps> = {}): AskRefineRowProps {
  return {
    view: { kind: 'device' },
    onSend: vi.fn(),
    onNudge: vi.fn(),
    onScope: vi.fn(),
    onTryAgain: vi.fn(),
    onRepair: vi.fn(),
    onPickSubject: vi.fn(),
    ...over,
  };
}

describe('AskRefineRow', () => {
  it('renders exactly Less, More, Only here, Try again for an unkept device draft', () => {
    render(<AskRefineRow {...makeProps()} />);
    const group = screen.getByRole('group', { name: COPY.group });
    const buttons = [...group.querySelectorAll('button')];
    expect(buttons.map(button => button.textContent)).toEqual([
      COPY.less,
      COPY.more,
      COPY.onlyHere,
      COPY.tryAgain,
    ]);
    expect(group.querySelectorAll('[data-ask-refine-paid]')).toHaveLength(0);
  });

  it('sends follow-up words on Less and More and nudges by ±0.25 only on scalable device drafts', () => {
    const onSend = vi.fn();
    const onNudge = vi.fn();
    const { rerender } = render(<AskRefineRow {...makeProps({ view: { kind: 'device', scalable: true }, onSend, onNudge })} />);

    fireEvent.click(screen.getByRole('button', { name: COPY.less }));
    expect(onSend).toHaveBeenLastCalledWith(COPY.lessText);
    expect(onNudge).toHaveBeenLastCalledWith(-0.25);

    fireEvent.click(screen.getByRole('button', { name: COPY.more }));
    expect(onSend).toHaveBeenLastCalledWith(COPY.moreText);
    expect(onNudge).toHaveBeenLastCalledWith(0.25);

    onSend.mockClear();
    onNudge.mockClear();
    rerender(<AskRefineRow {...makeProps({ view: { kind: 'device', scalable: false }, onSend, onNudge })} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.less }));
    expect(onSend).toHaveBeenCalledExactlyOnceWith(COPY.lessText);
    expect(onNudge).not.toHaveBeenCalled();
  });

  it('puts the engine doubt first in Ask’s hue and clicking it calls onRepair once', () => {
    const onRepair = vi.fn();
    const onSend = vi.fn();
    render(
      <AskRefineRow
        {...makeProps({
          view: { kind: 'engine', doubt: { note: 'rough edge on the left' } },
          onRepair,
          onSend,
        })}
      />,
    );
    const buttons = screen.getAllByRole('button');
    expect(buttons[0]?.textContent).toBe('Fix: rough edge on the left');
    expect(buttons[0]?.getAttribute('data-ask-refine-emphasis')).toBe('ask');
    expect(buttons[0]?.className).toContain('bg-ask-action');

    fireEvent.click(buttons[0]!);
    expect(onRepair).toHaveBeenCalledTimes(1);
    expect(onSend).not.toHaveBeenCalled();
  });

  it('shows the hint and sends nothing when Only here is clicked with no mark, then applies once marked', () => {
    const props = makeProps({ view: { kind: 'device', hasMark: false } });
    const { rerender } = render(<AskRefineRow {...props} />);

    fireEvent.click(screen.getByRole('button', { name: COPY.onlyHere }));
    expect(props.onScope).not.toHaveBeenCalled();
    expect(props.onSend).not.toHaveBeenCalled();
    expect(props.onTryAgain).not.toHaveBeenCalled();
    expect(props.onRepair).not.toHaveBeenCalled();
    expect(props.onNudge).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toBe(COPY.onlyHereHint);

    rerender(<AskRefineRow {...props} view={{ kind: 'device', hasMark: true }} />);
    expect(screen.queryByRole('status')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: COPY.onlyHere }));
    expect(props.onScope).toHaveBeenCalledTimes(1);
  });

  it('never renders more than six chips and routes subject-background, not-done, reason, and Try again chips', () => {
    const onSend = vi.fn();
    const onTryAgain = vi.fn();
    const onPickSubject = vi.fn();
    const { rerender } = render(
      <AskRefineRow
        {...makeProps({
          view: {
            kind: 'engine',
            doubt: { note: 'rough edge on the left' },
            notDoneParts: [{ text: 'remove the sticker' }, { text: 'add soft shadow' }],
            reasons: ['edges', 'colour', 'strong', 'subtle', 'collateral'],
          },
          onSend,
          onTryAgain,
        })}
      />,
    );
    expect(screen.getAllByRole('button')).toHaveLength(6);
    fireEvent.click(screen.getByRole('button', { name: 'Try: remove the sticker' }));
    expect(onSend).toHaveBeenLastCalledWith('remove the sticker');
    fireEvent.click(screen.getByRole('button', { name: COPY.tryAgain }));
    expect(onTryAgain).toHaveBeenCalledTimes(1);

    rerender(
      <AskRefineRow
        {...makeProps({
          view: { kind: 'device', subjectBackground: true },
          onPickSubject,
        })}
      />,
    );
    const subjectButtons = screen.getAllByRole('button');
    expect(subjectButtons[0]?.textContent).toBe(COPY.wrongSubject);
    fireEvent.click(subjectButtons[0]!);
    expect(onPickSubject).toHaveBeenCalledTimes(1);
  });

  it('marks spending chips with the Paid tag and displays a caller-owned hold notice', () => {
    render(
      <AskRefineRow
        {...makeProps({
          view: {
            kind: 'engine',
            maySpend: true,
            hasMark: false,
            doubt: { note: 'rough edge on the left' },
            reasons: ['edges'],
          },
          paidHoldNotice: <p data-test-hold="true">About $0.13 · never more than $1.50</p>,
        })}
      />,
    );

    const repairChip = screen.getByRole('button', { name: 'Fix: rough edge on the left' });
    expect(repairChip.querySelector('[data-ask-refine-paid="true"]')?.textContent).toBe(COPY.paidBadge);
    expect(repairChip.getAttribute('title')).toContain(COPY.paidTitle);

    const edgesChip = screen.getByRole('button', { name: COPY.reasons.edges.label });
    expect(edgesChip.querySelector('[data-ask-refine-paid="true"]')?.textContent).toBe(COPY.paidBadge);

    const onlyHereChip = screen.getByRole('button', { name: COPY.onlyHere });
    expect(onlyHereChip.querySelector('[data-ask-refine-paid="true"]')).toBeNull();

    expect(screen.getByText('About $0.13 · never more than $1.50')).toBeTruthy();
  });

  it('refuses clicks with aria-disabled rather than native disabled when busy or blocked', () => {
    const onSend = vi.fn();
    const onTryAgain = vi.fn();
    const { rerender } = render(
      <AskRefineRow {...makeProps({ busy: true, onSend, onTryAgain })} />,
    );
    for (const button of screen.getAllByRole('button')) {
      expect((button as HTMLButtonElement).disabled).toBe(false);
      expect(button.getAttribute('aria-disabled')).toBe('true');
    }
    fireEvent.click(screen.getByRole('button', { name: COPY.less }));
    fireEvent.click(screen.getByRole('button', { name: COPY.tryAgain }));
    expect(onSend).not.toHaveBeenCalled();
    expect(onTryAgain).not.toHaveBeenCalled();

    rerender(<AskRefineRow {...makeProps({ blockedReason: 'Spending limit reached.', onSend, onTryAgain })} />);
    expect(screen.getByText('Spending limit reached.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.more }));
    expect(onSend).not.toHaveBeenCalled();
  });
});
