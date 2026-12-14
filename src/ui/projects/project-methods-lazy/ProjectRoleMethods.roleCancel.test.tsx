// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { LibraryProject } from '@/lib/library/types';
import { PROJECT_RUN_AUTOMATION_COPY as RUN_COPY } from '@/ui/projects/recorded-lazy/projectRunAutomationCopy';

const state = vi.hoisted(() => ({
  gate: null as Promise<void> | null, failOn: null as string | null, previews: 0, visited: [] as string[], sawSignal: false, held: null as string | null,
}));
const method = vi.hoisted(() => ({
  methodId: 'm1', version: 1, contentDigest: 'd1',
  program: { name: 'Clean background', description: 'Clean background' }, proof: { samples: [] },
}));

vi.mock('@/lib/automation/generalImage/projectRoleMethodLibrary', () => ({
  listProjectRoleMethods: () => Promise.resolve({ incarnation: 'i', methods: [method], queues: new Map() }),
  saveProjectRoleMethod: () => Promise.resolve(true),
  saveProjectRoleQueue: () => Promise.resolve(true),
}));
// Behaves like runProjectRoleBatch: one row at a time with its pixels, Cancel throws before the next photo.
vi.mock('@/lib/automation/generalImage/projectRoleBatch', () => {
  const raster = (value: number) => ({ width: 2, height: 2, data: new Uint8Array(16).fill(value) });
  return {
    previewRoleSample: (_program: unknown, photoId: string) => {
      state.previews++;
      return Promise.resolve({ before: raster(10), sample: { photoId, raster: raster(200), confidence: { reasons: [] } } });
    },
    reproduceApprovedRoleOutput: () => Promise.resolve(raster(200)),
    runProjectRoleBatch: async (_m: unknown, ids: readonly string[], _read: unknown,
      visit: (row: unknown, raster: unknown, source: unknown) => void, signal?: AbortSignal) => {
      state.sawSignal = signal instanceof AbortSignal;
      for (const photoId of ids) {
        if (photoId === 'b' && state.gate) await state.gate;
        signal?.throwIfAborted();
        if (photoId === state.failOn) throw new Error('render failed');
        state.visited.push(photoId);
        const held = photoId === state.held;
        visit({ photoId, confidence: { tier: held ? 'hold' : 'auto-pass', reasons: held ? ['person-detected'] : [] },
          output: held ? null : { sourceDigest: 's', outputDigest: 'o' } }, held ? null : raster(200), raster(10));
      }
    },
  };
});

import { ProjectRoleMethods } from './ProjectRoleMethods';
import { PROJECT_ROLE_METHOD_COPY as COPY } from './projectRoleMethodCopy';

beforeAll(() => { (globalThis as { indexedDB?: unknown }).indexedDB ??= {}; });
afterEach(() => {
  cleanup(); localStorage.clear();
  Object.assign(state, { gate: null, failOn: null, previews: 0, visited: [], sawSignal: false, held: null });
});

const project = {
  id: 'p1', createdAt: '2026-12-01T00:00:00.000Z',
  documents: ['a', 'b', 'c'].map(id => ({ id, title: `${id}.png`, source: { kind: 'file' } })),
} as unknown as LibraryProject;

async function start() {
  render(<ProjectRoleMethods project={project} selectedIds={[]} readSource={() => Promise.reject(new Error('unused'))} />);
  const select = await screen.findByRole('combobox');
  await waitFor(() => expect(within(select).getAllByRole('option').length).toBe(2));
  fireEvent.change(select, { target: { value: 'm1' } });
  fireEvent.click(screen.getByRole('button', { name: COPY.run }));
}

describe('Check Other Photos: Cancel and partial rows', () => {
  it('lists each photo as it is checked, and Cancel keeps the finished rows', async () => {
    let release = () => {};
    state.gate = new Promise<void>(resolve => { release = resolve; });
    await start();
    await screen.findByText(COPY.checking(1, 3));
    expect(state.sawSignal).toBe(true);
    // Photo a is listed while b is still being checked.
    expect(screen.getByText('a.png')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: RUN_COPY.recipeCancel }));
    await act(async () => { release(); await new Promise(resolve => setTimeout(resolve, 20)); });
    await screen.findByText(RUN_COPY.recipeStopped(1, 3));
    expect(RUN_COPY.recipeStopped(1, 3)).toBe('Stopped after 1 of 3 photos.');
    expect(state.visited).toEqual(['a']);
    expect(screen.getByText('a.png')).toBeTruthy();
    expect(screen.queryByText('b.png')).toBeNull();
    expect(screen.queryByRole('button', { name: RUN_COPY.recipeCancel })).toBeNull();
    expect((screen.getByRole('button', { name: COPY.run }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('keeps the rows already checked when one photo throws', async () => {
    state.failOn = 'b';
    await start();
    await screen.findByText(RUN_COPY.recipeStopped(1, 3));
    expect(screen.getByText('a.png')).toBeTruthy();
    expect(screen.queryByText(COPY.loadFailed)).toBeNull();
    expect(screen.getByText(COPY.summary(1, 0))).toBeTruthy();
  });

  it('makes review thumbnails from the run only: no ready or held photo is rendered a second time', async () => {
    state.held = 'c';
    await start();
    await screen.findByText(COPY.summary(2, 1));
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(state.previews).toBe(0);
    const heldRow = screen.getByText('c.png').closest('li')!;
    expect(within(heldRow).getByRole('img', { name: COPY.rowBefore('c.png') }).tagName).toBe('IMG');
    expect(within(heldRow).getByRole('img', { name: COPY.rowAfter('c.png') }).textContent).toBe(COPY.noResult);
  });
});
