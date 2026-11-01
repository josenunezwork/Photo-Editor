import { describe, expect, it } from 'vitest';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageMethodDefinition, GeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodTypes';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageExperimentRequest } from '@/lib/automation/generalImage/types';
import { methodContext, validImageMethodExecution, validMethodExecution } from './methodExecution';

const definition: GeneralImageMethodDefinition = {
  schema: 'general-image-method-v1', name: 'Recolor', purpose: 'Recolor selected pixels', appliesWhen: 'A matching region exists', excludes: '', guidance: '',
  parameters: [{ name: 'hue', type: 'number', min: 0, max: 360, default: 100 }], referenceSlots: [{ name: 'sample', required: true }],
  artifact: { kind: 'python', program: 'def edit(images, context): return {}' },
};
const invocation: GeneralImageMethodInvocation = { parameters: [{ name: 'hue', value: 120 }], referenceBindings: [{ name: 'sample', assetId: 'reference' }], targetRegionId: 'region_1' };
const assets = [{ id: 'source', name: 'source', role: 'source' as const, width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, { id: 'reference', name: 'reference', role: 'reference' as const, width: 1, height: 1, rgbaBase64: 'AAAAAA==' }];
async function fixture(): Promise<GeneralImageExperimentRequest> {
  return { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, program: (definition.artifact as { program: string }).program, targetRegionId: 'region_1', assets, method: { definition, invocation, contentDigest: await digestGeneralImageMethodDefinition(definition), invocationDigest: await digestGeneralImageMethodInvocation(invocation) } };
}

describe('method execution binding', () => {
  it('admits exact artifact and invocation, and passes scalar and reference bindings as data', async () => {
    const request = await fixture();
    expect(await validMethodExecution(request, assets)).toBe(true);
    expect(methodContext(request)).toEqual({ parameters: { hue: 120 }, referenceBindings: { sample: 'reference' } });
  });
  it('binds a generative method to its exact prompt and service execution context', async () => {
    const definition: GeneralImageMethodDefinition = { schema: 'general-image-method-v2', name: 'Material', purpose: 'Change material', appliesWhen: 'Suitable surface', excludes: '', guidance: '', parameters: [{ name: 'fabric', type: 'text', maxLength: 30, default: 'linen' }], referenceSlots: [], artifact: { kind: 'image-service', target: 'task-allowed-area', promptParts: [{ kind: 'literal', text: 'Use ' }, { kind: 'parameter', name: 'fabric' }] } };
    const invocation: GeneralImageMethodInvocation = { parameters: [{ name: 'fabric', value: 'linen' }], referenceBindings: [] };
    const descriptor = { provider: 'gemini', model: 'image', executionRevision: 'gemini-image-jpeg-v1', maxCostMicrosPerCall: 1500000 };
    const method = { definition, invocation, contentDigest: await digestGeneralImageMethodDefinition(definition), invocationDigest: await digestGeneralImageMethodInvocation(invocation), serviceContextDigest: await digestGeneralImageImageServiceContext(descriptor) };
    const request = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, prompt: 'Use linen', source: assets[0]!, mask: null, maxCostMicros: 1500000, imageService: descriptor, method };
    expect(await validImageMethodExecution(request, descriptor)).toBe(true);
    expect(await validImageMethodExecution({ ...request, prompt: 'Use silk' }, descriptor)).toBe(false);
    expect(await validImageMethodExecution(request, { ...descriptor, model: 'different' })).toBe(false);
    expect(await validImageMethodExecution(request, { ...descriptor, executionRevision: 'other-revision' })).toBe(false);
    expect(await validImageMethodExecution({ ...request, method: { ...method, invocationDigest: '0'.repeat(64) } }, descriptor)).toBe(false);
  });
  it('refuses tampering, out-of-range values, changed region, and unadmitted reference', async () => {
    const request = await fixture();
    expect(await validMethodExecution({ ...request, program: 'different' })).toBe(false);
    expect(await validMethodExecution({ ...request, targetRegionId: 'region_2' })).toBe(false);
    expect(await validMethodExecution({ ...request, method: { ...request.method!, contentDigest: '0'.repeat(64) } })).toBe(false);
    expect(await validMethodExecution({ ...request, method: { ...request.method!, invocation: { ...invocation, parameters: [{ name: 'hue', value: 999 }] } } })).toBe(false);
    expect(await validMethodExecution(request, [assets[0]!])).toBe(false);
  });
  it('refuses prepared-reference definitions without their issued support before Python execution', async () => {
    const request = await fixture();
    const preparedDefinition: GeneralImageMethodDefinition = { ...definition, schema: 'general-image-method-v4', artifact: { kind: 'python', program: 'def edit(images, context): return {}' }, referenceSlots: [{ name: 'sample', required: true }], regionPreparation: { kind: 'sam-text' as const, model: { modelId: 'sam', checkpointSha256: 'a'.repeat(64), executionRevision: 'sam-text-region-preparation-v1' }, queryParts: [{ kind: 'literal' as const, text: 'truck' }], matches: 'exactly-one' as const, target: 'inside' as const } };
    const changed = { ...request, method: { ...request.method!, definition: preparedDefinition } };
    expect(await validMethodExecution(changed, assets)).toBe(false);
  });

});
