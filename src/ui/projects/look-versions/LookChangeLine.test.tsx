// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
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

it('draws Go Back only when the page gives it, and honours disabled', () => {
  const onGoBack = vi.fn();
  const { rerender } = render(<LookChangeLine kept={1} onGoBack={onGoBack} />);
  expect(screen.getByRole('status').textContent).toBe('1 kept photo would be redone. It stays as it is until you keep the new result.');
  fireEvent.click(screen.getByRole('button', { name: 'Go Back to the Previous Look' }));
  expect(onGoBack).toHaveBeenCalledTimes(1);
  rerender(<LookChangeLine disabled kept={1} onGoBack={onGoBack} />);
  expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(true);
});
