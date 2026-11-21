import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';

import { runControlledProjectExport } from '@/lib/library/batchExport';
import { PROJECT_EXPORT_DELIVERY_COPY } from '@/lib/library/batchExportCopy';
import type { LibraryDocumentRef } from '@/lib/library/types';

import {
  createDownloadsDeliverer,
  createFolderDelivery,
  createZipDelivery,
  resetSessionDownloadedNamesForTests,
} from './batchExportDelivery';
import { createStoredZip } from './storedZip';

const MiB = 1024 * 1024;

function memorySink() {
  let position = 0;
  let end = 0;
  const bytes = new Uint8Array(2 * MiB);
  return {
    bytes: () => bytes.subarray(0, end),
    write: async (chunk: Uint8Array) => {
      bytes.set(chunk, position);
      position += chunk.length;
      end = Math.max(end, position);
    },
    rewind: async (offset: number) => { position = end = offset; },
  };
}

describe('batch ZIP delivery', () => {
  it('writes 300 entries incrementally with backpressure and bounded payload chunks', async () => {
    const sink = memorySink();
    const write = vi.fn(sink.write);
    const zip = createStoredZip({ ...sink, write });
    for (let index = 0; index < 300; index++) {
      await zip.add(`photo-${index}.jpg`, new Blob([String(index).padStart(4096, '0')]), () => true);
    }
    expect(write.mock.calls.length).toBeGreaterThan(300);
    await zip.finish();
    const entries = unzipSync(sink.bytes());
    expect(Object.keys(entries)).toHaveLength(300);
    for (let index = 0; index < 300; index++) {
      expect(strFromU8(entries[`photo-${index}.jpg`]!)).toBe(String(index).padStart(4096, '0'));
    }

    const large = new Blob([new Uint8Array(6 * MiB)]);
    const slice = vi.spyOn(large, 'slice');
    const fullRead = vi.spyOn(large, 'arrayBuffer');
    let resume!: () => void;
    let started!: () => void;
    const firstPayload = new Promise<void>(resolve => { started = resolve; });
    const blocked = new Promise<void>(resolve => { resume = resolve; });
    const backpressured = createStoredZip({
      write: async chunk => {
        expect(chunk.length).toBeLessThanOrEqual(MiB);
        if (chunk.length === MiB && slice.mock.calls.length === 1) {
          started();
          await blocked;
        }
      },
      rewind: vi.fn(),
    });
    const pending = backpressured.add('large.jpg', large, () => true);
    await firstPayload;
    expect(slice).toHaveBeenCalledTimes(1);
    resume();
    await pending;
    await backpressured.finish();
    expect(slice).toHaveBeenCalledTimes(6);
    expect(fullRead).not.toHaveBeenCalled();
  });

  it('rolls back a partially written entry after a read failure and accepts the next photo', async () => {
    const sink = memorySink();
    const zip = createStoredZip(sink);
    const broken = new Blob([new Uint8Array(MiB + 1)]);
    const slice = broken.slice.bind(broken);
    vi.spyOn(broken, 'slice').mockImplementation((start, end) => {
      const chunk = slice(start, end);
      if (start === MiB) vi.spyOn(chunk, 'arrayBuffer').mockRejectedValue(new Error('Source disappeared'));
      return chunk;
    });
    await zip.add('first.jpg', new Blob(['first']), () => true);
    await expect(zip.add('broken.jpg', broken, () => true)).rejects.toThrow('Source disappeared');
    await zip.add('last.jpg', new Blob(['last']), () => true);
    await zip.finish();
    const entries = unzipSync(sink.bytes());
    expect(Object.keys(entries)).toEqual(['first.jpg', 'last.jpg']);
    expect(strFromU8(entries['last.jpg']!)).toBe('last');
  });
});

describe('batch folder delivery', () => {
  it('adds suffixes for existing files and directories while preserving pre-existing bytes', async () => {
    const existing = new Map<string, string | null>([['photo.jpg', 'original'], ['PHOTO (2).JPG', null]]);
    const directory = {
      async *keys() { yield* existing.keys(); },
      async getFileHandle(name: string, options?: FileSystemGetFileOptions) {
        if (!existing.has(name) && !options?.create) throw new DOMException('Missing', 'NotFoundError');
        if (existing.get(name) === null) throw new DOMException('Directory', 'TypeMismatchError');
        if (!existing.has(name)) existing.set(name, '');
        return {
          getFile: async () => new File([existing.get(name) ?? ''], name, { lastModified: 1 }),
          createWritable: async () => {
            let pending = '';
            return {
              write: async (file: Blob) => { pending = await file.text(); },
              close: async () => { existing.set(name, pending); },
              abort: async () => {},
            };
          },
        };
      },
    } as unknown as FileSystemDirectoryHandle;
    const folder = await createFolderDelivery(directory);
    await folder.write(new File(['one'], 'photo.jpg'), 'photo.jpg', () => true);
    await folder.write(new File(['two'], 'photo.jpg'), 'photo.jpg', () => true);
    expect([...existing]).toEqual([
      ['photo.jpg', 'original'], ['PHOTO (2).JPG', null], ['photo (3).jpg', 'one'], ['photo (4).jpg', 'two'],
    ]);
  });

  it('records de-collided filenames and writes the optional export-list.csv manifest at finish', async () => {
    const existing = new Map<string, string | null>([['61362GY-A.jpg', 'already-here']]);
    const directory = {
      async *keys() { yield* existing.keys(); },
      async getFileHandle(name: string, options?: FileSystemGetFileOptions) {
        if (!existing.has(name) && !options?.create) throw new DOMException('Missing', 'NotFoundError');
        if (!existing.has(name)) existing.set(name, '');
        return {
          getFile: async () => new File([existing.get(name) ?? ''], name, { lastModified: 1 }),
          createWritable: async () => {
            let pending = '';
            return {
              write: async (file: Blob) => { pending = await file.text(); },
              close: async () => { existing.set(name, pending); },
              abort: async () => {},
            };
          },
        };
      },
    } as unknown as FileSystemDirectoryHandle;

    const writtenNames: [string, string][] = [];
    const folder = await createFolderDelivery(directory, {
      onFileWritten: (planned, actual) => writtenNames.push([planned, actual]),
      buildManifest: () =>
        new File(
          [writtenNames.map(([, actual]) => `${actual},61362GY-A,800x800`).join('\n')],
          'export-list.csv',
          { type: 'text/csv' },
        ),
    });
    await folder.write(new File(['img'], '61362GY-A.jpg'), '61362GY-A.jpg', () => true);
    await folder.finish?.(() => true);

    expect(writtenNames).toEqual([['61362GY-A.jpg', '61362GY-A (2).jpg']]);
    expect(existing.get('export-list.csv')).toBe('61362GY-A (2).jpg,61362GY-A,800x800');
  });
});

describe('batch Downloads delivery', () => {
  it('makes duplicate download names unique before handing them to the browser so the CSV manifest matches saved files', async () => {
    resetSessionDownloadedNamesForTests();
    const handedOver: { name: string; text: string }[] = [];
    const download = async (_blob: Blob, fileName: string) => {
      handedOver.push({ name: fileName, text: await _blob.text() });
    };

    const recordedBatch1: string[] = [];
    const batch1 = createDownloadsDeliverer(
      (blob, fileName) => { void download(blob, fileName); },
      {
        plannedNames: ['61362GY-A.jpg', 'cafe\u0301.jpg', 'caf\u00e9.jpg'],
        onFileWritten: (_planned, actual) => recordedBatch1.push(actual),
        buildManifest: () => new File([recordedBatch1.join('\n')], 'export-list.csv', { type: 'text/csv' }),
      },
    );
    batch1.download(new File(['locker-1'], '61362GY-A.jpg'), '61362GY-A.jpg');
    batch1.download(new File(['nfd'], 'cafe\u0301.jpg'), 'cafe\u0301.jpg');
    batch1.download(new File(['nfc'], 'caf\u00e9.jpg'), 'caf\u00e9.jpg');
    batch1.finish();

    // A second Downloads export in the same session avoids colliding with batch 1 AND its own planned names.
    const recordedBatch2: string[] = [];
    const batch2 = createDownloadsDeliverer(
      (blob, fileName) => { void download(blob, fileName); },
      {
        plannedNames: ['61362GY-A.jpg', '61362GY-A (2).jpg'],
        onFileWritten: (_planned, actual) => recordedBatch2.push(actual),
        buildManifest: () => new File([recordedBatch2.join('\n')], 'export-list.csv', { type: 'text/csv' }),
      },
    );
    batch2.download(new File(['locker-repeat'], '61362GY-A.jpg'), '61362GY-A.jpg');
    batch2.download(new File(['locker-second'], '61362GY-A (2).jpg'), '61362GY-A (2).jpg');
    batch2.finish();

    await vi.waitFor(() => expect(handedOver).toHaveLength(7));
    expect(handedOver.map((item) => item.name)).toEqual([
      '61362GY-A.jpg',
      'cafe\u0301.jpg',
      'caf\u00e9 (2).jpg',
      'export-list.csv',
      '61362GY-A (3).jpg',
      '61362GY-A (2).jpg',
      'export-list (2).csv',
    ]);
    expect(handedOver[3]?.text).toBe(['61362GY-A.jpg', 'cafe\u0301.jpg', 'caf\u00e9 (2).jpg'].join('\n'));
    expect(handedOver[6]?.text).toBe(['61362GY-A (3).jpg', '61362GY-A (2).jpg'].join('\n'));
    resetSessionDownloadedNamesForTests();
  });
});

const photos: LibraryDocumentRef[] = ['first', 'unreadable', 'broken', 'last'].map(id => ({
  id, title: id, width: 1, height: 1, layerCount: 1, thumbnail: null,
  addedAt: 0, source: { kind: 'snapshot', tileDocumentId: id },
}));

it('accounts for skipped and failed photos while publishing one ZIP with the rest', async () => {
  const open = vi.fn(async () => {
    const sink = memorySink();
    const zip = createStoredZip(sink);
    return {
      write: async (file: File, name: string, current: () => boolean) => {
        if (name === 'broken.png') throw new Error('Read failed');
        return zip.add(name, file, current);
      },
      finish: async (current: () => boolean) => {
        await zip.finish();
        if (!current()) return false;
        download(Object.keys(unzipSync(sink.bytes())));
        return true;
      },
      dispose,
    };
  });
  const download = vi.fn();
  const dispose = vi.fn();
  const result = await runControlledProjectExport(photos, {
    resolveFile: async ref => ref.id === 'unreadable' ? null : new File([ref.id], ref.title),
    delivery: { kind: 'zip', open },
  }, {
    current: () => true, sourceCurrent: () => true, sourceChangedReason: 'Source changed', progress: vi.fn(),
  });
  expect(download).toHaveBeenCalledExactlyOnceWith(['first.png', 'last.png']);
  expect(dispose).toHaveBeenCalledOnce();
  expect(result.summary.succeeded).toBe(2);
  expect(result.summary.failed).toEqual([{ id: 'broken', title: 'broken', reason: 'Read failed' }]);
  expect(result.delivery?.skipped).toEqual([
    { id: 'unreadable', title: 'unreadable', reason: PROJECT_EXPORT_DELIVERY_COPY.unreadable },
  ]);
});

it('discards the staged ZIP when Stop revokes the final download', async () => {
  let running = true;
  const download = vi.fn();
  const dispose = vi.fn();
  const result = await runControlledProjectExport(photos, {
    resolveFile: async ref => new File([ref.id], ref.title),
    delivery: { kind: 'zip', open: async () => ({
      write: async () => true,
      finish: async current => {
        running = false;
        if (!current()) return false;
        download();
        return true;
      },
      dispose,
    }) },
  }, {
    current: () => running, sourceCurrent: () => true, sourceChangedReason: 'Source changed', progress: vi.fn(),
  });
  expect(download).not.toHaveBeenCalled();
  expect(dispose).toHaveBeenCalledOnce();
  expect(result.termination).toBe('stopped');
  expect(result.summary.succeeded).toBe(0);
  expect(result.delivery?.skipped.map(entry => entry.reason)).toEqual(photos.map(() => PROJECT_EXPORT_DELIVERY_COPY.zipStopped));
});

it.each(['write', 'close'] as const)('aborts and removes the private ZIP on a quota failure at %s', async (stage) => {
  const sink = memorySink();
  const abort = vi.fn(async () => undefined);
  const removeEntry = vi.fn(async () => undefined);
  const getFile = vi.fn();
  const quota = new DOMException('Injected quota refusal.', 'QuotaExceededError');
  let writes = 0;
  const writer = {
    write: async (chunk: Uint8Array) => {
      if (++writes === 5 && stage === 'write') throw quota;
      await sink.write(chunk);
    },
    close: async () => { if (stage === 'close') throw quota; },
    abort,
    truncate: sink.rewind,
    seek: vi.fn(async () => undefined),
  };
  const handle = { createWritable: async () => writer, getFile };
  const directory = { async *keys() {}, getFileHandle: async () => handle, removeEntry };
  vi.stubGlobal('navigator', { storage: { getDirectory: async () => ({ getDirectoryHandle: async () => directory }) } });
  try {
    const outcome = await runControlledProjectExport(photos.slice(0, 2), {
      resolveFile: async ref => new File([ref.id], ref.title),
      delivery: { kind: 'zip', open: () => createZipDelivery('Photos') },
    }, { current: () => true, sourceCurrent: () => true, sourceChangedReason: 'Changed', progress: () => undefined });
    expect(outcome.summary.succeeded).toBe(0);
    expect(outcome.summary.failed.map(entry => entry.id)).toEqual(expect.arrayContaining(['first', 'unreadable']));
    expect(outcome.summary.failed.every(entry => /Exporting this ZIP needs about [\d.]+ B.*Projects/u.test(entry.reason))).toBe(true);
    expect(getFile).not.toHaveBeenCalled();
    expect(abort).toHaveBeenCalledOnce();
    expect(removeEntry).toHaveBeenCalledOnce();
  } finally { vi.unstubAllGlobals(); }
});
