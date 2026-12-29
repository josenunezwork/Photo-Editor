import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DesktopFolderEntry, DesktopReply } from '@/lib/platform/host/desktopBridgeContract';
import { type HotFolderDeps, type HotFolderRunResult } from '@/lib/automation/project/hotFolder/hotFolder';
import { HOT_FOLDER_DEFAULT_OUTPUT, switchOffHotFolder, switchOnHotFolder } from '@/lib/automation/project/hotFolder/hotFolderRun';
import { useLibraryStore } from '@/state/libraryStore';
import { startWatchRuntime, stopWatchRuntimeForTests, watchedFolder } from './watchRuntime';

const GRANT = '0123456789abcdef0123456789abcdef';
const OUT = HOT_FOLDER_DEFAULT_OUTPUT;
const ok = <T,>(value: T): DesktopReply<T> => ({ ok: true, value });

function setup(opts: { run?: HotFolderRunResult; reshot?: HotFolderDeps['reshot']; deleted?: () => boolean } = {}) {
  const files = new Map<string, { bytes: Uint8Array; modified: number }>();
  const timers: (() => void)[] = [];
  const heads = new Map<string, string>();
  const written: string[] = [];
  let ids = 0;
  const deps: HotFolderDeps = {
    folders: {
      entries: async () => {
        const list: DesktopFolderEntry[] = [{ path: OUT, kind: 'folder', size: 0, modified: 0 }];
        for (const [path, file] of files) list.push({ path, kind: 'file', size: file.bytes.byteLength, modified: file.modified });
        return ok(list);
      },
      read: async ({ path }) => { const file = files.get(path); return file ? ok(file.bytes) : { ok: false, code: 'not-found' }; },
      write: async ({ path, bytes, replace }) => {
        if (files.has(path) && replace !== true) return { ok: false, code: 'exists' };
        files.set(path, { bytes, modified: 99 });
        return ok(null);
      },
      watch: async () => ok(null),
      unwatch: async () => ok(null),
      onChanged: () => () => {},
    },
    isIngestable: name => name.endsWith('.jpg'),
    projectDeleted: opts.deleted ?? (() => false),
    isOriginal: async () => false,
    projectCreatedAt: 1,
    earlierHeads: () => [],
    newVersionAt: () => null,
    addPhoto: async () => { const documentId = `doc${++ids}`; heads.set(documentId, 'h0'); return { kind: 'added', documentId, head: 'h0' }; },
    runLook: async () => opts.run ?? 'started',
    photoHead: id => heads.get(id) ?? null,
    keptPhotos: async ids => new Set(ids),
    exportPhoto: async id => new File([`result-${id}`], 'out.png'),
    onWritten: w => { written.push(w.output); },
    reshot: opts.reshot,
    now: () => 1,
    schedule: (run) => { timers.push(run); return () => { const i = timers.indexOf(run); if (i >= 0) timers.splice(i, 1); }; },
  };
  const put = (path: string, text: string, modified = 1) => files.set(path, { bytes: new TextEncoder().encode(text), modified });
  const config = { grantId: GRANT, grantName: 'Drop', projectId: 'p1', methodId: 'm1', outputSubfolder: OUT };
  const tick = async () => { for (const run of timers.splice(0)) run(); await new Promise(resolve => setTimeout(resolve, 0)); };
  return { deps, config, files, heads, written, put, tick };
}

afterEach(async () => {
  stopWatchRuntimeForTests();
  await switchOffHotFolder('p1');
  vi.restoreAllMocks();
});

describe('watch runtime', () => {
  it('stops a folder the moment its project is deleted, and a restore starts nothing', async () => {
    let deleted = false;
    const s = setup({ deleted: () => deleted });
    s.put('a.jpg', 'photo');
    const folder = await switchOnHotFolder(s.config, s.deps);
    startWatchRuntime();
    await s.tick();
    expect(s.heads.size).toBe(1);
    deleted = true;
    useLibraryStore.setState({});
    expect(folder.status()).toMatchObject({ kind: 'paused', reason: 'project-deleted' });
    deleted = false;
    s.heads.set('doc1', 'kept');
    s.put('b.jpg', 'later');
    useLibraryStore.setState({});
    await s.tick();
    await s.tick();
    expect(folder.status().kind).toBe('paused');
    expect(s.heads.size).toBe(1);
    expect(s.written).toEqual([]);
  });

  it('writes kept results on a library change with no panel mounted', async () => {
    const s = setup();
    for (let i = 0; i < 20; i += 1) s.put(`${i}.jpg`, `photo${i}`);
    const folder = await switchOnHotFolder(s.config, s.deps);
    await s.tick();
    await folder.idle();
    // Still draining the 20-photo drop: the first 12 are queued and waiting, not submitted until drained.
    expect(watchedFolder('p1')).toMatchObject({ waiting: 12 });
    expect(watchedFolder('p1')?.willSave.size).toBe(0);
    await s.tick();
    await folder.idle();
    expect(watchedFolder('p1')?.willSave.size).toBe(20);
    startWatchRuntime();
    for (let i = 1; i <= 20; i += 1) s.heads.set(`doc${i}`, 'kept');
    useLibraryStore.setState({});
    await folder.idle();
    expect(s.written).toHaveLength(20);
    expect(s.files.has(`${OUT}/0.png`)).toBe(true);
    expect(watchedFolder('p1')).toMatchObject({ grantId: GRANT, name: 'Drop', output: OUT, state: 'watching' });
    // A Keep of a photo already saved is saved too.
    expect(watchedFolder('p1')?.willSave.size).toBe(20);
  });

  it('subscribes to the library once however often it is started', () => {
    const subscribe = vi.spyOn(useLibraryStore, 'subscribe');
    startWatchRuntime();
    startWatchRuntime();
    expect(subscribe).toHaveBeenCalledTimes(1);
  });

  it('reflects waiting and asking, and returns the same view while nothing changes', async () => {
    const s = setup({ run: 'not-turned-on', reshot: () => 'ask' });
    s.put('a.jpg', 'aaa');
    s.put('b.jpg', 'bbb');
    const folder = await switchOnHotFolder(s.config, s.deps);
    await s.tick();
    await folder.idle();
    expect(watchedFolder('p1')).toMatchObject({ waiting: 2, asking: 0 });
    expect(watchedFolder('p1')).toBe(watchedFolder('p1'));
    s.put('a.jpg', 'aaaa', 5);
    folder.recheck();
    await s.tick();
    await folder.idle();
    await s.tick();
    await folder.idle();
    expect(watchedFolder('p1')).toMatchObject({ waiting: 2, asking: 1 });
  });

  it('is empty for a project with no folder switched on', () => {
    expect(watchedFolder('nope')).toBeNull();
  });
});
