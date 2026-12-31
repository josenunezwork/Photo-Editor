// @vitest-environment jsdom
import { IDBFactory } from 'fake-indexeddb';
import { forgetProjectRowsForTests } from '@/lib/library/projectRows';
import { File as NodeFile } from 'node:buffer';

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import * as batchExport from '@/lib/library/batchExport';
import { DEFAULT_BATCH_EXPORT_SETTINGS, type BatchExportDestination } from '@/lib/library/batchExportSettings';
import { loadProjectDeliveryHeads } from '@/lib/library/projectDeliveryLedger';
import { readProjectExportActivity } from '@/lib/library/projectExportActivity';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import * as workflow from '@/ui/projects/useProjectBatchExportWorkflow';

import { runConfiguredBatchExport, type DeliveredExportPart, type SettledExportPart } from './batchExportDelivery';
import * as conversion from './convertBatchExportFile';
import type { PresetExportRun } from './exportPresetBatch';

const downloads = vi.hoisted(() => ({ names: [] as string[] }));
vi.mock('@/lib/export/exportFormats', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/export/exportFormats')>(),
  downloadBlob: (_blob: Blob, name: string) => { downloads.names.push(name); },
}));

const photos: LibraryDocumentRef[] = Array.from({ length: 4 }, (_, index) => ({
  id: `p${index}`, title: `Photo ${index}`, width: 30, height: 20, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `snap-${index}`, fidelity: 'editable' },
} as LibraryDocumentRef));
const project: LibraryProject = { id: 'library-project-cat', name: 'Catalogue', createdAt: 7, updatedAt: 7, documents: photos };
const namesOf = (refs: readonly LibraryDocumentRef[]) => refs.map(ref => ({ id: ref.id, title: ref.title, fileName: `${ref.id}.png` }));
const part = (name: string, refs: readonly LibraryDocumentRef[]): PresetExportRun => ({
  presetId: name, presetName: name, folderName: name, settings: DEFAULT_BATCH_EXPORT_SETTINGS, names: namesOf(refs), refs, progress: name,
});
/** Shop takes p0 and p1; Social takes p1, p2 and p3: only p1 goes to both. */
const parts = [part('Shop', photos.slice(0, 2)), part('Social', photos.slice(1))];

/** An in-memory origin-private folder: the staged ZIP appends, truncates and seeks like the real writable. */
function memoryDirectory() {
  const files = new Map<string, Uint8Array[]>();
  const dirs = new Map<string, FileSystemDirectoryHandle>();
  const handle = {
    kind: 'directory',
    async *keys() { yield* files.keys(); yield* dirs.keys(); },
    async getDirectoryHandle(name: string) {
      if (!dirs.has(name)) dirs.set(name, memoryDirectory().handle);
      return dirs.get(name)!;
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
              chunks.push(bytes instanceof Blob ? new Uint8Array(await bytes.arrayBuffer()) : bytes.slice());
            },
            truncate: async (size: number) => {
              const all = new Uint8Array(await new Blob(chunks as BlobPart[]).arrayBuffer()).slice(0, size);
              chunks.splice(0, chunks.length, all);
            },
            seek: async () => {},
            close: async () => {
              files.set(name, chunks);
            },
            abort: async () => {},
          };
        },
      };
    },
    async removeEntry(name: string) { files.delete(name); dirs.delete(name); },
  };
  return { handle: handle as unknown as FileSystemDirectoryHandle, files, dirs };
}

let opfs = memoryDirectory();
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('indexedDB', new IDBFactory());
  forgetProjectRowsForTests();
  downloads.names = [];
  opfs = memoryDirectory();
  Object.defineProperty(navigator, 'storage', { configurable: true, value: { getDirectory: async () => opfs.handle } });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

interface During { stopAt?: number; leaveAt?: number; before?: (count: number) => void }

/**
 * Runs the export. At the given file (from 1, across parts) it presses Stop or leaves the page while that file is being
 * made; the file waits until a render has shown the running export, because Stop belongs to the shown one.
 */
async function run(destination: BatchExportDestination, presetRuns?: readonly PresetExportRun[], { stopAt, leaveAt, before }: During = {}) {
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id, cullRequest: null, projectAutomationProjectId: null });
  const hook = renderHook(() => workflow.useProjectBatchExportWorkflow('detail', project.id));
  let count = 0;
  let reached = () => {}, resume = () => {};
  const atFile = new Promise<void>(resolve => { reached = resolve; });
  const afterwards = new Promise<void>(resolve => { resume = resolve; });
  vi.spyOn(conversion, 'exportConfiguredProjectPhotoDetailed').mockImplementation(async (ref, name) => {
    count += 1;
    before?.(count);
    if (count === (stopAt ?? leaveAt)) { reached(); await afterwards; }
    return { file: new NodeFile([`${ref.id}|${name}`], name) as unknown as File, width: 10, height: 20 };
  });
  const delivered: DeliveredExportPart[] = [];
  let settled = null as readonly SettledExportPart[] | null;
  let running = null as ReturnType<typeof runConfiguredBatchExport> | null;
  await act(async () => {
    running = runConfiguredBatchExport({
      project, scope: 'Destinations', refs: presetRuns ? photos : photos.slice(0, 3), names: namesOf(photos), settings: DEFAULT_BATCH_EXPORT_SETTINGS,
      destination, ...(presetRuns ? { presetRuns } : {}), resolveDocumentFile: async () => null,
      runBatch: (...args) => hook.result.current.run(...args), request: { current: () => true },
      onPartDelivered: value => delivered.push(value), onPartsSettled: value => { settled = value; },
    });
    if (stopAt ?? leaveAt) await atFile;
  });
  if (stopAt) act(() => { hook.result.current.stop(); });
  if (leaveAt) hook.unmount();
  resume();
  let outcome = null as Awaited<ReturnType<typeof runConfiguredBatchExport>>;
  await act(async () => { outcome = await running; });
  return { delivered, settled, outcome };
}
const idsByPart = (delivered: readonly DeliveredExportPart[]) => delivered.map(({ index, photoIds }) => [index, photoIds]);

it('exports each part with its own photos into one ZIP, and reports them only once it is saved', async () => {
  let earlier = -1;
  const { delivered, settled, outcome } = await run({ kind: 'zip' }, parts, { before: count => { if (count === 5) earlier = downloads.names.length; } });
  expect(earlier).toBe(0);
  expect(downloads.names).toEqual(['Catalogue.zip']);
  expect(idsByPart(delivered)).toEqual([[0, ['p0', 'p1']], [1, ['p1', 'p2', 'p3']]]);
  expect(outcome?.summary).toEqual({ total: 4, succeeded: 4, failed: [] });
  const receipts = readProjectExportActivity();
  expect(receipts).toMatchObject([{ total: 4, requested: 4, unrequested: 0, outcome: 'completed' }]);
  expect(new Set(delivered.map(entry => entry.receiptId))).toEqual(new Set([receipts[0]!.id]));
  expect(Object.keys((await loadProjectDeliveryHeads({ projectId: project.id, projectCreatedAt: project.createdAt }))!.heads).sort()).toEqual(['p0', 'p1', 'p2', 'p3']);
  expect(settled?.map(entry => entry.names.get('p1'))).toEqual(['p1.png', 'p1.png']);
});

it('reports nothing delivered for a ZIP stopped before it was saved', async () => {
  const { delivered, settled } = await run({ kind: 'zip' }, parts, { stopAt: 4 });
  expect([delivered, downloads.names]).toEqual([[], []]);
  expect(settled?.every(entry => entry.delivered.length === 0 && entry.names.size === 0)).toBe(true);
  expect(await loadProjectDeliveryHeads({ projectId: project.id, projectCreatedAt: project.createdAt })).toBeNull();
});

it('keeps a finished part, and the files already written of the next, when a folder export is stopped', async () => {
  const folder = memoryDirectory();
  const { delivered, outcome } = await run({ kind: 'folder', directory: folder.handle }, parts, { stopAt: 5 });
  expect(outcome?.termination).toBe('stopped');
  expect(idsByPart(delivered)[0]).toEqual([0, ['p0', 'p1']]);
  // Whatever was written before Stop is counted, and nothing else: p3 was never made into a file.
  const second = delivered.find(entry => entry.index === 1)?.photoIds ?? [];
  const social = await folder.handle.getDirectoryHandle('Social');
  const names: string[] = [];
  for await (const name of social.keys()) names.push(name);
  expect(second.map(id => `${id}.png`).sort()).toEqual(names.sort());
  expect(second).not.toContain('p3');
});

it('counts files already in the folder although the page was left', async () => {
  const folder = memoryDirectory();
  const { delivered, outcome } = await run({ kind: 'folder', directory: folder.handle }, undefined, { leaveAt: 3 });
  expect(outcome).toBeNull();
  const saved = [...folder.files.keys()].sort();
  expect(saved.length).toBeGreaterThan(0);
  expect((delivered[0]?.photoIds ?? []).map(id => `${id}.png`).sort()).toEqual(saved);
  expect(delivered[0]?.photoIds).not.toContain('p2');
});

it('counts downloads only when every one was handed over', async () => {
  expect((await run({ kind: 'downloads' }, undefined, { stopAt: 2 })).delivered).toEqual([]);
  cleanup();
  expect((await run({ kind: 'downloads' }, undefined)).delivered).toMatchObject([{ index: 0, via: 'downloads', photoIds: ['p0', 'p1', 'p2'] }]);
});

it('reports nothing delivered when the export is lost, and names a photo that could not be made', async () => {
  const real = batchExport.runControlledProjectExport;
  const lost = vi.spyOn(batchExport, 'runControlledProjectExport').mockRejectedValue(new Error('lost'));
  expect((await run({ kind: 'folder', directory: memoryDirectory().handle }, undefined)).delivered).toEqual([]);
  lost.mockImplementation(real);
  cleanup();
  const { delivered, settled } = await run({ kind: 'folder', directory: memoryDirectory().handle }, undefined,
    { before: count => { if (count === 2) throw new Error('/private/secret'); } });
  expect(delivered[0]?.photoIds).toEqual(['p0', 'p2']);
  expect([...settled![0]!.problems.keys()]).toEqual(['p1']);
  expect(settled![0]!.problems.get('p1')).not.toContain('secret');
});

it('carries overCapIds on delivered parts so destinations remember over-limit photos', async () => {
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id, cullRequest: null, projectAutomationProjectId: null });
  const hook = renderHook(() => workflow.useProjectBatchExportWorkflow('detail', project.id));
  vi.spyOn(conversion, 'exportConfiguredProjectPhotoDetailed').mockImplementation(async (ref, name) => ({
    file: new NodeFile([`${ref.id}|${name}`], name) as unknown as File, width: 10, height: 20,
    ...(ref.id === 'p1' ? { overFileSizeCap: { bytes: 300_000, capKb: 200 } } : {}),
  }));
  const delivered: DeliveredExportPart[] = [];
  await act(async () => {
    await runConfiguredBatchExport({
      project, scope: 'Destinations', refs: photos.slice(0, 2), names: namesOf(photos.slice(0, 2)),
      settings: { ...DEFAULT_BATCH_EXPORT_SETTINGS, maxFileKb: 200 },
      destination: { kind: 'folder', directory: memoryDirectory().handle },
      resolveDocumentFile: async () => null,
      runBatch: (...args) => hook.result.current.run(...args), request: { current: () => true },
      onPartDelivered: value => delivered.push(value),
    });
  });
  expect(delivered).toMatchObject([{ index: 0, photoIds: ['p0', 'p1'], overCapIds: ['p1'] }]);
});
