// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectMethodGroupDecision } from './ProjectMethodGroupDecision';
import { captureGroupDecision } from './projectMethodGroupDecisions';
import { PROJECT_METHOD_GROUP_DECISION_COPY as COPY } from './projectMethodGroupDecisionCopy';

const snapshot = captureGroupDecision('job', 'reason', 'original', [{
  ordinal: 0, documentRefId: 'a', recordedHead: { headTileDocumentId: 'head-a', revisionAtAdd: 1, versionCount: 0 },
}]);
const props = { snapshot, returnFocus: vi.fn() };

afterEach(cleanup);

it('shows Saving while pending, keeps width, then closes on success', async () => {
  let settle = null as ((value: null) => void) | null;
  const onClose = vi.fn();
  const onConfirm = vi.fn(() => new Promise<null>(resolve => { settle = resolve; }));
  render(<ProjectMethodGroupDecision {...props} busy={false} onClose={onClose} onConfirm={onConfirm} />);
  const confirm = screen.getByRole('button', { name: COPY.original(1) });
  const width = (confirm as HTMLElement).style.minWidth;
  expect(width).not.toBe('');
  fireEvent.click(confirm);
  expect(confirm.textContent).toBe(COPY.saving);
  expect((confirm as HTMLElement).style.minWidth).toBe(width);
  expect(screen.getByRole('status').textContent).toBe(COPY.savingStatus(1));
  expect(document.querySelector('[data-group-decision-saving]')).toBeTruthy();
  expect((confirm as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: COPY.cancel }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.keyDown(confirm, { key: 'Escape' });
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => settle?.(null));
  expect(onClose).toHaveBeenCalledOnce();
});

it('clears the status on a storage error and focuses Cancel', async () => {
  const onConfirm = vi.fn().mockRejectedValue(new Error('x'));
  render(<ProjectMethodGroupDecision {...props} busy={false} onClose={vi.fn()} onConfirm={onConfirm} />);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.original(1) })); });
  expect(screen.getByRole('alert').textContent).toBe(COPY.storage);
  expect(screen.queryByRole('status')).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.cancel }));
});

it('explains why confirm is disabled while the Review is busy', () => {
  render(<ProjectMethodGroupDecision {...props} busy onClose={vi.fn()} onConfirm={vi.fn()} />);
  const confirm = screen.getByRole('button', { name: COPY.original(1) });
  expect((confirm as HTMLButtonElement).disabled).toBe(true);
  const line = document.querySelector('[data-group-decision-waiting]');
  expect(line?.textContent).toBe(COPY.waitingBusy);
  expect(confirm.getAttribute('aria-describedby')).toBe(line?.id);
});
