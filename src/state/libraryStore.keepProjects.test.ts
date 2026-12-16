import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef } from '@/lib/library/types';
import { resetKeepProjectsAskForTests } from '@/lib/library/storagePersistence';

import { useLibraryStore } from './libraryStore';

const persist = vi.fn<() => Promise<boolean>>();
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const photo = (id: string): LibraryDocumentRef => ({ id, title: id, thumbnail: null, width: 1, height: 1, layerCount: 1,
  revisionAtAdd: 0, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `tile-${id}` } });

beforeEach(() => {
  resetKeepProjectsAskForTests();
  persist.mockReset().mockResolvedValue(true);
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('navigator', { userAgent: 'AppleWebKit/537.36', userActivation: { hasBeenActive: true },
    storage: { persisted: async () => false, persist } });
  useLibraryStore.setState({ projects: [], hydrated: false, hydrationStatus: 'loading' });
});

afterEach(() => { vi.unstubAllGlobals(); });

it('asks once, after the first project is stored', async () => {
  await useLibraryStore.getState().createProject('First');
  await useLibraryStore.getState().createProject('Second');
  await settle();
  expect(persist).toHaveBeenCalledTimes(1);
});

it('asks when a photo is added to a project made on an earlier visit, not when the Library is read', async () => {
  const project = await useLibraryStore.getState().createProject('Earlier');
  await settle();
  resetKeepProjectsAskForTests();
  persist.mockClear();
  await useLibraryStore.getState().hydrateLibrary();
  await settle();
  expect(persist).not.toHaveBeenCalled();

  await useLibraryStore.getState().addDocumentToProject(project.id, photo('one'));
  await useLibraryStore.getState().addDocumentsToProject(project.id, [photo('two')]);
  await settle();
  expect(persist).toHaveBeenCalledTimes(1);
  expect(useLibraryStore.getState().projects[0]?.documents.map((item) => item.id)).toEqual(['one', 'two']);
});

it('stores the project whether the browser never answers, refuses or fails', async () => {
  const answers = [() => new Promise<boolean>(() => undefined), async () => false, async () => { throw new Error('broken'); }];
  for (const [index, answer] of answers.entries()) {
    resetKeepProjectsAskForTests();
    persist.mockImplementation(answer);
    await expect(useLibraryStore.getState().createProject(`Project ${index.toString()}`)).resolves.toMatchObject({ documents: [] });
    await settle();
  }
  expect(persist).toHaveBeenCalledTimes(3);
  expect(useLibraryStore.getState().projects).toHaveLength(3);
});
