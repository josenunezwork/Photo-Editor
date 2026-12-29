import { unzipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { sha256Text } from '@/lib/automation/core/digest';
import * as encoding from '@/lib/export/exportFormats';
import { runControlledProjectExport } from '@/lib/library/batchExport';
import { PROJECT_EXPORT_DELIVERY_COPY as DELIVERY_COPY } from '@/lib/library/batchExportCopy';
import { planConfiguredBatchExportNames, type BatchExportResume } from '@/lib/library/batchExportNamePlanner';
import {
  DEFAULT_BATCH_EXPORT_SETTINGS,
  resolveBatchExportLongEdgePx,
  type BatchExportDestination,
  type BatchExportSettings,
} from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';

import { runConfiguredBatchExport, type ConfiguredBatchExportInput } from './batchExportDelivery';
import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import * as conversion from './convertBatchExportFile';
import { mergePresetOutcomes, presetFolderNames, runPresetSequence, type PresetExportRun } from './exportPresetBatch';
import { resumedSecondEdge, twoSizePresets } from './twoSizeExport';

vi.mock('@/lib/library/knownOriginals', () => ({ loadKnownOriginals: async () => ({ has: async () => false }) }));

/** Three synthetic photos; no photo data is read. */
const photos: LibraryDocumentRef[] = Array.from({ length: 3 }, (_, index) => ({
  id: `photo-${index}`, title: `Photo ${index}.png`, width: 3000 + index, height: 2000, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `snap-${index}`, fidelity: 'editable' },
  product: { sku: `SKU-${index}` },
} as LibraryDocumentRef));
const project: LibraryProject = { id: 'shop', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: photos };

const site: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'jpeg', longEdgePreset: '2048', namingPattern: 'sku' };
const marketplace: BatchExportSettings = {
  ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'png', longEdgePreset: 'square', customLongEdgePx: 1600, background: 'white',
  namingPattern: 'title', includeExportListCsv: true,
};

function presetRun(presetName: string, settings: BatchExportSettings, folderName: string): PresetExportRun {
  return { presetId: presetName, presetName, folderName, settings, names: planConfiguredBatchExportNames(photos, project.name, settings) };
}

interface MemoryDirectory {
  readonly handle: FileSystemDirectoryHandle;
  readonly files: Map<string, Blob>;
  readonly dirs: Map<string, MemoryDirectory>;
}

function memoryDirectory(): MemoryDirectory {
  const files = new Map<string, Blob>();
  const dirs = new Map<string, MemoryDirectory>();
  const missing = () => new DOMException('Missing', 'NotFoundError');
  const handle = {
    kind: 'directory',
    async *keys() { yield* files.keys(); yield* dirs.keys(); },
    async getDirectoryHandle(name: string, options?: { create?: boolean }) {
      if (files.has(name)) throw new DOMException('A file', 'TypeMismatchError');
      let dir = dirs.get(name);
      if (!dir) {
        if (!options?.create) throw missing();
        dir = memoryDirectory();
        dirs.set(name, dir);
      }
      return dir.handle;
    },
    async getFileHandle(name: string, options?: { create?: boolean }) {
      if (dirs.has(name)) throw new DOMException('A folder', 'TypeMismatchError');
      if (!files.has(name)) {
        if (!options?.create) throw missing();
        files.set(name, new Blob([]));
      }
      return {
        getFile: async () => new File([files.get(name) ?? ''], name, { lastModified: 1 }),
        createWritable: async () => {
          let pending = new Blob([]);
          return {
            write: async (file: Blob) => { pending = file; },
            close: async () => { files.set(name, pending); },
            abort: async () => {},
          };
        },
      };
    },
    async removeEntry(name: string) { files.delete(name); },
  };
  return { handle: handle as unknown as FileSystemDirectoryHandle, files, dirs };
}

async function bytesOf(files: Map<string, Blob>): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [name, blob] of files) out[name] = new TextDecoder().decode(await blob.arrayBuffer());
  return out;
}

/** Each photo's bytes name the settings it was converted with, so a preset's own size and format show in the file. */
function mockConversion() {
  return vi.spyOn(conversion, 'exportConfiguredProjectPhotoDetailed').mockImplementation(async (ref, name, settings) => ({
    file: new File([`${ref.id}|${settings.format}|${settings.longEdgePreset}|${resolveBatchExportLongEdgePx(settings) ?? 'full'}|${settings.background ?? ''}`], name),
    width: 10,
    height: 20,
  }));
}

function exportInput(
  destination: BatchExportDestination,
  extra: Partial<ConfiguredBatchExportInput> & { readonly onWrite?: (count: number) => void } = {},
) {
  const runBatch = vi.fn<ConfiguredBatchExportInput['runBatch']>(async (_project, _scope, refs, deps) => {
    const current = () => running;
    return {
      ...await runControlledProjectExport(refs, deps, {
        current, sourceCurrent: () => true, sourceChangedReason: 'Source changed', progress: vi.fn(),
      }),
      current: () => true,
    };
  });
  let running = true;
  const input: ConfiguredBatchExportInput = {
    project, scope: 'Selected', refs: photos, names: planConfiguredBatchExportNames(photos, project.name, site), settings: site,
    destination, resolveDocumentFile: async () => null, runBatch, request: { current: () => true }, ...extra,
  };
  return { input, runBatch, stop: () => { running = false; } };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('several presets into a folder', () => {
  it('writes one subfolder per preset, byte-equal to two single-preset exports, through one export per preset', async () => {
    mockConversion();
    const root = memoryDirectory();
    const summaries: string[] = [];
    const { input, runBatch } = exportInput({ kind: 'folder', directory: root.handle }, {
      presetRuns: [presetRun('Site', site, 'Site'), presetRun('Marketplace', marketplace, 'Marketplace')],
      onPresetsSettled: summary => summaries.push(summary),
    });
    const outcome = await runConfiguredBatchExport(input);
    expect(runBatch).toHaveBeenCalledTimes(2);
    expect(runBatch.mock.calls.map(call => call[1])).toEqual([
      COPY.presets.several.progress(1, 2, 'Site'), COPY.presets.several.progress(2, 2, 'Marketplace'),
    ]);
    expect([...root.dirs.keys()]).toEqual(['Site', 'Marketplace']);
    expect(root.files.size).toBe(0);

    // Main's path, one preset at a time, into fresh folders.
    for (const [name, settings] of [['Site', site], ['Marketplace', marketplace]] as const) {
      const single = memoryDirectory();
      const plain = exportInput({ kind: 'folder', directory: single.handle }, {
        settings, names: planConfiguredBatchExportNames(photos, project.name, settings),
      });
      await runConfiguredBatchExport(plain.input);
      expect(plain.runBatch).toHaveBeenCalledTimes(1);
      expect(await bytesOf(root.dirs.get(name)!.files)).toEqual(await bytesOf(single.files));
    }
    const site0 = await bytesOf(root.dirs.get('Site')!.files);
    expect(Object.keys(site0)).toEqual(['SKU-0.jpg', 'SKU-1.jpg', 'SKU-2.jpg']);
    expect(site0['SKU-0.jpg']).toBe('photo-0|jpeg|2048|2048|');
    const market = await bytesOf(root.dirs.get('Marketplace')!.files);
    expect(Object.keys(market)).toEqual(['Photo 0.png', 'Photo 1.png', 'Photo 2.png', 'export-list.csv']);
    expect(market['Photo 0.png']).toBe('photo-0|png|square|1600|white');

    expect(outcome).toMatchObject({ termination: 'completed', summary: { total: 3, succeeded: 3, failed: [] } });
    expect(summaries).toEqual([COPY.presets.several.summary([
      { presetName: 'Site', status: 'completed', exported: 3 },
      { presetName: 'Marketplace', status: 'completed', exported: 3 },
    ], false)]);
    expect(summaries[0]).toBe('Site: 3 photos exported · Marketplace: 3 photos exported');
    // Photos that did not get out are named with the size or preset that missed them, never passed over.
    expect(COPY.presets.several.summary([{ presetName: 'Full size', status: 'completed', exported: 15, failed: 3 }], false))
      .toBe('Full size: 15 photos exported, 3 not exported');
  });

  it('reuses an existing subfolder and applies the clash choice inside it', async () => {
    mockConversion();
    const root = memoryDirectory();
    await root.handle.getDirectoryHandle('Site', { create: true });
    root.dirs.get('Site')!.files.set('SKU-0.jpg', new Blob(['old']));
    const { input } = exportInput({ kind: 'folder', directory: root.handle }, {
      presetRuns: [presetRun('Site', site, 'Site'), presetRun('Marketplace', marketplace, 'Marketplace')],
    });
    await runConfiguredBatchExport(input);
    expect([...root.dirs.keys()]).toEqual(['Site', 'Marketplace']);
    // Keep both (the default clash choice): the old file stays and the new one is numbered.
    expect([...root.dirs.get('Site')!.files.keys()].sort()).toEqual(['SKU-0 (2).jpg', 'SKU-0.jpg', 'SKU-1.jpg', 'SKU-2.jpg']);
  });

  it('applies replace and skip conflict policies inside every preset subfolder', async () => {
    mockConversion();
    // Replace writes over what the person agreed to in one preset's subfolder; the file in the other's stays, by name.
    const replaceRoot = memoryDirectory();
    await replaceRoot.handle.getDirectoryHandle('Site', { create: true });
    await replaceRoot.handle.getDirectoryHandle('Marketplace', { create: true });
    replaceRoot.dirs.get('Site')!.files.set('SKU-0.jpg', new Blob(['old-site']));
    replaceRoot.dirs.get('Site')!.files.set('notes.txt', new Blob(['keep-me']));
    replaceRoot.dirs.get('Marketplace')!.files.set('Photo 0.png', new Blob(['old-market']));
    const agreed = new Map([['Site/SKU-0.jpg', await sha256Text('old-site')]]);
    const onFilesStayed = vi.fn();
    const replaceInput = exportInput({ kind: 'folder', directory: replaceRoot.handle, agreed }, {
      onFilesStayed,
      presetRuns: [
        presetRun('Site', { ...site, conflictPolicy: 'replace' }, 'Site'),
        presetRun('Marketplace', { ...marketplace, conflictPolicy: 'replace' }, 'Marketplace'),
      ],
    });
    const replaceOutcome = await runConfiguredBatchExport(replaceInput.input);
    expect(replaceOutcome).toMatchObject({ termination: 'completed', summary: { total: 3, succeeded: 3, failed: [] } });
    const replacedSite = await bytesOf(replaceRoot.dirs.get('Site')!.files);
    expect(replacedSite['SKU-0.jpg']).toBe('photo-0|jpeg|2048|2048|');
    expect(replacedSite['notes.txt']).toBe('keep-me');
    expect(Object.keys(replacedSite)).not.toContain('SKU-0 (2).jpg');
    const market = await bytesOf(replaceRoot.dirs.get('Marketplace')!.files);
    expect([market['Photo 0.png'], market['Photo 0 (2).png']]).toEqual(['old-market', 'photo-0|png|square|1600|white']);
    expect(onFilesStayed.mock.calls).toEqual([[COPY.filesStayed(['Marketplace/Photo 0.png'])]]);

    // Skip leaves existing photos and an existing export-list.csv untouched, reports the skipped photo as failed, and writes the rest.
    const skipRoot = memoryDirectory();
    await skipRoot.handle.getDirectoryHandle('Site', { create: true });
    await skipRoot.handle.getDirectoryHandle('Marketplace', { create: true });
    skipRoot.dirs.get('Site')!.files.set('SKU-0.jpg', new Blob(['old-site']));
    skipRoot.dirs.get('Marketplace')!.files.set('export-list.csv', new Blob(['old-csv']));
    const skipInput = exportInput({ kind: 'folder', directory: skipRoot.handle }, {
      presetRuns: [
        presetRun('Site', { ...site, conflictPolicy: 'skip' }, 'Site'),
        presetRun('Marketplace', { ...marketplace, conflictPolicy: 'skip' }, 'Marketplace'),
      ],
    });
    const skipOutcome = await runConfiguredBatchExport(skipInput.input);
    expect(skipOutcome?.summary.failed.map(failure => failure.id)).toEqual(['photo-0']);
    expect(skipOutcome?.delivery?.written).toEqual(['photo-1', 'photo-2']);
    expect((await bytesOf(skipRoot.dirs.get('Site')!.files))['SKU-0.jpg']).toBe('old-site');
    const skippedMarket = await bytesOf(skipRoot.dirs.get('Marketplace')!.files);
    expect(skippedMarket['export-list.csv']).toBe('old-csv');
    expect(Object.keys(skippedMarket)).not.toContain('export-list (2).csv');
    expect(skippedMarket['Photo 1.png']).toBe('photo-1|png|square|1600|white');
  });

  it('gives two preset names that sanitise alike their own folders', async () => {
    expect(presetFolderNames(['Site/A', 'Site:A', 'site_a', 'v1.2', ' ..', 'CON'])).toEqual(['Site_A', 'Site_A (2)', 'site_a (3)', 'v1.2', 'Preset', '_CON']);
    mockConversion();
    const root = memoryDirectory();
    const [first, second] = presetFolderNames(['Site/A', 'Site:A']);
    const { input } = exportInput({ kind: 'folder', directory: root.handle }, {
      presetRuns: [presetRun('Site/A', site, first!), presetRun('Site:A', marketplace, second!)],
    });
    await runConfiguredBatchExport(input);
    expect([...root.dirs.keys()]).toEqual(['Site_A', 'Site_A (2)']);
    expect([...root.dirs.get('Site_A (2)')!.files.keys()]).toContain('Photo 0.png');
  });

  it('stops the remaining presets when Stop comes during the first, and says so', async () => {
    const root = memoryDirectory();
    const summaries: string[] = [];
    const exported = exportInput({ kind: 'folder', directory: root.handle }, {
      presetRuns: [presetRun('Site', site, 'Site'), presetRun('Marketplace', marketplace, 'Marketplace')],
      onPresetsSettled: summary => summaries.push(summary),
    });
    let converted = 0;
    vi.spyOn(conversion, 'exportConfiguredProjectPhotoDetailed').mockImplementation(async (ref, name) => {
      if (++converted === 2) exported.stop();
      return { file: new File([ref.id], name), width: 1, height: 1 };
    });
    const outcome = await runConfiguredBatchExport(exported.input);
    expect(exported.runBatch).toHaveBeenCalledTimes(1);
    expect([...root.dirs.keys()]).toEqual(['Site']);
    expect(outcome?.termination).toBe('stopped');
    expect(summaries[0]).toMatch(/^Site: \d photos? exported, then stopped · Marketplace: not run$/u);
  });

  it('does not report a photo as written in the returned outcome when a 3rd preset never ran after Stop mid-preset 2', async () => {
    mockConversion();
    const root = memoryDirectory();
    const third: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'webp', longEdgePreset: '1080' };
    const exported = exportInput({ kind: 'folder', directory: root.handle }, {
      presetRuns: [
        presetRun('Site', site, 'Site'),
        presetRun('Marketplace', marketplace, 'Marketplace'),
        presetRun('Thumb', third, 'Thumb'),
      ],
    });
    // Stop right after Preset 2 (Marketplace) finishes writing Photo 0.png to disk; Preset 3 (Thumb) never runs.
    const origGetDir = root.handle.getDirectoryHandle.bind(root.handle);
    root.handle.getDirectoryHandle = async (dirName: string, opts?: FileSystemGetDirectoryOptions) => {
      const sub = await origGetDir(dirName, opts);
      if (dirName !== 'Marketplace') return sub;
      const origGetFile = sub.getFileHandle.bind(sub);
      sub.getFileHandle = async (fileName: string, fileOpts?: FileSystemGetFileOptions) => {
        const handle = await origGetFile(fileName, fileOpts);
        if (fileName !== 'Photo 0.png' || !fileOpts?.create) return handle;
        const origWritable = handle.createWritable!.bind(handle);
        return {
          ...handle,
          createWritable: async () => {
            const writer = await origWritable();
            return {
              ...writer,
              close: async () => { await writer.close(); exported.stop(); },
            };
          },
        };
      };
      return sub;
    };
    const outcome = await runConfiguredBatchExport(exported.input);
    expect(root.dirs.get('Marketplace')?.files.has('Photo 0.png')).toBe(true);
    expect(root.dirs.has('Thumb')).toBe(false);
    expect(outcome?.termination).toBe('stopped');
    expect(outcome?.summary).toEqual({ total: 3, succeeded: 0, failed: [] });
    expect(outcome?.delivery?.written).toEqual([]);
    expect(outcome?.delivery?.skipped.map(entry => entry.id).sort()).toEqual(['photo-0', 'photo-1', 'photo-2']);
    expect(outcome?.delivery?.skipped.find(entry => entry.id === 'photo-0')?.reason).toBe(DELIVERY_COPY.stopped);
  });

  it('still reports a photo written on a 2-preset folder stopped mid-preset 2 once both chosen sizes wrote it', async () => {
    mockConversion();
    const root = memoryDirectory();
    const exported = exportInput({ kind: 'folder', directory: root.handle }, {
      presetRuns: [
        presetRun('Site', site, 'Site'),
        presetRun('Marketplace', marketplace, 'Marketplace'),
      ],
    });
    const origGetDir = root.handle.getDirectoryHandle.bind(root.handle);
    root.handle.getDirectoryHandle = async (dirName: string, opts?: FileSystemGetDirectoryOptions) => {
      const sub = await origGetDir(dirName, opts);
      if (dirName !== 'Marketplace') return sub;
      const origGetFile = sub.getFileHandle.bind(sub);
      sub.getFileHandle = async (fileName: string, fileOpts?: FileSystemGetFileOptions) => {
        const handle = await origGetFile(fileName, fileOpts);
        if (fileName !== 'Photo 0.png' || !fileOpts?.create) return handle;
        const origWritable = handle.createWritable!.bind(handle);
        return {
          ...handle,
          createWritable: async () => {
            const writer = await origWritable();
            return {
              ...writer,
              close: async () => { await writer.close(); exported.stop(); },
            };
          },
        };
      };
      return sub;
    };
    const outcome = await runConfiguredBatchExport(exported.input);
    expect(outcome?.termination).toBe('stopped');
    expect(outcome?.summary).toEqual({ total: 3, succeeded: 1, failed: [] });
    expect(outcome?.delivery?.written).toEqual(['photo-0']);
    expect(outcome?.delivery?.skipped.map(entry => entry.id).sort()).toEqual(['photo-1', 'photo-2']);
  });

  it('does not report all photos written when preset 2 fails to start after preset 1 completed', async () => {
    mockConversion();
    const root = memoryDirectory();
    let calls = 0;
    const exported = exportInput({ kind: 'folder', directory: root.handle }, {
      presetRuns: [presetRun('Site', site, 'Site'), presetRun('Marketplace', marketplace, 'Marketplace')],
    });
    const baseRunBatch = exported.input.runBatch;
    const outcome = await runConfiguredBatchExport({
      ...exported.input,
      runBatch: async (...args: Parameters<ConfiguredBatchExportInput['runBatch']>) => {
        if (++calls === 2) return null;
        return baseRunBatch(...args);
      },
    });
    expect(outcome?.termination).toBe('stopped');
    expect(outcome?.summary).toEqual({ total: 3, succeeded: 0, failed: [] });
    expect(outcome?.delivery?.written).toEqual([]);
    expect(outcome?.delivery?.skipped.map(entry => entry.id).sort()).toEqual(['photo-0', 'photo-1', 'photo-2']);
    expect(outcome?.delivery?.skipped.every(entry => entry.reason === DELIVERY_COPY.failed)).toBe(true);
  });

  it('keeps preset 1 failures and leaves all other photos retryable when preset 2 returns no outcome', async () => {
    vi.spyOn(conversion, 'exportConfiguredProjectPhotoDetailed').mockImplementation(async (ref, name) => {
      if (ref.id === 'photo-1') throw new Error('Could not decode');
      return { file: new File([ref.id], name), width: 10, height: 20 };
    });
    const root = memoryDirectory();
    let calls = 0;
    const exported = exportInput({ kind: 'folder', directory: root.handle }, {
      presetRuns: [presetRun('Site', site, 'Site'), presetRun('Marketplace', marketplace, 'Marketplace')],
    });
    const baseRunBatch = exported.input.runBatch;
    const outcome = await runConfiguredBatchExport({
      ...exported.input,
      runBatch: async (...args: Parameters<ConfiguredBatchExportInput['runBatch']>) => {
        if (++calls === 2) throw new Error('folder lost');
        return baseRunBatch(...args);
      },
    });
    expect(outcome?.termination).toBe('stopped');
    expect(outcome?.summary.succeeded).toBe(0);
    expect(outcome?.summary.failed.map(failure => failure.id)).toEqual(['photo-1']);
    expect(outcome?.delivery?.written).toEqual([]);
    expect(outcome?.delivery?.skipped.map(entry => entry.id).sort()).toEqual(['photo-0', 'photo-2']);
  });

  it('exports downloads, and fewer than two presets, as one ordinary export', async () => {
    mockConversion();
    const root = memoryDirectory();
    const one = exportInput({ kind: 'folder', directory: root.handle }, { presetRuns: [presetRun('Site', site, 'Site')] });
    await runConfiguredBatchExport(one.input);
    expect(one.runBatch).toHaveBeenCalledTimes(1);
    expect(root.dirs.size).toBe(0);
    expect([...root.files.keys()]).toEqual(['SKU-0.jpg', 'SKU-1.jpg', 'SKU-2.jpg']);
  });
});

describe('several presets into a ZIP', () => {
  it('holds one top folder per preset inside one archive', async () => {
    mockConversion();
    const chunks: Uint8Array[] = [];
    let size = 0;
    const writer = {
      write: async (chunk: Uint8Array) => { chunks.push(chunk.slice()); size += chunk.length; },
      close: vi.fn(async () => undefined),
      abort: vi.fn(async () => undefined),
      truncate: async (offset: number) => {
        const all = new Uint8Array(size);
        let at = 0;
        for (const chunk of chunks) { all.set(chunk, at); at += chunk.length; }
        chunks.length = 0;
        chunks.push(all.slice(0, offset));
        size = offset;
      },
      seek: async () => {},
    };
    const bytes = () => {
      const all = new Uint8Array(size);
      let at = 0;
      for (const chunk of chunks) { all.set(chunk, at); at += chunk.length; }
      return all;
    };
    const zipDirectory = {
      async *keys() {},
      getFileHandle: vi.fn(async () => ({ createWritable: async () => writer, getFile: async () => new File([bytes()], 'Catalogue.zip') })),
      removeEntry: vi.fn(async () => undefined),
    };
    vi.stubGlobal('navigator', { storage: { getDirectory: async () => ({ getDirectoryHandle: async () => zipDirectory }) } });
    const downloads: { name: string; blob: Blob }[] = [];
    vi.spyOn(encoding, 'downloadBlob').mockImplementation((blob, name) => { downloads.push({ name, blob }); });
    const { input, runBatch } = exportInput({ kind: 'zip' }, {
      presetRuns: [presetRun('Site', site, 'Site'), presetRun('Marketplace', marketplace, 'Marketplace')],
    });
    const outcome = await runConfiguredBatchExport(input);
    expect(runBatch).toHaveBeenCalledTimes(2);
    expect(zipDirectory.getFileHandle).toHaveBeenCalledTimes(1);
    expect(downloads.map(entry => entry.name)).toEqual(['Catalogue.zip']);
    const entries = unzipSync(new Uint8Array(await downloads[0]!.blob.arrayBuffer()));
    expect(Object.keys(entries)).toEqual([
      'Site/SKU-0.jpg', 'Site/SKU-1.jpg', 'Site/SKU-2.jpg',
      'Marketplace/Photo 0.png', 'Marketplace/Photo 1.png', 'Marketplace/Photo 2.png', 'Marketplace/export-list.csv',
    ]);
    expect(new TextDecoder().decode(entries['Marketplace/Photo 1.png'])).toBe('photo-1|png|square|1600|white');
    expect(outcome).toMatchObject({ termination: 'completed', summary: { succeeded: 3 } });
  });
});

describe('preset sequencing', () => {
  it('never starts a preset after one that gave no outcome or threw', async () => {
    const runs = [presetRun('A', site, 'A'), presetRun('B', site, 'B'), presetRun('C', site, 'C')];
    const runOne = vi.fn(async (_run: PresetExportRun, index: number) => {
      if (index === 1) throw new Error('refused');
      return { summary: { total: 3, succeeded: 3, failed: [] }, processed: 3, termination: 'completed' as const, unrequested: 0 };
    });
    const sequence = await runPresetSequence(runs, runOne);
    expect(runOne).toHaveBeenCalledTimes(2);
    expect(sequence.results.map(result => result.status)).toEqual(['completed', 'failed', 'not-run']);
  });

  it('counts a photo as saved only when every chosen preset produced an outcome and saved it', () => {
    const outcome = (written: string[], failed: string[] = []) => ({
      summary: { total: 3, succeeded: written.length, failed: failed.map(id => ({ id, title: id, reason: 'bad' })) },
      processed: 3, termination: 'completed' as const, unrequested: 0,
      delivery: { kind: 'folder' as const, written, skipped: [] },
    });
    const merged = mergePresetOutcomes([outcome(['a', 'b', 'c']), outcome(['a', 'c'], ['b'])], { stopped: false });
    expect(merged?.delivery?.written).toEqual(['a', 'c']);
    expect(merged?.summary).toMatchObject({ succeeded: 2, failed: [{ id: 'b' }] });
    const discarded = mergePresetOutcomes([outcome(['a'])], { stopped: true, discardDelivered: 'not saved' });
    expect(discarded).toMatchObject({ termination: 'stopped', processed: 0, summary: { succeeded: 0 }, delivery: { written: [], skipped: [{ id: 'a' }] } });
    // A preset that returned no outcome (null) leaves no photo counted as saved, even without discardDelivered.
    const missingPreset = mergePresetOutcomes([outcome(['a', 'b', 'c']), null], { stopped: true });
    expect(missingPreset).toMatchObject({
      termination: 'stopped', processed: 0, unrequested: 3,
      summary: { total: 3, succeeded: 0, failed: [] },
      delivery: { kind: 'folder', written: [], skipped: [] },
    });
    const missingWithFailure = mergePresetOutcomes([outcome(['a', 'c'], ['b']), null], { stopped: true, discardDelivered: DELIVERY_COPY.failed });
    expect(missingWithFailure).toMatchObject({
      termination: 'stopped', processed: 0, unrequested: 2,
      summary: { total: 3, succeeded: 0, failed: [{ id: 'b' }] },
      delivery: {
        kind: 'folder',
        written: [],
        skipped: [
          { id: 'a', reason: DELIVERY_COPY.failed },
          { id: 'c', reason: DELIVERY_COPY.failed },
        ],
      },
    });
  });
});

it('finishes a two-size export in both of its sizes', () => {
  const presets = twoSizePresets({ ...DEFAULT_BATCH_EXPORT_SETTINGS, longEdgePreset: 'full' }, 1200);
  expect(presets.map(({ name, settings }) => [name, settings.longEdgePreset, settings.customLongEdgePx])).toEqual([
    ['Full size', 'full', DEFAULT_BATCH_EXPORT_SETTINGS.customLongEdgePx], ['1200 px', 'custom', 1200]]);
  expect(resumedSecondEdge({ presets } as unknown as BatchExportResume)).toBe(1200);
  expect(resumedSecondEdge({ presets: [{ id: 'web' }, { id: 'print' }] } as unknown as BatchExportResume)).toBeNull();
});
