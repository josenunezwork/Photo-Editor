// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ProjectDocumentSelectionResults } from './ProjectDocumentSelectionResults';
import { PROJECT_BATCH_EXPORT_COPY } from './projectBatchExportCopy';
import { PROJECT_DOCUMENT_SELECTION_COPY as COPY } from './projectDetailCopy';
import type { ProjectDocumentBatchOperation, ProjectDocumentBatchResult, ProjectDocumentOutcome } from './projectDocumentBatch';

const outcome = (id: string, status: ProjectDocumentOutcome['status']): ProjectDocumentOutcome => ({
  target: { id, title: `Photo ${id}`, sourceKind: 'handle' }, status,
});
const resultOf = (...statuses: ProjectDocumentOutcome['status'][]): ProjectDocumentBatchResult => ({
  projectId: 'p', operation: { kind: 'rating', value: 3 }, outcomes: statuses.map((status, index) => outcome(String(index), status)),
});
const operationResultOf = (
  operation: ProjectDocumentBatchOperation,
  ...statuses: ProjectDocumentOutcome['status'][]
): ProjectDocumentBatchResult => ({
  projectId: 'p', operation, outcomes: statuses.map((status, index) => outcome(String(index), status)),
});
const base = {
  removal: null, projectName: 'Catalogue', progress: null, busy: false, returnFocusFallback: () => null,
  isCurrentView: () => true, onRetry: vi.fn(), onDismiss: vi.fn(), onConfirm: async () => true, onClose: vi.fn(),
  onUndoFocusLost: vi.fn(),
};
afterEach(() => { cleanup(); base.onRetry.mockClear(); base.onDismiss.mockClear(); });

it('hides Retry and retry notice when nothing failed', () => {
  render(<ProjectDocumentSelectionResults {...base} result={resultOf('changed', 'no-op')} retryAvailable={false} />);
  expect(screen.queryByRole('button', { name: /^Retry/u })).toBeNull();
  expect(screen.queryByText(COPY.retryNotice)).toBeNull();
});

it('omits the retry notice on expanded non-retryable batches such as clean removal or missing project', () => {
  const { rerender } = render(
    <ProjectDocumentSelectionResults {...base} result={operationResultOf({ kind: 'remove' }, 'changed')} retryAvailable={false} />,
  );
  expect(document.querySelector('details')).toBeNull();
  expect(screen.queryByText(COPY.retryNotice)).toBeNull();

  rerender(
    <ProjectDocumentSelectionResults {...base} result={resultOf('changed', 'missing')} retryAvailable={false} />,
  );
  expect(document.querySelector('details')).toBeNull();
  expect(screen.queryByText(COPY.retryNotice)).toBeNull();
  expect(screen.getByRole('list', { name: COPY.targets })).toBeTruthy();
});

it('collapses clean rating, flag, and clear-product batches into a one-line bar with collapsed Details, Undo, and Dismiss', () => {
  const onUndo = vi.fn();
  const { rerender } = render(
    <ProjectDocumentSelectionResults
      {...base}
      onUndo={onUndo}
      result={operationResultOf({ kind: 'flag', value: 'pick' }, 'changed', 'no-op', 'absent')}
      retryAvailable={false}
    />,
  );
  const region = screen.getByRole('region', { name: COPY.results });
  const status = screen.getByRole('status');
  expect(region.contains(status)).toBe(true);
  expect(status.getAttribute('aria-live')).toBe('polite');
  const summary = COPY.summary(1, 2, 0, 0, 0, 0);
  expect(status.textContent).toContain(`${COPY.resultKinds.flag} · ${COPY.pick}`);
  expect(status.textContent).toContain(summary);
  // Summary is announced inside the compact bar only, never duplicated above it.
  expect(screen.getAllByText(summary)).toHaveLength(1);
  expect(screen.queryByText(COPY.retryNotice)).toBeNull();

  const details = region.querySelector('details');
  expect(details).not.toBeNull();
  expect(details?.open).toBe(false);
  const list = region.querySelector(`ul[aria-label="${COPY.targets}"]`);
  expect(list).not.toBeNull();
  expect(details?.contains(list)).toBe(true);

  fireEvent.click(screen.getByRole('button', { name: COPY.undoMarks }));
  expect(onUndo).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: COPY.dismiss }));
  expect(base.onDismiss).toHaveBeenCalledOnce();

  expect(screen.queryByText(PROJECT_BATCH_EXPORT_COPY.details)).toBeNull();
  fireEvent.click(screen.getByText(COPY.resultDetails));
  expect(details?.open).toBe(true);
  expect(screen.getByText('“Photo 0”')).toBeTruthy();

  rerender(
    <ProjectDocumentSelectionResults
      {...base}
      onUndo={onUndo}
      result={operationResultOf({ kind: 'clear-product' }, 'changed')}
      retryAvailable={false}
    />,
  );
  expect(screen.getByRole('status').textContent).toContain(COPY.resultKinds['clear-product']);
  expect(region.querySelector('details')).not.toBeNull();
});

it('keeps the expanded Results list with Try Failed Again and retry notice when any outcome is unconfirmed', () => {
  render(<ProjectDocumentSelectionResults {...base} result={resultOf('changed', 'unconfirmed')} retryAvailable />);
  expect(document.querySelector('details')).toBeNull();
  expect(screen.getByRole('region', { name: COPY.results })).toBeTruthy();
  expect(screen.getByRole('list', { name: COPY.targets })).toBeTruthy();
  expect(screen.getByRole('button', { name: COPY.retry })).toBeTruthy();
  expect(screen.getByText(COPY.retryNotice)).toBeTruthy();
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

it('says one reason once when it stopped every photo', () => {
  const full = 'Storage is full.';
  const base3 = operationResultOf({ kind: 'export', scope: 'all' } as ProjectDocumentBatchOperation, 'unconfirmed', 'skipped', 'skipped');
  const reasons = [full, full, 'The file could not be read.'];
  render(<ProjectDocumentSelectionResults {...base} retryAvailable
    result={{ ...base3, outcomes: base3.outcomes.map((entry, index) => ({ ...entry, reason: reasons[index] })) }} />);
  expect(screen.getAllByText(full)).toHaveLength(1);
  expect(screen.getByText('The file could not be read.')).toBeTruthy();
  expect(screen.getByRole('list', { name: COPY.targets }).querySelectorAll('li')).toHaveLength(3);
});

it('the second click of a double click on Try Failed Again does not undo the marks it just made, and Undo does not mark again', () => {
  vi.useFakeTimers();
  try {
    const onUndo = vi.fn();
    const bar = (undo: boolean) => <ProjectDocumentSelectionResults {...base} result={resultOf('changed', 'unconfirmed')} retryAvailable {...(undo ? { onUndo } : {})} />;
    const { rerender } = render(bar(false));
    for (const [undo, name, acted] of [[true, COPY.undoMarks, onUndo], [false, COPY.retry, base.onRetry]] as const) {
      rerender(bar(undo));
      const button = screen.getByRole('button', { name });
      act(() => { vi.advanceTimersByTime(100); });
      expect(button.getAttribute('aria-disabled')).toBe('true');
      fireEvent.click(button);
      expect(acted).not.toHaveBeenCalled();
      act(() => { vi.advanceTimersByTime(700); });
      fireEvent.click(button);
      expect(acted).toHaveBeenCalledTimes(1);
    }
  } finally { vi.useRealTimers(); }
});
