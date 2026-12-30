import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { projectMethodRunLookRefusal, type ProjectMethodKeepPorts } from '@/lib/automation/project/jobs/projectMethodKeep';
import { lookWithBackground, tenPhotoKeepProject } from '@/lib/automation/project/jobs/projectMethodKeepTestFixtures';
import { undoProjectMethodResults } from '@/lib/automation/project/jobs/projectMethodUndoAll';
import { loadProjectStrict } from '@/lib/library/libraryDb';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { clearProjectChanges, newestProjectChange, newestTakenBackChange, recordedWrite, takeBackProjectChange } from '@/state/projectUndoStack';
import { readSavedProjectMethods, saveProvenProjectMethod } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { undoProjectGridChange } from '@/ui/projects/projectGridUndo';
import { stopCatalogueKeepAll } from './catalogueKeepAllState';
import { retireUndoneKeeps } from './keepUndoStep';
import { KEEP_UNDO_COPY } from './keepUndoStepCopy';

// Keep All Ready from the page with the real Keep and the real saved-look library; only the page's surroundings
// (store, Review rows, Holds, the editor-backed ports) are stand-ins.
const page = vi.hoisted(() => ({
  editorUpdated: false,
  jobs: [] as AutomationJobRecord[],
  database: null as object | null,
  ports: null as ProjectMethodKeepPorts | null,
  ready: [] as number[],
  rows: [] as { ordinal: number; state: string; undoneOperationId?: string }[],
}));
vi.mock('@/lib/automation/generalImage/methodLocalCatalog', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/methodLocalCatalog')>();
  let updated: Awaited<ReturnType<typeof actual.localMethodCatalog>> | undefined;
  return { ...actual, localMethodCatalog: async () => {
    const catalog = await actual.localMethodCatalog();
    if (!page.editorUpdated) return catalog;
    // An editor update rebuilt every on-device step: same steps and revisions, new code digests.
    return updated ??= { ...catalog, helpers: catalog.helpers.map(helper =>
      ({ ...helper, digest: `${helper.digest.startsWith('a') ? 'b' : 'a'}${helper.digest.slice(1)}` })) };
  } };
});
vi.mock('@/lib/automation/generalImage/methodLocalCompatibility', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/methodLocalCompatibility')>();
  const { localMethodCatalog } = await import('@/lib/automation/generalImage/methodLocalCatalog');
  return { ...actual, installedLocalMethodCatalog: () => page.editorUpdated ? localMethodCatalog() : actual.installedLocalMethodCatalog() };
});
vi.mock('@/lib/automation/project/jobs/database', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/project/jobs/database')>(),
  automationJobsDatabase: new Proxy({}, { get: (_, key) => {
    const value: unknown = Reflect.get(page.database!, key);
    return typeof value === 'function' ? value.bind(page.database) as unknown : value;
  } }),
}));
vi.mock('@/lib/library/libraryDb', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/library/libraryDb')>(), loadProjectStrict: vi.fn(),
}));
vi.mock('@/state/automationJobsStore', () => ({ useAutomationJobsStore: { getState: () => ({
  jobs: page.jobs, refresh: async () => undefined,
}) } }));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('@/ui/projects/project-methods-lazy/projectMethodFlow')>(),
  projectMethodResultRows: async () => page.rows,
  deriveProjectMethodRowFreshness: (rows: unknown) => rows,
  passingOrdinals: (rows: typeof page.rows) => page.ready.filter(ordinal => rows.find(row => row.ordinal === ordinal)?.state !== 'undone'),
}));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodKeepHost', () => ({
  projectMethodKeepPorts: () => page.ports,
  withBulkProjectMethodKeepPorts: async (_actions: unknown, run: (ports: ProjectMethodKeepPorts) => Promise<unknown>) => run(page.ports!),
}));
vi.mock('@/ui/projects/projectMethodReviewModel', () => ({ projectMethodReviewIsLive: () => false }));
vi.mock('@/ui/projects/projectMethodReviewHolds', () => ({ loadHoldsWithAsides: () => ({ ok: true, holds: new Map() }) }));

const actions = {} as CanvasActions;
beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  page.editorUpdated = false;
  page.rows = [];
});
afterEach(() => vi.unstubAllGlobals());

async function onPage(s: Awaited<ReturnType<typeof tenPhotoKeepProject>>, jobIds: readonly string[]) {
  page.database = s.database;
  page.ports = s.ports;
  page.jobs = await Promise.all(jobIds.map(async id => (await s.database.load(id)).job!));
}

it('keeps 6 and counts the 4 drafts made before the look changed, through the real Keep and saved looks', async () => {
  const { keepAllReadyOnPage } = await import('./catalogueKeepAllReady');
  const s = await tenPhotoKeepProject(saveProvenProjectMethod);
  const v1 = await sampleTestVersion();
  await s.save(v1);
  const earlier = await s.run('earlier-run', v1, [0, 1, 2, 3]);
  const v2 = await lookWithBackground(v1, '#808080');
  await s.save(v2);
  const current = await s.run('current-run', v2, [4, 5, 6, 7, 8, 9]);
  await onPage(s, ['earlier-run', 'current-run']);

  page.ready = earlier;
  expect(await keepAllReadyOnPage(actions, s.project, 'earlier-run')).toEqual({ requested: 4, kept: 0, earlierLook: 4, editorUpdated: 0 });
  page.ready = current;
  expect(await keepAllReadyOnPage(actions, s.project, 'current-run')).toEqual({ requested: 6, kept: 6, earlierLook: 0, editorUpdated: 0 });
  expect(s.commands()).toBe(6);
});

async function keptBetweenRatings() {
  const { keepAllReadyOnPage } = await import('./catalogueKeepAllReady');
  const s = await tenPhotoKeepProject(saveProvenProjectMethod);
  const version = await sampleTestVersion();
  await s.save(version);
  page.ready = await s.run('run', version, [0, 1, 2]);
  await onPage(s, ['run']);
  const { id, createdAt } = s.project;
  const rate = async (after: number) => (await recordedWrite(id, async () => null, () => ({ projectId: id, createdAt, field: 'rating' as const,
    changes: [{ id: s.project.documents[0]!.id, before: null, after }] }))).change!;
  const keep = (...ordinals: number[]) => keepAllReadyOnPage(actions, s.project, 'run', { onlyOrdinals: new Set(ordinals) });
  const states = async () => (await s.database.listItems('run')).items.slice(0, 3).map(item => item.methodKeep?.state);
  vi.mocked(loadProjectStrict).mockImplementation(async projectId => s.ports.getProject(projectId));
  return { createdAt, id, keep, newest: () => newestProjectChange(id, createdAt), rate, s, states };
}

it('one Keep is one step of the project’s Undo, in its order with ratings, and takes back no earlier Keep', async () => {
  const { createdAt, id, keep, newest, rate, states } = await keptBetweenRatings();
  try {
    const before = await rate(2);
    expect(await keep(0)).toMatchObject({ kept: 1 });
    const first = newest();
    expect(await keep(1, 2)).toMatchObject({ kept: 2 });
    const second = newest()!;
    const after = await rate(3);
    expect(newest()).toBe(after);
    takeBackProjectChange(after);
    expect(newest()).toBe(second);
    expect(await undoProjectGridChange(second)).toBe(KEEP_UNDO_COPY.undone(2));
    expect(await states()).toEqual(['kept', 'undone', 'undone']);
    expect(newest()).toBe(first);
    // Redo offers no Keep that it cannot make again; the rating taken back before it is still there.
    expect(newestTakenBackChange(id, createdAt)).toBe(after);
    expect(await states()).toEqual(['kept', 'undone', 'undone']);
    expect(await undoProjectGridChange(first!)).toBe(KEEP_UNDO_COPY.undone(1));
    expect(newest()).toBe(before);
  } finally {
    clearProjectChanges(id);
  }
});

it('Keep takes results whose Keep was undone together with the others, as one step', async () => {
  const { id, keep, newest, s, states } = await keptBetweenRatings();
  try {
    await keep(0, 1);
    await undoProjectGridChange(newest()!);
    expect(await states()).toEqual(['undone', 'undone', undefined]);
    page.rows = (await s.database.listItems('run')).items.map(({ ordinal, methodKeep }) => methodKeep
      ? { ordinal, state: 'undone', undoneOperationId: methodKeep.operationId } : { ordinal, state: 'changed' });
    expect(await keep(0, 1, 2)).toMatchObject({ requested: 3, kept: 3 });
    expect(await states()).toEqual(['kept', 'kept', 'kept']);
    expect(await undoProjectGridChange(newest()!)).toBe(KEEP_UNDO_COPY.undone(3));
    expect(newest()).toBeNull();
  } finally {
    clearProjectChanges(id);
  }
});

it('Keep leaves a result alone whose Keep was undone once a later look has worked on the photo', async () => {
  const { id, keep, newest, s, states } = await keptBetweenRatings();
  try {
    await keep(0, 1);
    await undoProjectGridChange(newest()!);
    await s.run('later-run', await sampleTestVersion(), [0]);
    page.rows = (await s.database.listItems('run')).items.map(({ ordinal, methodKeep }) => methodKeep
      ? { ordinal, state: 'undone', undoneOperationId: methodKeep.operationId } : { ordinal, state: 'changed' });
    expect(await keep(0, 1, 2)).toMatchObject({ requested: 2, kept: 2 });
    expect(await states()).toEqual(['undone', 'kept', 'kept']);
  } finally {
    clearProjectChanges(id);
  }
});

it('Undo of a Keep leaves a photo edited since alone and names it, and stays the next step while a refusal may pass', async () => {
  const { id, keep, newest, s, states } = await keptBetweenRatings();
  const undo = page.ports!.undo;
  const answer = (refusal: 'edited' | 'close-editor') => { page.ports = { ...page.ports!,
    undo: async (request, start) => request.documentRefId === s.project.documents[1]!.id ? refusal : undo(request, start) }; };
  const { title } = s.project.documents[1]!;
  try {
    await keep(0, 1, 2);
    const step = newest()!;
    answer('close-editor');
    expect(await undoProjectGridChange(step)).toContain(title);
    expect(await states()).toEqual(['undone', 'kept', 'undone']);
    expect(newest()).toBe(step);
    answer('edited');
    expect(await undoProjectGridChange(step)).toBe(`${KEEP_UNDO_COPY.changedSince([title])} ${KEEP_UNDO_COPY.undoneFor(0)}`);
    expect(await states()).toEqual(['undone', 'kept', 'undone']);
    expect(newest()).toBeNull();
  } finally {
    clearProjectChanges(id);
  }
});

it('Stop leaves the rest of the Keep for the next Undo', async () => {
  const { id, keep, newest, states } = await keptBetweenRatings();
  const undo = page.ports!.undo;
  try {
    await keep(0, 1, 2);
    const step = newest()!;
    page.ports = { ...page.ports!, undo: async (request, start) => { stopCatalogueKeepAll(id); return undo(request, start); } };
    expect(await undoProjectGridChange(step)).toBe(KEEP_UNDO_COPY.stopped(1, 3));
    expect(newest()).toBe(step);
    page.ports = { ...page.ports, undo };
    expect(await undoProjectGridChange(step)).toBe(KEEP_UNDO_COPY.undone(2));
    expect(await states()).toEqual(['undone', 'undone', 'undone']);
    expect(newest()).toBeNull();
  } finally {
    clearProjectChanges(id);
  }
});

it('a Keep undone in Review is no step any more: the next Undo is the change before it', async () => {
  const { id, keep, newest, rate } = await keptBetweenRatings();
  try {
    const rated = await rate(2);
    await keep(0, 1);
    await undoProjectMethodResults('run', [0], page.ports!);
    await retireUndoneKeeps('run');
    expect(newest()).not.toBe(rated);
    await undoProjectMethodResults('run', [1], page.ports!);
    await retireUndoneKeeps('run');
    expect(newest()).toBe(rated);
  } finally {
    clearProjectChanges(id);
  }
});

it('does not count drafts as made before a look change when an editor update and its re-proof are all that happened', async () => {
  const { keepAllReadyOnPage } = await import('./catalogueKeepAllReady');
  const { prepareProjectLookReproof } = await import('@/ui/projects/project-methods-lazy/projectMethodReproof');
  const s = await tenPhotoKeepProject(saveProvenProjectMethod);
  const v1 = await sampleTestVersion();
  await s.save(v1);
  const ordinals = await s.run('run', v1, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  page.editorUpdated = true;
  // The saved look reads out of date; the person re-proves it, which saves a successor with other content.
  const method = (await readSavedProjectMethods(s.project.id))!.methods[0]!;
  expect(method.versions.map(entry => entry.stale)).toEqual([true]);
  const retry = await prepareProjectLookReproof(method, method.versions[0]!);
  expect(retry?.next).toMatchObject({ methodId: v1.methodId, version: 2, parentDigest: v1.contentDigest });
  expect(retry!.next!.contentDigest).not.toBe(v1.contentDigest);
  await s.save(retry!.next!);
  await onPage(s, ['run']);
  page.ready = ordinals;

  expect(await keepAllReadyOnPage(actions, s.project, 'run')).toEqual({ requested: 10, kept: 0, earlierLook: 0, editorUpdated: 10 });
  expect(await projectMethodRunLookRefusal(page.jobs[0]!.plan)).toBe('editor-updated');
  expect(s.publication.publish).not.toHaveBeenCalled();
  // The drafts stay; using the look again makes keepable ones.
  expect((await s.database.listItems('run')).items.every(item => item.status === 'succeeded' && item.methodResult)).toBe(true);
});
