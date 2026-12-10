import { expect, it } from 'vitest';
import { projectMethodWorkerRetryNote } from '@/lib/automation/project/jobs/projectMethodBatchPool';
import type { AutomationJobEventRecord } from '@/lib/automation/project/jobs/types';
import { projectMethodRetriedCount, projectMethodSavedRetries } from './projectMethodRetryCount';

const event = (sequence: number, payload: AutomationJobEventRecord['payload']): AutomationJobEventRecord => ({ jobId: 'job', sequence, createdAt: 1, payload });

it('reads each retried photo once from the saved notes and ignores every other event', () => {
  const saved = projectMethodSavedRetries([
    event(1, { type: 'info', message: projectMethodWorkerRetryNote(4) }),
    event(2, { type: 'warning', message: projectMethodWorkerRetryNote(5) }),
    event(3, { type: 'info', message: 'It continued on its own.' }),
    event(4, { type: 'control', request: 'pause', requestedBy: 'person' }),
    event(5, { type: 'info', message: projectMethodWorkerRetryNote(4) }),
    event(6, { type: 'info', message: projectMethodWorkerRetryNote(0) }),
  ]);
  expect([...saved].sort()).toEqual([0, 4]);
});

it('joins the saved photos with the running tab’s own, counting each photo once', () => {
  expect(projectMethodRetriedCount(new Set(), [])).toBe(0);
  expect(projectMethodRetriedCount(new Set([1, 3]), [])).toBe(2);
  expect(projectMethodRetriedCount(new Set(), [1, 3, 3])).toBe(2);
  expect(projectMethodRetriedCount(new Set([1]), [1, 3])).toBe(2);
  expect(projectMethodRetriedCount(new Set([1, 3]), [1, 3])).toBe(2);
});
