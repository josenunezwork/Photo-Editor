// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageCollectionSnapshot, GeneralImageCollectionStorePort } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import { CollectionStoredPage } from './CollectionStoredPage';
import { COLLECTION_COPY as COPY } from './collectionCopy';

afterEach(cleanup);
describe('explicit previous-write reconciliation', () => {
  it.each(['write-intent', 'delivery-uncertain'] as const)('offers a readback action for persisted %s without requesting another output', async deliveryState => {
    const snapshot = { manifestDigest: 'a'.repeat(64), fence: { projectId: 'project', collectionId: 'collection', generation: 1 }, counts: { total: 1 }, manifest: { visualRequirements: [] } } as unknown as GeneralImageCollectionSnapshot;
    const item = { memberId: 'member', name: 'Photo.png', member: { kind: 'image' }, executionState: 'ready', deliveryState, sourceRequired: false, reason: null };
    const store = { readReviewPage: vi.fn(async () => [{ item, preview: null }]) } as unknown as GeneralImageCollectionStorePort;
    const reconcile = vi.fn(); const retry = vi.fn(); const download = vi.fn();
    render(<CollectionStoredPage snapshot={snapshot} store={store} busy={false} onInspect={vi.fn()} onDownload={download} onRetry={retry} onReconcile={reconcile} />);
    const button = await screen.findByRole('button', { name: COPY.checkPreviousWrite });
    expect(reconcile).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(reconcile).toHaveBeenCalledWith(item);
    expect(retry).not.toHaveBeenCalled(); expect(download).not.toHaveBeenCalled();
  });
});
