import { describe, expect, it } from 'vitest';
import { parseGeneralImageModelRequest } from './protocol';
import { GENERAL_IMAGE_METHOD_LIMITS } from './methodTypes';
import { GENERAL_IMAGE_REGION_LIMITS } from './regionTypes';
import { GENERAL_IMAGE_PROTOCOL } from './types';

const request = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner', routingPolicyId: 'a'.repeat(64), routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 5_000_000, planAllowed: true,
  goal: 'Recolor the truck', assets: [{ id: 'source', name: 'Photo', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null,
  shareEvidence: false, remainingExperiments: 16, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'The truck is blue', status: 'open' }], step: 1,
};
const metadata = (index: number) => ({ methodId: `method-${index}`, version: 1, contentDigest: index.toString(16).padStart(64, '0'), name: `Method ${index}`, purpose: 'Apply a tint', appliesWhen: 'Suitable source', excludes: '', parameters: [], referenceSlots: [], artifactKind: 'python' });

describe('planner region allowance and method catalog admission', () => {
  it('admits a bounded task-wide remaining region count only for the planner', () => {
    expect(parseGeneralImageModelRequest(request)).not.toBeNull();
    for (const remainingRegionOperations of [0, GENERAL_IMAGE_REGION_LIMITS.maxRegionOperations]) {
      expect(parseGeneralImageModelRequest({ ...request, remainingRegionOperations })?.remainingRegionOperations).toBe(remainingRegionOperations);
    }
    for (const remainingRegionOperations of [-1, GENERAL_IMAGE_REGION_LIMITS.maxRegionOperations + 1, 0.5, NaN, null, '1']) {
      expect(parseGeneralImageModelRequest({ ...request, remainingRegionOperations })).toBeNull();
    }
    const critic = { ...request, role: 'critic', planAllowed: false, routing: { route: 'critic', reason: 'critic' }, requirements: [{ id: 'req-1', text: 'The truck is blue' }] };
    expect(parseGeneralImageModelRequest({ ...critic, remainingRegionOperations: 0 })).toBeNull();
  });
  it('reports bounded method-creation capacity to the planner without critic leakage', () => {
    for (const remainingMethodCreations of [0, GENERAL_IMAGE_METHOD_LIMITS.createdVersions]) {
      expect(parseGeneralImageModelRequest({ ...request, remainingMethodCreations })?.remainingMethodCreations).toBe(remainingMethodCreations);
    }
    for (const remainingMethodCreations of [-1, GENERAL_IMAGE_METHOD_LIMITS.createdVersions + 1, 0.5, NaN, null, '1']) {
      expect(parseGeneralImageModelRequest({ ...request, remainingMethodCreations })).toBeNull();
    }
    const critic = { ...request, role: 'critic', planAllowed: false, routing: { route: 'critic', reason: 'critic' }, requirements: [{ id: 'req-1', text: 'The truck is blue' }] };
    expect(parseGeneralImageModelRequest({ ...critic, remainingMethodCreations: 0 })).toBeNull();
  });
  it('admits eight selected plus eight created method descriptions but no seventeenth', () => {
    expect(GENERAL_IMAGE_METHOD_LIMITS.methods).toBe(8);
    expect(GENERAL_IMAGE_METHOD_LIMITS.createdVersions).toBe(8);
    expect(GENERAL_IMAGE_METHOD_LIMITS.catalogMethods).toBe(GENERAL_IMAGE_METHOD_LIMITS.methods + GENERAL_IMAGE_METHOD_LIMITS.createdVersions);
    const methods = Array.from({ length: GENERAL_IMAGE_METHOD_LIMITS.catalogMethods }, (_, index) => metadata(index));
    expect(parseGeneralImageModelRequest({ ...request, methods })?.methods).toHaveLength(16);
    expect(parseGeneralImageModelRequest({ ...request, methods: [...methods, metadata(16)] })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...request, methods: [...methods.slice(0, 15), { ...methods[15], program: 'unshared code' }] })).toBeNull();
  });
});
