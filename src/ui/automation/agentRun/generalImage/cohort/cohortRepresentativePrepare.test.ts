import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { canChooseCohortRepresentative } from './cohortRepresentativePrepare';

const method = { definition: { artifact: { kind: 'python' } } } as GeneralImageMethodVersion;
const status = { runtime: 'ready', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, cohortSelection: { version: 'general-image-cohort-selection-v1', ready: true } } as GeneralImageWorkerStatus;
const required = GENERAL_IMAGE_TEST_POLICY.routine.maxCostMicrosPerCall + 2 * GENERAL_IMAGE_TEST_POLICY['expert-critic'].maxCostMicrosPerCall;
const budget = { modelMicros: required, imageMicros: 0, totalMicros: required };

describe('representative intake readiness', () => {
  it('requires the dedicated capability, preview sharing and the existing combined allowance', () => {
    expect(canChooseCohortRepresentative(status, method, true, budget)).toBe(true);
    expect(canChooseCohortRepresentative(status, method, false, budget)).toBe(false);
    expect(canChooseCohortRepresentative({ ...status, cohortSelection: undefined }, method, true, budget)).toBe(false);
    expect(canChooseCohortRepresentative({ ...status, cohortSelection: { ...status.cohortSelection!, ready: false } }, method, true, budget)).toBe(false);
    expect(canChooseCohortRepresentative(status, method, true, { ...budget, modelMicros: required - 1 })).toBe(false);
    expect(canChooseCohortRepresentative(status, method, true, { ...budget, totalMicros: required - 1 })).toBe(false);
    expect(budget).toEqual({ modelMicros: required, imageMicros: 0, totalMicros: required });
  });

  it('includes the image-method canary ceiling without creating a second allowance', () => {
    const imageMethod = { definition: { artifact: { kind: 'image-service' } } } as GeneralImageMethodVersion;
    const imageStatus = { ...status, imageService: { provider: 'image', model: 'image', maxCostMicrosPerCall: 100, executionRevision: 'image-fixed' } };
    expect(canChooseCohortRepresentative(imageStatus, imageMethod, true, { ...budget, imageMicros: 100 })).toBe(false);
    expect(canChooseCohortRepresentative(imageStatus, imageMethod, true, { ...budget, imageMicros: 100, totalMicros: required + 100 })).toBe(true);
  });
});
