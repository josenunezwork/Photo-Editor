// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AutomationJobHistoryOwner } from '@/ui/automation/jobs/useAutomationJobHistoryReview';
import type { InteractiveRunCheckpointReviewState } from '@/ui/automation/jobs/useInteractiveRunCheckpointReview';

import { InteractiveRunCheckpointReview } from './InteractiveRunCheckpointReviewPanel';
import { JobHistoryReview } from './JobHistoryReview';

afterEach(cleanup);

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

describe('Job history legacy dialogs on elevated surface', () => {
  it('renders JobHistoryReview on bg-elevated with bg-dialog-footer and no bg-panel-raised bars', () => {
    render(<JobHistoryReview liveUpdatedAt={null} onRestoreFocus={vi.fn()} owner={makeOwner()} />);
    const dialog = screen.getByRole('dialog');
    expect(dialog.className).toContain('bg-elevated');
    expect(dialog.className).toContain('[box-shadow:var(--shadow-dialog)]');
    expect(dialog.className).toContain('data-[state=open]:animate-dialog-in');
    expect(dialog.className).not.toContain('bg-panel');
    const header = dialog.querySelector('header');
    const footer = dialog.querySelector('footer');
    expect(header?.className).toContain('bg-elevated');
    expect(header?.className).not.toContain('bg-panel-raised');
    expect(footer?.className).toContain('bg-dialog-footer');
    expect(footer?.className).not.toContain('bg-panel-raised');
  });

  it('renders InteractiveRunCheckpointReview on bg-elevated with bg-dialog-footer and no bg-panel-raised bars', () => {
    const review = {
      jobId: 'job-1',
      loading: false,
      unavailable: true,
      requiresRefresh: false,
      feedback: null,
      snapshot: null,
      deletion: null,
    } as unknown as InteractiveRunCheckpointReviewState;
    render(
      <InteractiveRunCheckpointReview
        onBeginDelete={vi.fn()}
        onCancelDelete={vi.fn()}
        onClose={vi.fn()}
        onConfirmDelete={vi.fn()}
        onRefresh={vi.fn()}
        onRestoreFocus={vi.fn()}
        review={review}
        stale={false}
      />,
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog.className).toContain('bg-elevated');
    expect(dialog.className).toContain('[box-shadow:var(--shadow-dialog)]');
    expect(dialog.className).toContain('data-[state=open]:animate-dialog-in');
    expect(dialog.className).not.toContain('bg-panel');
    const header = dialog.querySelector('header');
    const footer = dialog.querySelector('footer');
    expect(header?.className).toContain('bg-elevated');
    expect(header?.className).not.toContain('bg-panel-raised');
    expect(footer?.className).toContain('bg-dialog-footer');
    expect(footer?.className).not.toContain('bg-panel-raised');
  });
});
