import { expect, it } from 'vitest';
import { STALE_PROJECT_LOOK_MESSAGE } from '@/lib/automation/project/jobs/projectMethodStaleResult';
import type { AutomationJobItem, AutomationJobRecord, AutomationJobStatus } from '@/lib/automation/project/jobs/types';
import { PROJECT_CARD_COPY as COPY } from './projectCardCopy';
import {
  projectCullWaiting,
  projectMethodWaiting,
  projectNewLookPhotos,
  projectStaleLookWaiting,
  projectWaitingMethod,
  projectWaitingMethodsFlow,
  resolveProjectWaitingPair,
  resolveProjectWaitingReview,
  selectProjectWaitingReview,
  type ProjectWaiting,
} from './projectWaitingModel';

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

it('stops counting ready or needs-check items as waiting once their photo head or version count changes', () => {
  const job: AutomationJobRecord = {
    id: 'run-a',
    status: 'succeeded',
    createdAt: 2,
    plan: {
      projectMethod: {
        targets: [
          { documentRefId: '0', headTileDocumentId: 'tile-0', revisionAtAdd: 1, versionCount: 0, sourceJson: '{}' },
          { documentRefId: '1', headTileDocumentId: 'tile-1', revisionAtAdd: 1, versionCount: 0, sourceJson: '{}' },
          { documentRefId: '2', headTileDocumentId: 'tile-2', revisionAtAdd: 1, versionCount: 0, sourceJson: '{}' },
        ],
      },
    },
  } as unknown as AutomationJobRecord;
  const items = rows('changed', 'changed', 'skipped');
  const initialProject = {
    documents: [0, 1, 2].map(index => ({
      id: String(index),
      title: `Photo ${index}`,
      width: 100,
      height: 100,
      layerCount: 1,
      thumbnail: null,
      addedAt: 1,
      revisionAtAdd: 1,
      source: { kind: 'snapshot' as const, tileDocumentId: `tile-${index}` },
      versions: [],
    })),
  };

  expect(projectMethodWaiting(job, items, undefined, initialProject)).toEqual({
    label: COPY.ready(2),
    destination: { kind: 'review', jobId: 'run-a', section: 'ready' },
  });

  // Photo 1 gets another look kept or a crop saved, so only photo 0 remains ready.
  const oneReadyEdited = {
    documents: initialProject.documents.map(doc =>
      doc.id === '1'
        ? {
            ...doc,
            revisionAtAdd: 2,
            source: { kind: 'snapshot' as const, tileDocumentId: 'tile-1-cropped' },
            versions: [{ id: 'v-crop', tileDocumentId: 'tile-1', savedAt: 3, estimatedBytes: 50, revisionAtSave: 1 }],
          }
        : doc),
  };
  expect(projectMethodWaiting(job, items, undefined, oneReadyEdited)).toEqual({
    label: COPY.ready(1),
    destination: { kind: 'review', jobId: 'run-a', section: 'ready' },
  });

  // Photo 0 is also edited, leaving only photo 2 (needs-check) unedited -> falls through to checks(1).
  const bothReadyEdited = {
    documents: oneReadyEdited.documents.map(doc =>
      doc.id === '0'
        ? {
            ...doc,
            revisionAtAdd: 4,
            source: { kind: 'snapshot' as const, tileDocumentId: 'tile-0-look-b' },
            versions: [{ id: 'v-look-b', tileDocumentId: 'tile-0', savedAt: 4, estimatedBytes: 50, revisionAtSave: 1 }],
          }
        : doc),
  };
  expect(projectMethodWaiting(job, items, undefined, bothReadyEdited)).toEqual({
    label: COPY.checks(1),
    destination: { kind: 'review', jobId: 'run-a', section: 'checks' },
  });

  // Once photo 2 is also edited (or restored with an archived version on the shelf), nothing in this run is waiting.
  const allEditedOrRestored = {
    documents: bothReadyEdited.documents.map(doc =>
      doc.id === '2'
        ? {
            ...doc,
            versions: [{ id: 'v-outgoing', tileDocumentId: 'tile-2-replaced', savedAt: 5, estimatedBytes: 50, revisionAtSave: 1 }],
          }
        : doc),
  };
  expect(projectMethodWaiting(job, items, undefined, allEditedOrRestored)).toBeNull();

  // Removing a Ready photo from the project must not count it as Ready (3 -> 2 on replace, stays 2 on remove).
  const threeReadyItems = rows('changed', 'changed', 'changed');
  expect(projectMethodWaiting(job, threeReadyItems, undefined, initialProject)).toEqual({
    label: COPY.ready(3),
    destination: { kind: 'review', jobId: 'run-a', section: 'ready' },
  });
  const removedOne = {
    documents: initialProject.documents.filter(doc => doc.id !== '1'),
  };
  expect(projectMethodWaiting(job, threeReadyItems, undefined, removedOne)).toEqual({
    label: COPY.ready(2),
    destination: { kind: 'review', jobId: 'run-a', section: 'ready' },
  });
  expect(projectMethodWaiting(job, threeReadyItems, undefined, { documents: [] })).toBeNull();
});

it('R7 selects the newest run that still has unkept Ready results ahead of newer finished runs without Ready photos', async () => {
  const oldestReady = { ...application('succeeded', 10), id: 'run-10' };
  const middleReady = { ...application('succeeded', 20), id: 'run-20' };
  const newestChecks = { ...application('succeeded', 30), id: 'run-30' };
  const newestKept = { ...application('succeeded', 40), id: 'run-40' };

  const itemsByJobId = new Map<string, readonly AutomationJobItem[]>([
    ['run-10', rows('changed', 'kept', 'kept', 'kept', 'kept')],
    ['run-20', rows('changed', 'changed', 'kept', 'kept', 'kept')],
    ['run-30', rows('skipped', 'kept', 'kept', 'kept', 'kept')],
    ['run-40', rows('kept', 'kept', 'kept', 'kept', 'kept')],
  ]);

  // Among [run-10 (ready), run-20 (ready), run-30 (checks), run-40 (all kept)], newest Ready run (run-20) wins.
  const picked = selectProjectWaitingReview([oldestReady, middleReady, newestChecks, newestKept], itemsByJobId);
  expect(picked.job?.id).toBe('run-20');
  expect(picked.waiting).toEqual({ label: COPY.ready(2), destination: { kind: 'review', jobId: 'run-20', section: 'ready' } });

  // Same behavior through async resolveProjectWaitingReview (stops once it finds the newest Ready run).
  const loaded: string[] = [];
  const resolved = await resolveProjectWaitingReview(
    [oldestReady, middleReady, newestChecks, newestKept],
    async id => {
      loaded.push(id);
      return { items: itemsByJobId.get(id) ?? [], corruptCount: 0 };
    },
  );
  expect(resolved.job?.id).toBe('run-20');
  expect(resolved.waiting?.destination).toEqual({ kind: 'review', jobId: 'run-20', section: 'ready' });
  expect(loaded).toEqual(['run-40', 'run-30', 'run-20']);
});

it('surfaces new photos ahead of lingering checks with checks as secondary while keeping live, ready, stopped, and stale first', () => {
  const progress: ProjectWaiting = { label: COPY.preparing(2, 5), destination: { kind: 'review', jobId: 'j', section: 'progress' } };
  const ready: ProjectWaiting = { label: COPY.ready(2), destination: { kind: 'review', jobId: 'j', section: 'ready' } };
  const stopped: ProjectWaiting = { label: COPY.stopped(2, 5), destination: { kind: 'review', jobId: 'j', section: 'stopped' } };
  const checks: ProjectWaiting = { label: COPY.checks(16), destination: { kind: 'review', jobId: 'j', section: 'checks' } };
  const stale: ProjectWaiting = { label: COPY.staleLook('White'), destination: { kind: 'stale-look', methodId: 'white' } };
  const newPhotos: ProjectWaiting = {
    label: COPY.newPhotos(5, 'White'),
    destination: { kind: 'new-photos', methodId: 'white', photoIds: ['n1', 'n2', 'n3', 'n4', 'n5'], signature: 'sig-5' },
  };

  expect(resolveProjectWaitingPair({ reviewWaiting: progress, staleWaiting: stale, visibleNewWaiting: newPhotos }))
    .toEqual({ waiting: progress, secondaryWaiting: null });
  expect(resolveProjectWaitingPair({ reviewWaiting: ready, staleWaiting: null, visibleNewWaiting: newPhotos }))
    .toEqual({ waiting: ready, secondaryWaiting: null });
  expect(resolveProjectWaitingPair({ reviewWaiting: stopped, staleWaiting: null, visibleNewWaiting: newPhotos }))
    .toEqual({ waiting: stopped, secondaryWaiting: null });
  expect(resolveProjectWaitingPair({ reviewWaiting: ready, staleWaiting: null, visibleNewWaiting: newPhotos, replacedOnlyMode: true }))
    .toEqual({ waiting: newPhotos, secondaryWaiting: ready });
  expect(resolveProjectWaitingPair({ reviewWaiting: checks, staleWaiting: stale, visibleNewWaiting: newPhotos }))
    .toEqual({ waiting: checks, secondaryWaiting: null });
  expect(resolveProjectWaitingPair({ reviewWaiting: null, staleWaiting: stale, visibleNewWaiting: newPhotos }))
    .toEqual({ waiting: stale, secondaryWaiting: null });
  expect(resolveProjectWaitingPair({ reviewWaiting: checks, staleWaiting: null, visibleNewWaiting: newPhotos }))
    .toEqual({ waiting: newPhotos, secondaryWaiting: checks });
  expect(resolveProjectWaitingPair({ reviewWaiting: checks, staleWaiting: null, visibleNewWaiting: null }))
    .toEqual({ waiting: checks, secondaryWaiting: null });
});
