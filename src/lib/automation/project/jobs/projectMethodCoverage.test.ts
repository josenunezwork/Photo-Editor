import { IDBFactory } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import { sampleTestProof } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { loadProjectStrict, saveProject } from '@/lib/library/libraryDb';
import { planProjectDocumentVersionV1, planRestoreProjectDocumentVersionV1 } from '@/lib/library/libraryVersionActions';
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
  readProjectKeptLooks,
  readProjectMethodCoverage,
  readProjectMethodKeptPhotoIds,
  readProjectPhotoLookStates,
  type ProjectPhotoLookState,
} from './projectMethodCoverage';
import { methodJobTestSetup } from './projectMethodTestFixtures';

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
  expect(await readProjectPhotoLookStates(project, database)).toEqual(new Map([
    [kept!.id, 'kept'],
    [prepared!.id, 'ready'],
    [failed!.id, 'needs-check'],
  ]));
  const readKept = () => readProjectKeptLooks(project, database, new AbortController().signal);
  expect(await readKept()).toEqual(new Map([[kept!.id, [JSON.stringify([version.methodId, String(version.version)])]]]));
  expect((await read()).get('another-look')?.newPhotoIds).toEqual([kept!.id, prepared!.id, failed!.id, 'new-import']);
  expect(await undoProjectMethodResult('method-job', 0, { database, ...publication })).toBe('undone');
  expect(await readProjectPhotoLookStates(project, database)).toEqual(new Map([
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
  expect(await readProjectPhotoLookStates(project, database)).toEqual(new Map([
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
  expect(await readProjectPhotoLookStates(project, database)).toEqual(new Map([[photo1.id, 'kept']]));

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

    const lookAStates = await readProjectPhotoLookStates(scopedProject, lookADatabase);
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
