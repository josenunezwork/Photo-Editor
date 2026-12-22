import { describe, expect, it } from 'vitest';
import type { CollectionCensusEntry } from '@/lib/automation/generalImage/collection/collectionSourceRegistry';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { supportsCollectionDraftHolds } from './collectionDraftHolds';

const method = { definition: { artifact: { kind: 'python' } } } as GeneralImageMethodVersion;
const status = { modelRouting: { ...GENERAL_IMAGE_TEST_POLICY, critic: { ...GENERAL_IMAGE_TEST_POLICY.critic, maxCostMicrosPerCall: 100_000_000 }, 'expert-critic': { ...GENERAL_IMAGE_TEST_POLICY['expert-critic'], maxCostMicrosPerCall: 1_000_000 } }, imageService: null } as unknown as GeneralImageWorkerStatus;
const census = [{ status: 'ready' }, { status: 'ready' }] as unknown as readonly CollectionCensusEntry[];

describe('draft collection hold admission', () => {
  it('keeps the valid first-only canary path while refusing an unsupported non-canary review hold', () => {
    expect(supportsCollectionDraftHolds(method, status, census.slice(0, 1), false, false)).toBe(true);
    expect(supportsCollectionDraftHolds(method, status, census, false, false)).toBe(false);
  });
  it('requires the same parent allowance to fund selection plus the mandatory expert canary before Start', () => {
    const priced = { ...status, modelRouting: { ...GENERAL_IMAGE_TEST_POLICY, routine: { ...GENERAL_IMAGE_TEST_POLICY.routine, maxCostMicrosPerCall: 10_000_000 }, critic: { ...GENERAL_IMAGE_TEST_POLICY.critic, maxCostMicrosPerCall: 1_000_000 }, 'expert-critic': { ...GENERAL_IMAGE_TEST_POLICY['expert-critic'], maxCostMicrosPerCall: 10_000_000 } } };
    expect(supportsCollectionDraftHolds(method, priced, census, false, true, { modelMicros: 20_000_000, imageMicros: 0, totalMicros: 20_000_000 })).toBe(false);
    expect(supportsCollectionDraftHolds(method, priced, census, false, true, { modelMicros: 30_000_000, imageMicros: 0, totalMicros: 30_000_000 })).toBe(true);
  });
  it('does not clamp a selection request ceiling to make optional sampling available', () => {
    const unsupported = { ...status, modelRouting: { ...GENERAL_IMAGE_TEST_POLICY, routine: { ...GENERAL_IMAGE_TEST_POLICY.routine, maxCostMicrosPerCall: 100_000_001 } } };
    expect(supportsCollectionDraftHolds(method, unsupported, census, false, true)).toBe(false);
  });
});
