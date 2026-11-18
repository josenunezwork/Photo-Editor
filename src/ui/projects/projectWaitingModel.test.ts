import { expect, it } from 'vitest';
import { STALE_PROJECT_LOOK_MESSAGE } from '@/lib/automation/project/jobs/projectMethodStaleResult';
import type { AutomationJobItem, AutomationJobRecord, AutomationJobStatus } from '@/lib/automation/project/jobs/types';
import { PROJECT_CARD_COPY as COPY } from './projectCardCopy';
import { projectCullWaiting, projectMethodWaiting, projectNewLookPhotos, projectStaleLookWaiting, projectWaitingMethod, projectWaitingMethodsFlow } from './projectWaitingModel';

function application(status: AutomationJobStatus, createdAt = 2): AutomationJobRecord {
  return { id: 'a', status, createdAt, plan: { projectMethod: { targets: Array.from({ length: 5 }, (_, ordinal) => ({ documentRefId: String(ordinal) })) } },
    batchSummary: { processed: 90, needsCheck: 99, nextOrdinal: 120 },
  } as unknown as AutomationJobRecord;
}
function rows(...states: ('changed' | 'kept' | 'undone' | 'skipped' | 'pending')[]): AutomationJobItem[] {
  return states.map((state, ordinal) => ({
    ordinal, documentRefId: String(ordinal), status: state === 'skipped' || state === 'pending' ? state : 'succeeded',
    methodResult: state === 'skipped' || state === 'pending' ? undefined : {},
    methodKeep: state === 'kept' || state === 'undone' ? { state } : undefined,
  } as unknown as AutomationJobItem));
}

it('prioritizes live progress, ready photos, a stop, and checks in that order', () => {
  const settled = rows('changed', 'kept', 'undone', 'skipped', 'pending');
  expect(projectMethodWaiting(application('running'), settled)).toEqual({ label: COPY.preparing(4, 5), destination: { kind: 'review', jobId: 'a', section: 'progress' } });
  expect(projectMethodWaiting(application('interrupted'), settled)).toEqual({ label: COPY.ready(1), destination: { kind: 'review', jobId: 'a', section: 'ready' } });
  const kept = rows('kept', 'kept', 'undone', 'skipped', 'pending');
  expect(projectMethodWaiting(application('interrupted'), kept)).toEqual({ label: COPY.stopped(4, 5), destination: { kind: 'review', jobId: 'a', section: 'stopped' } });
  const completed = rows('kept', 'kept', 'undone', 'skipped', 'skipped');
  expect(projectMethodWaiting(application('succeeded'), completed)).toEqual({ label: COPY.checks(2), destination: { kind: 'review', jobId: 'a', section: 'checks' } });
  expect(projectMethodWaiting(application('succeeded'), rows('kept', 'kept', 'undone', 'kept', 'undone'))).toBeNull();
});

it('opens a currently applying look ahead of a more recent finished one', () => {
  const live = application('queued');
  expect(projectWaitingMethod([application('succeeded', 10), live])).toBe(live);
});

it('targets the Cull filter and only calls photos new if no saved look has tried them', () => {
  expect(projectCullWaiting({ allPhotos: true, rejects: 1, unflagged: 2 }, 5)?.destination).toEqual({ kind: 'cull', flag: 'reject' });
  expect(projectCullWaiting({ allPhotos: true, rejects: 0, unflagged: 2 }, 5)?.destination).toEqual({ kind: 'cull', flag: 'unflagged' });
  const looks = [{ methodId: 'a', name: 'White', stale: false }, { methodId: 'b', name: 'Grey', stale: false }];
  const coverage = (newPhotoIds: string[]) => ({ kept: 1, total: 3, prepared: 0, newPhotoIds });
  expect(projectNewLookPhotos(looks, new Map([['a', coverage(['fresh', 'old'])], ['b', coverage(['fresh'])]])))
    .toEqual({ photoIds: ['fresh'], look: undefined });
});

it('routes a stale waiting line to the saved look and never offers it for new photos', () => {
  const stale = { methodId: 'a', name: 'White', stale: true };
  const current = { methodId: 'b', name: 'Grey', stale: false };
  const coverage = new Map([[stale.methodId, { kept: 1, total: 2, prepared: 0, newPhotoIds: ['fresh'] }],
    [current.methodId, { kept: 0, total: 2, prepared: 0, newPhotoIds: ['previous', 'fresh'] }]]);
  expect(projectNewLookPhotos([stale], coverage)).toEqual({ photoIds: [], look: undefined });
  expect(projectNewLookPhotos([stale, current], coverage)).toEqual({ photoIds: ['fresh'], look: current });
  const waiting = projectStaleLookWaiting([current, stale])!;
  expect(waiting.label).toBe(COPY.staleLook(stale.name));
  expect(projectWaitingMethodsFlow(waiting.destination)).toEqual({ reviewJobId: null, staleLookId: stale.methodId });
});

it('offers retry after a stale run once its available results and actual checks are resolved', () => {
  const base = application('failed');
  const job: AutomationJobRecord = {
    ...base, status: 'failed', lease: null, plan: { ...base.plan, recipeId: 'studio' },
    outcome: { kind: 'failed', completedAt: 3, error: STALE_PROJECT_LOOK_MESSAGE },
  };
  const looks = [{ methodId: 'studio', name: 'Studio Grey', stale: true }];
  const stale = { ...rows('skipped')[0]!, ordinal: 2, documentRefId: '2',
    methodFailureJson: JSON.stringify({ failures: ['local-capability-mismatch'] }) };
  const results = [rows('changed')[0]!, rows('kept', 'skipped')[1]!, stale];
  expect(projectMethodWaiting(job, results, looks)?.label).toBe(COPY.ready(1));
  results[0] = rows('kept')[0]!;
  expect(projectMethodWaiting(job, results, looks)?.label).toBe(COPY.checks(1));
  results[1] = rows('kept', 'kept')[1]!;
  expect(projectMethodWaiting(job, results, looks)).toEqual(projectStaleLookWaiting(looks));
  expect(projectMethodWaiting(application('interrupted'), results, looks)?.label).toBe(COPY.stopped(3, 5));
});
