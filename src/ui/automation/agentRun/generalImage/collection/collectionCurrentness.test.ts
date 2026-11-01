import { describe, expect, it } from 'vitest';
import type { GeneralImageCollectionSnapshot } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import { sameCollectionUiContext } from './collectionCurrentness';

const snapshot = { manifestDigest: 'a'.repeat(64), fence: { projectId: 'project', collectionId: 'collection', projectIncarnation: 'incarnation', collectionEpoch: 'epoch', generation: 2, forgetEpoch: null, eraseEpoch: null } } as GeneralImageCollectionSnapshot;
describe('collection UI lifecycle currentness', () => {
  it('allows factual header updates without treating them as a new delivery authority', () => {
    expect(sameCollectionUiContext({ ...snapshot, revision: 8 }, snapshot)).toBe(true);
    expect(sameCollectionUiContext(null, snapshot)).toBe(false);
    expect(sameCollectionUiContext({ ...snapshot, manifestDigest: 'b'.repeat(64) }, snapshot)).toBe(false);
    for (const fence of [{ ...snapshot.fence, projectIncarnation: 'recreated' }, { ...snapshot.fence, generation: 3 }, { ...snapshot.fence, forgetEpoch: 'forgotten' }, { ...snapshot.fence, eraseEpoch: 'erased' }, { ...snapshot.fence, collectionEpoch: 'renewed' }]) {
      expect(sameCollectionUiContext({ ...snapshot, fence }, snapshot)).toBe(false);
    }
  });
});
