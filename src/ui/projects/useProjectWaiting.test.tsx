// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectWaiting } from './projectWaitingModel';

// Each ledger read resolves only when the test says so, to hold the hook between a job change and its read.
const reads = vi.hoisted(() => [] as { resolve: () => void; reject: () => void }[]);
vi.mock('./projectWaitingModel', async importOriginal => ({
  ...await importOriginal<typeof import('./projectWaitingModel')>(),
  resolveProjectWaitingReview: () => new Promise((resolve, reject) => {
    reads.push({ resolve: () => resolve({ ledgers: new Map() }), reject });
  }),
  selectProjectWaitingReview: (jobs: readonly AutomationJobRecord[]) => ({
    waiting: jobs[0]!.status === 'running'
      ? { label: 'Preparing 13 of 14…', destination: { kind: 'review', jobId: 'job', section: 'progress' } } satisfies ProjectWaiting
      : { label: '14 ready to keep', destination: { kind: 'review', jobId: 'job', section: 'ready' } } satisfies ProjectWaiting,
    secondaryWaiting: null,
  }),
}));

import { useProjectWaiting } from './useProjectWaiting';

const project = { id: 'p', createdAt: 1, documents: [] } as unknown as LibraryProject;
const job = (status: string, updatedAt: number) => ({ id: 'job', status, updatedAt, batchSummary: { processed: updatedAt } }) as unknown as AutomationJobRecord;

afterEach(() => { cleanup(); reads.length = 0; });

it('keeps the last stage while a job change is being read, so the band never flashes an earlier one', async () => {
  const { result, rerender } = renderHook(({ jobs }) => useProjectWaiting(project, { jobs }), { initialProps: { jobs: [job('running', 1)] } });
  await act(async () => { reads.at(-1)!.resolve(); });
  expect(result.current.waiting?.label).toBe('Preparing 13 of 14…');
  rerender({ jobs: [job('succeeded', 2)] });
  expect(result.current.waiting?.label).toBe('Preparing 13 of 14…');
  await act(async () => { reads.at(-1)!.resolve(); });
  expect(result.current.waiting?.label).toBe('14 ready to keep');
});

it('drops the held stage when the read fails', async () => {
  const { result, rerender } = renderHook(({ jobs }) => useProjectWaiting(project, { jobs }), { initialProps: { jobs: [job('running', 1)] } });
  await act(async () => { reads.at(-1)!.resolve(); });
  rerender({ jobs: [job('succeeded', 2)] });
  await act(async () => { reads.at(-1)!.reject(); });
  expect(result.current.waiting).toBeNull();
});
