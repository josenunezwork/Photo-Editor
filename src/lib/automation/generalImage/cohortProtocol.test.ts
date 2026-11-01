import { GENERAL_IMAGE_METHOD_REGION_PREPARATION_SCHEMA as PREPARATION_SCHEMA, GENERAL_IMAGE_METHOD_REGION_PREPARATION_REVISION as PREPARATION_REVISION } from './methodRegionPreparationTypes';
import { describe, expect, it } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { GENERAL_IMAGE_PROTOCOL } from './types';
import { parseGeneralImageModelRequest, parseGeneralImageWorkerStatus } from './protocol';
import { GENERAL_IMAGE_METHOD_SCHEMA, GENERAL_IMAGE_METHOD_SCHEMA_V2, type GeneralImageMethodDefinition } from './methodTypes';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from './methodProtocol';
import { digestGeneralImageImageServiceContext } from './imageServiceContext';
import { digestGeneralImagePixels } from './pixelDigest';
import { encodeGeneralImagePixels } from './pixels';
import { cohortChildAllowance, digestGeneralImageCohortManifest, parseGeneralImageCohortAdmission, parseGeneralImageCohortManifest, parseGeneralImageCohortResultIdentity, verifyGeneralImageCohortAdmission } from './cohortProtocol';
import { GeneralImageImageServiceError, parseGeneralImageImageServiceFailure } from './errors';

const policy = { policyId: 'a'.repeat(64), plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, routine: { model: 'routine', maxCostMicrosPerCall: 10 }, repair: { model: 'repair', maxCostMicrosPerCall: 20 }, critic: { model: 'critic', maxCostMicrosPerCall: 10 }, 'expert-critic': { model: 'expert', maxCostMicrosPerCall: 20 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64000, maxOutputTokens: 8192 };
const definition: GeneralImageMethodDefinition = { schema: GENERAL_IMAGE_METHOD_SCHEMA, name: 'Tint', purpose: 'Tint the photo', appliesWhen: 'Photo suitable', excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } };
const invocation = { parameters: [], referenceBindings: [] };
async function fixture() {
  const pixels = encodeGeneralImagePixels(1, 1, new Uint8Array([240, 130, 20, 1]))!;
  const sourcePixelDigest = await digestGeneralImagePixels(pixels);
  const method = { methodId: 'method-1', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'sol', route: 'repair' as const } };
  const items = [{ itemId: 'item-1', sourcePixelDigest, width: 1, height: 1, invocation, invocationDigest: await digestGeneralImageMethodInvocation(invocation) }];
  const manifest = { cohortId: 'cohort-1', items, method, goal: 'Tint the photo', visualRequirements: [{ id: 'req-1', text: 'Visible tint' }], sharePreviews: true, shareImageService: false, imageService: null, serviceContextDigest: null, routingPolicy: policy, budgets: { modelMicros: 1000, imageMicros: 0, totalMicros: 1000 } };
  return { pixels, manifest, admission: { version: GENERAL_IMAGE_PROTOCOL, manifest, manifestDigest: await digestGeneralImageCohortManifest(manifest) } };
}
describe('cohort admission', () => {
  it('freezes V3 base invocations and retains original identity beside separate preparation', async () => {
    const { manifest } = await fixture();
    const preparedDefinition: GeneralImageMethodDefinition = { ...definition, schema: 'general-image-method-v3', referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' },
      regionPreparation: { kind: 'sam-text', model: { modelId: 'sam', checkpointSha256: 'a'.repeat(64), executionRevision: 'sam-text-v1' }, queryParts: [{ kind: 'literal', text: 'truck' }], matches: 'exactly-one', target: 'inside' } };
    const method = { ...manifest.method, definition: preparedDefinition, contentDigest: await digestGeneralImageMethodDefinition(preparedDefinition) };
    const prepared = { ...manifest, method };
    expect(parseGeneralImageCohortManifest(prepared)).not.toBeNull();
    expect(parseGeneralImageCohortManifest({ ...prepared, items: [{ ...prepared.items[0], invocation: { ...invocation, targetRegionId: 'old-region' } }] })).toBeNull();
    const item = prepared.items[0]!;
    const preparation = { methodContentDigest: method.contentDigest, originalInvocationDigest: item.invocationDigest, resolvedInvocationDigest: '1'.repeat(64), sourceDigest: item.sourcePixelDigest, sourceSha256: item.sourcePixelDigest,
      protectionDigest: null, effectiveMaskSha256: '2'.repeat(64), model: preparedDefinition.regionPreparation.model, completedOperations: 1, proofRevision: 'sam-support-reuse-v1' as const, logicalOperations: 1, supportOrigin: 'computed' as const, originPreparationId: 'cohort-computation', supportKey: '8'.repeat(64) };
    const identity = { cohortId: prepared.cohortId, itemId: item.itemId, manifestDigest: '3'.repeat(64), sourcePixelDigest: item.sourcePixelDigest, candidatePixelDigest: '4'.repeat(64), candidatePngDigest: '5'.repeat(64), methodContentDigest: method.contentDigest, invocationDigest: item.invocationDigest, visualRequirementsDigest: '6'.repeat(64), preparation };
    expect(parseGeneralImageCohortResultIdentity(identity)?.invocationDigest).toBe(item.invocationDigest);
    expect(parseGeneralImageCohortResultIdentity({ ...identity, invocationDigest: preparation.resolvedInvocationDigest })).toBeNull();
    expect(parseGeneralImageCohortResultIdentity({ ...identity, preparation: { ...preparation, sourceDigest: '7'.repeat(64) } })).toBeNull();
  });
  it('limits child allowances to the existing protocol ceiling without changing aggregate caps', () => {
    expect(cohortChildAllowance(0)).toBe(0);
    expect(cohortChildAllowance(25_000_000)).toBe(25_000_000);
    expect(cohortChildAllowance(1_000_000_000)).toBe(100_000_000);
    expect(() => cohortChildAllowance(-1)).toThrow();
    expect(() => cohortChildAllowance(Number.NaN)).toThrow();
  });
  it('preserves the exact existing raw RGBA source fingerprint including low-alpha RGB', async () => {
    const { pixels } = await fixture();
    expect(await digestGeneralImagePixels(pixels)).toBe(await sha256Bytes(new Uint8Array([240, 130, 20, 1])));
    await expect(digestGeneralImagePixels({ ...pixels, rgbaBase64: 'invalid' })).rejects.toThrow();
  });
  it('binds the manifest, method and invocation while refusing omissions and substitutions', async () => {
    const { manifest, admission } = await fixture();
    expect(parseGeneralImageCohortAdmission(admission)).not.toBeNull();
    expect(await verifyGeneralImageCohortAdmission(admission)).toBe(true);
    expect(await verifyGeneralImageCohortAdmission({ ...admission, manifest: { ...manifest, goal: 'Different outcome' } })).toBe(false);
    const altered = { ...manifest, items: [{ ...manifest.items[0]!, invocationDigest: 'b'.repeat(64) }] };
    expect(await verifyGeneralImageCohortAdmission({ ...admission, manifest: altered, manifestDigest: await digestGeneralImageCohortManifest(altered) })).toBe(false);
    expect(parseGeneralImageCohortManifest({ ...manifest, budgets: { ...manifest.budgets, extra: 1 } })).toBeNull();
    expect(parseGeneralImageCohortManifest({ ...manifest, items: [...manifest.items, manifest.items[0]] })).toBeNull();
    expect(parseGeneralImageCohortManifest({ ...manifest, sharePreviews: false })).toBeNull();
    expect(parseGeneralImageCohortManifest({ ...manifest, items: [{ ...manifest.items[0], width: 2_000_001 }] })).toBeNull();
    expect(parseGeneralImageCohortManifest({ ...manifest, items: [{ ...manifest.items[0], invocation: { ...invocation, targetRegionId: 'region' } }] })).toBeNull();
  });
  it('requires task-allowed-area and the exact image-service context', async () => {
    const { manifest, admission } = await fixture();
    const imageDefinition: GeneralImageMethodDefinition = { ...definition, schema: GENERAL_IMAGE_METHOD_SCHEMA_V2, artifact: { kind: 'image-service', target: 'task-allowed-area', promptParts: [{ kind: 'literal', text: 'Make the fabric silk.' }] } };
    const method = { ...manifest.method, definition: imageDefinition, contentDigest: await digestGeneralImageMethodDefinition(imageDefinition) };
    const imageService = { provider: 'gemini', model: 'image-model', executionRevision: 'gemini-png-v1', maxCostMicrosPerCall: 1500000 };
    const imageManifest = { ...manifest, method, shareImageService: true, imageService, serviceContextDigest: await digestGeneralImageImageServiceContext(imageService), budgets: { modelMicros: 1000, imageMicros: 1500000, totalMicros: 1501000 } };
    expect(await verifyGeneralImageCohortAdmission({ ...admission, manifest: imageManifest, manifestDigest: await digestGeneralImageCohortManifest(imageManifest) })).toBe(true);
    const wrong = { ...imageManifest, serviceContextDigest: 'c'.repeat(64) };
    expect(await verifyGeneralImageCohortAdmission({ ...admission, manifest: wrong, manifestDigest: await digestGeneralImageCohortManifest(wrong) })).toBe(false);
    expect(parseGeneralImageCohortManifest({ ...imageManifest, method: { ...method, definition: { ...imageDefinition, artifact: { ...imageDefinition.artifact, target: 'region-required' } } } })).toBeNull();
  });
  it('admits local critic bindings and capability discovery without widening planner authority', () => {
    const status = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: policy.routine.model, providerReady: true, modelRouting: policy, imageService: null, cohortCapabilities: { version: 'general-image-cohort-v1', ready: true } };
    expect(parseGeneralImageWorkerStatus(status)?.cohortCapabilities).toEqual(status.cohortCapabilities);
    const methodRegionPreparation = { version: PREPARATION_SCHEMA, ready: true, executionRevision: PREPARATION_REVISION, models: [{ modelId: 'sam', checkpointSha256: 'f'.repeat(64), executionRevision: 'native-sam-text-v1' }] };
    expect(parseGeneralImageWorkerStatus({ ...status, methodRegionPreparation })?.methodRegionPreparation).toEqual(methodRegionPreparation);
    expect(parseGeneralImageWorkerStatus({ ...status, methodRegionPreparation: { ...methodRegionPreparation, command: 'shell' } })).toBeNull();
    expect(parseGeneralImageWorkerStatus({ ...status, cohortCapabilities: { ...status.cohortCapabilities, path: '/private' } })).toBeNull();
    const critic = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'critic', routingPolicyId: policy.policyId, routing: { route: 'critic', reason: 'critic' }, maxModelCostMicros: 100, planAllowed: false, goal: 'Tint', assets: [{ id: 'source', name: 'Photo', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 15, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Tint' }], step: 1, cohortBinding: { cohortId: 'cohort-1', itemId: 'item-1', candidatePixelDigest: 'b'.repeat(64) } };
    expect(parseGeneralImageModelRequest(critic)?.cohortBinding).toEqual(critic.cohortBinding);
    expect(parseGeneralImageModelRequest({ ...critic, methodRegionPreparation })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...critic, role: 'planner', routing: { route: 'routine', reason: 'routine' }, cohortBinding: undefined, requirements: [{ id: 'req-1', text: 'Tint', status: 'open' }], methodRegionPreparation })?.methodRegionPreparation).toEqual(methodRegionPreparation);
    expect(parseGeneralImageModelRequest({ ...critic, shareEvidence: false })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...critic, cohortBinding: { ...critic.cohortBinding, data: 'extra' } })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...critic, role: 'planner', routing: { route: 'routine', reason: 'routine' }, requirements: [{ id: 'req-1', text: 'Tint', status: 'open' }] })).toBeNull();
  });
  it('accepts only closed sanitized failure classifications', () => {
    expect(parseGeneralImageImageServiceFailure({ code: 'image-service-failed', kind: 'billing', dispatch: 'sent' })).toEqual({ code: 'image-service-failed', kind: 'billing', dispatch: 'sent' });
    expect(parseGeneralImageImageServiceFailure({ code: 'image-service-failed', kind: 'billing', dispatch: 'sent', message: 'private provider text' })).toBeNull();
    expect(parseGeneralImageImageServiceFailure({ code: 'image-service-failed', kind: 'billing', dispatch: 'refunded' })).toBeNull();
    const error = new GeneralImageImageServiceError('billing', 'sent');
    expect(error.message).not.toContain('billing');
    expect(error.dispatch).toBe('sent');
  });
});
