// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LibraryProject } from '@/lib/library/types';

const state = vi.hoisted(() => ({ gate: null as null | Promise<void> }));
const method = vi.hoisted(() => ({
  methodId: 'm1', version: 1, contentDigest: 'd1',
  program: { name: 'Clean background', description: 'Clean background' }, proof: { samples: [] },
}));
const raster = vi.hoisted(() => (value: number) => ({ width: 2, height: 2, data: new Uint8Array(16).fill(value) }));

vi.mock('@/lib/export/encode', async original => ({ ...await original<typeof import('@/lib/export/encode')>(), downloadBlob: vi.fn() }));
vi.mock('@/lib/automation/generalImage/projectRoleMethodLibrary', () => ({
  listProjectRoleMethods: () => Promise.resolve({ incarnation: 'i', methods: [method], queues: new Map() }),
  saveProjectRoleMethod: () => Promise.resolve(true),
  saveProjectRoleQueue: () => Promise.resolve(true),
}));
vi.mock('@/lib/automation/generalImage/projectRoleBatch', () => ({
  previewRoleSample: () => Promise.reject(new Error('no second render')),
  // The gate holds the second photo, so "Exporting 1 of 3" can be read before the export ends.
  reproduceApprovedRoleOutput: async (_m: unknown, row: { photoId: string }) => {
    if (row.photoId === 'b' && state.gate) await state.gate;
    return raster(row.photoId.charCodeAt(0));
  },
  runProjectRoleBatch: async (_m: unknown, ids: readonly string[], _read: unknown,
    visit: (row: unknown, raster: unknown, source: unknown) => void) => {
    for (const photoId of ids) {
      visit({ photoId, confidence: { tier: 'auto-pass', reasons: [] }, output: { sourceDigest: 's', outputDigest: 'o' } }, raster(200), raster(10));
    }
  },
}));

import { ProjectRoleMethods } from './ProjectRoleMethods';
import { PROJECT_ROLE_METHOD_COPY as COPY } from './projectRoleMethodCopy';

const folder = () => {
  const files = new Map<string, Uint8Array>();
  const handle = (name: string) => ({
    kind: 'file',
    async getFile() { return new Blob([]); },
    async createWritable() { return { async write() {}, async close() { files.set(name, new Uint8Array()); }, async abort() {} }; },
  });
  return {
    files,
    async getFileHandle(name: string, options?: { create?: boolean }) {
      if (!files.has(name)) { if (!options?.create) throw new DOMException('missing', 'NotFoundError'); files.set(name, new Uint8Array()); }
      return handle(name);
    },
    async removeEntry(name: string) { files.delete(name); },
  };
};
const project = () => ({
  id: 'p1', createdAt: '2026-12-01T00:00:00.000Z',
  documents: ['a', 'b', 'c'].map(id => ({ id, title: `${id}.png`, source: { kind: 'file' } })),
}) as unknown as LibraryProject;
const statusText = () => screen.queryAllByRole('status').map(node => node.textContent).join('|');

beforeAll(() => { (globalThis as { indexedDB?: unknown }).indexedDB ??= {}; });
beforeEach(() => { state.gate = null; });
afterEach(() => { cleanup(); delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker; });

async function run() {
  render(<ProjectRoleMethods project={project()} selectedIds={[]} readSource={() => Promise.reject(new Error('unused'))} />);
  const select = await screen.findByRole('combobox');
  await waitFor(() => expect(within(select).getAllByRole('option').length).toBe(2));
  fireEvent.change(select, { target: { value: 'm1' } });
  fireEvent.click(screen.getByRole('button', { name: COPY.run }));
  await screen.findByText(COPY.summary(3, 0));
}

describe('export status on the role route', () => {
  it('says "Choose a folder…" while the picker is open, never "Exporting 0 of 3"', async () => {
    (window as { showDirectoryPicker?: unknown }).showDirectoryPicker = () => new Promise(() => {});
    await run();
    fireEvent.click(screen.getByRole('button', { name: COPY.exportReady }));
    await screen.findByText(COPY.choosingFolder);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(statusText()).toBe(COPY.choosingFolder);
    expect(screen.queryByText(/Exporting 0 of/)).toBeNull();
  });

  it('a cancelled picker leaves the status as it was before the click', async () => {
    let fail = (_error: unknown) => {};
    (window as { showDirectoryPicker?: unknown }).showDirectoryPicker = () => new Promise((_ok, no) => { fail = no; });
    await run();
    const before = statusText();
    fireEvent.click(screen.getByRole('button', { name: COPY.exportReady }));
    await screen.findByText(COPY.choosingFolder);
    fail(new DOMException('closed', 'AbortError'));
    await waitFor(() => expect(statusText()).toBe(before));
    expect(screen.queryByText(COPY.choosingFolder)).toBeNull();
    expect(screen.getByRole('button', { name: COPY.exportReady }).hasAttribute('disabled')).toBe(false);
  });

  it('shows progress once a folder is picked, then "3 copies saved." in the pinned status', async () => {
    let release = () => {};
    state.gate = new Promise<void>(resolve => { release = resolve; });
    const inner = folder();
    (window as { showDirectoryPicker?: unknown }).showDirectoryPicker = async () => ({ getDirectoryHandle: async () => inner });
    await run();
    fireEvent.click(screen.getByRole('button', { name: COPY.exportReady }));
    await screen.findByText('Exporting 1 of 3');
    const status = screen.getByRole('status');
    // Pinned: the status sits in the panel's first block, above the controls, and sticks while it scrolls.
    expect(status.className).toContain('sticky');
    expect(status.parentElement!.firstElementChild).toBe(status);
    release();
    await screen.findByText(COPY.exportDone(3));
    expect(COPY.exportDone(3)).toBe('3 copies saved.');
    expect(inner.files.size).toBe(3);
  });
});
