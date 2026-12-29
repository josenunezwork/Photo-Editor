import { IDBDatabase, IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runImageMethodTransaction } from '@/lib/library/imageMethodRows';
import { readProjectLookLabels, saveProject } from '@/lib/library/libraryDb';
import { listProjectMethods } from '@/lib/automation/generalImage/methodLibrary';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import { sampleTestSources, sampleTestVersion, staleSampleTestLook } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { readProjectMethodCoverage } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { methodJobTestSetup } from '@/lib/automation/project/jobs/projectMethodTestFixtures';
import { keepProjectMethodResults, undoProjectMethodResult } from '@/lib/automation/project/jobs/projectMethodKeep';
import { projectMethodPublicationId, ProjectMethodNotPublishedError } from '@/lib/automation/project/jobs/projectMethodTypes';
import { readProjectMethodSource } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import { localMethodWorkingSource } from '@/lib/automation/generalImage/methodLocalSubject';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import * as localObjectEvidence from '@/ui/canvas/segmentation-lazy/localObjectEvidence';
import { methodJobJson } from '@/lib/automation/project/jobs/projectMethodPlan';
import type { ProjectMethodExecutionPorts } from '@/lib/automation/project/jobs/projectMethodExecutor';
import { noteAnsweredWithoutModel, noteObjectModelRefusal } from '@/lib/segmentation/objectModelChoice';
import type { ProjectMethodSourceHead } from '@/lib/automation/project/jobs/projectMethodTypes';
import { matchesProjectPhotoHead } from '@/lib/library/projectPhotoHead';
import { sha256Text } from '@/lib/automation/core/digest';
import { STORAGE_FULL_OPERATION, StorageFullError } from '@/lib/platform/storageFullCopy';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import * as methodRunner from '@/lib/automation/generalImage/methodLocalRunner';
import { editMethodVersion } from '@/lib/automation/generalImage/methodVersionModel';
import type { readValidPhotoPreps } from '@/lib/library/projectPhotoPrepStore';
import type { LibraryProject } from '@/lib/library/types';
import { catalogueSubjectPhoto, matchingShoes } from '@/test/localMethodSamFixture';
import { acceptProjectSample, deriveProjectMethodRowFreshness, passingOrdinals, ProjectMethodStaleSampleError, projectMethodResultRows, projectMethodRowsFromItems, projectMethodRunSubmission, projectSampleFeatures, projectSampleOption, proveProjectMethod,
  consumeProjectMethodRunStart, projectMethodRunStart, readSavedProjectMethods, saveProvenProjectMethod, startProjectMethodRun, stopProjectMethodRunIntake, subscribeProjectMethodRunStarts,
  suggestProjectSamples, tryProjectMethodOnSamples } from './projectMethodFlow';
import { HAND_BUILT_DEFAULTS, HAND_BUILT_LOGOS_DEFAULT, HAND_BUILT_MAX_ENLARGEMENT_DEFAULT, handBuiltMethodVersion, handBuiltSettingsOf } from './projectMethodHandBuilt';
import { prepareProjectLookReproof } from './projectMethodReproof';
import { savedLookDeleted } from './projectMethodSavedLooks';
import { projectMethodSubjectEvidence } from './projectMethodSamConnection';
import { assessProjectSampleSubject, UNASSESSED_PROJECT_SAMPLE } from './projectMethodSampleSubject';
import { PROJECT_METHODS_COPY as COPY, projectMethodReasonText, projectMethodSampleCheckText, PROJECT_METHOD_MARK_REASONS, PROJECT_METHOD_SUBJECT_REASONS } from './projectMethodsCopy';

async function provenOnSamples() {
  const sources = await sampleTestSources(3);
  const project: LibraryProject = { id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: sources.map((s, i) => ({ id: s.identity, title: `Photo ${i}`,
    width: s.width, height: s.height, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `tile-${i}` } })) };
  const readSource = vi.fn(async (_project: LibraryProject, id: string) => sources.find(s => s.identity === id)!);
  const version = await sampleTestVersion();
  const trials = await tryProjectMethodOnSamples(project, version, {}, sources.map(s => s.identity), readSource);
  for (const trial of trials) expect(await acceptProjectSample(trial)).toBe(true);
  const proved = await proveProjectMethod(version, {}, trials);
  if (!proved) throw new Error('No proof');
  return { project, sources, version, trials, ...proved };
}
const rows = () => runImageMethodTransaction('project', 'readonly', (_incarnation, values) => values);

describe('project method proof and Save', () => {
  beforeEach(async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    await saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [] });
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('reads the latest saved looks in readonly transactions even before the first Save', async () => {
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    const transactions = vi.spyOn(IDBDatabase.prototype, 'transaction');
    expect(await readProjectLookLabels(['project'])).toEqual(new Map());
    expect(await readSavedProjectMethods('project')).toEqual({ methods: [] });
    expect(await rows()).toEqual([]);
    expect(transactions).toHaveBeenCalled();
    expect(transactions.mock.calls.every(([, mode]) => mode === 'readonly')).toBe(true);
    await listProjectMethods('project');
    expect(await readProjectLookLabels(['project'])).toEqual(new Map());
    const { context, proof } = await provenOnSamples();
    expect(await saveProvenProjectMethod('project', context, proof)).toBe('saved');
    const before = await rows();
    transactions.mockClear();
    const labels = await readProjectLookLabels(['project', 'project-copy']);
    expect(labels.get('project')).toMatchObject([{ methodId: context.version.methodId, name: context.version.definition.name }]);
    expect(labels.has('project-copy')).toBe(false);
    expect((await readSavedProjectMethods('project'))?.methods).toHaveLength(1);
    expect(await rows()).toEqual(before);
    expect(transactions.mock.calls.every(([, mode]) => mode === 'readonly')).toBe(true);
  });

  it('refuses Save when the method changed after its samples were accepted, and writes nothing', async () => {
    const { version, proof, context } = await provenOnSamples();
    const changed = await editMethodVersion(version, [version], { parameters: { margin: 0.15 } });
    await readSavedProjectMethods('project');
    const before = await rows();
    expect(await saveProvenProjectMethod('project', { ...context, version: changed! }, proof)).toBe('stale');
    expect(await saveProvenProjectMethod('project', { ...context, parameters: { margin: 0.12 } }, proof)).toBe('stale');
    expect(await saveProvenProjectMethod('project', context, null)).toBe('stale');
    expect(await rows()).toEqual(before);
    expect(await saveProvenProjectMethod('project', context, proof)).toBe('saved');
    const saved = await readSavedProjectMethods('project');
    expect(saved?.methods).toHaveLength(1);
    expect(saved?.methods[0]).toMatchObject({ methodId: version.methodId, versions: [{ version, proof }] });
  });

  it('saves and reloads a look named after sample acceptance', async () => {
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    const { context, trials, version } = await provenOnSamples();
    const named = await proveProjectMethod(version, context.parameters, trials, 'Storefront whites');
    if (!named) throw new Error('No proof for the new name');
    expect(await saveProvenProjectMethod('project', named.context, named.proof)).toBe('saved');
    const saved = await readSavedProjectMethods('project');
    expect(saved?.methods[0]).toMatchObject({ methodId: version.methodId, name: 'Storefront whites',
      versions: [{ version: named.context.version, proof: named.proof }] });
    expect((await readProjectLookLabels(['project'])).get('project')).toMatchObject([{ methodId: version.methodId, name: 'Storefront whites' }]);
  });

  it('reports future-schema rows via unavailableCount and rejects unknown row keys without mutating storage', async () => {
    const { context, proof } = await provenOnSamples();
    expect(await saveProvenProjectMethod('project', context, proof)).toBe('saved');
    const storedRows = await rows();
    const methodRow = storedRows.find((entry): entry is Record<string, unknown> =>
      typeof entry === 'object' && entry !== null && 'version' in entry)!;

    await runImageMethodTransaction('project', 'readwrite', (_incarnation, _values, store) => {
      store.put({ ...methodRow, futureBuildField: 'from-newer-tab' });
    });
    const withUnknownKey = await rows();
    expect(await readSavedProjectMethods('project')).toEqual({ methods: [], unreadableMethodIds: [context.version.methodId] });
    expect(await rows()).toEqual(withUnknownKey);

    const v7Definition = {
      ...context.version.definition,
      schema: 'general-image-method-v7',
    };
    const v7Digest = await sha256Text(
      canonicalStableJson(v7Definition, { maxDepth: 16, maxNodes: 5000, maxStringCodeUnits: 80000, maxUtf8Bytes: 200000 }),
      { domain: 'general-image-method-v7' },
    );
    const v7Id = JSON.stringify(['image-method', 'project', 'future-look', v7Digest]);
    await runImageMethodTransaction('project', 'readwrite', (_incarnation, _values, store) => {
      store.delete(methodRow.id as string);
      store.put({
        id: v7Id,
        projectId: 'project',
        version: {
          methodId: 'future-look',
          version: 1,
          contentDigest: v7Digest,
          parentDigest: null,
          definition: v7Definition,
          provenance: { model: 'on-device', route: 'routine' },
        },
        evidence: { basis: 'human', requirementCount: 1 },
      });
    });
    const withFutureSchema = await rows();
    expect(await readSavedProjectMethods('project')).toEqual({ methods: [], unavailableCount: 1 });
    expect(await rows()).toEqual(withFutureSchema);
  });

  it.each([['years ahead', Date.UTC(2099, 0, 1)], ['at the start of 1970', 0]])('loads a look saved by a clock that was %s', async (_when, savedAt) => {
    const { context, proof, version } = await provenOnSamples();
    expect(await saveProvenProjectMethod('project', context, proof)).toBe('saved');
    const row = (await rows()).find((entry): entry is Record<string, unknown> => typeof entry === 'object' && entry !== null && 'version' in entry)!;
    await runImageMethodTransaction('project', 'readwrite', (_incarnation, _values, store) => { store.put({ ...row, savedAt }); });
    const saved = await readSavedProjectMethods('project');
    expect(saved?.methods.map(look => look.methodId)).toEqual([version.methodId]);
    expect(saved?.unreadableMethodIds).toBeUndefined();
  });

  it('leaves out the whole look when one of its versions cannot be read, names it, and keeps the other looks', async () => {
    const { context, proof, version } = await provenOnSamples();
    expect(await saveProvenProjectMethod('project', context, proof)).toBe('saved');
    const row = (await rows()).find((entry): entry is Record<string, unknown> => typeof entry === 'object' && entry !== null && 'version' in entry)!;
    const put = (methodId: string) => runImageMethodTransaction('project', 'readwrite', (_incarnation, _values, store) => {
      store.put({ ...row, id: JSON.stringify(['image-method', 'project', methodId, 'f'.repeat(64)]) });
    });
    await put('damaged-look');
    expect(await readSavedProjectMethods('project')).toMatchObject({ methods: [{ methodId: version.methodId }], unreadableMethodIds: ['damaged-look'] });
    expect(await savedLookDeleted('project', 'damaged-look')).toBe(false);
    expect(await savedLookDeleted('project', 'never-saved')).toBe(true);
    await put(version.methodId);
    const before = await rows();
    const saved = await readSavedProjectMethods('project');
    expect(saved).toEqual({ methods: [], unreadableMethodIds: ['damaged-look', version.methodId].sort() });
    expect(await saveProvenProjectMethod('project', context, proof)).toBe('failed');
    expect(await rows()).toEqual(before);
  });

  it('re-proves an engine-authored look on-device and appends a successor while retaining the previous proof and Keep coverage', async () => {
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    const { context, proof, project, sources, version } = await provenOnSamples();
    expect(await saveProvenProjectMethod(project.id, context, proof)).toBe('saved');
    // Kept before the successor below is saved: a newer saved version with other content refuses an older draft.
    const history = await methodJobTestSetup();
    await history.coordinator.runNext();
    expect(await keepProjectMethodResults('method-job', [0], { database: history.database, ...history.publication })).toEqual(['kept']);
    const stale = await staleSampleTestLook(version, proof);
    const budget = { maxDepth: 12, maxNodes: 5000, maxStringCodeUnits: 60000, maxUtf8Bytes: 150000 };
    const stored = (await rows()).find(row => typeof row === 'object' && row !== null && 'evidence' in row) as {
      id: string; evidence: { basis: string; requirementCount: number };
    };
    const evidence = { ...stored.evidence, sampleProof: stale.proof };
    const oldRow = { ...stored, version: stale.version, evidence,
      id: JSON.stringify(['image-method', project.id, stale.version.methodId, stale.version.contentDigest]),
      evidenceDigest: await sha256Text(canonicalStableJson([stale.version.methodId, stale.version.contentDigest, evidence.basis,
        evidence.requirementCount, stale.proof], budget), { domain: 'general-image-method-evidence-v5' }) };
    await runImageMethodTransaction(project.id, 'readwrite', (_incarnation, _rows, store) => {
      store.delete(stored.id);
      store.put(oldRow);
    });
    const before = JSON.stringify((await rows()).find(row => (row as { id: string }).id === oldRow.id));
    const method = (await readSavedProjectMethods(project.id))!.methods[0]!;
    expect(method.versions[0]!.stale).toBe(true);
    expect((await readProjectLookLabels([project.id])).get(project.id)).toMatchObject([{ stale: true }]);

    const source = vi.fn(async (_project: LibraryProject, id: string) => sources.find(photo => photo.identity === id)!);
    const subject = vi.fn(async () => undefined);
    const ids = sources.map(photo => photo.identity);
    await expect(projectMethodRunSubmission(project, stale.version, stale.proof, ids, source)).rejects.toThrow(COPY.staleLook);
    await expect(tryProjectMethodOnSamples(project, stale.version, {}, ids, source, undefined, undefined, subject)).rejects.toThrow(COPY.staleLook);
    expect(source).not.toHaveBeenCalled();
    expect(subject).not.toHaveBeenCalled();

    const retry = await prepareProjectLookReproof(method, method.versions[0]!);
    const next = retry?.next;
    expect(next).toMatchObject({ methodId: version.methodId, version: 2, parentDigest: stale.version.contentDigest,
      definition: { ...version.definition, artifact: { ...version.definition.artifact, logos: HAND_BUILT_LOGOS_DEFAULT } }, provenance: version.provenance });
    const trials = await tryProjectMethodOnSamples(project, next!, {}, ids, source);
    for (const trial of trials) expect(await acceptProjectSample(trial)).toBe(true);
    const accepted = (await proveProjectMethod(next!, {}, trials))!;
    expect(await saveProvenProjectMethod(project.id, accepted.context, accepted.proof)).toBe('saved');
    expect(JSON.stringify((await rows()).find(row => (row as { id: string }).id === oldRow.id))).toBe(before);
    const savedAgain = (await readSavedProjectMethods(project.id))!.methods[0]!;
    expect(savedAgain.versions.map(entry => entry.stale)).toEqual([true, false]);
    expect(await prepareProjectLookReproof(savedAgain, savedAgain.versions[0]!)).toMatchObject({
      next: null, existing: { version: next, stale: false },
    });
    expect((await readProjectLookLabels([project.id])).get(project.id)).toMatchObject([{ stale: false }]);

    const coverage = await readProjectMethodCoverage(history.project, [next!.methodId], history.database);
    expect(coverage.get(next!.methodId)?.kept).toBe(1);
  });

  it('carries hand settings and maps them for an engine recipe whose capability revision cannot be rebound', async () => {
    const { proof } = await provenOnSamples();
    const settings = { name: 'Catalogue', request: 'Grey with no shadow', background: '#f2f2f2', margin: 0.15, shadow: 'remove',
      anchorClipped: true, size: { width: 1600, height: 2000 } } as const;
    const version = await handBuiltMethodVersion(settings);
    const stale = { ...await staleSampleTestLook(version, { ...proof, parameters: { margin: 0.16 } }), stale: true };
    const method = { methodId: version.methodId, name: settings.name, versions: [stale] };
    const retry = await prepareProjectLookReproof(method, stale);
    expect(retry?.settings).toEqual({ ...settings, margin: 0.16, logos: HAND_BUILT_LOGOS_DEFAULT, maxEnlargement: HAND_BUILT_MAX_ENLARGEMENT_DEFAULT });
    expect(handBuiltSettingsOf(retry!.next!)).toEqual(retry?.settings);
    const definition = structuredClone(stale.version.definition);
    if (definition.schema !== 'general-image-method-v6') throw new Error('Expected a local fixture');
    const unsupported = { ...stale, version: { ...stale.version, definition: { ...definition, artifact: { ...definition.artifact, capabilityRevision: 'retired' } },
      provenance: { ...stale.version.provenance, model: 'engine' } } };
    expect(await prepareProjectLookReproof({ ...method, versions: [unsupported] }, unsupported)).toEqual({ settings: retry?.settings, next: null });
  });

  it('cannot accept a sample whose checks did not pass', async () => {
    const sources = await sampleTestSources(3);
    sources[0]!.rgba.fill(255);
    const project = { id: 'project', name: 'P', createdAt: 1, updatedAt: 1, documents: [] } as LibraryProject;
    const [trial] = await tryProjectMethodOnSamples(project, await sampleTestVersion(), {}, [sources[0]!.identity], async () => sources[0]!);
    expect(trial!.trial?.result.status).toBe('needs-check');
    expect(trial!.reason).toBeTruthy();
    expect(await acceptProjectSample(trial!)).toBe(false);
  });

  it('says a sample is waiting for the look model only when the model was refused and nothing else held the photo', async () => {
    const [source] = await sampleTestSources(3);
    const project = { id: 'project', name: 'P', createdAt: 1, updatedAt: 1, documents: [] } as LibraryProject;
    const version = await sampleTestVersion();
    const reasonFor = async (refusalReason: string, refused: boolean, answeredWithout: boolean) => {
      const evidence: ProjectMethodExecutionPorts['subjectEvidence'] = async (_definition, bound) => {
        if (refused) noteObjectModelRefusal();
        const { pixelDigest } = (await methodSampleWitness(source!.identity, bound))!;
        const answer = { width: bound.width, height: bound.height, pixelDigest, refusalReason, route: 'smooth-backdrop' };
        if (answeredWithout) noteAnsweredWithoutModel(answer, [{ reason: 'local-object-model-unavailable' }]);
        return answer;
      };
      const [trial] = await tryProjectMethodOnSamples(project, version, {}, [source!.identity], async () => source!, undefined, undefined, evidence);
      expect(trial!.trial?.result.status).toBe('needs-check');
      return trial!.reason;
    };
    expect(await reasonFor('not-separated', true, true)).toBe(COPY.sampleNeedsModel);
    expect(await reasonFor('not-separated; local-object-model-unavailable', true, false)).toBe(COPY.sampleNeedsModel);
    // The model is here but failed to load, the photo was judged on its own merits, or something else held it.
    expect(await reasonFor('not-separated', false, true)).toBe(projectMethodReasonText(['not-separated']));
    expect(await reasonFor('not-separated', true, false)).toBe(projectMethodReasonText(['not-separated']));
    expect(await reasonFor('more-than-one-product', true, true)).toBe(projectMethodReasonText(['more-than-one-product']));
  });

  it('stops cancelled sample trials without reading the next photo or publishing progress', async () => {
    const { project, version, sources } = await provenOnSamples();
    const controller = new AbortController();
    const onProgress = vi.fn();
    const read = vi.fn(async () => {
      controller.abort();
      controller.signal.throwIfAborted();
      return sources[0]!;
    });
    expect(await tryProjectMethodOnSamples(project, version, {}, sources.map(s => s.identity), read, onProgress, controller.signal)).toEqual([]);
    expect(read).toHaveBeenCalledOnce();
    expect(onProgress).not.toHaveBeenCalled();
  });

  it('passes the sample abort signal into subject evidence before running the method', async () => {
    const { project, version, sources } = await provenOnSamples();
    const controller = new AbortController();
    const onProgress = vi.fn();
    const read = vi.fn(async () => sources[0]!);
    const subjectEvidence = vi.fn(async () => { controller.abort(); return undefined; });
    expect(await tryProjectMethodOnSamples(project, version, {}, sources.map(s => s.identity),
      read, onProgress, controller.signal, subjectEvidence, null)).toEqual([]);
    expect(subjectEvidence).toHaveBeenCalledExactlyOnceWith(version.definition, sources[0], controller.signal);
    expect(read).toHaveBeenCalledOnce();
    expect(onProgress).not.toHaveBeenCalled();
  });

  it('keeps decoder, stale and unavailable reasons distinct from an internal trial failure and continues', async () => {
    const [source] = await sampleTestSources(1);
    const bytes = encodeRgba8Png({ width: source!.width, height: source!.height, data: source!.rgba });
    const file = new File([new Uint8Array(bytes.subarray(0, bytes.length - 1))], 'broken.png', { type: 'image/png' });
    const handle = { kind: 'file', name: file.name, getFile: async () => file } as FileSystemFileHandle;
    const project: LibraryProject = { id: 'project', name: 'P', createdAt: 1, updatedAt: 1, documents: [
      { id: 'broken', title: file.name, width: source!.width, height: source!.height, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'handle', handle } },
    ] };
    vi.stubGlobal('createImageBitmap', vi.fn());
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    vi.spyOn(methodRunner, 'runLocalMethod').mockRejectedValueOnce(new TypeError('private implementation detail'));
    const progress = vi.fn();
    const trials = await tryProjectMethodOnSamples(project, await sampleTestVersion(), {}, ['broken', 'missing', 'stale', 'bug', 'good'], async (p, id) => {
      if (id === 'stale') throw new ProjectMethodStaleSampleError();
      return ['bug', 'good'].includes(id) ? source! : readProjectMethodSource(p, id);
    }, progress);
    expect(trials.map(t => t.reason)).toEqual([
      ...['unsupported-source-intake', 'source-unavailable', 'stale-sample', 'internal-method-error'].map(code => projectMethodReasonText([code])),
      null,
    ]);
    expect(new Set(trials.map(t => t.reason)).size).toBe(trials.length);
    expect(trials[4]?.trial?.result.status).toBe('checks-passed');
    expect(progress).toHaveBeenCalledTimes(5);
    expect(debug.mock.calls).toEqual([['Method failed unexpectedly.', 'TypeError']]);
  });
});

describe('project method runs', () => {
  it('continues reading once if the dialog closes and hands the submitted job to the next dialog', async () => {
    let finish!: () => void;
    const submit = vi.fn(async (progress: (done: number) => void) => {
      progress(1);
      await new Promise<void>(resolve => { finish = resolve; });
      progress(3);
      return { jobId: 'run-while-closed', unreadable: ['photo-2'] };
    });
    const opened = vi.fn();
    const close = subscribeProjectMethodRunStarts(opened);
    const run = startProjectMethodRun('shop', 3, submit);
    close();
    expect(projectMethodRunStart('shop')).toMatchObject({ state: 'reading', done: 1, total: 3 });
    await startProjectMethodRun('shop', 3, submit);
    expect(submit).toHaveBeenCalledTimes(1);
    const reopened = vi.fn();
    const unsubscribe = subscribeProjectMethodRunStarts(reopened);
    finish();
    await run;
    expect(reopened).toHaveBeenCalledTimes(2);
    const started = projectMethodRunStart('shop')!;
    expect(started).toEqual({ state: 'submitted', jobId: 'run-while-closed', unreadable: ['photo-2'] });
    consumeProjectMethodRunStart('shop', started);
    unsubscribe();
    expect(projectMethodRunStart('shop')).toBeNull();
  });

  it('stops intake before a later window can read or submit any more photos', async () => {
    const s = await methodJobTestSetup();
    const ids = Array.from({ length: 600 }, (_, i) => `ref-${i}`);
    const windows: string[][] = [];
    const readPrepared = vi.fn<typeof readValidPhotoPreps>(async (_project, chunk) => {
      windows.push([...chunk]);
      return new Map();
    });
    const read = vi.fn(async () => s.sources[0]!);
    const submit = vi.fn();
    const run = startProjectMethodRun('stop-intake', ids.length, async (progress, signal) => {
      const staged = await projectMethodRunSubmission(s.project, s.version, s.proof, ids, read, done => {
        progress(done);
        if (done === 257) stopProjectMethodRunIntake('stop-intake');
      }, { reviewDrafts: true }, signal, readPrepared);
      return submit(staged);
    });
    expect(await run).toEqual({ state: 'stopped' });
    consumeProjectMethodRunStart('stop-intake', projectMethodRunStart('stop-intake')!);
    expect(windows).toEqual([ids.slice(0, 256), ids.slice(256, 512)]);
    expect(read).toHaveBeenCalledTimes(257);
    expect(submit).not.toHaveBeenCalled();
  });

  it('reports each Keep as it finishes without publishing the next photo early', async () => {
    const s = await methodJobTestSetup(); await s.coordinator.runNext();
    const progress = vi.fn(async (_ordinal, _outcome, done) => { expect(s.commands()).toBe(done); });
    expect(await keepProjectMethodResults('method-job', [0, 2], { database: s.database, ...s.publication }, progress)).toEqual(['kept', 'kept']);
    expect(progress.mock.calls).toEqual([[0, 'kept', 1], [2, 'kept', 2]]);
  });

  it('a Run changes no project head or History until Keep, and Keep then Undo restores exactly', async () => {
    const s = await methodJobTestSetup();
    const before = structuredClone(s.project);
    const ids = s.project.documents.slice(1).map(d => d.id);
    const { submission } = await projectMethodRunSubmission(s.project, s.version, s.proof, ids, s.publication.readSource, undefined, { browserOnly: true });
    expect(submission.plan.projectMethod).toMatchObject({ browserOnly: true, targets: ids.map(documentRefId => ({ documentRefId })) });
    expect(await sha256Text(methodJobJson(submission.plan))).toBe(await sha256Text(methodJobJson(JSON.parse(JSON.stringify(submission.plan)))));
    const created = await s.database.submit({ ...submission, id: 'run-two' });
    expect(created.status).toBe('created');
    while ((await s.coordinator.runNext()).status === 'ran') { /* Both queued runs finish. */ }
    expect(s.project).toEqual(before);
    expect(s.commands()).toBe(0);
    const results = await projectMethodResultRows(s.database, 'run-two');
    expect(results.map(row => row.documentRefId)).toEqual(ids);
    expect(results.map(row => row.state)).toEqual(['changed', 'changed']);
    expect(await keepProjectMethodResults('run-two', passingOrdinals(results).slice(0, 1), { database: s.database, ...s.publication })).toEqual(['kept']);
    expect(s.commands()).toBe(1);
    expect(s.project.documents[0]).toEqual(before.documents[0]);
    expect(s.project.documents[1]).not.toEqual(before.documents[1]);
    expect((await projectMethodResultRows(s.database, 'run-two'))[0]!.state).toBe('kept');
    expect(await undoProjectMethodResult('run-two', 0, { database: s.database, ...s.publication })).toBe('undone');
    expect(s.project).toEqual(before);
    expect(passingOrdinals(await projectMethodResultRows(s.database, 'run-two'))).toEqual([1]);
  });

  it.each(['cannot-open', 'keep-storage'] as const)('refuses %s before reading the candidate or writing a Keep intent', async refusal => {
    const s = await methodJobTestSetup();
    await s.coordinator.runNext();
    s.publication.readSource.mockClear();
    const candidate = vi.spyOn(s.database, 'readMethodCandidate');
    const journal = vi.spyOn(s.database, 'writeMethodKeepJournal');
    const ports = { database: s.database, ...s.publication, refusePublication: async () => refusal };
    expect(await keepProjectMethodResults('method-job', [0], ports)).toEqual([refusal]);
    expect(candidate).not.toHaveBeenCalled();
    expect(journal).not.toHaveBeenCalled();
    expect(s.publication.readSource).not.toHaveBeenCalled();
    expect(s.publication.publish).not.toHaveBeenCalled();
    expect((await projectMethodResultRows(s.database, 'method-job'))[0]!.state).toBe('changed');
    expect(await keepProjectMethodResults('method-job', [0], { database: s.database, ...s.publication })).toEqual(['kept']);
  });

  it('keeps the next photo when one is too large, and stops only when the device refuses a write', async () => {
    const s = await methodJobTestSetup();
    await s.coordinator.runNext();
    const ports = { database: s.database, ...s.publication };
    let asked = 0;
    expect(await keepProjectMethodResults('method-job', [0, 1], { ...ports,
      refusePublication: async () => asked++ === 0 ? 'keep-storage' as const : null })).toEqual(['keep-storage', 'kept']);

    const full = await methodJobTestSetup();
    await full.coordinator.runNext();
    full.publication.publish.mockImplementation(async (_request, start) => {
      expect(await start()).toBe(true);
      const quota = new StorageFullError(STORAGE_FULL_OPERATION.keep);
      throw new ProjectMethodNotPublishedError(quota.message, false, false, true, false, undefined, quota);
    });
    const outcomes = await keepProjectMethodResults('method-job', [0, 1], { database: full.database, ...full.publication });
    expect(outcomes[0]).toBe('keep-storage');
    expect(outcomes[1]).not.toBe('kept');
    expect(full.publication.publish).toHaveBeenCalledOnce();
  });

  it('withdraws a Keep intent only when nothing was published, so the photo can be kept again', async () => {
    const s = await methodJobTestSetup();
    await s.coordinator.runNext();
    const ports = { database: s.database, ...s.publication };
    s.publication.publish.mockImplementationOnce(async (_request, start) => {
      expect(await start()).toBe(true);
      throw new ProjectMethodNotPublishedError('too large');
    });
    expect(await keepProjectMethodResults('method-job', [0], ports)).toEqual(['not-kept']);
    expect((await projectMethodResultRows(s.database, 'method-job'))[0]!.state).toBe('changed');
    expect(await keepProjectMethodResults('method-job', [0], ports)).toEqual(['kept']);
    // A publication receipt proves the head may have moved: the intent stays and the Keep is never replayed.
    s.publication.publish.mockImplementationOnce(async (request, start) => {
      expect(await start()).toBe(true);
      expect(await s.database.writeMethodPublicationData({ id: projectMethodPublicationId(request.operationId), jobId: 'method-job', ordinal: 1, projectId: 'project', operationId: request.operationId,
        commandId: request.operationId, priorRef: structuredClone(s.project.documents[1]!), priorSourceKind: 'snapshot', nextTileDocumentId: 'next', nextRevision: 1 })).toBe(true);
      throw new ProjectMethodNotPublishedError('claimed');
    });
    expect(await keepProjectMethodResults('method-job', [1], ports)).toEqual(['uncertain']);
    expect(await keepProjectMethodResults('method-job', [1], ports)).toEqual(['uncertain']);
    expect(s.publication.publish).toHaveBeenCalledTimes(3);
  });

  it('lists needs-check photos with their failed check in plain words and never as passing', async () => {
    const s = await methodJobTestSetup();
    s.sources[0]!.rgba.fill(255);
    await s.coordinator.runNext();
    const results = await projectMethodResultRows(s.database, 'method-job');
    expect(results[0]).toMatchObject({ state: 'needs-check', reason: expect.stringMatching(/\w/) });
    expect(results[0]!.reason).not.toMatch(/[a-z]+-[a-z]+:/);
    expect(passingOrdinals(results)).toEqual([1, 2]);
  });

  it('freezes only photos it could read and refuses an empty run', async () => {
    const s = await methodJobTestSetup();
    const read = vi.fn(async (project: LibraryProject, id: string) => { if (id === s.project.documents[1]!.id) throw new Error('unreadable'); return s.publication.readSource(project, id); });
    const { submission, unreadable } = await projectMethodRunSubmission(s.project, s.version, s.proof, s.project.documents.map(d => d.id), read);
    expect(unreadable).toEqual([s.project.documents[1]!.id]);
    expect(submission.plan.projectMethod?.targets.map(t => t.documentRefId)).toEqual([s.project.documents[0]!.id, s.project.documents[2]!.id]);
    await expect(projectMethodRunSubmission(s.project, s.version, s.proof, ['missing'], read)).rejects.toThrow();
  });

  it('stages identical ordered witnesses with a warm hit and a serial fallback', async () => {
    const s = await methodJobTestSetup();
    const ids = s.project.documents.map(ref => ref.id);
    const read = s.publication.readSource;
    const serial = await projectMethodRunSubmission(s.project, s.version, s.proof, ids, read);
    const witness = (await methodSampleWitness(ids[1]!, s.sources[1]!))!;
    read.mockClear();
    const progress = vi.fn();
    const readPrepared = vi.fn(async () => new Map([[ids[1]!, { witness }]]));
    const warm = await projectMethodRunSubmission(s.project, s.version, s.proof, ids, read, progress, undefined, undefined, readPrepared);
    expect(readPrepared).toHaveBeenCalledOnce();
    expect(read.mock.calls.map(([, id]) => id)).toEqual([ids[0], ids[2]]);
    expect(warm.submission.plan.projectMethod).toEqual(serial.submission.plan.projectMethod);
    expect(warm.unreadable).toEqual(serial.unreadable);
    expect(progress.mock.calls).toEqual([[1], [2], [3]]);
  });

  it('yields through a message channel while reading each source', async () => {
    const s = await methodJobTestSetup();
    const RealMessageChannel = globalThis.MessageChannel;
    const postMessage = vi.fn();
    // Count only MessageChannel posts created by the submission; in Vitest threads pool, worker parentPort is also a MessagePort.
    vi.stubGlobal('MessageChannel', class extends RealMessageChannel {
      constructor() {
        super();
        for (const port of [this.port1, this.port2]) {
          const real = port.postMessage.bind(port);
          port.postMessage = ((...args: Parameters<MessagePort['postMessage']>) => {
            postMessage(...args);
            return real(...args);
          }) as MessagePort['postMessage'];
        }
      }
    });
    try {
      const ids = s.project.documents.map(photo => photo.id);
      const progress = vi.fn();
      await projectMethodRunSubmission(s.project, s.version, s.proof, ids, s.publication.readSource, progress);
      expect(progress.mock.calls).toEqual(ids.map((_, index) => [index + 1]));
      expect(postMessage).toHaveBeenCalledTimes(ids.length);
    } finally { vi.unstubAllGlobals(); }
  });
});

describe('hand-built methods and copy', () => {
  it('builds a valid device-local method with logos=keep by default and reads its settings back', async () => {
    const version = await handBuiltMethodVersion({ name: 'Studio white', request: 'White, centred', margin: 0.1, background: '#f2f2f2', shadow: 'remove' });
    expect(version.definition.schema).toBe('general-image-method-v6');
    if (version.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6 look');
    expect(version.definition.artifact.logos).toEqual(HAND_BUILT_LOGOS_DEFAULT);
    expect(version.definition.artifact.maxEnlargement).toBe(HAND_BUILT_MAX_ENLARGEMENT_DEFAULT);
    expect(handBuiltSettingsOf(version)).toEqual({ name: 'Studio white', request: 'White, centred', margin: 0.1, background: '#f2f2f2', shadow: 'remove',
      size: { width: 1200, height: 1200 }, logos: HAND_BUILT_LOGOS_DEFAULT, maxEnlargement: HAND_BUILT_MAX_ENLARGEMENT_DEFAULT });
  });
  it('freezes and reads back an explicit flush-edge preference', async () => {
    const settings = { name: 'Cut edge', request: 'White studio', margin: 0.1, background: '#ffffff', shadow: 'remove', anchorClipped: true } as const;
    const version = await handBuiltMethodVersion(settings);
    expect(handBuiltSettingsOf(version)).toEqual({ ...settings, size: { width: 1200, height: 1200 }, logos: HAND_BUILT_LOGOS_DEFAULT, maxEnlargement: HAND_BUILT_MAX_ENLARGEMENT_DEFAULT });
    expect(version.definition.artifact).toMatchObject({ helpers: expect.arrayContaining([expect.objectContaining({ op: 'frame-subject', edgeClipped: 'anchor-flush' })]) });
  });
  it('distinguishes a found product, a blank preview, and an unreadable preview', () => {
    expect(projectSampleFeatures(null)).toMatchObject({ group: 'Unknown', alpha: null, tone: null, subjectConfidence: null });
    const width = 32, height = 32;
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    expect(projectSampleFeatures({ width, height, data })).toMatchObject({ group: 'Plain background', alpha: 0, ...UNASSESSED_PROJECT_SAMPLE, materialRisk: null });
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (x < 8 || x >= 24 || y < 8 || y >= 24) data[(y * width + x) * 4 + 3] = 0;
    }
    expect(projectSampleFeatures({ width, height, data })).toMatchObject({ group: 'Transparent background', alpha: 0.75, subjectConfidence: 1, materialRisk: null });
  });
  it('honors flush edges at both thumbnail and original size', () => {
    const width = 300, height = 240;
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 60; y < 180; y++) for (let x = 0; x < 150; x++) rgba[(y * width + x) * 4 + 3] = 255;
    const source = { width, height, rgba };
    const thumb = localMethodWorkingSource(source, 240);
    expect(projectSampleFeatures(thumb)).toMatchObject(UNASSESSED_PROJECT_SAMPLE);
    expect(projectSampleFeatures(thumb, true)).toMatchObject({ subjectConfidence: 1, subjectRefusal: null });
    expect(assessProjectSampleSubject(source, true).subjectRefusal?.reason).toBe('cropped-at-source-frame');
    expect(assessProjectSampleSubject(source, true, true)).toMatchObject({ subjectConfidence: 1, subjectRefusal: null,
      framing: { sourceSize: { width, height }, bounds: { x: 0, y: 60, width: 150, height: 120 }, clipped: { left: true } } });
  });
  it('turns machine failure codes into plain words', () => {
    expect(projectMethodReasonText(['cropped-at-source-frame'])).toBe(PROJECT_METHOD_SUBJECT_REASONS.cropped);
    expect(projectMethodReasonText(['subject-fill:outside-method-threshold'])).toBe(projectMethodSampleCheckText('subject-fill', '', 'fail'));
    expect(projectMethodReasonText(['more-than-one-product'])).toBe(PROJECT_METHOD_SUBJECT_REASONS.multiple);
    expect(projectMethodReasonText(['not-separated'], 'busy-scene')).toBe(PROJECT_METHOD_SUBJECT_REASONS.busy);
    expect(projectMethodReasonText(['not-separated'], 'contrast')).not.toBe(PROJECT_METHOD_SUBJECT_REASONS.busy);
    expect(projectMethodReasonText(['mask covers 0.9000 of the frame (> 0.85)'])).toMatch(/too small or too large/);
    expect(projectMethodReasonText(['mark-overlap'])).toBe(PROJECT_METHOD_MARK_REASONS.overlap);
    expect(projectMethodReasonText(['overlay-text'])).toBe(PROJECT_METHOD_MARK_REASONS.overlayText);
    expect(projectMethodReasonText(['margin-text'])).toBe(PROJECT_METHOD_MARK_REASONS.marginText);
    expect(projectMethodReasonText(['margin-text'])).not.toBe(PROJECT_METHOD_MARK_REASONS.overlayText);
    expect(projectMethodReasonText(['possible-overlay-text'])).toBe(PROJECT_METHOD_MARK_REASONS.possibleOverlayText);
    expect(projectMethodReasonText(['mark-not-found'])).toBe(PROJECT_METHOD_MARK_REASONS.markNotFound);
    expect(projectMethodReasonText(['mark-not-on-plain-background'])).toBe(PROJECT_METHOD_MARK_REASONS.notPlainBackground);
    expect(projectMethodReasonText(['something-new'])).toBe('A required check did not pass.');
  });

  it('detects a look saved with the prior implementation digest as an earlier-version look and retries it cleanly', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    await saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [] });
    try {
      const PRIOR_IMPLEMENTATION_DIGEST = '2aee6b0e09c75b751a76d14bc37595b29674410c41748a0c42bdaacdeb2885fb';
      const { LOCAL_METHOD_CHECK_DESCRIPTIONS, LOCAL_METHOD_HELPER_DESCRIPTIONS } = await import('@/lib/automation/generalImage/methodLocalCatalog');

      const { context, proof, project, sources, version } = await provenOnSamples();
      expect(await saveProvenProjectMethod(project.id, context, proof)).toBe('saved');

      const priorDigestFor = async (name: string, semantics: string) =>
        sha256Text(canonicalStableJson({ revision: `${name}-v1`, semantics, implementationDigest: PRIOR_IMPLEMENTATION_DIGEST, runner: 'local-method-runner-v1' },
          { maxDepth: 24, maxNodes: 12000, maxStringCodeUnits: 150000, maxUtf8Bytes: 200000 }));
      const oldDefinition = structuredClone(version.definition);
      if (oldDefinition.schema !== 'general-image-method-v6') throw new Error('Expected v6 definition');
      for (const h of oldDefinition.artifact.helpers) {
        Object.assign(h, { digest: await priorDigestFor(h.op, LOCAL_METHOD_HELPER_DESCRIPTIONS[h.op]) });
      }
      for (const c of oldDefinition.artifact.checks) {
        Object.assign(c, { digest: await priorDigestFor(c.metric, LOCAL_METHOD_CHECK_DESCRIPTIONS[c.metric]) });
      }
      const { digestGeneralImageMethodDefinition } = await import('@/lib/automation/generalImage/methodProtocol');
      const oldContentDigest = await digestGeneralImageMethodDefinition(oldDefinition);
      const oldVersion = { ...version, definition: oldDefinition, contentDigest: oldContentDigest };
      const oldProof = { ...proof, methodContentDigest: oldContentDigest, catalogDigest: '9'.repeat(64) };
      const budget = { maxDepth: 12, maxNodes: 5000, maxStringCodeUnits: 60000, maxUtf8Bytes: 150000 };
      const stored = (await rows()).find(row => typeof row === 'object' && row !== null && 'evidence' in row) as {
        id: string; evidence: { basis: string; requirementCount: number };
      };
      const evidence = { ...stored.evidence, sampleProof: oldProof };
      const oldRow = {
        ...stored,
        version: oldVersion,
        evidence,
        id: JSON.stringify(['image-method', project.id, oldVersion.methodId, oldVersion.contentDigest]),
        evidenceDigest: await sha256Text(canonicalStableJson([oldVersion.methodId, oldVersion.contentDigest, evidence.basis,
          evidence.requirementCount, oldProof], budget), { domain: 'general-image-method-evidence-v5' }),
      };
      await runImageMethodTransaction(project.id, 'readwrite', (_incarnation, _rows, store) => {
        store.delete(stored.id);
        store.put(oldRow);
      });

      const saved = (await readSavedProjectMethods(project.id))!.methods[0]!;
      expect(saved.versions[0]!.stale).toBe(true);
      const retry = await prepareProjectLookReproof(saved, saved.versions[0]!);
      expect(retry?.next).toMatchObject({ methodId: version.methodId, version: 2, parentDigest: oldContentDigest });
      const ids = sources.map(photo => photo.identity);
      const readSource = async (_proj: LibraryProject, id: string) => sources.find(photo => photo.identity === id)!;
      const retriedTrials = await tryProjectMethodOnSamples(project, retry!.next!, {}, ids, readSource);
      for (const trial of retriedTrials) expect(await acceptProjectSample(trial)).toBe(true);
      const reproven = (await proveProjectMethod(retry!.next!, {}, retriedTrials))!;
      expect(await saveProvenProjectMethod(project.id, reproven.context, reproven.proof)).toBe('saved');
      const afterSave = (await readSavedProjectMethods(project.id))!.methods[0]!;
      expect(afterSave.versions.map(v => v.stale)).toEqual([true, false]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

it.each(['light', 'dark', 'coloured', 'glass', 'two'] as const)('uses originals to clear thumbnail misses and preserves studio refusals (%s)', async kind => {
  const version = await handBuiltMethodVersion({ ...HAND_BUILT_DEFAULTS, name: 'Studio', request: COPY.requestDefault });
  if (version.definition.schema !== 'general-image-method-v6') throw new Error('Expected a local recipe');
  const modelSize = SALIENT_OBJECT_MODEL.size;
  const model = vi.spyOn(localObjectEvidence, 'browserLocalObjectModel').mockReturnValue({
    segmentObject: async () => ({ width: modelSize, height: modelSize, alpha: new Uint8Array(modelSize * modelSize).fill(128) }),
    segmentPeople: async () => null,
  });
  try {
    const width = 480, height = 768, rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      const level = Math.round(246 - 29 * y / height);
      for (let x = 0; x < width; x++) {
        const u = x / width, v = y / height;
        const dark = kind === 'dark' || kind === 'two';
        const bg = dark ? [level - 197, level - 197, level - 192]
          : kind === 'coloured' ? [level - 15, level - 65, level - 50] : [level, level, level];
        let colour = bg;
        if (kind === 'glass') {
          const delta = Math.abs(u - 0.5);
          const half = Math.min(0.22, 0.09 + Math.max(0, v - 0.28) * 2.2);
          if (v >= 0.1 && v < 0.86 && delta < half) {
            const rim = delta > half - 0.015 || v < 0.115 || v > 0.84;
            colour = v > 0.6 && v < 0.73 && delta < 0.15 ? [193, 132, 104]
              : bg.map(channel => channel - (rim ? 15 : 4));
          }
        } else if (v >= 0.24 && v < 0.77 && (kind === 'two' ? (u > 0.13 && u < 0.37) || (u > 0.62 && u < 0.86)
          : u > 0.28 && u < 0.72)) {
          colour = kind === 'two' && u > 0.5 ? [153, 179, 232] : dark ? [226, 213, 196] : [70, 38, 27];
        }
        rgba.set([...colour, 255], 4 * (y * width + x));
      }
    }
    const source = { width, height, rgba, identity: kind, revision: '1', decoder: 'test', orientation: 1, profile: 'srgb' as const };
    const ref = { id: kind, title: kind, width, height, layerCount: 1, thumbnail: null, addedAt: 1,
      source: { kind: 'snapshot' as const, tileDocumentId: kind } };
    const thumb = localMethodWorkingSource(source, 240);
    const full = await projectMethodSubjectEvidence(version.definition, source);
    const quick = await projectSampleOption(ref, null, thumb);
    expect(quick, kind).toMatchObject(UNASSESSED_PROJECT_SAMPLE);
    const confirmed = assessProjectSampleSubject(source, true);
    if (kind === 'light' || kind === 'glass') {
      expect(confirmed, kind).toMatchObject({ subjectConfidence: full?.confidence, subjectRefusal: null,
        framing: { sourceSize: { width: source.width, height: source.height } } });
      expect(confirmed.subjectConfidence, kind).toBeGreaterThan(0);
    } else if (kind === 'two') {
      expect(confirmed.subjectRefusal?.reason).toBe('more-than-one-product');
      expect(confirmed.subjectRefusal?.reason).toBe(full?.refusalReason);
    } else {
      // The picker's quick read still cannot outline a product on a dark or coloured sweep, but the method's last
      // on-device route (smooth backdrop) now can, so the full run admits what the picker leaves unassessed.
      expect(confirmed, kind).toEqual(UNASSESSED_PROJECT_SAMPLE);
      expect(full?.refusalReason, kind).toBeUndefined();
      expect(full?.confidence, kind).toBeGreaterThan(0);
    }
  } finally { model.mockRestore(); }
});

it('caps linked-original picker reads using the current file header before decoding', async () => {
  const header = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0x23, 0x28, 0, 0, 0x23, 0x28]);
  const file = new File([header], 'large.png', { type: 'image/png' });
  const readBytes = vi.spyOn(file, 'arrayBuffer');
  const handle = { getFile: async () => file } as FileSystemFileHandle;
  const document = { id: 'linked', title: 'Linked', width: 16, height: 16, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'handle' as const, handle } };
  await expect(readProjectMethodSource({ documents: [document] }, document.id, { maxPixels: 64_000_000 }))
    .rejects.toThrow('project-photo-decode-limit');
  expect(readBytes).not.toHaveBeenCalled();
});

it('leaves an eligible photo unmarked even with a local model available for the run', async () => {
  const version = await handBuiltMethodVersion({ ...HAND_BUILT_DEFAULTS, name: 'Studio', request: COPY.requestDefault });
  const model = vi.spyOn(localObjectEvidence, 'browserLocalObjectModel').mockReturnValue({
    segmentObject: async () => ({ width: SALIENT_OBJECT_MODEL.size, height: SALIENT_OBJECT_MODEL.size,
      alpha: new Uint8Array(SALIENT_OBJECT_MODEL.size ** 2).fill(128) }),
    segmentPeople: async () => null,
  });
  try {
    const source = { ...(await sampleTestSources(1))[0]!, ...catalogueSubjectPhoto(matchingShoes) };
    const thumbnail = localMethodWorkingSource(source, 240);
    expect(projectSampleFeatures(thumbnail)).toMatchObject(UNASSESSED_PROJECT_SAMPLE);
    expect(assessProjectSampleSubject(source, true)).toEqual(UNASSESSED_PROJECT_SAMPLE);
    expect(model).not.toHaveBeenCalled();
    await projectMethodSubjectEvidence(version.definition, source);
    expect(model).toHaveBeenCalledOnce();
  } finally { model.mockRestore(); }
});

it('learns brand marks once before any sample, fails closed across all samples on learning error, caches with AbortSignal, and counts unreadable photos', async () => {
  const brandMarksMod = await import('./projectMethodBrandMarks');
  const sources = await sampleTestSources(4);
  const project: LibraryProject = {
    id: 'project-fail-closed-marks',
    name: 'Project',
    createdAt: 1,
    updatedAt: 1,
    documents: sources.map((s, i) => ({
      id: s.identity,
      title: `Photo ${i}`,
      width: s.width,
      height: s.height,
      layerCount: 1,
      thumbnail: null,
      addedAt: 1,
      source: { kind: 'snapshot' as const, tileDocumentId: `tile-${i}` },
    })),
  };
  const version = await sampleTestVersion();
  const readSource = vi.fn(async (_project: LibraryProject, id: string) => sources.find(s => s.identity === id)!);

  // 1) A throw during sample-path mark learning must run once before any sample and fail closed on every sample.
  const learnSpy = vi.spyOn(brandMarksMod, 'learnProjectBrandMarks').mockRejectedValue(new Error('learning crashed'));
  try {
    const failedTrials = await tryProjectMethodOnSamples(
      project,
      version,
      {},
      sources.slice(0, 3).map(s => s.identity),
      readSource,
    );
    expect(learnSpy).toHaveBeenCalledOnce();
    expect(readSource).not.toHaveBeenCalled();
    expect(failedTrials).toHaveLength(3);
    expect(failedTrials.every(t => t.trial === null && t.reason === PROJECT_METHOD_MARK_REASONS.markCheckFailed)).toBe(true);
  } finally {
    learnSpy.mockRestore();
  }

  // 2) Unreadable photos are counted so < 3 distinct records not-checked, and partly unreadable/empty results are never cached.
  const partialReader = vi.fn(async (_project: LibraryProject, id: string) => {
    if (id === sources[2]!.identity || id === sources[3]!.identity) throw new Error('disk read error');
    return sources.find(s => s.identity === id)!;
  });
  const ac = new AbortController();
  const digest = 'a'.repeat(64);
  const first = await brandMarksMod.learnProjectBrandMarks(project, partialReader, ac.signal, digest);
  expect(first.unreadablePhotos).toBe(2);
  expect(first.distinctPhotos).toBe(2);
  expect(first.templates).toHaveLength(0);
  expect(partialReader).toHaveBeenCalledTimes(4);

  // Second call with same digest must NOT reuse the partly unreadable empty result.
  const second = await brandMarksMod.learnProjectBrandMarks(project, partialReader, new AbortController().signal, digest);
  expect(second).toEqual(first);
  expect(partialReader).toHaveBeenCalledTimes(8);

  // Running samples against that partially-unreadable set records markAction 'not-checked' / 'too-few-photos'.
  const trials = await tryProjectMethodOnSamples(
    project,
    version,
    {},
    sources.slice(0, 2).map(s => s.identity),
    readSource,
    undefined,
    undefined,
    undefined,
    first,
  );
  expect(trials).toHaveLength(2);
  for (const trial of trials) {
    expect(trial.trial?.result.receipt.derived?.markAction).toBe('not-checked');
    expect(trial.trial?.result.receipt.derived?.markNotCheckedReason).toBe('too-few-photos');
  }
});

it('runs photo-and-set-summary capabilities in tryProjectMethodOnSamples using the whole project photo set and one session per capability', async () => {
  const { digestGeneralImageMethodDefinition } = await import('@/lib/automation/generalImage/methodProtocol');
  const { buildMethodCapabilityBinding } = await import('@/lib/automation/generalImage/methodRecipeProtocol');
  const { CAPABILITY_RUNTIME_DIGEST } = await import('@/lib/automation/generalImage/capability/capabilityProof');
  const { sampleTestProof } = await import('@/lib/automation/generalImage/methodSampleTestFixtures');

  const base = await sampleTestVersion();
  if (base.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6');
  const limits = { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 250 } as const;
  const setCap = await buildMethodCapabilityBinding({
    capabilityId: 'cap-sample-set',
    name: 'Sample Set Check',
    sentence: 'Checks sample against the whole project photo set.',
    runtime: 'capability-js-v1',
    stdRevision: 'capability-std-v2',
    runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
    stage: 'pre-check',
    inputKind: 'photo-and-set-summary',
    outputKind: 'verdict',
    limits,
    setReducerSource: 'function reduceSet(rasters, std) { const o = std.u8(2); o[0] = rasters.count >= 3 ? 1 : 0; o[1] = rasters.count; return o; }',
    source: 'function run(photo, std, summary) { const o = std.u8(2); o[0] = summary && summary[0] === 1 ? 1 : 0; o[1] = o[0] ? 0 : 1; return o; }',
    proofDigest: '6'.repeat(64),
  });
  const capDef = { ...base.definition, artifact: { ...base.definition.artifact, capabilities: [setCap] } };
  const capVersion = { ...base, definition: capDef, contentDigest: await digestGeneralImageMethodDefinition(capDef) };
  const { sources } = await sampleTestProof(base);
  const project: LibraryProject = {
    id: 'proj-sample-set',
    name: 'Sample Set',
    createdAt: 1,
    updatedAt: 1,
    documents: sources.map((s, idx) => ({
      id: s.identity,
      title: `Photo ${idx}`,
      width: s.width,
      height: s.height,
      layerCount: 1,
      thumbnail: null,
      addedAt: 1,
      revisionAtAdd: 1,
      source: { kind: 'snapshot' as const, tileDocumentId: `tile-${idx}`, fidelity: 'editable' as const },
      versions: [],
    })),
  };

  let closedCount = 0;
  const reducedCounts: number[] = [];
  const openCapabilitySandbox = vi.fn(async () => ({
    reduceSet: async (rasters: { readonly count: number }) => {
      reducedCounts.push(rasters.count);
      return { summary: new Uint8Array([rasters.count >= 3 ? 1 : 0, rasters.count]), elapsedMs: 1, usedBytes: 2, fuelRemaining: 100 };
    },
    executePhoto: async (_photo: unknown, summary?: Uint8Array) => {
      const ok = Boolean(summary && summary[0] === 1);
      return {
        result: { kind: 'verdict' as const, pass: ok, reasonCode: ok ? 0 : 1, reasonText: ok ? '' : 'missing-summary' },
        elapsedMs: 1,
        usedBytes: 2,
        fuelRemaining: 100,
      };
    },
    close: async () => { closedCount++; },
  }));

  const readSource = async (_proj: LibraryProject, id: string) => sources.find(s => s.identity === id)!;
  const trials = await tryProjectMethodOnSamples(
    project,
    capVersion,
    {},
    sources.slice(0, 2).map(s => s.identity),
    readSource,
    undefined,
    undefined,
    undefined,
    null,
    undefined,
    undefined,
    openCapabilitySandbox,
  );
  expect(trials).toHaveLength(2);
  expect(trials.every(t => t.trial?.result.status === 'checks-passed')).toBe(true);
  expect(reducedCounts).toEqual([3]);
  expect(openCapabilitySandbox).toHaveBeenCalledTimes(1);
  expect(closedCount).toBe(1);
});

it('hydrates failedCapability, capabilityVerdicts, capabilityMeasurements, and appliedCapabilities in projectMethodRowsFromItems and formats sample holds with step names', async () => {
  const rowsResult = await projectMethodRowsFromItems([
    {
      jobId: 'cap-job',
      ordinal: 0,
      attachmentId: 'a0',
      documentRefId: 'doc-ready',
      status: 'succeeded',
      startedAt: 1,
      endedAt: 2,
      exportCount: 0,
      skipReason: null,
      methodResult: {
        candidateId: 'c0',
        payloadDigest: 'a'.repeat(64),
        storageBytes: 64,
        executionJson: JSON.stringify({
          appliedCapabilities: [
            { capabilityId: 'cap-clean-header', name: 'Clear top heading text', outputKind: 'exclusion-mask', acted: true },
          ],
        }),
      },
    },
    {
      jobId: 'cap-job',
      ordinal: 1,
      attachmentId: 'a1',
      documentRefId: 'doc-verdict-held',
      status: 'skipped',
      startedAt: 2,
      endedAt: 3,
      exportCount: 0,
      skipReason: 'Hold multiple-item kits',
      needsCheck: true,
      methodFailureJson: JSON.stringify({
        failures: ['capability-verdict:Hold multiple-item kits'],
        capabilityVerdicts: [{
          capabilityId: 'cap-kits',
          name: 'Hold multiple-item kits',
          pass: false,
          reasonCode: 2,
          reasonText: 'Kit with several separate parts.',
        }],
        failedCapability: {
          capabilityId: 'cap-kits',
          name: 'Hold multiple-item kits',
          outputKind: 'verdict',
          code: 'capability-verdict',
          reasonCode: 2,
          reasonText: 'Kit with several separate parts.',
        },
      }),
    },
    {
      jobId: 'cap-job',
      ordinal: 2,
      attachmentId: 'a2',
      documentRefId: 'doc-mask-held',
      status: 'skipped',
      startedAt: 3,
      endedAt: 4,
      exportCount: 0,
      skipReason: 'Clear top heading text',
      needsCheck: true,
      methodFailureJson: JSON.stringify({
        failures: ['capability-mask-touched-product'],
        failedCapability: {
          capabilityId: 'cap-clean-header',
          name: 'Clear top heading text',
          outputKind: 'exclusion-mask',
          code: 'capability-mask-touched-product',
        },
      }),
    },
  ]);

  expect(rowsResult[0]?.appliedCapabilities).toEqual([
    { capabilityId: 'cap-clean-header', name: 'Clear top heading text', outputKind: 'exclusion-mask', acted: true },
  ]);
  expect(rowsResult[1]?.reason).toBe('Kit with several separate parts.');
  expect(rowsResult[1]?.failure?.failedCapability).toEqual({
    capabilityId: 'cap-kits',
    name: 'Hold multiple-item kits',
    outputKind: 'verdict',
    code: 'capability-verdict',
    reasonCode: 2,
    reasonText: 'Kit with several separate parts.',
  });
  expect(rowsResult[1]?.failure?.capabilityVerdicts).toHaveLength(1);
  expect(rowsResult[2]?.reason).toBe(COPY.cardMaskTouchedProduct);
  expect(rowsResult[2]?.failure?.failedCapability).toEqual({
    capabilityId: 'cap-clean-header',
    name: 'Clear top heading text',
    outputKind: 'exclusion-mask',
    code: 'capability-mask-touched-product',
  });

  // Sample trial held by a verdict capability prefixes the step name onto the closed-table verdict reason.
  const { buildMethodCapabilityBinding } = await import('@/lib/automation/generalImage/methodRecipeProtocol');
  const { digestGeneralImageMethodDefinition } = await import('@/lib/automation/generalImage/methodProtocol');
  const { CAPABILITY_RUNTIME_DIGEST } = await import('@/lib/automation/generalImage/capability/capabilityProof');
  const baseVersion = await sampleTestVersion();
  if (baseVersion.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6');
  const holdBinding = await buildMethodCapabilityBinding({
    capabilityId: 'cap-hold-sheets',
    name: 'Hold number sheets',
    sentence: 'Hold self-adhesive label sheets for review.',
    runtime: 'capability-js-v1',
    stdRevision: 'capability-std-v2',
    runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
    stage: 'pre-check',
    inputKind: 'photo-rgba8',
    outputKind: 'verdict',
    limits: { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 250 },
    source: 'function run(photo, std, summary) { const o = std.u8(2); o[0] = 0; o[1] = 3; return o; }',
    proofDigest: '9'.repeat(64),
  });
  const capDef = { ...baseVersion.definition, artifact: { ...baseVersion.definition.artifact, capabilities: [holdBinding] } };
  const capVersion = { ...baseVersion, definition: capDef, contentDigest: await digestGeneralImageMethodDefinition(capDef) };
  const sources = await sampleTestSources(1);
  const project: LibraryProject = { id: 'p-hold', name: 'P', createdAt: 1, updatedAt: 1, documents: [] };
  const [sampleTrial] = await tryProjectMethodOnSamples(
    project,
    capVersion,
    {},
    [sources[0]!.identity],
    async () => sources[0]!,
    undefined,
    undefined,
    undefined,
    null,
    undefined,
    undefined,
    async () => ({
      reduceSet: async () => { throw new Error('unused'); },
      executePhoto: async () => ({
        result: { kind: 'verdict' as const, pass: false, reasonCode: 3, reasonText: 'Sheet of labels or repeated items.' },
        elapsedMs: 1,
        usedBytes: 2,
        fuelRemaining: 100,
      }),
      close: async () => {},
    }),
  );
  expect(sampleTrial?.trial?.result.status).toBe('needs-check');
  expect(sampleTrial?.reason).toBe('Held by “Hold number sheets”: Sheet of labels or repeated items.');
});

describe('deriveProjectMethodRowFreshness at review scale', () => {
  type Row = Parameters<typeof deriveProjectMethodRowFreshness>[0][number];
  type Project = Parameters<typeof deriveProjectMethodRowFreshness>[1];
  type Scope = Parameters<typeof deriveProjectMethodRowFreshness>[2];
  /** The implementation before the head index: one filter over every photo per row. */
  function referenceFreshness(rows: readonly Row[], project: Project, scope?: Scope): Row[] {
    if (!project) return [...rows];
    return rows.map(row => {
      if (row.state !== 'changed') return row;
      const target = scope?.targets?.[row.ordinal];
      const head: ProjectMethodSourceHead | undefined = row.recordedHead ?? (target && target.headTileDocumentId !== undefined
        ? { headTileDocumentId: target.headTileDocumentId, revisionAtAdd: target.revisionAtAdd ?? null, versionCount: target.versionCount ?? 0 }
        : undefined);
      const current = (() => {
        if (scope?.projectCreatedAt !== undefined && project.createdAt !== scope.projectCreatedAt) return false;
        const matches = project.documents.filter(item => item.id === row.documentRefId);
        const ref = matches.length === 1 ? matches[0] : undefined;
        if (!ref) return false;
        if (!head) return true;
        return matchesProjectPhotoHead(ref, { tileDocumentId: head.headTileDocumentId, revisionAtAdd: head.revisionAtAdd })
          && (ref.versions?.length ?? 0) === head.versionCount;
      })();
      return current ? row : { ...row, state: 'stale' as const, reason: COPY.stalePhoto };
    });
  }

  it('matches the per-row scan over 1,000 rows and 1,000 photos while walking the photos a bounded number of times', () => {
    const documents = Array.from({ length: 1000 }, (_, index) => ({
      id: index === 999 ? 'photo-7' : `photo-${index}`, title: 'Photo', width: 4, height: 4, layerCount: 1, addedAt: index, thumbnail: null,
      ...(index % 3 === 0 ? { revisionAtAdd: 2 } : {}),
      ...(index % 5 === 0 ? { versions: [{ tileDocumentId: 'old' }] } : {}),
      source: { kind: 'snapshot', tileDocumentId: `tile-${index % 4}`, fidelity: 'editable' },
    })) as unknown as LibraryProject['documents'];
    const states: Row['state'][] = ['changed', 'changed', 'changed', 'kept', 'needs-check'];
    const rows: Row[] = Array.from({ length: 1000 }, (_, ordinal) => ({
      ordinal, documentRefId: ordinal % 97 === 0 ? 'absent' : `photo-${(ordinal * 7) % 1000}`, state: states[ordinal % 5]!, reason: null,
      ...(ordinal % 2 ? { recordedHead: { headTileDocumentId: `tile-${ordinal % 4}`, revisionAtAdd: ordinal % 3 ? null : 2, versionCount: ordinal % 5 === 0 ? 1 : 0 } } : {}),
    }));
    const scope = { projectCreatedAt: 9, targets: rows.map((row, ordinal) => ({ documentRefId: row.documentRefId,
      headTileDocumentId: `tile-${ordinal % 4}`, revisionAtAdd: ordinal % 3 ? null : 2, versionCount: 0, sourceJson: '{}' })) };
    let walks = 0;
    const counted = new Proxy(documents, { get(target, key, receiver) {
      if (key === Symbol.iterator || key === 'filter' || key === 'find' || key === 'forEach' || key === 'map' || key === 'some') walks++;
      return Reflect.get(target, key, receiver) as unknown;
    } });
    const project = { createdAt: 9, documents: counted };

    const derived = deriveProjectMethodRowFreshness(rows, project, scope);
    expect(walks).toBeLessThanOrEqual(2);
    const expected = referenceFreshness(rows, { createdAt: 9, documents }, scope);
    expect(derived).toEqual(expected);
    derived.forEach((row, index) => { if (expected[index] === rows[index]) expect(row).toBe(rows[index]); });
    expect(derived.filter(row => row.state === 'stale').length).toBeGreaterThan(50);
    expect(derived.some(row => row.documentRefId === 'photo-7' && row.state === 'stale')).toBe(true);
    expect(derived.filter(row => rows[row.ordinal]!.state === 'changed' && row.state === 'changed').length).toBeGreaterThan(50);
    expect(deriveProjectMethodRowFreshness(rows, { createdAt: 8, documents }, scope)).toEqual(referenceFreshness(rows, { createdAt: 8, documents }, scope));
  });
});

describe('suggestProjectSamples prefers untouched photos', () => {
  const makeOption = (index: number, flags: { edited?: true; rejected?: true } = {}) => {
    const digest = index.toString(16).padStart(64, '0');
    return {
      sample: {
        id: `p${index}`, sourceIdentity: `p${index}`, revision: 'thumbnail',
        originalByteDigest: digest, pixelDigest: digest,
        width: 1200, height: 800, decoder: 'thumbnail', orientation: 1, profile: 'srgb' as const, originalProfile: null,
      },
      group: index % 2 === 0 ? 'Plain background' : 'Busy background',
      alpha: 0, plainBackground: index % 2 === 0 ? 0.9 : 0.2, tone: (index + 1) / 13, materialRisk: null, subjectConfidence: null,
      ...flags,
    };
  };

  it('leaves out edited photos while at least 3 untouched remain, falls back to non-rejected at 10 of 12, and still works when all 12 are edited', async () => {
    const baseline = suggestProjectSamples(Array.from({ length: 12 }, (_, i) => makeOption(i)), 12);
    expect(baseline).toHaveLength(3);

    // 5 of 12 edited: none of the 5 edited photos are suggested.
    const editedFive = new Set([1, 4, 5, 6, 11]);
    const fiveOpts = Array.from({ length: 12 }, (_, i) => makeOption(i, editedFive.has(i) ? { edited: true } : {}));
    const fiveSuggested = suggestProjectSamples(fiveOpts, 12);
    expect(fiveSuggested).toHaveLength(3);
    expect(fiveSuggested.every(id => !editedFive.has(Number(id.slice(1))))).toBe(true);

    // 10 of 12 edited (only 2 untouched remain, below 3): keeps both untouched photos and fills the 3rd slot from edited non-rejected.
    const tenOpts = Array.from({ length: 12 }, (_, i) =>
      makeOption(i, i === 0 ? { rejected: true } : i < 10 ? { edited: true } : {}));
    const tenSuggested = suggestProjectSamples(tenOpts, 12);
    expect(tenSuggested).toHaveLength(3);
    expect(tenSuggested).toContain('p10');
    expect(tenSuggested).toContain('p11');
    expect(tenSuggested).not.toContain('p0');

    // Even in a 4-photo seed [u1, u2, e1, e2], both untouched photos are kept when picking 3.
    const fourSeed = [
      makeOption(10),
      makeOption(11),
      makeOption(1, { edited: true }),
      makeOption(2, { edited: true }),
    ];
    const fourSuggested = suggestProjectSamples(fourSeed, 12);
    expect(fourSuggested).toHaveLength(3);
    expect(fourSuggested).toContain('p10');
    expect(fourSuggested).toContain('p11');

    // All 12 edited (e.g. when Looks… is opened from the header): still suggests 3 photos.
    const allEdited = suggestProjectSamples(Array.from({ length: 12 }, (_, i) => makeOption(i, { edited: true })), 12);
    expect(allEdited).toHaveLength(3);

    // projectSampleOption sets edited: true on a saved edit (matching Overview's Edited count) and omits it on an untouched photo.
    const untouched = await projectSampleOption({
      id: 'u', title: 'Untouched', width: 100, height: 100, layerCount: 1, thumbnail: null, addedAt: 1,
      source: { kind: 'snapshot', tileDocumentId: 't-u' },
    }, null, null);
    const edited = await projectSampleOption({
      id: 'e', title: 'Edited', width: 100, height: 100, layerCount: 3, thumbnail: null, addedAt: 1,
      source: { kind: 'snapshot', tileDocumentId: 't-e2' },
      versions: [{ id: 'v1', tileDocumentId: 't-e1', savedAt: 2, estimatedBytes: 1, revisionAtSave: 1, title: 'Edited', width: 100, height: 100, layerCount: 1 }],
    }, null, null);
    expect(untouched.edited).toBeUndefined();
    expect(edited.edited).toBe(true);
  });
});
