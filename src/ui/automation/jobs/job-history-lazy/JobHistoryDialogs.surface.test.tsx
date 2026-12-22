// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { AutomationJobHistoryOwner } from '@/ui/automation/jobs/useAutomationJobHistoryReview';
import type { InteractiveRunCheckpointReviewState } from '@/ui/automation/jobs/useInteractiveRunCheckpointReview';

import { InteractiveRunCheckpointReview } from './InteractiveRunCheckpointReviewPanel';
import { JobHistoryReview } from './JobHistoryReview';
import { INTERACTIVE_RUN_CHECKPOINT_REVIEW_COPY } from '@/ui/automation/jobs/interactiveRunCheckpointReviewCopy';
import { AutomationJobTargetResults } from '@/ui/automation/jobs/target-review-lazy/AutomationJobTargetResultsPanel';
import { TARGET_RESULTS_REVIEW_COPY } from '@/ui/automation/jobs/target-review-lazy/targetResultsLabels';
import { DIALOG_PINNED_FOOTER_CLASS, DIALOG_RICH_TITLE_CLASS, DIALOG_WIDTH_LG } from '@/ui/primitives/dialogLayout';
import { JOB_HISTORY_COPY } from './jobHistoryCopy';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function makeOwner(): AutomationJobHistoryOwner {
  return {
    jobId: 'job-1',
    bindContent: vi.fn(),
    mayFocus: () => false,
    isCurrent: () => false,
    close: vi.fn(),
    readJob: vi.fn(async () => ({ ok: false as const, error: 'unavailable' })),
    readEvents: vi.fn(async () => ({ ok: false as const, error: 'unavailable' })),
  } as unknown as AutomationJobHistoryOwner;
}

const checkpointReview = {
  jobId: 'job-1', loading: false, unavailable: true, requiresRefresh: false, feedback: null, snapshot: null, deletion: null,
} as unknown as InteractiveRunCheckpointReviewState;

interface Handlers { onClose: () => void; onRestoreFocus: () => void }

const REVIEWS: readonly (readonly [string, string, (handlers: Handlers) => ReactNode, (handlers: Handlers) => ReactNode])[] = [
  ['checkpoint review', INTERACTIVE_RUN_CHECKPOINT_REVIEW_COPY.title,
    (handlers) => <InteractiveRunCheckpointReview {...handlers} onBeginDelete={vi.fn()} onCancelDelete={vi.fn()}
      onConfirmDelete={vi.fn()} onRefresh={vi.fn()} review={checkpointReview} stale={false} />,
    (handlers) => <InteractiveRunCheckpointReview {...handlers} onBeginDelete={vi.fn()} onCancelDelete={vi.fn()}
      onConfirmDelete={vi.fn()} onRefresh={vi.fn()} review={null} stale={false} />],
  ['run history', JOB_HISTORY_COPY.title,
    ({ onClose, onRestoreFocus }) => <JobHistoryReview liveUpdatedAt={null} onRestoreFocus={onRestoreFocus}
      owner={{ ...makeOwner(), close: onClose }} />,
    () => null],
  ['results', TARGET_RESULTS_REVIEW_COPY.title,
    (handlers) => <AutomationJobTargetResults {...handlers} feedback={null} onDownload={vi.fn()}
      onDownloadMatching={vi.fn(async () => undefined)} onRefresh={vi.fn()}
      review={{ jobId: 'job-1', loading: false, error: null, result: null }} stale={false} />,
    (handlers) => <AutomationJobTargetResults {...handlers} feedback={null} onDownload={vi.fn()}
      onDownloadMatching={vi.fn(async () => undefined)} onRefresh={vi.fn()} review={null} stale={false} />],
];

describe.each(REVIEWS)('%s in the dialog family', (_name, title, openReview, closedReview) => {
  const handlers = () => ({ onClose: vi.fn(), onRestoreFocus: vi.fn() });

  it('has the family header, and a pinned footer that ends in a quiet Close', async () => {
    render(openReview(handlers()));
    await act(async () => {});
    const dialog = screen.getByRole('dialog', { name: title });
    expect(within(dialog).getByRole('heading', { name: title }).className).toBe(DIALOG_RICH_TITLE_CLASS);
    expect(dialog.className).toContain('bg-elevated');
    const footer = dialog.querySelector('footer') as HTMLElement;
    expect(footer.className).toBe(DIALOG_PINNED_FOOTER_CLASS);
    expect(footer.closest('[data-run-review-body]')).toBeNull();
    expect(within(footer).getAllByRole('button').at(-1)?.textContent).toBe('Close');
    // Presses must survive while a run is opening and closing its documents.
    expect(dialog.closest('[data-automation-workspace-host="true"]')).toBe(dialog);
  });

  it('keeps the close tooltip quiet on open and shows it once the person moves', async () => {
    render(openReview(handlers()));
    await act(async () => {});
    const close = screen.getByRole('button', { name: `Close ${title} dialog` });
    const tooltip = `Close ${title} (Esc)`;
    act(() => close.focus());
    expect(screen.queryAllByText(tooltip)).toHaveLength(0);
    act(() => close.blur());
    fireEvent.keyDown(close, { key: 'Tab' });
    act(() => close.focus());
    expect(screen.queryAllByText(tooltip).length).toBeGreaterThan(0);
  });

  it('closes on Escape, but not while a word is being composed', async () => {
    const calls = handlers();
    render(openReview(calls));
    await act(async () => {});
    const dialog = screen.getByRole('dialog');
    fireEvent.compositionStart(dialog);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(calls.onClose).not.toHaveBeenCalled();
    fireEvent.compositionEnd(dialog);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(calls.onClose).toHaveBeenCalledTimes(1);
  });

  it('hands focus back once, after it has left the page', async () => {
    const calls = handlers();
    const view = render(openReview(calls));
    await act(async () => {});
    expect(calls.onRestoreFocus).not.toHaveBeenCalled();
    view.rerender(<>{closedReview(calls)}</>);
    await waitFor(() => expect(calls.onRestoreFocus).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

it('says why an attempt stopped in plain words, with the saved text under Details', async () => {
  const job = {
    id: 'job-1', updatedAt: 1, status: 'interrupted', steps: [], outcome: null, plan: { kind: 'project-batch-v1' },
    attempts: [{ number: 1, status: 'interrupted', startedAt: 1, endedAt: 2, error: 'The automation job lease was lost.' }],
  } as unknown as AutomationJobRecord;
  vi.spyOn(automationJobsDatabase, 'load').mockResolvedValue({ job, corrupt: false });
  const owner = { ...makeOwner(), isCurrent: () => true, read: async <T,>(run: () => Promise<T>) => run() } as unknown as AutomationJobHistoryOwner;
  render(<JobHistoryReview liveUpdatedAt={1} onRestoreFocus={vi.fn()} owner={owner} />);
  expect(await screen.findByText(/^This tab lost its hold on the run/u)).toBeTruthy();
  const saved = screen.getByText('The automation job lease was lost.');
  expect(saved.closest('details')?.open).toBe(false);
});

it('gives the two text reviews one width', async () => {
  for (const [, , openReview] of REVIEWS.slice(0, 2)) {
    render(openReview({ onClose: vi.fn(), onRestoreFocus: vi.fn() }));
    await act(async () => {});
    expect(screen.getByRole('dialog').className).toContain(DIALOG_WIDTH_LG);
    cleanup();
  }
});
