import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { projectMethodRunLookRefusal, type ProjectMethodKeepPorts } from '@/lib/automation/project/jobs/projectMethodKeep';
import { lookWithBackground, tenPhotoKeepProject } from '@/lib/automation/project/jobs/projectMethodKeepTestFixtures';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { clearProjectChanges, newestProjectChange, newestTakenBackChange, recordedWrite, takeBackProjectChange } from '@/state/projectChangeOrder';
import { readSavedProjectMethods, saveProvenProjectMethod } from '@/ui/projects/project-methods-lazy/projectMethodFlow';

// Keep All Ready from the page with the real Keep and the real saved-look library; only the page's surroundings
// (store, Review rows, Holds, the editor-backed ports) are stand-ins.
const page = vi.hoisted(() => ({
  editorUpdated: false,
  jobs: [] as AutomationJobRecord[],
  ports: null as ProjectMethodKeepPorts | null,
  ready: [] as number[],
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
  ...await importOriginal<typeof import('@/lib/automation/project/jobs/database')>(), automationJobsDatabase: {},
}));
vi.mock('@/state/automationJobsStore', () => ({ useAutomationJobsStore: { getState: () => ({
  jobs: page.jobs, refresh: async () => undefined,
}) } }));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('@/ui/projects/project-methods-lazy/projectMethodFlow')>(),
  projectMethodResultRows: async () => [],
  deriveProjectMethodRowFreshness: (rows: unknown) => rows,
  passingOrdinals: () => page.ready,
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
});
afterEach(() => vi.unstubAllGlobals());

async function onPage(s: Awaited<ReturnType<typeof tenPhotoKeepProject>>, jobIds: readonly string[]) {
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

it('Keep and Keep All leave the project’s Undo and Redo exactly as they were', async () => {
  const { keepAllReadyOnPage } = await import('./catalogueKeepAllReady');
  const s = await tenPhotoKeepProject(saveProvenProjectMethod);
  const version = await sampleTestVersion();
  await s.save(version);
  page.ready = await s.run('run', version, [0, 1, 2]);
  await onPage(s, ['run']);
  const { id, createdAt } = s.project;
  const rate = async (after: number) => (await recordedWrite(id, async () => null, () => ({ projectId: id, createdAt, field: 'rating' as const,
    changes: [{ id: s.project.documents[0]!.id, before: null, after }] }))).change!;
  try {
    const rated = await rate(2), undone = await rate(3);
    takeBackProjectChange(undone);
    expect(await keepAllReadyOnPage(actions, s.project, 'run', { onlyOrdinals: new Set([0]) })).toMatchObject({ requested: 1, kept: 1 });
    expect(await keepAllReadyOnPage(actions, s.project, 'run', { onlyOrdinals: new Set([1, 2]) })).toMatchObject({ requested: 2, kept: 2 });
    expect(s.commands()).toBe(3);
    expect(newestProjectChange(id, createdAt)).toBe(rated);
    expect(newestTakenBackChange(id, createdAt)).toBe(undone);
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
