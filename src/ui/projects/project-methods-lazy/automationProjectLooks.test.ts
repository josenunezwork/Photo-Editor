import { IDBDatabase, IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';
import { sampleTestProof, sampleTestVersion, staleSampleTestLook } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { AUTOMATION_JOBS_DB_NAME, automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { AutomationJobCoordinator } from '@/lib/automation/project/jobs/coordinator';
import { PROJECT_METHOD_COPY } from '@/lib/automation/project/jobs/projectMethodCopy';
import { MAX_PROJECT_METHOD_TARGETS } from '@/lib/automation/project/jobs/projectMethodTypes';
import { automationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { loadProjectStrict, saveProject } from '@/lib/library/libraryDb';
import { photoMeasurementSourceKey } from '@/lib/library/photoMeasurementCache';
import type { LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { automationProjectManagement as run } from '@/ui/automation/shared/automationProjectManagement';
import { PROJECT_MANAGEMENT_COPY } from '@/ui/automation/shared/automationProjectManagementCopy';
import * as sourceReader from '@/lib/automation/project/jobs/projectMethodSourceReader';
import { registerProjectMethodImportGuard } from '@/ui/projects/projectMethodsRequest';
import { PROJECT_DETAIL_COPY } from '@/ui/projects/projectDetailCopy';
import { consumeProjectMethodRunStart, projectMethodRunStart, saveProvenProjectMethod,
  startProjectMethodRun, subscribeProjectMethodRunStarts } from './projectMethodFlow';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import * as savedLooks from './projectMethodSavedLooks';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function savedLookFixture() {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('window', new EventTarget());
  const version = await sampleTestVersion();
  const { context, proof, sources } = await sampleTestProof(version);
  const project: LibraryProject = { id: 'test-shop', name: 'Shop', createdAt: 1, updatedAt: 1,
    documents: sources.map(({ identity, width, height }, index) => ({
      id: identity, title: 'Photo ' + index, addedAt: 1, width, height, layerCount: 1, thumbnail: null,
      source: { kind: 'snapshot', tileDocumentId: 'head-' + index }, revisionAtAdd: 0,
    })) };
  const first = project.documents[0];
  const key = photoMeasurementSourceKey(first);
  first.photoMeasurements = { sourceKey: key, fileKey: key, evidence: {
    version: 1, width: first.width, height: first.height, sharpness: 1, sharpnessRegion: 'subject',
    exposure: { mean: 0.4, median: 0.5, highlightsClipped: 0, shadowsClipped: 0 }, noise: 0,
    colourCast: { red: 0, green: 0, blue: 0, strength: 0 }, hash: '0'.repeat(16),
    subject: { x: 0.5, y: 0.5, area: 0.4, method: 'plain-background' },
  } };
  await saveProject(project);
  expect(await saveProvenProjectMethod(project.id, context, proof)).toBe('saved');
  await automationJobsDatabase.list();
  const request = { projectId: project.id, methodId: version.methodId };
  return { project, request, version, proof, sources };
}

it('returns saved settings, current metadata and empty coverage in read-only transactions', async () => {
  const { project, request } = await savedLookFixture();
  const transactions = vi.spyOn(IDBDatabase.prototype, 'transaction');
  const readSource = vi.spyOn(sourceReader, 'readProjectMethodSource');
  const list = await run('list-project-looks', { projectId: project.id }, null);
  expect(list).toEqual({ projectId: project.id, looks: [{ methodId: request.methodId, name: 'Studio',
    versions: [{ version: 1, name: 'Studio', compatible: true, settings: { width: 32, height: 32, background: '#ffffff',
      shadow: 'keep', tone: { mode: 'preserve' }, margin: 0.1, parameters: { margin: 0.1 }, anchorClipped: false, subjectPrompt: null } }],
    coverage: { kept: 0, ready: 0, needsCheck: 0, noLookYet: 3, preparing: 0 } }] });
  await expect(run('get-project-look-results', request, null)).resolves.toMatchObject({
    photos: project.documents.map(ref => ({ documentId: ref.id, state: 'no-look-yet', reason: null })),
  });
  await expect(run('list-project-photo-measurements', { projectId: project.id }, null)).resolves.toEqual({ projectId: project.id, photos:
    project.documents.map((ref, index) => ({ documentId: ref.id, width: ref.width, height: ref.height,
      shape: index === 0 ? 'square' : 'landscape', plainBackground: index === 0 ? true : null })),
  });
  expect(transactions).toHaveBeenCalled();
  expect(transactions.mock.calls.every(([, mode]) => mode === 'readonly' || mode === undefined)).toBe(true);
  expect(readSource).not.toHaveBeenCalled();
});

it('queues the device-only method job for the selected photos and stores only detached Jobs records', async () => {
  const { project, request, sources } = await savedLookFixture();
  vi.spyOn(automationExecutionGate, 'assertAvailable').mockImplementation(() => {});
  const readSource = vi.spyOn(sourceReader, 'readProjectMethodSource')
    .mockImplementation(async (_project, id) => sources.find(source => source.identity === id)!);
  const submit = vi.fn(automationJobsDatabase.submit.bind(automationJobsDatabase));
  const unavailable = PROJECT_METHOD_COPY.unavailableSource;
  const engine = vi.fn(async () => { throw new Error('The engine must not run'); });
  const coordinator = new AutomationJobCoordinator({ database: automationJobsDatabase, ownerId: 'test',
    getProject: loadProjectStrict, getRuntime: () => null, projectMethod: { subjectEvidence: engine,
      readSource: async (_project, id) => {
        if (id === sources[1].identity) throw new Error(unavailable);
        return sources.find(source => source.identity === id)!;
      },
    },
  });
  const before = await loadProjectStrict(project.id);
  const { history, document } = useEditorStore.getState();
  const writes = vi.spyOn(IDBObjectStore.prototype, 'put');
  const adds = vi.spyOn(IDBObjectStore.prototype, 'add');
  const receipt = await run('run-project-look', { ...request, documentIds: [sources[1].identity, sources[0].identity] }, null, submit);
  const job = submit.mock.calls[0][0].plan.projectMethod;
  expect(job?.browserOnly).toBe(true);
  expect(job?.targets.map(target => target.documentRefId)).toEqual([sources[0].identity, sources[1].identity]);
  expect(readSource).toHaveBeenCalledTimes(2);
  expect(receipt).toMatchObject({ projectId: project.id, methodId: request.methodId, jobId: expect.any(String), unreadableDocumentIds: [] });
  await expect(run('get-project-look-results', { ...request, jobId: receipt.jobId }, null)).resolves.toMatchObject({ coverage: { preparing: 2 } });
  expect(adds).toHaveBeenCalled();
  for (const store of [...writes.mock.contexts, ...adds.mock.contexts]) {
    expect((store as IDBObjectStore).transaction.db.name).toBe(AUTOMATION_JOBS_DB_NAME);
  }
  await coordinator.runNext();
  const result = await run('get-project-look-results', { ...request, jobId: receipt.jobId }, null);
  expect(result).toMatchObject({ coverage: { ready: 1, needsCheck: 1, noLookYet: 1, kept: 0, preparing: 0 }, photos: [
    { documentId: sources[0].identity, state: 'ready', reason: null },
    { documentId: sources[1].identity, state: 'needs-check', reason: unavailable },
    { documentId: sources[2].identity, state: 'no-look-yet', reason: null },
  ] });
  expect(engine).not.toHaveBeenCalled();
  expect(await loadProjectStrict(project.id)).toEqual(before);
  expect(useEditorStore.getState().history).toBe(history);
  expect(useEditorStore.getState().document).toBe(document);
});

it('reads stopped, queued, kept and prepared results using only readonly transactions in both databases', async () => {
  const { project, request, sources } = await savedLookFixture();
  vi.spyOn(automationExecutionGate, 'assertAvailable').mockImplementation(() => {});
  const readSource = vi.spyOn(sourceReader, 'readProjectMethodSource')
    .mockImplementation(async (_project, id) => sources.find(source => source.identity === id)!);
  const submit = automationJobsDatabase.submit.bind(automationJobsDatabase);
  const coordinator = new AutomationJobCoordinator({ database: automationJobsDatabase, ownerId: 'test',
    getProject: loadProjectStrict, getRuntime: () => null,
    projectMethod: { readSource: (project, id) => sourceReader.readProjectMethodSource(project, id) },
  });
  const settled = await run('run-project-look', { ...request, documentIds: sources.slice(0, 2).map(source => source.identity) }, null, submit);
  await coordinator.runNext();
  const operationId = 'keep-photo-0';
  const intent = { state: 'intent', operationId, retryFrom: null } as const;
  expect((await automationJobsDatabase.writeMethodKeepJournal(settled.jobId, 0, null, intent)).status).toBe('updated');
  expect((await automationJobsDatabase.writeMethodKeepJournal(settled.jobId, 0, intent, {
    state: 'kept', operationId, publication: { operationId, commandId: 'keep-command', versionId: 'old-head',
      headTileDocumentId: 'kept-head', priorHeadTileDocumentId: 'head-0', documentRevision: 1 },
  })).status).toBe('updated');
  const queued = await run('run-project-look', { ...request, documentIds: [sources[2].identity] }, null, submit);

  const transactions = vi.spyOn(IDBDatabase.prototype, 'transaction');
  readSource.mockClear();
  const expected = { kept: 1, ready: 1, preparing: 1, needsCheck: 0, noLookYet: 0 };
  await expect(run('list-project-looks', { projectId: project.id }, null)).resolves.toMatchObject({
    looks: [{ coverage: expected }],
  });
  await expect(run('get-project-look-results', request, null)).resolves.toMatchObject({
    coverage: expected,
    photos: [{ state: 'kept', jobId: settled.jobId }, { state: 'ready', jobId: settled.jobId },
      { state: 'preparing', jobId: queued.jobId }],
  });
  await expect(run('get-project-look-results', { ...request, jobId: settled.jobId }, null)).resolves.toMatchObject({
    coverage: { ...expected, preparing: 0, noLookYet: 1 },
  });
  await expect(run('list-project-photo-measurements', { projectId: project.id }, null)).resolves.toMatchObject({ projectId: project.id });
  expect(new Set(transactions.mock.results.map(result => result.value.db.name))).toEqual(new Set(['gimpshop-library', AUTOMATION_JOBS_DB_NAME]));
  expect(transactions.mock.results.every(result => result.value.mode === 'readonly')).toBe(true);
  expect(readSource).not.toHaveBeenCalled();

  expect(await automationJobsDatabase.requestControl(queued.jobId, 'cancel', 'person')).toMatchObject({ status: 'updated' });
  await expect(run('get-project-look-results', { ...request, jobId: queued.jobId }, null)).resolves.toMatchObject({
    coverage: { kept: 0, ready: 0, preparing: 0, needsCheck: 0, noLookYet: 3 },
    photos: [{ state: 'no-look-yet' }, { state: 'no-look-yet' }, { state: 'no-look-yet' }],
  });
});

it('keeps the bridge start independent of a dialog reading photos for the same project', async () => {
  const { project, request, sources } = await savedLookFixture();
  vi.spyOn(automationExecutionGate, 'assertAvailable').mockImplementation(() => {});
  vi.spyOn(sourceReader, 'readProjectMethodSource')
    .mockImplementation(async (_project, id) => sources.find(source => source.identity === id)!);
  let finishDialog!: (result: { jobId: string; unreadable: string[] }) => void;
  const dialog = startProjectMethodRun(project.id, 3, () => new Promise(resolve => { finishDialog = resolve; }));
  const before = projectMethodRunStart(project.id);
  const listener = vi.fn();
  const unsubscribe = subscribeProjectMethodRunStarts(listener);
  try {
    const submit = vi.fn(automationJobsDatabase.submit.bind(automationJobsDatabase));
    const receipt = await run('run-project-look', request, null, submit);
    expect(submit).toHaveBeenCalledOnce();
    expect(receipt.jobId).not.toBe('dialog-job');
    expect(projectMethodRunStart(project.id)).toBe(before);
    expect(listener).not.toHaveBeenCalled();
  } finally {
    unsubscribe();
    finishDialog({ jobId: 'dialog-job', unreadable: [] });
    const outcome = await dialog;
    if (outcome) consumeProjectMethodRunStart(project.id, outcome);
  }
});

it('reports distinct reasons when photo reading or submission cannot start a job', async () => {
  const { project, request, sources } = await savedLookFixture();
  vi.spyOn(automationExecutionGate, 'assertAvailable').mockImplementation(() => {});
  const submit = vi.fn(automationJobsDatabase.submit.bind(automationJobsDatabase));
  const read = vi.spyOn(sourceReader, 'readProjectMethodSource').mockRejectedValue(new Error('unreadable'));
  await expect(run('run-project-look', request, null, submit)).rejects.toThrow(PROJECT_METHOD_COPY.noReadablePhotos);
  read.mockImplementationOnce(async () => {
    window.dispatchEvent(new Event('pagehide'));
    return sources[0];
  });
  await expect(run('run-project-look', request, null, submit)).rejects.toThrow(PROJECT_MANAGEMENT_COPY.lookStartAborted);
  read.mockImplementation(async (_project, id) => sources.find(source => source.identity === id)!);
  read.mockImplementationOnce(async () => {
    await saveProject({ ...project, createdAt: project.createdAt + 1 });
    return sources[0];
  });
  await expect(run('run-project-look', request, null, submit)).rejects.toThrow(PROJECT_MANAGEMENT_COPY.lookProjectReplaced);
  expect(submit).not.toHaveBeenCalled();
  const receipt = await run('run-project-look', request, null, submit);
  const { job } = await automationJobsDatabase.load(receipt.jobId);
  if (!job) throw new Error('Missing fixture job');
  submit.mockResolvedValueOnce({ status: 'conflict', job });
  await expect(run('run-project-look', request, null, submit)).rejects.toThrow(PROJECT_MANAGEMENT_COPY.lookStartConflict);
  expect((await automationJobsDatabase.list()).jobs).toHaveLength(1);
});

it('queues nothing when the look is deleted while its photos are read', async () => {
  const { request, version, sources } = await savedLookFixture();
  vi.spyOn(automationExecutionGate, 'assertAvailable').mockImplementation(() => {});
  const { deleteSavedLook } = await import('@/ui/projects/look-versions/lookTrash');
  let deleted = false;
  vi.spyOn(sourceReader, 'readProjectMethodSource').mockImplementation(async (_project, id) => {
    if (!deleted) { deleted = true; expect((await deleteSavedLook(request.projectId, [version])).status).toBe('deleted'); }
    return sources.find(source => source.identity === id)!;
  });
  const submit = vi.fn();
  await expect(run('run-project-look', request, null, submit)).rejects.toThrow(COPY.retryUnavailable);
  expect(submit).not.toHaveBeenCalled();
});

it('refuses more than 256 photos before reading or queueing them', async () => {
  const { project, request } = await savedLookFixture();
  await saveProject({ ...project, documents: Array.from({ length: MAX_PROJECT_METHOD_TARGETS + 1 }, (_, i) =>
    ({ ...project.documents[0], id: 'photo-' + i })) });
  vi.spyOn(automationExecutionGate, 'assertAvailable').mockImplementation(() => {});
  const read = vi.spyOn(sourceReader, 'readProjectMethodSource');
  const submit = vi.fn();
  await expect(run('run-project-look', request, null, submit)).rejects
    .toThrow(PROJECT_MANAGEMENT_COPY.lookTooManyPhotos(MAX_PROJECT_METHOD_TARGETS));
  expect(read).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
});

it('refuses stale versions and foreign targets before reading or queueing photos', async () => {
  const { request, version, proof } = await savedLookFixture();
  vi.spyOn(automationExecutionGate, 'assertAvailable').mockImplementation(() => {});
  const submit = vi.fn();
  const read = vi.spyOn(sourceReader, 'readProjectMethodSource');
  await expect(run('run-project-look', { ...request, documentIds: ['elsewhere'] }, null, submit)).rejects.toThrow(/not found/);
  const unregister = registerProjectMethodImportGuard(request.projectId, () => true);
  try {
    await expect(run('run-project-look', request, null, submit)).rejects.toThrow(PROJECT_DETAIL_COPY.methodsIngestBusy);
  } finally { unregister(); }
  const stale = await staleSampleTestLook(version, proof);
  vi.spyOn(savedLooks, 'readSavedProjectMethods').mockResolvedValue({
    methods: [{ methodId: version.methodId, name: version.definition.name, versions: [{ ...stale, stale: true }] }],
  });
  await expect(run('run-project-look', request, null, submit)).rejects.toThrow(PROJECT_METHOD_COPY.staleLook);
  expect(read).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
});
