import { strFromU8, unzipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { runControlledProjectExport, type ProjectExportFence } from '@/lib/library/batchExport';
import { BATCH_EXPORT_FAILURE_COPY, BatchExportRefusal, PROJECT_EXPORT_DELIVERY_COPY } from '@/lib/library/batchExportCopy';
import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import { DEFAULT_BATCH_EXPORT_SETTINGS } from '@/lib/library/batchExportSettings';
import * as encoding from '@/lib/export/exportFormats';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { STORAGE_FULL_OPERATION, StorageFullError } from '@/lib/platform/storageFullCopy';

import {
  createDownloadsDeliverer,
  createFolderDelivery,
  createZipDelivery,
  resetSessionDownloadedNamesForTests,
  runConfiguredBatchExport,
} from './batchExportDelivery';
import * as conversion from './convertBatchExportFile';
import * as audit from './batchExportAudit';
import { createStoredZip } from '@/lib/export/storedZip';
import { BATCH_EXPORT_REVIEW_COPY as REVIEW_COPY } from './batchExportReviewCopy';

const ZIP_ERRORS = { writeFailed: REVIEW_COPY.zipWriteFailed, fileNameTooLong: REVIEW_COPY.zipFileNameTooLong };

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
    const zip = createStoredZip({ ...sink, write }, ZIP_ERRORS);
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
    }, ZIP_ERRORS);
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
    const zip = createStoredZip(sink, ZIP_ERRORS);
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
  it('preserves existing files and directories and keeps other planned names available', async () => {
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
    const folder = await createFolderDelivery(directory, { plannedNames: ['photo.jpg', 'photo (3).jpg'] });
    await folder.write(new File(['one'], 'photo.jpg'), 'photo.jpg', () => true);
    await folder.write(new File(['two'], 'photo (3).jpg'), 'photo (3).jpg', () => true);
    expect([...existing]).toEqual([
      ['photo.jpg', 'original'], ['PHOTO (2).JPG', null], ['photo (4).jpg', 'one'], ['photo (3).jpg', 'two'],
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
    await batch1.download(new File(['locker-1'], '61362GY-A.jpg'), '61362GY-A.jpg');
    await batch1.download(new File(['nfd'], 'cafe\u0301.jpg'), 'cafe\u0301.jpg');
    await batch1.download(new File(['nfc'], 'caf\u00e9.jpg'), 'caf\u00e9.jpg');
    await batch1.finish();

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
    await batch2.download(new File(['locker-repeat'], '61362GY-A.jpg'), '61362GY-A.jpg');
    await batch2.download(new File(['locker-second'], '61362GY-A (2).jpg'), '61362GY-A (2).jpg');
    await batch2.finish();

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
    const zip = createStoredZip(sink, ZIP_ERRORS);
    return {
      write: async (file: File, name: string, current: ProjectExportFence) => {
        if (name === 'broken.png') throw new Error('Read failed');
        return zip.add(name, file, current);
      },
      finish: async (current: ProjectExportFence) => {
        await zip.finish();
        if (!await current()) return false;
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
        if (!await current()) return false;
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
    expect(outcome.summary.failed.every(entry => /this ZIP was not exported\..*Projects.*about [\d.]+ B needed/u.test(entry.reason))).toBe(true);
    expect(getFile).not.toHaveBeenCalled();
    expect(abort).toHaveBeenCalledOnce();
    expect(removeEntry).toHaveBeenCalledOnce();
  } finally { vi.unstubAllGlobals(); }
});

it('removes a closed private ZIP if the asynchronous source check revokes download', async () => {
  const sink = memorySink();
  const removeEntry = vi.fn(async () => undefined);
  const download = vi.spyOn(encoding, 'downloadBlob').mockImplementation(() => undefined);
  const getFile = vi.fn(async () => new File([new Uint8Array(sink.bytes())], 'Photos.zip'));
  const writer = {
    write: sink.write,
    close: vi.fn(async () => undefined),
    abort: vi.fn(async () => undefined),
    truncate: sink.rewind,
    seek: vi.fn(async () => undefined),
  };
  const handle = { createWritable: async () => writer, getFile };
  const directory = { async *keys() {}, getFileHandle: async () => handle, removeEntry };
  vi.stubGlobal('navigator', { storage: { getDirectory: async () => ({ getDirectoryHandle: async () => directory }) } });
  try {
    const delivery = await createZipDelivery('Photos');
    const current = async () => getFile.mock.calls.length === 0;
    expect(await delivery.write(new File(['photo'], 'photo.jpg'), 'photo.jpg', current)).toBe(true);
    expect(await delivery.finish?.(current)).toBe(false);
    await delivery.dispose?.();
    expect(writer.close).toHaveBeenCalledOnce();
    expect(writer.abort).not.toHaveBeenCalled();
    expect(getFile).toHaveBeenCalledOnce();
    expect(download).not.toHaveBeenCalled();
    expect(removeEntry).toHaveBeenCalledOnce();
  } finally {
    download.mockRestore();
    vi.unstubAllGlobals();
  }
});

it.each(['stop', 'csv-error', 'csv-quota'] as const)('keeps folder saves in the receipt after %s', async (ending) => {
  let running = true;
  const quota = new StorageFullError(STORAGE_FULL_OPERATION.exportFile, 160, undefined, 'drive');
  const finish = vi.fn(async () => { throw ending === 'csv-quota' ? quota : new Error('CSV write failed'); });
  const result = await runControlledProjectExport(photos.slice(0, 2), {
    resolveFile: async ref => new File([ref.id], ref.title),
    delivery: { kind: 'folder', open: async () => ({
      write: async () => {
        if (ending === 'stop') running = false;
        return true;
      },
      finish,
    }) },
  }, {
    current: () => running, sourceCurrent: () => true, sourceChangedReason: 'Source changed', progress: vi.fn(),
  });
  expect(result.summary.succeeded).toBe(ending === 'stop' ? 1 : 2);
  expect(result.summary.failed).toEqual([]);
  expect(result.delivery?.written).toEqual(ending === 'stop' ? ['first'] : ['first', 'unreadable']);
  expect(result.termination).toBe(ending === 'stop' ? 'stopped' : 'completed');
  if (ending === 'stop') {
    expect(finish).not.toHaveBeenCalled();
    expect(result.manifestIssue).toBe('stopped');
  } else {
    expect(result.manifestIssue).toEqual(ending === 'csv-quota' ? { storageFull: quota.message } : 'failed');
  }
});

it('reports a stopped CSV after every folder photo was already saved', async () => {
  let running = true;
  const result = await runControlledProjectExport(photos.slice(0, 2), {
    resolveFile: async ref => new File([ref.id], ref.title),
    delivery: { kind: 'folder', open: async () => ({
      write: async () => true,
      finish: async () => {
        running = false;
        return false;
      },
    }) },
  }, {
    current: () => running, sourceCurrent: () => true, sourceChangedReason: 'Source changed', progress: vi.fn(),
  });
  expect(result.summary).toMatchObject({ succeeded: 2, failed: [] });
  expect(result.termination).toBe('stopped');
  expect(result).toMatchObject({ manifestIssue: 'stopped' });
});

it('keeps an individual download receipt when the optional CSV fails', async () => {
  const [ref] = photos;
  const photo = new File(['photo'], 'photo.jpg', { type: 'image/jpeg' });
  const convert = vi.spyOn(conversion, 'exportConfiguredProjectPhotoDetailed')
    .mockResolvedValue({ file: photo, width: 1, height: 1 });
  const download = vi.spyOn(encoding, 'downloadBlob').mockImplementation((_blob, name) => {
    if (name.endsWith('.csv')) throw new Error('Could not request the CSV download');
  });
  const current = () => true;
  try {
    const result = await runConfiguredBatchExport({
      project: { id: 'shop', name: 'Shop', createdAt: 1, updatedAt: 1, documents: [ref!] },
      scope: 'Single',
      refs: [ref!],
      names: [{ id: ref!.id, title: ref!.title, fileName: photo.name }],
      settings: { ...DEFAULT_BATCH_EXPORT_SETTINGS, includeExportListCsv: true },
      destination: { kind: 'downloads' },
      resolveDocumentFile: async () => photo,
      runBatch: async (_project, _scope, refs, deps) => ({
        ...await runControlledProjectExport(refs, deps, {
          current, sourceCurrent: current, sourceChangedReason: 'Source changed', progress: vi.fn(),
        }),
        current,
      }),
      request: { current },
    });
    expect(result).toMatchObject({ summary: { succeeded: 1 }, manifestIssue: 'failed' });
  } finally {
    convert.mockRestore();
    download.mockRestore();
    resetSessionDownloadedNamesForTests();
  }
});

describe('configured export audit', () => {
  const listName = 'export-list.csv';
  const auditName = 'export-audit.csv';
  const selected = photos.slice(0, 3);

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    resetSessionDownloadedNamesForTests();
  });

  function setup(destination: 'downloads' | 'folder' | 'zip', failure?: 'throw' | 'stop') {
    let running = true;
    const current = () => running;
    const files = new Map<string, Blob>();
    const photoBytes = new Uint8Array([255, 216, 0, 3, 255, 217]);
    const convert = vi.spyOn(conversion, 'exportConfiguredProjectPhotoDetailed').mockImplementation(
      async (ref, name) => ({ file: new File([photoBytes, ref.id], name), width: 10, height: 20 }),
    );
    const builder = vi.spyOn(audit, 'buildExportAuditCsv');
    const failWrite = () => {
      if (failure === 'throw') throw new Error('Audit destination refused write');
      if (failure === 'stop') running = false;
    };
    const download = vi.spyOn(encoding, 'downloadBlob').mockImplementation((blob, name) => {
      if (name === auditName) failWrite();
      files.set(name, blob);
    });
    const directory = {
      async *keys() { yield* files.keys(); },
      async getFileHandle(name: string, options?: FileSystemGetFileOptions) {
        if (!files.has(name) && !options?.create) throw new DOMException('Missing', 'NotFoundError');
        return {
          getFile: async () => new File([files.get(name) ?? ''], name),
          createWritable: async () => {
            let pending: Blob;
            return {
              write: async (file: Blob) => {
                if (name === auditName) failWrite();
                pending = file;
              },
              close: async () => { files.set(name, pending); },
              abort: async () => {},
            };
          },
        };
      },
    } as unknown as FileSystemDirectoryHandle;
    const sink = memorySink();
    const writer = {
      write: async (chunk: Uint8Array) => {
        if (strFromU8(chunk.subarray(30)) === auditName) failWrite();
        await sink.write(chunk);
      },
      close: vi.fn(async () => undefined),
      abort: vi.fn(async () => undefined),
      truncate: sink.rewind,
      seek: async () => {},
    };
    const zipDirectory = {
      async *keys() {},
      getFileHandle: async () => {
        await sink.rewind(0);
        return {
          createWritable: async () => writer,
          getFile: async () => new File([new Uint8Array(sink.bytes())], 'Shop.zip'),
        };
      },
      removeEntry: vi.fn(async () => undefined),
    };
    vi.stubGlobal('navigator', { storage: { getDirectory: async () => ({ getDirectoryHandle: async () => zipDirectory }) } });
    const project = { id: 'shop', name: 'Shop', createdAt: 1, updatedAt: 1, documents: photos };
    const universe = [...photos, ...Array.from({ length: 297 }, (_, index) => ({
      id: `catalogue-${index}`, title: `Photo ${index}`,
    }))];
    const selectedIds = new Set(selected.map(ref => ref.id));
    const run = (includeExportAuditCsv: boolean, includeExportListCsv = true) => runConfiguredBatchExport({
      project,
      scope: 'Selected',
      refs: selected,
      names: selected.map(ref => ({ id: ref.id, title: ref.title, fileName: `${ref.id}.jpg` })),
      settings: { ...DEFAULT_BATCH_EXPORT_SETTINGS, includeExportAuditCsv, includeExportListCsv },
      auditContext: { universe, selectedIds, lookStates: new Map(), lookStatus: 'ready', scope: 'Selected', capturedAt: 1 },
      destination: destination === 'folder' ? { kind: 'folder', directory } : { kind: destination },
      resolveDocumentFile: async () => null,
      runBatch: async (_project, _scope, refs, deps) => ({
        ...await runControlledProjectExport(refs, deps, {
          current, sourceCurrent: () => true, sourceChangedReason: 'Source changed', progress: vi.fn(),
        }),
        current,
      }),
      request: { current },
    });
    const entries = async () => destination === 'zip'
      ? unzipSync(new Uint8Array(await files.get('Shop.zip')!.arrayBuffer()))
      : Object.fromEntries(await Promise.all([...files].map(
        async ([name, file]) => [name, new Uint8Array(await file.arrayBuffer())] as const,
      )));
    return { run, entries, files, convert, builder, download, writer, zipDirectory };
  }

  it.each(['downloads', 'folder', 'zip'] as const)('only adds requested CSVs and preserves every existing byte in %s', async destination => {
    const { run, entries, files, builder } = setup(destination);
    const imageNames = selected.map(ref => `${ref.id}.jpg`);
    await run(false, false);
    const imagesOnly = await entries();
    expect(Object.keys(imagesOnly)).toEqual(imageNames);

    files.clear();
    resetSessionDownloadedNamesForTests();
    await run(false);
    const withoutAudit = await entries();
    expect(Object.keys(withoutAudit)).toEqual([...imageNames, listName]);
    expect(builder).not.toHaveBeenCalled();

    files.clear();
    resetSessionDownloadedNamesForTests();
    await run(true);
    const { [auditName]: auditBytes, ...withAudit } = await entries();
    expect(withAudit).toEqual(withoutAudit);
    expect(builder).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      universe: expect.arrayContaining(photos),
      written: new Map(selected.map(ref => [ref.id, `${ref.id}.jpg`])),
    }));
    expect(builder.mock.calls[0]?.[0].universe).toHaveLength(301);
    expect(strFromU8(auditBytes!).trimEnd().split('\r\n')).toHaveLength(302);
    expect(strFromU8(auditBytes!).match(/,"written","none"\r\n/gu)).toHaveLength(3);

    files.clear();
    resetSessionDownloadedNamesForTests();
    await run(true, false);
    expect(await entries()).toEqual({ ...imagesOnly, [auditName]: auditBytes });
  });

  it('labels failed conversion selected-not-written and records de-collided Downloads names', async () => {
    const { run, files, convert, builder } = setup('downloads');
    convert.mockImplementationOnce(async () => { throw new Error('Conversion failed'); });
    const outcome = await run(true);
    expect(outcome?.summary).toMatchObject({ succeeded: 2, failed: [{ id: 'first' }] });
    expect(await files.get(auditName)?.text()).toContain('"first","","true","none","","selected-not-written","none"\r\n');
    await run(true);
    expect(await files.get('export-audit (2).csv')?.text())
      .toContain('"unreadable","","true","none","unreadable (2).jpg","written","none"\r\n');
    expect(builder).toHaveBeenCalledTimes(2);
  });

  it('does not build an audit when every conversion is unreadable', async () => {
    const { run, files, convert, builder } = setup('zip');
    convert.mockResolvedValue(null);
    expect((await run(true))?.summary.succeeded).toBe(0);
    expect(builder).not.toHaveBeenCalled();
    expect(files.size).toBe(0);
  });

  it.each(['throw', 'stop'] as const)('withholds the ZIP when its requested audit add ends in %s', async failure => {
    const { run, download, writer, zipDirectory, builder } = setup('zip', failure);
    const outcome = await run(true);
    expect(builder).toHaveBeenCalledOnce();
    expect(outcome?.summary.succeeded).toBe(0);
    if (failure === 'throw') {
      expect(outcome?.summary.failed.map(ref => ref.id)).toEqual(selected.map(ref => ref.id));
    } else {
      expect(outcome?.termination).toBe('stopped');
      expect(outcome?.delivery?.skipped.map(ref => ref.id)).toEqual(selected.map(ref => ref.id));
    }
    expect(download).not.toHaveBeenCalled();
    expect(writer.close).not.toHaveBeenCalled();
    expect(writer.abort).toHaveBeenCalledOnce();
    expect(zipDirectory.removeEntry).toHaveBeenCalledOnce();
  });

  it.each(['downloads', 'folder'] as const)('retains image and list delivery after an audit write error in %s', async destination => {
    const { run, files, builder } = setup(destination, 'throw');
    expect(await run(true)).toMatchObject({ summary: { succeeded: 3 }, manifestIssue: 'failed' });
    expect([...files.keys()]).toEqual([...selected.map(ref => `${ref.id}.jpg`), listName]);
    expect(builder).toHaveBeenCalledOnce();
  });

  it('uses only the plural builder and notifies once per successful photo', async () => {
    const buildManifest = vi.fn(() => new File(['old'], listName));
    const buildManifests = vi.fn(() => [new File(['new'], listName), new File(['audit'], auditName)]);
    const onFileWritten = vi.fn();
    const download = vi.fn((_: Blob, name: string) => {
      if (name === 'refused.jpg') throw new Error('Download refused');
    });
    const deliverer = createDownloadsDeliverer(download, { buildManifest, buildManifests, onFileWritten });
    expect(buildManifests).not.toHaveBeenCalled();
    await expect(deliverer.download(new File(['refused'], 'refused.jpg'), 'refused.jpg')).rejects.toThrow('Download refused');
    for (const ref of selected) await deliverer.download(new File([ref.id], `${ref.id}.jpg`), `${ref.id}.jpg`);
    await deliverer.finish();
    expect(buildManifest).not.toHaveBeenCalled();
    expect(buildManifests).toHaveBeenCalledOnce();
    expect(onFileWritten.mock.calls.map(([_, name]) => name)).toEqual(selected.map(ref => `${ref.id}.jpg`));
    expect(download.mock.calls.slice(-2).map(([, name]) => name)).toEqual([listName, auditName]);
  });
});

describe('pooled batch conversion', () => {
  const catalogue: LibraryDocumentRef[] = Array.from({ length: 8 }, (_, index) => ({
    id: `p${index}`, title: `Photo ${index}`, width: 10, height: 10, layerCount: 1, thumbnail: null, addedAt: index,
    source: { kind: 'snapshot', tileDocumentId: `p${index}` },
  }));

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    resetSessionDownloadedNamesForTests();
  });

  function folder() {
    const writes: string[] = [];
    const directory = {
      async *keys() {},
      async getFileHandle(name: string, options?: FileSystemGetFileOptions) {
        if (!options?.create) throw new DOMException('Missing', 'NotFoundError');
        return {
          getFile: async () => new File([], name),
          createWritable: async () => ({
            write: async () => {},
            close: async () => { writes.push(name); },
            abort: async () => {},
          }),
        };
      },
    } as unknown as FileSystemDirectoryHandle;
    return { directory, writes };
  }

  /** Conversions finish in reverse order of starting, so only the runner can put writes back in order. */
  function heldConversions() {
    let active = 0;
    let peak = 0;
    const waiting: Array<() => void> = [];
    vi.spyOn(conversion, 'exportConfiguredProjectPhotoDetailed').mockImplementation((ref, name) => {
      active += 1;
      peak = Math.max(peak, active);
      return new Promise(resolve => {
        waiting.push(() => { active -= 1; resolve({ file: new File([ref.id], name), width: 10, height: 10 }); });
      });
    });
    /** Downloads start no more than nine in a second, so a run that waits its turn is drained until it is over. */
    const drain = async (until?: Promise<unknown>) => {
      let isOver = until === undefined;
      void until?.finally(() => { isOver = true; });
      for (let round = 0; round < 50 || !isOver; round += 1) {
        await new Promise(resolve => setTimeout(resolve, 0));
        waiting.splice(0).reverse().forEach(release => release());
      }
    };
    return { peak: () => peak, drain };
  }

  function run(destination: 'folder' | 'downloads', directory: FileSystemDirectoryHandle, current: () => boolean = () => true) {
    const progress: string[] = [];
    const result = runConfiguredBatchExport({
      project: { id: 'shop', name: 'Shop', createdAt: 1, updatedAt: 1, documents: catalogue },
      scope: 'All',
      refs: catalogue,
      names: catalogue.map(ref => ({ id: ref.id, title: ref.title, fileName: `${ref.id}.jpg` })),
      settings: DEFAULT_BATCH_EXPORT_SETTINGS,
      destination: destination === 'folder' ? { kind: 'folder', directory } : { kind: 'downloads' },
      resolveDocumentFile: async () => null,
      runBatch: async (_project, _scope, refs, deps) => ({
        ...await runControlledProjectExport(refs, deps, {
          current, sourceCurrent: () => true, sourceChangedReason: 'Source changed',
          progress: value => { if (value.current) progress.push(value.current.id); },
        }),
        current,
      }),
      request: { current },
    });
    return { result, progress };
  }

  it('prepares full-size folder photos ahead on a roomy device and writes them in plan order', async () => {
    vi.stubGlobal('navigator', { hardwareConcurrency: 16, deviceMemory: 8 });
    const { directory, writes } = folder();
    const held = heldConversions();
    const { result, progress } = run('folder', directory);
    await held.drain();
    expect((await result)?.summary).toMatchObject({ succeeded: 8, failed: [] });
    expect(held.peak()).toBe(3);
    expect(writes).toEqual(catalogue.map(ref => `${ref.id}.jpg`));
    expect(progress).toEqual(catalogue.map(ref => ref.id));
  });

  it('keeps full-size preparation serial where memory is unknown, and for downloads', async () => {
    vi.stubGlobal('navigator', { hardwareConcurrency: 16 });
    const narrow = heldConversions();
    const pending = run('folder', folder().directory).result;
    await narrow.drain();
    await pending;
    expect(narrow.peak()).toBe(1);

    vi.restoreAllMocks();
    vi.stubGlobal('navigator', { hardwareConcurrency: 16, deviceMemory: 8 });
    vi.spyOn(encoding, 'downloadBlob').mockImplementation(() => undefined);
    const downloads = heldConversions();
    const delivered = run('downloads', folder().directory).result;
    await downloads.drain(delivered);
    expect((await delivered)?.summary.succeeded).toBe(8);
    expect(downloads.peak()).toBe(1);
  });

  it('writes nothing after Stop, even when prepared photos finish later', async () => {
    vi.stubGlobal('navigator', { hardwareConcurrency: 16, deviceMemory: 8 });
    const { directory, writes } = folder();
    let running = true;
    const waiting: Array<() => void> = [];
    vi.spyOn(conversion, 'exportConfiguredProjectPhotoDetailed').mockImplementation((ref, name) => new Promise(resolve => {
      waiting.push(() => resolve({ file: new File([ref.id], name), width: 10, height: 10 }));
    }));
    const { result } = run('folder', directory, () => running);
    await new Promise(resolve => setTimeout(resolve, 0));
    waiting.shift()!();
    for (let round = 0; round < 10 && writes.length === 0; round += 1) await new Promise(resolve => setTimeout(resolve, 0));
    expect(writes).toEqual(['p0.jpg']);
    running = false;
    waiting.splice(0).forEach(release => release());
    const outcome = await result;
    expect(outcome?.termination).toBe('stopped');
    expect(writes).toEqual(['p0.jpg']);
  });
});

describe('authored batch export failure reasons', () => {
  it('raises BatchExportRefusal for skipped-existing, target-is-directory, and folder NotAllowedError', async () => {
    const existing = new Set(['taken.jpg', 'folder-clash.jpg']);
    const dir = {
      keys: async function* () { for (const name of existing) yield name; },
      getFileHandle: async (name: string, opts?: { create?: boolean }) => {
        if (name === 'denied.jpg') throw new DOMException('Denied', 'NotAllowedError');
        if (name === 'folder-clash.jpg') throw new DOMException('Is a directory', 'TypeMismatchError');
        if (existing.has(name)) return { createWritable: async () => ({ write: async () => {}, close: async () => {} }) };
        if (!opts?.create) throw new DOMException('Missing', 'NotFoundError');
        return { createWritable: async () => ({ write: async () => {}, close: async () => {} }) };
      },
    } as unknown as FileSystemDirectoryHandle;

    const skipWriter = await createFolderDelivery(dir, { conflictPolicy: 'skip' });
    await expect(skipWriter.write(new File(['a'], 'taken.jpg'), 'taken.jpg', () => true))
      .rejects.toThrow(BatchExportRefusal);
    await expect(skipWriter.write(new File(['a'], 'taken.jpg'), 'taken.jpg', () => true))
      .rejects.toThrow(COPY.skippedExisting('taken.jpg'));

    const replaceWriter = await createFolderDelivery(dir, { conflictPolicy: 'replace' });
    await expect(replaceWriter.write(new File(['a'], 'folder-clash.jpg'), 'folder-clash.jpg', () => true))
      .rejects.toThrow(COPY.folderTargetIsFolder('folder-clash.jpg'));

    const denied = await replaceWriter.write(new File(['a'], 'denied.jpg'), 'denied.jpg', () => true).catch((e: unknown) => e);
    expect(denied).toBeInstanceOf(BatchExportRefusal);
    expect((denied as BatchExportRefusal).fatalDestination).toBe(true);
    expect((denied as BatchExportRefusal).message).toBe(BATCH_EXPORT_FAILURE_COPY.folderPermissionDenied);
  });

  it('maps preset subfolder TypeMismatchError and NotAllowedError into authored folder failures instead of null', async () => {
    const photos: LibraryDocumentRef[] = [{
      id: 'p1', title: 'Shoe', width: 10, height: 10, layerCount: 1, thumbnail: null, addedAt: 1,
      source: { kind: 'snapshot', tileDocumentId: 'snap-1', fidelity: 'editable' },
    }];
    const presetA = {
      presetId: 'a', presetName: 'Site', folderName: 'Site',
      settings: DEFAULT_BATCH_EXPORT_SETTINGS,
      names: [{ id: 'p1', title: 'Shoe', fileName: 'Shoe.jpg' }],
    };
    const presetB = {
      presetId: 'b', presetName: 'Marketplace', folderName: 'Marketplace',
      settings: DEFAULT_BATCH_EXPORT_SETTINGS,
      names: [{ id: 'p1', title: 'Shoe', fileName: 'Shoe.jpg' }],
    };
    const directory = {
      getDirectoryHandle: async (name: string) => {
        if (name === 'Site') throw new DOMException('File exists', 'TypeMismatchError');
        throw new DOMException('Denied', 'NotAllowedError');
      },
    } as unknown as FileSystemDirectoryHandle;

    const outcome = await runConfiguredBatchExport({
      project: { id: 'shop', name: 'Shop', createdAt: 1, updatedAt: 1, documents: photos },
      scope: 'All',
      refs: photos,
      names: presetA.names,
      settings: DEFAULT_BATCH_EXPORT_SETTINGS,
      destination: { kind: 'folder', directory },
      presetRuns: [presetA, presetB],
      resolveDocumentFile: async () => null,
      runBatch: async (_project, _scope, refs, deps) => ({
        ...await runControlledProjectExport(refs, deps, {
          current: () => true, sourceCurrent: () => true, sourceChangedReason: 'Source changed', progress: () => {},
        }),
        current: () => true,
      }),
      request: { current: () => true },
    });

    expect(outcome?.summary.failed).toEqual([{
      id: 'p1',
      title: 'Shoe',
      reason: COPY.folderSubfolderIsFile('Site'),
      authored: true,
    }]);
  });
});
