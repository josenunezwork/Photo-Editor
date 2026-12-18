// @vitest-environment jsdom
/**
 * A project deleted for good by the person takes its device-only leftovers with it: Review's Holds, the set-asides
 * and the watched folder's keys. Moving it to Recently deleted keeps them, and no other project's keys are touched.
 */
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, expect, it, vi } from 'vitest';
import { loadProject } from '@/lib/library/libraryDb';
import { useLibraryStore } from './libraryStore';

const storedKeys = () => Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)!).sort();
const keysOf = (id: string, createdAt: number) => [
  `gimpshop.projectMethodReview.holds.v1:${id}:${createdAt}`, `gimpshop.projectMethodReview.asides.v1:${id}:${createdAt}`,
  `gimpshop.reshot.v1:${id}`, `gimpshop.keptFiles.v1:${id}`, `gimpshop.projectLeftAt.v1:${id}`,
];

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  localStorage.clear();
  useLibraryStore.setState({ projects: [], lastDeletedProjectId: null, lastArchivedProjectId: null, hubProjectId: null });
});

it('removes the project\'s own Holds, set-asides and watched-folder keys at the permanent delete, and nothing else', async () => {
  const store = useLibraryStore.getState();
  const project = await store.createProject('Gone for good');
  const other = await store.createProject('Stays');
  const own = keysOf(project.id, project.createdAt);
  // Another project, a key whose id starts with this one's, and the same id with another creation time.
  const kept = [...keysOf(other.id, other.createdAt), ...keysOf(`${project.id}0`, project.createdAt),
    `gimpshop.projectMethodReview.holds.v1:${project.id}:${project.createdAt + 1}`];
  for (const key of [...own, ...kept]) localStorage.setItem(key, '{"v":1,"jobs":{}}');

  await store.deleteProject(project.id);
  // Recently deleted can be restored: nothing is removed yet.
  for (const key of own) expect(localStorage.getItem(key)).not.toBeNull();

  const deletedAt = (await loadProject(project.id))!.deletedAt!;
  await useLibraryStore.getState().permanentlyDeleteProject(project.id, deletedAt);
  expect(await loadProject(project.id)).toBeNull();
  for (const key of own) expect(localStorage.getItem(key)).toBeNull();
  for (const key of kept) expect(localStorage.getItem(key)).not.toBeNull();
});

it('a refused permanent delete removes nothing', async () => {
  const store = useLibraryStore.getState();
  const project = await store.createProject('Active');
  const own = keysOf(project.id, project.createdAt);
  for (const key of own) localStorage.setItem(key, 'x');
  await expect(store.permanentlyDeleteProject(project.id)).rejects.toThrow('Recently deleted');
  for (const key of own) expect(localStorage.getItem(key)).toBe('x');
});

it('removes what the owning modules wrote, under the keys they write', async () => {
  const [{ setAsideHold, loadHolds }, { noteLeft, readLeftAt }, { KEPT_FILES_KEY_PREFIX }] = await Promise.all([
    import('@/ui/projects/projectMethodReviewHolds'), import('@/ui/projects/away/since'), import('@/ui/projects/away/keptFiles'),
  ]);
  const store = useLibraryStore.getState();
  const project = await store.createProject('Written by the owners');
  expect(setAsideHold(project, 'job', 0, 'photo', true)).toBe(true);
  noteLeft(project.id, 1_000);
  expect(readLeftAt(project.id)).toBe(1_000);
  expect(KEPT_FILES_KEY_PREFIX).toBe('gimpshop.keptFiles.v1:');
  const before = storedKeys();
  expect(before).toEqual(keysOf(project.id, project.createdAt).filter(key => !key.includes('reshot') && !key.includes('keptFiles')).sort());
  await store.deleteProject(project.id);
  await useLibraryStore.getState().permanentlyDeleteProject(project.id, (await loadProject(project.id))!.deletedAt!);
  expect(storedKeys().filter(key => key.includes(project.id))).toEqual([]);
  expect(loadHolds(project, 'job')).toEqual({ ok: true, holds: new Map() });
  expect(readLeftAt(project.id)).toBeNull();
});
