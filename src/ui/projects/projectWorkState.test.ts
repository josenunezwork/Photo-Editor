import 'fake-indexeddb/auto';
import { beforeEach, expect, it, vi } from 'vitest';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { clearProjectChanges, recordNewest } from '@/state/projectUndoStack';
import { readProjectWorkState } from './projectWorkState';

const stored = vi.hoisted(() => ({ project: null as unknown }));
vi.mock('@/lib/library/libraryDb', async real => ({ ...await real<object>(), loadProjectStrict: async () => stored.project }));
vi.mock('@/lib/automation/project/jobs/database', async real => ({ ...await real<object>(), automationJobsDatabase: { list: async () => ({ jobs: [] }), listItems: async () => [] } }));

const photo = (id: string, more: object = {}): LibraryDocumentRef => ({ id, title: `Photo ${id}`, source: { kind: 'snapshot', tileDocumentId: `tile-${id}` }, revisionAtAdd: 1, ...more }) as unknown as LibraryDocumentRef;
const project = (documents: readonly LibraryDocumentRef[], more: object = {}) => ({ id: 'shop', name: 'Shop', createdAt: 1, documents, ...more }) as unknown as LibraryProject;

beforeEach(() => { clearProjectChanges('shop'); });

it('says of photos that were only added that nothing was done to them', async () => {
  stored.project = project([photo('a'), photo('b')]);
  expect(await readProjectWorkState('shop')).toMatchObject({ photos: [{ id: 'a', hasSavedEdit: false }, { id: 'b', hasSavedEdit: false }], steps: [], unsavedIds: [], heldIds: [], readyToKeep: 0,
    delivery: { currentIds: [], changedSinceIds: [], neverIds: ['a', 'b'], last: null } });
});

it('counts a photo as edited by the version that shows, not by one Undo put away', async () => {
  const versions = [{ id: 'v', tileDocumentId: 'tile-old' }], importedSnapshot = { tileDocumentId: 'tile-b' };
  stored.project = project([photo('a', { versions }), photo('b', { versions, importedSnapshot })]);
  expect((await readProjectWorkState('shop'))?.photos.map(({ hasSavedEdit }) => hasSavedEdit)).toEqual([true, false]);
});

it('gives the photos a Keep still holds, and the order it was made in', async () => {
  stored.project = project(['a', 'b', 'c'].map(id => photo(id)));
  recordNewest({ projectId: 'shop', createdAt: 1, field: 'photos', changes: ['a', 'b', 'c'].map(id => ({ id, before: null, after: 'kept' })),
    kept: { name: 'Keep', asked: 'sharper', undo: vi.fn(), redo: () => null, still: () => ['a', 'c'] } } as unknown as ProjectChange);
  expect((await readProjectWorkState('shop'))?.steps).toEqual([{ name: 'Keep', asked: 'sharper', photoIds: ['a', 'c'], numberedIds: ['a', 'b', 'c'], canUndo: true, canUndoPart: true }]);
});

it('is null for a project that is gone or in the trash', async () => {
  stored.project = null;
  expect(await readProjectWorkState('shop')).toBeNull();
  stored.project = project([photo('a')], { deletedAt: 5 });
  expect(await readProjectWorkState('shop')).toBeNull();
});
