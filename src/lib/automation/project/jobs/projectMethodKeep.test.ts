import { describe } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { keepProjectMethodResults, undoProjectMethodResult, projectMethodRunLookRefusal, type PreparedProjectMethodKeep, type ProjectMethodKeepPorts, type ProjectMethodStaleLookReason, reconcileProjectMethodUndo } from './projectMethodKeep';
import { lookWithBackground, tenPhotoKeepProject } from './projectMethodKeepTestFixtures';
import { editMethodVersion } from '@/lib/automation/generalImage/methodVersionModel';
import { loadProject, saveProject } from '@/lib/library/libraryDb';
import type * as snapshots from '@/lib/library/projectDocuments';
import { installPlatformHost, webPlatformHost } from '@/lib/platform/host/platformHost';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { GeneralImageMethodList } from '@/lib/automation/generalImage/methodLibrary';
import { createProjectMethodLibraryPorts } from './projectMethodLibrary';
import { methodJobTestSetup } from './projectMethodTestFixtures';

// What deleting a saved look version by hand does to photos made with it. These pin today's behaviour; the Looks
// dialog's delete sentence (LOOK_VERSION_FACTS in look-versions/lookVersionCopy.ts) must say what they show.

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
afterEach(() => vi.unstubAllGlobals());

async function flow() {
  return import('@/ui/projects/project-methods-lazy/projectMethodFlow');
}

async function projectWithTwoVersions() {
  const { saveProvenProjectMethod } = await flow();
  const s = await tenPhotoKeepProject(saveProvenProjectMethod);
  const v1 = await sampleTestVersion();
  await s.save(v1);
  const v2 = await lookWithBackground(v1, '#808080');
  await s.save(v2);
  return { s, v1, v2 };
}

async function savedVersions(projectId: string) {
  const { readSavedProjectMethods } = await flow();
  return (await readSavedProjectMethods(projectId))?.methods[0]?.versions.map(entry => entry.version.version) ?? [];
}

it('(a) Undo still restores a photo kept with a version that was then deleted by hand', async () => {
  const { s, v2 } = await projectWithTwoVersions();
  const ordinals = await s.run('run', v2, [0, 1]);
  const before = structuredClone(s.project.documents[0]!);
  expect(await keepProjectMethodResults('run', [ordinals[0]!], s.ports)).toEqual(['kept']);
  expect(s.project.documents[0]!.versions).toHaveLength(1);
  const { deleteProjectMethodVersion } = await flow();
  expect(await deleteProjectMethodVersion(s.project.id, v2)).toBe(true);
  expect(await savedVersions(s.project.id)).toEqual([1]);

  expect(await undoProjectMethodResult('run', ordinals[0]!, s.ports)).toBe('undone');
  expect(s.project.documents[0]).toEqual(before);
  expect((await s.database.loadItemWithJob('run', ordinals[0]!)).item?.methodKeep?.state).toBe('undone');
});

it('(a) Undo still restores a photo kept with the only version of a look, after that version was deleted', async () => {
  const { saveProvenProjectMethod, deleteProjectMethodVersion } = await flow();
  const s = await tenPhotoKeepProject(saveProvenProjectMethod);
  const v1 = await sampleTestVersion();
  await s.save(v1);
  const ordinals = await s.run('run', v1, [0]);
  const before = structuredClone(s.project.documents[0]!);
  expect(await keepProjectMethodResults('run', ordinals, s.ports)).toEqual(['kept']);
  expect(await deleteProjectMethodVersion(s.project.id, v1)).toBe(true);
  expect(await savedVersions(s.project.id)).toEqual([]);
  expect(await undoProjectMethodResult('run', ordinals[0]!, s.ports)).toBe('undone');
  expect(s.project.documents[0]).toEqual(before);
});

it('(b) drafts made with a deleted version can still be kept while only an older version is saved', async () => {
  const { s, v2 } = await projectWithTwoVersions();
  const ordinals = await s.run('run', v2, [0, 1]);
  const { deleteProjectMethodVersion } = await flow();
  expect(await deleteProjectMethodVersion(s.project.id, v2)).toBe(true);
  expect(await savedVersions(s.project.id)).toEqual([1]);
  expect(await keepProjectMethodResults('run', ordinals, s.ports, undefined, 'ready-only')).toEqual(['kept', 'kept']);
  expect(s.commands()).toBe(2);
});

it('(b) drafts made with a deleted version are refused as before when a newer version with other content is saved', async () => {
  const { s, v2 } = await projectWithTwoVersions();
  const ordinals = await s.run('run', v2, [0, 1]);
  const v3 = await lookWithBackground(v2, '#404040');
  expect(v3.version).toBe(3);
  await s.save(v3);
  // Before the delete the newer version already refuses them.
  expect(await keepProjectMethodResults('run', [ordinals[0]!], s.ports, undefined, 'ready-only')).toEqual(['stale-look']);
  const { deleteProjectMethodVersion } = await flow();
  expect(await deleteProjectMethodVersion(s.project.id, v2)).toBe(true);
  expect(await savedVersions(s.project.id)).toEqual([1, 3]);
  expect(await keepProjectMethodResults('run', ordinals, s.ports, undefined, 'ready-only')).toEqual(['stale-look', 'stale-look']);
  expect(s.publication.publish).not.toHaveBeenCalled();
});

it('(c) Keep Again of a photo kept with a version, undone, and then that version deleted', async () => {
  const { s, v2 } = await projectWithTwoVersions();
  const ordinals = await s.run('run', v2, [0]);
  expect(await keepProjectMethodResults('run', ordinals, s.ports)).toEqual(['kept']);
  expect(await undoProjectMethodResult('run', ordinals[0]!, s.ports)).toBe('undone');
  const { deleteProjectMethodVersion } = await flow();
  expect(await deleteProjectMethodVersion(s.project.id, v2)).toBe(true);
  expect(await keepProjectMethodResults('run', ordinals, s.ports)).toEqual(['kept']);
  expect(s.project.documents[0]!.versions).toHaveLength(1);
});

it('(d) deleting a whole look leaves kept photos, their Undo and the drafts of every version', async () => {
  const { s, v1, v2 } = await projectWithTwoVersions();
  const older = await s.run('older', v1, [0]);
  const newer = await s.run('newer', v2, [1, 2]);
  const before = structuredClone(s.project.documents[1]!);
  expect(await keepProjectMethodResults('newer', [newer[0]!], s.ports)).toEqual(['kept']);
  const kept = structuredClone(s.project.documents[1]!);
  const runs = await s.database.list();
  const { deleteLookPermanently, deleteSavedLook } = await import('@/ui/projects/look-versions/lookTrash');
  const deleted = await deleteSavedLook(s.project.id, [v2, v1]);
  if (deleted.status !== 'deleted') throw new Error(deleted.status);
  // For good, too: nothing kept or drafted reads the look from Recently deleted.
  expect(await deleteLookPermanently(s.project.id, { methodId: v1.methodId, deletionId: deleted.deletionId })).toBe(true);
  expect(await savedVersions(s.project.id)).toEqual([]);
  // Nothing but the look's own rows went: the kept photo and both runs are as they were.
  expect(s.project.documents[1]).toEqual(kept);
  expect(await s.database.list()).toEqual(runs);
  expect(await keepProjectMethodResults('newer', [newer[1]!], s.ports, undefined, 'ready-only')).toEqual(['kept']);
  expect(await keepProjectMethodResults('older', older, s.ports, undefined, 'ready-only')).toEqual(['kept']);
  expect(await undoProjectMethodResult('newer', newer[0]!, s.ports)).toBe('undone');
  expect(s.project.documents[1]).toEqual(before);
});

it('(d) two tabs deleting one look at once both finish, and a save made for it is refused afterwards', async () => {
  const { s, v1, v2 } = await projectWithTwoVersions();
  const { deleteSavedLook } = await import('@/ui/projects/look-versions/lookTrash');
  expect((await Promise.all([deleteSavedLook(s.project.id, [v1, v2]), deleteSavedLook(s.project.id, [v1, v2])])).map(result => result.status).sort())
    .toEqual(['deleted', 'gone']);
  expect(await savedVersions(s.project.id)).toEqual([]);
  // A tab that still has the look open saves its next version: it must not bring the look back.
  await expect(s.save(await lookWithBackground(v2, '#404040'))).rejects.toThrow();
  expect(await savedVersions(s.project.id)).toEqual([]);
  const { savedLookDeleted } = await import('@/ui/projects/project-methods-lazy/projectMethodSavedLooks');
  expect(await savedLookDeleted(s.project.id, v1.methodId)).toBe(true);
});

it('(e) the delete question counts photos of versions deleted earlier, and only photos and drafts as they are now', async () => {
  const { s, v1, v2 } = await projectWithTwoVersions();
  const { readWholeLookUse } = await import('@/ui/projects/look-versions/wholeLookUse');
  const read = (project = s.project, database: Parameters<typeof readWholeLookUse>[2] = s.database) => readWholeLookUse(project, v1.methodId, database);
  expect(await read()).toEqual({ kept: 0, drafts: 0, running: false });
  const older = await s.run('older', v1, [0, 1, 2]);
  expect(await keepProjectMethodResults('older', [older[0]!, older[1]!], s.ports, undefined, 'ready-only')).toEqual(['stale-look', 'stale-look']);
  const { deleteProjectMethodVersion } = await flow();
  expect(await deleteProjectMethodVersion(s.project.id, v2)).toBe(true);
  expect(await keepProjectMethodResults('older', [older[0]!, older[1]!], s.ports)).toEqual(['kept', 'kept']);
  await s.save(await lookWithBackground(v1, '#404040'));
  expect(await deleteProjectMethodVersion(s.project.id, v1)).toBe(true);
  // Only the new version is saved; the two kept photos and the draft were still made with this look.
  expect(await read()).toEqual({ kept: 2, drafts: 1, running: false });
  // A kept photo since removed from the project is not one of its photos.
  expect(await read({ ...s.project, documents: s.project.documents.slice(1) })).toEqual({ kept: 1, drafts: 1, running: false });
  // The draft's photo was edited since: Keep refuses the draft, so the question does not promise it.
  const edited = s.project.documents.map((ref, index) => index === 2 ? { ...ref, source: { kind: 'snapshot' as const, tileDocumentId: 'edited', fidelity: 'editable' as const } } : ref);
  expect(await read({ ...s.project, documents: edited })).toEqual({ kept: 2, drafts: 0, running: false });
  const { jobs } = await s.database.list();
  const listItems = (id: string) => s.database.listItems(id);
  const unfinished = jobs.map(job => ({ ...job, status: 'running' })) as unknown as typeof jobs;
  expect(await read(s.project, { list: async () => ({ jobs: unfinished, corruptCount: 0 }), listItems }))
    .toEqual({ kept: 0, drafts: 0, running: true });
  // Unreadable is never "a run is using it": nobody could wait for that to finish.
  expect(await read(s.project, { list: async () => ({ jobs, corruptCount: 1 }), listItems })).toBeNull();
  expect(await read(s.project, { list: async () => ({ jobs, corruptCount: 0 }), listItems: async () => ({ items: [], corruptCount: 1 }) })).toBeNull();
});

describe('projectMethodKeep.earlierLook', () => {
  beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
  afterEach(() => vi.unstubAllGlobals());

  async function tenPhotoProject() {
    return tenPhotoKeepProject((await import('@/ui/projects/project-methods-lazy/projectMethodFlow')).saveProvenProjectMethod);
  }

  it('keeps 6 drafts made with the saved look and refuses the 4 made before its background changed, writing nothing for them', async () => {
    const s = await tenPhotoProject();
    const v1 = await sampleTestVersion();
    await s.save(v1);
    const earlier = await s.run('earlier-run', v1, [0, 1, 2, 3]);
    // The person changes the background from white to grey and saves. Neither version has added parts.
    const v2 = await lookWithBackground(v1, '#808080');
    expect(v2.version).toBe(2);
    expect(v2.contentDigest).not.toBe(v1.contentDigest);
    await s.save(v2);
    const current = await s.run('current-run', v2, [4, 5, 6, 7, 8, 9]);

    const refused = await keepProjectMethodResults('earlier-run', earlier, s.ports, undefined, 'ready-only');
    const kept = await keepProjectMethodResults('current-run', current, s.ports, undefined, 'ready-only');

    expect(refused).toEqual(['stale-look', 'stale-look', 'stale-look', 'stale-look']);
    expect(kept).toEqual(Array(6).fill('kept'));
    expect(s.commands()).toBe(6);
    expect(s.publication.publish).toHaveBeenCalledTimes(6);
    expect(s.publication.publish.mock.calls.map(([request]) => request.target.documentRefId))
      .toEqual(['photo-4', 'photo-5', 'photo-6', 'photo-7', 'photo-8', 'photo-9']);
    for (const ordinal of earlier) expect((await s.database.loadItemWithJob('earlier-run', ordinal)).item?.methodKeep).toBeUndefined();
    expect(s.project.documents.map(ref => ref.versions?.length)).toEqual([0, 0, 0, 0, 1, 1, 1, 1, 1, 1]);
    // The drafts stay: the refused run still holds every result.
    expect((await s.database.listItems('earlier-run')).items.every(item => item.status === 'succeeded' && item.methodResult)).toBe(true);
  });

  it('names the changed look as the reason when one photo is kept by hand, so its refusal can say so', async () => {
    const s = await tenPhotoProject();
    const v1 = await sampleTestVersion();
    await s.save(v1);
    const ordinals = await s.run('run', v1, [0, 1]);
    await s.save(await lookWithBackground(v1, '#808080'));
    const reasons: [number, ProjectMethodStaleLookReason][] = [];
    const onStaleLook = (ordinal: number, reason: ProjectMethodStaleLookReason) => reasons.push([ordinal, reason]);
    expect(await keepProjectMethodResults('run', [ordinals[1]!], { ...s.ports, onStaleLook })).toEqual(['stale-look']);
    expect(reasons).toEqual([[1, 'look-changed']]);
    expect(s.publication.publish).not.toHaveBeenCalled();
  });

  it('refuses Keep Again of a photo kept and undone once the look changed after its first Keep, and leaves the Undo as it was', async () => {
    const s = await tenPhotoProject();
    const v1 = await sampleTestVersion();
    await s.save(v1);
    const ordinals = await s.run('run', v1, [0, 1]);
    expect(await keepProjectMethodResults('run', ordinals, s.ports)).toEqual(['kept', 'kept']);
    for (const ordinal of ordinals) expect(await undoProjectMethodResult('run', ordinal, s.ports)).toBe('undone');
    // Before the look changes, Keep Again of an undone photo keeps it as before.
    expect(await keepProjectMethodResults('run', [ordinals[0]!], s.ports)).toEqual(['kept']);
    await s.save(await lookWithBackground(v1, '#808080'));
    expect(await keepProjectMethodResults('run', [ordinals[1]!], s.ports)).toEqual(['stale-look']);
    expect((await s.database.loadItemWithJob('run', ordinals[1]!)).item?.methodKeep?.state).toBe('undone');
    expect(s.project.documents.map(ref => ref.versions?.length).slice(0, 2)).toEqual([1, 0]);
    expect(s.project.documents[1]!.source).toEqual({ kind: 'snapshot', tileDocumentId: 'head-1', fidelity: 'editable' });
  });

  it('keeps drafts whose own look version was deleted while an older version is still saved', async () => {
    const s = await tenPhotoProject();
    const v1 = await sampleTestVersion();
    await s.save(v1);
    const v2 = await lookWithBackground(v1, '#808080');
    await s.save(v2);
    const ordinals = await s.run('run', v2, [0, 1]);
    const { deleteProjectMethodVersion, readSavedProjectMethods } = await import('@/ui/projects/project-methods-lazy/projectMethodFlow');
    expect(await deleteProjectMethodVersion(s.project.id, v2)).toBe(true);
    expect((await readSavedProjectMethods(s.project.id))!.methods[0]!.versions.map(entry => entry.version.version)).toEqual([1]);
    // Nothing newer than the drafts' version is saved, so this rule has nothing to refuse them for.
    expect(await keepProjectMethodResults('run', ordinals, s.ports, undefined, 'ready-only')).toEqual(['kept', 'kept']);
  });

  it('answers for a whole run what Keep would answer for its drafts: keepable, renamed only, or made before the look changed', async () => {
    const s = await tenPhotoProject();
    const v1 = await sampleTestVersion();
    await s.save(v1);
    await s.run('run', v1, [0, 1]);
    const { plan } = (await s.database.load('run')).job!;
    expect(await projectMethodRunLookRefusal(plan)).toBeNull();
    if (v1.definition.schema !== 'general-image-method-v6') throw new Error('Expected a v6 look');
    const renamed = (await editMethodVersion(v1, [v1], { definition: { ...v1.definition, name: 'Studio grey' } }))!;
    await s.save(renamed);
    expect(await projectMethodRunLookRefusal(plan)).toBeNull();
    await s.save(await lookWithBackground(renamed, '#808080'));
    expect(await projectMethodRunLookRefusal(plan)).toBe('look-changed');
    expect(await keepProjectMethodResults('run', [0, 1], s.ports, undefined, 'ready-only')).toEqual(['stale-look', 'stale-look']);
    expect(await projectMethodRunLookRefusal({ ...plan, projectMethod: undefined })).toBe('unavailable');
  });

  it('keeps all 10 when the saved look is the version the drafts were made with', async () => {
    const s = await tenPhotoProject();
    const v1 = await sampleTestVersion();
    await s.save(v1);
    const ordinals = await s.run('run', v1, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(await keepProjectMethodResults('run', ordinals, s.ports, undefined, 'ready-only')).toEqual(Array(10).fill('kept'));
    expect(s.commands()).toBe(10);
  });

  it('keeps all 10 after the saved look was only renamed, including the recipe name a hand-built look copies', async () => {
    const s = await tenPhotoProject();
    const v1 = await sampleTestVersion();
    await s.save(v1);
    const ordinals = await s.run('run', v1, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    if (v1.definition.schema !== 'general-image-method-v6') throw new Error('Expected a v6 look');
    const definition = { ...v1.definition, name: 'Studio grey', artifact: { ...v1.definition.artifact,
      recipe: { ...v1.definition.artifact.recipe, name: 'Studio grey' } } };
    const renamed = (await editMethodVersion(v1, [v1], { definition }))!;
    // The saved version's digest covers its name, so a rename alone is a new version with a new digest.
    expect(renamed.version).toBe(2);
    expect(renamed.contentDigest).not.toBe(v1.contentDigest);
    await s.save(renamed);
    expect(await keepProjectMethodResults('run', ordinals, s.ports, undefined, 'ready-only')).toEqual(Array(10).fill('kept'));
  });

  it('keeps all 10 after an on-device look was renamed the way the look list renames it', async () => {
    const { handBuiltMethodVersion, handBuiltSettingsOf } = await import('@/ui/projects/project-methods-lazy/projectMethodHandBuilt');
    const { successorProjectMethod } = await import('@/ui/projects/project-methods-lazy/projectMethodFlow');
    const s = await tenPhotoProject();
    const v1 = await handBuiltMethodVersion({ name: 'Studio', request: 'Frame each product', margin: 0.1, background: '#ffffff',
      shadow: 'keep', size: { width: 32, height: 32 } });
    await s.save(v1);
    const ordinals = await s.run('run', v1, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    // Rename rebuilds the look from its saved settings with the new name, then saves it as the next version.
    const renamed = await successorProjectMethod(v1, [v1], await handBuiltMethodVersion({ ...handBuiltSettingsOf(v1)!, name: 'Studio grey' }));
    expect(renamed).toMatchObject({ version: 2, definition: { name: 'Studio grey', artifact: { recipe: { name: 'Studio grey' } } } });
    await s.save(renamed!);
    expect(await keepProjectMethodResults('run', ordinals, s.ports, undefined, 'ready-only')).toEqual(Array(10).fill('kept'));
  });

  it('refuses only a newer saved version with other content: same content at a higher number, or an older saved version, still keeps', async () => {
    const s = await tenPhotoProject();
    const v1 = await sampleTestVersion();
    const v2 = await lookWithBackground(v1, '#808080');
    const ordinals = await s.run('run', v2, [0, 1]);
    const sameContentLater = { ...v2, version: 3 };
    expect(await keepProjectMethodResults('run', [ordinals[0]!], { ...s.ports, currentLookVersion: async () => sameContentLater })).toEqual(['kept']);
    // The drafts' own version is no longer saved and an older one is: this rule does not refuse.
    expect(await keepProjectMethodResults('run', [ordinals[1]!], { ...s.ports, currentLookVersion: async () => v1 })).toEqual(['kept']);
  });

  it('refuses a prepared Keep that waited behind another while the saved look changed, and publishes nothing for it', async () => {
    const s = await tenPhotoProject();
    const v1 = await sampleTestVersion();
    await s.save(v1);
    const v2 = await lookWithBackground(v1, '#808080');
    const ordinals = await s.run('run', v1, [0, 1]);
    const publish: ProjectMethodKeepPorts['publish'] = async (request, start) => {
      const receipt = await s.publication.publish(request, start);
      // The look is changed and saved while photo 0's Keep is still publishing; photo 1 waits for its turn.
      await s.save(v2);
      return receipt;
    };
    const admitted: number[] = [];
    // A prepared result that does not match the job's draft: Keep takes the live route, but only after its turn.
    const prepareKeep: NonNullable<ProjectMethodKeepPorts['prepareKeep']> = () => ({
      lookahead: 2,
      async takeNext(remaining) {
        const index = remaining.values().next().value!;
        admitted.push(index);
        return { index, result: { jobId: 'another-run' } as unknown as PreparedProjectMethodKeep };
      },
      dispose() {},
    });
    const reasons: [number, ProjectMethodStaleLookReason][] = [];
    const outcomes = await keepProjectMethodResults('run', ordinals, { ...s.ports, publish, prepareKeep,
      publishPrepared: async () => null,
      onStaleLook: (ordinal, reason) => reasons.push([ordinal, reason]) }, undefined, 'ready-only');
    expect(admitted).toEqual([0, 1]);
    expect(outcomes).toEqual(['kept', 'stale-look']);
    expect(reasons).toEqual([[1, 'look-changed']]);
    expect(s.publication.publish).toHaveBeenCalledTimes(1);
    expect((await s.database.loadItemWithJob('run', 1)).item?.methodKeep).toBeUndefined();
    expect(s.project.documents.map(ref => ref.versions?.length).slice(0, 2)).toEqual([1, 0]);
  });

  it('leaves a photo kept before the look changed kept, and its Undo still works', async () => {
    const s = await tenPhotoProject();
    const v1 = await sampleTestVersion();
    await s.save(v1);
    const ordinals = await s.run('run', v1, [0, 1]);
    expect(await keepProjectMethodResults('run', [ordinals[0]!], s.ports)).toEqual(['kept']);
    await s.save(await lookWithBackground(v1, '#808080'));
    expect(await keepProjectMethodResults('run', ordinals, s.ports)).toEqual(['already-kept', 'stale-look']);
    expect(s.project.documents[0]!.versions).toHaveLength(1);
    expect(await undoProjectMethodResult('run', ordinals[0]!, s.ports)).toBe('undone');
    expect(s.project.documents[0]!.versions).toEqual([]);
    expect(s.project.documents[0]!.source).toEqual({ kind: 'snapshot', tileDocumentId: 'head-0', fidelity: 'editable' });
  });
});

describe('projectMethodKeep.edgeDefects', () => {
  const initialEditorState = useEditorStore.getState();

  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
  });

  afterEach(() => {
    useEditorStore.setState(initialEditorState, true);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    installPlatformHost(webPlatformHost);
  });

  describe('Keep stale-look check on unavailable saved-looks storage', () => {
    it('projectMethodRunLookRefusal refuses with look-unreadable when readProjectMethods returns unavailable', async () => {
      const { saveProvenProjectMethod } = await import('@/ui/projects/project-methods-lazy/projectMethodFlow');
      const s = await tenPhotoKeepProject(saveProvenProjectMethod);
      const v1 = await sampleTestVersion();
      await s.save(v1);
      await s.run('run-1', v1, [0, 1]);
      await s.save(await lookWithBackground(v1, '#808080'));

      const { plan } = (await s.database.load('run-1')).job!;
      const refusal = await projectMethodRunLookRefusal(plan, async () => ({ status: 'unavailable' }));
      expect(refusal).toBe('look-unreadable');
    });

    it('keeps nothing from a look when a version of it could not be read, and another look is not held up', async () => {
      const { saveProvenProjectMethod } = await import('@/ui/projects/project-methods-lazy/projectMethodFlow');
      const s = await tenPhotoKeepProject(saveProvenProjectMethod);
      const v1 = await sampleTestVersion();
      await s.save(v1);
      await s.run('run-1', v1, [0]);
      const { plan } = (await s.database.load('run-1')).job!;
      const looks = (unreadableMethodIds: readonly string[]) => async () => ({ status: 'ready' as const, methods: [v1], learning: [], selectedLearning: [],
        evidence: [], selectedEvidence: [], fence: { incarnation: 'i', epoch: 'e' }, unreadableMethodIds }) as unknown as GeneralImageMethodList;
      expect(await projectMethodRunLookRefusal(plan, looks([v1.methodId]))).toBe('look-unreadable');
      expect(await projectMethodRunLookRefusal(plan, looks(['another-look']))).toBeNull();
    });

    it('keepProjectMethodResults refuses with stale-look when saved looks storage is unavailable', async () => {
      const { saveProvenProjectMethod } = await import('@/ui/projects/project-methods-lazy/projectMethodFlow');
      const s = await tenPhotoKeepProject(saveProvenProjectMethod);
      const v1 = await sampleTestVersion();
      await s.save(v1);
      const ordinals = await s.run('run-1', v1, [0]);
      await s.save(await lookWithBackground(v1, '#808080'));

      // Break IndexedDB for the saved-look read while keeping the jobs DB and project in memory.
      vi.stubGlobal('indexedDB', {
        open() { throw new DOMException('IDB unavailable', 'UnknownError'); },
      });

      const reasons: [number, ProjectMethodStaleLookReason][] = [];
      const outcomes = await keepProjectMethodResults(
        'run-1',
        ordinals,
        { ...s.ports, onStaleLook: (ordinal, reason) => reasons.push([ordinal, reason]) },
        undefined,
        'ready-only',
      );
      expect(outcomes).toEqual(['stale-look']);
      expect(reasons).toEqual([[0, 'look-unreadable']]);
      expect(s.publication.publish).not.toHaveBeenCalled();
    });
  });

  describe('reconcileProjectMethodUndo for linked photos restored onto archived original', () => {
    it('reconcileProjectMethodUndo settles undo-intent to undone when a linked photo restored its archived original snapshot', async () => {
      const s = await methodJobTestSetup(undefined, 'folder');
      await s.coordinator.runNext();
      const sample = s.sources[0]!;
      const before = createDocument({
        name: 'Photo',
        width: sample.width,
        height: sample.height,
        layers: [createRasterLayer({ name: 'Original', width: sample.width, height: sample.height })],
      });
      before.revision = 1;
      await saveProject(s.project);
      useEditorStore.getState().setDocument(before);

      const renderer = {
        readCompositePixelsSrgb: vi.fn(() => ({ width: sample.width, height: sample.height, data: sample.rgba.slice() })),
        readEarlierCompositePixelsSrgb: () => ({ width: sample.width, height: sample.height, data: sample.rgba.slice() }),
        uploadAndVerifyPixelsToLayerChecked: vi.fn(() => true),
        uploadMaskDataTopDown: () => undefined,
        disposeLayerResource: vi.fn(),
        invalidate: () => undefined,
      };
      const captureSnapshot = vi.fn(async (): Promise<snapshots.AuthoritativeSavedProjectDocumentSnapshot> => ({
        tileDocumentId: String(crypto.randomUUID()),
        estimatedBytes: 1000,
        fidelity: 'editable',
      }));

      const ports = createProjectMethodLibraryPorts({
        database: s.database,
        readSource: s.publication.readSource,
        getProject: id => loadProject(id),
        withPhoto: async (_projectId, _refId, run) => run({
          document: useEditorStore.getState().document!,
          renderer,
          assertActive: () => true,
          captureSnapshot,
          captureThumbnail: async () => null,
        }),
        openPhotoHistory: () => ({ document: useEditorStore.getState().document!, history: useEditorStore.getState().history }),
        onProjectChanged: vi.fn(),
        cloudBackupEnabled: () => false,
      });

      // Keep the folder-linked photo: archives original pixels as snapshot version and moves link to originalFolder.
      expect(await keepProjectMethodResults('method-job', [0], ports)).toEqual(['kept']);
      const keptItem = (await s.database.loadItemWithJob('method-job', 0)).item!;
      const keptJournal = keptItem.methodKeep!;
      expect(keptJournal.state).toBe('kept');

      // Simulate the state when the folder file disappeared after Keep, Undo restored the archived original
      // snapshot into the Library (keeping originalFolder), and the tab closed before the Jobs DB settled
      // `undo-intent` -> `undone` (the exact crash window `reconcileProjectMethodUndo` exists to recover).
      const keptProject = (await loadProject(s.project.id))!;
      const keptRow = keptProject.documents[0]!;
      const archived = keptRow.versions!.at(-1)!;
      const undoIntent = { ...keptJournal, state: 'undo-intent' as const };
      expect(
        (await s.database.writeMethodKeepJournal('method-job', 0, keptJournal, undoIntent)).status,
      ).toBe('updated');
      await saveProject({
        ...keptProject,
        updatedAt: keptProject.updatedAt + 1,
        documents: keptProject.documents.map((doc, idx) => idx !== 0 ? doc : {
          ...doc,
          source: { kind: 'snapshot', tileDocumentId: archived.tileDocumentId, fidelity: 'editable' },
          storageBytes: archived.estimatedBytes,
          revisionAtAdd: archived.revisionAtSave,
          versions: [],
        }),
      });

      const itemToReconcile = (await s.database.loadItemWithJob('method-job', 0)).item!;
      expect(itemToReconcile.methodKeep?.state).toBe('undo-intent');

      const settled = await reconcileProjectMethodUndo('method-job', itemToReconcile, {
        database: s.database,
        getProject: id => loadProject(id),
      });
      expect(settled).toBe('undone');
    });
  });

  describe('Keep malformed ordinal edge cases', () => {
    it('rejects empty, duplicate, and negative ordinals in keepProjectMethodResults without publishing', async () => {
      const { saveProvenProjectMethod } = await import('@/ui/projects/project-methods-lazy/projectMethodFlow');
      const s = await tenPhotoKeepProject(saveProvenProjectMethod);
      const v1 = await sampleTestVersion();
      await s.save(v1);
      await s.run('run-edges', v1, [0, 1]);

      expect(await keepProjectMethodResults('run-edges', [], s.ports)).toEqual(['unavailable']);
      expect(await keepProjectMethodResults('run-edges', [0, 0], s.ports)).toEqual(['unavailable']);
      expect(await keepProjectMethodResults('run-edges', [-1], s.ports)).toEqual(['unavailable']);
      expect(s.publication.publish).not.toHaveBeenCalled();
    });
  });
});
