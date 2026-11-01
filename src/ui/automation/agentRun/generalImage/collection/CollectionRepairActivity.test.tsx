// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageCollectionSnapshot, GeneralImageCollectionStorePort } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import { CollectionRepairActivity } from './CollectionRepairActivity';
import { COLLECTION_NUMERIC_REPAIR_COPY as COPY } from './collectionNumericRepairCopy';

afterEach(cleanup);
const snapshot = { manifestDigest: 'a'.repeat(64), fence: { projectId: 'project', collectionId: 'collection', generation: 1 }, manifest: { members: [{ memberId: 'member', index: 0 }] } } as unknown as GeneralImageCollectionSnapshot;

describe('actual collection adjustment activity', () => {
  it('does not infer live repair work merely from a retained collection', () => {
    const store = { readPage: vi.fn() } as unknown as GeneralImageCollectionStorePort;
    render(<CollectionRepairActivity snapshot={snapshot} activities={[]} store={store} />);
    expect(screen.queryByText(COPY.activity)).toBeNull();
    expect(store.readPage).not.toHaveBeenCalled();
  });
  it('labels the actual runtime phase and resolves only bounded local photo metadata', async () => {
    const readPage = vi.fn(async () => [{ memberId: 'member', name: 'Local photo.png' }]);
    const store = { readPage } as unknown as GeneralImageCollectionStorePort;
    render(<CollectionRepairActivity snapshot={snapshot} activities={[{ memberId: 'member', phase: 'proposing-repair' }]} store={store} />);
    expect(screen.getByText(COPY.stages['proposing-repair'])).toBeTruthy();
    expect(await screen.findByText('Local photo.png')).toBeTruthy();
    expect(readPage).toHaveBeenCalledWith({ fence: snapshot.fence, offset: 0, limit: 1 });
    expect(screen.queryByRole('img')).toBeNull();
  });
});
