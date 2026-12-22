// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { INGEST_SKIP_REASONS } from '@/lib/library/bulkIngestSummary';
import { TooltipProvider } from '@/ui/primitives';
import { PROJECT_IMPORT_RESULT_COPY as COPY } from '@/ui/projects/projectImportResultCopy';
import { type ProjectImportSettlement } from '@/ui/projects/projectImportResultModel';
import { mergePreSkippedSummary, projectImportResult } from '@/ui/projects/projectImportResult';
import type { ProjectImportResultReview } from '@/ui/projects/useProjectImportResults';
import { ProjectImportResultDialog } from './ProjectImportResultDialog';

afterEach(cleanup);

function makeReview(id = 1): ProjectImportResultReview {
  return {
    id,
    projectId: 'p1',
    phase: 'ready',
    opener: new WeakRef(document.createElement('button')),
    fallback: null,
    Body: null,
  };
}

function makeResult(settlement: ProjectImportSettlement, id = 1) {
  return projectImportResult(
    id,
    {
      visit: {},
      projectId: 'p1',
      projectCreatedAt: 1,
      projectName: { text: 'Studio Ceramics Fall', truncated: false },
      route: 'files',
      consumed: false,
    },
    settlement,
  );
}

describe('ProjectImportResultDialog', () => {
  it('renders rich warn header, close ×, DialogStatRow, surfaced skipped files, and pinned footer focused on Done', () => {
    const close = vi.fn();
    const dismiss = vi.fn();
    const restoreFocus = vi.fn();
    const review = makeReview(1);
    const result = makeResult({
      kind: 'returned',
      summary: {
        added: 4,
        total: 5,
        stopped: false,
        skipped: [{ name: 'corrupt-sample.png', reason: 'Could not decode image.' }],
      },
      sources: [],
      scanLimitReached: false,
    });

    render(
      <TooltipProvider>
        <ProjectImportResultDialog
          result={result}
          review={review}
          workflow={{ close, dismiss, restoreFocus }}
        />
      </TooltipProvider>,
    );

    const dialog = document.querySelector<HTMLElement>('[data-project-import-result-dialog]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.querySelector('[data-dialog-icon-tile="warn"]')).not.toBeNull();

    // Header close × button exists and initial focus goes to primary Done button, never ×.
    const closeX = within(dialog).getByRole('button', { name: 'Close Import Results dialog' });
    const doneBtn = within(dialog).getByRole('button', { name: COPY.done });
    expect(document.activeElement).toBe(doneBtn);
    expect(document.activeElement).not.toBe(closeX);

    // Stat row renders all four totals.
    const statsList = dialog.querySelector<HTMLElement>('dl')!;
    expect(within(statsList).getAllByRole('definition')).toHaveLength(4);
    expect(within(statsList).getByText(COPY.resolved)).toBeTruthy();
    expect(within(statsList).getByText(COPY.added)).toBeTruthy();
    expect(within(statsList).getByText(COPY.skipped)).toBeTruthy();
    expect(within(statsList).getByText(COPY.tail)).toBeTruthy();

    // Skipped file is surfaced directly outside Details, while Details stays collapsed.
    const skippedName = within(dialog).getByText('corrupt-sample.png');
    expect(skippedName.closest('details')).toBeNull();
    expect(within(dialog).getByText('Could not decode image.').closest('details')).toBeNull();
    const details = within(dialog).getByText(COPY.details).closest('details');
    expect(details).not.toBeNull();
    expect(details?.hasAttribute('open')).toBe(false);

    // Footer actions wire cleanly to workflow.
    fireEvent.click(within(dialog).getByRole('button', { name: COPY.dismiss }));
    expect(dismiss).toHaveBeenCalledWith(result.id);

    fireEvent.click(doneBtn);
    expect(close).toHaveBeenCalledWith(review);
  });

  it('uses success icon tile for clean results and folds skipped rows beyond 5 into overflow Details', () => {
    const clean = makeResult({
      kind: 'returned',
      summary: { added: 3, total: 3, stopped: false, skipped: [] },
      sources: [],
      scanLimitReached: false,
    });

    const first = render(
      <TooltipProvider>
        <ProjectImportResultDialog
          result={clean}
          review={makeReview(1)}
          workflow={{ close: vi.fn(), dismiss: vi.fn(), restoreFocus: vi.fn() }}
        />
      </TooltipProvider>,
    );
    expect(document.querySelector('[data-dialog-icon-tile="success"]')).not.toBeNull();
    first.unmount();

    const manySkipped = makeResult({
      kind: 'returned',
      summary: {
        added: 1,
        total: 8,
        stopped: false,
        skipped: Array.from({ length: 7 }, (_, i) => ({
          name: `bad-${(i + 1).toString()}.png`,
          reason: 'Unreadable file.',
        })),
      },
      sources: [],
      scanLimitReached: false,
    });

    render(
      <TooltipProvider>
        <ProjectImportResultDialog
          result={manySkipped}
          review={makeReview(2)}
          workflow={{ close: vi.fn(), dismiss: vi.fn(), restoreFocus: vi.fn() }}
        />
      </TooltipProvider>,
    );

    expect(screen.getByText('bad-1.png').closest('details')).toBeNull();
    expect(screen.getByText('bad-5.png').closest('details')).toBeNull();
    expect(screen.getByText('bad-6.png').closest('details')).not.toBeNull();
    expect(screen.getByText('2 more files').closest('details')?.hasAttribute('open')).toBe(false);
  });

  it('surfaces pre-skipped folder RAW entries and keeps the unattempted tail aligned when stopped', () => {
    const sources = [
      { file: new File(['a'], 'a.jpg') },
      { file: new File(['b'], 'b.jpg') },
      { file: new File(['c'], 'c.jpg') },
    ];
    const preSkipped = [{ name: 'shot.cr2', reason: INGEST_SKIP_REASONS.rawConvert }];
    const merged = mergePreSkippedSummary(
      { added: 1, total: 3, stopped: true, skipped: [] },
      preSkipped,
    );
    const result = makeResult({
      kind: 'returned',
      summary: merged,
      sources,
      preSkippedCount: preSkipped.length,
      scanLimitReached: false,
    });

    expect(result.resolvedTotal).toBe(4);
    expect(result.reportedAdded).toBe(1);
    expect(result.skipped).toBe(1);
    expect(result.unattempted).toBe(2);
    expect(result.rows.map((row) => [row.kind, row.name.text])).toEqual([
      ['skipped', 'shot.cr2'],
      ['unattempted', 'b.jpg'],
      ['unattempted', 'c.jpg'],
    ]);

    render(
      <TooltipProvider>
        <ProjectImportResultDialog
          result={result}
          review={makeReview(3)}
          workflow={{ close: vi.fn(), dismiss: vi.fn(), restoreFocus: vi.fn() }}
        />
      </TooltipProvider>,
    );

    expect(screen.getByText('shot.cr2').closest('details')).toBeNull();
    expect(screen.getByText(INGEST_SKIP_REASONS.rawConvert).closest('details')).toBeNull();
  });
});
