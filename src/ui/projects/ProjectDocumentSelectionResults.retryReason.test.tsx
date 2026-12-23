// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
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
afterEach(() => { cleanup(); base.onRetry.mockClear(); base.onDismiss.mockClear(); });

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
