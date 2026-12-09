import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';

/** The few fields a tile reads from a live look run; everything else is left out on purpose. */
export function fakeRunJob(
  photoIds: readonly string[],
  progress: { nextOrdinal: number; activeOrdinal: number | null },
  status: 'running' | 'queued' | 'paused' | 'succeeded' = 'running',
  projectId = 'project',
): AutomationJobRecord {
  return {
    id: 'job-1', status, lease: status === 'running' ? { ownerId: 'o', fencingEpoch: 1, expiresAt: 1 } : null,
    plan: { kind: 'project-method-v1', target: { kind: 'project', projectId }, attachments: [],
      projectMethod: { targets: photoIds.map(documentRefId => ({ documentRefId })) } },
    batchSummary: { total: photoIds.length, completed: progress.nextOrdinal, ...progress },
  } as unknown as AutomationJobRecord;
}
