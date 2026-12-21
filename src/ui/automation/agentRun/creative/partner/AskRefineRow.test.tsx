// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AskRefineRow, type AskRefineRowProps } from './AskRefineRow';
import { ASK_REFINE_ROW_COPY as COPY } from './askRefineRowCopy';

afterEach(cleanup);

/** Opens the "More…" chip's list from the keyboard and returns it. */
function openMore(): HTMLElement {
  fireEvent.keyDown(screen.getByRole('button', { name: COPY.moreMenuName }), { key: 'Enter' });
  return screen.getByRole('menu', { name: COPY.moreMenuName });
}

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
  it('renders Only here, Try again and More… (holding Less and More) for an unkept device draft', () => {
    render(<AskRefineRow {...makeProps()} />);
    const group = screen.getByRole('group', { name: COPY.group });
    const buttons = [...group.querySelectorAll('button')];
    expect(buttons.map(button => button.textContent)).toEqual([
      COPY.onlyHere,
      COPY.tryAgain,
      COPY.moreMenu,
    ]);
    expect(group.querySelectorAll('[data-ask-refine-paid]')).toHaveLength(0);
    const trigger = screen.getByRole('button', { name: COPY.moreMenuName });
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    const menu = openMore();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect([...menu.querySelectorAll('[role="menuitem"]')].map(item => item.textContent)).toEqual([COPY.less, COPY.more]);
  });

  it('leaves Less and More out when the bar holds its own amount, so only Only here and Try again remain', () => {
    render(<AskRefineRow {...makeProps({ view: { kind: 'device', scalable: true, amountOnBar: true } })} />);
    const group = screen.getByRole('group', { name: COPY.group });
    expect([...group.querySelectorAll('button')].map(button => button.textContent)).toEqual([COPY.onlyHere, COPY.tryAgain]);
    expect(screen.queryByRole('button', { name: COPY.moreMenuName })).toBeNull();
  });

  it('renders nothing when the bar holds the amount and no chip is left', () => {
    const { container } = render(<AskRefineRow {...makeProps({ view: { kind: 'device', amountOnBar: true, scopable: false, retryable: false } })} />);
    expect(container.querySelector('[data-ask-refine-container]')).toBeNull();
  });

  it('sends follow-up words on Less and More and nudges by ±0.25 only on scalable device drafts', () => {
    const onSend = vi.fn();
    const onNudge = vi.fn();
    const { rerender } = render(<AskRefineRow {...makeProps({ view: { kind: 'device', scalable: true }, onSend, onNudge })} />);

    fireEvent.click(within(openMore()).getByRole('menuitem', { name: COPY.less }));
    expect(onSend).toHaveBeenLastCalledWith(COPY.lessText);
    expect(onNudge).toHaveBeenLastCalledWith(-0.25);

    fireEvent.click(within(openMore()).getByRole('menuitem', { name: COPY.more }));
    expect(onSend).toHaveBeenLastCalledWith(COPY.moreText);
    expect(onNudge).toHaveBeenLastCalledWith(0.25);

    onSend.mockClear();
    onNudge.mockClear();
    rerender(<AskRefineRow {...makeProps({ view: { kind: 'device', scalable: false }, onSend, onNudge })} />);
    fireEvent.click(within(openMore()).getByRole('menuitem', { name: COPY.less }));
    expect(onSend).toHaveBeenCalledExactlyOnceWith(COPY.lessText);
    expect(onNudge).not.toHaveBeenCalled();
  });

  it('puts the engine doubt first with an Ask edge and no fill, so Keep stays the only filled control, and clicking it calls onRepair once', () => {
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
    expect(buttons[0]?.className).toContain('border-ask ');
    expect(buttons[0]?.className).toContain('floating-material');
    expect(buttons[0]?.className).not.toMatch(/\bbg-ask-action\b/u);
    expect(buttons[0]?.className).toContain('max-w-64');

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

  it('shows at most three chips (Fix, Try again, then More…) and routes subject-background, not-done, reason, and Try again chips', () => {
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
    expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual(['Fix: rough edge on the left', COPY.onlyHere, COPY.tryAgain, COPY.moreMenu]);
    expect([...openMore().querySelectorAll('[role="menuitem"]')].map(item => item.textContent)).toEqual(['Try: remove the sticker', COPY.less, COPY.more]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Try: remove the sticker' }));
    expect(onSend).toHaveBeenLastCalledWith('remove the sticker');
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.tryAgain }));
    expect(onTryAgain).toHaveBeenCalledTimes(1);

    rerender(
      <AskRefineRow
        {...makeProps({ view: { kind: 'engine', reasons: ['edges', 'colour'] }, onSend, onTryAgain })}
      />,
    );
    expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual([COPY.onlyHere, COPY.tryAgain, COPY.moreMenu]);
    expect([...openMore().querySelectorAll('[role="menuitem"]')].map(item => item.textContent)).toEqual([
      COPY.reasons.edges.label, COPY.reasons.colour.label, COPY.less, COPY.more,
    ]);
    fireEvent.click(screen.getByRole('menuitem', { name: COPY.reasons.colour.label }));
    expect(onSend).toHaveBeenLastCalledWith(COPY.reasons.colour.text);

    rerender(
      <AskRefineRow
        {...makeProps({
          view: { kind: 'device', subjectBackground: true },
          onPickSubject,
        })}
      />,
    );
    expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual([COPY.onlyHere, COPY.tryAgain, COPY.moreMenu]);
    const subjectItems = [...openMore().querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(subjectItems[0]?.textContent).toBe(COPY.wrongSubject);
    fireEvent.click(subjectItems[0]!);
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
    expect(repairChip.querySelector('[data-ask-refine-paid="true"]')?.className).toContain('bg-button-fill');
    expect(repairChip.getAttribute('title')).toContain(COPY.paidTitle);

    const edgesChip = within(openMore()).getByRole('menuitem', { name: COPY.reasons.edges.label });
    expect(edgesChip.querySelector('[data-ask-refine-paid="true"]')?.textContent).toBe(COPY.paidBadge);
    expect(edgesChip.getAttribute('title')).toBe(COPY.paidTitle);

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
    fireEvent.keyDown(screen.getByRole('button', { name: COPY.moreMenuName }), { key: 'Enter' });
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.tryAgain }));
    expect(onSend).not.toHaveBeenCalled();
    expect(onTryAgain).not.toHaveBeenCalled();

    // A list opened before the row turned busy refuses its rows too.
    rerender(<AskRefineRow {...makeProps({ onSend, onTryAgain })} />);
    const menu = openMore();
    rerender(<AskRefineRow {...makeProps({ busy: true, onSend, onTryAgain })} />);
    const busyLess = within(menu).getByRole('menuitem', { name: COPY.less });
    expect(busyLess.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(busyLess);
    expect(onSend).not.toHaveBeenCalled();

    rerender(<AskRefineRow {...makeProps({ blockedReason: 'Spending limit reached.', onSend, onTryAgain })} />);
    expect(screen.getByText('Spending limit reached.')).toBeTruthy();
    fireEvent.click(within(menu).getByRole('menuitem', { name: COPY.more }));
    expect(onSend).not.toHaveBeenCalled();
  });
});
