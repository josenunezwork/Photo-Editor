// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PROJECT_METHOD_RUNNING_COPY as COPY } from './projectMethodRunningCopy';
import { RunFinishNoticeOptIn } from './ProjectMethodRunningView';

afterEach(cleanup);

it('keeps focus on the notice button while asking, marks it aria-disabled and asks once', async () => {
  let answer = null as ((value: 'granted') => void) | null;
  const permission = {
    read: vi.fn(() => 'default' as const),
    request: vi.fn(() => new Promise<'granted'>(resolve => { answer = resolve; })),
  };
  render(<RunFinishNoticeOptIn permission={permission} />);
  const button = screen.getByRole('button', { name: COPY.notifyMe }) as HTMLButtonElement;
  button.focus();
  fireEvent.click(button);
  expect(document.activeElement).toBe(button);
  expect(button.disabled).toBe(false);
  expect(button.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(button);
  expect(permission.request).toHaveBeenCalledTimes(1);
  await act(async () => answer?.('granted'));
});
