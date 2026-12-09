// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PROJECT_METHOD_STORAGE_RELEASE_COPY as COPY } from './projectMethodStorageFullCopy';
import { useProjectMethodStorageRelease } from './projectMethodStorageRelease';

afterEach(cleanup);

const HELD = 2 * 1024 ** 3;

it('measures with a dry run, frees only on onFree, then re-measures', async () => {
  let held = HELD;
  const release = vi.fn(async (_projectId: string, options?: { readonly dryRun?: boolean }) => {
    const result = { runs: held ? 2 : 0, results: held ? 5 : 0, bytes: held };
    if (!options?.dryRun) held = 0;
    return result;
  });
  const database = { releaseStoppedRunCandidates: release };
  const { result } = renderHook(() => useProjectMethodStorageRelease(database, 'project', true, 1));
  await waitFor(() => expect(result.current.offer).toMatchObject({ bytes: HELD, runs: 2, pending: false }));
  expect(release.mock.calls.every(([, options]) => options?.dryRun === true)).toBe(true);

  act(() => result.current.offer!.onFree());
  await waitFor(() => expect(result.current.message).toBe(COPY.freed(HELD)));
  expect(release.mock.calls.filter(([, options]) => !options?.dryRun)).toEqual([['project']]);
  await waitFor(() => expect(result.current.offer).toBeUndefined());
});

it('never measures or offers while the screen shows no storage-full reason', async () => {
  const release = vi.fn(async () => ({ runs: 2, results: 5, bytes: HELD }));
  const { result } = renderHook(() => useProjectMethodStorageRelease({ releaseStoppedRunCandidates: release }, 'project', false, 1));
  await act(async () => {});
  expect(result.current.offer).toBeUndefined();
  expect(release).not.toHaveBeenCalled();
});

it('says nothing was removed when freeing fails', async () => {
  const release = vi.fn(async (_projectId: string, options?: { readonly dryRun?: boolean }) => {
    if (!options?.dryRun) throw new Error('blocked');
    return { runs: 1, results: 1, bytes: HELD };
  });
  const { result } = renderHook(() => useProjectMethodStorageRelease({ releaseStoppedRunCandidates: release }, 'project', true, 1));
  await waitFor(() => expect(result.current.offer).toBeDefined());
  act(() => result.current.offer!.onFree());
  await waitFor(() => expect(result.current.message).toBe(COPY.failed));
  await waitFor(() => expect(result.current.offer?.pending).toBe(false));
});
