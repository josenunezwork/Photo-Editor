// @vitest-environment jsdom
import { File as NodeFile } from 'node:buffer';

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  BATCH_EXPORT_LIST_FILE_NAME,
  DEFAULT_BATCH_EXPORT_SETTINGS,
  type BatchExportDestination,
  type BatchExportSettings,
} from '@/lib/library/batchExportSettings';
import { readProjectDeliveryHeads } from '@/lib/library/projectDeliveryLedger';
import { readProjectExportActivity } from '@/lib/library/projectExportActivity';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useProjectBatchExportWorkflow } from '@/ui/projects/useProjectBatchExportWorkflow';

import {
  resetSessionDownloadedNamesForTests,
  runConfiguredBatchExport,
} from './batchExportDelivery';
import * as conversion from './convertBatchExportFile';
import type { PresetExportRun } from './exportPresetBatch';

const downloads = vi.hoisted(() => ({ items: [] as { file: Blob; name: string }[] }));
vi.mock('@/lib/export/encode', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/export/encode')>(),
  downloadBlob: (blob: Blob, name: string) => {
    downloads.items.push({ file: blob, name });
  },
}));

const photos: LibraryDocumentRef[] = Array.from({ length: 2 }, (_, index) => ({
  id: `p${index}`,
  title: `Photo ${index}`,
  width: 400,
  height: 300,
  layerCount: 1,
  thumbnail: null,
  addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `snap-${index}`, fidelity: 'editable' },
} as LibraryDocumentRef));
const project: LibraryProject = {
  id: 'library-project-edge',
  name: 'Shop',
  createdAt: 11,
  updatedAt: 11,
  documents: photos,
};
const plan = photos.map(ref => ({ id: ref.id, title: ref.title, fileName: `${ref.id}.jpg` }));

async function readBlobText(blob: Blob): Promise<string> {
  if (typeof blob.text === 'function') return blob.text();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('FileReader failed'));
    reader.readAsText(blob);
  });
}

async function toBytes(input: Uint8Array | Blob): Promise<Uint8Array> {
  if (input instanceof Uint8Array) return input.slice();
  if (typeof input.arrayBuffer === 'function') return new Uint8Array(await input.arrayBuffer());
  return new TextEncoder().encode(await readBlobText(input));
}

interface MemoryFolder {
  readonly handle: FileSystemDirectoryHandle;
  readonly files: Map<string, Uint8Array[]>;
  readonly dirs: Map<string, MemoryFolder>;
}

function memoryFolder(initial: readonly (readonly [string, string])[] = []): MemoryFolder {
  const files = new Map<string, Uint8Array[]>(
    initial.map(([name, text]) => [name, [new TextEncoder().encode(text)]]),
  );
  const dirs = new Map<string, MemoryFolder>();
  const handle = {
    kind: 'directory',
    async *keys() {
      yield* files.keys();
      yield* dirs.keys();
    },
    async getDirectoryHandle(name: string, options?: { create?: boolean }) {
      let child = dirs.get(name);
      if (!child) {
        if (!options?.create) throw new DOMException('Missing', 'NotFoundError');
        child = memoryFolder();
        dirs.set(name, child);
      }
      return child.handle;
    },
    async getFileHandle(name: string, options?: { create?: boolean }) {
      if (!files.has(name)) {
        if (!options?.create) throw new DOMException('Missing', 'NotFoundError');
        files.set(name, []);
      }
      return {
        getFile: async () => new File(files.get(name)! as BlobPart[], name),
        createWritable: async () => {
          const chunks: Uint8Array[] = [];
          return {
            write: async (bytes: Uint8Array | Blob) => {
              chunks.push(await toBytes(bytes));
            },
            truncate: async (size: number) => {
              const merged = chunks.reduce((sum, part) => sum + part.byteLength, 0);
              const flat = new Uint8Array(merged);
              let at = 0;
              for (const part of chunks) { flat.set(part, at); at += part.byteLength; }
              chunks.splice(0, chunks.length, flat.slice(0, size));
            },
            seek: async () => {},
            close: async () => { files.set(name, chunks); },
            abort: async () => {},
          };
        },
      };
    },
    async removeEntry(name: string) {
      files.delete(name);
      dirs.delete(name);
    },
  };
  return { handle: handle as unknown as FileSystemDirectoryHandle, files, dirs };
}

function setupWorkflow() {
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({
    projects: [project],
    hubSection: 'projects',
    hubProjectId: project.id,
    cullRequest: null,
    projectAutomationProjectId: null,
  });
  return renderHook(() => useProjectBatchExportWorkflow('detail', project.id));
}

beforeEach(() => {
  localStorage.clear();
  resetSessionDownloadedNamesForTests();
  downloads.items = [];
  const opfs = memoryFolder();
  Object.defineProperty(navigator, 'storage', {
    configurable: true,
    value: { getDirectory: async () => opfs.handle },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('batchExportDelivery edge cases', () => {
  // Product defect: batchExportDelivery.ts:462-496 sets zipIssue='stopped' and leaves droppedOutcome=null
  // when a multi-preset ZIP completes with 0 written photos (all photos failed to decode in every preset).
  // Neither recordAggregatePresetExport nor recordDroppedArchiveReceipt runs, so Activity silently drops
  // the failed export attempt (unlike 1-preset ZIP and multi-preset folder exports, which both record it).
  it.fails('records an Activity receipt when every photo fails in a multi-preset ZIP export', async () => {
    vi.spyOn(conversion, 'exportConfiguredProjectPhotoDetailed').mockRejectedValue(new Error('Could not decode photo'));
    const runs: PresetExportRun[] = [
      { presetId: 'site', presetName: 'Site', folderName: 'Site', settings: DEFAULT_BATCH_EXPORT_SETTINGS, names: plan },
      { presetId: 'thumb', presetName: 'Thumb', folderName: 'Thumb', settings: DEFAULT_BATCH_EXPORT_SETTINGS, names: plan },
    ];
    const hook = setupWorkflow();
    await act(async () => {
      await runConfiguredBatchExport({
        project,
        scope: 'All photos',
        refs: photos,
        names: plan,
        settings: DEFAULT_BATCH_EXPORT_SETTINGS,
        destination: { kind: 'zip' },
        presetRuns: runs,
        resolveDocumentFile: async () => null,
        runBatch: hook.result.current.run,
        request: { current: () => true },
      });
    });

    expect(downloads.items).toEqual([]);
    const receipts = readProjectExportActivity();
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({
      projectId: project.id,
      delivery: 'zip',
      outcome: 'completed',
      total: 2,
      requested: 0,
      failed: 2,
    });
  });

  it('folder export with skip policy leaves existing files untouched, writes missing ones, and updates delivery heads only for written photos', async () => {
    vi.spyOn(conversion, 'exportConfiguredProjectPhotoDetailed').mockImplementation(async (ref, name) => ({
      file: new NodeFile([`fresh-${ref.id}`], name) as unknown as File,
      width: 400,
      height: 300,
    }));
    const folder = memoryFolder([['p0.jpg', 'keep-old-p0']]);
    const settings: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, conflictPolicy: 'skip' };
    const hook = setupWorkflow();

    let outcome = null as Awaited<ReturnType<typeof runConfiguredBatchExport>>;
    await act(async () => {
      outcome = await runConfiguredBatchExport({
        project,
        scope: 'All photos',
        refs: photos,
        names: plan,
        settings,
        destination: { kind: 'folder', directory: folder.handle },
        resolveDocumentFile: async () => null,
        runBatch: hook.result.current.run,
        request: { current: () => true },
      });
    });

    expect(outcome?.termination).toBe('completed');
    expect(outcome?.summary.succeeded).toBe(1);
    expect(outcome?.summary.failed.map(failure => failure.id)).toEqual(['p0']);
    // Existing p0.jpg kept its original bytes; p1.jpg was written.
    expect(new TextDecoder().decode(folder.files.get('p0.jpg')?.[0])).toBe('keep-old-p0');
    expect(new TextDecoder().decode(folder.files.get('p1.jpg')?.[0])).toBe('fresh-p1');
    // Only p1 is marked delivered in the ledger.
    const heads = readProjectDeliveryHeads(project.id, project.createdAt);
    expect(Object.keys(heads?.heads ?? {})).toEqual(['p1']);
  });

  it('de-collides filenames on a second Downloads export in the same session and records the renamed files in export-list.csv', async () => {
    vi.spyOn(conversion, 'exportConfiguredProjectPhotoDetailed').mockImplementation(async (ref, name) => ({
      file: new NodeFile([`img-${ref.id}`], name) as unknown as File,
      width: 400,
      height: 300,
    }));
    const settings: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, includeExportListCsv: true };
    const destination: BatchExportDestination = { kind: 'downloads' };
    const hook = setupWorkflow();

    // First run downloads p0.jpg, p1.jpg, export-list.csv.
    await act(async () => {
      await runConfiguredBatchExport({
        project,
        scope: 'All photos',
        refs: photos,
        names: plan,
        settings,
        destination,
        resolveDocumentFile: async () => null,
        runBatch: hook.result.current.run,
        request: { current: () => true },
      });
    });
    // Second run in same session de-collides every download name and lists the de-collided names in its CSV.
    await act(async () => {
      await runConfiguredBatchExport({
        project,
        scope: 'All photos',
        refs: photos,
        names: plan,
        settings,
        destination,
        resolveDocumentFile: async () => null,
        runBatch: hook.result.current.run,
        request: { current: () => true },
      });
    });

    expect(downloads.items.map(item => item.name)).toEqual([
      'p0.jpg',
      'p1.jpg',
      BATCH_EXPORT_LIST_FILE_NAME,
      'p0 (2).jpg',
      'p1 (2).jpg',
      'export-list (2).csv',
    ]);
    const secondCsv = await readBlobText(downloads.items[5]!.file);
    expect(secondCsv).toContain('"p0 (2).jpg"');
    expect(secondCsv).toContain('"p1 (2).jpg"');
  });
});
