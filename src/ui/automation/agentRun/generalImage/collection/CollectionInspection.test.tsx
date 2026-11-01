// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageCollectionItemSnapshot, GeneralImageCollectionSnapshot, GeneralImageCollectionStorePort } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import { CollectionInspection } from './CollectionInspection';
import { COLLECTION_COPY as COPY } from './collectionCopy';
import { COLLECTION_REVIEW_COPY as REVIEW_COPY } from './collectionReviewCopy';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const snapshot = { fence: { projectId: 'project', collectionId: 'collection' }, manifest: { visualRequirements: [] } } as unknown as GeneralImageCollectionSnapshot;
function fixture(ready: boolean) {
  const item = { memberId: 'member', member: { kind: 'image', index: 0 }, name: 'Photo', revision: 1, executionState: ready ? 'ready' : 'needs-repair', deliveryState: ready ? 'written' : 'not-ready', result: ready ? {} : null, reason: null } as unknown as GeneralImageCollectionItemSnapshot;
  const store = { readPage: vi.fn().mockResolvedValue([item]), readSource: vi.fn().mockResolvedValue({ png: new Blob(['full original']) }), readResult: vi.fn().mockResolvedValue(null), isSourceCurrent: vi.fn().mockResolvedValue(true), isResultCurrent: vi.fn() } as unknown as GeneralImageCollectionStorePort;
  return { item, store };
}
describe('collection full-size inspection availability', () => {
  it('does not describe a failed attempt original as a retained display preview', async () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn().mockReturnValue('blob:original'), revokeObjectURL: vi.fn() });
    const { item, store } = fixture(false);
    render(<CollectionInspection snapshot={snapshot} item={item} store={store} />);
    await screen.findByRole('img', { name: COPY.original });
    expect(screen.queryByText(REVIEW_COPY.fullSizeUnavailable)).toBeNull();
    expect(store.readResult).toHaveBeenCalledTimes(1);
  });
  it('identifies an unavailable written result without claiming a preview is rendered', async () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn().mockReturnValue('blob:original'), revokeObjectURL: vi.fn() });
    const { item, store } = fixture(true);
    render(<CollectionInspection snapshot={snapshot} item={item} store={store} />);
    await screen.findByText(REVIEW_COPY.fullSizeUnavailable);
    expect(screen.queryByRole('img', { name: COPY.result })).toBeNull();
  });
});
