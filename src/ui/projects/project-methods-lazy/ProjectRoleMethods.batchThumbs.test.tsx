// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { LibraryProject } from '@/lib/library/types';
import { rgbaPreviewDataUrl } from './projectMethodPreviewThumb';

const previews = vi.hoisted(() => ({ ids: [] as string[] }));
const method = vi.hoisted(() => ({
  methodId: 'm1', version: 1, contentDigest: 'd1',
  program: { name: 'Clean background', description: 'Clean background' }, proof: { samples: [] },
}));
const raster = vi.hoisted(() => (value: number) => ({ width: 2, height: 2, data: new Uint8ClampedArray(16).fill(value) }));

vi.mock('@/lib/automation/generalImage/projectRoleMethodLibrary', () => ({
  listProjectRoleMethods: () => Promise.resolve({ incarnation: 'i', methods: [method], queues: new Map() }),
  saveProjectRoleMethod: () => Promise.resolve(true),
  saveProjectRoleQueue: () => Promise.resolve(true),
}));
// The per-row preview renders the same pixels the batch delivered, as the real runner does for a ready row.
vi.mock('@/lib/automation/generalImage/projectRoleBatch', () => ({
  previewRoleSample: (_program: unknown, photoId: string) => {
    previews.ids.push(photoId);
    return Promise.resolve({ before: raster(10), sample: { photoId, raster: photoId === 'c' ? null : raster(200), confidence: { reasons: [] } } });
  },
  reproduceApprovedRoleOutput: () => Promise.resolve(null),
  runProjectRoleBatch: async (_m: unknown, ids: readonly string[], _read: unknown,
    visit: (row: unknown, raster: unknown, source: unknown) => void) => {
    for (const photoId of ids) {
      const held = photoId === 'c';
      visit({ photoId, confidence: { reasons: held ? ['person-detected'] : [] },
        output: held ? null : { sourceDigest: 's', outputDigest: 'o' } }, held ? null : raster(200), held ? null : raster(10));
    }
  },
}));

import { ProjectRoleMethods } from './ProjectRoleMethods';
import { PROJECT_ROLE_METHOD_COPY as COPY } from './projectRoleMethodCopy';

beforeAll(() => { (globalThis as { indexedDB?: unknown }).indexedDB ??= {}; });
afterEach(() => { cleanup(); localStorage.clear(); });

const project = {
  id: 'p1', createdAt: '2026-12-01T00:00:00.000Z',
  documents: ['a', 'b', 'c'].map(id => ({ id, title: `${id}.png`, source: { kind: 'file' } })),
} as unknown as LibraryProject;

const url = (value: number) => rgbaPreviewDataUrl({ ...raster(value), rgba: new Uint8Array(raster(value).data) });

describe('Run Automation review thumbnails from the run', () => {
  it('previews only held rows; ready rows show the run pixels as the same thumbnails', async () => {
    previews.ids = [];
    render(<ProjectRoleMethods project={project} selectedIds={[]} readSource={() => Promise.reject(new Error('unused'))} />);
    const select = await screen.findByRole('combobox');
    await waitFor(() => expect(within(select).getAllByRole('option').length).toBe(2));
    fireEvent.change(select, { target: { value: 'm1' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.run }));
    await screen.findByText(COPY.summary(2, 1));

    for (const name of ['a.png', 'b.png']) {
      const row = screen.getByText(name).closest('li')!;
      await waitFor(() => expect(within(row).getByRole('img', { name: COPY.rowBefore(name) }).getAttribute('src')).toBe(url(10)));
      expect(within(row).getByRole('img', { name: COPY.rowAfter(name) }).getAttribute('src')).toBe(url(200));
    }
    const heldRow = screen.getByText('c.png').closest('li')!;
    await waitFor(() => expect(within(heldRow).getByRole('img', { name: COPY.rowBefore('c.png') }).getAttribute('src')).toBe(url(10)));
    const after = within(heldRow).getByRole('img', { name: COPY.rowAfter('c.png') });
    expect(after.tagName).toBe('SPAN');
    expect(after.textContent).toBe(COPY.noResult);
    expect(heldRow.textContent).toContain(COPY.reasons(['person-detected']));
    expect(previews.ids).toEqual(['c']);
  });
});
