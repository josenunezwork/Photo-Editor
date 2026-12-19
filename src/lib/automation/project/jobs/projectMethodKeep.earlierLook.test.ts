import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { editMethodVersion } from '@/lib/automation/generalImage/methodVersionModel';
import { keepProjectMethodResults, projectMethodRunLookRefusal, savedLookOnlyRenamed, undoProjectMethodResult, type PreparedProjectMethodKeep, type ProjectMethodKeepPorts,
  type ProjectMethodStaleLookReason } from './projectMethodKeep';
import { lookWithBackground, tenPhotoKeepProject } from './projectMethodKeepTestFixtures';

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

it('keeps drafts made after promoting an earlier look version to a proven Version N+1 successor', async () => {
  const { successorProjectMethod } = await import('@/ui/projects/project-methods-lazy/projectMethodFlow');
  const s = await tenPhotoProject();
  const v1 = await sampleTestVersion();
  await s.save(v1);
  const v2 = await lookWithBackground(v1, '#808080');
  await s.save(v2);
  expect(await savedLookOnlyRenamed(v1, v2)).toBe(false);
  // Running v1 directly would be refused by Keep because v2 has newer other content.
  const v3 = await successorProjectMethod(v2, [v1, v2], v1);
  expect(v3).toMatchObject({ version: 3, parentDigest: v2.contentDigest, contentDigest: v1.contentDigest });
  await s.save(v3!);
  const ordinals = await s.run('reverted-run', v3!, [0, 1]);
  expect(await keepProjectMethodResults('reverted-run', ordinals, s.ports, undefined, 'ready-only')).toEqual(['kept', 'kept']);
});
