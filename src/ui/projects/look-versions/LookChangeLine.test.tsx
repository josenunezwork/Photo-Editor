// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LookChangeLine } from './LookChangeLine';

afterEach(cleanup);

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
