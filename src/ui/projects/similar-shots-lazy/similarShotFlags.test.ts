import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { loadProjectStrict, saveProject } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { clearProjectChanges, newestProjectChange } from '@/state/projectUndoStack';
import { redoProjectGridChange, undoProjectGridChange } from '@/ui/projects/projectGridUndo';
import { extractSimilarShotFeature, SIMILAR_SHOT_FEATURE_VERSION } from './similarShotFeatures';
import { commitSimilarShotFlags } from './similarShotFlags';
import { createSimilarShotCacheStore } from './similarShotStore';

function makeProject(id: string): LibraryProject {
  const now = 1_700_000_000_000;
  return {
    id,
    name: 'Trip Shoot',
    createdAt: now,
    updatedAt: now,
    documents: [
      { id: 'p1', title: 'Shot 1', width: 1200, height: 800, layerCount: 1, thumbnail: null, source: { kind: 'snapshot', tileDocumentId: 't1' }, addedAt: now },
      { id: 'p2', title: 'Shot 2', width: 1200, height: 800, layerCount: 1, thumbnail: null, source: { kind: 'snapshot', tileDocumentId: 't2' }, addedAt: now + 1 },
      { id: 'p3', title: 'Shot 3 (rated)', width: 1200, height: 800, layerCount: 1, thumbnail: null, source: { kind: 'snapshot', tileDocumentId: 't3' }, addedAt: now + 2, rating: 5 },
      { id: 'p4', title: 'Shot 4 (picked)', width: 1200, height: 800, layerCount: 1, thumbnail: null, source: { kind: 'snapshot', tileDocumentId: 't4' }, addedAt: now + 3, flag: 'pick' },
    ],
  };
}

describe('commitSimilarShotFlags and similarShotCacheStore', () => {
  const projectId = 'proj-similar-flags-test';

  beforeEach(async () => {
    clearProjectChanges(projectId);
    const project = makeProject(projectId);
    await saveProject(project);
    useLibraryStore.setState(state => ({
      ...state,
      projects: [project],
    }));
  });

  it('commits heterogeneous pick/reject decisions in one Undo step, protects manual picks/ratings, and supports Undo + Redo', async () => {
    const before = await loadProjectStrict(projectId);
    expect(before).not.toBeNull();

    const committed = await commitSimilarShotFlags(
      { id: before!.id, createdAt: before!.createdAt },
      [
        { id: 'p1', flag: 'pick' },
        { id: 'p2', flag: 'reject' },
        // Even if passed in decisions, durable preimage check refuses to overwrite hand-rated or hand-picked photos.
        { id: 'p3', flag: 'reject' },
        { id: 'p4', flag: 'reject' },
      ],
      { protectAllManual: true },
    );

    expect(committed.status).toBe('changed');
    expect(committed.picked).toBe(1);
    expect(committed.rejected).toBe(1);
    expect(committed.change).not.toBeNull();
    expect(newestProjectChange(projectId, before!.createdAt)).toBe(committed.change);

    const afterCommit = await loadProjectStrict(projectId);
    expect(afterCommit?.documents.map(d => [d.id, d.flag ?? null, d.rating ?? null])).toEqual([
      ['p1', 'pick', null],
      ['p2', 'reject', null],
      ['p3', null, 5],
      ['p4', 'pick', null],
    ]);

    // One Undo puts both p1 and p2 back to unflagged while keeping all 4 photos intact.
    await undoProjectGridChange(committed.change!);
    const afterUndo = await loadProjectStrict(projectId);
    expect(afterUndo?.documents).toHaveLength(4);
    expect(afterUndo?.documents.map(d => [d.id, d.flag ?? null, d.rating ?? null])).toEqual([
      ['p1', null, null],
      ['p2', null, null],
      ['p3', null, 5],
      ['p4', 'pick', null],
    ]);

    // One Redo restores both p1=pick and p2=reject cleanly.
    await redoProjectGridChange(committed.change!);
    const afterRedo = await loadProjectStrict(projectId);
    expect(afterRedo?.documents.map(d => [d.id, d.flag ?? null])).toEqual([
      ['p1', 'pick'],
      ['p2', 'reject'],
      ['p3', null],
      ['p4', 'pick'],
    ]);

    // Changing your mind with K replaces an earlier unrated session pick (p1) while still protecting hand-rated (p3) and hand-picked (p4).
    const switched = await commitSimilarShotFlags(
      { id: before!.id, createdAt: before!.createdAt },
      [
        { id: 'p2', flag: 'pick' },
        { id: 'p1', flag: 'reject' },
        { id: 'p3', flag: 'reject' },
        { id: 'p4', flag: 'reject' },
      ],
      { explicitKeepId: 'p2', replaceablePickIds: new Set(['p1']) },
    );
    expect(switched.status).toBe('changed');
    expect(switched.picked).toBe(1);
    expect(switched.rejected).toBe(1);
    const afterSwitch = await loadProjectStrict(projectId);
    expect(afterSwitch?.documents.map(d => [d.id, d.flag ?? null, d.rating ?? null])).toEqual([
      ['p1', 'reject', null],
      ['p2', 'pick', null],
      ['p3', null, 5],
      ['p4', 'pick', null],
    ]);
  });

  it('persists and prunes per-project shot features in IndexedDB', async () => {
    const store = createSimilarShotCacheStore(indexedDB);
    const data = new Uint8ClampedArray(32 * 32 * 4);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = (i % 128) + 60;
      data[i + 1] = 110;
      data[i + 2] = 90;
      data[i + 3] = 255;
    }
    const feature = extractSimilarShotFeature({ width: 32, height: 32, data });
    const key = { projectId: 'proj-cache', projectCreatedAt: 42 };

    await store.writeProjectFeatures([
      { projectId: key.projectId, projectCreatedAt: key.projectCreatedAt, photoId: 'a', thumbnailKey: 'rev-1', featureVersion: SIMILAR_SHOT_FEATURE_VERSION, feature, savedAt: 100 },
      { projectId: key.projectId, projectCreatedAt: key.projectCreatedAt, photoId: 'b', thumbnailKey: 'rev-2', featureVersion: SIMILAR_SHOT_FEATURE_VERSION, feature, savedAt: 100 },
    ]);

    const read1 = await store.readProjectFeatures(key);
    expect(read1.size).toBe(2);
    expect(read1.get('a')?.thumbnailKey).toBe('rev-1');

    await store.pruneProjectFeatures(key, new Set(['a']));
    const read2 = await store.readProjectFeatures(key);
    expect([...read2.keys()]).toEqual(['a']);
  });
});
