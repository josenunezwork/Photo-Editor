// @vitest-environment jsdom
import { IDBFactory } from 'fake-indexeddb';
import { forgetProjectRowsForTests } from '@/lib/library/projectRows';
import { File as NodeFile } from 'node:buffer';

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_BATCH_EXPORT_SETTINGS,
  type BatchExportSettings,
} from '@/lib/library/batchExportSettings';
import { loadProjectDeliveryHeads } from '@/lib/library/projectDeliveryLedger';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useProjectBatchExportWorkflow } from '@/ui/projects/useProjectBatchExportWorkflow';

import { runConfiguredBatchExport } from './batchExportDelivery';
import * as conversion from './convertBatchExportFile';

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
  vi.stubGlobal('indexedDB', new IDBFactory());
  forgetProjectRowsForTests();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('batchExportDelivery edge cases', () => {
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
    const heads = await loadProjectDeliveryHeads({ projectId: project.id, projectCreatedAt: project.createdAt });
    expect(Object.keys(heads?.heads ?? {})).toEqual(['p1']);
  });
});
