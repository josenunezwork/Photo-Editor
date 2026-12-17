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

it('keeps focus on the confirm button while saving, marks it aria-disabled and runs the save once', async () => {
  let settle = null as ((value: null) => void) | null;
  const onConfirm = vi.fn(() => new Promise<null>(resolve => { settle = resolve; }));
  render(<ProjectMethodGroupDecision busy={false} onClose={vi.fn()} onConfirm={onConfirm} returnFocus={vi.fn()} snapshot={snapshot} />);
  const confirm = screen.getByRole('button', { name: COPY.original(1) }) as HTMLButtonElement;
  confirm.focus();
  fireEvent.click(confirm);
  expect(document.activeElement).toBe(confirm);
  expect(confirm.disabled).toBe(false);
  expect(confirm.getAttribute('aria-disabled')).toBe('true');
  const cancel = screen.getByRole('button', { name: COPY.cancel }) as HTMLButtonElement;
  expect(cancel.disabled).toBe(false);
  expect(cancel.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(confirm);
  expect(onConfirm).toHaveBeenCalledTimes(1);
  await act(async () => settle?.(null));
});

it('a guarded click on Cancel while saving does not close', async () => {
  let settle = null as ((value: null) => void) | null;
  const onClose = vi.fn();
  const onConfirm = vi.fn(() => new Promise<null>(resolve => { settle = resolve; }));
  render(<ProjectMethodGroupDecision busy={false} onClose={onClose} onConfirm={onConfirm} returnFocus={vi.fn()} snapshot={snapshot} />);
  fireEvent.click(screen.getByRole('button', { name: COPY.original(1) }));
  fireEvent.click(screen.getByRole('button', { name: COPY.cancel }));
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => settle?.(null));
});
