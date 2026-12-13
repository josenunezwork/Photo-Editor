import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import type { RecordedProjectRasterV1, RecordedProjectRunRowV1 } from '@/lib/automation/recorded/recordedProjectRun';

import {
  EXPORT_ALL_COPY,
  exportAllAvailable,
  exportAllRecordedReady,
  type ExportAllDeps,
  type ExportAllDirectory,
} from './projectRecordedExportAll';

const ready = (photoId: string): RecordedProjectRunRowV1 => ({ photoId, holds: [], output: { sourceDigest: 's' + photoId, outputDigest: 'o' + photoId } });
const held: RecordedProjectRunRowV1 = { photoId: 'h', holds: [{ key: 'people' } as never], output: null };
const raster: RecordedProjectRasterV1 = { width: 1, height: 1, data: new Uint8Array([1, 2, 3, 255]) };

function folder() {
  const files = new Map<string, Uint8Array>();
  const directory: ExportAllDirectory = {
    async getFileHandle(name) {
      return { async createWritable() {
        const parts: Uint8Array[] = [];
        return { async write(data: Blob) { parts.push(new Uint8Array(await data.arrayBuffer())); },
          async close() { files.set(name, parts[0] ?? new Uint8Array()); } };
      } };
    },
  };
  return { files, directory };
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
});
