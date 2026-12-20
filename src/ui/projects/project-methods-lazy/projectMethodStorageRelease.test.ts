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

it('hides the offer when dry-run measurement rejects or finds zero releasable bytes, and re-measures on measureKey change', async () => {
  let dryRuns = 0;
  const release = vi.fn(async (_projectId: string, options?: { readonly dryRun?: boolean }) => {
    expect(options?.dryRun).toBe(true);
    dryRuns += 1;
    if (dryRuns === 1 || dryRuns === 3) return { runs: 1, results: 2, bytes: HELD };
    if (dryRuns === 2) throw new Error('idb busy');
    return { runs: 0, results: 0, bytes: 0 };
  });
  const database = { releaseStoppedRunCandidates: release };
  const { result, rerender } = renderHook(
    ({ measureKey }: { measureKey: number }) => useProjectMethodStorageRelease(database, 'project', true, measureKey),
    { initialProps: { measureKey: 1 } },
  );
  await waitFor(() => expect(result.current.offer).toMatchObject({ bytes: HELD, runs: 1, pending: false }));

  rerender({ measureKey: 2 });
  await waitFor(() => expect(result.current.offer).toBeUndefined());

  rerender({ measureKey: 3 });
  await waitFor(() => expect(result.current.offer).toMatchObject({ bytes: HELD, runs: 1, pending: false }));

  rerender({ measureKey: 4 });
  await waitFor(() => expect(result.current.offer).toBeUndefined());
  expect(dryRuns).toBe(4);
});

it.fails('ignores a same-tick double-trigger of onFree so freeing runs once and does not erase its confirmation message', async () => {
  // Defect at src/ui/projects/project-methods-lazy/projectMethodStorageRelease.ts:42-53:
  // onFree guards on React state `pending` instead of a ref. Calling onFree twice before React commits the
  // `setPending(true)` render fires two concurrent release calls; if the second sees 0 bytes left and resolves
  // second, it overwrites `message` to null.
  let held = HELD;
  const resolvers: Array<() => void> = [];
  const release = vi.fn((_projectId: string, options?: { readonly dryRun?: boolean }) => {
    if (options?.dryRun) return Promise.resolve({ runs: held ? 1 : 0, results: held ? 3 : 0, bytes: held });
    const bytes = held;
    held = 0;
    return new Promise<{ runs: number; results: number; bytes: number }>((resolve) => {
      resolvers.push(() => resolve({ runs: bytes ? 1 : 0, results: bytes ? 3 : 0, bytes }));
    });
  });
  const database = { releaseStoppedRunCandidates: release };
  const { result } = renderHook(() => useProjectMethodStorageRelease(database, 'project', true, 1));
  await waitFor(() => expect(result.current.offer).toBeDefined());

  // Same-tick double click before React re-renders with pending: true.
  act(() => {
    result.current.offer!.onFree();
    result.current.offer!.onFree();
  });

  await waitFor(() => expect(resolvers.length).toBeGreaterThan(0));
  act(() => { resolvers.forEach((resolve) => resolve()); });
  await waitFor(() => expect(result.current.offer).toBeUndefined());

  const nonDryRunCalls = release.mock.calls.filter(([, options]) => !options?.dryRun);
  expect(nonDryRunCalls).toHaveLength(1);
  expect(result.current.message).toBe(COPY.freed(HELD));
});
