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
});
