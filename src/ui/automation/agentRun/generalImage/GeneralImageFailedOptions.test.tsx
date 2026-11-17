// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { GeneralImageFailedOptions } from './GeneralImageFailedOptions';
import { GENERAL_IMAGE_CANDIDATE_COPY as COPY } from './generalImageCandidateCopy';
afterEach(cleanup);
it('names the missing option and its cause, discloses its ceiling before retry, and retries only that option', () => {
  const retry = vi.fn();
  render(<GeneralImageFailedOptions failures={[{ option: 2, kind: 'rate', dispatch: 'notSent' }]} cost={100_000} remaining={100_000} busy={false} onRetry={retry} />);
  expect(screen.getByText(COPY.failedOption(2, 'rate', 'notSent'))).toBeTruthy();
  const cost = screen.getByText(COPY.retryCost(100_000));
  const button = screen.getByRole('button', { name: COPY.retryOption(2) });
  expect(cost.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(button);
  expect(retry).toHaveBeenCalledExactlyOnceWith(2);
});
it.each([undefined, 100_001])('refuses an unpriced or over-allowance retry (%s)', cost => {
  render(<GeneralImageFailedOptions failures={[{ option: 3, kind: 'invalid', dispatch: 'sent' }]} cost={cost} remaining={100_000} busy={false} onRetry={vi.fn()} />);
  expect(screen.getByRole('button', { name: COPY.retryOption(3) }).hasAttribute('disabled')).toBe(true);
});
