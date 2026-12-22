// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { RunStarterNote } from './RunStarterNote';

const readRunBinding = vi.hoisted(() => vi.fn());
vi.mock('@/lib/automation/project/record/projectRecordHandle', () => ({ projectRecord: () => ({ readRunBinding }) }));

const look = (status = 'succeeded') => ({ id: 'job-1', status, plan: { kind: 'project-method-v1' } }) as unknown as AutomationJobRecord;
const boundBy = (startedBy: string) => ({ row: { limits: { startedBy } }, unreadable: false });
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
afterEach(() => { cleanup(); readRunBinding.mockReset(); });

it.each([
  ['watch-folder', 'Started by the watched folder'],
  ['schedule', 'Started by the schedule'],
])('names what started a run nobody started: %s', async (startedBy, words) => {
  readRunBinding.mockResolvedValue(boundBy(startedBy));
  render(<RunStarterNote job={look()} />);
  expect(await screen.findByText(words)).toBeTruthy();
});

it('says nothing for a run the person started, one with no binding, or one that cannot be read', async () => {
  for (const answer of [() => Promise.resolve(boundBy('person')), () => Promise.resolve({ row: null, unreadable: true }), () => Promise.reject(new Error('blocked'))]) {
    readRunBinding.mockImplementationOnce(answer);
    const { container } = render(<RunStarterNote job={look()} />);
    await settle();
    expect(container.textContent).toBe('');
    cleanup();
  }
  expect(readRunBinding).toHaveBeenCalledTimes(3);
});

it('reads again when the run moves on, since the binding is written after the job', async () => {
  readRunBinding.mockResolvedValueOnce({ row: null, unreadable: false }).mockResolvedValueOnce(boundBy('watch-folder'));
  const { rerender } = render(<RunStarterNote job={look('queued')} />);
  await settle();
  rerender(<RunStarterNote job={look('running')} />);
  expect(await screen.findByText('Started by the watched folder')).toBeTruthy();
});

it('reads nothing for work that is not a look', async () => {
  render(<RunStarterNote job={{ ...look(), plan: { kind: 'project-batch-v1' } } as unknown as AutomationJobRecord} />);
  await settle();
  expect(readRunBinding).not.toHaveBeenCalled();
});
