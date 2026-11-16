// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import { AutomationJobTargetResults } from './AutomationJobTargetResultsPanel';
import { AUTOMATION_JOB_TARGET_RESULTS_COPY as COPY } from './automationJobTargetResultsCopy';
import { TARGET_REVIEW_COPY } from './target-review-lazy/targetReviewCopy';

afterEach(cleanup);

it('exposes the loaded investigation as a named focus destination containing its review controls', async () => {
  render(<AutomationJobTargetResults
    review={{ jobId: 'job-1', loading: false, error: null, result: { status: 'available',
      snapshot: { jobId: 'job-1', updatedAt: 1, rows: [] } } }}
    stale={false} feedback={null} onClose={vi.fn()} onRefresh={vi.fn()} onDownload={vi.fn()}
    onDownloadMatching={vi.fn(async () => undefined)} onRestoreFocus={vi.fn()} />);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: COPY.findAndFilter }));
  const investigation = await screen.findByRole('group', { name: COPY.findAndFilter });
  expect(investigation.getAttribute('tabindex')).toBe('-1');
  await user.click(screen.getByRole('button', { name: COPY.findAndFilter }));
  expect(document.activeElement).toBe(investigation);
  const search = within(investigation).getByRole('searchbox', { name: TARGET_REVIEW_COPY.search });
  await user.tab();
  expect(document.activeElement).toBe(search);
  expect(within(investigation).getByRole('combobox', { name: TARGET_REVIEW_COPY.filter })).toBeTruthy();
});

it('centres using independent desktop edges so the dialog retains its content height', () => {
  render(<AutomationJobTargetResults review={{ jobId: 'job', loading: false, error: null, result: null }}
    stale={false} feedback={null} onClose={vi.fn()} onRefresh={vi.fn()} onDownload={vi.fn()}
    onDownloadMatching={vi.fn(async () => undefined)} onRestoreFocus={vi.fn()} />);
  const dialog = screen.getByRole('dialog');
  expect(dialog.className).toContain('sm:inset-auto');
  expect(dialog.className).toContain('sm:top-1/2');
  expect(dialog.className).not.toContain('sm:inset-1/2');
});
