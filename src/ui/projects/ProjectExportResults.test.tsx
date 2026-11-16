// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { ProjectBatchExportStatus } from './ProjectBatchExportStatus';
import { ProjectDocumentSelectionResults } from './ProjectDocumentSelectionResults';
import { PROJECT_BATCH_EXPORT_COPY as COPY } from './projectBatchExportCopy';
import { PROJECT_DOCUMENT_SELECTION_COPY as SELECTION_COPY } from './projectDetailCopy';
import type { ProjectBatchExportView } from './useProjectBatchExportWorkflow';
import type { ProjectDocumentBatchResult } from './projectDocumentBatch';

const view: ProjectBatchExportView = {
  projectId: 'p', projectName: 'Catalogue', scope: COPY.selected, total: 3,
  phase: 'completed', processed: 3, requested: 3, failed: 0, unrequested: 0, current: null,
};
const result: ProjectDocumentBatchResult = {
  projectId: 'p', operation: { kind: 'export' },
  outcomes: Array.from({ length: 3 }, (_, index) => ({
    target: { id: String(index), title: `Photo ${index}`, sourceKind: 'handle' }, status: 'download-requested',
  })),
};
const props = {
  removal: null, progress: null, busy: false, retryAvailable: false, triggerRef: createRef<HTMLButtonElement>(),
  isCurrentView: () => true, onRetry: vi.fn(), onDismiss: vi.fn(), onConfirm: async () => true, onClose: vi.fn(),
};
afterEach(cleanup);

it('shows a compact successful export notice with the per-photo receipt behind one disclosure', () => {
  render(<><ProjectBatchExportStatus view={view} onStop={vi.fn()} detailsElsewhere />
    <ProjectDocumentSelectionResults {...props} result={result} /></>);
  expect(screen.getByText(COPY.requestedPhotos(3))).toBeTruthy();
  const details = document.querySelector('details');
  expect(document.querySelectorAll('details')).toHaveLength(1);
  expect(details?.open).toBe(false);
  expect(screen.queryByText(SELECTION_COPY.summary(0, 0, 0, 0, 0, 3))).toBeNull();
  fireEvent.click(screen.getByText(COPY.details));
  expect(details?.open).toBe(true);
  expect(screen.getByText('“Photo 0”')).toBeTruthy();
});

it('keeps export failures visible and exposes their per-photo reasons without a disclosure', () => {
  render(<><ProjectBatchExportStatus view={{ ...view, failed: 1, requested: 2, firstFailure: 'File cannot be read' }} onStop={vi.fn()} />
    <ProjectDocumentSelectionResults {...props} result={{ ...result, outcomes: [{ ...result.outcomes[0], status: 'unconfirmed', reason: 'Read denied' }] }} /></>);
  expect(screen.getByRole('alert').textContent).toBe('File cannot be read');
  expect(screen.getByText('Read denied')).toBeTruthy();
  expect(document.querySelector('details')).toBeNull();
});


it('keeps Ask progress in one line with a real Stop action', () => {
  const stop = vi.fn();
  render(<ProjectBatchExportStatus compact view={{ ...view, phase: 'running', processed: 1, requested: 1, current: { id: 'next', title: 'Next photo' } }} onStop={stop} />);
  expect(screen.getByText(COPY.progress(1, 3, 1, 'Next photo'))).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: COPY.running }));
  expect(stop).toHaveBeenCalledOnce();
  expect(screen.queryByText(COPY.notice)).toBeNull();
});
