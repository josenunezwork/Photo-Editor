import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CopiedProject } from '@/lib/library/safetyCopies/copyProject';
import { Disk } from '@/lib/library/safetyCopies/safetyCopyDisk.fixture';
import type { LibraryProject } from '@/lib/library/types';
import type { RememberedFolder } from './safetyCopiesDb';

/** What all windows of one browser share: the Library and the device's memory of the folder. */
const shared = vi.hoisted(() => ({
  library: { projects: [] as unknown[], hydrationStatus: 'ready' },
  listeners: new Set<(state: unknown, before: unknown) => void>(),
  folder: null as unknown, rows: new Map<string, unknown>(), seen: new Map<string, string>(), details: {} as unknown,
}));
vi.mock('@/state/libraryStore', () => ({ useLibraryStore: {
  getState: () => shared.library, subscribe: (listener: (state: unknown, before: unknown) => void) => { shared.listeners.add(listener); },
} }));
const DAMAGED = 'damaged';
vi.mock('./safetyCopiesDb', () => {
  const folder = () => shared.folder as RememberedFolder | null;
  return {
    loadRememberedFolder: async () => folder(),
    saveRememberedFolder: async (next: RememberedFolder, forget: boolean) => { shared.folder = next; if (forget) { shared.rows.clear(); shared.seen = new Map(); } },
    saveCopiedAt: async (pick: string, copiedAt: number) => { const now = folder(); return shared.folder = now?.on && now.pick === pick ? { ...now, copiedAt } : now; },
    loadCopiedProjects: async () => [...shared.rows.values()].filter(row => row !== DAMAGED),
    loadCopyRecords: async () => ({ known: [...shared.rows.values()].filter(row => row !== DAMAGED), damaged: new Set([...shared.rows].flatMap(([id, row]) => row === DAMAGED ? [id] : [])) }),
    saveCopiedProject: async (row: CopiedProject, pick: string) => { if (folder()?.pick !== pick) return false; shared.rows.set(row.projectId, row); return true; },
    loadSeenFiles: async () => new Map(shared.seen),
    saveSeenFiles: async (seen: Map<string, string>) => { shared.seen = seen; },
    loadDeviceId: async () => 'here',
  };
});
vi.mock('@/ui/projects/projectBackupDetails', () => ({ readProjectBackupExtras: async () => ({ details: shared.details }), saveRestoredProjectDetails: async () => ({}) }));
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
const channels = new Set<{ onmessage: ((event: { data: unknown }) => void) | null }>();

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
    Object.assign(shared, { library: { projects: [project('Mugs', 10)], hydrationStatus: 'ready' }, folder: null, rows: new Map(), seen: new Map(), details: {} });
    shared.listeners.clear();
    channels.clear();
    let last = Promise.resolve<unknown>(undefined);
    vi.stubGlobal('navigator', { locks: { request: (_: string, __: unknown, work: () => Promise<unknown>) => { const next = last.then(work, work); last = next.catch(() => undefined); return next; } } });
    vi.stubGlobal('document', { addEventListener: () => undefined, visibilityState: 'visible' });
    vi.stubGlobal('BroadcastChannel', class {
      onmessage: ((event: { data: unknown }) => void) | null = null;
      constructor() { channels.add(this); }
      postMessage(data: unknown) { for (const other of channels) if (other !== this) other.onmessage?.({ data }); }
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

  it('copy the grid order in the next round, though the project itself did not change', async () => {
    const one = await openWindow();
    await one.keepCopiesIn(await pick('F'));
    shared.details = { view: { sort: 'title', size: 2, groupByProduct: false } };
    await one.copyNow();
    expect([...disk.files].some(([path, bytes]) => path.includes('/Projects/') && new TextDecoder().decode(bytes).includes('"sort":"title"'))).toBe(true);
  });

  it('answer while the drive does not', async () => {
    const one = await openWindow();
    const two = await openWindow();
    const folder = await pick('F');
    const other = await pick('G');
    await one.keepCopiesIn(folder);
    const { copies, folder: found } = (await two.findCopies(folder))!;
    const hang = async () => { disk.silent = true; change(project('Mugs 2', 11)); void one.copyNow(); await vi.advanceTimersByTimeAsync(100); };
    // Left alone, the line says so after a few seconds, and the lock is free again.
    await hang();
    await vi.advanceTimersByTimeAsync(9_000);
    expect(one.useSafetyCopies.getState().problem).toBe('silent');
    // Bring Back in another window does not wait for the round that hangs, and ends with the drive's silence.
    await hang();
    const back = two.bringBackCopies(folder, found, copies.flatMap(({ copy }) => copy ? [copy] : []), new AbortController().signal, () => undefined);
    await vi.advanceTimersByTimeAsync(9_000);
    expect(await back).toHaveLength(1);
    await hang();
    await one.turnOffSafetyCopies();
    expect(one.useSafetyCopies.getState().folder).toMatchObject({ on: false });
    disk.silent = false;
    await one.keepCopiesIn(other);
    expect(names('G')).toEqual(['Mugs 2']);
    expect(names('F')).toEqual(['Mugs']);
  });

  it('go on past a damaged entry, renew its copy in the same file, and say so', async () => {
    const one = await openWindow();
    change(project('Mugs', 10), project('Bowls', 10, { id: 'p2' }));
    await one.keepCopiesIn(await pick('F'));
    shared.rows.set('p1', DAMAGED);
    change(project('Mugs 2', 11), project('Bowls 2', 11, { id: 'p2' }));
    await one.copyNow();
    expect(one.useSafetyCopies.getState()).toMatchObject({ problem: null, renewed: ['Mugs 2'] });
    expect(names('F').sort()).toEqual(['Bowls 2', 'Mugs 2']);
    await one.copyNow();
    expect(one.useSafetyCopies.getState().renewed).toEqual(['Mugs 2']);
  });

  it('ask for the folder again when what is known of it is damaged, and go on in it', async () => {
    const before = await openWindow();
    const folder = await pick('F');
    await before.keepCopiesIn(folder);
    shared.folder = DAMAGED;
    const one = await openWindow();
    expect(one.useSafetyCopies.getState()).toMatchObject({ folder: null, folderLost: true });
    change(project('Mugs 2', 11));
    await one.keepCopiesIn(folder);
    expect(one.useSafetyCopies.getState()).toMatchObject({ folder: { on: true }, folderLost: false, problem: null });
    expect(names('F')).toEqual(['Mugs 2']);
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

  it('marks identical cameFrom copies from another computer as here and summarizes real diffs on changed ones', async () => {
    const one = await openWindow();
    const folder = await pick('F');
    const p1 = project('Mugs', 10, { id: 'p1', notes: 'Original notes' });
    const p2 = project('Bowls', 10, { id: 'p2', notes: 'Keep' });
    change(p1, p2);
    await one.keepCopiesIn(folder);

    // Another computer brings back both projects and copies them back: Bowls unchanged, Mugs edited in notes and rating.
    const { openSafetyCopyFolder } = await import('@/lib/library/safetyCopies/safetyCopyFolder');
    const { copyProject } = await import('@/lib/library/safetyCopies/copyProject');
    const safetyFolder = await openSafetyCopyFolder(folder, 'Read me');
    const row1 = shared.rows.get('p1') as CopiedProject;
    const row2 = shared.rows.get('p2') as CopiedProject;
    const otherDeps = {
      deviceId: 'other-mac', deviceName: 'Other Mac', seen: new Map<string, string>(), remember: async () => undefined,
      opens: async () => true, readSnapshot: async (id: string) => new TextEncoder().encode(id), details: {},
    };
    await copyProject(safetyFolder, { ...p2, id: 'p2-other', updatedAt: 20 }, {
      projectId: 'p2-other', copyId: null, writeId: '', cameFrom: { copyId: row2.copyId!, writeId: row2.writeId }, stamp: '', photos: {}, uncopied: [],
    }, 's2', otherDeps);
    const p1Changed = {
      ...p1, id: 'p1-other', updatedAt: 25, notes: 'Updated notes',
      documents: p1.documents.map(doc => ({ ...doc, rating: 5 })),
    };
    await copyProject(safetyFolder, p1Changed, {
      projectId: 'p1-other', copyId: null, writeId: '', cameFrom: { copyId: row1.copyId!, writeId: row1.writeId }, stamp: '', photos: {}, uncopied: [],
    }, 's1', otherDeps);

    const found = (await one.findCopies(folder))!.copies;
    const bowlsFromOther = found.find(entry => entry.copy?.deviceId === 'other-mac' && entry.copy.manifest.project.name === 'Bowls');
    const mugsFromOther = found.find(entry => entry.copy?.deviceId === 'other-mac' && entry.copy.manifest.project.name === 'Mugs');
    expect(bowlsFromOther?.state).toBe('here');
    expect(mugsFromOther?.state).toBe('here-other');
    expect(mugsFromOther?.copy && mugsFromOther.state === 'here-other' ? mugsFromOther.diffSummary : '').toBe('1 rating, notes');
    expect(mugsFromOther?.copy && mugsFromOther.state === 'here-other' ? mugsFromOther.fromComputer : '').toBe('Other Mac');
  });

  it('names unsaved open project photos in the copied line', async () => {
    const { copiedText } = await import('./safetyCopiesCopy');
    expect(copiedText('Backup Drive', Date.now(), [], 2)).toContain('2 photos have unsaved changes');
    expect(copiedText('Backup Drive', Date.now(), [], 1)).toContain('1 photo has unsaved changes');
  });
});
