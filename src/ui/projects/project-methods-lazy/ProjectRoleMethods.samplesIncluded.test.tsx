// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { chooseSelectOption } from '@/ui/automation/agentRun/chooseSelectOption';

import type { LibraryProject } from '@/lib/library/types';

const state = vi.hoisted(() => ({ calls: [] as { ids: readonly string[]; voters?: readonly string[] }[], reproduced: [] as string[] }));
const method = vi.hoisted(() => ({
  methodId: 'm1', version: 1, contentDigest: 'd1', program: { name: 'Clean', description: 'Clean', policies: {} as { toneSync?: string } },
  proof: { samples: [{ photoId: 'a' }, { photoId: 'b' }] },
}));

vi.mock('@/lib/automation/generalImage/projectRoleMethodLibrary', () => ({
  listProjectRoleMethods: () => Promise.resolve({ incarnation: 'i', methods: [method], queues: new Map() }),
  saveProjectRoleMethod: () => Promise.resolve(true),
  saveProjectRoleQueue: () => Promise.resolve(true),
}));
vi.mock('@/lib/automation/generalImage/projectRoleBatch', () => {
  const raster = () => ({ width: 2, height: 2, data: new Uint8Array(16).fill(200) });
  return {
    previewRoleSample: () => Promise.reject(new Error('unused')),
    reproduceApprovedRoleOutput: (_m: unknown, row: { photoId: string }) => { state.reproduced.push(row.photoId); return Promise.resolve(raster()); },
    runProjectRoleBatch: async (_m: unknown, ids: readonly string[], _read: unknown, visit: (...args: unknown[]) => void,
      _signal: unknown, options?: { toneSetPhotoIds?: readonly string[] }) => {
      state.calls.push({ ids: [...ids], ...(options?.toneSetPhotoIds ? { voters: [...options.toneSetPhotoIds] } : {}) });
      for (const photoId of ids) visit({ photoId, ...(method.program.policies.toneSync && options?.toneSetPhotoIds && options.toneSetPhotoIds.length >= 3 ? { setSummary: {} } : {}), confidence: { tier: 'auto-pass', reasons: [] }, output: { sourceDigest: 's', outputDigest: 'o' } }, raster(), raster());
    },
  };
});

import { ProjectRoleMethods } from './ProjectRoleMethods';
import { PROJECT_ROLE_METHOD_COPY as COPY } from './projectRoleMethodCopy';

const ALL = ['a', 'b', 'c', 'd', 'e', 'f'];
const project = {
  id: 'p1', createdAt: '2026-12-01T00:00:00.000Z', documents: ALL.map(id => ({ id, title: `${id}.png`, source: { kind: 'file' } })),
} as unknown as LibraryProject;

beforeAll(() => {
  (globalThis as { indexedDB?: unknown }).indexedDB ??= {};
  URL.createObjectURL ??= () => 'blob:x';
  URL.revokeObjectURL ??= () => undefined;
});
afterEach(() => { cleanup(); state.calls = []; state.reproduced = []; method.program.policies = {}; });

it('checks and exports the approved samples with the rest: 6 photos, 6 of 6', async () => {
  render(<ProjectRoleMethods project={project} selectedIds={[]} readSource={() => Promise.reject(new Error('unused'))} />);
  chooseSelectOption(await screen.findByRole('combobox'), 'Clean');
  expect(screen.getByText(COPY.batchScope(6, 2))).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: COPY.run }));
  await screen.findByText('6 of 6 ready');
  // One turn, one row per photo; the samples do not vote on the set's brightness.
  expect(state.calls).toEqual([{ ids: ALL, voters: ['c', 'd', 'e', 'f'] }]);
  expect(screen.getByRole('button', { name: 'Export: 6 ready' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: COPY.exportReady }));
  await screen.findByText(/6 photos/);
  expect(state.reproduced).toEqual(ALL);
});

it('keeps to the selection: an approved sample outside it is not run', async () => {
  render(<ProjectRoleMethods project={project} selectedIds={['a', 'c']} readSource={() => Promise.reject(new Error('unused'))} />);
  chooseSelectOption(await screen.findByRole('combobox'), 'Clean');
  expect(screen.getByText(COPY.batchScopeSelected(2, 1))).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: COPY.run }));
  await screen.findByText('2 of 2 ready');
  expect(state.calls).toEqual([{ ids: ['a', 'c'], voters: ['c'] }]);
});

it('says a sample can differ from its approved preview, only when the run matches brightness', async () => {
  method.program.policies = { toneSync: 'set-median' };
  const view = render(<ProjectRoleMethods project={project} selectedIds={[]} readSource={() => Promise.reject(new Error('unused'))} />);
  chooseSelectOption(await screen.findByRole('combobox'), 'Clean');
  expect(screen.getByText(COPY.samplesMatched)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: COPY.run }));
  await screen.findByText('6 of 6 ready');
  expect(screen.getByText(COPY.samplesMatched)).toBeTruthy();
  view.unmount();
  // Two photos beside the samples are too few to match, so the samples come out as approved.
  render(<ProjectRoleMethods project={project} selectedIds={['a', 'b', 'c', 'd']} readSource={() => Promise.reject(new Error('unused'))} />);
  chooseSelectOption(await screen.findByRole('combobox'), 'Clean');
  expect(screen.queryByText(COPY.samplesMatched)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: COPY.run }));
  await screen.findByText('4 of 4 ready');
  expect(screen.queryByText(COPY.samplesMatched)).toBeNull();
});
