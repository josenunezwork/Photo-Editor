// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { GeneralImageRetry } from './GeneralImageRetry';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY, GENERAL_IMAGE_TRY_AGAIN_REASONS } from './generalImageCanvasResultCopy';
afterEach(cleanup);
it('focuses the first chip and sends each exact correction only on a click', () => {
  const onCorrection = vi.fn();
  render(<GeneralImageRetry busy={false} onCorrection={onCorrection} />);
  expect(screen.getByRole('button', { name: GENERAL_IMAGE_TRY_AGAIN_REASONS[0]!.label })).toBe(document.activeElement);
  expect(onCorrection).not.toHaveBeenCalled();
  for (const reason of GENERAL_IMAGE_TRY_AGAIN_REASONS) { fireEvent.click(screen.getByRole('button', { name: reason.label })); expect(onCorrection).toHaveBeenLastCalledWith(reason.text); }
});
it('requires nonempty text and completed composition; busy blocks text and chip submission', () => {
  const onCorrection = vi.fn();
  const rendered = render(<GeneralImageRetry busy={false} onCorrection={onCorrection} />);
  const input = screen.getByRole('textbox', { name: COPY.correction });
  const submit = screen.getByRole('button', { name: COPY.sendCorrection });
  expect(submit).toHaveProperty('disabled', true);
  fireEvent.change(input, { target: { value: '  Keep the texture.  ' } });
  fireEvent.compositionStart(input); fireEvent.submit(input.closest('form')!);
  expect(onCorrection).not.toHaveBeenCalled();
  fireEvent.compositionEnd(input); fireEvent.click(submit);
  expect(onCorrection).toHaveBeenCalledExactlyOnceWith('Keep the texture.');
  rendered.rerender(<GeneralImageRetry busy onCorrection={onCorrection} />);
  expect(input).toHaveProperty('readOnly', true);
  fireEvent.submit(input.closest('form')!); fireEvent.click(screen.getByRole('button', { name: GENERAL_IMAGE_TRY_AGAIN_REASONS[0]!.label }));
  expect(onCorrection).toHaveBeenCalledTimes(1);
});
