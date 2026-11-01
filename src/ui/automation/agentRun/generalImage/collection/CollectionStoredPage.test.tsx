// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageCollectionSnapshot, GeneralImageCollectionStorePort } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import { CollectionStoredPage } from './CollectionStoredPage';
import { COLLECTION_COPY as COPY } from './collectionCopy';

afterEach(cleanup);
describe('collection row refresh keyboard continuity', () => {
  it('retains keyed row controls while a newer header is waiting for checked metadata', async () => {
    const snapshot = { manifestDigest: 'a'.repeat(64), fence: { projectId: 'project', collectionId: 'collection', generation: 1 }, counts: { total: 1 } } as unknown as GeneralImageCollectionSnapshot;
    const item = { memberId: 'member', name: 'Photo.png', member: { kind: 'image' }, executionState: 'ready', deliveryState: 'awaiting-destination', reason: null, sourceRequired: false };
    const readPage = vi.fn().mockResolvedValueOnce([item]).mockImplementationOnce(() => new Promise(() => {}));
    const store = { readPage } as unknown as GeneralImageCollectionStorePort;
    const inspect = vi.fn();
    const props = { store, busy: false, onInspect: inspect, onDownload: vi.fn(), onRetry: vi.fn(), onReconcile: vi.fn() };
    const { rerender } = render(<CollectionStoredPage {...props} snapshot={snapshot} />);
    const button = await screen.findByRole('button', { name: COPY.inspect(item.name) });
    button.focus();
    rerender(<CollectionStoredPage {...props} snapshot={{ ...snapshot, revision: 2 }} />);
    expect(screen.getByRole('button', { name: COPY.inspect(item.name) })).toBe(button);
    expect(document.activeElement).toBe(button);
    expect(screen.getByText(COPY.refreshingRows)).toBeTruthy();
    fireEvent.click(button);
    expect(inspect).toHaveBeenCalledWith(item);
  });
});
