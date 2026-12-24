// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { unzipSync } from 'fflate';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseSelectOption } from '@/ui/automation/agentRun/chooseSelectOption';

import type { LibraryProject } from '@/lib/library/types';
import { encodeRgba8Png } from '@/lib/export/pngWriter';

const download = vi.hoisted(() => vi.fn());
vi.mock('@/lib/export/exportFormats', async original => ({ ...await original<typeof import('@/lib/export/exportFormats')>(), downloadBlob: download }));

const state = vi.hoisted(() => ({ ids: ['a', 'b', 'c'] as string[], changed: new Set<string>(), reproduced: [] as string[] }));
const method = vi.hoisted(() => ({
  methodId: 'm1', version: 1, contentDigest: 'd1',
  program: { name: 'Clean background', description: 'Clean background' }, proof: { samples: [] },
}));
const raster = vi.hoisted(() => (value: number) => ({ width: 2, height: 2, data: new Uint8Array(16).fill(value) }));

vi.mock('@/lib/automation/generalImage/projectRoleMethodLibrary', () => ({
  listProjectRoleMethods: () => Promise.resolve({ incarnation: 'i', methods: [method], queues: new Map() }),
  saveProjectRoleMethod: () => Promise.resolve(true),
  saveProjectRoleQueue: () => Promise.resolve(true),
}));
vi.mock('@/lib/automation/generalImage/projectRoleBatch', () => ({
  previewRoleSample: () => Promise.reject(new Error('no second render')),
  // A photo that changed since the run no longer reproduces (null), as reproduceApprovedRoleOutput does.
  reproduceApprovedRoleOutput: (_m: unknown, row: { photoId: string }) => {
    state.reproduced.push(row.photoId);
    return Promise.resolve(state.changed.has(row.photoId) ? null : raster(row.photoId.charCodeAt(0)));
  },
  runProjectRoleBatch: async (_m: unknown, ids: readonly string[], _read: unknown,
    visit: (row: unknown, raster: unknown, source: unknown) => void) => {
    for (const photoId of ids) {
      visit({ photoId, confidence: { tier: 'auto-pass', reasons: [] }, output: { sourceDigest: 's', outputDigest: 'o' } },
        raster(200), raster(10));
    }
  },
}));

import { ProjectRoleMethods } from './ProjectRoleMethods';
import { PROJECT_ROLE_METHOD_COPY as COPY } from './projectRoleMethodCopy';
import { recordedExportFileName } from './projectRecordedExportAll';

/** A File System Access folder: lookups throw NotFoundError, bytes land on close. */
function folder(seed: Record<string, number[]> = {}) {
  const files = new Map<string, Uint8Array>(Object.entries(seed).map(([k, v]) => [k, new Uint8Array(v)]));
  const handle = (name: string) => ({
    kind: 'file',
    async getFile() { return new Blob([new Uint8Array(files.get(name) ?? [])]); },
    async createWritable() {
      const parts: Uint8Array[] = [];
      return {
        async write(data: Blob) { parts.push(await bytesOf(data)); },
        async close() { files.set(name, parts[0] ?? new Uint8Array()); },
        async abort() {},
      };
    },
  });
  return {
    files,
    async getFileHandle(name: string, options?: { create?: boolean }) {
      if (!files.has(name)) {
        if (!options?.create) throw new DOMException('missing', 'NotFoundError');
        files.set(name, new Uint8Array());
      }
      return handle(name);
    },
    async removeEntry(name: string) { files.delete(name); },
  };
}

const titles: Record<string, string> = { a: 'Red Shoe 01.png', b: 'Blue Bag.jpg', c: 'Hat.png' };
const project = () => ({
  id: 'p1', createdAt: '2026-12-01T00:00:00.000Z',
  documents: state.ids.map(id => ({ id, title: titles[id], source: { kind: 'file' } })),
}) as unknown as LibraryProject;

beforeAll(() => { (globalThis as { indexedDB?: unknown }).indexedDB ??= {}; });
beforeEach(() => { download.mockReset(); state.ids = ['a', 'b', 'c']; state.changed = new Set(); state.reproduced = []; });
afterEach(() => { cleanup(); localStorage.clear(); delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker; });

async function run(ready: number) {
  render(<ProjectRoleMethods project={project()} selectedIds={[]} readSource={() => Promise.reject(new Error('unused'))} />);
  chooseSelectOption(await screen.findByRole('combobox'), method.program.name);
  fireEvent.click(screen.getByRole('button', { name: COPY.run }));
  await screen.findByText(COPY.summary(ready, 0));
}

async function bytesOf(blob: Blob) {
  return new Uint8Array(await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader(); reader.onload = () => resolve(reader.result as ArrayBuffer); reader.onerror = reject; reader.readAsArrayBuffer(blob);
  }));
}

describe('Export Ready Photos… on the role route', () => {
  it('skips a changed photo and saves the rest into "Edited Photos", keeping a file already there', async () => {
    state.changed = new Set(['a']);
    const inner = folder({ [recordedExportFileName('Blue Bag.jpg')]: [7] });
    const folders: string[] = [];
    (window as { showDirectoryPicker?: unknown }).showDirectoryPicker = async () => ({
      getDirectoryHandle: async (name: string, options?: { create?: boolean }) => { folders.push(`${name}:${options?.create}`); return inner; },
    });
    await run(3);
    // Export is Download everywhere, not a folder-down arrow.
    expect(screen.getByRole('button', { name: COPY.exportReady }).querySelector('svg')?.getAttribute('class')).toMatch(/lucide-download/);
    fireEvent.click(screen.getByRole('button', { name: COPY.exportReady }));
    await screen.findByText('Exported 2 photos to the folder. 1 skipped because it changed since the run.');
    expect(folders).toEqual(['Edited Photos:true']);
    expect(state.reproduced).toEqual(['a', 'b', 'c']);
    expect([...inner.files.keys()]).toEqual(['Blue Bag-result.png', 'Blue Bag-result (2).png', 'Hat-result.png']);
    // The file that was already there is untouched; the new ones hold the encoded result bytes.
    expect([...inner.files.get('Blue Bag-result.png')!]).toEqual([7]);
    expect([...inner.files.get('Hat-result.png')!]).toEqual([...encodeRgba8Png(raster('c'.charCodeAt(0)))]);
  });

  it('Cancel while the folder picker is open makes no folder and writes nothing', async () => {
    const inner = folder();
    const folders: string[] = [];
    let pick = (_parent: unknown) => {};
    (window as { showDirectoryPicker?: unknown }).showDirectoryPicker = () => new Promise(resolve => { pick = resolve; });
    await run(3);
    fireEvent.click(screen.getByRole('button', { name: COPY.exportReady }));
    const cancel = await screen.findByRole('button', { name: 'Cancel' });
    await new Promise(resolve => setTimeout(resolve, 20));
    fireEvent.click(cancel);
    pick({ getDirectoryHandle: async (name: string, options?: { create?: boolean }) => { folders.push(`${name}:${options?.create}`); return inner; } });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull());
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(folders).toEqual([]);
    expect(state.reproduced).toEqual([]);
    expect(inner.files.size).toBe(0);
  });

  it('is offered for one ready photo without a folder picker, and Export Copy uses the same file name', async () => {
    state.ids = ['a'];
    await run(1);
    fireEvent.click(screen.getByText(new RegExp(COPY.ready)));
    fireEvent.click(screen.getByRole('button', { name: COPY.exportCopy }));
    await waitFor(() => expect(download).toHaveBeenCalledTimes(1));
    const single = download.mock.calls[0]![1] as string;
    expect(single).toBe('Red Shoe 01-result.png');
    fireEvent.click(screen.getByRole('button', { name: COPY.exportReady }));
    await waitFor(() => expect(download).toHaveBeenCalledTimes(2));
    expect(download.mock.calls[1]![1]).toBe('ready-photos.zip');
    const entries = unzipSync(await bytesOf(download.mock.calls[1]![0] as Blob));
    expect(Object.keys(entries)).toEqual([single]);
    expect([...entries[single]!]).toEqual([...await bytesOf(download.mock.calls[0]![0] as Blob)]);
    await screen.findByText('Exported 1 photo as a zip.');
  });
});
