// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { LibraryProject } from '@/lib/library/types';

const previews = vi.hoisted(() => ({ count: 0 }));
const methods = vi.hoisted(() => ({ list: [] as unknown[] }));
const method = vi.hoisted(() => ({
  methodId: 'm1', version: 1, contentDigest: 'd1',
  program: { name: 'Clean background', description: 'Clean background' }, proof: { samples: [] },
}));

vi.mock('@/lib/automation/generalImage/projectRoleMethodLibrary', () => ({
  listProjectRoleMethods: () => Promise.resolve({ incarnation: 'i', methods: methods.list, queues: new Map() }),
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
    runProjectRoleBatch: async (_m: unknown, ids: readonly string[], _read: unknown, onRow: (row: unknown) => void) => {
      for (const photoId of ids) onRow({ photoId, confidence: { reasons: photoId === 'c' ? ['person-detected'] : [] },
        output: photoId === 'c' ? null : { sourceDigest: 's', outputDigest: 'o' } });
    },
  };
});

methods.list.push(method);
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

describe('Run Automation glyphs', () => {
  it('marks the ready and held summaries with an icon and keeps their words', async () => {
    await runReview();
    const ready = screen.getByText(COPY.ready, { exact: false }).closest('summary')!;
    expect(ready.querySelector('svg[aria-hidden="true"][data-glyph="ready"]')).toBeTruthy();
    expect(ready.textContent).toContain(`${COPY.ready} (2)`);
    const held = screen.getByRole('heading', { name: COPY.held });
    expect(held.querySelector('svg[aria-hidden="true"][data-glyph="held"]')).toBeTruthy();
  });

  it('gives each held photo a reason glyph beside the reason sentence, shown once', async () => {
    await runReview();
    const row = screen.getByText('c.png').closest('li')!;
    const glyph = row.querySelector('[data-glyph="person"]')!;
    expect(glyph.hasAttribute('title')).toBe(false);
    expect(glyph.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
    expect(row.textContent).toContain(COPY.reason('person-detected'));
  });

  it('shows the three-slot glyph on the sample step', async () => {
    render(<ProjectRoleMethods project={project} selectedIds={[]} readSource={() => Promise.reject(new Error('unused'))} />);
    const select = await screen.findByRole('combobox');
    await waitFor(() => expect(within(select).getAllByRole('option').length).toBe(2));
    fireEvent.change(select, { target: { value: 'm1' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.replace }));
    // rec-rundesign: the legend shows a short label; the full sentence stays its screen-reader text and tooltip.
    const legend = (await screen.findByText(COPY.samples)).closest('legend')!;
    expect(legend.querySelector('svg[aria-hidden="true"][data-glyph="samples"]')).toBeTruthy();
    expect(legend.querySelector(`[title="${COPY.samples}"]`)).toBeTruthy();
  });

  it('illustrates the empty state and keeps its caption', async () => {
    methods.list.length = 0;
    try {
      render(<ProjectRoleMethods project={project} selectedIds={[]} readSource={() => Promise.reject(new Error('unused'))} />);
      const caption = await screen.findByText(COPY.empty);
      expect(caption.closest('div')!.querySelector('svg[aria-hidden="true"][data-glyph="empty"]')).toBeTruthy();
    } finally { methods.list.push(method); }
  });
});
