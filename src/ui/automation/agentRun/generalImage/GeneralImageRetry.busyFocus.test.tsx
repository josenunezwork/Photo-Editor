// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ASK_REFINE_ROW_COPY as REFINE } from '@/ui/automation/agentRun/creative/partner/askRefineRowCopy';
import { GeneralImageRetry } from './GeneralImageRetry';
afterEach(cleanup);

it('keeps the focused chip focusable but inert while busy, and sends nothing on a second click', () => {
  const onCorrection = vi.fn();
  const view = render(<GeneralImageRetry busy={false} onCorrection={onCorrection} />);
  const chip = screen.getByRole('button', { name: REFINE.reasons.edges.label }) as HTMLButtonElement;
  chip.focus();
  fireEvent.click(chip);
  expect(onCorrection).toHaveBeenCalledTimes(1);
  view.rerender(<GeneralImageRetry busy onCorrection={onCorrection} />);
  expect(document.activeElement).toBe(chip);
  expect(chip.disabled).toBe(false);
  expect(chip.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(chip);
  fireEvent.click(screen.getByRole('button', { name: REFINE.tryAgain }));
  expect(onCorrection).toHaveBeenCalledTimes(1);
});

it('puts the engine’s doubt first and runs its fix once', () => {
  const onCorrection = vi.fn();
  const onRepair = vi.fn();
  render(<GeneralImageRetry busy={false} onCorrection={onCorrection} doubt={{ note: 'The left edge is soft', count: 1 }} onRepair={onRepair} />);
  const first = screen.getAllByRole('button')[0]!;
  expect(first.textContent).toContain(REFINE.fixOne('The left edge is soft'));
  fireEvent.click(first);
  expect(onRepair).toHaveBeenCalledTimes(1);
  expect(onCorrection).not.toHaveBeenCalled();
});
