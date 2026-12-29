/** Two computers and one stick: what each has on its own is there after every trip. */
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { beforeEach, expect, it, vi } from 'vitest';

import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { Disk } from '@/lib/library/safetyCopies/safetyCopyDisk.fixture';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

vi.mock('@/lib/export/encoderWorker', () => ({ encodeExactPngInWorker: async (buffer: { width: number; height: number; data: Uint8Array }) => encodeRgba8Png({ ...buffer, data: new Uint8Array(buffer.data) }) }));
vi.mock('@/lib/library/syncArchive', async original => {
  const actual = await original<typeof import('@/lib/library/syncArchive')>();
  return { ...actual, syncArchiveToSnapshot: (bytes: Uint8Array) => actual.syncArchiveToSnapshot(bytes, { decodePng: async data => decodeRgba8Png(data) }) };
});

/** A test's folder cannot be stored in a database as a browser's can, so its name is, and the folder is put back on reading. */
const plugged = vi.hoisted(() => ({ stick: null as FileSystemDirectoryHandle | null }));
vi.mock('./safetyCopiesDb', async original => {
  const actual = await original<typeof import('./safetyCopiesDb')>();
  const withStick = <T,>(folder: T): T => folder && typeof folder === 'object' ? { ...folder, handle: plugged.stick } : folder;
  return { ...actual,
    saveRememberedFolder: (folder: import('./safetyCopiesDb').RememberedFolder, forget?: boolean) => actual.saveRememberedFolder({ ...folder, handle: { kind: 'directory', name: 'stick' } as FileSystemDirectoryHandle }, forget),
    loadRememberedFolder: async () => withStick(await actual.loadRememberedFolder()), saveCopiedAt: async (pick: string, at: number) => withStick(await actual.saveCopiedAt(pick, at)) };
});

const KITS = 'gimpshop.brandKits.v1';
const LOGO = encodeRgba8Png({ width: 2, height: 2, data: new Uint8Array(16).fill(200) });
const picture = (seed: number) => ({ width: 4, height: 2, data: Uint8Array.from({ length: 32 }, (_, index) => index % 4 === 3 ? 255 : (seed + index) % 256) });

/** A browser of its own: its storage, and every module loaded anew. */
class Computer {
  private readonly idb = new IDBFactory();
  private stored: [string, string][] = [];
  async use<T>(work: (app: Awaited<ReturnType<typeof modules>>) => Promise<T>): Promise<T> {
    vi.stubGlobal('indexedDB', this.idb);
    localStorage.clear();
    for (const [key, value] of this.stored) localStorage.setItem(key, value);
    vi.resetModules();
    const app = await modules();
    await app.library.useLibraryStore.getState().hydrateLibrary();
    try { return await work(app); } finally {
      this.stored = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)!).map(key => [key, localStorage.getItem(key)!]);
    }
  }
}
async function modules() {
  return {
    copies: await import('./safetyCopiesStore'), library: await import('@/state/libraryStore'), documents: await import('@/lib/library/projectDocuments'), db: await import('./safetyCopiesDb'),
    pins: await import('@/lib/library/projectsHomePrefs'), recovery: await import('@/lib/platform/sessionRecovery'), logos: await import('@/lib/library/brandKitLogoStore'),
  };
}
type App = Awaited<ReturnType<typeof modules>>;

let disk: Disk;
let stick: FileSystemDirectoryHandle;
beforeEach(() => {
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  vi.stubGlobal('window', { localStorage, dispatchEvent: () => true, addEventListener: () => undefined, removeEventListener: () => undefined });
  vi.stubGlobal('StorageEvent', class {});
  let last: Promise<unknown> = Promise.resolve();
  vi.stubGlobal('navigator', { ...globalThis.navigator, locks: { request: (name: string, ...rest: unknown[]) => {
    const work = rest.at(-1) as (lock: unknown) => Promise<unknown>;
    if (name !== 'gimpshop-safety-copies') return Promise.resolve(work({ name }));
    const next = last.catch(() => undefined).then(() => work({ name }));
    last = next;
    return next;
  } } });
  disk = new Disk();
  stick = disk.directory();
  plugged.stick = stick;
});

async function photo({ documents }: App, id: string, seed: number): Promise<LibraryDocumentRef> {
  const buffer = picture(seed);
  const saved = await documents.saveProjectDocumentSnapshotDetailed({
    document: createDocument({ name: id, width: 4, height: 2, layers: [createRasterLayer({ id: 'base', name: 'Base', width: 4, height: 2 })] }), composite: buffer, readLayerPixels: () => buffer,
  });
  return { id, title: `${id}.png`, width: 4, height: 2, layerCount: 1, thumbnail: null, addedAt: seed, revisionAtAdd: 1, storageBytes: saved.estimatedBytes,
    source: { kind: 'snapshot', tileDocumentId: saved.tileDocumentId, ...(saved.fidelity ? { fidelity: saved.fidelity } : {}) } };
}
const live = ({ library }: App) => library.useLibraryStore.getState().projects.filter(project => project.deletedAt === undefined);
const kit = (more: object) => JSON.stringify({ schema: 'gimpshop-brand-kits-v1', revision: 1, kits: [{ schema: 'gimpshop-brand-kit-v1', id: 'bk-00000000', name: 'Clay House', createdAt: 1, updatedAt: 1, swatches: ['#111111'], ...more }] });
const kitHere = () => (JSON.parse(localStorage.getItem(KITS)!) as { kits: { name: string; swatches: string[]; fonts?: object; logo?: { id: string; width: number; height: number; bytes: number } }[] }).kits[0]!;

async function leave({ copies }: App) { await copies.keepCopiesIn(stick); await copies.copyNow(); expect(copies.useSafetyCopies.getState().problem).toBeNull(); }
async function arrive({ copies }: App) {
  const found = (await copies.findCopies(stick))!;
  const chosen = found.copies.flatMap(entry => entry.copy && ['away', 'half', 'newer'].includes(entry.state) ? [{ copy: entry.copy, updates: 'updates' in entry ? entry.updates : undefined }] : []);
  return { found, ...await copies.bringBackCopies(stick, found.folder, chosen, found.own, found.found, new AbortController().signal, () => undefined) };
}
async function firstHome(app: App) {
  const { useLibraryStore } = app.library;
  const project = await useLibraryStore.getState().createProject('Mugs');
  for (const [index, id] of ['one', 'two', 'three'].entries()) await useLibraryStore.getState().addDocumentToProject(project.id, await photo(app, id, index + 1));
  return project.id;
}

it('brings a project up to date where it is, with its pin and versions, and names nothing as deleted', async () => {
  const [home, away] = [new Computer(), new Computer()];
  const id = await home.use(async app => {
    const project = await firstHome(app);
    const { useLibraryStore } = app.library;
    const next = await photo(app, 'saved again', 9);
    await useLibraryStore.getState().pushDocumentVersion(project, 'one', { tileDocumentId: (next.source as { tileDocumentId: string }).tileDocumentId, estimatedBytes: 1, revision: 2 });
    app.pins.setProjectPinned(live(app)[0]!, true);
    await leave(app);
    return project;
  });
  await away.use(async app => {
    await arrive(app);
    const { useLibraryStore } = app.library;
    const [project] = live(app);
    expect(app.pins.projectIsPinned(app.pins.readProjectPins(), project!)).toBe(true);
    const [one, two] = project!.documents;
    await useLibraryStore.getState().setDocumentRating(project!.id, one!.id, 5);
    const edited = await photo(app, 'edited', 40);
    await useLibraryStore.getState().pushDocumentVersion(project!.id, two!.id, { tileDocumentId: (edited.source as { tileDocumentId: string }).tileDocumentId, estimatedBytes: 1, revision: 2 });
    await leave(app);
  });
  await home.use(async app => {
    const { projects } = await arrive(app);
    expect(projects).toMatchObject([{ updated: { name: 'Mugs', onlyHere: [] }, beside: false }]);
    const all = app.library.useLibraryStore.getState().projects;
    expect(all.map(project => [project.id, project.deletedAt])).toEqual([[id, undefined]]);
    const [one, two, three] = all[0]!.documents;
    expect([one, two, three].map(ref => ref!.id)).toEqual(['one', 'two', 'three']);
    expect(one).toMatchObject({ rating: 5 });
    expect([one, two, three].map(ref => ref!.versions?.length ?? 0)).toEqual([1, 1, 0]);
    const pixels = async (tiles: string) => [...(await app.documents.loadProjectDocumentSnapshot(tiles, Infinity))!.composite.data];
    expect(await pixels((two!.source as { tileDocumentId: string }).tileDocumentId)).toEqual([...picture(40).data]);
    expect(await pixels(two!.versions![0]!.tileDocumentId)).toEqual([...picture(2).data]);
    expect(app.pins.projectIsPinned(app.pins.readProjectPins(), all[0]!)).toBe(true);
    await leave(app);
    expect((await app.copies.findCopies(stick))!.copies.map(entry => entry.state)).toEqual(['here', 'here']);
  });
});

it('goes on in the half that a crash left, and keeps what the person did there', async () => {
  const [home, away] = [new Computer(), new Computer()];
  await home.use(async app => { await firstHome(app); await leave(app); });
  await away.use(async app => {
    const found = (await app.copies.findCopies(stick))!;
    const { copy } = found.copies[0] as { copy: import('@/lib/library/safetyCopies/safetyCopyFolder').SafetyCopy };
    const stop = new AbortController();
    const { useLibraryStore } = app.library;
    // The drive goes away in the middle of the second photo, and nothing of the app runs after it.
    const { bringBackProject } = await import('./bringBackProject');
    void bringBackProject(found.folder, copy, done => { if (done === 1) disk.silent = true; }, stop.signal).catch(() => undefined);
    await vi.waitFor(() => expect(live(app)[0]?.documents).toHaveLength(1));
    const half = live(app)[0]!;
    await useLibraryStore.getState().setDocumentRating(half.id, half.documents[0]!.id, 4);
    await useLibraryStore.getState().renameProject(half.id, 'Mugs for Anna');
  });
  disk.silent = false;
  await away.use(async app => {
    const { projects } = await arrive(app);
    expect(projects).toMatchObject([{ wentOn: 'Mugs for Anna' }]);
    expect(app.library.useLibraryStore.getState().projects.map(({ name, deletedAt, documents }) => [name, deletedAt, documents.map(ref => ref.title), documents[0]!.rating]))
      .toEqual([['Mugs for Anna', undefined, ['one.png', 'two.png', 'three.png'], 4]]);
    expect(await app.db.loadStarted()).toEqual({});
  });
});

it('keeps both changes to a kit, brings a logo that was damaged at first, and leaves unsaved edits in their project', async () => {
  const [home, away] = [new Computer(), new Computer()];
  await home.use(async app => {
    const project = await firstHome(app);
    const saved = await app.logos.createBrandKitLogoStore().save(LOGO);
    expect(saved.status).toBe('saved');
    localStorage.setItem(KITS, kit({ logo: (saved as { ref: object }).ref }));
    await app.recovery.saveRecoverySession(new Uint8Array([1, 2, 3]), { name: 'one', width: 4, height: 2, layerCount: 1, savedAt: 50,
      projectLink: { projectId: project, refId: 'one', head: { tileDocumentId: (live(app)[0]!.documents[0]!.source as { tileDocumentId: string }).tileDocumentId, revisionAtAdd: 1 } } }, 'tab');
    await leave(app);
  });
  const png = [...disk.files.keys()].find(name => name.endsWith('.png'))!;
  const whole = disk.files.get(png)!;
  disk.files.set(png, whole.map(byte => byte ^ 1));
  await away.use(async app => {
    const { own } = await arrive(app);
    expect(own!.stayed.join()).toContain('The logo of Clay House');
    const [project] = live(app);
    const read = await app.recovery.readRecoveryInventory();
    expect(read).toMatchObject({ sessions: [{ projectLink: { projectId: project!.id, refId: project!.documents[0]!.id, head: { tileDocumentId: (project!.documents[0]!.source as { tileDocumentId: string }).tileDocumentId } } }] });
    disk.files.set(png, whole);
    await arrive(app);
    expect(await app.logos.createBrandKitLogoStore().read(kitHere().logo!)).toEqual(new Uint8Array(LOGO));
    localStorage.setItem(KITS, kit({ ...kitHere(), swatches: ['#111111', '#222222'], fonts: { heading: 'Georgia' }, updatedAt: 5 }));
  });
  await home.use(async app => { localStorage.setItem(KITS, kit({ ...kitHere(), name: 'Clay House Ltd', updatedAt: 9 })); await leave(app); });
  await away.use(async app => {
    const { found, own } = await arrive(app);
    expect(found.ownUpdates.join()).toContain('Clay House Ltd (name)');
    expect(own!.updated).toEqual(found.ownUpdates);
    expect(kitHere()).toMatchObject({ name: 'Clay House Ltd', swatches: ['#111111', '#222222'], fonts: { heading: 'Georgia' } });
    await leave(app);
  });
  await home.use(async app => {
    await arrive(app);
    expect(kitHere()).toMatchObject({ name: 'Clay House Ltd', swatches: ['#111111', '#222222'], fonts: { heading: 'Georgia' } });
  });
});
