// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { chooseSelectOption } from '@/ui/automation/agentRun/chooseSelectOption';

import type { LibraryProject } from '@/lib/library/types';
import { PROJECT_RUN_AUTOMATION_COPY as RUN_COPY } from '@/ui/projects/recorded-lazy/projectRunAutomationCopy';

const state = vi.hoisted(() => ({
  gate: null as Promise<void> | null,
  gateOn: 'b' as string,
  failOn: null as string | null,
  previews: 0,
  visited: [] as string[],
  calls: [] as { ids: readonly string[]; toneSetPhotoIds?: readonly string[] }[],
  sawSignal: false,
  held: null as string | null,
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
      visit: (row: unknown, raster: unknown, source: unknown) => void, signal?: AbortSignal,
      options?: { readonly toneSetPhotoIds?: readonly string[] }) => {
      state.sawSignal = signal instanceof AbortSignal;
      state.calls.push({ ids: [...ids], ...(options?.toneSetPhotoIds ? { toneSetPhotoIds: [...options.toneSetPhotoIds] } : {}) });
      for (const photoId of ids) {
        if (photoId === state.gateOn && state.gate) await state.gate;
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
  Object.assign(state, { gate: null, gateOn: 'b', failOn: null, previews: 0, visited: [], calls: [], sawSignal: false, held: null });
});

const project = {
  id: 'p1', createdAt: '2026-12-01T00:00:00.000Z',
  documents: ['a', 'b', 'c'].map(id => ({ id, title: `${id}.png`, source: { kind: 'file' } })),
} as unknown as LibraryProject;

async function start() {
  render(<ProjectRoleMethods project={project} selectedIds={[]} readSource={() => Promise.reject(new Error('unused'))} />);
  chooseSelectOption(await screen.findByRole('combobox'), method.program.name);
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
    fireEvent.click(screen.getByRole('button', { name: RUN_COPY.recipeStop }));
    await act(async () => { release(); await new Promise(resolve => setTimeout(resolve, 20)); });
    await screen.findByText(RUN_COPY.recipeStopped(1, 3));
    expect(RUN_COPY.recipeStopped(1, 3)).toBe('Stopped after 1 of 3 photos.');
    expect(state.visited).toEqual(['a']);
    expect(screen.getByText('a.png')).toBeTruthy();
    expect(screen.queryByText('b.png')).toBeNull();
    expect(screen.queryByRole('button', { name: RUN_COPY.recipeStop })).toBeNull();
    expect((screen.getByRole('button', { name: COPY.continueRun(2) }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('offers Continue (3 left) after cancelling at 2 of 5 photos, preserves finished rows on continue, and Start Over in More re-runs all 5', async () => {
    const five = {
      id: 'p5', createdAt: '2026-12-01T00:00:00.000Z',
      documents: ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, title: `${id}.png`, source: { kind: 'file' } })),
    } as unknown as LibraryProject;
    let release = () => {};
    state.gateOn = 'c';
    state.gate = new Promise<void>(resolve => { release = resolve; });

    render(<ProjectRoleMethods project={five} selectedIds={[]} readSource={() => Promise.reject(new Error('unused'))} />);
    chooseSelectOption(await screen.findByRole('combobox'), method.program.name);
    fireEvent.click(screen.getByRole('button', { name: COPY.run }));
    await screen.findByText(COPY.checking(2, 5));

    fireEvent.click(screen.getByRole('button', { name: RUN_COPY.recipeStop }));
    await act(async () => { release(); await new Promise(resolve => setTimeout(resolve, 20)); });
    await screen.findByText(RUN_COPY.recipeStopped(2, 5));
    expect(state.visited).toEqual(['a', 'b']);

    // Primary button offers Continue (3 left); clicking it processes only c, d, e with full toneSetPhotoIds while keeping a and b.
    state.gate = null;
    const continueBtn = screen.getByRole('button', { name: COPY.continueRun(3) });
    fireEvent.click(continueBtn);
    await screen.findByText(COPY.summary(5, 0));
    expect(state.visited).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(state.calls[1]).toEqual({ ids: ['c', 'd', 'e'], toneSetPhotoIds: ['a', 'b', 'c', 'd', 'e'] });
    expect(screen.getByRole('button', { name: COPY.runAgain })).toBeTruthy();

    // Cancel a fresh run at 2 of 5 again, then click Start Over inside More to re-run all 5 from photo 1.
    state.visited = [];
    state.calls = [];
    state.gateOn = 'c';
    state.gate = new Promise<void>(resolve => { release = resolve; });
    fireEvent.click(screen.getByRole('button', { name: COPY.runAgain }));
    await screen.findByText(COPY.checking(2, 5));
    fireEvent.click(screen.getByRole('button', { name: RUN_COPY.recipeStop }));
    await act(async () => { release(); await new Promise(resolve => setTimeout(resolve, 20)); });
    await screen.findByText(RUN_COPY.recipeStopped(2, 5));

    state.gate = null;
    fireEvent.click(screen.getByText(COPY.more));
    fireEvent.click(screen.getByRole('button', { name: COPY.startOver }));
    await screen.findByText(COPY.summary(5, 0));
    expect(state.calls[1]).toEqual({ ids: ['a', 'b', 'c', 'd', 'e'] });
    expect(state.visited).toEqual(['a', 'b', 'a', 'b', 'c', 'd', 'e']);
  });

  it('guards beforeunload while a Role Method run is active and clears it after cancel or completion', async () => {
    const dispatchUnload = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };

    let release = () => {};
    state.gateOn = 'b';
    state.gate = new Promise<void>(resolve => { release = resolve; });
    await start();
    await screen.findByText(COPY.checking(1, 3));
    expect(dispatchUnload()).toBe(true);

    // Cancel disarms beforeunload.
    fireEvent.click(screen.getByRole('button', { name: RUN_COPY.recipeStop }));
    await act(async () => { release(); await new Promise(resolve => setTimeout(resolve, 20)); });
    await screen.findByText(RUN_COPY.recipeStopped(1, 3));
    expect(dispatchUnload()).toBe(false);

    // Continuing re-arms beforeunload and completion disarms it.
    state.gateOn = 'c';
    state.gate = new Promise<void>(resolve => { release = resolve; });
    fireEvent.click(screen.getByRole('button', { name: COPY.continueRun(2) }));
    await screen.findByText(COPY.checking(2, 3));
    expect(dispatchUnload()).toBe(true);

    await act(async () => { release(); await new Promise(resolve => setTimeout(resolve, 20)); });
    await screen.findByText(COPY.summary(3, 0));
    expect(dispatchUnload()).toBe(false);
  });

  it('offers Check Other Photos instead of Continue when selection switches to untouched photos', async () => {
    const five = {
      id: 'p5-switch', createdAt: '2026-12-01T00:00:00.000Z',
      documents: ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, title: `${id}.png`, source: { kind: 'file' } })),
    } as unknown as LibraryProject;
    const view = render(<ProjectRoleMethods project={five} selectedIds={['a', 'b']} readSource={() => Promise.reject(new Error('unused'))} />);
    chooseSelectOption(await screen.findByRole('combobox'), method.program.name);
    fireEvent.click(screen.getByRole('button', { name: COPY.run }));
    await screen.findByText(COPY.summary(2, 0));

    // Switching selection to untouched photos must not claim Continue (2 left).
    view.rerender(<ProjectRoleMethods project={five} selectedIds={['c', 'd']} readSource={() => Promise.reject(new Error('unused'))} />);
    expect(screen.getByRole('button', { name: COPY.run })).toBeTruthy();
    expect(screen.queryByRole('button', { name: COPY.continueRun(2) })).toBeNull();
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
