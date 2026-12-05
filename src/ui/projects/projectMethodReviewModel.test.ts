import { expect, it } from 'vitest';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import { DEFAULT_AUTOMATION_JOBS_POLICY, type AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { projectMethodReviewInterruptedResumable, projectMethodReviewResumable } from './projectMethodReviewModel';

const job = (patch: object = {}, summary: object | null = {}) => ({
  status: 'interrupted', lease: null, attempts: [{}, {}], plan: { kind: PROJECT_METHOD_JOB_KIND },
  batchSummary: summary && { nextOrdinal: 83, activeOrdinal: null, resumeSafety: 'safe', ...summary },
  ...patch,
}) as unknown as AutomationJobRecord;
const lease = { ownerId: 'tab', fencingEpoch: 1, expiresAt: 99 };

it.each([
  ['paused, no lease', job({ status: 'paused' }), true, false],
  ['paused without a summary', job({ status: 'paused' }, null), true, false],
  ['paused under a lease', job({ status: 'paused', lease }), false, false],
  ['interrupted and safe', job(), true, true],
  ['interrupted and uncertain', job({}, { resumeSafety: 'uncertain' }), false, false],
  ['interrupted with no summary', job({}, null), false, false],
  ['interrupted mid-photo', job({}, { activeOrdinal: 83 }), false, false],
  ['interrupted under a lease', job({ lease }), false, false],
  ['interrupted of another kind', job({ plan: { kind: 'project-batch-v1' } }), false, false],
  ['interrupted at the attempt limit', job({ attempts: Array(DEFAULT_AUTOMATION_JOBS_POLICY.maxAttemptsPerJob).fill({}) }), false, false],
  ...(['running', 'queued', 'failed', 'cancelled', 'succeeded'] as const).map(status =>
    [status, job({ status }), false, false] as [string, AutomationJobRecord, boolean, boolean]),
] as const)('%s', (_name, record, resumable, interrupted) => {
  expect(projectMethodReviewResumable(record)).toBe(resumable);
  expect(projectMethodReviewInterruptedResumable(record)).toBe(interrupted);
});
