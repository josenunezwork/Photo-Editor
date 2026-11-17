// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import type { BatchResultPreviewRecord } from '@/lib/automation/project/jobs/batchResultPreviews';
import { AutomationJobTargetResults } from './AutomationJobTargetResultsPanel';
import { AUTOMATION_JOB_TARGET_RESULTS_COPY as COPY } from './automationJobTargetResultsCopy';
import { TARGET_REVIEW_COPY } from './target-review-lazy/targetReviewCopy';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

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

it('renders a before/after results grid, flags failures visually, and opens a large draggable split compare', async () => {
  let blobCounter = 0;
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: vi.fn(() => `blob:preview-${(++blobCounter).toString()}`),
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: vi.fn(),
  });

  const previews = new Map<number, BatchResultPreviewRecord>([
    [
      0,
      {
        id: 'job-2:0',
        jobId: 'job-2',
        ordinal: 0,
        beforeBlob: new Blob(['before-0'], { type: 'image/png' }),
        afterBlob: new Blob(['after-0'], { type: 'image/png' }),
        width: 4000,
        height: 3000,
        updatedAt: 10,
        byteLength: 16,
      },
    ],
  ]);

  render(
    <AutomationJobTargetResults
      feedback={null}
      onClose={vi.fn()}
      onDownload={vi.fn()}
      onDownloadMatching={vi.fn(async () => undefined)}
      onRefresh={vi.fn()}
      onRestoreFocus={vi.fn()}
      review={{
        jobId: 'job-2',
        loading: false,
        error: null,
        previews,
        result: {
          status: 'available',
          snapshot: {
            jobId: 'job-2',
            updatedAt: 10,
            rows: [
              {
                ordinal: 0,
                name: 'shoe-front',
                evidence: 'matched',
                status: 'succeeded',
                downloadRequestCount: 2,
                reason: null,
              },
              {
                ordinal: 1,
                name: 'broken-bottle',
                evidence: 'matched',
                status: 'uncertain',
                downloadRequestCount: 0,
                reason: 'Read permission denied during batch step.',
              },
            ],
          },
        },
      }}
      stale={false}
    />,
  );

  expect(document.querySelector('[data-batch-target-attention-banner]')).not.toBeNull();
  const failedCard = document.querySelector('[data-batch-target-card="1"]');
  expect(failedCard?.getAttribute('data-batch-target-flagged')).toBe('true');
  expect(screen.getByText('Read permission denied during batch step.')).toBeTruthy();

  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: COPY.compareCardAction('shoe-front') }));

  const compareDialog = document.querySelector('[data-batch-target-compare-dialog]');
  expect(compareDialog).not.toBeNull();
  const slider = within(compareDialog as HTMLElement).getByRole('slider', {
    name: COPY.splitSliderLabel,
  });
  fireEvent.change(slider, { target: { value: '25' } });
  const clip = compareDialog?.querySelector('[data-batch-compare-before-clip]') as HTMLElement | null;
  expect(clip?.style.clipPath).toContain('75.00%');

  await user.click(
    within(compareDialog as HTMLElement).getByRole('button', { name: COPY.nextTarget }),
  );
  expect(
    within(compareDialog as HTMLElement).getByText('Read permission denied during batch step.'),
  ).toBeTruthy();
});
