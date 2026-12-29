import { IDBFactory } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import { sampleTestProof } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { loadProjectStrict, saveProject } from '@/lib/library/libraryDb';
import {
  findVersionToEvictOnSave,
  planProjectDocumentVersionV1,
  planRestoreProjectDocumentVersionV1,
} from '@/lib/library/libraryVersionActions';
import {
  replaceProjectImportUpgrades,
  undoProjectImportUpgrades,
  type ImportUpgradeActionPorts,
} from '@/lib/library/organization-lazy/projectImportUpgradeActions';
import { findImportUpgradeMatches } from '@/lib/library/organization-lazy/projectImportUpgradeMatch';
import type { LibraryProject } from '@/lib/library/types';
import { keepProjectMethodResults, undoProjectMethodResult } from './projectMethodKeep';
import { createProjectMethodSubmission } from './projectMethodPlan';
import {
  projectMethodArrivalPhotoIds,
  readProjectMethodCoverage,
  readProjectPhotoLooks,
  type ProjectPhotoLookState,
} from './projectMethodCoverage';
import { readProjectHeldPhotoRun, readProjectKeptLooks, readProjectMethodKeptPhotoIds } from './projectMethodKeptReads';
import { selectProjectWaitingReview } from '@/ui/projects/projectWaitingModel';
import { methodJobTestSetup } from './projectMethodTestFixtures';

it('offers only post-run imports and replacements whose new originals have never been targeted', async () => {
  const { project, database, version } = await methodJobTestSetup();
  const record = (await database.list()).jobs[0]!;
  const initial = { ...record, createdAt: 10 };
  const firstTarget = initial.plan.projectMethod!.targets[0]!;
  const rerun = { ...initial, createdAt: 30, plan: { ...initial.plan, projectMethod: {
    ...initial.plan.projectMethod!, targets: [{ ...firstTarget, documentRefId: 'arrived-and-tried' }],
  } } };
  const firstPhoto = project.documents[0]!;
  const docs: LibraryProject['documents'] = [
    { ...firstPhoto, addedAt: 1 },
    { ...firstPhoto, id: 'arrived-and-tried', addedAt: 20 },
    { ...firstPhoto, id: 'arrived-but-not-tried', addedAt: 20 },
    { ...firstPhoto, id: 'replaced', addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'new-head' },
      versions: [{ id: 'old-version', tileDocumentId: 'old-head', savedAt: 15, estimatedBytes: 8, revisionAtSave: 1 }],
      replacedSource: { tileDocumentId: 'new-head', archivedVersionId: 'old-version', priorVersionIds: ['old-version'] } },
  ];
  expect(projectMethodArrivalPhotoIds(docs, [], version.methodId)).toEqual(new Set());
  expect(projectMethodArrivalPhotoIds(docs, [initial, rerun], version.methodId))
    .toEqual(new Set(['arrived-but-not-tried', 'replaced']));
});

it('counts distinct current photos per saved look using the run and Keep ledgers', async () => {
  const { project, database, coordinator, version, publication, sources } = await methodJobTestSetup();
  const [kept, prepared, failed] = project.documents;
  // The last target reaches the runner and needs a check. It has already been tried.
  publication.readSource.mockImplementation(async (_project, id) => {
    if (id === failed!.id) throw new Error('Unavailable');
    return sources.find(source => source.identity === id)!;
  });
  const read = () => readProjectMethodCoverage(project, [version.methodId, 'another-look'], database);
  expect((await read()).get(version.methodId)).toMatchObject({ kept: 0, prepared: 0, newPhotoIds: [] });
  await coordinator.runNext();
  expect(await keepProjectMethodResults('method-job', [0], { database, ...publication })).toEqual(['kept']);
  project.documents.push({ ...kept!, id: 'new-import' }, { ...kept!, id: 'placeholder', source: { kind: 'placeholder', reason: 'remote-pending' } });
  expect((await read()).get(version.methodId)).toEqual({ kept: 1, prepared: 1, total: 4, newPhotoIds: ['new-import'] });
  expect(await readProjectMethodKeptPhotoIds(project, version.methodId, database)).toEqual([kept!.id]);
  expect(await readProjectMethodKeptPhotoIds(project, 'another-look', database)).toEqual([]);
  expect((await readProjectPhotoLooks(project, database)).states).toEqual(new Map([
    [kept!.id, 'kept'],
    [prepared!.id, 'ready'],
    [failed!.id, 'needs-check'],
  ]));
  const readKept = () => readProjectKeptLooks(project, database, new AbortController().signal);
  expect(await readKept()).toEqual(new Map([[kept!.id, [JSON.stringify([version.methodId, String(version.version)])]]]));
  expect((await read()).get('another-look')?.newPhotoIds).toEqual([kept!.id, prepared!.id, failed!.id, 'new-import']);
  expect(await undoProjectMethodResult('method-job', 0, { database, ...publication })).toBe('undone');
  // Taking the Keep back leaves the photo as it was before it: its result is ready.
  expect((await readProjectPhotoLooks(project, database)).states).toEqual(new Map([
    [kept!.id, 'ready'],
    [prepared!.id, 'ready'],
    [failed!.id, 'needs-check'],
  ]));
  expect(await readKept()).toEqual(new Map());
  expect((await read()).get(version.methodId)).toMatchObject({ kept: 0, prepared: 1, newPhotoIds: ['new-import'] });
  expect((await readProjectMethodCoverage({ ...project, createdAt: 2 }, [version.methodId], database)).get(version.methodId))
    .toMatchObject({ kept: 0, prepared: 0, newPhotoIds: [kept!.id, prepared!.id, failed!.id, 'new-import'] });
});

it('keeps a finished Keep covered across another look or a crop and Save, and uncovers only a replaced photo until kept again', async () => {
  const { project, database, coordinator, version: lookA, proof: proofA, publication, sources } = await methodJobTestSetup();
  await coordinator.runNext();
  expect(await keepProjectMethodResults('method-job', [0, 1], { database, ...publication })).toEqual(['kept', 'kept']);

  const photo0 = project.documents[0]!;
  const photo1 = project.documents[1]!;
  const photo2 = project.documents[2]!;

  // 1. Keep Look A, then Keep Look B on photo 0 -> Look A stays kept.
  const lookB = { ...lookA, methodId: 'studio-b' };
  const { proof: proofB } = await sampleTestProof(lookB);
  const witness0 = (await methodSampleWitness(photo0.id, sources[0]!))!;
  await database.submit(await createProjectMethodSubmission({
    id: 'method-job-b',
    dedupeKey: 'run-b',
    project,
    version: lookB,
    proof: proofB,
    targets: [{ documentRefId: photo0.id, source: witness0 }],
  }));
  await coordinator.runNext();
  expect(await keepProjectMethodResults('method-job-b', [0], { database, ...publication })).toEqual(['kept']);

  const afterLookB = await readProjectMethodCoverage(project, [lookA.methodId, lookB.methodId], database);
  expect(afterLookB.get(lookA.methodId)).toEqual({ kept: 2, prepared: 1, total: 3, newPhotoIds: [] });
  expect(afterLookB.get(lookB.methodId)).toEqual({ kept: 1, prepared: 0, total: 3, newPhotoIds: [photo1.id, photo2.id] });
  expect(await readProjectMethodKeptPhotoIds(project, lookA.methodId, database)).toEqual([photo0.id, photo1.id]);

  // 2. Keep Look A, then crop and Save photo 1 -> Look A stays kept.
  const croppedProject = planProjectDocumentVersionV1(
    project,
    photo1.id,
    {
      tileDocumentId: 'cropped-save-1',
      estimatedBytes: 2048,
      fidelity: 'editable',
      width: 60,
      height: 60,
      layerCount: 1,
      revision: 9,
    },
    'crop-version-1',
    20,
    20,
  )!;
  project.documents = croppedProject.documents;

  const afterCropSave = await readProjectMethodCoverage(project, [lookA.methodId], database);
  expect(afterCropSave.get(lookA.methodId)).toEqual({ kept: 2, prepared: 1, total: 3, newPhotoIds: [] });
  expect((await readProjectPhotoLooks(project, database)).states).toEqual(new Map([
    [photo0.id, 'kept'],
    [photo1.id, 'kept'],
    [photo2.id, 'ready'],
  ]));

  // 3. Replace photo 0 (kept) and photo 2 (prepared) with larger files -> uncovered and listed as new.
  const beforeReplace0 = structuredClone(project.documents[0]!);
  const beforeReplace2 = structuredClone(project.documents[2]!);
  const archived0 = {
    id: 'replace-archive-0',
    tileDocumentId: beforeReplace0.source.kind === 'snapshot' ? beforeReplace0.source.tileDocumentId : 'prior-0',
    savedAt: 30,
    estimatedBytes: 100,
    revisionAtSave: beforeReplace0.revisionAtAdd ?? 0,
  };
  const versions0 = [...(beforeReplace0.versions ?? []), archived0];
  project.documents[0] = {
    ...beforeReplace0,
    width: 1200,
    height: 1200,
    source: { kind: 'snapshot', tileDocumentId: 'upgraded-0-1200', fidelity: 'editable' },
    revisionAtAdd: 1,
    versions: versions0,
    replacedSource: {
      tileDocumentId: 'upgraded-0-1200',
      archivedVersionId: archived0.id,
      priorVersionIds: versions0.map(version => version.id),
    },
  };
  const archived2 = {
    id: 'replace-archive-2',
    tileDocumentId: beforeReplace2.source.kind === 'snapshot' ? beforeReplace2.source.tileDocumentId : 'prior-2',
    savedAt: 30,
    estimatedBytes: 100,
    revisionAtSave: beforeReplace2.revisionAtAdd ?? 0,
  };
  const versions2 = [...(beforeReplace2.versions ?? []), archived2];
  project.documents[2] = {
    ...beforeReplace2,
    width: 1200,
    height: 1200,
    source: { kind: 'snapshot', tileDocumentId: 'upgraded-2-1200', fidelity: 'editable' },
    revisionAtAdd: 1,
    versions: versions2,
    replacedSource: {
      tileDocumentId: 'upgraded-2-1200',
      archivedVersionId: archived2.id,
      priorVersionIds: versions2.map(version => version.id),
    },
  };

  const afterReplace = (await readProjectMethodCoverage(project, [lookA.methodId], database)).get(lookA.methodId);
  expect(afterReplace).toEqual({
    kept: 1,
    prepared: 0,
    total: 3,
    newPhotoIds: [photo0.id, photo2.id],
  });
  expect(await readProjectMethodKeptPhotoIds(project, lookA.methodId, database)).toEqual([photo1.id]);
  expect((await readProjectPhotoLooks(project, database)).states).toEqual(new Map([[photo1.id, 'kept']]));

  // 4. Keep Look A again on the replaced head of photo 0 -> kept again (and stays kept after a later Save).
  await database.submit(await createProjectMethodSubmission({
    id: 'method-job-a-after-replace',
    dedupeKey: 'run-a-after-replace',
    project,
    version: lookA,
    proof: proofA,
    targets: [{ documentRefId: photo0.id, source: witness0 }],
  }));
  await coordinator.runNext();
  expect(await keepProjectMethodResults('method-job-a-after-replace', [0], { database, ...publication })).toEqual(['kept']);

  const postReplaceCropped = planProjectDocumentVersionV1(
    project,
    photo0.id,
    {
      tileDocumentId: 'post-replace-crop-0',
      estimatedBytes: 4096,
      fidelity: 'editable',
      width: 1180,
      height: 1180,
      layerCount: 1,
      revision: 12,
    },
    'post-replace-crop-ver',
    40,
    20,
  )!;
  project.documents = postReplaceCropped.documents;

  expect((await readProjectMethodCoverage(project, [lookA.methodId], database)).get(lookA.methodId)).toEqual({
    kept: 2,
    prepared: 0,
    total: 3,
    newPhotoIds: [photo2.id],
  });
  expect(await readProjectMethodKeptPhotoIds(project, lookA.methodId, database)).toEqual([photo0.id, photo1.id]);
  // Look B was only kept before the replace, so photo 0 remains uncovered for Look B.
  expect((await readProjectMethodCoverage(project, [lookB.methodId], database)).get(lookB.methodId)?.newPhotoIds)
    .toEqual([photo0.id, photo1.id, photo2.id]);
});

it('validates replacedSource on write and ignores malformed replacedSource markers on load without failing the project', async () => {
  const idb = new IDBFactory();
  vi.stubGlobal('indexedDB', idb);
  try {
    const baseProject = {
      id: 'malformed-marker-proj',
      name: 'Marker Validation',
      createdAt: 1,
      updatedAt: 2,
      documents: [{
        id: 'doc-1',
        title: 'SKU-1',
        width: 400,
        height: 400,
        layerCount: 1,
        thumbnail: null,
        source: { kind: 'snapshot' as const, tileDocumentId: 'tile-1' },
        addedAt: 1,
      }],
    };
    await expect(saveProject({
      ...baseProject,
      documents: [{
        ...baseProject.documents[0]!,
        replacedSource: { tileDocumentId: '', archivedVersionId: 'v1', priorVersionIds: [] },
      }],
    })).rejects.toThrow('Cannot store a malformed library project.');

    await saveProject(baseProject);
    await new Promise<void>((resolve, reject) => {
      const openReq = idb.open('gimpshop-library');
      openReq.onerror = () => reject(openReq.error);
      openReq.onsuccess = () => {
        const db = openReq.result;
        const tx = db.transaction('projects', 'readwrite');
        const store = tx.objectStore('projects');
        const getReq = store.get(baseProject.id);
        getReq.onsuccess = () => {
          const raw = getReq.result as typeof baseProject & { documents: Array<Record<string, unknown>> };
          raw.documents[0]!.replacedSource = { tileDocumentId: 42, extra: true };
          store.put(raw);
        };
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); reject(tx.error); };
      };
    });

    const loaded = await loadProjectStrict(baseProject.id);
    expect(loaded).not.toBeNull();
    expect(loaded!.documents).toHaveLength(1);
    expect(loaded!.documents[0]!.replacedSource).toBeUndefined();
  } finally {
    vi.unstubAllGlobals();
  }
});

type TruthTableTransition =
  | 'no-change'
  | 'later-keep-other-look'
  | 'crop-save'
  | 'replaced'
  | 'replaced-then-keep-a'
  | 'undo-replace'
  | 'restore-pre-replace';

type LookCoverageCell = 'kept' | 'ready' | 'attempted' | 'new';

interface TruthTableRowExpectation {
  readonly coverage: Record<'kept' | 'ready' | 'needs-check', LookCoverageCell>;
  readonly lookAState: Record<'kept' | 'ready' | 'needs-check', ProjectPhotoLookState>;
  readonly readyKeepOutcome?: 'kept' | 'stale-source';
}

const TRUTH_TABLE: Record<TruthTableTransition, TruthTableRowExpectation> = {
  'no-change': {
    coverage: { kept: 'kept', ready: 'ready', 'needs-check': 'attempted' },
    lookAState: { kept: 'kept', ready: 'ready', 'needs-check': 'needs-check' },
    readyKeepOutcome: 'kept',
  },
  'later-keep-other-look': {
    coverage: { kept: 'kept', ready: 'new', 'needs-check': 'new' },
    lookAState: { kept: 'kept', ready: 'none', 'needs-check': 'none' },
    readyKeepOutcome: 'stale-source',
  },
  'crop-save': {
    coverage: { kept: 'kept', ready: 'new', 'needs-check': 'new' },
    lookAState: { kept: 'kept', ready: 'none', 'needs-check': 'none' },
    readyKeepOutcome: 'stale-source',
  },
  replaced: {
    coverage: { kept: 'new', ready: 'new', 'needs-check': 'new' },
    lookAState: { kept: 'none', ready: 'none', 'needs-check': 'none' },
    readyKeepOutcome: 'stale-source',
  },
  'replaced-then-keep-a': {
    coverage: { kept: 'kept', ready: 'kept', 'needs-check': 'kept' },
    lookAState: { kept: 'kept', ready: 'kept', 'needs-check': 'kept' },
  },
  'undo-replace': {
    coverage: { kept: 'kept', ready: 'ready', 'needs-check': 'attempted' },
    lookAState: { kept: 'kept', ready: 'ready', 'needs-check': 'needs-check' },
    readyKeepOutcome: 'kept',
  },
  'restore-pre-replace': {
    coverage: { kept: 'kept', ready: 'new', 'needs-check': 'new' },
    lookAState: { kept: 'kept', ready: 'none', 'needs-check': 'none' },
    readyKeepOutcome: 'stale-source',
  },
};

function memoryUpgradePorts(project: LibraryProject, now: () => number): ImportUpgradeActionPorts {
  return {
    loadProject: async id => (id === project.id ? structuredClone(project) : null),
    mutateTileReferences: async (id, mutate, _reason, _now, _a, _b, onCommit) => {
      if (id !== project.id) {
        onCommit?.(false);
        return { status: 'missing' as const };
      }
      const next = mutate(structuredClone(project));
      if (!next) {
        onCommit?.(false);
        return { status: 'no-op' as const, project: structuredClone(project) };
      }
      project.documents = next.documents;
      project.updatedAt = next.updatedAt;
      onCommit?.(true);
      return { status: 'changed' as const, project: structuredClone(project) };
    },
    withPhotoWrite: async (_projectId, _refId, run) => run(),
    isPhotoOpenInCurrentTab: () => false,
    isCloudBacked: () => false,
    verifySnapshotExists: async () => true,
    resolveThumbnailDataUrl: async value => value,
    onProjectCommitted: () => {},
    now,
    pause: async () => {},
  };
}

it.each(Object.keys(TRUTH_TABLE) as TruthTableTransition[])(
  'matches the look coverage and photo look-state truth table across %s',
  async transition => {
    const { project, database, coordinator, version: lookA, proof: proofA, publication, sources } = await methodJobTestSetup();
    const [keptRef, readyRef, checkRef] = project.documents;
    const originalIds = [keptRef!.id, readyRef!.id, checkRef!.id];

    publication.readSource.mockImplementation(async (_proj, id) => {
      if (id === checkRef!.id) throw new Error('Unavailable');
      return sources.find(source => source.identity === id)!;
    });
    await coordinator.runNext();
    expect(await keepProjectMethodResults('method-job', [0], { database, ...publication })).toEqual(['kept']);
    publication.readSource.mockImplementation(async (_proj, id) => sources.find(source => source.identity === id)!);

    let clock = 20;
    const upgradePorts = memoryUpgradePorts(project, () => ++clock);

    const runReplaceAll = async () => {
      const priorDocumentIds = new Set(project.documents.map(doc => doc.id));
      for (const [index, id] of originalIds.entries()) {
        const existing = project.documents.find(doc => doc.id === id)!;
        existing.title = `SKU-${index}`;
        project.documents.push({
          ...existing,
          id: `incoming-${index}`,
          title: `SKU-${index}`,
          width: 1200,
          height: 1200,
          revisionAtAdd: 1,
          versions: undefined,
          replacedSource: undefined,
          source: { kind: 'snapshot', tileDocumentId: `upgraded-${index}`, fidelity: 'editable' },
        });
      }
      const pairs = await findImportUpgradeMatches({ documents: project.documents, priorDocumentIds });
      expect(pairs).toHaveLength(3);
      const replaced = await replaceProjectImportUpgrades(
        { projectId: project.id, projectCreatedAt: project.createdAt, pairs },
        upgradePorts,
      );
      expect(replaced.replacedCount).toBe(3);
      return replaced.undoReceipt!;
    };

    const witnesses = await Promise.all(sources.map(source => methodSampleWitness(source.identity, source)));

    if (transition === 'later-keep-other-look') {
      const lookB = { ...lookA, methodId: 'studio-other' };
      const { proof: proofB } = await sampleTestProof(lookB);
      await database.submit(await createProjectMethodSubmission({
        id: 'method-job-b',
        dedupeKey: 'run-b',
        project,
        version: lookB,
        proof: proofB,
        targets: originalIds.map((documentRefId, index) => ({ documentRefId, source: witnesses[index]! })),
      }));
      await coordinator.runNext();
      expect(await keepProjectMethodResults('method-job-b', [0, 1, 2], { database, ...publication }))
        .toEqual(['kept', 'kept', 'kept']);
    } else if (transition === 'crop-save') {
      for (const [index, id] of originalIds.entries()) {
        const saved = planProjectDocumentVersionV1(
          project,
          id,
          {
            tileDocumentId: `cropped-${index}`,
            estimatedBytes: 2048,
            fidelity: 'editable',
            width: 48,
            height: 48,
            layerCount: 1,
            revision: 9 + index,
          },
          `crop-ver-${index}`,
          ++clock,
          20,
        )!;
        project.documents = saved.documents;
        project.updatedAt = saved.updatedAt;
      }
    } else if (transition === 'replaced') {
      await runReplaceAll();
    } else if (transition === 'replaced-then-keep-a') {
      await runReplaceAll();
      await database.submit(await createProjectMethodSubmission({
        id: 'method-job-a-2',
        dedupeKey: 'run-a-2',
        project,
        version: lookA,
        proof: proofA,
        targets: originalIds.map((documentRefId, index) => ({ documentRefId, source: witnesses[index]! })),
      }));
      await coordinator.runNext();
      expect(await keepProjectMethodResults('method-job-a-2', [0, 1, 2], { database, ...publication }))
        .toEqual(['kept', 'kept', 'kept']);
    } else if (transition === 'undo-replace') {
      const receipt = await runReplaceAll();
      const undone = await undoProjectImportUpgrades(receipt, upgradePorts);
      expect(undone).toMatchObject({ status: 'undone', restoredCount: 3, skippedTitles: [] });
    } else if (transition === 'restore-pre-replace') {
      await runReplaceAll();
      for (const [index, id] of originalIds.entries()) {
        const ref = project.documents.find(doc => doc.id === id)!;
        const versionId = ref.replacedSource!.archivedVersionId;
        const restored = planRestoreProjectDocumentVersionV1(
          project,
          id,
          versionId,
          `outgoing-${index}`,
          ++clock,
        );
        expect(restored.conflict).toBeNull();
        project.documents = restored.project!.documents;
        project.updatedAt = restored.project!.updatedAt;
      }
    }

    const scopedProject: LibraryProject = {
      ...project,
      documents: project.documents.filter(doc => originalIds.includes(doc.id)),
    };
    const lookADatabase = {
      list: async () => {
        const listed = await database.list();
        return { ...listed, jobs: listed.jobs.filter(job => job.plan.recipeId === lookA.methodId) };
      },
      listItems: (jobId: string) => database.listItems(jobId),
    };

    const classifyCoverage = async (photoId: string): Promise<LookCoverageCell> => {
      const single: LibraryProject = {
        ...scopedProject,
        documents: scopedProject.documents.filter(doc => doc.id === photoId),
      };
      const cov = (await readProjectMethodCoverage(single, [lookA.methodId], database)).get(lookA.methodId)!;
      if (cov.kept === 1) return 'kept';
      if (cov.prepared === 1) return 'ready';
      if (cov.newPhotoIds.includes(photoId)) return 'new';
      return 'attempted';
    };

    const actualCoverage = {
      kept: await classifyCoverage(keptRef!.id),
      ready: await classifyCoverage(readyRef!.id),
      'needs-check': await classifyCoverage(checkRef!.id),
    };
    const expected = TRUTH_TABLE[transition];
    expect(actualCoverage).toEqual(expected.coverage);

    const lookAStates = (await readProjectPhotoLooks(scopedProject, lookADatabase)).states;
    expect({
      kept: lookAStates.get(keptRef!.id) ?? 'none',
      ready: lookAStates.get(readyRef!.id) ?? 'none',
      'needs-check': lookAStates.get(checkRef!.id) ?? 'none',
    }).toEqual(expected.lookAState);

    if (expected.readyKeepOutcome) {
      expect(await keepProjectMethodResults('method-job', [1], { database, ...publication }))
        .toEqual([expected.readyKeepOutcome]);
    }
  },
);

it('does not show a v0 look as kept when restoring v1 after two replaces, and keeps post-replace looks excluded when restoring v0', async () => {
  const { project, database, coordinator, version: lookA, publication, sources } = await methodJobTestSetup();
  project.documents = [project.documents[0]!];
  const photoId = project.documents[0]!.id;
  project.documents[0]!.title = 'SKU-DOUBLE';

  // Keep Look A on v0.
  await coordinator.runNext();
  expect(await keepProjectMethodResults('method-job', [0], { database, ...publication })).toEqual(['kept']);
  const keptV0VersionId = project.documents[0]!.versions![0]!.id;

  let clock = 20;
  const upgradePorts = memoryUpgradePorts(project, () => ++clock);

  const replaceWith = async (incomingId: string, tileId: string, size: number) => {
    const priorDocumentIds = new Set(project.documents.map(doc => doc.id));
    project.documents.push({
      ...project.documents[0]!,
      id: incomingId,
      title: 'SKU-DOUBLE',
      width: size,
      height: size,
      revisionAtAdd: 1,
      versions: undefined,
      replacedSource: undefined,
      source: { kind: 'snapshot', tileDocumentId: tileId, fidelity: 'editable' },
    });
    const pairs = await findImportUpgradeMatches({ documents: project.documents, priorDocumentIds });
    expect(pairs).toHaveLength(1);
    const run = await replaceProjectImportUpgrades(
      { projectId: project.id, projectCreatedAt: project.createdAt, pairs },
      upgradePorts,
    );
    expect(run.replacedCount).toBe(1);
    return project.documents[0]!.replacedSource!.archivedVersionId;
  };

  // Replace 1: v0 (with Look A) -> v1.
  const archivedFromReplace1 = await replaceWith('in-v1', 'tile-v1', 800);
  expect((await readProjectMethodCoverage(project, [lookA.methodId], database)).get(lookA.methodId))
    .toEqual({ kept: 0, prepared: 0, total: 1, newPhotoIds: [photoId] });

  // Keep Look B on v1 so v1 has its own look in epoch 1.
  const lookB = { ...lookA, methodId: 'studio-v1-only' };
  const { proof: proofB } = await sampleTestProof(lookB);
  const witness0 = (await methodSampleWitness(photoId, sources[0]!))!;
  await database.submit(await createProjectMethodSubmission({
    id: 'job-b-v1',
    dedupeKey: 'run-b-v1',
    project,
    version: lookB,
    proof: proofB,
    targets: [{ documentRefId: photoId, source: witness0 }],
  }));
  await coordinator.runNext();
  expect(await keepProjectMethodResults('job-b-v1', [0], { database, ...publication })).toEqual(['kept']);

  // Replace 2: v1 -> v2, and Keep Look C on v2.
  const archivedFromReplace2 = await replaceWith('in-v2', 'tile-v2', 1200);
  const lookC = { ...lookA, methodId: 'studio-v2-only' };
  const { proof: proofC } = await sampleTestProof(lookC);
  await database.submit(await createProjectMethodSubmission({
    id: 'job-c-v2',
    dedupeKey: 'run-c-v2',
    project,
    version: lookC,
    proof: proofC,
    targets: [{ documentRefId: photoId, source: witness0 }],
  }));
  await coordinator.runNext();
  expect(await keepProjectMethodResults('job-c-v2', [0], { database, ...publication })).toEqual(['kept']);

  // Restore v1 (archivedFromReplace2): Look A (from v0) and Look C (from v2) must NOT show as kept; Look B (on v1) stays kept.
  const restoredV1 = planRestoreProjectDocumentVersionV1(project, photoId, archivedFromReplace2, 'outgoing-v2', ++clock);
  expect(restoredV1.conflict).toBeNull();
  project.documents = restoredV1.project!.documents;
  project.updatedAt = restoredV1.project!.updatedAt;
  expect(project.documents[0]!.replacedSource).toBeDefined();

  const atV1 = await readProjectMethodCoverage(project, [lookA.methodId, lookB.methodId, lookC.methodId], database);
  expect(atV1.get(lookA.methodId)).toEqual({ kept: 0, prepared: 0, total: 1, newPhotoIds: [photoId] });
  expect(atV1.get(lookB.methodId)).toEqual({ kept: 1, prepared: 0, total: 1, newPhotoIds: [] });
  expect(atV1.get(lookC.methodId)).toEqual({ kept: 0, prepared: 0, total: 1, newPhotoIds: [photoId] });

  // Also test restoring an unedited v1 version (archived before Look B was kept, or raw v1): Look A still must NOT show as kept.
  const v1RawVersion = project.documents[0]!.versions!.find(v => v.tileDocumentId === 'tile-v1')!;
  const restoredRawV1 = planRestoreProjectDocumentVersionV1(project, photoId, v1RawVersion.id, 'outgoing-v1-b', ++clock);
  project.documents = restoredRawV1.project!.documents;
  project.updatedAt = restoredRawV1.project!.updatedAt;
  expect(project.documents[0]!.replacedSource).toBeDefined();
  expect((await readProjectMethodCoverage(project, [lookA.methodId], database)).get(lookA.methodId))
    .toEqual({ kept: 0, prepared: 0, total: 1, newPhotoIds: [photoId] });

  // Restoring the pre-first-replace version retains replacedSource at epoch 0 so Look A stays kept while Look B and Look C stay excluded.
  expect(keptV0VersionId).toBeTruthy();
  const restoredV0 = planRestoreProjectDocumentVersionV1(project, photoId, archivedFromReplace1, 'outgoing-v1-raw', ++clock);
  project.documents = restoredV0.project!.documents;
  project.updatedAt = restoredV0.project!.updatedAt;
  expect(project.documents[0]!.replacedSource?.lineage?.activeEpoch).toBe(0);
  const atV0 = await readProjectMethodCoverage(project, [lookA.methodId, lookB.methodId, lookC.methodId], database);
  expect(atV0.get(lookA.methodId)).toEqual({ kept: 1, prepared: 0, total: 1, newPhotoIds: [] });
  expect(atV0.get(lookB.methodId)).toEqual({ kept: 0, prepared: 0, total: 1, newPhotoIds: [photoId] });
  expect(atV0.get(lookC.methodId)).toEqual({ kept: 0, prepared: 0, total: 1, newPhotoIds: [photoId] });
});

it('does not count a post-replace Keep on an unedited original restored from Versions, while reading legacy markers without lineage as epoch 1', async () => {
  const { project, database, coordinator, version: baseLook, publication, sources } = await methodJobTestSetup();
  // Drain the setup job on baseLook; lookA below has never run on v0.
  await coordinator.runNext();
  project.documents = [project.documents[0]!];
  const photoId = project.documents[0]!.id;
  project.documents[0]!.title = 'SKU-V0-PLAIN';
  const lookA = { ...baseLook, methodId: 'studio-post-replace-only' };
  const { proof: proofA } = await sampleTestProof(lookA);

  let clock = 20;
  const upgradePorts = memoryUpgradePorts(project, () => ++clock);
  const priorDocumentIds = new Set([photoId]);
  project.documents.push({
    ...project.documents[0]!,
    id: 'incoming-v1',
    title: 'SKU-V0-PLAIN',
    width: 1200,
    height: 1200,
    revisionAtAdd: 1,
    versions: undefined,
    replacedSource: undefined,
    source: { kind: 'snapshot', tileDocumentId: 'tile-v1', fidelity: 'editable' },
  });
  const pairs = await findImportUpgradeMatches({ documents: project.documents, priorDocumentIds });
  const replaced = await replaceProjectImportUpgrades(
    { projectId: project.id, projectCreatedAt: project.createdAt, pairs },
    upgradePorts,
  );
  expect(replaced.replacedCount).toBe(1);
  // First replace creates a marker without lineage; legacy readers still treat it as epoch 1.
  expect(project.documents[0]!.replacedSource?.lineage).toBeUndefined();
  const archivedV0Id = project.documents[0]!.replacedSource!.archivedVersionId;

  // Keep Look A on v1.
  const witness0 = (await methodSampleWitness(photoId, sources[0]!))!;
  await database.submit(await createProjectMethodSubmission({
    id: 'job-a-on-v1',
    dedupeKey: 'run-a-on-v1',
    project,
    version: lookA,
    proof: proofA,
    targets: [{ documentRefId: photoId, source: witness0 }],
  }));
  await coordinator.runNext();
  expect(await keepProjectMethodResults('job-a-on-v1', [0], { database, ...publication })).toEqual(['kept']);
  expect((await readProjectMethodCoverage(project, [lookA.methodId], database)).get(lookA.methodId))
    .toEqual({ kept: 1, prepared: 0, total: 1, newPhotoIds: [] });

  // Restore v0 from Versions: v0 never had Look A, so Look A must show as new, not kept.
  const restoredV0 = planRestoreProjectDocumentVersionV1(project, photoId, archivedV0Id, 'outgoing-v1-a', ++clock);
  expect(restoredV0.conflict).toBeNull();
  project.documents = restoredV0.project!.documents;
  project.updatedAt = restoredV0.project!.updatedAt;

  expect(project.documents[0]!.replacedSource?.lineage?.activeEpoch).toBe(0);
  expect((await readProjectMethodCoverage(project, [lookA.methodId], database)).get(lookA.methodId))
    .toEqual({ kept: 0, prepared: 0, total: 1, newPhotoIds: [photoId] });
  expect(await readProjectMethodKeptPhotoIds(project, lookA.methodId, database)).toEqual([]);
  expect((await readProjectPhotoLooks(project, database)).states).toEqual(new Map());

  // Restoring v1's kept version again brings activeEpoch back to 1 and restores Look A coverage.
  const restoredV1Again = planRestoreProjectDocumentVersionV1(project, photoId, 'outgoing-v1-a', 'outgoing-v0', ++clock);
  expect(restoredV1Again.conflict).toBeNull();
  project.documents = restoredV1Again.project!.documents;
  project.updatedAt = restoredV1Again.project!.updatedAt;
  expect(project.documents[0]!.replacedSource?.lineage?.activeEpoch).toBe(1);
  expect((await readProjectMethodCoverage(project, [lookA.methodId], database)).get(lookA.methodId))
    .toEqual({ kept: 1, prepared: 0, total: 1, newPhotoIds: [] });
});

it('keeps a post-replace Keep covered from its recorded epoch after later saves evict its published version from the shelf', async () => {
  const { project, database, coordinator, version: baseLook, publication, sources } = await methodJobTestSetup();
  await coordinator.runNext();
  project.documents = [project.documents[0]!];
  const photoId = project.documents[0]!.id;
  project.documents[0]!.title = 'SKU-EVICTED-KEEP';
  const lookA = { ...baseLook, methodId: 'studio-epoch-recorded' };
  const { proof: proofA } = await sampleTestProof(lookA);

  let clock = 10;
  const upgradePorts = memoryUpgradePorts(project, () => ++clock);
  const priorDocumentIds = new Set([photoId]);
  project.documents.push({
    ...project.documents[0]!,
    id: 'incoming-v1',
    title: 'SKU-EVICTED-KEEP',
    width: 1200,
    height: 1200,
    revisionAtAdd: 1,
    versions: undefined,
    replacedSource: undefined,
    source: { kind: 'snapshot', tileDocumentId: 'tile-v1-base', fidelity: 'editable' },
  });
  const pairs = await findImportUpgradeMatches({ documents: project.documents, priorDocumentIds });
  const replaced = await replaceProjectImportUpgrades(
    { projectId: project.id, projectCreatedAt: project.createdAt, pairs },
    upgradePorts,
  );
  expect(replaced.replacedCount).toBe(1);

  const witness0 = (await methodSampleWitness(photoId, sources[0]!))!;
  await database.submit(await createProjectMethodSubmission({
    id: 'job-a-epoch-1',
    dedupeKey: 'run-a-epoch-1',
    project,
    version: lookA,
    proof: proofA,
    targets: [{ documentRefId: photoId, source: witness0 }],
  }));
  await coordinator.runNext();
  expect(await keepProjectMethodResults('job-a-epoch-1', [0], { database, ...publication })).toEqual(['kept']);

  const keptItem = (await database.listItems('job-a-epoch-1')).items[0]!;
  const publishedTileId = keptItem.methodKeep!.publication!.headTileDocumentId;
  expect(project.documents[0]!.source).toMatchObject({ kind: 'snapshot', tileDocumentId: publishedTileId });

  // Save repeatedly against a 2-version cap, confirming eviction so the version holding `publishedTileId` leaves the shelf.
  const maxVersions = 2;
  for (let saveIndex = 1; saveIndex <= 4; saveIndex += 1) {
    const evicting = findVersionToEvictOnSave(project.documents[0]!, maxVersions);
    const saved = planProjectDocumentVersionV1(
      project,
      photoId,
      {
        tileDocumentId: `manual-save-${saveIndex}`,
        estimatedBytes: 1024,
        fidelity: 'editable',
        width: 1200,
        height: 1200,
        layerCount: 1,
        revision: 10 + saveIndex,
      },
      `save-ver-${saveIndex}`,
      ++clock,
      maxVersions,
      evicting ? { allowEvictVersionId: evicting.id } : undefined,
    )!;
    project.documents = saved.documents;
    project.updatedAt = saved.updatedAt;
  }

  const refAfterEviction = project.documents[0]!;
  expect(refAfterEviction.source).toMatchObject({ kind: 'snapshot', tileDocumentId: 'manual-save-4' });
  expect(refAfterEviction.versions?.map(v => v.tileDocumentId)).not.toContain(publishedTileId);
  expect(refAfterEviction.replacedSource?.tileDocumentId).not.toBe(publishedTileId);

  // Even with the published version gone from the shelf, Look A was kept in epoch 1 and stays kept.
  expect((await readProjectMethodCoverage(project, [lookA.methodId], database)).get(lookA.methodId))
    .toEqual({ kept: 1, prepared: 0, total: 1, newPhotoIds: [] });
  expect(await readProjectMethodKeptPhotoIds(project, lookA.methodId, database)).toEqual([photoId]);
  expect((await readProjectPhotoLooks(project, database)).states).toEqual(new Map([[photoId, 'kept']]));

  // A second replace advances to epoch 2 and uncovers the epoch-1 Keep.
  const priorBeforeSecond = new Set([photoId]);
  project.documents.push({
    ...project.documents[0]!,
    id: 'incoming-v2',
    title: 'SKU-EVICTED-KEEP',
    width: 1600,
    height: 1600,
    revisionAtAdd: 1,
    versions: undefined,
    replacedSource: undefined,
    source: { kind: 'snapshot', tileDocumentId: 'tile-v2-base', fidelity: 'editable' },
  });
  const secondPairs = await findImportUpgradeMatches({ documents: project.documents, priorDocumentIds: priorBeforeSecond });
  const secondReplace = await replaceProjectImportUpgrades(
    { projectId: project.id, projectCreatedAt: project.createdAt, pairs: secondPairs },
    upgradePorts,
  );
  expect(secondReplace.replacedCount).toBe(1);
  expect((await readProjectMethodCoverage(project, [lookA.methodId], database)).get(lookA.methodId))
    .toEqual({ kept: 0, prepared: 0, total: 1, newPhotoIds: [photoId] });
});

it('keys unkept prepared and attempted coverage by look contentDigest so changed capability versions re-run photos', async () => {
  const { digestGeneralImageMethodDefinition } = await import('@/lib/automation/generalImage/methodProtocol');
  const { buildMethodCapabilityBinding } = await import('@/lib/automation/generalImage/methodRecipeProtocol');
  const { CAPABILITY_RUNTIME_DIGEST } = await import('@/lib/automation/generalImage/capability/capabilityProof');
  const { AutomationJobCoordinator } = await import('./coordinator');
  const { AutomationJobsDatabase } = await import('./database');

  const base = await methodJobTestSetup();
  if (base.version.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6');
  const limits = { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 250 } as const;
  const sourceCode = 'function run(photo, std, summary) { const o = std.u8(2); o[0] = 1; o[1] = 0; return o; }';
  const passSandbox = async () => ({
    reduceSet: async () => { throw new Error('unused'); },
    executePhoto: async () => ({ result: { kind: 'verdict' as const, pass: true, reasonCode: 0, reasonText: '' }, elapsedMs: 1, usedBytes: 8, fuelRemaining: 100 }),
    close: async () => {},
  });

  const v1Binding = await buildMethodCapabilityBinding({
    capabilityId: 'cap-verdict-check',
    name: 'Check photo',
    sentence: 'Checks photo before applying look.',
    runtime: 'capability-js-v1',
    stdRevision: 'capability-std-v2',
    runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
    stage: 'pre-check',
    inputKind: 'photo-rgba8',
    outputKind: 'verdict',
    limits,
    source: sourceCode,
    proofDigest: '1'.repeat(64),
  });
  const v1Def = { ...base.version.definition, artifact: { ...base.version.definition.artifact, capabilities: [v1Binding] } };
  const v1 = { ...base.version, version: 1, definition: v1Def, contentDigest: await digestGeneralImageMethodDefinition(v1Def) };
  const v1Proof = { ...base.proof, version: 1, methodContentDigest: v1.contentDigest };

  const v2Binding = await buildMethodCapabilityBinding({
    capabilityId: 'cap-verdict-check',
    name: 'Check photo',
    sentence: 'Checks photo before applying look.',
    runtime: 'capability-js-v1',
    stdRevision: 'capability-std-v2',
    runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
    stage: 'pre-check',
    inputKind: 'photo-rgba8',
    outputKind: 'verdict',
    limits,
    source: sourceCode,
    proofDigest: '2'.repeat(64),
  });
  const v2Def = { ...base.version.definition, artifact: { ...base.version.definition.artifact, capabilities: [v2Binding] } };
  const v2 = { ...v1, version: 2, parentDigest: v1.contentDigest, definition: v2Def, contentDigest: await digestGeneralImageMethodDefinition(v2Def) };
  expect(v2.contentDigest).not.toBe(v1.contentDigest);

  const [, preparedRef, attemptedRef] = base.project.documents;
  const witnesses = await Promise.all(base.sources.map(source => methodSampleWitness(source.identity, source)));
  const db = new AutomationJobsDatabase({ indexedDb: new IDBFactory(), databaseName: `cov-${crypto.randomUUID()}`, readProject: async () => base.project });
  await db.submit(await createProjectMethodSubmission({
    id: 'job-v1',
    dedupeKey: 'job-v1',
    project: base.project,
    version: v1,
    proof: v1Proof,
    targets: base.sources.map((src, idx) => ({ documentRefId: src.identity, source: witnesses[idx]! })),
  }));
  base.publication.readSource.mockImplementation(async (_proj, id) => {
    if (id === attemptedRef!.id) throw new Error('Unavailable');
    return base.sources.find(source => source.identity === id)!;
  });
  const coord = new AutomationJobCoordinator({
    database: db,
    ownerId: 'tab',
    getRuntime: () => null,
    getProject: async () => base.project,
    projectMethod: { readSource: base.publication.readSource, openCapabilitySandbox: passSandbox },
  });
  await coord.runNext();
  expect(await keepProjectMethodResults('job-v1', [0], { database: db, ...base.publication })).toEqual(['kept']);

  // Under v1's contentDigest, kept=1, prepared=1, attempted photo is covered -> 0 new photos.
  const covV1 = (await readProjectMethodCoverage(
    base.project,
    [{ methodId: v1.methodId, contentDigest: v1.contentDigest }],
    db,
  )).get(v1.methodId);
  expect(covV1).toEqual({ kept: 1, prepared: 1, total: 3, newPhotoIds: [] });

  // Under v2's changed contentDigest (new capability proofDigest), unkept prepared and attempted
  // photos from v1 are NOT covered and must re-run in "Apply to N New Photos", while kept stays kept.
  const covV2 = (await readProjectMethodCoverage(
    base.project,
    [{ methodId: v2.methodId, contentDigest: v2.contentDigest }],
    db,
  )).get(v2.methodId);
  expect(covV2).toEqual({ kept: 1, prepared: 0, total: 3, newPhotoIds: [preparedRef!.id, attemptedRef!.id] });
});

it('shows a skipped photo as needing a check while its run is still live, and holds back states that can still change', async () => {
  const { project, database, coordinator, publication, sources } = await methodJobTestSetup();
  const [, prepared, failed] = project.documents;
  publication.readSource.mockImplementation(async (_project, id) => {
    if (id === failed!.id) throw new Error('Unavailable');
    return sources.find(source => source.identity === id)!;
  });
  await coordinator.runNext();
  // The same ledger, read as if the run were still going (a later photo still being made).
  const live = {
    list: async () => {
      const listed = await database.list();
      return { ...listed, jobs: listed.jobs.map(job => ({ ...job, status: 'running' as const, lease: { ownerId: 'tab', fencingEpoch: 1, expiresAt: Number.MAX_SAFE_INTEGER } })) };
    },
    listItems: (jobId: string) => database.listItems(jobId),
  } as Pick<typeof database, 'list' | 'listItems'>;
  expect((await readProjectPhotoLooks(project, live)).states).toEqual(new Map([
    [project.documents[0]!.id, 'ready'],
    [prepared!.id, 'ready'],
    [failed!.id, 'needs-check'],
  ]));
  // An unsettled boundary (uncertain item) can still be settled by recovery, so it stays quiet until the run ends.
  const uncertain = {
    ...live,
    listItems: async (jobId: string) => {
      const listed = await database.listItems(jobId);
      return { ...listed, items: listed.items.map(item => item.documentRefId === failed!.id
        ? { ...item, status: 'uncertain' as const } : item) };
    },
  } as Pick<typeof database, 'list' | 'listItems'>;
  expect((await readProjectPhotoLooks(project, uncertain)).states.get(failed!.id)).toBeUndefined();
  const ended = { ...uncertain, list: () => database.list() } as Pick<typeof database, 'list' | 'listItems'>;
  expect((await readProjectPhotoLooks(project, ended)).states.get(failed!.id)).toBe('needs-check');
  // When the run ended tells whether an answer about the photo could have been undone in Review (`photoAnswers.ts`).
  const endedAt = async (of: Parameters<typeof readProjectPhotoLooks>[1]) =>
    (await readProjectPhotoLooks(project, of)).openRuns.get(failed!.id)?.map(run => run.endedAt);
  const [job] = (await database.list()).jobs;
  expect(job!.outcome?.completedAt).toBeGreaterThan(0);
  expect(await endedAt(database)).toEqual([job!.outcome!.completedAt]);
  const paused = { list: async () => ({ jobs: [{ ...job!, status: 'paused' as const, outcome: null }], corruptCount: 0 }), listItems: live.listItems };
  expect(await endedAt(paused as unknown as typeof live)).toEqual([Infinity]);
});

it('keeps pre-rename prepared drafts counted as prepared when currentVersion is a rename-only successor', async () => {
  const { digestGeneralImageMethodDefinition } = await import('@/lib/automation/generalImage/methodProtocol');
  const { project, database, coordinator, version: v1 } = await methodJobTestSetup();
  await coordinator.runNext();
  expect(v1.definition.schema).toBe('general-image-method-v6');
  if (v1.definition.schema !== 'general-image-method-v6') return;
  const renamedDef = {
    ...v1.definition,
    name: 'Studio renamed',
    artifact: { ...v1.definition.artifact, recipe: { ...v1.definition.artifact.recipe, name: 'Studio renamed' } },
  };
  const v2Renamed = {
    ...v1,
    version: 2,
    parentDigest: v1.contentDigest,
    definition: renamedDef,
    contentDigest: await digestGeneralImageMethodDefinition(renamedDef),
  };
  expect(v2Renamed.contentDigest).not.toBe(v1.contentDigest);

  // Without currentVersion (digest only), a changed digest drops prepared drafts.
  const digestOnly = (await readProjectMethodCoverage(
    project,
    [{ methodId: v1.methodId, contentDigest: v2Renamed.contentDigest }],
    database,
  )).get(v1.methodId);
  expect(digestOnly).toEqual({ kept: 0, prepared: 0, total: 3, newPhotoIds: project.documents.map(doc => doc.id) });

  // With currentVersion supplied, a rename-only successor keeps all pre-rename prepared drafts intact.
  const renamedCoverage = (await readProjectMethodCoverage(
    project,
    [{ methodId: v1.methodId, contentDigest: v2Renamed.contentDigest, currentVersion: v2Renamed }],
    database,
  )).get(v1.methodId);
  expect(renamedCoverage).toEqual({ kept: 0, prepared: 3, total: 3, newPhotoIds: [] });

  // A genuine settings change still invalidates pre-change prepared drafts even when currentVersion is supplied.
  const changedDef = {
    ...v1.definition,
    name: 'Studio grey',
    artifact: {
      ...v1.definition.artifact,
      recipe: { ...v1.definition.artifact.recipe, name: 'Studio grey' },
      targetProfile: { ...v1.definition.artifact.targetProfile, background: '#808080' },
    },
  };
  const v2Changed = {
    ...v1,
    version: 2,
    parentDigest: v1.contentDigest,
    definition: changedDef,
    contentDigest: await digestGeneralImageMethodDefinition(changedDef),
  };
  const changedCoverage = (await readProjectMethodCoverage(
    project,
    [{ methodId: v1.methodId, contentDigest: v2Changed.contentDigest, currentVersion: v2Changed }],
    database,
  )).get(v1.methodId);
  expect(changedCoverage).toEqual({ kept: 0, prepared: 0, total: 3, newPhotoIds: project.documents.map(doc => doc.id) });
});

it('surfaces newer ready drafts and holds over kept photos across page states, held-run lookup, and hub waiting, and again once their Keep is undone', async () => {
  const { project, database, coordinator, version, publication, sources } = await methodJobTestSetup();
  await coordinator.runNext();
  expect(await keepProjectMethodResults('method-job', [0, 1], { database, ...publication })).toEqual(['kept', 'kept']);

  const [readyOverKept, heldOverKept] = project.documents;
  publication.readSource.mockImplementation(async (_project, id) => {
    if (id === heldOverKept!.id) throw new Error('Unavailable');
    return sources.find(source => source.identity === id)!;
  });
  const v2 = { ...version, methodId: 'light-gray' };
  await database.submit(await createProjectMethodSubmission({
    id: 'run-v2',
    dedupeKey: 'run-v2',
    project,
    version: v2,
    proof: (await sampleTestProof(v2)).proof,
    targets: await Promise.all([readyOverKept!, heldOverKept!].map(async (photo, index) =>
      ({ documentRefId: photo.id, source: (await methodSampleWitness(photo.id, sources[index]!))! }))),
  }));
  await coordinator.runNext();

  // Page states: the newer open run takes precedence over the earlier Keep for both ready and held photos.
  const looks = await readProjectPhotoLooks(project, database);
  expect(looks.states.get(readyOverKept!.id)).toBe('ready');
  expect(looks.states.get(heldOverKept!.id)).toBe('needs-check');
  expect((await readProjectHeldPhotoRun(project, heldOverKept!.id, database))?.jobId).toBe('run-v2');

  // Hub/band waiting: the ready draft over the kept photo counts as ready to keep, and the held photo counts as a check.
  const { jobs } = await database.list();
  const itemsByJobId = new Map(await Promise.all(jobs.map(async job => [job.id, (await database.listItems(job.id)).items] as const)));
  const waiting = selectProjectWaitingReview(jobs, itemsByJobId, undefined, project);
  expect(waiting.waiting?.readyCount).toBe(1);
  expect(waiting.waiting?.destination).toEqual({ kind: 'review', jobId: 'run-v2', section: 'ready' });
  expect(waiting.secondaryWaiting?.destination).toEqual({ kind: 'review', jobId: 'run-v2', section: 'checks' });

  // Keep and Undo of the newer result: both photos stand as they did before that Keep.
  expect(await keepProjectMethodResults('run-v2', [0], { database, ...publication })).toEqual(['kept']);
  expect(await undoProjectMethodResult('run-v2', 0, { database, ...publication })).toBe('undone');
  const afterUndo = await readProjectPhotoLooks(project, database);
  expect(afterUndo.states).toEqual(looks.states);
  expect(await readProjectHeldPhotoRun(project, heldOverKept!.id, database)).toBeNull();
  const afterItems = new Map(await Promise.all(jobs.map(async job => [job.id, (await database.listItems(job.id)).items] as const)));
  const afterWaiting = selectProjectWaitingReview(jobs, afterItems, undefined, project);
  expect(afterWaiting.waiting?.destination.kind === 'review' ? afterWaiting.waiting.destination.jobId : null).not.toBe('run-v2');
});

it('leaves a photo to the later look once the Keep of an earlier one is undone, before or after that look was made', async () => {
  let clock = 1_000;
  const { project, database, coordinator, version, publication, sources } = await methodJobTestSetup(() => clock);
  await coordinator.runNext();
  expect(await keepProjectMethodResults('method-job', [0, 1, 2], { database, ...publication })).toEqual(['kept', 'kept', 'kept']);
  for (const ordinal of [0, 1]) expect(await undoProjectMethodResult('method-job', ordinal, { database, ...publication })).toBe('undone');

  const [again, held, over] = project.documents;
  publication.readSource.mockImplementation(async (_project, id) => {
    if (id === held!.id) throw new Error('Unavailable');
    return sources.find(source => source.identity === id)!;
  });
  const v2 = { ...version, methodId: 'light-gray' };
  clock += 1_000;
  await database.submit(await createProjectMethodSubmission({ id: 'run-v2', dedupeKey: 'run-v2', project, version: v2, proof: (await sampleTestProof(v2)).proof,
    targets: await Promise.all([again!, held!, over!].map(async (photo, index) =>
      ({ documentRefId: photo.id, source: (await methodSampleWitness(photo.id, sources[index]!))! }))) }));
  await coordinator.runNext();
  // The later look was made from the kept picture, so neither look has a result for the photo as it is now.
  expect(await undoProjectMethodResult('method-job', 2, { database, ...publication })).toBe('undone');
  const { states, openRuns } = await readProjectPhotoLooks(project, database);
  expect(states.get(again!.id)).toBe('ready');
  expect(states.get(held!.id)).toBe('needs-check');
  expect(states.has(over!.id)).toBe(false);
  expect([again, held].map(photo => openRuns.get(photo!.id)?.map(run => run.jobId).sort())).toEqual([['method-job', 'run-v2'], ['method-job', 'run-v2']]);
});
