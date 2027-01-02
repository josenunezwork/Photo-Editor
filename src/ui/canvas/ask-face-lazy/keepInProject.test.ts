import { afterEach, expect, it, vi } from 'vitest';

import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { clearProjectChanges, newestProjectChange, recordProjectChangeAt } from '@/state/projectUndoStack';
import { undoProjectGridChange } from '@/ui/projects/projectGridUndo';

import { hearOfUndo, WentWhere } from './keepInProject';
import type { MadePicture } from './projectFiles';

const photo = (id: string): MadePicture => ({ title: id, of: { ref: { id, title: id } as LibraryDocumentRef, file: new File(['a'], `${id}.jpg`) }, picture: () => Promise.reject(new Error('unused')) });
const unkept: string[] = [], went = { now: new WentWhere() };
/** A Keep as Ask makes it: one step that can go back photo by photo. */
const keep = (...ids: string[]): Promise<void> => went.now.press('p', () => {
  for (const id of ids) went.now.picture(photo(id), { is: 'version' }, () => { unkept.push(id); });
  // The project changes while it is saved, and that is heard.
  useLibraryStore.setState(({ projects }) => ({ projects: [...projects] }));
  const left = new Set(ids), undo = (): { status: 'done'; restored: number; changedSince: number; missing: number } => { const restored = left.size; left.clear(); return { status: 'done', restored, changedSince: 0, missing: 0 }; };
  const step: ProjectChange = { projectId: 'p', createdAt: 1, field: 'photos', changes: ids.map(id => ({ id, before: null, after: 'kept' })), kept: { undo, still: () => [...left], redo: () => null, noRedo: 'A Keep is not made again.' } };
  recordProjectChangeAt(step);
  return Promise.resolve();
});
const undo = (): Promise<string> => undoProjectGridChange(newestProjectChange('p', 1)!);
function begin(): ReturnType<typeof vi.fn> {
  useLibraryStore.setState({ projects: [{ id: 'p', createdAt: 1, documents: [] } as unknown as LibraryProject] });
  went.now = new WentWhere();
  unkept.length = 0;
  const heard = vi.fn(() => { went.now.takenBack(); });
  stop = hearOfUndo(heard);
  return heard;
}
let stop = (): void => undefined;
afterEach(() => { stop(); clearProjectChanges(); });

it('two Keeps are two steps of Undo: each one taken back is unkept again, the newest first, and the words follow', async () => {
  const heard = begin();
  await keep('a', 'b');
  expect(went.now.words).toBe('2 photos have a new version each, and the ones before are kept. One Undo takes back what is in the project.');
  await keep('c');
  expect(went.now.words).toMatch(/^3 photos .* one Keep at a time\.$/u);
  await undo();
  expect([unkept, heard.mock.calls.length > 0]).toEqual([['c'], true]);
  expect(went.now.words).toMatch(/^2 photos .* One Undo /u);
  await undo();
  expect([unkept, went.now.words]).toEqual([['c', 'a', 'b'], '']);
  // Kept again it is one step, and told of once.
  await keep('a', 'b', 'c');
  expect(went.now.words).toMatch(/^3 photos .* One Undo /u);
  expect(went.now.takenBack()).toEqual([]);
});

it('a step that only the limit dropped was not taken back: its photos stay kept', async () => {
  begin();
  await keep('a');
  clearProjectChanges();
  expect([went.now.takenBack(), unkept]).toEqual([[], []]);
});
