import { afterEach, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { notifyKeptPhotoSettled } from '@/state/projectLongStep';
import { clearProjectChanges } from '@/state/projectUndoStack';

import { hearOfUndo, WentWhere } from './keepInProject';
import type { MadePicture } from './projectFiles';

const photo = (id: string): MadePicture => ({ title: id, of: { ref: { id, title: id } as LibraryDocumentRef, file: new File(['a'], `${id}.jpg`) }, picture: () => Promise.reject(new Error('unused')) });
const unkept: string[] = [], went = { now: new WentWhere() };
let tileSeq = 0;
const keep = (...ids: string[]): Promise<readonly { readonly id: string; readonly tile: string }[]> => {
  const saved: { readonly id: string; readonly tile: string }[] = [];
  return went.now.press('p', () => {
    for (const id of ids) {
      const tile = `tile-${id}-${String(tileSeq += 1)}`;
      saved.push({ id, tile });
      went.now.picture(photo(id), { is: 'version' }, { id, tile }, () => { unkept.push(id); });
    }
    return Promise.resolve();
  }).then(() => saved);
};
function begin(): ReturnType<typeof vi.fn> {
  useLibraryStore.setState({ projects: [{ id: 'p', createdAt: 1, documents: [] } as unknown as LibraryProject] });
  went.now = new WentWhere();
  unkept.length = 0;
  tileSeq = 0;
  const heard = vi.fn((projectId, refId, tile, outcome) => { went.now.settle(projectId, refId, tile, outcome); });
  stop = hearOfUndo(heard);
  return heard;
}
let stop = (): void => undefined;
afterEach(() => { stop(); clearProjectChanges(); });

it('two Keeps follow settled Undo outcomes photo by photo, and the words follow', async () => {
  const heard = begin();
  const first = await keep('a', 'b');
  expect(went.now.words).toBe('2 photos have a new version each, and the ones before are kept. One Undo takes back what is in the project.');
  const second = await keep('c');
  expect(went.now.words).toMatch(/^3 photos .* one Keep at a time\.$/u);
  for (const one of second) notifyKeptPhotoSettled('p', one.id, one.tile, 'undone');
  expect([unkept, heard.mock.calls.length > 0]).toEqual([['c'], true]);
  expect(went.now.words).toMatch(/^2 photos .* One Undo /u);
  for (const one of first) notifyKeptPhotoSettled('p', one.id, one.tile, 'undone');
  expect([unkept, went.now.words]).toEqual([['c', 'a', 'b'], '']);
  // Kept again it is one step, and told of once.
  await keep('a', 'b', 'c');
  expect(went.now.words).toMatch(/^3 photos .* One Undo /u);
  expect(went.now.kept()).toHaveLength(3);
});

it('a photo settled as changed stays kept, is told as staying, and is not unkept; unrelated store edits do nothing', async () => {
  const heard = begin();
  const [a, b] = await keep('a', 'b');
  // Store updates or clearing the undo stack do not settle kept photos.
  useLibraryStore.setState(({ projects }) => ({ projects: [...projects] }));
  clearProjectChanges();
  expect([heard.mock.calls.length, unkept]).toEqual([0, []]);
  notifyKeptPhotoSettled('p', a!.id, a!.tile, 'changed');
  expect(unkept).toEqual([]);
  expect(went.now.words).toContain('“a” was changed since, so it stays as it is.');
  expect(went.now.kept()).toEqual([b]);
  notifyKeptPhotoSettled('p', b!.id, b!.tile, 'undone');
  expect(unkept).toEqual(['b']);
  expect(went.now.words).toBe('“a” was changed since, so it stays as it is.');
  expect(went.now.kept()).toEqual([]);
});
