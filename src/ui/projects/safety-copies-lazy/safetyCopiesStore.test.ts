import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CopiedProject } from '@/lib/library/safetyCopies/copyProject';
import { Disk } from '@/lib/library/safetyCopies/safetyCopyDisk.fixture';
import type { LibraryProject } from '@/lib/library/types';
import type { RememberedFolder } from './safetyCopiesDb';

/** What all windows of one browser share: the Library and the device's memory of the folder. */
const shared = vi.hoisted(() => ({
  library: { projects: [] as unknown[], hydrationStatus: 'ready' },
  listeners: new Set<(state: unknown, before: unknown) => void>(),
  folder: null as unknown, rows: new Map<string, unknown>(), seen: new Map<string, string>(),
}));
vi.mock('@/state/libraryStore', () => ({ useLibraryStore: {
  getState: () => shared.library, subscribe: (listener: (state: unknown, before: unknown) => void) => { shared.listeners.add(listener); },
} }));
vi.mock('./safetyCopiesDb', () => {
  const folder = () => shared.folder as RememberedFolder | null;
  return {
    loadRememberedFolder: async () => folder(),
    saveRememberedFolder: async (next: RememberedFolder, forget: boolean) => { shared.folder = next; if (forget) { shared.rows.clear(); shared.seen = new Map(); } },
    saveCopiedAt: async (pick: string, copiedAt: number) => { const now = folder(); return shared.folder = now?.on && now.pick === pick ? { ...now, copiedAt } : now; },
    loadCopiedProjects: async () => [...shared.rows.values()],
    saveCopiedProject: async (row: CopiedProject, pick: string) => { if (folder()?.pick !== pick) return false; shared.rows.set(row.projectId, row); return true; },
    loadSeenFiles: async () => new Map(shared.seen),
    saveSeenFiles: async (seen: Map<string, string>) => { shared.seen = seen; },
    loadDeviceId: async () => 'here',
  };
});
vi.mock('@/ui/projects/projectBackupDetails', () => ({ readProjectBackupExtras: async () => ({ details: {} }), saveRestoredProjectDetails: async () => ({}) }));
vi.mock('@/lib/library/projectDocuments', () => ({ loadProjectDocumentSnapshot: async (id: string) => id }));
vi.mock('@/lib/library/syncArchive', () => ({ snapshotToSyncArchive: (id: string) => new TextEncoder().encode(id) }));

const project = (name: string, updatedAt: number, more: Partial<LibraryProject> = {}): LibraryProject => ({
  id: 'p1', name, createdAt: 1, updatedAt, documents: [{ id: 'a', title: 'a', width: 4, height: 3, layerCount: 1, addedAt: 1, thumbnail: null, source: { kind: 'snapshot', tileDocumentId: 'tiles-a' } }], ...more,
} as unknown as LibraryProject);
function change(...projects: LibraryProject[]): void {
  const before = shared.library;
  shared.library = { ...before, projects };
  for (const listener of shared.listeners) listener(shared.library, before);
}
const channels = new Set<{ onmessage: (() => void) | null }>();

/** A window of its own: the module's state is new, what is shared stays. */
async function openWindow() {
  vi.resetModules();
  const store = await import('./safetyCopiesStore');
  await store.loadSafetyCopies();
  return store;
}

describe('safety copies in open windows', () => {
  let disk: Disk;
  const names = (folder: string) => [...disk.files].filter(([path]) => path.startsWith(`/${folder}/`) && path.includes('/Projects/'))
    .map(([, bytes]) => (JSON.parse(new TextDecoder().decode(bytes).split('\n')[1]!) as { manifest: { project: { name: string } } }).manifest.project.name);
  const pick = (name: string) => disk.directory().getDirectoryHandle(name, { create: true });

  beforeEach(() => {
    vi.useFakeTimers();
    disk = new Disk();
    Object.assign(shared, { library: { projects: [project('Mugs', 10)], hydrationStatus: 'ready' }, folder: null, rows: new Map(), seen: new Map() });
    shared.listeners.clear();
    channels.clear();
    let last = Promise.resolve<unknown>(undefined);
    vi.stubGlobal('navigator', { locks: { request: (_: string, __: unknown, work: () => Promise<unknown>) => { const next = last.then(work, work); last = next.catch(() => undefined); return next; } } });
    vi.stubGlobal('document', { addEventListener: () => undefined, visibilityState: 'visible' });
    vi.stubGlobal('BroadcastChannel', class {
      onmessage: (() => void) | null = null;
      constructor() { channels.add(this); }
      postMessage() { for (const other of channels) if (other !== this) other.onmessage?.(); }
    });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('follow Turn Off and a change of folder made in another one', async () => {
    const one = await openWindow();
    const two = await openWindow();
    await one.keepCopiesIn(await pick('F'));
    await vi.waitFor(() => expect(two.useSafetyCopies.getState().folder).toMatchObject({ on: true }));

    await two.turnOffSafetyCopies();
    change(project('Mugs 2', 11));
    await one.copyNow();
    expect(shared.folder).toMatchObject({ on: false });
    expect(one.useSafetyCopies.getState().folder).toMatchObject({ on: false });
    expect(names('F')).toEqual(['Mugs']);

    await two.keepCopiesIn(await pick('G'));
    change(project('Mugs 3', 12));
    await one.copyNow();
    expect(one.useSafetyCopies.getState().folder?.handle.name).toBe('G');
    expect(names('G')).toEqual(['Mugs 3']);
    expect(names('F')).toEqual(['Mugs']);
  });

  it('copy steady work every few minutes, and look at the folder again in quiet times', async () => {
    const one = await openWindow();
    await one.keepCopiesIn(await pick('F'));
    for (let step = 1; step <= 14; step += 1) {
      change(project(`Mugs ${step.toString()}`, 10 + step));
      await vi.advanceTimersByTimeAsync(10_000);
    }
    await vi.waitFor(() => expect(names('F')[0]).not.toBe('Mugs'));
    await vi.advanceTimersByTimeAsync(20_000);
    await vi.waitFor(() => expect(names('F')).toEqual(['Mugs 14']));
    // Someone empties the folder while nobody works.
    for (const path of [...disk.files.keys()]) if (path.includes('/Photos/')) disk.files.delete(path);
    await vi.advanceTimersByTimeAsync(11 * 60_000);
    await vi.waitFor(() => expect([...disk.files.keys()].some(path => path.includes('/Photos/'))).toBe(true));
  });

  it('list a project that was brought back as here, not as deleted', async () => {
    const one = await openWindow();
    const folder = await pick('F');
    await one.keepCopiesIn(folder);
    const [first] = (await one.findCopies(folder))!.copies;
    expect(first).toMatchObject({ state: 'here' });
    const inTrash = project('Mugs', 10, { deletedAt: 20 });
    change(inTrash);
    expect((await one.findCopies(folder))!.copies).toMatchObject([{ state: 'deleted' }]);
    // What Bring Back leaves behind, before and after the project got a copy of its own.
    const { copyId, writeId, ...row } = [...shared.rows.values()][0] as CopiedProject;
    shared.rows.set('p2', { ...row, projectId: 'p2', copyId: null, writeId: '', cameFrom: { copyId, writeId }, stamp: '' });
    change(inTrash, project('Mugs', 30, { id: 'p2' }));
    expect((await one.findCopies(folder))!.copies).toMatchObject([{ state: 'here' }]);
    await one.copyNow();
    expect((await one.findCopies(folder))!.copies).toMatchObject([{ state: 'here' }, { state: 'here' }]);
    // On a new computer only the later one of the two is offered.
    shared.rows.clear();
    change();
    expect((await one.findCopies(folder))!.copies.map(copy => copy.state).sort()).toEqual(['away', 'earlier']);
  });
});
