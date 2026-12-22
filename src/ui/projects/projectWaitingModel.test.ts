import { describe, expect, it, vi } from 'vitest';
import { readProjectPhotoLookStates } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { STALE_PROJECT_LOOK_MESSAGE } from '@/lib/automation/project/jobs/projectMethodStaleResult';
import type { AutomationJobItem, AutomationJobRecord, AutomationJobStatus } from '@/lib/automation/project/jobs/types';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { PROJECT_CARD_COPY as COPY } from './projectCardCopy';
import { PROJECT_RUN_STATUS_COPY } from './projectRunStatusCopy';
import { EMPTY_PROJECT_PHOTO_QUERY, filterProjectPhotos } from './projectPhotoQueryModel';
import {
  projectCullWaiting,
  projectMethodWaiting,
  projectNewLookPhotos,
  projectStaleLookWaiting,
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

it('reads paused project status without loading the optional Review controls', async () => {
  const loadReviewControls = vi.fn(() => { throw new Error('Review controls are not loaded'); });
  vi.resetModules();
  vi.doMock('@/ui/projects/project-methods-lazy/projectMethodRunControlCopy', loadReviewControls);
  try {
    const { projectMethodWaiting: readWaiting } = await import('./projectWaitingModel');
    expect(readWaiting(application('paused'), rows('pending', 'pending', 'pending', 'pending', 'pending')))
      .toEqual({ label: PROJECT_RUN_STATUS_COPY.paused, compactLabel: COPY.pausedCompact, resumable: true, leftToProcess: 5,
        destination: { kind: 'review', jobId: 'a', section: 'stopped' } });
    expect(loadReviewControls).not.toHaveBeenCalled();
  } finally {
    vi.doUnmock('@/ui/projects/project-methods-lazy/projectMethodRunControlCopy');
    vi.resetModules();
  }
});

it('says a run stopped by a closed tab can resume only when Review offers Resume', () => {
  const kept = rows('kept', 'kept', 'undone', 'skipped', 'pending');
  const interrupted = (patch: object) => ({ ...application('interrupted'), lease: null, attempts: [{}],
    plan: { kind: 'project-method-v1', projectMethod: application('interrupted').plan.projectMethod },
    batchSummary: { nextOrdinal: 4, activeOrdinal: null, resumeSafety: 'safe', ...patch } }) as unknown as AutomationJobRecord;
  expect(projectMethodWaiting(interrupted({}), kept)?.label).toBe(COPY.stoppedResumable(4, 5));
  expect(projectMethodWaiting(interrupted({ resumeSafety: 'uncertain' }), kept)?.label).toBe(COPY.stopped(4, 5));
  expect(projectMethodWaiting(interrupted({ activeOrdinal: 4 }), kept)?.label).toBe(COPY.stopped(4, 5));
});

it('prioritizes live progress, ready photos, a stop, and checks in that order', () => {
  const settled = rows('changed', 'kept', 'undone', 'skipped', 'pending');
  expect(projectMethodWaiting(application('running'), settled)).toEqual({ label: COPY.preparing(4, 5), progress: 0.8, destination: { kind: 'review', jobId: 'a', section: 'progress' } });
  expect(projectMethodWaiting(application('interrupted'), settled)).toEqual({ label: COPY.ready(1), compactLabel: COPY.cardReady(1), readyCount: 1, leftToProcess: 1, destination: { kind: 'review', jobId: 'a', section: 'ready' } });
  const kept = rows('kept', 'kept', 'undone', 'skipped', 'pending');
  expect(projectMethodWaiting(application('interrupted'), kept)).toEqual({ label: COPY.stopped(4, 5), leftToProcess: 1, destination: { kind: 'review', jobId: 'a', section: 'stopped' } });
  const completed = rows('kept', 'kept', 'undone', 'skipped', 'skipped');
  expect(projectMethodWaiting(application('succeeded'), completed)).toEqual({ label: COPY.checks(2), destination: { kind: 'review', jobId: 'a', section: 'checks' } });
  expect(projectMethodWaiting(application('succeeded'), rows('kept', 'kept', 'undone', 'kept', 'undone'))).toBeNull();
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
  expect(projectNewLookPhotos([stale, current], coverage)).toEqual({ photoIds: ['previous', 'fresh'], look: current });
  const waiting = projectStaleLookWaiting([current, stale])!;
  expect(waiting.label).toBe(COPY.staleLook(stale.name));
  expect(waiting.compactLabel).toBe('Look out of date');
  expect(projectWaitingMethodsFlow(waiting.destination)).toEqual({ reviewJobId: null, staleLookId: stale.methodId });
});

it('ignores stale looks when intersecting new-photo coverage across available looks', () => {
  const stale = { methodId: 'stale', name: 'Old White', stale: true };
  const activeA = { methodId: 'a', name: 'White', stale: false };
  const activeB = { methodId: 'b', name: 'Grey', stale: false };
  const coverage = new Map([
    [stale.methodId, { kept: 2, total: 2, prepared: 0, newPhotoIds: [] }],
    [activeA.methodId, { kept: 1, total: 3, prepared: 0, newPhotoIds: ['fresh', 'only-a'] }],
    [activeB.methodId, { kept: 2, total: 3, prepared: 0, newPhotoIds: ['fresh'] }],
  ]);
  expect(projectNewLookPhotos([stale, activeA], coverage)).toEqual({ photoIds: ['fresh', 'only-a'], look: activeA });
  expect(projectNewLookPhotos([stale, activeA, activeB], coverage)).toEqual({ photoIds: ['fresh'], look: undefined });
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

it('counts changed photo heads as checks instead of Ready results', () => {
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
    compactLabel: COPY.cardReady(2), readyCount: 2,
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
    compactLabel: COPY.cardReady(1), readyCount: 1,
    destination: { kind: 'review', jobId: 'run-a', section: 'ready' },
  });

  // After the other Ready photo is edited, all three photos need a check.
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
    label: COPY.checks(3),
    destination: { kind: 'review', jobId: 'run-a', section: 'checks' },
  });

  // Restoring the third photo also invalidates its earlier check receipt.
  const allEditedOrRestored = {
    documents: bothReadyEdited.documents.map(doc =>
      doc.id === '2'
        ? {
            ...doc,
            versions: [{ id: 'v-outgoing', tileDocumentId: 'tile-2-replaced', savedAt: 5, estimatedBytes: 50, revisionAtSave: 1 }],
          }
        : doc),
  };
  expect(projectMethodWaiting(job, items, undefined, allEditedOrRestored)).toMatchObject({ label: COPY.checks(3) });

  // Removing a Ready photo from the project must not count it as Ready (3 -> 2 on replace, stays 2 on remove).
  const threeReadyItems = rows('changed', 'changed', 'changed');
  expect(projectMethodWaiting(job, threeReadyItems, undefined, initialProject)).toEqual({
    label: COPY.ready(3),
    compactLabel: COPY.cardReady(3), readyCount: 3,
    destination: { kind: 'review', jobId: 'run-a', section: 'ready' },
  });
  const removedOne = {
    documents: initialProject.documents.filter(doc => doc.id !== '1'),
  };
  expect(projectMethodWaiting(job, threeReadyItems, undefined, removedOne)).toEqual({
    label: COPY.ready(2),
    compactLabel: COPY.cardReady(2), readyCount: 2,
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
  expect(picked.waiting).toEqual({ label: COPY.ready(2), compactLabel: COPY.cardReady(2), readyCount: 2, destination: { kind: 'review', jobId: 'run-20', section: 'ready' } });

  // The newest Ready run wins, and ledgers from other runs still contribute checks.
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
  expect(resolved.secondaryWaiting).toEqual({ label: COPY.checks(1), destination: { kind: 'review', jobId: 'run-30', section: 'checks' } });
  expect(loaded).toEqual(['run-40', 'run-30', 'run-20', 'run-10']);
});

function reviewPhoto(id: string, head = `tile-${id}`): LibraryDocumentRef {
  return { id, title: id, width: 1000, height: 1000, thumbnail: null, addedAt: 1, layerCount: 1,
    revisionAtAdd: 1, source: { kind: 'snapshot', tileDocumentId: head } };
}

function finishedRun(id: string, createdAt: number, documents: readonly LibraryDocumentRef[], version = '1', digest = `look-${version}`): AutomationJobRecord {
  const base = application('succeeded', createdAt);
  return { ...base, id, plan: { ...base.plan, recipeId: 'white', recipeVersion: version,
    recipeSnapshot: { ...base.plan.recipeSnapshot, name: 'White Catalogue' }, projectMethod: { projectCreatedAt: 1,
      versionJson: JSON.stringify({ contentDigest: digest }), proofJson: '{}', targets: documents.map(ref => ({
        documentRefId: ref.id, headTileDocumentId: ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : null,
        revisionAtAdd: ref.revisionAtAdd ?? null, versionCount: 0, sourceJson: '{}',
      })),
    } } };
}

function reviewItems(documents: readonly LibraryDocumentRef[], checkCount: number): AutomationJobItem[] {
  return documents.map((ref, ordinal) => ({
    ...rows(ordinal < checkCount ? 'skipped' : 'kept')[0]!, ordinal, documentRefId: ref.id, startedAt: 2,
  }));
}

function readyItems(documents: readonly LibraryDocumentRef[]): AutomationJobItem[] {
  return documents.map((ref, ordinal) => ({ ...rows('changed')[0]!, ordinal, documentRefId: ref.id }));
}

it.each(['cancelled', 'paused', 'interrupted'] as const)('counts only the five completed checks from a %s 120-photo run, matching its photo filter', async status => {
  const documents = Array.from({ length: 120 }, (_, index) => reviewPhoto(`photo-${index}`));
  const project = { id: 'project', createdAt: 1, name: 'Catalogue', updatedAt: 1, documents };
  const base = finishedRun('stopped', 2, documents);
  const run = { ...base, lease: null, attempts: [],
    plan: { ...base.plan, kind: 'project-method-v1', target: { kind: 'project', projectId: project.id } },
    batchSummary: { total: 120, completed: 12, processed: 7, skipped: 5, needsCheck: 5, exported: 0,
      nextOrdinal: 12, activeOrdinal: null, activeTimeMs: null, resumeSafety: 'safe' },
  } satisfies Pick<AutomationJobRecord, 'lease' | 'attempts' | 'plan' | 'batchSummary'>;
  const job: AutomationJobRecord = status === 'cancelled'
    ? { ...run, status, outcome: { kind: 'cancelled', completedAt: 3, reason: 'Stopped by the person.' } }
    : { ...run, status, outcome: null };
  const items = documents.map((ref, ordinal) => {
    const [item] = rows(ordinal < 7 ? 'changed' : ordinal < 12 ? 'skipped' : 'pending');
    return { ...item!, ordinal, documentRefId: ref.id, startedAt: ordinal < 12 ? 2 : null };
  });
  const database = {
    list: async () => ({ jobs: [job], corruptCount: 0 }),
    listItems: async () => ({ items, corruptCount: 0 }),
  };
  const lookStates = await readProjectPhotoLookStates(project, database);
  expect(filterProjectPhotos(documents, { ...EMPTY_PROJECT_PHOTO_QUERY, lookState: 'needs-check' }, lookStates))
    .toEqual(documents.slice(7, 12));
  expect(filterProjectPhotos(documents, { ...EMPTY_PROJECT_PHOTO_QUERY, lookState: 'none' }, lookStates))
    .toEqual(documents.slice(12));
  const selection = await resolveProjectWaitingReview([job], database.listItems, undefined, project);
  // A run Review can resume says so, with the ready count, instead of plain ready.
  expect(selection.waiting?.label).toBe(status === 'cancelled' ? COPY.ready(7)
    : status === 'paused' ? COPY.pausedAt(12, 120, 7) : COPY.stoppedAt(12, 120, 7));
  expect(selection.waiting?.leftToProcess).toBe(108);
  expect(selection.secondaryWaiting).toEqual({ label: COPY.checks(5), destination: { kind: 'review', jobId: job.id, section: 'checks' } });
});

it.each(['same run', 'older run'])('offers checks alongside Ready when the checks are in the %s', async location => {
  const ready = reviewPhoto('ready');
  const check = reviewPhoto('check');
  const documents = [ready, check];
  const mixed = location === 'same run';
  const newest = finishedRun('newest', 3, mixed ? documents : [ready]);
  const older = finishedRun('older', 2, [check]);
  const jobs = mixed ? [newest] : [older, newest];
  const checkItems = reviewItems([check], 1);
  const items = new Map([
    [newest.id, [...readyItems([ready]), ...(mixed ? [{ ...checkItems[0]!, ordinal: 1 }] : [])]],
    [older.id, checkItems],
  ]);
  const selected = selectProjectWaitingReview(jobs, items, undefined, { documents });
  expect(selected.waiting).toMatchObject({ label: COPY.ready(1), destination: { jobId: newest.id, section: 'ready' } });
  expect(selected.secondaryWaiting).toEqual({
    label: COPY.checks(1), destination: { kind: 'review', jobId: mixed ? newest.id : older.id, section: 'checks' },
  });
  expect(await resolveProjectWaitingReview(jobs, async id => ({ items: items.get(id)!, corruptCount: 0 }), undefined, { documents }))
    .toMatchObject(selected);
});

it.each([
  { label: 'kept all', newerVersion: '1', newerCount: 2, checkCount: 0, readyCount: 0 },
  { label: 'sent one to checks', newerVersion: '1', newerCount: 1, checkCount: 1, readyCount: 1 },
  { label: 'kept a different look', newerVersion: '2', newerCount: 2, checkCount: 0, readyCount: 2 },
])('counts only applicable older Ready results after a newer run $label', async ({ newerVersion, newerCount, checkCount, readyCount }) => {
  const documents = [reviewPhoto('first'), reviewPhoto('second')];
  const retried = documents.slice(0, newerCount);
  const older = finishedRun('older', 2, documents);
  const newer = finishedRun('newer', 3, retried, newerVersion);
  const items = new Map([[older.id, readyItems(documents)], [newer.id, reviewItems(retried, checkCount)]]);
  const jobs = [older, newer];
  const selected = selectProjectWaitingReview(jobs, items, undefined, { documents });
  if (readyCount) {
    expect(selected.waiting).toMatchObject({ label: COPY.ready(readyCount), destination: { jobId: older.id, section: 'ready' } });
  } else {
    expect(selected.waiting).toBeNull();
  }
  expect(selected.secondaryWaiting).toEqual(checkCount ? {
    label: COPY.checks(checkCount), destination: { kind: 'review', jobId: newer.id, section: 'checks' },
  } : null);
  expect(await resolveProjectWaitingReview(jobs, async id => ({ items: items.get(id)!, corruptCount: 0 }), undefined, { documents }))
    .toMatchObject(selected);
});

it('keeps a known Ready destination when an older ledger cannot be read', async () => {
  const ready = reviewPhoto('ready');
  const check = reviewPhoto('check');
  const newest = finishedRun('newest', 3, [ready]);
  const older = finishedRun('older', 2, [check]);
  const failure = new Error('Ledger unavailable');
  const listItems = async (id: string) => {
    if (id === older.id) throw failure;
    return { items: readyItems([ready]), corruptCount: 0 };
  };
  const resolved = await resolveProjectWaitingReview([older, newest], listItems, undefined, { documents: [ready, check] });
  expect(resolved.waiting?.destination).toEqual({ kind: 'review', jobId: newest.id, section: 'ready' });
  expect(resolved.secondaryWaiting).toBeNull();
  await expect(resolveProjectWaitingReview([older], listItems)).rejects.toBe(failure);
});

it.each([1, 2])('keeps 16 earlier checks and %i later checks reachable by their batch', async laterChecks => {
  const documents = Array.from({ length: 47 }, (_, index) => reviewPhoto(`sku-${index}`));
  const original = documents.slice(0, 42);
  const added = documents.slice(42);
  const older = finishedRun('older', 2, original);
  const later = finishedRun('later', 3, added);
  const ledgers = new Map([[older.id, reviewItems(original, 16)], [later.id, reviewItems(added, laterChecks)]]);
  const result = await resolveProjectWaitingReview([older, later], async id => ({ items: ledgers.get(id)!, corruptCount: 0 }), undefined, { documents });
  expect(result.waiting?.label).toBe(COPY.checks(16 + laterChecks));
  expect(result.waiting?.reviewBatches).toEqual([
    { label: COPY.reviewBatch('White Catalogue', laterChecks, 5), destination: { kind: 'review', jobId: later.id, section: 'checks' } },
    { label: COPY.reviewBatch('White Catalogue', 16, 42), destination: { kind: 'review', jobId: older.id, section: 'checks' } },
  ]);
});

it('uses the newest applicable result for a retry on the same head and compatible look', () => {
  const documents = [reviewPhoto('retried'), reviewPhoto('other')];
  const retried = documents.slice(0, 1);
  const older = finishedRun('older', 2, documents);
  const latest = finishedRun('retry', 3, retried);
  const olderItems = reviewItems(documents, 2);
  const waiting = (job: AutomationJobRecord, items: AutomationJobItem[]) => selectProjectWaitingReview(
    [older, job], new Map([[older.id, olderItems], [job.id, items]]), undefined, { documents },
  ).waiting;
  expect(waiting(latest, reviewItems(retried, 1))).toMatchObject({
    label: COPY.checks(2), reviewBatches: [
      { label: COPY.reviewBatch('White Catalogue', 1, 1), destination: { jobId: 'retry' } },
      { label: COPY.reviewBatch('White Catalogue', 1, 2), destination: { jobId: 'older' } },
    ],
  });
  expect(waiting(latest, reviewItems(retried, 0))).toEqual({ label: COPY.checks(1), destination: { kind: 'review', jobId: 'older', section: 'checks' } });

  const obsolete = finishedRun('retry', 3, [reviewPhoto('retried', 'previous-head')]);
  expect(waiting(obsolete, reviewItems(retried, 0))?.label).toBe(COPY.checks(2));
  const incompatibleVersion = finishedRun('retry', 3, retried, '2');
  expect(waiting(incompatibleVersion, reviewItems(retried, 0))?.label).toBe(COPY.checks(2));
  const incompatibleDigest = finishedRun('retry', 3, retried, '1', 'different-proof');
  expect(waiting(incompatibleDigest, reviewItems(retried, 0))?.label).toBe(COPY.checks(2));
});

it('keeps checks whose failure receipt names the live head and ignores a later stale failure receipt', () => {
  const documents = [reviewPhoto('retried', 'live-head')];
  const original = [reviewPhoto('retried', 'before-edit')];
  const older = finishedRun('older', 2, original);
  const later = finishedRun('later', 3, documents);
  const failure = (headTileDocumentId: string) => [{ ...reviewItems(documents, 1)[0]!,
    methodFailureSourceHead: { headTileDocumentId, revisionAtAdd: 1, versionCount: 0 },
  }];
  expect(selectProjectWaitingReview([older, later], new Map([
    [older.id, failure('live-head')], [later.id, failure('before-edit')],
  ]), undefined, { documents }).waiting).toEqual({
    label: COPY.checks(1), destination: { kind: 'review', jobId: older.id, section: 'checks' },
  });
});

it('routes an edited photo to its stale check until a compatible retry prepares the current head', () => {
  const current = reviewPhoto('edited', 'after-edit');
  const original = reviewPhoto('edited', 'before-edit');
  const stale = finishedRun('stale', 2, [original]);
  const retry = finishedRun('retry', 3, [current]);
  const ledgers = new Map([[stale.id, reviewItems([original], 1)], [retry.id, readyItems([current])]]);
  const project = { documents: [current] };
  expect(selectProjectWaitingReview([stale], ledgers, undefined, project).waiting).toEqual({
    label: COPY.checks(1), destination: { kind: 'review', jobId: stale.id, section: 'checks' },
  });
  const selection = selectProjectWaitingReview([stale, retry], ledgers, undefined, project);
  expect(selection.waiting).toMatchObject({ label: COPY.ready(1), destination: { jobId: retry.id } });
  expect(selection.secondaryWaiting).toBeNull();
});

it.each(['check', 'draft'] as const)('does not ask about an old %s of a photo the person has since fixed by hand', kind => {
  const originals = [reviewPhoto('fixed', 'before-fix'), reviewPhoto('open', 'before-edit')];
  const documents = [reviewPhoto('fixed', 'after-fix'), reviewPhoto('open', 'after-edit')];
  const run = finishedRun('run', 2, originals);
  const ledgers = new Map([[run.id, kind === 'check' ? reviewItems(originals, 2) : readyItems(originals)]]);
  const waiting = (fixed: string[]) => selectProjectWaitingReview([run], ledgers, undefined, { documents }, undefined, new Set(fixed)).waiting;
  expect(waiting([])?.label).toBe(COPY.checks(2));
  expect(waiting(['fixed'])?.label).toBe(COPY.checks(1));
  expect(waiting(['fixed', 'open'])).toBeNull();
});

it('keeps active and stopped recovery ahead of an earlier batch of checks', async () => {
  const documents = [reviewPhoto('older'), reviewPhoto('queued')];
  const older = finishedRun('older', 2, documents.slice(0, 1));
  const newer = finishedRun('newer', 3, documents.slice(1));
  const listItems = async (id: string) => ({
    items: id === older.id ? reviewItems(documents.slice(0, 1), 1) : [], corruptCount: 0,
  });
  const running = { ...newer, status: 'running' as const, lease: { ownerId: 'runner', fencingEpoch: 1, expiresAt: 100 }, outcome: null };
  const active = await resolveProjectWaitingReview([older, running], listItems, undefined, { documents });
  expect(active.waiting?.destination).toEqual({ kind: 'review', jobId: newer.id, section: 'progress' });
  expect([...active.ledgers.keys()]).toEqual([newer.id]);
  const interrupted = { ...newer, status: 'interrupted' as const, lease: null, outcome: null };
  const stopped = await resolveProjectWaitingReview([older, interrupted], listItems, undefined, { documents });
  expect(stopped.waiting?.destination).toEqual({ kind: 'review', jobId: newer.id, section: 'stopped' });
});

it('surfaces new photos ahead of lingering checks with checks as secondary while keeping live, ready, stopped, and stale first', () => {
  const progress: ProjectWaiting = { label: COPY.preparing(2, 5), destination: { kind: 'review', jobId: 'j', section: 'progress' } };
  const ready: ProjectWaiting = { label: COPY.ready(2), destination: { kind: 'review', jobId: 'j', section: 'ready' } };
  const stopped: ProjectWaiting = { label: COPY.stopped(2, 5), destination: { kind: 'review', jobId: 'j', section: 'stopped' } };
  const checks: ProjectWaiting = { label: COPY.checks(16), destination: { kind: 'review', jobId: 'j', section: 'checks' } };
  const stale: ProjectWaiting = { label: COPY.staleLook('White'), destination: { kind: 'stale-look', methodId: 'white' } };
  const newPhotos: ProjectWaiting = {
    label: COPY.newPhotos(5, 'White'),
    destination: { kind: 'new-photos', methodId: 'white', photoIds: ['n1', 'n2', 'n3', 'n4', 'n5'], signature: 'sig-5', arrivals: true },
  };

  expect(resolveProjectWaitingPair({ reviewWaiting: progress, staleWaiting: stale, visibleNewWaiting: newPhotos }))
    .toEqual({ waiting: progress, secondaryWaiting: null });
  expect(resolveProjectWaitingPair({ reviewWaiting: ready, staleWaiting: null, visibleNewWaiting: newPhotos }))
    .toEqual({ waiting: ready, secondaryWaiting: null });
  expect(resolveProjectWaitingPair({ reviewWaiting: ready, secondaryReviewWaiting: checks, staleWaiting: null, visibleNewWaiting: null }))
    .toEqual({ waiting: ready, secondaryWaiting: checks });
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

it('reports a held draft as held, never as ready to keep', () => {
  const job = application('succeeded');
  const oneReady = rows('changed', 'kept', 'kept', 'kept', 'kept');
  const before = projectMethodWaiting(job, oneReady);
  expect(projectMethodWaiting(job, oneReady, undefined, undefined, new Map())).toEqual(before);
  // A hold saved for another photo in the same slot does not apply.
  expect(projectMethodWaiting(job, oneReady, undefined, undefined, new Map([[0, 'other']]))).toEqual(before);
  expect(projectMethodWaiting(job, oneReady, undefined, undefined, new Map([[1, '1']]))).toEqual(before);

  const held = projectMethodWaiting(job, oneReady, undefined, undefined, new Map([[0, '0']]));
  expect(held).toEqual({ label: COPY.held(1), destination: { kind: 'review', jobId: 'a', section: 'ready' } });
  expect(held?.label).toBe('1 held');
  expect(JSON.stringify(held)).not.toContain('ready to keep');

  const twoReady = rows('changed', 'changed', 'kept', 'skipped', 'pending');
  expect(projectMethodWaiting(application('interrupted'), twoReady, undefined, undefined, new Map([[1, '1']])))
    .toEqual({ label: COPY.ready(1), compactLabel: COPY.cardReady(1), readyCount: 1, leftToProcess: 1,
      destination: { kind: 'review', jobId: 'a', section: 'ready' } });
  expect(projectMethodWaiting(application('interrupted'), twoReady, undefined, undefined, new Map([[0, '0'], [1, '1']])))
    .toEqual({ label: COPY.held(2), leftToProcess: 1, destination: { kind: 'review', jobId: 'a', section: 'ready' } });
});

it('keeps the strip selection byte-identical without holds and reads holds per run', async () => {
  const job = { ...application('succeeded'), id: 'run' };
  const itemsByJobId = new Map([['run', rows('changed', 'kept', 'kept', 'skipped', 'kept')]]);
  const plain = selectProjectWaitingReview([job], itemsByJobId);
  expect(JSON.stringify(selectProjectWaitingReview([job], itemsByJobId, undefined, undefined, new Map())))
    .toBe(JSON.stringify(plain));
  expect(JSON.stringify(selectProjectWaitingReview([job], itemsByJobId, undefined, undefined, new Map([['other', new Map([[0, '0']])]]))))
    .toBe(JSON.stringify(plain));
  const holds = new Map([['run', new Map([[0, '0']])]]);
  const held = selectProjectWaitingReview([job], itemsByJobId, undefined, undefined, holds);
  expect(held.waiting).toEqual({ label: '1 held', destination: { kind: 'review', jobId: 'run', section: 'ready' } });
  expect(held.secondaryWaiting?.label).toBe(COPY.checks(1));
  const resolved = await resolveProjectWaitingReview([job], async id => ({ items: itemsByJobId.get(id) ?? [], corruptCount: 0 }),
    undefined, undefined, holds);
  expect(resolved.waiting).toEqual(held.waiting);
});

describe('resumable stop or pause with ready photos', () => {
  const resumable = (status: 'interrupted' | 'paused', patch: object = {}) => ({ ...application(status), lease: null, attempts: [{}],
    plan: { kind: 'project-method-v1', projectMethod: application(status).plan.projectMethod },
    batchSummary: { nextOrdinal: 4, activeOrdinal: null, resumeSafety: 'safe', ...patch } }) as unknown as AutomationJobRecord;
  const settled = rows('changed', 'changed', 'kept', 'skipped', 'pending');

  it('says Stopped with the ready count instead of hiding it behind plain ready', () => {
    expect(projectMethodWaiting(resumable('interrupted'), settled)).toEqual({
      label: COPY.stoppedAt(4, 5, 2), compactLabel: 'Stopped · Resume', resumable: true, leftToProcess: 1,
      destination: { kind: 'review', jobId: 'a', section: 'stopped' } });
    expect(COPY.stoppedAt(110, 300, 110)).toBe('Stopped at 110 of 300 · 110 ready');
  });

  it('says Paused with counts', () => {
    expect(projectMethodWaiting(resumable('paused'), settled)).toMatchObject({
      label: 'Paused at 4 of 5 · 2 ready', compactLabel: 'Paused · Resume', resumable: true,
      destination: { section: 'stopped' } });
  });

  const storageHold = { kind: 'storage-full', ordinal: 4, heldByOtherJobs: 1, neededBytes: 1, at: 1 };
  it('names a recorded storage-full hold in the stopped label', () => {
    const job = { ...resumable('interrupted'), methodHold: storageHold } as AutomationJobRecord;
    expect(projectMethodWaiting(job, settled)?.label).toBe('Stopped at 4 of 5 · storage full · 2 ready');
  });

  it('names the storage-full hold on a run that paused itself, and not on a person’s own pause', () => {
    const held = { ...resumable('paused'), methodHold: storageHold } as AutomationJobRecord;
    expect(projectMethodWaiting(held, settled)?.label).toBe('Paused at 4 of 5 · storage full · 2 ready');
    expect(projectMethodWaiting(resumable('paused'), settled)?.label).toBe('Paused at 4 of 5 · 2 ready');
    // Nothing ready yet: the plain paused line still says why.
    const nothingReady = rows('kept', 'kept', 'kept', 'kept', 'pending');
    expect(projectMethodWaiting(held, nothingReady)?.label).toBe('Paused at 4 of 5 · storage full');
  });

  it('leaves a stop Review cannot resume, and finished runs, as before', () => {
    expect(projectMethodWaiting(resumable('interrupted', { resumeSafety: 'uncertain' }), settled)?.label).toBe(COPY.ready(2));
    expect(projectMethodWaiting({ ...application('succeeded'), id: 'a' }, rows('changed', 'changed', 'kept', 'skipped', 'skipped'))?.label).toBe(COPY.ready(2));
  });
});

it('stops counting a check the person settled themselves, as its tile already says Fixed', () => {
  const job = { ...application('succeeded'), id: 'run' };
  const itemsByJobId = new Map([['run', rows('changed', 'skipped', 'skipped', 'skipped', 'kept')]]);
  const open = selectProjectWaitingReview([job], itemsByJobId);
  expect(open.waiting).toMatchObject({ label: COPY.ready(1), readyCount: 1 });
  expect(open.secondaryWaiting?.label).toBe(COPY.checks(3));
  const some = selectProjectWaitingReview([job], itemsByJobId, undefined, undefined, undefined, new Set(['1', '3']));
  expect(some.secondaryWaiting?.label).toBe(COPY.checks(1));
  const all = selectProjectWaitingReview([job], itemsByJobId, undefined, undefined, undefined, new Set(['1', '2', '3']));
  expect(all.waiting?.label).toBe(COPY.ready(1));
  expect(all.secondaryWaiting).toBeNull();
  // With nothing ready either, no review is waiting at all.
  const done = new Map([['run', rows('kept', 'skipped', 'skipped', 'skipped', 'kept')]]);
  expect(selectProjectWaitingReview([job], done, undefined, undefined, undefined, new Set(['1', '2', '3'])).waiting).toBeNull();
});

describe('a look applied again over kept photos (the browser look\'s H4)', () => {
  // Six photos kept by the first run (each now on the head its Keep published), then the look applied to all six again.
  const documents = Array.from({ length: 6 }, (_, index) => reviewPhoto(`p${index.toString()}`, `kept-${index.toString()}`));
  const project = { id: 'project', createdAt: 1, name: 'Sample products', updatedAt: 1, documents };
  const first = { ...finishedRun('first', 2, documents.map(ref => reviewPhoto(ref.id, `original-${ref.id}`))),
    plan: { ...finishedRun('first', 2, documents).plan, kind: 'project-method-v1', target: { kind: 'project', projectId: project.id } } } as AutomationJobRecord;
  const again = { ...finishedRun('again', 3, documents),
    plan: { ...finishedRun('again', 3, documents).plan, kind: 'project-method-v1', target: { kind: 'project', projectId: project.id } } } as AutomationJobRecord;
  const keptItems = documents.map((ref, ordinal) => ({ ...rows('kept')[0]!, ordinal, documentRefId: ref.id,
    methodKeep: { state: 'kept', operationId: `op-${ordinal.toString()}`,
      publication: { headTileDocumentId: `kept-${ordinal.toString()}`, documentRevision: 1 } } } as unknown as AutomationJobItem));
  const items = new Map([[first.id, keptItems], [again.id, readyItems(documents)]]);

  it('says what the project page says: nothing ready to keep, as every photo reads Kept there', async () => {
    const database = { list: async () => ({ jobs: [first, again], corruptCount: 0 }),
      listItems: async (jobId: string) => ({ items: items.get(jobId) ?? [], corruptCount: 0 }) };
    const page = await readProjectPhotoLookStates(project, database);
    expect([...page.values()]).toEqual(Array(6).fill('kept'));
    const hub = selectProjectWaitingReview([first, again], items, undefined, { documents });
    expect(hub.waiting?.label).not.toBe(COPY.ready(6));
    expect(hub.waiting?.readyCount ?? 0).toBe(0);
  });
  it('still counts a draft over a photo whose Keep was later replaced by a new head', () => {
    const moved = documents.map((ref, index) => index === 0 ? reviewPhoto(ref.id, 'edited-0') : ref);
    const hub = selectProjectWaitingReview([first, { ...again, plan: { ...again.plan, projectMethod: finishedRun('again', 3, moved).plan.projectMethod } }],
      items, undefined, { documents: moved });
    expect(hub.waiting).toMatchObject({ label: COPY.ready(1), readyCount: 1 });
  });
});
