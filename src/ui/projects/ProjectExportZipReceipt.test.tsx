// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { batchExportBaseName } from '@/lib/library/batchExport';
import { shortenName } from '@/lib/shell/copyFormat';
import { ProjectBatchExportStatus } from './ProjectBatchExportStatus';
import { ProjectDocumentSelectionResults } from './ProjectDocumentSelectionResults';
import { PROJECT_BATCH_EXPORT_COPY as COPY } from './projectBatchExportCopy';
import { PROJECT_DOCUMENT_SELECTION_COPY as SELECTION_COPY } from './projectDetailCopy';
import type { ProjectDocumentBatchResult } from './projectDocumentBatch';

const exportProjectName = 'Holiday / Catalogue';
const props = {
  projectName: 'Renamed Catalogue',
  exportProjectName,
  removal: null, progress: null, busy: false, retryAvailable: false, returnFocusFallback: () => null, onUndoFocusLost: () => undefined,
  isCurrentView: () => true, onRetry: vi.fn(), onDismiss: vi.fn(), onConfirm: async () => true, onClose: vi.fn(),
};
const result: ProjectDocumentBatchResult = {
  projectId: 'p', operation: { kind: 'export', scope: COPY.photoScopes['edited-kept'] },
  exportDelivery: 'zip',
  outcomes: Array.from({ length: 24 }, (_, index) => ({
    target: { id: String(index), title: `Photo ${index}`, sourceKind: 'handle' }, status: 'written',
  })),
};

afterEach(cleanup);

it.each([false, true])('names the ZIP using the project name captured for delivery (partial: %s)', partial => {
  const outcomes = partial ? [...result.outcomes, {
    target: { id: 'bad', title: 'Unreadable', sourceKind: 'handle' as const },
    status: 'unconfirmed' as const,
  }] : result.outcomes;
  render(<ProjectDocumentSelectionResults {...props} result={{ ...result, outcomes }} />);
  const zipName = `${batchExportBaseName(exportProjectName)}.zip`;
  expect(screen.getByText(SELECTION_COPY.zipSaved(24, zipName))).toBeTruthy();
  expect(screen.getByText(SELECTION_COPY.deliverySummary(24, 0, partial ? 1 : 0), { selector: partial ? '[role="status"]' : 'p' })).toBeTruthy();
});

it('shows no ZIP receipt when every photo failed', () => {
  const outcomes = result.outcomes.map(outcome => ({ ...outcome, status: 'unconfirmed' as const }));
  render(<ProjectDocumentSelectionResults {...props} result={{ ...result, outcomes }} />);
  expect(screen.queryByText(/\.zip”/)).toBeNull();
  expect(screen.getByText(SELECTION_COPY.deliverySummary(0, 0, 24), { selector: '[role="status"]' })).toBeTruthy();
});

it('lets export status announce progress once and preserves progress for other operations', () => {
  const title = 'A long photo title for the front view of this catalogue item.png';
  const progress = { done: 1, total: 24 };
  const { rerender } = render(<>
    <ProjectBatchExportStatus
      onStop={vi.fn()}
      view={{
        projectId: 'p', projectName: exportProjectName, scope: result.operation.kind === 'export' ? result.operation.scope : '',
        phase: 'running', delivery: 'zip', total: progress.total, processed: progress.done,
        current: { id: 'next', title }, requested: 1, failed: 0, unrequested: 23,
      }}
    />
    <ProjectDocumentSelectionResults {...props} result={null} progress={progress} exportProgressShown />
  </>);
  const deliveryProgress = screen.getByText(COPY.preparing(title));
  expect(deliveryProgress.textContent).toContain(shortenName(title, 24));
  expect(deliveryProgress.textContent).not.toContain(title);
  expect(screen.queryByText(SELECTION_COPY.progress(1, 24))).toBeNull();
  rerender(<ProjectDocumentSelectionResults {...props} result={null} progress={progress} />);
  expect(screen.getByText(SELECTION_COPY.progress(1, 24), { selector: '[role="status"]' })).toBeTruthy();
});
