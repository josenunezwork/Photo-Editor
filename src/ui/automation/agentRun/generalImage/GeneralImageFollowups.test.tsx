// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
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
