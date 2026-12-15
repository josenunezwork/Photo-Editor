// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ProjectDocumentSelectionResults } from './ProjectDocumentSelectionResults';
import { PROJECT_DOCUMENT_SELECTION_COPY as COPY } from './projectDetailCopy';
import type { ProjectDocumentBatchResult, ProjectDocumentOutcome } from './projectDocumentBatch';

const outcome = (id: string, status: ProjectDocumentOutcome['status']): ProjectDocumentOutcome => ({
  target: { id, title: `Photo ${id}`, sourceKind: 'handle' }, status,
});
const resultOf = (...statuses: ProjectDocumentOutcome['status'][]): ProjectDocumentBatchResult => ({
  projectId: 'p', operation: { kind: 'rating', value: 3 }, outcomes: statuses.map((status, index) => outcome(String(index), status)),
});
const base = {
  removal: null, projectName: 'Catalogue', progress: null, busy: false, returnFocusFallback: () => null,
  isCurrentView: () => true, onRetry: vi.fn(), onDismiss: vi.fn(), onConfirm: async () => true, onClose: vi.fn(),
  onUndoFocusLost: vi.fn(),
};
afterEach(() => { cleanup(); base.onRetry.mockClear(); });

it('hides Retry when nothing failed', () => {
  render(<ProjectDocumentSelectionResults {...base} result={resultOf('changed', 'no-op')} retryAvailable={false} />);
  expect(screen.queryByRole('button', { name: /^Retry/u })).toBeNull();
});

it('says why Retry is unavailable and does not retry when the failed photos are gone', () => {
  render(<ProjectDocumentSelectionResults {...base} result={resultOf('changed', 'unconfirmed')} retryAvailable={false} />);
  const retry = screen.getByRole('button', { name: new RegExp(COPY.retryUnavailable, 'u') });
  expect(retry.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(retry);
  expect(base.onRetry).not.toHaveBeenCalled();
});

it('leaves an available Retry unchanged', () => {
  render(<ProjectDocumentSelectionResults {...base} result={resultOf('unconfirmed')} retryAvailable />);
  const retry = screen.getByRole('button', { name: COPY.retry });
  expect(retry.getAttribute('aria-disabled')).toBeNull();
  expect((retry as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(retry);
  expect(base.onRetry).toHaveBeenCalledOnce();
});

it('keeps Retry plainly disabled while busy', () => {
  render(<ProjectDocumentSelectionResults {...base} busy result={resultOf('unconfirmed')} retryAvailable />);
  expect((screen.getByRole('button', { name: COPY.retry }) as HTMLButtonElement).disabled).toBe(true);
});
