// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { GeneralImageFollowups as Followups } from '@/automationRuntime/generalImage/generalImageFollowupController';
import { GENERAL_IMAGE_FOLLOWUP_COPY as COPY } from '@/automationRuntime/generalImage/generalImageFollowupCopy';
import { GeneralImageFollowups } from './GeneralImageFollowups';

afterEach(cleanup);
it.each([COPY.kept, COPY.closed])('after Undo, retires only the historical kept notice (%s)', notice => {
  const session: Followups = { snapshot: () => ({ count: 1, selected: 1, strength: 1, busy: false, notice, goal: 'Make it warmer', remainingModelCostMicros: 700_000, remainingImageCostMicros: 300_000 }), preview: () => null, pixels: () => null, send: vi.fn(async () => {}), select: vi.fn(), strength: vi.fn(), discard: vi.fn() };
  const rendered = render(<GeneralImageFollowups session={session} />);
  expect(screen.getByText(notice)).toBeTruthy();
  expect(screen.getByText(COPY.cost('$0.70', '$0.30'))).toBeTruthy();
  rendered.rerender(<GeneralImageFollowups session={session} keptUndone />);
  if (notice === COPY.kept) expect(screen.queryByText(COPY.kept)).toBeNull();
  else expect(screen.getByText(COPY.closed)).toBeTruthy();
});

it.each([
  ['Remove the hanging paper tag and loop from the red shoes', COPY.removal],
  ['Add shafts of soft morning sunlight from the upper left through the forest fog', COPY.lighting],
  ['Replace the background with a sunlit kitchen; preserve the bottle and lettering', COPY.background],
  ['Make the red shoes look polished', COPY.detail],
])('suggests a refinement of the edit for %s', (goal, suggestion) => {
  const send = vi.fn(async () => {});
  const session: Followups = { snapshot: () => ({ count: 1, selected: 1, strength: 1, busy: false, notice: null, goal, remainingModelCostMicros: 700_000, remainingImageCostMicros: 300_000 }), preview: () => null, pixels: () => null, send, select: vi.fn(), strength: vi.fn(), discard: vi.fn() };
  render(<GeneralImageFollowups session={session} />);
  fireEvent.click(screen.getByRole('button', { name: suggestion }));
  expect(send).toHaveBeenCalledWith(suggestion);
});

it('keeps textual refinement available and hides unsupported strength for a retained frame', () => {
  const send = vi.fn(async () => {});
  const session: Followups = { snapshot: () => ({ count: 1, selected: 1, strength: 1, busy: false, notice: null, goal: 'Frame the subject', remainingModelCostMicros: 0, remainingImageCostMicros: 0 }), preview: () => null, pixels: () => null, send, select: vi.fn(), strength: vi.fn(), discard: vi.fn() };
  render(<GeneralImageFollowups session={session} framed />);
  expect(screen.queryByRole('slider')).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.less })).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.more })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: COPY.detail }));
  expect(send).toHaveBeenCalledWith(COPY.detail);
});
