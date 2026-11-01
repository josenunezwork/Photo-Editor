import { describe, expect, it } from 'vitest';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { digestGeneralImageImageServiceContext } from './imageServiceContext';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation, parseGeneralImageMethodDefinition, renderGeneralImageMethodPrompt, verifyGeneralImageMethodExecution } from './methodProtocol';
import { parseGeneralImageModelRequest, parseGeneralImageProposal, parseGeneralImageServiceRequest, parseGeneralImageServiceResult } from './protocol';
import { GENERAL_IMAGE_METHOD_SCHEMA, GENERAL_IMAGE_METHOD_SCHEMA_V2, type GeneralImageMethodDefinition, type GeneralImageMethodInvocation } from './methodTypes';
import { GENERAL_IMAGE_PROTOCOL } from './types';
import { encodeGeneralImagePixels } from './pixels';

const definition: GeneralImageMethodDefinition = { schema: GENERAL_IMAGE_METHOD_SCHEMA_V2, name: 'Material', purpose: 'Change material', appliesWhen: 'Suitable object', excludes: '', guidance: '', parameters: [{ name: 'material', type: 'text', maxLength: 40, default: 'leather' }], referenceSlots: [], artifact: { kind: 'image-service', target: 'region-required', promptParts: [{ kind: 'literal', text: 'Change to ' }, { kind: 'parameter', name: 'material' }] } };
const invocation: GeneralImageMethodInvocation = { parameters: [{ name: 'material', value: 'silk' }], referenceBindings: [], targetRegionId: 'region-1' };
const descriptor = { provider: 'gemini', model: 'example', executionRevision: 'gemini-png-v1', maxCostMicrosPerCall: 1000 };
const source = { ...encodeGeneralImagePixels(1, 1, new Uint8Array([20, 30, 40, 255]))!, id: 'source', role: 'source', name: 'Photo' };
const fallback = { modelId: 'sam2', prompt: { kind: 'geometric', foreground: [[0.5, 0.5]], background: [], box: null } };
const region = { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam31', prompt: { kind: 'text', text: 'truck', exemplarBox: null } }, explanation: 'Find the truck.', zeroMatchFallback: fallback };

describe('generative method and first-action v9 contracts', () => {
  it('retains v1 digest while isolating bounded v2 prompt rendering', async () => {
    const v1: GeneralImageMethodDefinition = { ...definition, schema: GENERAL_IMAGE_METHOD_SCHEMA, artifact: { kind: 'python', program: 'def edit(images, context): pass' } };
    const budget = { maxDepth: 12, maxNodes: 1000, maxStringCodeUnits: 60000, maxUtf8Bytes: 150000 };
    expect(await digestGeneralImageMethodDefinition(v1)).toBe(await sha256Text(canonicalStableJson(v1, budget), { domain: GENERAL_IMAGE_METHOD_SCHEMA }));
    expect(parseGeneralImageMethodDefinition(definition)).toEqual(definition);
    expect(renderGeneralImageMethodPrompt(definition, invocation)).toBe('Change to silk');
    expect(renderGeneralImageMethodPrompt(definition, { ...invocation, targetRegionId: undefined })).toBeNull();
    expect(parseGeneralImageMethodDefinition({ ...definition, schema: GENERAL_IMAGE_METHOD_SCHEMA })).toBeNull();
    expect(parseGeneralImageMethodDefinition({ ...definition, referenceSlots: [{ name: 'ref', required: true }] })).toBeNull();
    expect(parseGeneralImageMethodDefinition({ ...definition, artifact: { ...definition.artifact, promptParts: [{ kind: 'parameter', name: 'unknown' }] } })).toBeNull();
    expect(parseGeneralImageMethodDefinition({ ...definition, artifact: { ...definition.artifact, promptParts: Array.from({ length: 33 }, () => ({ kind: 'literal', text: 'x' })) } })).toBeNull();
    const long = { ...definition, artifact: { kind: 'image-service', target: 'task-allowed-area', promptParts: [{ kind: 'literal', text: 'x'.repeat(4000) }, { kind: 'parameter', name: 'material' }] } };
    const parsed = parseGeneralImageMethodDefinition(long);
    expect(parsed).not.toBeNull();
    expect(renderGeneralImageMethodPrompt(parsed!, { ...invocation, targetRegionId: undefined })).toBeNull();
  });
  it('binds the service context and exact method prompt before accepting a request', async () => {
    const contentDigest = await digestGeneralImageMethodDefinition(definition); const invocationDigest = await digestGeneralImageMethodInvocation(invocation);
    const serviceContextDigest = await digestGeneralImageImageServiceContext(descriptor);
    expect(await digestGeneralImageImageServiceContext({ ...descriptor, maxCostMicrosPerCall: 2 })).toBe(serviceContextDigest);
    expect(await digestGeneralImageImageServiceContext({ ...descriptor, executionRevision: 'other' })).not.toBe(serviceContextDigest);
    const method = { definition, invocation, contentDigest, invocationDigest, serviceContextDigest };
    expect(await verifyGeneralImageMethodExecution(method)).toBe(true);
    const request = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, source, mask: null, prompt: 'Change to silk', targetRegionId: 'region-1', maxCostMicros: 1000, imageService: descriptor, method };
    expect(parseGeneralImageServiceRequest(request)?.method).toEqual(method);
    expect(parseGeneralImageServiceRequest({ ...request, prompt: 'Different prompt' })).toBeNull();
    expect(parseGeneralImageServiceRequest({ ...request, targetRegionId: 'other' })).toBeNull();
    expect(parseGeneralImageServiceRequest({ ...request, method: { ...method, serviceContextDigest: undefined } })).toBeNull();
    const result = { pixels: { width: source.width, height: source.height, rgbaBase64: source.rgbaBase64 }, summary: 'Completed.', measurements: {}, chargedMicros: 1000, costStatus: 'upper-bound', method: { contentDigest, invocationDigest, serviceContextDigest } };
    expect(parseGeneralImageServiceResult(result)?.method).toEqual(result.method);
    expect(parseGeneralImageServiceResult({ ...result, method: { ...result.method, extra: true } })).toBeNull();
  });
  it('allows only a single nonmutating first action and explicit text-zero fallback', () => {
    const plan = { kind: 'plan', requirements: ['Blue truck'], summary: 'Find the truck.', methodRequirements: [], initialAction: region };
    expect(parseGeneralImageProposal(plan)).toMatchObject({ initialAction: region });
    expect(parseGeneralImageProposal({ ...plan, initialAction: { ...region, requirementIds: ['req-1'] } })).toBeNull();
    expect(parseGeneralImageProposal({ ...plan, initialAction: { kind: 'method-load', methodId: 'method-1', contentDigest: 'a'.repeat(64) } })).not.toBeNull();
    expect(parseGeneralImageProposal({ ...plan, initialAction: { kind: 'experiment', program: 'x' } })).toBeNull();
    expect(parseGeneralImageProposal({ ...region, operation: { ...region.operation, prompt: fallback.prompt } })).toBeNull();
    expect(parseGeneralImageProposal({ ...region, zeroMatchFallback: { ...fallback, sourceAssetId: 'other' } })).toBeNull();
    const hostilePoint = [0.5, 0.5];
    Object.defineProperty(hostilePoint, '0', { enumerable: true, get() { throw new Error('must not run'); } });
    expect(parseGeneralImageProposal({ ...region, zeroMatchFallback: { ...fallback, prompt: { ...fallback.prompt, foreground: [hostilePoint] } } })).toBeNull();
  });
  it('bounds planner model-call metadata and withholds it from critics', () => {
    const base = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner', routingPolicyId: 'a'.repeat(64), routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 5_000_000, planAllowed: true, goal: 'Repair', assets: [{ id: 'source', name: 'Photo', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: false, remainingExperiments: 16, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Repair', status: 'open' }], step: 1 };
    expect(parseGeneralImageModelRequest({ ...base, remainingModelCalls: 24 })?.remainingModelCalls).toBe(24);
    expect(parseGeneralImageModelRequest({ ...base, remainingModelCalls: 25 })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...base, role: 'critic', planAllowed: false, routing: { route: 'critic', reason: 'critic' }, requirements: [{ id: 'req-1', text: 'Repair' }], remainingModelCalls: 0 })).toBeNull();
  });
});
