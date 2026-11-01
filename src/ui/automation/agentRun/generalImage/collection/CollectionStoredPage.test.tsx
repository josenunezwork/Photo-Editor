import { COLLECTION_REVIEW_COPY as REVIEW_COPY } from './collectionReviewCopy';
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageCollectionSnapshot, GeneralImageCollectionStorePort } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import { CollectionStoredPage } from './CollectionStoredPage';
import { COLLECTION_COPY as COPY } from './collectionCopy';

afterEach(cleanup);
describe('collection row refresh keyboard continuity', () => {
  it('retains keyed row controls while a newer header is waiting for checked metadata', async () => {
    const snapshot = { manifestDigest: 'a'.repeat(64), fence: { projectId: 'project', collectionId: 'collection', generation: 1 }, counts: { total: 1, active: 0 }, manifest: { visualRequirements: [] } } as unknown as GeneralImageCollectionSnapshot;
    const item = { memberId: 'member', name: 'Photo.png', member: { kind: 'image' }, executionState: 'ready', deliveryState: 'awaiting-destination', reason: null, sourceRequired: false };
    const readPage = vi.fn().mockResolvedValueOnce([item]).mockImplementationOnce(() => new Promise(() => {}));
    const store = { readReviewPage: (...args: unknown[]) => readPage(...args).then((items: unknown[]) => items.map(item => ({ item, preview: null }))), isReviewPreviewCurrent: vi.fn().mockResolvedValue(false) } as unknown as GeneralImageCollectionStorePort;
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


it('offers individual edit only for inactive image exceptions and keeps explicit row actions', async () => {
  const snapshot = { manifestDigest: 'a'.repeat(64), fence: { projectId: 'project', collectionId: 'collection', generation: 1 }, counts: { total: 1, active: 0 }, manifest: { visualRequirements: [] } } as unknown as GeneralImageCollectionSnapshot;
  const item = { memberId: 'member', name: 'Photo.png', member: { kind: 'image' }, executionState: 'needs-repair', deliveryState: 'not-ready', reason: null, sourceRequired: false };
  const store = { readReviewPage: vi.fn().mockResolvedValue([{ item, preview: null }]), isReviewPreviewCurrent: vi.fn().mockResolvedValue(false) } as unknown as GeneralImageCollectionStorePort;
  const edit = vi.fn();
  const props = { store, busy: false, onInspect: vi.fn(), onDownload: vi.fn(), onRetry: vi.fn(), onReconcile: vi.fn(), onEditIndividually: edit };
  const { rerender } = render(<CollectionStoredPage {...props} snapshot={snapshot} />);
  fireEvent.click(await screen.findByRole('button', { name: REVIEW_COPY.editIndividually }));
  expect(edit).toHaveBeenCalledWith(item);
  rerender(<CollectionStoredPage {...props} busy snapshot={snapshot} />);
  expect(screen.queryByRole('button', { name: REVIEW_COPY.editIndividually })).toBeNull();
});

it('shows a settled page error without permanent loading or aria-busy', async () => {
  const snapshot = { manifestDigest: 'a'.repeat(64), fence: { projectId: 'project', collectionId: 'collection', generation: 1 }, counts: { total: 1, active: 0 }, manifest: { visualRequirements: [] } } as unknown as GeneralImageCollectionSnapshot;
  const store = { readReviewPage: vi.fn().mockRejectedValue(new Error('unavailable')) } as unknown as GeneralImageCollectionStorePort;
  render(<CollectionStoredPage snapshot={snapshot} store={store} busy={false} onInspect={vi.fn()} onDownload={vi.fn()} onRetry={vi.fn()} onReconcile={vi.fn()} />);
  await screen.findByText(COPY.error);
  expect(screen.getByRole('region', { name: COPY.results }).getAttribute('aria-busy')).toBe('false');
  expect(screen.queryByText(COPY.loading)).toBeNull();
});
