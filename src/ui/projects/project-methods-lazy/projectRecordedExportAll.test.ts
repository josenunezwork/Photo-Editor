import { unzipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { RecordedProjectRasterV1, RecordedProjectRunRowV1 } from '@/lib/automation/recorded/recordedProjectRun';

import {
  EXPORT_ALL_COPY,
  exportAllAvailable,
  exportAllRecordedReady,
  recordedExportFileName,
  type ExportAllDeps,
  type ExportAllDirectory,
} from './projectRecordedExportAll';

const ready = (photoId: string): RecordedProjectRunRowV1 => ({ photoId, holds: [], output: { sourceDigest: 's' + photoId, outputDigest: 'o' + photoId } });
const held: RecordedProjectRunRowV1 = { photoId: 'h', holds: [{ key: 'people' } as never], output: null };
const raster: RecordedProjectRasterV1 = { width: 1, height: 1, data: new Uint8Array([1, 2, 3, 255]) };

/** Behaves like a File System Access folder: lookups throw NotFoundError, bytes land on close, abort drops the swap file. */
function folder(seed: Record<string, number[]> = {}, failWriteOn?: string) {
  const files = new Map<string, Uint8Array>(Object.entries(seed).map(([k, v]) => [k, new Uint8Array(v)]));
  const open = new Set<string>();
  const handle = (name: string) => ({
    kind: 'file',
    async getFile() { return new Blob([new Uint8Array(files.get(name) ?? [])]); },
    async createWritable() {
      const parts: Uint8Array[] = [];
      open.add(name);
      return {
        async write(data: Blob) { if (name === failWriteOn) throw new Error('disk full'); parts.push(new Uint8Array(await data.arrayBuffer())); },
        async close() { open.delete(name); files.set(name, parts[0] ?? new Uint8Array()); },
        async abort() { open.delete(name); },
      };
    },
  });
  const directory = {
    async getFileHandle(name: string, options?: { create?: boolean }) {
      if (/[\\/]/.test(name) || name === '.' || name === '..' || new TextEncoder().encode(name).length > 255) throw new TypeError('Name is not allowed.');
      if (!files.has(name)) {
        if (!options?.create) throw new DOMException('missing', 'NotFoundError');
        files.set(name, new Uint8Array());
      }
      return handle(name);
    },
    async removeEntry(name: string) { files.delete(name); },
  } as unknown as ExportAllDirectory;
  return { files, directory, open };
}

function deps(overrides: Partial<ExportAllDeps> & { reproduced?: string[] } = {}) {
  const reproduced = overrides.reproduced ?? [];
  const downloads: { blob: Blob; name: string }[] = [];
  const progress: [number, number][] = [];
  const base: ExportAllDeps = {
    reproduce: async row => { reproduced.push(row.photoId); return raster; },
    encode: () => new Uint8Array([9, 9]),
    title: id => ({ a: 'Shoe.jpg', b: 'Shoe.jpg', h: 'Held' } as Record<string, string>)[id] ?? id,
    download: (blob, name) => downloads.push({ blob, name }),
    onProgress: (done, total) => progress.push([done, total]),
    signal: new AbortController().signal,
  };
  return { deps: { ...base, ...overrides }, downloads, progress, reproduced };
}

describe('exportAllRecordedReady', () => {
  it('writes exactly the ready photos into the chosen folder, never the held one', async () => {
    const { files, directory } = folder();
    const { deps: d, reproduced, progress } = deps({ pickDirectory: async () => directory });
    const result = await exportAllRecordedReady([ready('a'), held, ready('b')], d);
    expect([...files.keys()]).toEqual(['Shoe-result.png', 'Shoe-result (2).png']);
    expect(reproduced).toEqual(['a', 'b']);
    expect(progress.at(-1)).toEqual([2, 2]);
    expect(result).toMatchObject({ kind: 'folder', written: 2, skipped: [], cancelled: false });
    expect(EXPORT_ALL_COPY.done(result)).toBe('Exported 2 photos to the folder.');
  });

  it('downloads one zip with exactly the ready photos when no folder picker exists', async () => {
    const { deps: d, downloads } = deps();
    const result = await exportAllRecordedReady([ready('a'), held, ready('b')], d);
    expect(downloads).toHaveLength(1);
    expect(downloads[0]!.name).toMatch(/\.zip$/);
    const entries = unzipSync(new Uint8Array(await downloads[0]!.blob.arrayBuffer()));
    expect(Object.keys(entries)).toEqual(['Shoe-result.png', 'Shoe-result (2).png']);
    expect(result).toMatchObject({ kind: 'zip', written: 2, cancelled: false });
  });

  it('skips a photo whose digests no longer match, with a reason', async () => {
    const { deps: d, downloads } = deps({ reproduce: async row => row.photoId === 'b' ? null : raster });
    const result = await exportAllRecordedReady([ready('a'), ready('b')], d);
    expect(result.written).toBe(1);
    expect(result.skipped).toEqual([{ photoId: 'b', reason: 'changed' }]);
    expect(Object.keys(unzipSync(new Uint8Array(await downloads[0]!.blob.arrayBuffer())))).toEqual(['Shoe-result.png']);
    expect(EXPORT_ALL_COPY.done(result)).toBe('Exported 1 photo as a zip. 1 skipped because it changed since the run.');
  });

  it('cancel after the first file stops: one file in the folder, and no zip at all', async () => {
    const controller = new AbortController();
    const { files, directory } = folder();
    const first = deps({ pickDirectory: async () => directory, signal: controller.signal,
      onProgress: done => { if (done === 1) controller.abort(); } });
    const result = await exportAllRecordedReady([ready('a'), ready('b'), ready('c')], first.deps);
    expect(files.size).toBe(1);
    expect(result).toMatchObject({ written: 1, cancelled: true });

    const zipController = new AbortController();
    const zip = deps({ signal: zipController.signal, onProgress: done => { if (done === 1) zipController.abort(); } });
    const zipResult = await exportAllRecordedReady([ready('a'), ready('b')], zip.deps);
    expect(zip.downloads).toHaveLength(0);
    expect(zipResult.cancelled).toBe(true);
  });

  it('is unavailable with no ready photos', () => {
    expect(exportAllAvailable([held])).toBe(false);
    expect(exportAllAvailable([held, ready('a')])).toBe(true);
  });
  it('never overwrites a file already in the picked folder; the new one takes a free name', async () => {
    const { files, directory } = folder({ 'Shoe-result.png': [7, 7, 7] });
    const { deps: d } = deps({ pickDirectory: async () => directory });
    await exportAllRecordedReady([ready('a')], d);
    expect([...files.get('Shoe-result.png')!]).toEqual([7, 7, 7]);
    expect([...files.get('Shoe-result (2).png')!]).toEqual([9, 9]);
  });

  it('a very long title or a C1 control character still exports every photo to the folder', async () => {
    const { files, directory } = folder();
    const titles: Record<string, string> = { a: 'p'.repeat(250) + '.jpg', b: 'Bad\u0085Name.jpg', c: '\u6f22'.repeat(100) + '.jpg' };
    const { deps: d } = deps({ pickDirectory: async () => directory, title: id => titles[id]! });
    const result = await exportAllRecordedReady([ready('a'), ready('b'), ready('c')], d);
    expect(result).toMatchObject({ written: 3 });
    expect(files.size).toBe(3);
    for (const name of files.keys()) expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(255);
  });

  it('a title with a path separator still exports every photo to the folder', async () => {
    const { files, directory } = folder();
    const { deps: d } = deps({ pickDirectory: async () => directory, title: id => ({ a: 'First.jpg', b: 'Sets/Red: Shoe.jpg', c: 'Third.jpg' } as Record<string, string>)[id]! });
    const result = await exportAllRecordedReady([ready('a'), ready('b'), ready('c')], d);
    expect(result).toMatchObject({ written: 3 });
    expect(files.size).toBe(3);
  });

  it('zip entry names never carry a path', async () => {
    const { deps: d, downloads } = deps({ title: id => ({ a: '../../outside.jpg', b: 'Sets/Red Shoe.jpg' } as Record<string, string>)[id]! });
    await exportAllRecordedReady([ready('a'), ready('b')], d);
    const names = Object.keys(unzipSync(new Uint8Array(await downloads[0]!.blob.arrayBuffer())));
    expect(names).toHaveLength(2);
    expect(names.filter(name => /[\\/]/.test(name))).toEqual([]);
  });

  it('a failed write leaves no open half-written file and skips only that photo', async () => {
    const { directory, open } = folder({}, 'Shoe-result.png');
    const { deps: d } = deps({ pickDirectory: async () => directory });
    const result = await exportAllRecordedReady([ready('a')], d);
    expect(result).toMatchObject({ written: 0, skipped: [{ photoId: 'a', reason: 'write' }] });
    expect([...open]).toEqual([]);
  });

  it('one failing write does not stop the other photos and the done line says why', async () => {
    const { files, directory } = folder({}, 'Two-result.png');
    const { deps: d } = deps({ pickDirectory: async () => directory, title: id => ({ a: 'One', b: 'Two', c: 'Three' } as Record<string, string>)[id]! });
    const result = await exportAllRecordedReady([ready('a'), ready('b'), ready('c')], d);
    expect(result).toMatchObject({ written: 2, skipped: [{ photoId: 'b', reason: 'write' }] });
    expect([...files.keys()].sort()).toEqual(['One-result.png', 'Three-result.png']);
    expect(EXPORT_ALL_COPY.done(result)).toBe('Exported 2 photos to the folder. 1 could not be saved.');
  });

  it('long titles sharing a prefix export twice into one folder without a name over the limit', async () => {
    const titles: Record<string, string> = { a: 'p'.repeat(250) + '-front.jpg', b: 'p'.repeat(250) + '-back.jpg', c: 'Third.jpg' };
    const { files, directory } = folder();
    const { deps: d } = deps({ pickDirectory: async () => directory, title: id => titles[id]! });
    const rows = [ready('a'), ready('b'), ready('c')];
    expect(await exportAllRecordedReady(rows, d)).toMatchObject({ written: 3, skipped: [] });
    expect(await exportAllRecordedReady(rows, d)).toMatchObject({ written: 3, skipped: [] });
    expect(files.size).toBe(6);
    expect([...files.keys()].filter(name => new TextEncoder().encode(name).length > 255)).toEqual([]);
  });

  it('when every photo is skipped no zip is made and the line does not claim one', async () => {
    const { deps: d, downloads } = deps({ reproduce: async () => null });
    const result = await exportAllRecordedReady([ready('a'), ready('b')], d);
    expect(downloads).toHaveLength(0);
    expect(EXPORT_ALL_COPY.done(result)).toBe('Nothing was exported. 2 skipped because they changed since the run.');
  });

  it('the zip does not keep the encoded arrays: each is copied into a blob part as it is added', async () => {
    const encoded: Uint8Array[] = [];
    const { deps: d, downloads } = deps({ encode: () => { const bytes = new Uint8Array([9, 9]); encoded.push(bytes); return bytes; },
      onProgress: () => { encoded.at(-1)!.fill(0); } });
    await exportAllRecordedReady([ready('a'), ready('b')], d);
    const entries = unzipSync(new Uint8Array(await downloads[0]!.blob.arrayBuffer()));
    expect(Object.values(entries).map(bytes => [...bytes])).toEqual([[9, 9], [9, 9]]);
  });

  describe('with origin-private storage', () => {
    /** An OPFS stand-in: staged files are listed, writes are logged in order, a removed entry is gone. */
    function opfs(options: { failWrite?: boolean; noWritable?: boolean } = {}) {
      const files = new Map<string, Uint8Array[]>();
      const log: string[] = [];
      const staging = {
        async getFileHandle(name: string) {
          files.set(name, []);
          return {
            async createWritable() {
              if (options.noWritable) throw new Error('no writable');
              return {
                async write(data: Uint8Array) {
                  if (options.failWrite) throw new Error('disk full');
                  files.get(name)!.push(new Uint8Array(data));
                  log.push('write');
                },
                async close() { log.push('close'); },
                async abort() { log.push('abort'); },
              };
            },
            async getFile() {
              const chunks = files.get(name)!;
              return new File(chunks as BlobPart[], name, { type: 'application/zip' });
            },
          };
        },
        async removeEntry(name: string) { files.delete(name); log.push('remove'); },
        async *entries() { for (const name of files.keys()) yield [name, {}] as const; },
      };
      const root = { async getDirectoryHandle() { return staging; } };
      return { files, log, storage: { getDirectory: async () => root } as unknown as StorageManager };
    }

    it('streams zip bytes to the staged file while photos render, then downloads that file', async () => {
      const store = opfs();
      let rendered = 0;
      let writesBeforeLast = -1;
      const { deps: d, downloads } = deps({
        storage: store.storage,
        reproduce: async () => {
          rendered += 1;
          if (rendered === 3) writesBeforeLast = store.log.filter(entry => entry === 'write').length;
          return raster;
        },
      });
      const result = await exportAllRecordedReady([ready('a'), ready('b'), ready('c')], d);
      expect(writesBeforeLast).toBeGreaterThan(0);
      expect(downloads).toHaveLength(1);
      expect(downloads[0]!.name).toBe('ready-photos.zip');
      expect(downloads[0]!.blob).toBeInstanceOf(File);
      const entries = unzipSync(new Uint8Array(await downloads[0]!.blob.arrayBuffer()));
      expect(Object.keys(entries)).toEqual(['Shoe-result.png', 'Shoe-result (2).png', 'c-result.png']);
      expect(Object.values(entries).map(bytes => [...bytes])).toEqual([[9, 9], [9, 9], [9, 9]]);
      expect(result).toMatchObject({ kind: 'zip', written: 3, cancelled: false });
      expect(store.files.size).toBe(1);
    });

    it('cancel after the first photo removes the staged file and offers no download', async () => {
      const controller = new AbortController();
      const store = opfs();
      const { deps: d, downloads } = deps({ storage: store.storage, signal: controller.signal,
        onProgress: done => { if (done === 1) controller.abort(); } });
      const result = await exportAllRecordedReady([ready('a'), ready('b')], d);
      expect(downloads).toHaveLength(0);
      expect(store.files.size).toBe(0);
      expect(result).toMatchObject({ kind: 'zip', written: 0, cancelled: true });
    });

    it('a write error removes the staged file and rejects like the in-memory path', async () => {
      const store = opfs({ failWrite: true });
      const { deps: d, downloads } = deps({ storage: store.storage });
      await expect(exportAllRecordedReady([ready('a'), ready('b')], d)).rejects.toThrow();
      expect(downloads).toHaveLength(0);
      expect(store.files.size).toBe(0);
    });

    it('falls back to the in-memory zip when storage is missing or cannot write', async () => {
      for (const storage of [undefined, opfs({ noWritable: true }).storage]) {
        const { deps: d, downloads } = deps({ storage });
        await exportAllRecordedReady([ready('a'), ready('b')], d);
        expect(downloads[0]!.blob).not.toBeInstanceOf(File);
        expect(Object.keys(unzipSync(new Uint8Array(await downloads[0]!.blob.arrayBuffer())))).toEqual(['Shoe-result.png', 'Shoe-result (2).png']);
      }
    });
  });
});

interface StagedHooks {
  write?: (data: Uint8Array, index: number) => Promise<void> | void;
  close?: () => Promise<void> | void;
}
function stagedOpfs(hooks: StagedHooks = {}, seed: string[] = []) {
  const files = new Map<string, Uint8Array[]>(seed.map(name => [name, []]));
  const log: string[] = [];
  let landed = 0;
  let writes = 0;
  const staging = {
    async getFileHandle(name: string) {
      files.set(name, []);
      return {
        async createWritable() {
          return {
            async write(data: Uint8Array) {
              await hooks.write?.(data, writes++);
              files.get(name)?.push(new Uint8Array(data));
              landed += data.byteLength;
              log.push('write');
            },
            async close() { await hooks.close?.(); log.push('close'); },
            async abort() { log.push('abort'); },
          };
        },
        async getFile() { return new File(files.get(name)! as BlobPart[], name, { type: 'application/zip' }); },
      };
    },
    async removeEntry(name: string) { files.delete(name); log.push('remove:' + name); },
    async *entries() { for (const name of [...files.keys()]) yield [name, {}] as const; },
  };
  const root = { async getDirectoryHandle() { return staging; } };
  return { files, log, landed: () => landed, storage: { getDirectory: async () => root } as unknown as StorageManager };
}
function stagedDeps(overrides: Partial<ExportAllDeps> = {}) {
  const downloads: { blob: Blob; name: string }[] = [];
  const base: ExportAllDeps = {
    reproduce: async () => raster,
    encode: () => new Uint8Array([9, 9]),
    title: id => id,
    download: (blob, name) => downloads.push({ blob, name }),
    onProgress: () => {},
    signal: new AbortController().signal,
  };
  return { deps: { ...base, ...overrides }, downloads };
}
const stagedRows = (n: number) => Array.from({ length: n }, (_, i) => ready('p' + i));

afterEach(() => { vi.useRealTimers(); });

describe('staged zip: review round 1 cases', () => {
  it('A memory: a writer slower than the render loop must not let the whole zip queue in memory', async () => {
    const PHOTO = 1024 * 1024;
    const N = 40;
    // Each disk write takes one macrotask; each render resolves in a microtask.
    const store = stagedOpfs({ write: () => new Promise<void>(resolve => setTimeout(resolve, 0)) });
    let encoded = 0;
    let worstBacklog = 0;
    const { deps: d, downloads } = stagedDeps({
      storage: store.storage,
      reproduce: async () => { worstBacklog = Math.max(worstBacklog, encoded - store.landed()); return raster; },
      encode: () => { encoded += PHOTO; return new Uint8Array(PHOTO); },
    });
    await exportAllRecordedReady(stagedRows(N), d);
    expect(downloads).toHaveLength(1);
    // Bounded means a couple of photos at most are waiting for the disk, whatever N is.
    expect(worstBacklog).toBeLessThanOrEqual(2 * PHOTO);
  });

  it('B cancel while the staged file is being flushed/closed offers no zip', async () => {
    const controller = new AbortController();
    const store = stagedOpfs({ close: () => { controller.abort(); } });
    const { deps: d, downloads } = stagedDeps({ storage: store.storage, signal: controller.signal });
    const result = await exportAllRecordedReady(stagedRows(2), d);
    expect(downloads).toHaveLength(0);
    expect(result.cancelled).toBe(true);
    expect(store.files.size).toBe(0);
  });

  it('C bytes: staged and in-memory zips are byte-identical', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-13T10:00:00Z'));
    const store = stagedOpfs();
    const a = stagedDeps({ storage: store.storage });
    const b = stagedDeps();
    await exportAllRecordedReady(stagedRows(5), a.deps);
    await exportAllRecordedReady(stagedRows(5), b.deps);
    const x = new Uint8Array(await a.downloads[0]!.blob.arrayBuffer());
    const y = new Uint8Array(await b.downloads[0]!.blob.arrayBuffer());
    expect(Buffer.from(x).equals(Buffer.from(y))).toBe(true);
    expect(Object.keys(unzipSync(x))).toEqual(Object.keys(unzipSync(y)));
  });

  it('D prune: only stale entries go; fresh, in-flight and foreign names stay', async () => {
    const now = Date.now();
    const stale = `${now - 25 * 3600_000}-aaaa.zip`;
    const fresh = `${now - 23 * 3600_000}-bbbb.zip`;
    const store = stagedOpfs({}, [stale, fresh, 'notes.txt', '-odd', '12']);
    const { deps: d } = stagedDeps({ storage: store.storage });
    await exportAllRecordedReady(stagedRows(1), d);
    expect(store.files.has(stale)).toBe(false);
    expect(store.files.has(fresh)).toBe(true);
    expect(store.files.has('notes.txt')).toBe(true);
    expect([store.files.has('-odd'), store.files.has('12')]).toEqual([true, true]);
  });

  it('E errors: reproduce throw, download throw, close throw all remove the staged file', async () => {
    for (const variant of ['reproduce', 'download', 'close'] as const) {
      const store = stagedOpfs(variant === 'close' ? { close: () => { throw new Error('close'); } } : {});
      let n = 0;
      const { deps: d } = stagedDeps({
        storage: store.storage,
        reproduce: async () => { if (variant === 'reproduce' && ++n === 2) throw new Error('boom'); return raster; },
        download: () => { if (variant === 'download') throw new Error('dl'); },
      });
      await expect(exportAllRecordedReady(stagedRows(3), d)).rejects.toThrow();
      expect([variant, store.files.size]).toEqual([variant, 0]);
    }
  });

  it('F nothing written / already aborted: no staged file stays', async () => {
    const store = stagedOpfs();
    const c = new AbortController(); c.abort();
    await exportAllRecordedReady(stagedRows(2), stagedDeps({ storage: store.storage, signal: c.signal }).deps);
    await exportAllRecordedReady(stagedRows(2), stagedDeps({ storage: store.storage, reproduce: async () => null }).deps);
    await exportAllRecordedReady([], stagedDeps({ storage: store.storage }).deps);
    expect(store.files.size).toBe(0);
  });

  it('G a disk write failing part-way stops rendering the remaining photos', async () => {
    const store = stagedOpfs({ write: (_d, i) => { if (i === 1) throw new Error('QuotaExceededError'); } });
    let rendered = 0;
    const { deps: d } = stagedDeps({ storage: store.storage, reproduce: async () => { rendered += 1; await new Promise(r => setTimeout(r, 0)); return raster; } });
    await expect(exportAllRecordedReady(stagedRows(30), d)).rejects.toThrow();
    expect(store.files.size).toBe(0);
    expect(rendered).toBeLessThan(30);
  });

  it('H cancel returns even when a disk write is stuck', async () => {
    const controller = new AbortController();
    const store = stagedOpfs({ write: () => new Promise<void>(() => {}) });
    const { deps: d } = stagedDeps({ storage: store.storage, signal: controller.signal, onProgress: done => { if (done === 1) controller.abort(); } });
    const outcome = await Promise.race([
      exportAllRecordedReady(stagedRows(3), d).then(() => 'returned'),
      new Promise(resolve => setTimeout(() => resolve('hung'), 500)),
    ]);
    expect(outcome).toBe('returned');
  });

  const stuckStore = () => stagedOpfs({ write: () => new Promise<void>(() => {}) });
  const raceRun = (run: Promise<unknown>) => Promise.race([
    run.then(() => 'returned', () => 'rejected'),
    new Promise(resolve => setTimeout(() => resolve('hung'), 500)),
  ]);

  it('H2 cancel returns when a disk write is stuck and photos exceed the queue cap', async () => {
    const controller = new AbortController();
    const { deps: d, downloads } = stagedDeps({ storage: stuckStore().storage, signal: controller.signal, encode: () => new Uint8Array(2 * 1024 * 1024) });
    const run = exportAllRecordedReady(stagedRows(3), d);
    setTimeout(() => controller.abort(), 20);
    expect(await raceRun(run)).toBe('returned');
    expect(downloads).toHaveLength(0);
  });

  it('H3 cancel returns when a disk write is stuck while finish waits', async () => {
    const controller = new AbortController();
    const { deps: d, downloads } = stagedDeps({ storage: stuckStore().storage, signal: controller.signal });
    const run = exportAllRecordedReady(stagedRows(3), d);
    setTimeout(() => controller.abort(), 20);
    expect(await raceRun(run)).toBe('returned');
    expect(downloads).toHaveLength(0);
  });
});

describe('recordedExportFileName', () => {
  it('is the name the bulk export gives a photo with no name clash', async () => {
    expect(recordedExportFileName('Red Shoe 01.png')).toBe('Red Shoe 01-result.png');
    expect(recordedExportFileName('Shoe.jpg')).toBe('Shoe-result.png');
    const { files, directory } = folder();
    await exportAllRecordedReady([ready('c')], deps({ pickDirectory: async () => directory, title: () => 'Red Shoe 01.png' }).deps);
    expect([...files.keys()]).toEqual([recordedExportFileName('Red Shoe 01.png')]);
  });

  it('exports role-method rows the same way: held skipped, a changed photo counted', async () => {
    const roleRow = (photoId: string, output: boolean) => ({ photoId, confidence: { tier: 'auto-pass', reasons: [] },
      output: output ? { sourceDigest: 's', outputDigest: 'o' } : null });
    const { files, directory } = folder();
    const { deps: d } = deps({ pickDirectory: async () => directory });
    const result = await exportAllRecordedReady([roleRow('a', true), roleRow('h', false), roleRow('x', true)],
      { ...d, reproduce: async row => row.photoId === 'x' ? null : raster });
    expect([...files.keys()]).toEqual(['Shoe-result.png']);
    expect(result).toMatchObject({ kind: 'folder', written: 1, total: 2, skipped: [{ photoId: 'x', reason: 'changed' }] });
  });
});
