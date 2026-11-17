// @vitest-environment jsdom
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { askPhotoConversationKey, readAskPhotoConversation, writeAskPhotoConversation } from './askPhotoConversations';

beforeEach(() => { vi.resetModules(); vi.stubGlobal('indexedDB', new IDBFactory()); localStorage.clear(); });
afterEach(() => { vi.doUnmock('./projectDocuments'); vi.unstubAllGlobals(); });

async function fixture() {
  const library = await import('./libraryDb');
  const project = { id: 'project', name: 'Portraits', createdAt: 1, updatedAt: 1,
    documents: ['a', 'b'].map(id => ({ id, title: id, width: 8, height: 8, layerCount: 1, thumbnail: null,
      addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `tiles-${id}` } })) };
  await library.saveProject(project);
  for (const id of ['a', 'b']) writeAskPhotoConversation(askPhotoConversationKey(project.id, 1, id), [{ id, role: 'user', text: `Words for ${id}` }]);
  return { library, key: (id: string) => askPhotoConversationKey(project.id, 1, id) };
}

it('deletes the photo’s transcript after successful removal, preserving siblings and project words', async () => {
  const { library, key } = await fixture();
  localStorage.setItem('gimpshop:ask-project-conversation:v1:project:1', 'project words');
  expect(await library.removeProjectDocumentWithTileIntegrity('project', 'a', 2)).toMatchObject({ status: 'changed' });
  expect(readAskPhotoConversation(key('a'))).toEqual([]);
  expect(readAskPhotoConversation(key('b'))).toHaveLength(1);
  expect(localStorage.getItem('gimpshop:ask-project-conversation:v1:project:1')).toBe('project words');
});

it('also cleans words when snapshot cleanup is unavailable and when a whole project is deleted', async () => {
  vi.doMock('./projectDocuments', () => { throw new Error('Offline snapshot chunk'); });
  const { library, key } = await fixture();
  expect(await library.removeProjectDocumentWithTileIntegrity('project', 'a', 2)).toMatchObject({ status: 'changed' });
  expect(readAskPhotoConversation(key('a'))).toEqual([]);
  await library.deleteProjectWithTileIntegrity('project');
  expect(readAskPhotoConversation(key('b'))).toEqual([]);
});
