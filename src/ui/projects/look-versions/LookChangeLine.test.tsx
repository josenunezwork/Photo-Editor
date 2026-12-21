// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BAND_LINE } from '@/ui/projects/projectButtonStyles';
import { LookChangeLine } from './LookChangeLine';

afterEach(cleanup);

it('renders nothing when no kept photo would be redone', () => {
  expect(render(<LookChangeLine kept={0} onGoBack={vi.fn()} />).container.innerHTML).toBe('');
});

it('says how many kept photos would be redone, with no button when the page gives no way back', () => {
  render(<LookChangeLine kept={1472} />);
  expect(screen.getByRole('status').textContent)
    .toBe('1,472 kept photos would be redone. They stay as they are until you keep the new results.');
  expect(screen.queryAllByRole('button')).toEqual([]);
});

it('draws Go Back only when the page gives it, and refuses the press while disabled without leaving the focus order', () => {
  const onGoBack = vi.fn();
  const { rerender } = render(<LookChangeLine kept={1} onGoBack={onGoBack} />);
  expect(screen.getByRole('status').textContent).toBe('1 kept photo would be redone. It stays as it is until you keep the new result.');
  const goBack = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Go Back to the Previous Version' });
  expect(goBack().getAttribute('aria-disabled')).toBeNull();
  fireEvent.click(goBack());
  expect(onGoBack).toHaveBeenCalledTimes(1);
  goBack().focus();
  rerender(<LookChangeLine disabled kept={1} onGoBack={onGoBack} />);
  expect(goBack().getAttribute('aria-disabled')).toBe('true');
  expect(goBack().hasAttribute('disabled')).toBe(false);
  expect(document.activeElement).toBe(goBack());
  fireEvent.click(goBack());
  expect(onGoBack).toHaveBeenCalledTimes(1);
});

it('wears the band line recipe and may wrap, with no inset or inline height of its own', () => {
  const { container } = render(<LookChangeLine kept={3} onGoBack={vi.fn()} />);
  const row = container.querySelector<HTMLElement>('[data-look-change-line]')!;
  expect(row.className).toBe(`${BAND_LINE} flex-wrap`);
  expect(row.getAttribute('style')).toBeNull();
  expect(row.querySelector('[class*="-mr-3"]')).toBeNull();
});
