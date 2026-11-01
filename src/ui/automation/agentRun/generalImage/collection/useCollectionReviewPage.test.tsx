// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageCollectionSnapshot, GeneralImageCollectionStorePort } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import { useCollectionReviewPage } from './useCollectionReviewPage';

afterEach(cleanup);
const snapshot = { manifestDigest: 'a'.repeat(64), fence: { projectId: 'project', collectionId: 'collection', generation: 1 } } as GeneralImageCollectionSnapshot;
const entry = (id: string) => ({ item: { memberId: id, revision: 1 }, preview: { memberId: id, revision: 1, png: new Blob(['small']), width: 192, height: 96, beforeRect: { x: 0, y: 0, width: 96, height: 96 }, afterRect: { x: 96, y: 0, width: 96, height: 96 } } });
describe('checked collection review page lifecycle', () => {
  it('ignores late pages and checks only the bounded page tokens', async () => {
    let resolveOld!: (value: unknown) => void;
    const readReviewPage = vi.fn().mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; })).mockResolvedValueOnce([entry('new')]);
    const isReviewPreviewCurrent = vi.fn().mockResolvedValue(true);
    const store = { readReviewPage, isReviewPreviewCurrent } as unknown as GeneralImageCollectionStorePort;
    const { result, rerender } = renderHook(({ page }) => useCollectionReviewPage(snapshot, store, page), { initialProps: { page: 0 } });
    rerender({ page: 1 });
    await waitFor(() => expect(result.current.previews.has('new')).toBe(true));
    resolveOld([entry('old')]);
    await Promise.resolve();
    expect(result.current.items?.[0]?.memberId).toBe('new');
    expect(isReviewPreviewCurrent).toHaveBeenCalledTimes(1);
    expect(readReviewPage).toHaveBeenLastCalledWith({ fence: snapshot.fence, offset: 25, limit: 25 });
  });
  it('keeps readable metadata when preview currentness fails', async () => {
    const store = { readReviewPage: vi.fn().mockResolvedValue([entry('member')]), isReviewPreviewCurrent: vi.fn().mockResolvedValue(false) } as unknown as GeneralImageCollectionStorePort;
    const { result } = renderHook(() => useCollectionReviewPage(snapshot, store, 0));
    await waitFor(() => expect(result.current.items?.[0]?.memberId).toBe('member'));
    expect(result.current.previews.size).toBe(0);
    expect(result.current.failed).toBe(false);
  });
});

it('clears in-flight state after an initial page failure', async () => {
  const store = { readReviewPage: vi.fn().mockRejectedValue(new Error('unavailable')) } as unknown as GeneralImageCollectionStorePort;
  const { result } = renderHook(() => useCollectionReviewPage(snapshot, store, 0));
  await waitFor(() => expect(result.current.failed).toBe(true));
  expect(result.current.refreshing).toBe(false);
  expect(result.current.items).toBeNull();
});

it('settles a failed new page without showing the preceding page as current', async () => {
  const store = { readReviewPage: vi.fn().mockResolvedValueOnce([entry('first')]).mockRejectedValueOnce(new Error('unavailable')), isReviewPreviewCurrent: vi.fn().mockResolvedValue(true) } as unknown as GeneralImageCollectionStorePort;
  const { result, rerender } = renderHook(({ page }) => useCollectionReviewPage(snapshot, store, page), { initialProps: { page: 0 } });
  await waitFor(() => expect(result.current.refreshing).toBe(false));
  rerender({ page: 1 });
  await waitFor(() => expect(result.current.failed).toBe(true));
  expect(result.current.refreshing).toBe(false);
  expect(result.current.items).toBeNull();
});
