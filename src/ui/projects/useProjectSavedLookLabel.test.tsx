// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ProjectLookLabel } from '@/lib/library/libraryDb';
import { primarySavedProjectLook, useProjectSavedLookLabel } from './useProjectSavedLookLabel';

const mocks = vi.hoisted(() => ({
  readProjectLookLabels: vi.fn<(projectIds: readonly string[]) => Promise<ReadonlyMap<string, readonly ProjectLookLabel[]>>>(),
  listeners: new Set<(change: { kind: string; projectId?: string } | null) => void>(),
}));

vi.mock('@/lib/library/libraryDb', () => ({
  readProjectLookLabels: mocks.readProjectLookLabels,
}));
vi.mock('@/lib/library/libraryNotifications', () => ({
  subscribeLibraryChanges: (listener: (change: { kind: string; projectId?: string } | null) => void) => {
    mocks.listeners.add(listener);
    return () => { mocks.listeners.delete(listener); };
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listeners.clear();
  mocks.readProjectLookLabels.mockResolvedValue(new Map());
});
afterEach(cleanup);

it('picks the first non-stale saved look in name order and ignores stale looks', () => {
  expect(primarySavedProjectLook(undefined)).toBeNull();
  expect(primarySavedProjectLook([{ methodId: 'm1', name: 'Old', stale: true }])).toBeNull();
  expect(primarySavedProjectLook([
    { methodId: 'm1', name: 'A Stale', stale: true },
    { methodId: 'm2', name: 'Warm Studio', stale: false },
    { methodId: 'm3', name: 'Clean White', stale: false },
  ])).toEqual({ methodId: 'm3', name: 'Clean White', stale: false });
});

it('reads on demand when projectId is set, refreshes on looks-changed, and clears on project switch or error', async () => {
  mocks.readProjectLookLabels.mockImplementation(async ([id]) => {
    if (id === 'p1') return new Map([['p1', [{ methodId: 'm1', name: 'Storefront whites', stale: false, contentDigest: 'd1' }]]]);
    return new Map();
  });

  const { result, rerender } = renderHook(({ id }: { id: string | null }) => useProjectSavedLookLabel(id), {
    initialProps: { id: null as string | null },
  });
  expect(result.current).toBeNull();
  expect(mocks.readProjectLookLabels).not.toHaveBeenCalled();

  rerender({ id: 'p1' });
  await waitFor(() => expect(result.current?.name).toBe('Storefront whites'));
  expect(mocks.readProjectLookLabels).toHaveBeenCalledWith(['p1']);

  // Switching projects immediately hides the previous project's look rather than flashing it.
  rerender({ id: 'p2' });
  expect(result.current).toBeNull();
  await waitFor(() => expect(mocks.readProjectLookLabels).toHaveBeenCalledWith(['p2']));
  expect(result.current).toBeNull();

  // Switching back refreshes and reacts to looks-changed for that project.
  rerender({ id: 'p1' });
  await waitFor(() => expect(result.current?.name).toBe('Storefront whites'));
  mocks.readProjectLookLabels.mockResolvedValueOnce(new Map([['p1', [{ methodId: 'm1', name: 'Catalog neutral', stale: false, contentDigest: 'd2' }]]]));
  act(() => {
    for (const listener of mocks.listeners) listener({ kind: 'looks-changed', projectId: 'other' });
  });
  expect(result.current?.name).toBe('Storefront whites');
  act(() => {
    for (const listener of mocks.listeners) listener({ kind: 'looks-changed', projectId: 'p1' });
  });
  await waitFor(() => expect(result.current?.name).toBe('Catalog neutral'));

  // A read error clears the look safely without throwing.
  mocks.readProjectLookLabels.mockRejectedValueOnce(new Error('idb unavailable'));
  act(() => {
    for (const listener of mocks.listeners) listener({ kind: 'looks-changed', projectId: 'p1' });
  });
  await waitFor(() => expect(result.current).toBeNull());
});
