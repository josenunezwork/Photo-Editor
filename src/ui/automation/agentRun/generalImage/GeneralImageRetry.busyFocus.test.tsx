// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { GeneralImageRetry } from './GeneralImageRetry';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY, GENERAL_IMAGE_TRY_AGAIN_REASONS } from './generalImageCanvasResultCopy';
afterEach(cleanup);

it('keeps the focused chip and Send correction focusable but inert while busy, and sends nothing on a second click', () => {
  const onCorrection = vi.fn();
  const view = render(<GeneralImageRetry busy={false} onCorrection={onCorrection} />);
  const chip = screen.getByRole('button', { name: GENERAL_IMAGE_TRY_AGAIN_REASONS[0]!.label }) as HTMLButtonElement;
  expect(document.activeElement).toBe(chip);
  const input = screen.getByRole('textbox', { name: COPY.correction });
  fireEvent.change(input, { target: { value: 'Keep the texture.' } });
  const send = screen.getByRole('button', { name: COPY.sendCorrection }) as HTMLButtonElement;
  send.focus();
  fireEvent.click(send);
  expect(onCorrection).toHaveBeenCalledTimes(1);
  view.rerender(<GeneralImageRetry busy onCorrection={onCorrection} />);
  expect(document.activeElement).toBe(send);
  for (const button of [send, chip]) { expect(button.disabled).toBe(false); expect(button.getAttribute('aria-disabled')).toBe('true'); }
  fireEvent.click(send); fireEvent.click(chip);
  expect(onCorrection).toHaveBeenCalledTimes(1);
});

it('keeps Send correction aria-disabled during composition and still blocks the submit', () => {
  const onCorrection = vi.fn();
  render(<GeneralImageRetry busy={false} onCorrection={onCorrection} />);
  const input = screen.getByRole('textbox', { name: COPY.correction });
  fireEvent.change(input, { target: { value: 'More contrast' } });
  fireEvent.compositionStart(input);
  const send = screen.getByRole('button', { name: COPY.sendCorrection }) as HTMLButtonElement;
  expect(send.disabled).toBe(false);
  expect(send.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(send);
  expect(onCorrection).not.toHaveBeenCalled();
});
