/** Keep of the new Ask in a project, against real storage: nothing of a person is written over, and one Undo takes all of it back. */
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { loadProjectStrict, saveProject } from '@/lib/library/libraryDb';
import { projectPhotoHead } from '@/lib/library/projectPhotoHead';
import { saveProjectDocumentSnapshotDetailed } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { newestProjectChange } from '@/state/projectUndoStack';
import type { KeptPicture, MadePicture } from '@/ui/canvas/ask-face-lazy/projectFiles';

const unsaved = vi.hoisted(() => ({ ids: new Set<string>() }));
vi.mock('@/ui/projects/projectEditorSession', async original => ({ ...await original<object>(), projectUnsavedPhotoIds: () => unsaved.ids }));
const disk = vi.hoisted(() => ({ words: '' }));
vi.mock('@/lib/library/linkedSource', async original => ({ ...await original<object>(), readLinkedFile: () => Promise.resolve({ ok: true, file: new File([disk.words], 'a.jpg') }) }));
vi.mock('@/lib/library/thumbnailSizing', async original => ({ ...await original<object>(), pixelsToLibraryThumbnail: () => 'data:image/png;base64,AAAA' }));

import { keepAskFiles } from './keepAskFiles';
import { takeAskParts } from './setRunAskParts';
import { askProjectConversationKey, readAskProjectConversation } from '@/ui/automation/agentRun/creative/partner/host/askProjectConversations';
import { askSetKeepAllSnapshot, countMatchingBatchEntries } from '@/ui/automation/agentRun/creative/partner/askSetKeepAllBatch';
import { undoStoredAskSetKeepBatch } from '@/ui/automation/agentRun/creative/partner/useAskSetKeepUndo';
import { onePhoto } from './setRunKeep';

const flat = (value: number) => ({ width: 4, height: 4, data: new Uint8ClampedArray(64).fill(value) });
async function photo(id: string): Promise<LibraryDocumentRef> {
  const { composite, document, reads } = onePhoto(id, flat(40)), saved = await saveProjectDocumentSnapshotDetailed({ document, fidelity: 'editable', composite, ...reads });
  return { id, title: `${id}.jpg`, width: 4, height: 4, layerCount: 1, thumbnail: null, addedAt: 1, revisionAtAdd: 1, source: { kind: 'snapshot', tileDocumentId: saved.tileDocumentId, fidelity: 'editable' } };
}
const made = (title: string, ref: LibraryDocumentRef | null): MadePicture => ({ title, of: ref && { ref, file: new File([], ref.title) }, picture: () => Promise.resolve(flat(200)) });
const headOf = (ref: LibraryDocumentRef) => projectPhotoHead(ref)?.tileDocumentId;
let count = 0;
async function project(...ids: string[]) {
  const documents = await Promise.all(ids.map(photo)), id = `keep-${String(count += 1)}`, saved = await saveProject({ id, name: 'Shop', createdAt: count, updatedAt: count, documents });
  useLibraryStore.setState({ projects: [saved], hubProjectId: id });
  return { id, documents, stored: async () => (await loadProjectStrict(id))!.documents };
}
async function keep(id: string, all: readonly MadePicture[]): Promise<KeptPicture[]> {
  const how: KeptPicture[] = [];
  await keepAskFiles(id, all, 'Make it brighter', new AbortController().signal, () => undefined, (at, one) => { how[at] = one; });
  return how;
}

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  unsaved.ids = new Set();
  useEditorStore.setState({ hubOpen: true });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  await takeAskParts({ looks: { primary: '', control: '', quiet: '' } });
});
afterEach(() => { vi.unstubAllGlobals(); });

it('gives a photo a new version, adds what belongs to no single one, and one Undo takes back both', async () => {
  const { documents, id, stored } = await project('a', 'b');
  expect(await keep(id, [made('a new.png', documents[0]!), made('both.png', null)])).toEqual([{ is: 'version' }, { is: 'photo' }]);
  const now = await stored();
  expect(now.map(({ title }) => title).sort()).toEqual(['a.jpg', 'b.jpg', 'both.png']);
  const a = now.find(ref => ref.id === 'a')!;
  expect(headOf(a)).not.toBe(headOf(documents[0]!));
  expect(a.versions?.map(({ tileDocumentId }) => tileDocumentId)).toContain(headOf(documents[0]!));
  const { createdAt } = useLibraryStore.getState().projects[0]!, step = newestProjectChange(id, createdAt)!, undone = await step.kept!.undo();
  expect(undone).toMatchObject({ status: 'done', restored: 2, changedSince: 0 });
  const back = await stored();
  expect(back.map(ref => ref.id).sort()).toEqual(['a', 'b']);
  expect(back.map(headOf).sort()).toEqual(documents.map(headOf).sort());
});

it('counts a new photo with the others in Ask, and its Undo All takes back just what Keep made', async () => {
  const { documents, id, stored } = await project('a', 'b'), { createdAt } = useLibraryStore.getState().projects[0]!;
  await keep(id, [made('a new.png', documents[0]!), made('both.png', null), made('sheet.png', null)]);
  const said = () => JSON.stringify(readAskProjectConversation(askProjectConversationKey(id, createdAt))), batch = askSetKeepAllSnapshot().batches.at(-1)!;
  expect(said()).toContain('Kept 3 of 3 photos.');
  expect(countMatchingBatchEntries(batch, useLibraryStore.getState().projects[0])).toBe(3);
  // Somebody worked on one of them since: it no longer counts as undoable and stays.
  await useLibraryStore.getState().setDocumentRating(id, (await stored()).find(({ title }) => title === 'sheet.png')!.id, 5);
  expect(countMatchingBatchEntries(batch, useLibraryStore.getState().projects[0])).toBe(2);
  expect(await undoStoredAskSetKeepBatch(batch)).toMatchObject({ undone: 2, leftAlone: [{ name: 'sheet.png', reason: 'changed' }] });
  const back = await stored();
  expect(back.map(({ title }) => title).sort()).toEqual(['a.jpg', 'b.jpg', 'sheet.png']);
  expect(headOf(back.find(ref => ref.id === 'a')!)).toBe(headOf(documents[0]!));
});

it('still counts old stored records without addedMark, and refuses when the project is not loaded', async () => {
  const { documents, id } = await project('a');
  await keep(id, [made('a new.png', documents[0]!), made('both.png', null)]);
  const batch = askSetKeepAllSnapshot().batches.at(-1)!;
  const legacyBatch = { ...batch, entries: batch.entries.map(({ addedMark: _drop, ...rest }) => rest) };
  expect(countMatchingBatchEntries(legacyBatch, useLibraryStore.getState().projects[0])).toBe(2);
  useLibraryStore.setState({ projects: [] });
  await expect(keep(id, [made('another.png', null)])).rejects.toThrow(/could not be saved/iu);
});

it('takes a Keep of new photos alone back from Ask, too', async () => {
  const { id, stored } = await project('a');
  await keep(id, [made('sheet.png', null)]);
  expect(await undoStoredAskSetKeepBatch(askSetKeepAllSnapshot().batches.at(-1)!)).toMatchObject({ undone: 1, leftAlone: [] });
  expect((await stored()).map(ref => ref.id)).toEqual(['a']);
});

it('writes over no photo that was changed meanwhile or has unsaved changes: the result comes beside it', async () => {
  const { documents, id, stored } = await project('a', 'b');
  await keep(id, [made('first.png', documents[0]!)]);
  const changed = headOf((await stored()).find(ref => ref.id === 'a')!);
  unsaved.ids = new Set(['b']);
  expect(await keep(id, [made('a new.png', documents[0]!), made('b new.png', documents[1]!)])).toEqual([{ is: 'photo', why: 'changed' }, { is: 'photo', why: 'unsaved' }]);
  const now = await stored();
  expect(headOf(now.find(ref => ref.id === 'a')!)).toBe(changed);
  expect(headOf(now.find(ref => ref.id === 'b')!)).toBe(headOf(documents[1]!));
  expect(now.map(({ title }) => title).sort()).toEqual(['a new.png', 'a.jpg', 'b new.png', 'b.jpg']);
});

it('gives a linked photo a version only while its file is the one that was sent, and Undo goes back to the file', async () => {
  const { id, stored } = await project('b'), linked: LibraryDocumentRef = { id: 'a', title: 'a.jpg', width: 4, height: 4, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'folder', grantId: 'a'.repeat(32), path: 'a.jpg' } };
  await useLibraryStore.getState().addDocumentToProject(id, linked, 'not-the-person');
  const one = (): MadePicture => ({ title: 'a new', of: { ref: linked, file: new File(['as sent'], 'a.jpg') }, picture: () => Promise.resolve(flat(90)) }), find = async () => (await stored()).find(ref => ref.id === 'a')!;
  disk.words = 'another file';
  expect(await keep(id, [one()])).toEqual([{ is: 'photo', why: 'changed' }]);
  expect((await find()).source).toEqual(linked.source);
  disk.words = 'as sent';
  expect(await keep(id, [one()])).toEqual([{ is: 'version' }]);
  expect((await find()).source.kind).toBe('snapshot');
  const { createdAt } = useLibraryStore.getState().projects[0]!;
  expect(await newestProjectChange(id, createdAt)!.kept!.undo()).toMatchObject({ restored: 1 });
  expect((await find()).source).toEqual(linked.source);
});
