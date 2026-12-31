// @vitest-environment jsdom
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { askPhotoConversationKey } from './askPhotoConversations';

beforeEach(() => { vi.resetModules(); vi.stubGlobal('indexedDB', new IDBFactory()); localStorage.clear(); });
afterEach(() => { vi.doUnmock('./projectDocuments'); vi.unstubAllGlobals(); });

async function fixture() {
  const library = await import('./libraryDb');
  const { loadAskPhotoConversation, readAskPhotoConversation, writeAskPhotoConversation } = await import('./askPhotoConversations');
  const project = { id: 'project', name: 'Portraits', createdAt: 1, updatedAt: 1,
    documents: ['a', 'b'].map(id => ({ id, title: id, width: 8, height: 8, layerCount: 1, thumbnail: null,
      addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `tiles-${id}` } })) };
  await library.saveProject(project);
  for (const id of ['a', 'b']) await writeAskPhotoConversation(askPhotoConversationKey(project.id, 1, id), [{ id, role: 'user', text: `Words for ${id}` }]);
  const said = async (id: string) => {
    const key = askPhotoConversationKey(project.id, 1, id);
    await loadAskPhotoConversation(key);
    return readAskPhotoConversation(key);
  };
  return { library, said };
}

it('deletes the photo’s transcript after successful removal, preserving siblings and project words', async () => {
  const { library, said } = await fixture();
  localStorage.setItem('gimpshop:ask-project-conversation:v1:project:1', 'project words');
  expect(await library.removeProjectDocumentWithTileIntegrity('project', 'a', 2)).toMatchObject({ status: 'changed' });
  expect(await said('a')).toEqual([]);
  expect(await said('b')).toHaveLength(1);
  expect(localStorage.getItem('gimpshop:ask-project-conversation:v1:project:1')).toBe('project words');
});

it('also cleans words when snapshot cleanup is unavailable and when a whole project is deleted', async () => {
  vi.doMock('./projectDocuments', () => { throw new Error('Offline snapshot chunk'); });
  const { library, said } = await fixture();
  expect(await library.removeProjectDocumentWithTileIntegrity('project', 'a', 2)).toMatchObject({ status: 'changed' });
  expect(await said('a')).toEqual([]);
  await library.deleteProjectWithTileIntegrity('project');
  expect(await said('b')).toEqual([]);
});

it('removes only the deleted project’s remembered engine recipes after its deletion commits', async () => {
  const { library } = await fixture();
  const {
    programMemoryStorageKeyForProject, registerProjectProgramMemory, resolveProjectProgramMemoryStorage,
  } = await import('@/lib/automation/generalImage/programMemoryStorage');
  const deletedKey = programMemoryStorageKeyForProject('project');
  const currentKey = programMemoryStorageKeyForProject('project', 1);
  const siblingKey = programMemoryStorageKeyForProject('sibling', 1);
  const revokeActiveWriter = vi.fn();
  registerProjectProgramMemory(currentKey, revokeActiveWriter);
  localStorage.setItem(deletedKey, 'saved legacy recipes');
  localStorage.setItem(currentKey, 'saved project recipes');
  localStorage.setItem(siblingKey, 'saved sibling recipes');

  await expect(library.deleteProjectWithTileIntegrity('project', 2, undefined, true)).rejects.toThrow();
  expect(localStorage.getItem(deletedKey)).toBe('saved legacy recipes');
  expect(revokeActiveWriter).not.toHaveBeenCalled();
  await expect(library.deleteProjectWithTileIntegrity('project', 2)).resolves.toMatchObject({ id: 'project' });
  await library.saveProject({ id: 'project', name: 'Recreated', createdAt: 3, updatedAt: 3, documents: [] });
  expect(localStorage.getItem(deletedKey)).toBeNull();
  expect(localStorage.getItem(currentKey)).toBeNull();
  expect(localStorage.getItem(siblingKey)).toBe('saved sibling recipes');
  expect(revokeActiveWriter).toHaveBeenCalledOnce();
  expect(resolveProjectProgramMemoryStorage('project', 1, ['project', 'sibling'])).toBeUndefined();
  const recreatedKey = resolveProjectProgramMemoryStorage('project', 3, ['project', 'sibling']);
  expect(recreatedKey).toBeDefined();
  expect(localStorage.getItem(recreatedKey!)).toBeNull();
});
