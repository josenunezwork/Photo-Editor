import { describe, expect, it } from 'vitest';
import type { GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { bindGeneralImagePythonToolContext, getGeneralImagePythonToolContext, parseGeneralImagePythonToolQualification, parseGeneralImagePythonToolQualificationJson, GENERAL_IMAGE_MATTING_HELPER_REVISION as revision } from './pythonToolContext';
const imageId = 'sha256:' + 'a'.repeat(64);
const tools = { imageId, matteForeground: { revision } };
const request = (): GeneralImageModelRequest => ({ version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, role: 'planner', routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 1000, planAllowed: true, goal: 'Edit', assets: [{ id: 'source', role: 'source', name: 'Photo', width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Edit' }], step: 1 });
describe('Node-only qualified Python discovery', () => {
  it('accepts only exact known supervisor qualification with immutable image IDs', () => {
    expect(parseGeneralImagePythonToolQualificationJson(JSON.stringify({ imageId, revision }))).toEqual({ imageId, revision });
    for (const value of [{ imageId: 'gimpshop/general-image-worker:1', revision }, { imageId, revision: 'future' }, { imageId, revision, ready: true }, { imageId, revision, tools: ['shell'] }]) expect(parseGeneralImagePythonToolQualification(value)).toBeNull();
    expect(parseGeneralImagePythonToolQualificationJson('{')).toBeNull(); expect(parseGeneralImagePythonToolQualificationJson(' '.repeat(1025))).toBeNull();
    const hostile = Object.defineProperty({}, 'imageId', { enumerable: true, get() { throw Error('getter'); } }); expect(parseGeneralImagePythonToolQualification(hostile)).toBeNull();
  });
  it('requires the exact admitted current planner object and omits critics and JSON copies', () => {
    const input = request(); let current = true;
    expect(getGeneralImagePythonToolContext(input)).toBeNull();
    bindGeneralImagePythonToolContext(input, tools, () => current);
    expect(getGeneralImagePythonToolContext(input)).toEqual(tools);
    expect(getGeneralImagePythonToolContext({ ...input })).toBeNull();
    expect(getGeneralImagePythonToolContext(JSON.parse(JSON.stringify(input)))).toBeNull();
    const critic = { ...input, role: 'critic' as const }; bindGeneralImagePythonToolContext(critic, tools, () => true); expect(getGeneralImagePythonToolContext(critic)).toBeNull();
    current = false; expect(getGeneralImagePythonToolContext(input)).toBeNull();
  });
});
