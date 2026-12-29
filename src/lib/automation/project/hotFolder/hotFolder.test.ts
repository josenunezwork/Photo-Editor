import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { DesktopErrorCode, DesktopFolderEntry, DesktopReply } from '@/lib/platform/host/desktopBridgeContract';
import {
  type HotFolderAddResult,
  type HotFolderConfig,
  type HotFolderDeps,
  type HotFolderRunResult,
} from './hotFolder';
import {
  HOT_FOLDER_BATCH,
  HOT_FOLDER_DEFAULT_OUTPUT,
  HOT_FOLDER_WRITTEN_FLUSH_MS,
  hotFolderOutputName,
  isHotFolderCandidate,
  createHotFolder,
  readSavedHotFolder,
  saveHotFolder,
} from './hotFolderRun';
import { hotFolderOwnLedgerFile, parseHotFolderLedger } from './hotFolderLedger';
import { HOT_FOLDER_LEDGER_FILE } from './hotFolderLedgerFile';

const GRANT = '0123456789abcdef0123456789abcdef';
const OUT = HOT_FOLDER_DEFAULT_OUTPUT;
const LEDGER = `${OUT}/${HOT_FOLDER_LEDGER_FILE}`;
const CONFIG: HotFolderConfig = { grantId: GRANT, grantName: 'Drop', projectId: 'p1', methodId: 'm1', outputSubfolder: OUT };
const ok = <T,>(value: T): DesktopReply<T> => ({ ok: true, value });
const fail = (code: DesktopErrorCode) => ({ ok: false as const, code });
const isIngestable = (name: string) => /\.(jpe?g|png)$/iu.test(name);

/** An in-memory granted folder with the desktop section's write rules: exclusive unless `replace`, no folder creation. */
class FakeFolder {
  files = new Map<string, { bytes: Uint8Array; modified: number }>();
  dirs = new Set<string>([OUT]);
  listeners = new Set<(change: { grantId: string; paths: readonly string[] }) => void>();
  gone = false;
  extraEntries = 0;
  reads: string[] = [];
  writes: { path: string; replace: boolean }[] = [];
  watching = false;

  put(path: string, text: string, modified = 1) { this.files.set(path, { bytes: new TextEncoder().encode(text), modified }); }
  emit(paths: string[]) { for (const listener of this.listeners) listener({ grantId: GRANT, paths }); }

  section: HotFolderDeps['folders'] = {
    entries: async ({ maxFiles, exclude }) => {
      if (this.gone) return fail('gone');
      // Like the desktop shell: the excluded folder is listed as itself, its contents are not.
      const excluded = (path: string) => exclude !== undefined && path.startsWith(`${exclude}/`);
      const entries: DesktopFolderEntry[] = [];
      for (const path of this.dirs) {
        if (excluded(path)) continue;
        entries.push({ path, kind: 'folder', size: 0, modified: 0 });
        if (entries.length >= maxFiles) return ok(entries);
      }
      for (const [path, file] of this.files) {
        if (excluded(path)) continue;
        entries.push({ path, kind: 'file', size: file.bytes.byteLength, modified: file.modified });
        if (entries.length >= maxFiles) return ok(entries);
      }
      for (let i = 0; i < this.extraEntries; i += 1) {
        const path = `x/${i}.txt`;
        if (excluded(path)) continue;
        entries.push({ path, kind: 'file', size: 1, modified: 1 });
        if (entries.length >= maxFiles) return ok(entries);
      }
      return ok(entries);
    },
    read: async ({ path }) => {
      if (this.gone) return fail('gone');
      if (!path.startsWith(LEDGER.replace('.json', ''))) this.reads.push(path);
      const file = this.files.get(path);
      return file ? ok(file.bytes) : fail('not-found');
    },
    write: async ({ path, bytes, replace }) => {
      if (this.gone) return fail('gone');
      const parent = path.slice(0, path.lastIndexOf('/'));
      if (parent && !this.dirs.has(parent)) return fail('not-found');
      if (this.files.has(path) && replace !== true) return fail('exists');
      this.writes.push({ path, replace: replace === true });
      this.files.set(path, { bytes, modified: 99 });
      // The real watcher reports our own writes too.
      this.emit([path]);
      return ok(null);
    },
    watch: async () => { this.watching = true; return ok(null); },
    unwatch: async () => { this.watching = false; return ok(null); },
    onChanged: (listener) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; },
  };
}

function harness(folder = new FakeFolder(), opts: { run?: () => HotFolderRunResult; add?: (file: File) => HotFolderAddResult; extra?: Partial<HotFolderDeps> } = {}) {
  const timers: (() => void)[] = [];
  const added: string[] = [];
  const runs: string[][] = [];
  const heads = new Map<string, string | null>();
  let ids = 0;
  const deps: HotFolderDeps = {
    folders: folder.section,
    isIngestable,
    projectDeleted: () => false,
    isOriginal: async () => false,
    projectCreatedAt: 1,
    earlierHeads: () => [],
    newVersionAt: () => null,
    addPhoto: async (file) => {
      if (opts.add) return opts.add(file);
      added.push(file.name);
      const documentId = `doc${++ids}`;
      heads.set(documentId, 'h0');
      return { kind: 'added', documentId, head: 'h0' };
    },
    runLook: async (documentIds) => { runs.push([...documentIds]); return opts.run?.() ?? 'started'; },
    photoHead: (id) => heads.get(id) ?? null,
    // Here a photo changes only by a Keep, unless a test says otherwise.
    keptPhotos: async (documentIds) => new Set(documentIds),
    exportPhoto: async (id) => new File([`result-${id}`], 'out.png'),
    now: () => 1000,
    schedule: (run) => { timers.push(run); return () => { const i = timers.indexOf(run); if (i >= 0) timers.splice(i, 1); }; },
    ...opts.extra,
  };
  const hot = createHotFolder(CONFIG, deps);
  /** Fires every scheduled pass once, as if the debounce elapsed. */
  const tick = async () => {
    const due = timers.splice(0);
    for (const run of due) run();
    await hot.idle();
  };
  return { folder, hot, deps, added, runs, heads, tick, timers };
}

describe('a deleted project', () => {
  const trash = (extra: Partial<HotFolderDeps> = {}) => {
    const state = { deleted: false };
    const h = harness(undefined, { extra: { projectDeleted: () => state.deleted, ...extra } });
    h.folder.put('a.jpg', 'aaa');
    return { ...h, state };
  };
  const stopped = { kind: 'paused', reason: 'project-deleted' };

  it('reads, adds and writes nothing, and only a Resume after the restore starts it again', async () => {
    const h = trash();
    await h.hot.start();
    h.state.deleted = true;
    await h.tick();
    expect(h.hot.status()).toMatchObject(stopped);
    expect(h.folder.watching).toBe(false);
    h.state.deleted = false;
    h.folder.emit(['a.jpg']);
    h.hot.recheck();
    await h.hot.collectKept();
    await h.tick();
    expect(h.hot.status()).toMatchObject(stopped);
    expect([h.folder.reads, h.added, h.runs, h.folder.writes]).toEqual([[], [], [], []]);
    await h.hot.start();
    await h.tick();
    expect(h.runs).toEqual([['doc1']]);
  });

  it('does not start, not even by Resume', async () => {
    const h = trash();
    h.state.deleted = true;
    await h.hot.start();
    expect(h.hot.status()).toMatchObject(stopped);
    expect(h.folder.watching).toBe(false);
    expect(h.timers).toEqual([]);
  });

  it('a photo refused because the project was deleted is new again after a Resume, not failed', async () => {
    let refuse = true;
    const h = trash({ addPhoto: async () => {
      if (!refuse) return { kind: 'added', documentId: 'doc1', head: 'h0' };
      h.state.deleted = true;
      return { kind: 'failed' };
    } });
    h.heads.set('doc1', 'h0');
    await h.hot.start();
    await h.tick();
    expect(h.hot.status()).toMatchObject({ ...stopped, failed: 0 });
    expect(h.folder.writes).toEqual([]);
    h.state.deleted = false;
    refuse = false;
    await h.hot.start();
    await h.tick();
    expect(h.runs).toEqual([['doc1']]);
  });

  it('starts no run and writes no record when it is deleted after its photos were added', async () => {
    const h = trash({ addPhoto: async () => { h.state.deleted = true; return { kind: 'added', documentId: 'doc1', head: 'h0' }; } });
    await h.hot.start();
    await h.tick();
    expect(h.runs).toEqual([]);
    expect(h.folder.writes).toEqual([]);
  });

  it('tells a run still reading photos to stop, and a restore meanwhile does not let it go on', async () => {
    const seen: boolean[] = [];
    const h = trash({ runLook: async (_ids, watching) => {
      seen.push(watching());
      h.state.deleted = true;
      seen.push(watching());
      h.state.deleted = false;
      seen.push(watching());
      return 'not-turned-on';
    } });
    await h.hot.start();
    await h.tick();
    expect(seen).toEqual([true, false, false]);
    expect(h.hot.status()).toMatchObject(stopped);
  });

  it('writes no kept result, also when it is deleted while the result is exported; a Resume writes it', async () => {
    const h = trash({ exportPhoto: async () => { if (!restored) h.state.deleted = true; return new File(['r'], 'out.png'); } });
    let restored = false;
    await h.hot.start();
    await h.tick();
    const before = h.folder.writes.length;
    h.heads.set('doc1', 'kept');
    await h.hot.collectKept();
    expect(h.folder.writes).toHaveLength(before);
    expect(h.hot.status()).toMatchObject(stopped);
    h.state.deleted = false;
    restored = true;
    await h.hot.start();
    expect(h.folder.files.has(`${OUT}/a.png`)).toBe(true);
  });
});

describe('hot folder', () => {
  it('adds and runs a new photo once, after two listings agree on it', async () => {
    const h = harness();
    h.folder.put('a.jpg', 'aaa');
    await h.hot.start();
    expect(h.added).toEqual([]);
    await h.tick();
    expect(h.added).toEqual(['a.jpg']);
    expect(h.runs).toEqual([['doc1']]);
    h.folder.emit(['a.jpg']);
    await h.tick();
    await h.tick();
    expect(h.added).toEqual(['a.jpg']);
    expect(h.runs).toEqual([['doc1']]);
    const ledger = parseHotFolderLedger(h.folder.files.get(LEDGER)!.bytes);
    expect(ledger.entries['a.jpg']).toMatchObject({ state: 'queued', documentId: 'doc1', submitted: true });
  });

  it('does not read a file still growing', async () => {
    const h = harness();
    h.folder.put('a.jpg', 'a');
    await h.hot.start();
    h.folder.put('a.jpg', 'aa', 2);
    await h.tick();
    expect(h.folder.reads).toEqual([]);
    await h.tick();
    expect(h.folder.reads).toEqual(['a.jpg']);
  });

  it('a restart with the saved ledger runs nothing again', async () => {
    const folder = new FakeFolder();
    folder.put('a.jpg', 'aaa');
    const first = harness(folder);
    await first.hot.start();
    await first.tick();
    expect(first.runs).toHaveLength(1);
    await first.hot.pause();
    const second = harness(folder);
    await second.hot.start();
    await second.tick();
    await second.tick();
    expect(second.added).toEqual([]);
    expect(second.runs).toEqual([]);
  });

  it('a changed file (new size) is new again', async () => {
    const h = harness();
    h.folder.put('a.jpg', 'aaa');
    await h.hot.start();
    await h.tick();
    h.folder.put('a.jpg', 'aaaa', 5);
    h.folder.emit(['a.jpg']);
    await h.tick();
    await h.tick();
    expect(h.added).toEqual(['a.jpg', 'a.jpg']);
    expect(h.runs).toEqual([['doc1'], ['doc2']]);
  });

  it('ignores the output subfolder and the ledger, so its own writes never feed back', async () => {
    expect(isHotFolderCandidate(`${OUT}/a.png`, OUT, isIngestable)).toBe(false);
    expect(isHotFolderCandidate(`${OUT}/deep/a.png`, OUT, isIngestable)).toBe(false);
    expect(isHotFolderCandidate(HOT_FOLDER_LEDGER_FILE, OUT, () => true)).toBe(false);
    expect(isHotFolderCandidate('.hidden.jpg', OUT, isIngestable)).toBe(false);
    expect(isHotFolderCandidate('shoots/a.jpg', OUT, isIngestable)).toBe(true);
    expect(isHotFolderCandidate(`${OUT} old/a.jpg`, OUT, isIngestable)).toBe(true);

    const h = harness();
    h.folder.put('a.jpg', 'aaa');
    await h.hot.start();
    await h.tick();
    h.heads.set('doc1', 'kept');
    await h.hot.collectKept();
    expect(h.folder.files.has(`${OUT}/a.png`)).toBe(true);
    // The write fired a change inside the output subfolder: no pass is scheduled, nothing is added.
    expect(h.timers).toHaveLength(0);
    await h.tick();
    await h.tick();
    expect(h.added).toEqual(['a.jpg']);
    expect(h.runs).toEqual([['doc1']]);
  });

  it('writes a kept result once, exclusively, and never over a file it did not write', async () => {
    const h = harness();
    h.folder.put('a.jpg', 'aaa');
    h.folder.put(`${OUT}/a.png`, 'someone else');
    await h.hot.start();
    await h.tick();
    await h.hot.collectKept();
    expect(h.folder.writes.filter(w => !w.path.endsWith(HOT_FOLDER_LEDGER_FILE))).toEqual([]);
    h.heads.set('doc1', 'kept');
    await h.hot.collectKept();
    expect(new TextDecoder().decode(h.folder.files.get(`${OUT}/a.png`)!.bytes)).toBe('someone else');
    expect(new TextDecoder().decode(h.folder.files.get(`${OUT}/a (2).png`)!.bytes)).toBe('result-doc1');
    expect(h.folder.writes.find(w => w.path === `${OUT}/a (2).png`)).toEqual({ path: `${OUT}/a (2).png`, replace: false });
    const ledger = parseHotFolderLedger(h.folder.files.get(LEDGER)!.bytes);
    expect(ledger.entries['a.jpg']).toMatchObject({ state: 'done', output: `${OUT}/a (2).png` });
    expect(h.hot.status()).toMatchObject({ kind: 'watching', done: 1, queued: 0 });
  });

  it('a changed original replaces only its own earlier output', async () => {
    const h = harness();
    h.folder.put('a.jpg', 'aaa');
    await h.hot.start();
    await h.tick();
    h.heads.set('doc1', 'kept');
    await h.hot.collectKept();
    h.folder.put('a.jpg', 'bbbb', 7);
    h.folder.emit(['a.jpg']);
    await h.tick();
    await h.tick();
    h.heads.set('doc2', 'kept');
    await h.hot.collectKept();
    expect(h.folder.writes.filter(w => w.path === `${OUT}/a.png`)).toEqual([{ path: `${OUT}/a.png`, replace: false }, { path: `${OUT}/a.png`, replace: true }]);
    expect(new TextDecoder().decode(h.folder.files.get(`${OUT}/a.png`)!.bytes)).toBe('result-doc2');
  });

  it.each([
    ['the person changed it', {}, (folder: FakeFolder) => { folder.put(`${OUT}/a.png`, 'my own work'); }],
    ['a project uses it as its original', { isOriginal: async () => true }, () => {}],
    ['a version before this one wrote it', {}, (folder: FakeFolder) => {
      const saved = folder.files.get(LEDGER)!;
      folder.files.set(LEDGER, { ...saved, bytes: new TextEncoder().encode(new TextDecoder().decode(saved.bytes).replace(/,"outputSha256":"[0-9a-f]+"/u, '')) });
    }],
  ] as const)('leaves its earlier output alone when %s, and writes beside it', async (_why, extra, change) => {
    const first = harness();
    first.folder.put('a.jpg', 'aaa');
    await first.hot.start();
    await first.tick();
    first.heads.set('doc1', 'kept');
    await first.hot.collectKept();
    await first.hot.pause();
    change(first.folder);
    const before = first.folder.files.get(`${OUT}/a.png`)!.bytes;
    first.folder.put('a.jpg', 'bbbb', 7);
    const next = harness(first.folder, { extra: { exportPhoto: async () => new File(['another result'], 'out.png'), ...extra } });
    await next.hot.start();
    await next.tick();
    await next.tick();
    next.heads.set('doc1', 'kept again');
    await next.hot.collectKept();
    expect(next.folder.files.get(`${OUT}/a.png`)!.bytes).toEqual(before);
    expect(new TextDecoder().decode(next.folder.files.get(`${OUT}/a (2).png`)!.bytes)).toBe('another result');
  });

  it('counts a kept result it could not save until it is saved', async () => {
    const h = harness();
    h.folder.put('a.jpg', 'aaa');
    await h.hot.start();
    await h.tick();
    const write = h.deps.folders.write;
    let full = true;
    vi.spyOn(h.deps.folders, 'write').mockImplementation(async request => (full && request.path.endsWith('.png') ? { ok: false, code: 'failed' } : write(request)));
    h.heads.set('doc1', 'kept');
    for (let tries = 0; tries < 2; tries += 1) {
      await h.hot.collectKept();
      expect(h.hot.status()).toMatchObject({ kind: 'watching', queued: 1, unsaved: 1 });
    }
    full = false;
    await h.hot.collectKept();
    expect(h.hot.status()).toMatchObject({ queued: 0, done: 1 });
    expect(h.hot.status()).not.toHaveProperty('unsaved');
    expect([...h.folder.files.keys()].filter(path => path.endsWith('.png'))).toEqual([`${OUT}/a.png`]);
  });

  describe('two projects on one folder', () => {
    /** A project keeps its photos while the app is closed; `open` is the app started again. */
    function project(folder: FakeFolder, projectId: string) {
      const heads = new Map<string, string>();
      const runs: string[][] = [];
      return { heads, runs, open: async () => {
        const timers: (() => void)[] = [];
        const hot = createHotFolder({ ...CONFIG, projectId }, { ...harness(folder).deps,
          addPhoto: async () => { const documentId = `${projectId}-${heads.size + 1}`; heads.set(documentId, 'h0'); return { kind: 'added', documentId, head: 'h0' }; },
          runLook: async (ids) => { runs.push([...ids]); return 'started'; },
          photoHead: id => heads.get(id) ?? null,
          // The same photo with the same look: both projects make the same bytes.
          exportPhoto: async id => new File([heads.get(id)!], 'out.png'),
          schedule: (run) => { timers.push(run); return () => { timers.splice(0); }; },
        });
        await hot.start();
        const tick = async () => { for (const run of timers.splice(0)) run(); await hot.idle(); };
        await tick();
        return { hot, tick };
      } };
    }

    it('gives the next project all photos and leaves the first one\'s record alone, also one from before records had a name', async () => {
      for (const version of [2, 1]) {
        const folder = new FakeFolder();
        folder.put('a.jpg', 'aaa');
        const one = project(folder, 'p1');
        await (await one.open()).hot.pause();
        if (version === 1) folder.put(LEDGER, JSON.stringify({ version, entries: ledgerOf(folder).entries }));
        const before = folder.files.get(LEDGER)!.bytes;
        const two = project(folder, 'p2');
        const opened = await two.open();
        expect(opened.hot.status()).toMatchObject({ kind: 'watching', queued: 1, removed: 0 });
        expect(folder.files.get(LEDGER)!.bytes).toEqual(before);
        await opened.hot.pause();
        const again = await one.open();
        expect(again.hot.status()).toMatchObject({ queued: 1, removed: 0 });
        expect([one.heads.size, one.runs.length, two.heads.size, two.runs.length]).toEqual([1, 1, 1, 1]);
      }
    });

    it('keeps both records when both watch at once, so a restart adds, runs and writes nothing twice', async () => {
      const folder = new FakeFolder();
      const one = project(folder, 'p1');
      const two = project(folder, 'p2');
      const first = [await one.open(), await two.open()];
      folder.put('a.jpg', 'aaa');
      folder.emit(['a.jpg']);
      for (let passes = 0; passes < 2; passes += 1) for (const { tick } of first) await tick();
      for (const [index, { heads }] of [one, two].entries()) {
        for (const id of heads.keys()) heads.set(id, 'kept');
        await first[index]!.hot.collectKept();
        await first[index]!.hot.pause();
      }
      const written = folder.writes.filter(write => write.path.endsWith('.png')).length;
      const reopened = [await one.open(), await two.open()] as const;
      for (const next of reopened) {
        await next.hot.collectKept();
        expect(next.hot.status()).toMatchObject({ done: 1, queued: 0, removed: 0 });
      }
      expect([one.heads.size, one.runs.length, two.heads.size, two.runs.length]).toEqual([1, 1, 1, 1]);
      expect(folder.writes.filter(write => write.path.endsWith('.png'))).toHaveLength(written);
      const texts = () => ['a.png', 'a (2).png'].map(name => new TextDecoder().decode(folder.files.get(`${OUT}/${name}`)?.bytes));
      expect(texts()).toEqual(['kept', 'kept']);
      // Each has a file of its own: one project's next Keep leaves the other's result as it is.
      one.heads.set('p1-1', 'kept again');
      await reopened[0].hot.collectKept();
      expect(texts()).toEqual(['kept again', 'kept']);
      expect([...folder.files.keys()].filter(path => path.endsWith('.png'))).toHaveLength(2);
    });

    /** Both projects have the same photos with the same look, kept and not saved yet. */
    async function bothKept(count: number) {
      const folder = new FakeFolder();
      const both = [project(folder, 'p1'), project(folder, 'p2')] as const;
      const opened = [await both[0].open(), await both[1].open()] as const;
      const names = Array.from({ length: count }, (_, n) => `${n}.jpg`);
      names.forEach((name) => { folder.put(name, name); });
      folder.emit(names);
      for (let passes = 0; passes < 3; passes += 1) for (const { tick } of opened) await tick();
      for (const { heads } of both) for (const id of heads.keys()) heads.set(id, 'kept');
      return { folder, both, opened, results: () => [...folder.files].flatMap(([path, { bytes }]) => (path.endsWith('.png') ? [new TextDecoder().decode(bytes)] : [])) };
    }

    it('gives each its own file when both save at the same moment, as after a full disk', async () => {
      const { folder, both, opened, results } = await bothKept(8);
      // The slower record leaves the moment between a result and its record open, as a real disk does.
      const write = folder.section.write;
      vi.spyOn(folder.section, 'write').mockImplementation(async (request) => {
        if (request.path.endsWith('.json')) for (let n = 0; n < 30; n += 1) await new Promise((next) => { setImmediate(next); });
        return write(request);
      });
      await Promise.all(opened.map(({ hot }) => hot.collectKept()));
      expect(results()).toHaveLength(16);
      for (const id of both[0].heads.keys()) both[0].heads.set(id, 'kept again');
      await opened[0].hot.collectKept();
      expect(results().filter(text => text === 'kept')).toHaveLength(8);
    });

    it('gives each its own file when the disk had room for the first one\'s result and not for its record', async () => {
      const { folder, both, opened, results } = await bothKept(1);
      const write = folder.section.write;
      const full = vi.spyOn(folder.section, 'write').mockImplementation(async request => (request.path.endsWith('.json') ? fail('failed') : write(request)));
      await opened[0].hot.collectKept();
      expect(opened[0].hot.status()).toMatchObject({ kind: 'paused' });
      full.mockRestore();
      await opened[1].hot.collectKept();
      expect(results()).toEqual(['kept', 'kept']);
      both[0].heads.set('p1-1', 'kept again');
      await opened[0].hot.start();
      await opened[0].hot.collectKept();
      expect(results().sort()).toEqual(['kept', 'kept again']);
    });
  });

  describe('a photo kept again after its file was written', () => {
    const versions: string[] = [];
    const exported = (heads: Map<string, string | null>): Partial<HotFolderDeps> => ({
      exportPhoto: async id => new File([`${heads.get(id)}`], 'out.png'),
      earlierHeads: () => versions,
    });
    async function keptOnce() {
      versions.splice(0, Infinity, 'h0');
      const heads = new Map<string, string | null>();
      const h = harness(undefined, { extra: { ...exported(heads), photoHead: id => heads.get(id) ?? null, addPhoto: async () => { heads.set('doc1', 'h0'); return { kind: 'added', documentId: 'doc1', head: 'h0' }; } } });
      h.folder.put('a.jpg', 'aaa');
      await h.hot.start();
      await h.tick();
      heads.set('doc1', 'first');
      await h.hot.collectKept();
      return { ...h, heads };
    }
    const saved = (folder: FakeFolder, name = 'a.png') => { const file = folder.files.get(`${OUT}/${name}`); return file && new TextDecoder().decode(file.bytes); };

    it('writes the new version over its own file; Undo writes nothing, also after a restart', async () => {
      const h = await keptOnce();
      versions.push('first', 'never seen');
      h.heads.set('doc1', 'second');
      await h.hot.collectKept();
      expect(saved(h.folder)).toBe('second');
      const next = harness(h.folder, { extra: { ...exported(h.heads), photoHead: id => h.heads.get(id) ?? null } });
      await h.hot.pause();
      for (const undone of ['first', 'never seen', 'h0']) {
        h.heads.set('doc1', undone);
        await next.hot.start();
        await next.hot.collectKept();
        expect(saved(h.folder)).toBe('second');
      }
      h.heads.set('doc1', 'third');
      await next.hot.collectKept();
      expect(saved(h.folder)).toBe('third');
      expect(saved(h.folder, 'a (2).png')).toBeUndefined();
    });

    it('never writes over the file once somebody changed it: the new version goes beside it', async () => {
      const h = await keptOnce();
      h.folder.put(`${OUT}/a.png`, 'by hand');
      h.heads.set('doc1', 'second');
      await h.hot.collectKept();
      expect([saved(h.folder), saved(h.folder, 'a (2).png')]).toEqual(['by hand', 'second']);
    });

    it('leaves files from before versions were recorded alone until the next Keep', async () => {
      const h = await keptOnce();
      await h.hot.pause();
      const stored = h.folder.files.get(LEDGER)!;
      const old = new TextDecoder().decode(stored.bytes).replace(/,"keptHead":"first","earlierHeads":\["h0"\]/u, '');
      expect(old).not.toContain('keptHead');
      h.folder.files.set(LEDGER, { ...stored, bytes: new TextEncoder().encode(old) });
      h.folder.files.delete(`${OUT}/a.png`);
      h.heads.set('doc1', 'changed before the update');
      const next = harness(h.folder, { extra: { ...exported(h.heads), photoHead: id => h.heads.get(id) ?? null } });
      await next.hot.start();
      await next.hot.collectKept();
      expect(saved(h.folder)).toBeUndefined();
      h.heads.set('doc1', 'second');
      await next.hot.collectKept();
      expect(saved(h.folder)).toBe('second');
    });

    it('saves a photo kept again between the update and the first Resume, and no undone or restored one', async () => {
      // The record's times are 1000. Undo takes the newer version away again; the photo as it was added is no Keep.
      for (const [head, newVersionAt, file] of [['second', 1001, 'second'], ['undone', 999, 'first'], ['h0', 1001, 'first']] as const) {
        const h = await keptOnce();
        await h.hot.pause();
        const stored = h.folder.files.get(LEDGER)!;
        const old = new TextDecoder().decode(stored.bytes).replace(/,"keptHead":"first","earlierHeads":\["h0"\]/u, '');
        expect(old).not.toContain('keptHead');
        h.folder.files.set(LEDGER, { ...stored, bytes: new TextEncoder().encode(old) });
        h.heads.set('doc1', head);
        const next = harness(h.folder, { extra: { ...exported(h.heads), photoHead: id => h.heads.get(id) ?? null, newVersionAt: () => newVersionAt } });
        await next.hot.start();
        await next.hot.collectKept();
        expect(saved(h.folder)).toBe(file);
        expect(saved(h.folder, 'a (2).png')).toBeUndefined();
      }
    });
  });

  it('pause stops watching and keeps the ledger; resume carries on', async () => {
    const h = harness();
    h.folder.put('a.jpg', 'aaa');
    await h.hot.start();
    await h.tick();
    await h.hot.pause();
    expect(h.folder.watching).toBe(false);
    expect(h.hot.status()).toMatchObject({ kind: 'paused', reason: 'person', queued: 1 });
    h.folder.put('b.jpg', 'bbb');
    h.folder.emit(['b.jpg']);
    expect(h.timers).toHaveLength(0);
    await h.hot.start();
    await h.tick();
    expect(h.added).toEqual(['a.jpg', 'b.jpg']);
    expect(h.runs).toEqual([['doc1'], ['doc2']]);
  });

  it('a folder that was moved pauses with a reason, and does not retry', async () => {
    const h = harness();
    await h.hot.start();
    h.folder.gone = true;
    await h.tick();
    expect(h.hot.status()).toMatchObject({ kind: 'paused', reason: 'gone' });
    expect(h.timers).toHaveLength(0);
  });

  it('a listing at the 5,000-file cap pauses instead of working from a partial list', async () => {
    const h = harness();
    h.folder.extraEntries = 5000;
    await h.hot.start();
    expect(h.hot.status()).toMatchObject({ kind: 'paused', reason: 'too-many' });
    expect(h.folder.reads).toEqual([]);
  });

  it('5,000 inputs still pauses with too-many, while 2,500 inputs plus 2,500 outputs does not', async () => {
    const tooMany = harness();
    for (let i = 0; i < 5000; i += 1) tooMany.folder.put(`in-${i}.jpg`, 'x');
    await tooMany.hot.start();
    expect(tooMany.hot.status()).toMatchObject({ kind: 'paused', reason: 'too-many' });
    expect(tooMany.folder.reads).toEqual([]);

    const split = harness();
    for (let i = 0; i < 2500; i += 1) {
      split.folder.put(`in-${i}.jpg`, 'x');
      split.folder.put(`${OUT}/out-${i}.png`, 'y');
    }
    await split.hot.start();
    expect(split.hot.status()).toMatchObject({ kind: 'watching' });
    await split.tick();
    expect(split.hot.status()).toMatchObject({ kind: 'watching', queued: HOT_FOLDER_BATCH });
    expect(split.added).toHaveLength(HOT_FOLDER_BATCH);
  });

  it('a storm is read in bounded batches and submitted as one Look job once drained', async () => {
    const h = harness();
    for (let i = 0; i < 40; i += 1) h.folder.put(`s/${i}.jpg`, `photo${i}`);
    await h.hot.start();
    await h.tick();
    expect(h.added).toHaveLength(HOT_FOLDER_BATCH);
    // Still draining: Look is not submitted until the last batch finishes.
    expect(h.runs).toEqual([]);
    let passes = 1;
    while (h.added.length < 40 && passes < 10) { await h.tick(); passes += 1; }
    expect(h.added).toHaveLength(40);
    expect(h.runs).toHaveLength(1);
    expect(h.runs[0]).toHaveLength(40);
    expect(passes).toBe(Math.ceil(40 / HOT_FOLDER_BATCH));
  });

  it('an exact multiple of the batch size drains in two passes and submits one Look job', async () => {
    const h = harness();
    for (let i = 0; i < HOT_FOLDER_BATCH * 2; i += 1) h.folder.put(`m/${i}.jpg`, `photo${i}`);
    await h.hot.start();
    await h.tick();
    expect(h.added).toHaveLength(HOT_FOLDER_BATCH);
    expect(h.runs).toEqual([]);
    await h.tick();
    expect(h.added).toHaveLength(HOT_FOLDER_BATCH * 2);
    expect(h.runs).toHaveLength(1);
    expect(h.runs[0]).toHaveLength(HOT_FOLDER_BATCH * 2);
  });

  it('a busy run is tried again later, not marked failed', async () => {
    let result: HotFolderRunResult = 'busy';
    const h = harness(new FakeFolder(), { run: () => result });
    h.folder.put('a.jpg', 'aaa');
    await h.hot.start();
    await h.tick();
    expect(h.runs).toEqual([['doc1']]);
    expect(h.timers.length).toBeGreaterThan(0);
    result = 'started';
    await h.tick();
    expect(h.runs).toEqual([['doc1'], ['doc1']]);
    expect(parseHotFolderLedger(h.folder.files.get(LEDGER)!.bytes).entries['a.jpg']).toMatchObject({ submitted: true });
  });

  it('no output subfolder: pauses before reading anything', async () => {
    const folder = new FakeFolder();
    folder.dirs.clear();
    folder.put('a.jpg', 'aaa');
    const h = harness(folder);
    await h.hot.start();
    await h.tick();
    expect(h.hot.status()).toMatchObject({ kind: 'paused', reason: 'no-output-folder' });
    expect(h.added).toEqual([]);
  });

  it('an output folder named only in another case (or nested) is not the output folder: pauses, reads nothing', async () => {
    const folder = new FakeFolder();
    folder.dirs.clear();
    folder.dirs.add(OUT.toLowerCase());
    folder.dirs.add(`photos/${OUT}`);
    folder.put(`${OUT.toLowerCase()}/done.png`, 'out');
    folder.put('a.jpg', 'aaa');
    const h = harness(folder);
    await h.hot.start();
    await h.tick();
    expect(h.hot.status()).toMatchObject({ kind: 'paused', reason: 'no-output-folder' });
    expect(h.added).toEqual([]);
    expect(h.folder.reads).toEqual([]);
    expect(h.folder.writes).toEqual([]);
  });

  it('crash between adding a photo and saving the ledger: the next start runs the Look on the photo already in the project', async () => {
    // State on disk after the crash: the photo is in the project, the ledger has no entry for it.
    const folder = new FakeFolder();
    folder.put('a.jpg', 'aaa');
    const h = harness(folder, { add: () => ({ kind: 'already-in-project', documentId: 'doc7', head: 'h0' }) });
    h.heads.set('doc7', 'h0');
    await h.hot.start();
    await h.tick();
    expect(h.runs).toEqual([['doc7']]);
    expect(parseHotFolderLedger(folder.files.get(LEDGER)!.bytes).entries['a.jpg'])
      .toMatchObject({ state: 'queued', documentId: 'doc7', head: 'h0', submitted: true });
    // Its kept result is then written out like any other.
    h.heads.set('doc7', 'h1');
    await h.hot.collectKept();
    expect(parseHotFolderLedger(folder.files.get(LEDGER)!.bytes).entries['a.jpg']).toMatchObject({ state: 'done', output: `${OUT}/a.png` });
  });

  it.each([
    ['cut in half', '{"version":1,"entries":{"a.jpg":{"size":3,"modified":1,"state":"done","updatedAt":1}'], ['emptied', ''],
  ])('a damaged saved ledger pauses instead of starting over, and is left as it was: %s', async (_how, text) => {
    const folder = new FakeFolder();
    folder.put(LEDGER, text);
    folder.put('a.jpg', 'aaa');
    const before = folder.files.get(LEDGER)!.bytes;
    const h = harness(folder);
    await h.hot.start();
    await h.tick();
    expect(h.hot.status()).toMatchObject({ kind: 'paused', reason: 'ledger-damaged' });
    expect(h.added).toEqual([]);
    expect(folder.files.get(LEDGER)!.bytes).toBe(before);
  });

  it('one damaged record leaves that photo alone and the folder keeps working', async () => {
    const folder = new FakeFolder();
    folder.put(LEDGER, '{"version":1,"entries":{"done.jpg":{"size":3,"modified":1,"state":"done","updatedAt":1},"bad.jpg":{"size":3,"modified":1,"state":"maybe","updatedAt":1}}}');
    folder.put('bad.jpg', 'aaa');
    folder.put('new.jpg', 'bbb');
    const h = harness(folder);
    await h.hot.start();
    await h.tick();
    await h.tick();
    expect(h.hot.status()).toMatchObject({ kind: 'watching', unreadable: 1 });
    expect(h.added).toHaveLength(1);
    const saved = JSON.parse(new TextDecoder().decode(folder.files.get(LEDGER)!.bytes)) as { entries: Record<string, { state: string }> };
    expect(saved.entries['new.jpg']).toBeDefined();
    expect(saved.entries['bad.jpg']!.state).toBe('maybe');
  });

  it('an unreadable saved ledger pauses instead of starting over', async () => {
    const folder = new FakeFolder();
    const read = folder.section.read;
    folder.section = { ...folder.section, read: async (request) => (request.path === LEDGER ? fail('failed') : read(request)) };
    folder.put('a.jpg', 'aaa');
    const h = harness(folder);
    await h.hot.start();
    expect(h.hot.status()).toMatchObject({ kind: 'paused', reason: 'failed' });
    expect(h.added).toEqual([]);
  });
});

const text = (folder: FakeFolder, path: string) => new TextDecoder().decode(folder.files.get(path)!.bytes);
const ledgerOf = (folder: FakeFolder) => parseHotFolderLedger(folder.files.get(LEDGER)!.bytes);

/** a.jpg added, run, kept and written as `${OUT}/a.png`; then a.jpg comes back with new bytes. */
async function keptThenReshot(extra: Partial<HotFolderDeps>) {
  const h = harness(new FakeFolder(), { extra });
  h.folder.put('a.jpg', 'aaa');
  await h.hot.start();
  await h.tick();
  h.heads.set('doc1', 'kept');
  await h.hot.collectKept();
  expect(text(h.folder, `${OUT}/a.png`)).toBe('result-doc1');
  h.folder.reads.length = 0;
  h.folder.put('a.jpg', 'bbbb', 7);
  h.folder.emit(['a.jpg']);
  await h.tick();
  await h.tick();
  return h;
}

describe('hot folder: a look not allowed to start by itself', () => {
  it('leaves the photos queued and unsubmitted, schedules no retry, and a later start submits them', async () => {
    let result: HotFolderRunResult = 'not-turned-on';
    const h = harness(new FakeFolder(), { run: () => result });
    h.folder.put('a.jpg', 'aaa');
    h.folder.put('b.jpg', 'bbb');
    await h.hot.start();
    await h.tick();
    expect(h.runs).toEqual([['doc1', 'doc2']]);
    expect(h.timers).toHaveLength(0);
    expect(h.hot.status()).toMatchObject({ kind: 'watching', queued: 2, waiting: 2, failed: 0 });
    expect(ledgerOf(h.folder).entries['a.jpg']).toMatchObject({ state: 'queued', documentId: 'doc1' });
    expect(ledgerOf(h.folder).entries['a.jpg']!.submitted).toBeUndefined();
    expect(h.hot.pendingKeptIds()).toEqual(new Set());
    result = 'started';
    h.hot.recheck();
    await h.tick();
    expect(h.runs).toEqual([['doc1', 'doc2'], ['doc1', 'doc2']]);
    expect(h.hot.status()).toMatchObject({ waiting: 0, queued: 2 });
    expect(h.hot.pendingKeptIds()).toEqual(new Set(['doc1', 'doc2']));
    expect(h.added).toEqual(['a.jpg', 'b.jpg']);
  });

  it('writes the kept results of the photos the person ran by hand, while another still waits', async () => {
    const h = harness();
    h.deps.runLook = async () => ({ alreadyRun: ['doc1'] });
    h.folder.put('a.jpg', 'a');
    h.folder.put('b.jpg', 'b');
    await h.hot.start();
    await h.tick();
    h.heads.set('doc1', 'kept');
    await h.hot.collectKept();
    expect(h.hot.status()).toMatchObject({ done: 1, waiting: 1 });
    expect(h.folder.files.has(`${OUT}/a.png`)).toBe(true);
  });
});

describe('hot folder: a file that comes back with new contents', () => {
  it('ask: nothing is read or added, it counts as asking, and a second pass asks again', async () => {
    const asked: string[] = [];
    const h = await keptThenReshot({ reshot: (file) => { asked.push(`${file.path}:${file.documentId}`); return 'ask'; } });
    expect(asked).toEqual(['a.jpg:doc1']);
    expect(h.folder.reads).toEqual([]);
    expect(h.added).toEqual(['a.jpg']);
    expect(h.hot.status()).toMatchObject({ asking: 1, done: 1 });
    expect(h.timers).toHaveLength(0);
    h.hot.recheck();
    await h.tick();
    expect(asked).toEqual(['a.jpg:doc1', 'a.jpg:doc1']);
    expect(h.folder.reads).toEqual([]);
    expect(h.added).toEqual(['a.jpg']);
    expect(h.hot.status()).toMatchObject({ asking: 1 });
    expect(ledgerOf(h.folder).entries['a.jpg']).toMatchObject({ size: 3, modified: 1, state: 'done' });
  });

  it('an ask made on the first pass is still counted after the next one', async () => {
    const folder = new FakeFolder();
    folder.put('a.jpg', 'aaa');
    const first = harness(folder);
    await first.hot.start();
    await first.tick();
    await first.hot.pause();
    folder.put('a.jpg', 'bbbb', 7);
    const second = harness(folder, { extra: { reshot: () => 'ask' } });
    await second.hot.start();
    await second.tick();
    expect(second.hot.status()).toMatchObject({ asking: 1 });
    second.hot.recheck();
    await second.tick();
    expect(second.hot.status()).toMatchObject({ asking: 1 });
    folder.files.delete('a.jpg');
    second.hot.recheck();
    await second.tick();
    expect(second.hot.status()).toMatchObject({ asking: 0 });
  });

  it('replace: the earlier photo takes the bytes, keeps its output name, and runs again', async () => {
    const replaced: string[] = [];
    const h = await keptThenReshot({
      reshot: () => 'replace',
      // The photo's head is still 'kept' from the first Keep; replacing returns that as the new base.
      replacePhoto: async (documentId, file) => { replaced.push(`${documentId}:${file.name}`); return { kind: 'added', documentId, head: 'kept' }; },
    });
    expect(replaced).toEqual(['doc1:a.jpg']);
    expect(h.added).toEqual(['a.jpg']);
    expect(h.runs).toEqual([['doc1'], ['doc1']]);
    expect(ledgerOf(h.folder).entries['a.jpg']).toMatchObject({ state: 'queued', documentId: 'doc1', head: 'kept', output: `${OUT}/a.png`, submitted: true });
    h.heads.set('doc1', 'kept again');
    await h.hot.collectKept();
    expect(h.folder.writes.filter(w => w.path === `${OUT}/a.png`)).toEqual([{ path: `${OUT}/a.png`, replace: false }, { path: `${OUT}/a.png`, replace: true }]);
    expect(h.folder.files.has(`${OUT}/a (2).png`)).toBe(false);
    expect(h.hot.status()).toMatchObject({ asking: 0, done: 1 });
  });

  it('replace without a replace port is not read, as if asked', async () => {
    const h = await keptThenReshot({ reshot: () => 'replace' });
    expect(h.folder.reads).toEqual([]);
    expect(h.hot.status()).toMatchObject({ asking: 1 });
  });

  it('add: a second photo whose result gets its own file, and the first file is never written over', async () => {
    const h = await keptThenReshot({ reshot: () => 'add' });
    expect(h.added).toEqual(['a.jpg', 'a.jpg']);
    expect(ledgerOf(h.folder).entries['a.jpg']!.output).toBeUndefined();
    h.heads.set('doc2', 'kept');
    await h.hot.collectKept();
    expect(text(h.folder, `${OUT}/a.png`)).toBe('result-doc1');
    expect(text(h.folder, `${OUT}/a (2).png`)).toBe('result-doc2');
    expect(h.folder.writes.filter(w => w.path === `${OUT}/a.png`)).toEqual([{ path: `${OUT}/a.png`, replace: false }]);
  });
});

describe('hot folder: add while the earlier photo still waits for its Keep', () => {
  async function submittedThenAdded() {
    const written: string[] = [];
    const h = harness(new FakeFolder(), { extra: { reshot: () => 'add', onWritten: (w) => { written.push(`${w.path}>${w.documentId}>${w.output}`); } } });
    h.folder.put('a.jpg', 'aaa');
    await h.hot.start();
    await h.tick();
    // doc1's Look started; its result is not kept yet when the file comes back with new contents.
    h.folder.put('a.jpg', 'bbbb', 7);
    h.folder.emit(['a.jpg']);
    await h.tick();
    await h.tick();
    return { h, written };
  }

  it('keeps the earlier photo under a second key, so both Keeps are written and neither over the other', async () => {
    const { h, written } = await submittedThenAdded();
    expect(h.added).toEqual(['a.jpg', 'a.jpg']);
    expect(h.runs).toEqual([['doc1'], ['doc2']]);
    const stored = ledgerOf(h.folder);
    expect(stored.entries['a.jpg']).toMatchObject({ size: 4, modified: 7, state: 'queued', documentId: 'doc2', submitted: true });
    expect(stored.entries['a.jpg:doc1']).toMatchObject({ size: 3, modified: 1, state: 'queued', documentId: 'doc1', submitted: true });
    expect(h.hot.pendingKeptIds()).toEqual(new Set(['doc1', 'doc2']));
    h.heads.set('doc1', 'kept');
    await h.hot.collectKept();
    expect(text(h.folder, `${OUT}/a.png`)).toBe('result-doc1');
    h.heads.set('doc2', 'kept');
    await h.hot.collectKept();
    expect(text(h.folder, `${OUT}/a.png`)).toBe('result-doc1');
    expect(text(h.folder, `${OUT}/a (2).png`)).toBe('result-doc2');
    expect(h.folder.writes.filter(w => w.path === `${OUT}/a.png`)).toEqual([{ path: `${OUT}/a.png`, replace: false }]);
    expect(written).toEqual([`a.jpg>doc1>${OUT}/a.png`, `a.jpg>doc2>${OUT}/a (2).png`]);
    expect(ledgerOf(h.folder).entries['a.jpg:doc1']).toMatchObject({ state: 'done', output: `${OUT}/a.png` });
  });

  it('the newer photo kept first: the earlier one\'s later Keep gets its own file', async () => {
    const { h } = await submittedThenAdded();
    h.heads.set('doc2', 'kept');
    await h.hot.collectKept();
    h.heads.set('doc1', 'kept');
    await h.hot.collectKept();
    expect(text(h.folder, `${OUT}/a.png`)).toBe('result-doc2');
    expect(text(h.folder, `${OUT}/a (2).png`)).toBe('result-doc1');
    expect(h.folder.writes.filter(w => w.path === `${OUT}/a.png`)).toEqual([{ path: `${OUT}/a.png`, replace: false }]);
  });
});

describe('hot folder: a refused Replace', () => {
  async function submittedThenRefused(results: HotFolderAddResult[]) {
    const tries: string[] = [];
    const shared = { heads: null as Map<string, string | null> | null };
    const h = harness(new FakeFolder(), { extra: {
      reshot: () => 'replace',
      replacePhoto: async (documentId) => {
        tries.push(documentId);
        const result = results.shift() ?? { kind: 'failed' as const };
        if (result.kind === 'added') shared.heads?.set(documentId, result.head);
        return result;
      },
    } });
    shared.heads = h.heads;
    h.folder.put('a.jpg', 'aaa');
    await h.hot.start();
    await h.tick();
    // doc1's Look started; its result is not kept yet when the file comes back and its Replace is refused.
    h.folder.put('a.jpg', 'bbbb', 7);
    h.folder.emit(['a.jpg']);
    await h.tick();
    await h.tick();
    return { h, tries };
  }

  it('leaves the earlier photo\'s entry as it was, so the Keep it waits for is still written', async () => {
    const { h, tries } = await submittedThenRefused([{ kind: 'failed' }]);
    expect(tries).toEqual(['doc1']);
    expect(ledgerOf(h.folder).entries['a.jpg']).toMatchObject({ size: 3, modified: 1, state: 'queued', documentId: 'doc1', submitted: true });
    expect(h.hot.pendingKeptIds()).toEqual(new Set(['doc1']));
    expect(h.hot.status()).toMatchObject({ asking: 1 });
    // Not tried again on its own.
    h.folder.emit(['a.jpg']);
    await h.tick();
    await h.tick();
    expect(tries).toEqual(['doc1']);
    h.heads.set('doc1', 'kept');
    await h.hot.collectKept();
    expect(text(h.folder, `${OUT}/a.png`)).toBe('result-doc1');
  });

  it('pressing Replace again after a refusal tries again, and a success replaces', async () => {
    const { h, tries } = await submittedThenRefused([{ kind: 'failed' }, { kind: 'added', documentId: 'doc1', head: 'installed' }]);
    h.hot.recheck();
    await h.tick();
    await h.tick();
    expect(tries).toEqual(['doc1', 'doc1']);
    expect(ledgerOf(h.folder).entries['a.jpg']).toMatchObject({ size: 4, modified: 7, state: 'queued', documentId: 'doc1', head: 'installed' });
  });
});

describe('hot folder: a move that is not a Keep', () => {
  it('Undo after Replace never writes the photo it put back; only a later Keep is written', async () => {
    const shared = { heads: null as Map<string, string | null> | null };
    const h = harness(new FakeFolder(), { extra: {
      reshot: () => 'replace',
      // The library installs the new file as the photo's newest version.
      replacePhoto: async (documentId) => { shared.heads?.set(documentId, 'installed'); return { kind: 'added', documentId, head: 'installed' }; },
    } });
    shared.heads = h.heads;
    h.folder.put('a.jpg', 'aaa');
    await h.hot.start();
    await h.tick();
    h.heads.set('doc1', 'kept');
    await h.hot.collectKept();
    h.folder.put('a.jpg', 'bbbb', 7);
    h.folder.emit(['a.jpg']);
    await h.tick();
    await h.tick();
    expect(ledgerOf(h.folder).entries['a.jpg']).toMatchObject({ state: 'queued', head: 'installed', submitted: true });
    const outputs = () => h.folder.writes.filter(write => write.path.startsWith(`${OUT}/`) && write.path !== LEDGER).length;
    const writesBefore = outputs();
    // Undo puts the earlier photo's head back; the folder must not read that as a Keep.
    await h.hot.holdWhile(['doc1'], async () => {
      h.heads.set('doc1', 'earlier');
      await h.hot.collectKept();
    });
    await h.hot.collectKept();
    expect(outputs()).toBe(writesBefore);
    expect(ledgerOf(h.folder).entries['a.jpg']).toMatchObject({ state: 'queued', head: 'earlier' });
    h.heads.set('doc1', 'kept again');
    await h.hot.collectKept();
    expect(outputs()).toBe(writesBefore + 1);
  });
});

describe('hot folder: written files', () => {
  it('reports each written file once, and a throwing listener does not stop the pass', async () => {
    const written: unknown[] = [];
    const h = harness(new FakeFolder(), { extra: { onWritten: (w) => { written.push(w); throw new Error('listener'); } } });
    h.folder.put('a.jpg', 'aaa');
    h.folder.put('b.jpg', 'bbb');
    await h.hot.start();
    await h.tick();
    h.heads.set('doc1', 'kept');
    h.heads.set('doc2', 'kept');
    await h.hot.collectKept();
    await h.hot.collectKept();
    expect(written).toEqual([
      { path: 'a.jpg', documentId: 'doc1', output: `${OUT}/a.png`, head: 'kept' },
      { path: 'b.jpg', documentId: 'doc2', output: `${OUT}/b.png`, head: 'kept' },
    ]);
    expect(h.hot.status()).toMatchObject({ kind: 'watching', done: 2 });
  });

  it('calls onWrittenBatch once per collectKept pass with every written file, even if paused mid-pass', async () => {
    const batches: unknown[][] = [];
    const single: unknown[] = [];
    const h = harness(new FakeFolder(), {
      extra: {
        onWritten: (w) => { single.push(w); },
        onWrittenBatch: (items) => { batches.push([...items]); throw new Error('listener'); },
      },
    });
    h.folder.put('a.jpg', 'aaa');
    h.folder.put('b.jpg', 'bbb');
    h.folder.put('c.jpg', 'ccc');
    await h.hot.start();
    await h.tick();
    h.heads.set('doc1', 'kept');
    h.heads.set('doc2', 'kept');
    h.heads.set('doc3', 'kept');
    await h.hot.collectKept();
    expect(single).toEqual([]);
    expect(batches).toEqual([[
      { path: 'a.jpg', documentId: 'doc1', output: `${OUT}/a.png`, head: 'kept' },
      { path: 'b.jpg', documentId: 'doc2', output: `${OUT}/b.png`, head: 'kept' },
      { path: 'c.jpg', documentId: 'doc3', output: `${OUT}/c.png`, head: 'kept' },
    ]]);
    expect(h.hot.status()).toMatchObject({ kind: 'watching', done: 3 });

    // Pause mid-collect: the file already written before pause is still delivered in one batch.
    const partialBatches: unknown[][] = [];
    let hotRef: ReturnType<typeof harness>['hot'] | null = null;
    const h2 = harness(new FakeFolder(), {
      extra: {
        exportPhoto: async (id) => {
          if (id === 'doc2') void hotRef?.pause();
          return new File([`result-${id}`], 'out.png');
        },
        onWrittenBatch: (items) => { partialBatches.push([...items]); },
      },
    });
    hotRef = h2.hot;
    h2.folder.put('a.jpg', 'aaa');
    h2.folder.put('b.jpg', 'bbb');
    await h2.hot.start();
    await h2.tick();
    h2.heads.set('doc1', 'kept');
    h2.heads.set('doc2', 'kept');
    await h2.hot.collectKept();
    expect(partialBatches).toEqual([[{ path: 'a.jpg', documentId: 'doc1', output: `${OUT}/a.png`, head: 'kept' }]]);
  });

  it('a long collect pass reports written files at least every few seconds, so the kept-files line never calls it short', async () => {
    let clock = 1000;
    const batches: string[][] = [];
    const h = harness(new FakeFolder(), {
      extra: {
        now: () => clock,
        exportPhoto: async (id) => { clock += 3000; return new File([`result-${id}`], 'out.png'); },
        onWrittenBatch: (items) => { batches.push(items.map(item => item.documentId)); },
      },
    });
    h.folder.put('a.jpg', 'aaa');
    h.folder.put('b.jpg', 'bbb');
    h.folder.put('c.jpg', 'ccc');
    await h.hot.start();
    await h.tick();
    for (const id of ['doc1', 'doc2', 'doc3']) h.heads.set(id, 'kept');
    await h.hot.collectKept();
    expect(HOT_FOLDER_WRITTEN_FLUSH_MS).toBe(5000);
    expect(batches).toEqual([['doc1', 'doc2'], ['doc3']]);
  });

  it('a collect asked for while another is running runs after it instead of being dropped', async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const h = harness(new FakeFolder(), { extra: {
      exportPhoto: async (id) => { if (id === 'doc2') await gate; return new File([`result-${id}`], 'out.png'); },
    } });
    h.folder.put('a.jpg', 'aaa');
    h.folder.put('b.jpg', 'bbb');
    await h.hot.start();
    await h.tick();
    h.heads.set('doc2', 'kept');
    const first = h.hot.collectKept();
    await Promise.resolve();
    // a.jpg was looked at before its result was kept; b.jpg's export is still running.
    h.heads.set('doc1', 'kept');
    await h.hot.collectKept();
    release();
    await first;
    await h.hot.idle();
    expect(text(h.folder, `${OUT}/a.png`)).toBe('result-doc1');
    expect(text(h.folder, `${OUT}/b.png`)).toBe('result-doc2');
  });
});

describe('hot folder: closing, pausing and trying again', () => {
  const RESULTS = [`${OUT}/a.png`, `${OUT}/b.png`, `${OUT}/c.png`];
  const results = (folder: FakeFolder) => [...folder.files.keys()].filter(path => path.startsWith(`${OUT}/`) && path !== LEDGER);
  /** Three photos added, run and kept, with nothing written yet. */
  const threeKept = async () => {
    const h = harness();
    for (const name of ['a.jpg', 'b.jpg', 'c.jpg']) h.folder.put(name, name);
    await h.hot.start();
    await h.tick();
    for (const id of h.heads.keys()) h.heads.set(id, 'kept');
    return h;
  };

  it('closed while results are written: the next start writes only the missing ones, none a second time', async () => {
    const h = await threeKept();
    // The third export never ends: the app is gone by then.
    let third = (): void => undefined;
    const reached = new Promise<void>((resolve) => { third = resolve; });
    h.deps.exportPhoto = async (id) => {
      if (id !== 'doc3') return new File([id], 'out.png');
      third();
      return new Promise<never>(() => undefined);
    };
    void h.hot.collectKept();
    await reached;
    expect(results(h.folder)).toEqual(RESULTS.slice(0, 2));
    const relaunched = createHotFolder(CONFIG, { ...h.deps, exportPhoto: async id => new File([id], 'out.png') });
    await relaunched.start();
    expect(results(h.folder)).toEqual(RESULTS);
  });

  it('closed between a written result and its record: the next start takes that file as done, and never another photo\'s', async () => {
    const h = await threeKept();
    const before = h.folder.files.get(LEDGER)!;
    // The three results are written, but the ledger on disk is still the one from before.
    await h.hot.collectKept();
    h.folder.files.set(LEDGER, before);
    // Somebody else's file at the second name stays as it is.
    h.folder.put(RESULTS[1]!, 'mine');
    await createHotFolder(CONFIG, h.deps).start();
    const [first, second, third] = RESULTS as [string, string, string];
    expect(results(h.folder).sort()).toEqual([first, second, second.replace('.png', ' (2).png'), third].sort());
    expect(new TextDecoder().decode(h.folder.files.get(second)!.bytes)).toBe('mine');
    expect(Object.values(parseHotFolderLedger(h.folder.files.get(LEDGER)!.bytes).entries).map(({ state }) => state)).toEqual(['done', 'done', 'done']);
  });

  it('two photos with the same name, in two folders or of two kinds, both keep their result, also when one is kept again', async () => {
    const h = harness();
    for (const name of ['100/a.jpg', '101/a.jpg', 'a.png']) h.folder.put(name, name);
    await h.hot.start();
    await h.tick();
    for (const id of h.heads.keys()) h.heads.set(id, 'kept');
    await h.hot.collectKept();
    const paths = [`${OUT}/a.png`, `${OUT}/a (2).png`, `${OUT}/a (3).png`];
    expect(results(h.folder)).toEqual(paths);
    expect(paths.map(path => new TextDecoder().decode(h.folder.files.get(path)!.bytes)).sort()).toEqual(['result-doc1', 'result-doc2', 'result-doc3']);
  });

  it('a photo changed by hand while its result waits is not written before the Keep, then once', async () => {
    const kept = new Set<string>(), h = harness(undefined, { extra: { keptPhotos: async () => kept } });
    h.folder.put('a.jpg', 'a');
    await h.hot.start();
    await h.tick();
    h.heads.set('doc1', 'cropped');
    await h.hot.collectKept();
    await h.tick();
    expect(results(h.folder)).toEqual([]);
    expect(h.hot.status()).toMatchObject({ done: 0, queued: 1 });
    expect(h.timers).toHaveLength(0);
    // The head changes a moment before the Keep is recorded: the folder looks again by itself.
    h.heads.set('doc1', 'kept');
    await h.hot.collectKept();
    kept.add('doc1');
    await h.tick();
    expect(results(h.folder)).toEqual([RESULTS[0]]);
    expect(h.hot.status()).toMatchObject({ done: 1, queued: 0 });
  });

  it('results written under an earlier output folder name are not read as new photos', async () => {
    const h = await threeKept();
    await h.hot.collectKept();
    await h.hot.pause();
    h.folder.dirs.add('Second');
    const renamed = createHotFolder({ ...CONFIG, outputSubfolder: 'Second' }, h.deps);
    await renamed.start();
    for (let pass = 0; pass < 3; pass += 1) { await h.tick(); await renamed.idle(); }
    expect(h.added).toContain('a.jpg');
    expect(h.added.filter(name => name.endsWith('.png'))).toEqual([]);
  });

  it('an earlier output folder that holds only a further project\'s record is known by that one too', async () => {
    const h = harness();
    h.folder.dirs.add('Old');
    h.folder.put('Old/a.png', 'written before');
    h.folder.put(`Old/${hotFolderOwnLedgerFile({ id: 'p2', createdAt: 7 })}`, '{}');
    h.folder.put('b.jpg', 'b');
    await h.hot.start();
    await h.tick();
    expect(h.added).toEqual(['b.jpg']);
  });

  it('one photo in two watched folders keeps one file, also when it is kept again or the app stopped between the two records', async () => {
    let head = 'h0';
    const h = harness(undefined, { add: () => ({ kind: 'already-in-project', documentId: 'doc1', head: 'h0' }),
      extra: { photoHead: () => head, exportPhoto: async () => new File([head], 'out.png') } });
    for (const name of ['100/a.jpg', '101/a.jpg']) h.folder.put(name, 'same');
    await h.hot.start();
    await h.tick();
    expect(h.runs).toEqual([['doc1']]);
    expect(h.hot.status()).toMatchObject({ queued: 1, done: 0 });
    for (head of ['kept', 'kept again', 'kept a third time']) {
      await h.hot.collectKept();
      expect(results(h.folder)).toEqual([RESULTS[0]]);
      expect(new TextDecoder().decode(h.folder.files.get(RESULTS[0]!)!.bytes)).toBe(head);
    }
    // The app was gone after the first of the two entries was saved as done.
    const stored = JSON.parse(new TextDecoder().decode(h.folder.files.get(LEDGER)!.bytes));
    const { size, modified, documentId, submitted, updatedAt } = stored.entries['101/a.jpg'];
    stored.entries['101/a.jpg'] = { size, modified, documentId, submitted, updatedAt, state: 'queued', head: 'h0' };
    h.folder.put(LEDGER, JSON.stringify(stored));
    await createHotFolder(CONFIG, h.deps).start();
    expect(results(h.folder)).toEqual([RESULTS[0]]);
  });

  it('paused during a write, then closed: that result is not written a second time', async () => {
    const h = await threeKept();
    const { write } = h.folder.section;
    Object.assign(h.folder.section, { write: async (request: Parameters<typeof write>[0]) => {
      const reply = await write(request);
      if (request.path === RESULTS[0]) void h.hot.pause();
      return reply;
    } });
    await h.hot.collectKept();
    expect(h.hot.status()).toMatchObject({ kind: 'paused', reason: 'person' });
    await createHotFolder(CONFIG, h.deps).start();
    expect(results(h.folder)).toEqual(RESULTS);
  });

  it('a photo that could not be added, and a look that did not start, are tried again when the person starts it again', async () => {
    let room = false;
    const h = harness(undefined, { run: () => (room ? 'started' : 'failed') });
    const { addPhoto } = h.deps;
    h.deps.addPhoto = async file => (file.name === 'a.jpg' && !room ? { kind: 'failed' } : addPhoto(file));
    h.folder.put('a.jpg', 'a');
    h.folder.put('b.jpg', 'b');
    await h.hot.start();
    await h.tick();
    expect(h.hot.status()).toMatchObject({ failed: 1, notStarted: 1 });
    await h.hot.pause();
    room = true;
    await h.hot.start();
    await h.tick();
    expect(h.added).toEqual(['b.jpg', 'a.jpg']);
    expect(h.hot.status()).toMatchObject({ failed: 0, notStarted: 0, queued: 2 });
  });
});

describe('hot folder settings', () => {
  it('keeps a single safe output folder name', () => {
    expect(hotFolderOutputName('  GIMPshop output ')).toBe('GIMPshop output');
    for (const bad of ['', 'a/b', '..', '.hidden', 'c:x', 'trailing.']) expect(hotFolderOutputName(bad)).toBeNull();
  });

  it('round-trips the saved switch and refuses a malformed one', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } };
    saveHotFolder(storage, CONFIG);
    expect(readSavedHotFolder(storage, 'p1')).toEqual(CONFIG);
    store.set('gimpshop.hotFolder.v1:p2', JSON.stringify({ grantId: 'nope', grantName: 'x', methodId: 'm', outputSubfolder: OUT }));
    expect(readSavedHotFolder(storage, 'p2')).toBeNull();
    expect(readSavedHotFolder(null, 'p1')).toBeNull();
  });
});

describe('who can switch a hot folder on', () => {
  it('only the project page panel and the watch runtime import the hot folder module (no automation, Ask or MCP path)', () => {
    const root = join(process.cwd(), 'src');
    const importers: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) { walk(full); continue; }
        // Tests never ship; they may drive the module directly.
        if (!/\.(ts|tsx)$/u.test(name) || /\.test\.tsx?$/u.test(name)) continue;
        const source = readFileSync(full, 'utf8');
        // A type-only import cannot call anything; any value import or dynamic import counts.
        const valueImport = /^import\s+(?!type\s)[^;]*?from\s+['"][^'"]*hotFolder\/hotFolder(?:Run)?['"]|import\(\s*['"][^'"]*hotFolder\/hotFolder(?:Run)?['"]/mu;
        if (valueImport.test(source)) importers.push(relative(root, full));
      }
    };
    walk(root);
    // `hotFolderRun.ts` is the other half of the same module; it reads the shared registry.
    expect(importers.sort()).toEqual(['lib/automation/project/hotFolder/hotFolderRun.ts', 'ui/projects/HotFolderPanel.tsx', 'ui/projects/away/watchRuntime.ts']);
  });
});

describe('project page panel', () => {
  it('renders nothing without host.folders (every browser)', async () => {
    const [{ createElement }, { renderToStaticMarkup }, { HotFolderPanel }, { getPlatformHost }] = await Promise.all([
      import('react'), import('react-dom/server'), import('@/ui/projects/HotFolderPanel'), import('@/lib/platform/host/platformHost'),
    ]);
    expect(getPlatformHost().folders).toBeNull();
    const project = { id: 'p1', name: 'P', documents: [] } as unknown as Parameters<typeof HotFolderPanel>[0]['project'];
    expect(renderToStaticMarkup(createElement(HotFolderPanel, { project }))).toBe('');
  });
});

describe('hot folder counts say only what happened', () => {
  const drop = async (h: ReturnType<typeof harness>, ...names: string[]) => {
    for (const name of names) h.folder.put(name, name);
    await h.hot.start();
    await h.tick();
  };

  it('tells a photo that could not be added from one whose look failed to start', async () => {
    let id = 0;
    const h = harness(undefined, {
      run: () => 'failed',
      add: file => (file.name === 'bad.jpg' ? { kind: 'failed' } : { kind: 'added', documentId: `doc${++id}`, head: 'h0' }),
      extra: { photoHead: () => 'h0' },
    });
    await drop(h, 'a.jpg', 'b.jpg', 'bad.jpg');
    expect(h.hot.status()).toMatchObject({ queued: 0, failed: 1, notStarted: 2, removed: 0, waiting: 0 });
  });

  it('counts a photo the person removed as no failure, whatever its look did', async () => {
    const h = harness();
    await drop(h, 'a.jpg', 'b.jpg');
    h.heads.delete('doc1');
    expect(h.hot.status()).toMatchObject({ queued: 1, failed: 0, notStarted: 0, removed: 1 });
    await h.hot.collectKept();
    expect(h.hot.status()).toMatchObject({ queued: 1, failed: 0, notStarted: 0, removed: 1 });
    // Brought back: its result waits for the person again, so it is counted, and a later Keep is saved.
    h.heads.set('doc1', 'h0');
    expect(h.hot.status()).toMatchObject({ queued: 2, failed: 0, notStarted: 0, removed: 0 });
    await h.hot.collectKept();
    expect(h.hot.pendingKeptIds()).toEqual(new Set(['doc1', 'doc2']));
    expect(h.folder.files.has(`${OUT}/a.png`)).toBe(false);
    h.heads.set('doc1', 'kept');
    await h.hot.collectKept();
    expect(h.hot.status()).toMatchObject({ queued: 1, done: 1, removed: 0 });
    expect(h.folder.files.has(`${OUT}/a.png`)).toBe(true);

    const failing = harness(undefined, { run: () => 'failed' });
    await drop(failing, 'a.jpg', 'b.jpg');
    failing.heads.delete('doc1');
    expect(failing.hot.status()).toMatchObject({ failed: 0, notStarted: 1, removed: 1 });
  });

  it('does not say a removed photo still waits for its look', async () => {
    const h = harness(undefined, { run: () => 'not-turned-on' });
    await drop(h, 'a.jpg', 'b.jpg');
    expect(h.hot.status()).toMatchObject({ queued: 2, waiting: 2 });
    h.heads.delete('doc1');
    expect(h.hot.status()).toMatchObject({ queued: 1, waiting: 1, removed: 1 });
  });
});

describe('hotFolder.races', () => {
  const GRANT = '0123456789abcdef0123456789abcdef';
  const SUB = 'GIMPshop output';

  function ok<T>(value: T): DesktopReply<T> {
    return { ok: true, value };
  }

  function config(): HotFolderConfig {
    return { grantId: GRANT, grantName: 'Studio', projectId: 'proj-1', methodId: 'look-1', outputSubfolder: SUB };
  }

  class FakeWatchFolder {
    readonly files = new Map<string, { bytes: Uint8Array; modified: number }>();
    hasOutputDir = true;
    watching = false;
    unwatchCalls = 0;
    watchGate: (() => void) | null = null;
    blockNextWatch = false;
    readonly listeners = new Set<(change: { grantId: string; paths: readonly string[] }) => void>();

    addFile(path: string, bytes: Uint8Array, modified = 1_000): void {
      this.files.set(path, { bytes, modified });
    }

    asSection(): HotFolderDeps['folders'] {
      return {
        entries: async () => {
          const list: DesktopFolderEntry[] = [];
          if (this.hasOutputDir) list.push({ path: SUB, kind: 'folder', size: 0, modified: 1_000 });
          for (const [path, info] of this.files) {
            list.push({ path, kind: 'file', size: info.bytes.byteLength, modified: info.modified });
          }
          return ok(list);
        },
        read: async ({ path }) => {
          const info = this.files.get(path);
          return info ? ok(info.bytes) : { ok: false, code: 'not-found' };
        },
        write: async ({ path, bytes, replace }) => {
          if (!this.hasOutputDir && path.startsWith(`${SUB}/`)) return { ok: false, code: 'not-found' };
          if (!replace && this.files.has(path)) return { ok: false, code: 'exists' };
          this.files.set(path, { bytes: new Uint8Array(bytes), modified: 2_000 });
          return ok(null);
        },
        watch: async () => {
          if (this.blockNextWatch) {
            this.blockNextWatch = false;
            await new Promise<void>((resolve) => { this.watchGate = resolve; });
          }
          this.watching = true;
          return ok(null);
        },
        unwatch: async () => {
          this.unwatchCalls += 1;
          this.watching = false;
          return ok(null);
        },
        onChanged: (listener) => {
          this.listeners.add(listener);
          return () => { this.listeners.delete(listener); };
        },
      };
    }
  }

  describe('hotFolder — real race defects on pause during start / runLook', () => {
    // DEFECT (hotFolder.ts:505-507):
    // When `pause()` runs while `folders.watch({ grantId })` is still awaiting, `pause()` calls
    // `folders.unwatch()` BEFORE `watch()` resolves. When `watch()` resolves `{ ok: true }`, line 507
    // returns early (`if (!running) return;`) without calling `folders.unwatch({ grantId })`,
    // leaking an active OS folder watcher even though the hot folder is paused.
    it('calls folders.unwatch when pause() interrupts an in-flight folders.watch() during start()', async () => {
      const fake = new FakeWatchFolder();
      fake.blockNextWatch = true;
      let scheduled: (() => void) | null = null;
      const hf = createHotFolder(config(), {
        folders: fake.asSection(),
        isIngestable: (name) => name.endsWith('.jpg'),
        projectDeleted: () => false,
        isOriginal: async () => false,
        projectCreatedAt: 1,
        earlierHeads: () => [],
        newVersionAt: () => null,
        addPhoto: async () => ({ kind: 'added', documentId: 'doc-1', head: 'h1' }),
        runLook: async () => 'started',
        photoHead: () => 'h1',
        keptPhotos: async () => new Set(),
        exportPhoto: async () => null,
        schedule: (run) => { scheduled = run; return () => { scheduled = null; }; },
      });

      const startPromise = hf.start();
      // Wait until `start()` has loaded the ledger and is awaiting `folders.watch()`.
      await vi.waitFor(() => expect(fake.watchGate).not.toBeNull());

      const pausePromise = hf.pause();
      await pausePromise;
      expect(hf.status().kind).toBe('paused');

      // Now the in-flight `folders.watch()` settles as ok.
      fake.watchGate!();
      await startPromise;

      // The hot folder is paused, so it must not leave the OS watcher active.
      expect(fake.watching).toBe(false);
      expect(scheduled).toBeNull();
    });

    // DEFECT (hotFolder.ts:451-456):
    // If `pause()` arrives while `deps.runLook(...)` is awaiting and `runLook` returns `'started'`,
    // line 452 returns immediately (`if (!running) return;`) without marking `submitted: true` or
    // persisting the ledger (unlike `addPhoto` at line 442). On resume, `hotFolder` submits the Look
    // a second time for the same photo and cannot collect a Keep from the first run.
    it('records submitted=true when pause() arrives while runLook() is awaiting and resolves "started"', async () => {
      const fake = new FakeWatchFolder();
      fake.addFile('shoe.jpg', new Uint8Array([1, 2, 3]), 1_000);
      let releaseRunLook: ((result: HotFolderRunResult) => void) | null = null;
      const runLookCalls: string[][] = [];
      const scheduled: Array<() => void> = [];

      const hf = createHotFolder(config(), {
        folders: fake.asSection(),
        isIngestable: (name) => name.endsWith('.jpg'),
        projectDeleted: () => false,
        isOriginal: async () => false,
        projectCreatedAt: 1,
        earlierHeads: () => [],
        newVersionAt: () => null,
        addPhoto: async () => ({ kind: 'added', documentId: 'doc-1', head: 'h1' }),
        runLook: async (ids) => {
          runLookCalls.push([...ids]);
          if (runLookCalls.length === 1) {
            return await new Promise<HotFolderRunResult>((resolve) => { releaseRunLook = resolve; });
          }
          return 'started';
        },
        photoHead: () => 'h1',
        keptPhotos: async () => new Set(),
        exportPhoto: async () => null,
        schedule: (run) => {
          scheduled.push(run);
          return () => undefined;
        },
      });

      // Pass 1 sees shoe.jpg; pass 2 confirms it stayed put, adds it, and calls runLook.
      await hf.start();
      const pass2 = scheduled.shift()!;
      pass2();
      await vi.waitFor(() => expect(releaseRunLook).not.toBeNull());

      // User pauses while runLook is in flight; runLook finishes and reports `'started'`.
      const pausePromise = hf.pause();
      releaseRunLook!('started');
      await pausePromise;

      const persisted = fake.files.get(`${SUB}/${HOT_FOLDER_LEDGER_FILE}`);
      expect(persisted).toBeDefined();
      expect(parseHotFolderLedger(persisted!.bytes).entries['shoe.jpg']?.submitted).toBe(true);

      // Resume: shoe.jpg was already submitted, so runLook must NOT be called a second time.
      await hf.start();
      while (scheduled.length > 0) {
        scheduled.shift()!();
        await hf.idle();
      }

      expect(runLookCalls).toEqual([['doc-1']]);
      expect(hf.pendingKeptIds().has('doc-1')).toBe(true);
    });
  });

  describe('hotFolder — a watcher that ends without a word', () => {
    const quiet = (fake: FakeWatchFolder, extra: Partial<HotFolderDeps> = {}) => {
      const checks: (() => void)[] = [];
      const passes: (() => void)[] = [];
      const queue = (list: (() => void)[]) => (run: () => void) => {
        list.push(run);
        return () => { const at = list.indexOf(run); if (at >= 0) list.splice(at, 1); };
      };
      const added: string[] = [];
      const hf = createHotFolder(config(), {
        folders: fake.asSection(),
        isIngestable: name => name.endsWith('.jpg'),
        projectDeleted: () => false,
        isOriginal: async () => false,
        projectCreatedAt: 1,
        earlierHeads: () => [],
        newVersionAt: () => null,
        addPhoto: async (file) => { added.push(file.name); return { kind: 'added', documentId: `doc-${file.name}`, head: 'h1' }; },
        runLook: async () => 'not-turned-on',
        photoHead: () => 'h1',
        keptPhotos: async () => new Set(),
        exportPhoto: async () => null,
        schedule: queue(passes),
        scheduleCheck: queue(checks),
        ...extra,
      });
      const passNow = async () => { while (passes.length > 0) { passes.shift()!(); await hf.idle(); } };
      return { hf, checks, added, passNow };
    };

    it('starts watching again at the next check and picks up what arrived meanwhile', async () => {
      const fake = new FakeWatchFolder();
      const { hf, checks, added, passNow } = quiet(fake);
      await hf.start();
      await passNow();
      // The system's watcher closed itself, then a photo arrived; nothing reported either.
      fake.watching = false;
      fake.addFile('late.jpg', new Uint8Array([1]), 1_000);
      checks.shift()!();
      await vi.waitFor(() => expect(checks).toHaveLength(1));
      await hf.idle();
      await passNow();
      expect(fake.watching).toBe(true);
      expect(added).toEqual(['late.jpg']);
    });

    it('adds a photo the living watcher never reported, at the next check', async () => {
      // macOS can start a watch seconds after it was asked to and never report what arrived before that.
      const fake = new FakeWatchFolder();
      const { hf, checks, added, passNow } = quiet(fake);
      await hf.start();
      await passNow();
      fake.addFile('early.jpg', new Uint8Array([1]), 1_000);
      expect(fake.watching).toBe(true);
      checks.shift()!();
      await vi.waitFor(() => expect(checks).toHaveLength(1));
      await hf.idle();
      await passNow();
      expect(added).toEqual(['early.jpg']);
    });

    it('stops saying it watches once the folder is gone, and checks no more', async () => {
      const fake = new FakeWatchFolder();
      const section = fake.asSection();
      let gone = false;
      const { hf, checks, passNow } = quiet(fake, {
        folders: { ...section, watch: async request => (gone ? { ok: false, code: 'gone' } : section.watch(request)) },
      });
      await hf.start();
      await passNow();
      gone = true;
      checks.shift()!();
      await vi.waitFor(() => expect(hf.status()).toMatchObject({ kind: 'paused', reason: 'gone' }));
      expect(checks).toHaveLength(0);
    });

    it('a pause ends the checks, and tells a run still getting ready', async () => {
      const fake = new FakeWatchFolder();
      fake.addFile('shoe.jpg', new Uint8Array([1]), 1_000);
      let watching = null as (() => boolean) | null;
      const { hf, checks, passNow } = quiet(fake, { runLook: async (_ids, still) => { watching = still; return 'not-turned-on'; } });
      await hf.start();
      await passNow();
      expect(watching!()).toBe(true);
      await hf.pause();
      expect(watching!()).toBe(false);
      expect(checks).toHaveLength(0);
    });
  });

  describe('hotFolder — uncovered output-name edge cases', () => {
    it('accepts trimmed Unicode output names and rejects whitespace-only and Windows reserved device names', () => {
      expect(hotFolderOutputName('  Édits 2026  ')).toBe('Édits 2026');
      expect(hotFolderOutputName('   ')).toBeNull();
      expect(hotFolderOutputName('CON')).toBeNull();
      expect(hotFolderOutputName('aux.txt')).toBeNull();
      expect(hotFolderOutputName('lpt1')).toBeNull();
    });

    it('pauses with denied or grants-damaged and surfaces unreadable subfolders from a report listing', async () => {
      const folder = new FakeFolder();
      const baseDeps: HotFolderDeps = {
        folders: { ...folder.section, entries: async () => fail('denied') },
        isIngestable, projectDeleted: () => false, projectCreatedAt: 1, earlierHeads: () => [], newVersionAt: () => null,
        addPhoto: async () => ({ kind: 'failed' }),
        runLook: async () => 'not-turned-on',
        photoHead: () => null, keptPhotos: async () => new Set(), exportPhoto: async () => null, isOriginal: async () => false,
        schedule: () => () => undefined, scheduleCheck: () => () => undefined,
      };
      const denied = createHotFolder(CONFIG, baseDeps);
      await denied.start();
      expect(denied.status()).toMatchObject({ kind: 'paused', reason: 'denied' });

      const damaged = createHotFolder(CONFIG, { ...baseDeps, folders: { ...folder.section, entries: async () => fail('damaged') } });
      await damaged.start();
      expect(damaged.status()).toMatchObject({ kind: 'paused', reason: 'grants-damaged' });

      const partial = createHotFolder(CONFIG, {
        ...baseDeps,
        folders: {
          ...folder.section,
          entries: async () => ok({ entries: [{ path: OUT, kind: 'folder', size: 0, modified: 0 }], unreadableFolders: 2, truncated: false }),
        },
      });
      await partial.start();
      expect(partial.status()).toMatchObject({ kind: 'watching', unreadableFolders: 2 });
    });
  });
});
