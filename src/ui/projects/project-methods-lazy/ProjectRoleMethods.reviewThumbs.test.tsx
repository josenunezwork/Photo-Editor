// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { LibraryProject } from '@/lib/library/types';

const previews = vi.hoisted(() => ({ count: 0 }));
const method = vi.hoisted(() => ({
  methodId: 'm1', version: 1, contentDigest: 'd1',
  program: { name: 'Clean background', description: 'Clean background' }, proof: { samples: [] },
}));

vi.mock('@/lib/automation/generalImage/projectRoleMethodLibrary', () => ({
  listProjectRoleMethods: () => Promise.resolve({ incarnation: 'i', methods: [method], queues: new Map() }),
  saveProjectRoleMethod: () => Promise.resolve(true),
  saveProjectRoleQueue: () => Promise.resolve(true),
}));
vi.mock('@/lib/automation/generalImage/projectRoleBatch', () => {
  const raster = (value: number) => ({ width: 2, height: 2, data: new Uint8ClampedArray(16).fill(value) });
  return {
    previewRoleSample: (_program: unknown, photoId: string) => {
      previews.count++;
      return Promise.resolve({ before: raster(10), sample: { photoId, raster: photoId === 'c' ? null : raster(200), confidence: { reasons: [] } } });
    },
    reproduceApprovedRoleOutput: () => Promise.resolve(null),
    // As the real runner: every row comes with the source it read, a ready row also with its result.
    runProjectRoleBatch: async (_m: unknown, ids: readonly string[], _read: unknown,
      onRow: (row: unknown, raster: unknown, source: unknown) => void) => {
      for (const photoId of ids) onRow({ photoId, confidence: { reasons: photoId === 'c' ? ['person-detected'] : [] },
        output: photoId === 'c' ? null : { sourceDigest: 's', outputDigest: 'o' } }, photoId === 'c' ? null : raster(200), raster(10));
    },
  };
});

import { ProjectRoleMethods } from './ProjectRoleMethods';
import { PROJECT_ROLE_METHOD_COPY as COPY } from './projectRoleMethodCopy';

beforeAll(() => { (globalThis as { indexedDB?: unknown }).indexedDB ??= {}; });
afterEach(() => { cleanup(); localStorage.clear(); });

const project = {
  id: 'p1', createdAt: '2026-12-01T00:00:00.000Z',
  documents: ['a', 'b', 'c'].map(id => ({ id, title: `${id}.png`, source: { kind: 'file' } })),
} as unknown as LibraryProject;

async function runReview() {
  render(<ProjectRoleMethods project={project} selectedIds={[]} readSource={() => Promise.reject(new Error('unused'))} />);
  const select = await screen.findByRole('combobox');
  await waitFor(() => expect(within(select).getAllByRole('option').length).toBe(2));
  fireEvent.change(select, { target: { value: 'm1' } });
  fireEvent.click(screen.getByRole('button', { name: COPY.run }));
  await screen.findByText(COPY.summary(2, 1));
}

describe('Run Automation review rows', () => {
  it('shows before and after thumbnails on every ready and held photo row', async () => {
    previews.count = 0;
    await runReview();
    for (const name of ['a.png', 'b.png', 'c.png']) {
      const row = screen.getByText(name).closest('li')!;
      await waitFor(() => expect(within(row).getByRole('img', { name: COPY.rowBefore(name) }).tagName).toBe('IMG'));
      const after = within(row).getByRole('img', { name: COPY.rowAfter(name) });
      expect(after.tagName === 'IMG' ? after.getAttribute('src') : after.textContent).toBe(name === 'c.png' ? COPY.noResult : after.getAttribute('src'));
    }
    // Thumbnails come from the run: no photo is rendered again for its review row.
    expect(previews.count).toBe(0);
  });

  it('keeps Save This List inside More', async () => {
    await runReview();
    const more = screen.getByText(COPY.more).closest('details')!;
    expect(within(more).getByRole('button', { name: COPY.saveQueue })).toBeTruthy();
    expect(within(more).getByRole('button', { name: COPY.openQueue })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: COPY.saveQueue })).toHaveLength(1);
  });
});
