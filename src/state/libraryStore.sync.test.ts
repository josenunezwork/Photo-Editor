// @vitest-environment jsdom
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as db from '@/lib/library/libraryDb';
import { publishLibraryChangeOnCommit, subscribeLibraryChanges } from '@/lib/library/libraryNotifications';
import type { LibraryProject } from '@/lib/library/types';
import { useDocumentTabsStore } from './documentTabsStore';
import { useEditorStore } from './editorStore';
import { startLibrary, subscribeLibraryProjectRefresh, useLibraryStore } from './libraryStore';

const messages: unknown[] = [];
let inbound: ((event: MessageEvent<unknown>) => void) | null;
class Channel {
  set onmessage(handler: typeof inbound) { inbound = handler; }
  postMessage(message: unknown) { messages.push(message); }
  close() {}
}
const project: LibraryProject = { id: 'catalogue', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: [{
  id: 'photo', title: 'Original', width: 3, height: 4, layerCount: 1, addedAt: 1,
  thumbnail: null, source: { kind: 'snapshot', tileDocumentId: 'original' },
}] };
const hint = (data: unknown) => inbound?.(new MessageEvent('message', { data }));
const projectChanged = { kind: 'project-changed', projectId: project.id };
let stop: (() => void) | undefined;

beforeEach(() => {
  messages.length = 0;
  inbound = null;
  vi.stubGlobal('BroadcastChannel', Channel);
  vi.stubGlobal('indexedDB', new IDBFactory());
  useLibraryStore.setState({ hydrated: true, projects: [project], hubProjectId: project.id, hubSearchHitRefId: 'photo' });
});
afterEach(() => {
  stop?.(); stop = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('emits only identifiers for committed writes and leaves the Continue shortcut off the wire', async () => {
  stop = subscribeLibraryChanges(vi.fn());
  await db.saveProject(project);
  await useLibraryStore.getState().setProjectEditingSession(project.id, { documentIds: ['photo'], activeDocumentId: 'photo' });
  await db.mutateProjectTileReferences(project.id, current => ({
    ...current, documents: [{ ...current.documents[0], source: { kind: 'snapshot', tileDocumentId: 'new-head' } }],
  }), 'project-replace');
  const lock = new EventTarget();
  publishLibraryChangeOnCommit(lock as IDBTransaction, { kind: 'project-changed', projectId: 'aborted' });
  lock.dispatchEvent(new Event('abort'));
  await Promise.resolve();
  expect(messages).toEqual([projectChanged, { kind: 'photo-head-changed', projectId: project.id, photoId: 'photo' }]);
});

it('re-reads a peer project and catches missed messages on visibility without changing local interaction state', async () => {
  await db.saveProject(project);
  stop = subscribeLibraryProjectRefresh();
  const editor = useEditorStore.getState();
  const tabs = useDocumentTabsStore.getState();
  await db.mutateProject(project.id, current => ({ ...current, name: 'Peer name' }), 'not-the-person');
  hint({ ...projectChanged, name: 'Untrusted wire name' });
  await vi.waitFor(() => expect(useLibraryStore.getState().projects[0].name).toBe('Peer name'));

  await db.mutateProject(project.id, current => ({ ...current, name: 'Newer durable name' }), 'not-the-person');
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  document.dispatchEvent(new Event('visibilitychange'));
  await vi.waitFor(() => expect(useLibraryStore.getState().projects[0].name).toBe('Newer durable name'));
  expect(useLibraryStore.getState()).toMatchObject({ hubProjectId: project.id, hubSearchHitRefId: 'photo' });
  expect(useEditorStore.getState()).toBe(editor);
  expect(useDocumentTabsStore.getState()).toBe(tabs);
});

it('discards an overlapping read and retries against the latest cache', async () => {
  vi.useFakeTimers();
  const local = { ...project, name: 'Committed in this tab' };
  let finish!: (value: LibraryProject) => void;
  const read = vi.spyOn(db, 'loadProjectStrict').mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValue(local);
  stop = subscribeLibraryProjectRefresh();
  hint(projectChanged);
  hint(projectChanged);
  await vi.advanceTimersByTimeAsync(100);
  expect(read).toHaveBeenCalledTimes(1);
  useLibraryStore.setState({ projects: [local] });
  finish(project);
  await vi.advanceTimersByTimeAsync(0);
  expect(useLibraryStore.getState().projects[0]).toBe(local);
  await vi.advanceTimersByTimeAsync(100);
  expect(read).toHaveBeenCalledTimes(2);
});

it('keeps a hint whose read failed and reads it again with the next one, without retrying on its own', async () => {
  vi.useFakeTimers();
  const other: LibraryProject = { ...project, id: 'other', name: 'Other' };
  useLibraryStore.setState({ projects: [project, other] });
  const read = vi.spyOn(db, 'loadProjectStrict').mockRejectedValueOnce(new Error('The database was busy.'))
    .mockImplementation(async id => id === project.id ? { ...project, name: 'Peer name' } : other);
  stop = subscribeLibraryProjectRefresh();
  hint(projectChanged);
  await vi.advanceTimersByTimeAsync(100);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(read).toHaveBeenCalledTimes(1);
  expect(useLibraryStore.getState().projects.map(item => item.name)).toContain('Catalogue');

  hint({ kind: 'project-changed', projectId: other.id });
  await vi.advanceTimersByTimeAsync(100);
  expect(useLibraryStore.getState().projects.map(item => item.name).sort()).toEqual(['Other', 'Peer name']);
});

it('hears another window from before the first read, and reads the Library once for a start', async () => {
  await db.saveProject(project);
  useLibraryStore.setState({ hydrated: false, projects: [] });
  const reads = vi.spyOn(IDBObjectStore.prototype, 'get');
  await startLibrary();
  expect(reads.mock.contexts.filter(store => (store as IDBObjectStore).name === 'projects')).toHaveLength(1);
  await db.mutateProject(project.id, current => ({ ...current, name: 'Changed before the page was drawn' }), 'not-the-person');
  hint(projectChanged);
  await vi.waitFor(() => expect(useLibraryStore.getState().projects[0].name).toBe('Changed before the page was drawn'));
  stop = subscribeLibraryProjectRefresh();

  // The stage took the listener over: leaving it ends the listening.
  stop();
  await db.mutateProject(project.id, current => ({ ...current, name: 'After the stage left' }), 'not-the-person');
  hint(projectChanged);
  await new Promise(resolve => { setTimeout(resolve, 250); });
  expect(useLibraryStore.getState().projects[0].name).toBe('Changed before the page was drawn');
});

it('shares only the first read: one asked for later reads for itself, and so sees what was written since', async () => {
  await db.saveProject(project);
  useLibraryStore.setState({ hydrated: true, projects: [] });
  const keys = vi.spyOn(IDBObjectStore.prototype, 'getAllKeys');
  await Promise.all([useLibraryStore.getState().hydrateLibrary(), useLibraryStore.getState().hydrateLibrary()]);
  expect(keys.mock.contexts.filter(store => (store as IDBObjectStore).name === 'projects')).toHaveLength(2);
});
