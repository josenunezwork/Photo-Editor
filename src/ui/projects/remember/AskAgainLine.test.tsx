// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BAND_LINE } from '@/ui/projects/projectButtonStyles';
import { AskAgainLine, type AskAgainLineProps } from './AskAgainLine';

afterEach(cleanup);

function line(change: Partial<AskAgainLineProps> = {}) {
  const props: AskAgainLineProps = { outcome: 'original', photos: 3, disabled: false, onAgain: vi.fn(), ...change };
  const view = render(<AskAgainLine {...props} />);
  return { props, view };
}
const question = (view: ReturnType<typeof line>['view']) => view.container.querySelector('p')?.textContent;
const button = () => screen.getByRole('button');

it('asks about using the originals again, for several photos and for one', () => {
  expect(question(line().view)).toBe('Use Originals on these 3 again?');
  expect(button().textContent).toBe('Use Originals (3)');
  cleanup();
  expect(question(line({ photos: 1 }).view)).toBe('Use the Original on this photo again?');
  expect(button().textContent).toBe('Use Original (1)');
});

it('asks about leaving the photos out again, for several photos and for one', () => {
  expect(question(line({ outcome: 'omit' }).view)).toBe('Leave Out these 3 again?');
  expect(button().textContent).toBe('Leave Out (3)');
  cleanup();
  expect(question(line({ outcome: 'omit', photos: 1 }).view)).toBe('Leave this photo out again?');
  expect(button().textContent).toBe('Leave Out (1)');
});

it('does nothing until the button is pressed, then calls onAgain once', () => {
  const { props, view } = line();
  expect(props.onAgain).not.toHaveBeenCalled();
  fireEvent.click(button());
  expect(props.onAgain).toHaveBeenCalledTimes(1);
  expect(button().getAttribute('aria-disabled')).toBeNull();
  // The button says what it acts on through the question beside it.
  expect(button().getAttribute('aria-describedby')).toBe(view.container.querySelector('p')?.id);
});

it('refuses the press while disabled, and stays in the focus order', () => {
  const { props } = line({ disabled: true });
  expect(button().getAttribute('aria-disabled')).toBe('true');
  expect((button() as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(button());
  expect(props.onAgain).not.toHaveBeenCalled();
});

it('renders nothing with no photo to act on', () => {
  expect(line({ photos: 0 }).view.container.innerHTML).toBe('');
});

it('is one row that never wraps: the question gives way, the button does not', () => {
  const { view } = line({ photos: 9999 });
  const row = view.container.querySelector<HTMLElement>('[data-ask-again-line]')!;
  // The band line recipe, packed from the left: the same line box as the remember line it alternates with.
  expect(row.className).toBe(BAND_LINE.replace(' justify-between', ''));
  expect(row.className).toContain('min-h-7');
  expect(row.className).not.toContain('flex-wrap');
  expect(view.container.querySelector('p')!.className).toContain('truncate');
  expect(button().className).toContain('shrink-0');
});
