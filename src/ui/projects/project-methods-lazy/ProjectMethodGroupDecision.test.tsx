// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectMethodGroupDecision } from './ProjectMethodGroupDecision';
import { captureGroupDecision } from './projectMethodGroupDecisions';
import { PROJECT_METHOD_GROUP_DECISION_COPY as COPY } from './projectMethodGroupDecisionCopy';

const snapshot = captureGroupDecision('job', 'reason', 'original', [{
  ordinal: 0, documentRefId: 'a', recordedHead: { headTileDocumentId: 'head-a', revisionAtAdd: 1, versionCount: 0 },
}]);

afterEach(cleanup);

it('explains unedited originals, initially focuses Cancel and consumes Escape at this layer', () => {
  const onClose = vi.fn();
  const onConfirm = vi.fn();
  const outerEscape = vi.fn();
  document.addEventListener('keydown', outerEscape);
  try {
    render(<ProjectMethodGroupDecision {...{ snapshot, onClose, onConfirm }} busy={false} returnFocus={vi.fn()} />);
    expect(screen.getByText(COPY.originalEffect(1))).toBeTruthy();
    const cancel = screen.getByRole('button', { name: COPY.cancel });
    expect(document.activeElement).toBe(cancel);
    fireEvent.keyDown(cancel, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
    expect(outerEscape).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  } finally {
    document.removeEventListener('keydown', outerEscape);
  }
});

it('guards double confirmation and allows retry after a failed write', async () => {
  let settle = null as ((reason: 'storage') => void) | null;
  const onConfirm = vi.fn()
    .mockImplementationOnce(() => new Promise(resolve => { settle = resolve; }))
    .mockResolvedValueOnce(null);
  const onClose = vi.fn();
  render(<ProjectMethodGroupDecision {...{ snapshot, onClose, onConfirm }} busy={false} returnFocus={vi.fn()} />);
  const confirm = screen.getByRole('button', { name: COPY.original(1) });
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  expect(onConfirm).toHaveBeenCalledExactlyOnceWith(snapshot);
  await act(async () => settle?.('storage'));
  expect(screen.getByRole('alert').textContent).toBe(COPY.storage);
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(confirm); });
  expect(onConfirm).toHaveBeenCalledTimes(2);
  expect(onClose).toHaveBeenCalledOnce();
});
