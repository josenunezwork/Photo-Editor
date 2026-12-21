// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ASK_REFINE_ROW_COPY as REFINE } from '@/ui/automation/agentRun/creative/partner/askRefineRowCopy';
import { GeneralImageRetry } from './GeneralImageRetry';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY } from './generalImageCanvasResultCopy';
afterEach(cleanup);

/** Opens the refine row's "More…" list from the keyboard and returns it. */
function openRefineMore(): HTMLElement {
  fireEvent.keyDown(screen.getByRole('button', { name: REFINE.moreMenuName }), { key: 'Enter' });
  return screen.getByRole('menu', { name: REFINE.moreMenuName });
}

it('is the refine row: every sending chip goes through the one correction, and Try again sends its own words', () => {
  const onCorrection = vi.fn();
  render(<GeneralImageRetry busy={false} onCorrection={onCorrection} />);
  const row = screen.getByRole('group', { name: REFINE.group });
  expect(within(row).getAllByRole('button').map(button => button.textContent)).toEqual([REFINE.tryAgain, REFINE.moreMenu]);
  expect(within(openRefineMore()).getAllByRole('menuitem').map(item => item.textContent)).toEqual([REFINE.reasons.edges.label, REFINE.reasons.colour.label, REFINE.less, REFINE.more]);
  expect(onCorrection).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('menuitem', { name: REFINE.reasons.edges.label }));
  expect(onCorrection).toHaveBeenLastCalledWith(REFINE.reasons.edges.text);
  fireEvent.click(within(openRefineMore()).getByRole('menuitem', { name: REFINE.less }));
  expect(onCorrection).toHaveBeenLastCalledWith(REFINE.lessText);
  fireEvent.click(within(row).getByRole('button', { name: REFINE.tryAgain }));
  expect(onCorrection).toHaveBeenLastCalledWith(COPY.tryAgainWords);
  expect(onCorrection).toHaveBeenCalledTimes(3);
});

it('shows the canvas-correction hold line and the paid tag when a correction may spend, and none otherwise', () => {
  const onCorrection = vi.fn();
  const view = render(<GeneralImageRetry busy={false} onCorrection={onCorrection} imageHoldNotice="Holds up to $0.13" />);
  expect(document.querySelector('[data-general-image-paid-hold="canvas-correction"]')?.textContent).toBe('Holds up to $0.13');
  expect(document.querySelectorAll('[data-ask-refine-paid="true"]').length).toBeGreaterThan(0);
  for (const item of within(openRefineMore()).getAllByRole('menuitem')) expect(item.querySelector('[data-ask-refine-paid="true"]')).not.toBeNull();
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
  view.rerender(<GeneralImageRetry busy={false} onCorrection={onCorrection} />);
  expect(document.querySelector('[data-general-image-paid-hold]')).toBeNull();
  expect(document.querySelector('[data-ask-refine-paid="true"]')).toBeNull();
});

it('a blocked reason refuses every chip and is said above the row', () => {
  const onCorrection = vi.fn();
  render(<GeneralImageRetry busy={false} onCorrection={onCorrection} blockedReason="Spending is paused." />);
  expect(screen.getByText('Spending is paused.')).toBeTruthy();
  for (const chip of within(screen.getByRole('group', { name: REFINE.group })).getAllByRole('button')) fireEvent.click(chip);
  expect(onCorrection).not.toHaveBeenCalled();
});
