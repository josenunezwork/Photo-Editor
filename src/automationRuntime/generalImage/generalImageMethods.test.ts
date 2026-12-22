import { describe, expect, it, vi } from 'vitest';
import {
  digestGeneralImageMethodInvocation,
  digestGeneralImageMethodDefinition,
} from '@/lib/automation/generalImage/methodProtocol';
import { GeneralImageMethods } from './generalImageMethods';
import type { GeneralImageAsset } from '@/lib/automation/generalImage/types';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { sha256Bytes } from '@/lib/automation/core/digest';
import {
  digestGeneralImageMethodSupportSetKey,
} from '@/lib/automation/generalImage/methodSupportSetPreparationProtocol';
import { encodeGeneralImagePixels, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type {
  GeneralImageMethodRegionPreparationRequest,
  GeneralImageMethodRegionPreparationResult,
  GeneralImageMethodSupportSetCapability,
  GeneralImageMethodSupportSetReceipt,
} from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import {
  verifyGeneralImageMethodPreparation,
  generalImageMethodPreparationOverlay,
  isVerifiedGeneralImageMethodPreparation,
  prepareGeneralImageMethodRegion,
} from './generalImageMethodPreparation';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import type {
  GeneralImageMethodSourceRegionPreparationReceipt,
  GeneralImageMethodRegionPreparationCapability,
} from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import {
  digestGeneralImageMethodRegionPreparationSupportKey,
} from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { createGeneralImageSupportSetFixture } from '@/test/generalImageSupportSetFixture';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import {
  ordinaryGeneralImageMethodPreparation,
  ordinaryGeneralImageSelectedSupportSetCapability,
  ordinaryGeneralImageSupportSetCapability,
} from './generalImagePreparedReference';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { issueGeneralImageCollectionReceipt } from '@/lib/automation/generalImage/collection/collectionProtocol';
import {
  GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID,
  GENERAL_IMAGE_COLLECTION_REFERENCE_REGISTRATION_SCHEMA,
  GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION,
  GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA,
  type GeneralImageCollectionReferencePolicy,
  type GeneralImageCollectionReferenceRegistrationRequest,
} from '@/lib/automation/generalImage/collection/collectionReferenceTypes';
import {
  isVerifiedGeneralImageCollectionReference,
  registerGeneralImageCollectionReference,
} from './generalImageCollectionReference';

const definition: GeneralImageMethodDefinition = { schema: 'general-image-method-v1', name: 'Warmth', purpose: 'Warm a photo', appliesWhen: 'Warmer tone requested', excludes: 'Preserve colors exactly', guidance: 'Preserve alpha.', parameters: [{ name: 'amount', type: 'number', min: 0, max: 1, default: 0.2 }], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } };
const asset: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', width: 1, height: 1, rgbaBase64: btoa(String.fromCharCode(10, 20, 30, 255)) };
const scope = 'a'.repeat(64);
const expertReceipt = (taskId: string) => ({ taskId, intentEpoch: 0, policyId: 'b'.repeat(64), route: 'expert-critic' as const, model: 'expert', reservedMicros: 100, usage: null });
const invocation = { parameters: [{ name: 'amount', value: 0.5 }], referenceBindings: [] };

describe('assignment method trials', () => {
  it('only exports a reviewed actual trial, then requires a fresh test for another image', async () => {
    let id = 0; const methods = new GeneralImageMethods(() => `id-${++id}`);
    const method = await methods.create(definition, null, 'test-sol', 'repair');
    expect(method).not.toBeNull();
    const trial = await methods.begin(method!, invocation, [asset], 'task-1', 0, null);
    expect(trial).not.toBeNull();
    expect(methods.export(method!.methodId, method!.contentDigest, 'task-1', 0, new Set(['candidate-1']))).toBeNull();
    await methods.attach(trial!.invocationId, 'candidate-1', { ...asset, rgbaBase64: btoa(String.fromCharCode(30, 20, 30, 255)) }, ['req-1']);
    methods.review('task-1', 'candidate-1', 1, 'model', true, ['req-1']);
    expect(methods.export(method!.methodId, method!.contentDigest, 'task-1', 0, new Set(['candidate-1']))).toBeNull();
    expect(methods.lookupQualification(method!.contentDigest, null, scope)).toBe(false);
    expect(methods.lookupQualification(method!.contentDigest, null, scope)).toBe(false);
    expect(methods.qualificationRoute('task-1', 'candidate-1', 0, scope)).toBe('required');
    methods.review('task-1', 'candidate-1', 0, 'model', true, ['req-1'], scope, expertReceipt('task-1'));
    expect(methods.export(method!.methodId, method!.contentDigest, 'task-1', 0, new Set(['candidate-1']))).toEqual(method);
    const second = new GeneralImageMethods(() => `id-${++id}`);
    expect(await second.addSelected([method!])).toBe(true);
    expect(second.views()).toEqual([]);
    expect(second.metadata()).toHaveLength(1);
    expect(second.export(method!.methodId, method!.contentDigest, 'task-2', 0, new Set(['candidate-1']))).toBeNull();
    const reuse = await second.begin(method!, invocation, [asset], 'task-2', 0, null);
    expect(reuse).not.toBeNull();
    expect(second.views()[0]).toMatchObject({ origin: 'reused', status: 'testing', trials: 1 });
    second.finish(reuse!.invocationId, 'failed-here');
    expect(second.export(method!.methodId, method!.contentDigest, 'task-2', 0, new Set(['candidate-1']))).toBeNull();
  });

  it('binds candidate review to its task even when candidate identifiers repeat', async () => {
    let id = 0; const methods = new GeneralImageMethods(() => `id-${++id}`);
    const method = (await methods.create(definition, null, 'test-sol', 'repair'))!;
    const first = (await methods.begin(method, invocation, [asset], 'task-1', 0, null))!;
    await methods.attach(first.invocationId, 'candidate-1', asset, ['req-1']);
    methods.review('task-1', 'candidate-1', 0, 'model', false, []);
    methods.review('task-2', 'candidate-1', 0, 'model', true, ['req-1']);
    expect(methods.views()[0]?.status).toBe('failed-here');
    expect(methods.reusable(method.methodId, method.contentDigest)).toEqual(method);
    const different = { ...asset, rgbaBase64: btoa(String.fromCharCode(11, 20, 30, 255)) };
    const second = (await methods.begin(method, invocation, [different], 'task-3', 0, null))!;
    await methods.attach(second.invocationId, 'candidate-1', different, ['req-1']);
    expect(methods.qualificationRoute('task-3', 'candidate-1', 0, scope)).toBe('required');
    methods.review('task-3', 'candidate-1', 0, 'model', true, ['req-1'], scope, expertReceipt('task-3'));
    expect(methods.proves('candidate-1', 'task-3', 0, ['req-1'], 'method-reused')).toBe(false);
    methods.review('task-2', 'candidate-1', 0, 'model', false, []);
    expect(methods.views()[0]?.status).toBe('tested-here');
    expect(methods.export(method.methodId, method.contentDigest, 'task-3', 0, new Set(['candidate-1']))).not.toBeNull();
  });

  it('requires an expert qualification and retains the original exemplar on fresh same-scope reuse', async () => {
    let id = 0; const methods = new GeneralImageMethods(() => `qual-${++id}`);
    const method = (await methods.create(definition, null, 'test-sol', 'repair'))!;
    const first = (await methods.begin(method, invocation, [asset], 'task-1', 0, null))!;
    const candidate = { ...asset, rgbaBase64: btoa(String.fromCharCode(30, 20, 30, 255)) };
    await methods.attach(first.invocationId, 'candidate-1', candidate, ['req-1']);
    expect(methods.qualificationRoute('task-1', 'candidate-1', 0, scope)).toBe('required');
    methods.review('task-1', 'candidate-1', 0, 'model', true, ['req-1'], scope);
    expect(methods.export(method.methodId, method.contentDigest, 'task-1', 0, new Set(['candidate-1']))).toBeNull();
    const source2 = { ...asset, rgbaBase64: btoa(String.fromCharCode(11, 20, 30, 255)) };
    const second = (await methods.begin(method, invocation, [source2], 'task-2', 0, null))!;
    const candidate2 = { ...source2, rgbaBase64: btoa(String.fromCharCode(31, 20, 30, 255)) };
    await methods.attach(second.invocationId, 'candidate-2', candidate2, ['req-1']);
    expect(methods.qualificationRoute('task-2', 'candidate-2', 0, scope)).toBe('required');
    methods.review('task-2', 'candidate-2', 0, 'model', true, ['req-1'], scope, expertReceipt('task-2'));
    const exemplar = methods.evidence(method.methodId, method.contentDigest, 'task-2', 0, new Set(['candidate-2']))!.qualification!;
    const duplicate = { ...method, methodId: 'another-method' };
    const selected = new GeneralImageMethods(() => `selected-${++id}`);
    expect(await selected.addSelected([method, duplicate], [{ methodId: method.methodId, contentDigest: method.contentDigest, sourceDigest: exemplar.sourceDigest, qualification: exemplar }])).toBe(true);
    const otherTrial = (await selected.begin(duplicate, invocation, [asset], 'selected-task', 0, null))!;
    expect(selected.lookupQualification(method.contentDigest, null, scope)).toBe(true);
    expect(selected.lookupQualification(method.contentDigest, null, scope, otherTrial.invocationId)).toBe(false);
    const source3 = { ...asset, rgbaBase64: btoa(String.fromCharCode(12, 20, 30, 255)) };
    const third = (await methods.begin(method, invocation, [source3], 'task-3', 0, null))!;
    await methods.attach(third.invocationId, 'candidate-3', { ...source3, rgbaBase64: btoa(String.fromCharCode(32, 20, 30, 255)) }, ['req-1']);
    expect(methods.lookupQualification(method.contentDigest, null, scope)).toBe(true);
    expect(methods.lookupQualification(method.contentDigest, null, 'c'.repeat(64))).toBe(false);
    expect(methods.lookupQualification(method.contentDigest, 'd'.repeat(64), scope)).toBe(false);
    expect(methods.lookupQualification('e'.repeat(64), null, scope)).toBe(false);
    expect(methods.qualificationRoute('task-3', 'candidate-3', 0, scope)).toBe('qualified');
    methods.review('task-3', 'candidate-3', 0, 'model', true, ['req-1'], scope);
    const reused = methods.evidence(method.methodId, method.contentDigest, 'task-3', 0, new Set(['candidate-3']))!;
    expect(reused.qualification).toBe(exemplar);
    expect(reused.sourceDigest).not.toBe(exemplar.sourceDigest);
    expect(methods.evidence(method.methodId, method.contentDigest, 'task-3', 0, new Set(['candidate-3']))!.qualification).toBe(exemplar);
  });
  it('records explicit human qualification distinctly from expert model review', async () => {
    const methods = new GeneralImageMethods(() => 'manual');
    const method = (await methods.create(definition, null, 'test-sol', 'repair'))!;
    const trial = (await methods.begin(method, invocation, [asset], 'task-manual', 0, null))!;
    await methods.attach(trial.invocationId, 'candidate-manual', asset, ['req-1']);
    methods.review('task-manual', 'candidate-manual', 0, 'human', true, ['req-1'], scope);
    expect(methods.evidence(method.methodId, method.contentDigest, 'task-manual', 0, new Set(['candidate-manual']))).toMatchObject({ basis: 'human', qualification: { basis: 'human', expertReceipt: null } });
  });
  it('requires a new scope and blocks repeated or exhausted qualification examples', async () => {
    let id = 0; const methods = new GeneralImageMethods(() => `qual-${++id}`);
    const method = (await methods.create(definition, null, 'test-sol', 'repair'))!;
    for (let index = 0; index < 2; index += 1) {
      const task = 'task-0'; const candidateId = `candidate-${index}`;
      const source = { ...asset, rgbaBase64: btoa(String.fromCharCode(11 + index, 20, 30, 255)) };
      const trial = (await methods.begin(method, invocation, [source], task, 0, null))!;
      await methods.attach(trial.invocationId, candidateId, source, ['req-1']);
      expect(methods.qualificationRoute(task, candidateId, 0, scope)).toBe('required');
      methods.review(task, candidateId, 0, 'model', false, [], scope);
    }
    expect(methods.hasQualificationCapacity(method.contentDigest, 'task-0')).toBe(false);
    expect(methods.hasQualificationCapacity(method.contentDigest, 'task-new')).toBe(true);
    expect(methods.hasQualificationCapacity('f'.repeat(64), 'task-new')).toBe(false);
    const last = (await methods.begin(method, invocation, [asset], 'task-0', 0, null))!;
    await methods.attach(last.invocationId, 'candidate-last', asset, ['req-1']);
    expect(methods.qualificationRoute('task-0', 'candidate-last', 0, 'c'.repeat(64))).toBe('exhausted');
    const fresh = (await methods.begin(method, invocation, [asset], 'task-new', 0, null))!;
    await methods.attach(fresh.invocationId, 'candidate-new', asset, ['req-1']);
    expect(methods.qualificationRoute('task-new', 'candidate-new', 0, 'c'.repeat(64))).toBe('required');
  });
  it('does not buy another expert judgment for the same rejected candidate', async () => {
    let id = 0; const methods = new GeneralImageMethods(() => `retry-${++id}`);
    const method = (await methods.create(definition, null, 'test-sol', 'repair'))!;
    const first = (await methods.begin(method, invocation, [asset], 'task-1', 0, null))!;
    await methods.attach(first.invocationId, 'candidate-1', asset, ['req-1']);
    expect(methods.qualificationRoute('task-1', 'candidate-1', 0, scope)).toBe('required');
    methods.review('task-1', 'candidate-1', 0, 'model', false, [], scope);
    const changed = { ...invocation, parameters: [{ name: 'amount', value: 0.7 }] };
    const second = (await methods.begin(method, changed, [asset], 'task-1', 0, null))!;
    await methods.attach(second.invocationId, 'candidate-2', asset, ['req-1']);
    expect(methods.qualificationRoute('task-1', 'candidate-2', 0, scope)).toBe('exhausted');
  });
  it('allows fresh review after changed intent without resetting the task candidate cap', async () => {
    let id = 0; const methods = new GeneralImageMethods(() => `intent-${++id}`);
    const method = (await methods.create(definition, null, 'test-sol', 'repair'))!;
    const first = (await methods.begin(method, invocation, [asset], 'task-1', 0, null))!;
    await methods.attach(first.invocationId, 'candidate-1', asset, ['req-1']);
    expect(methods.qualificationRoute('task-1', 'candidate-1', 0, scope)).toBe('required');
    methods.review('task-1', 'candidate-1', 0, 'model', false, [], scope);
    const changedIntent = (await methods.begin(method, invocation, [asset], 'task-1', 1, null))!;
    await methods.attach(changedIntent.invocationId, 'candidate-2', asset, ['req-1']);
    expect(methods.qualificationRoute('task-1', 'candidate-2', 1, 'c'.repeat(64))).toBe('required');
    methods.review('task-1', 'candidate-2', 1, 'model', false, [], 'c'.repeat(64));
    const secondPixels = { ...asset, rgbaBase64: btoa(String.fromCharCode(11, 20, 30, 255)) };
    const second = (await methods.begin(method, invocation, [asset], 'task-1', 2, null))!;
    await methods.attach(second.invocationId, 'candidate-3', secondPixels, ['req-1']);
    expect(methods.qualificationRoute('task-1', 'candidate-3', 2, scope)).toBe('required');
    methods.review('task-1', 'candidate-3', 2, 'model', false, [], scope);
    const third = (await methods.begin(method, invocation, [asset], 'task-1', 3, null))!;
    await methods.attach(third.invocationId, 'candidate-4', { ...asset, rgbaBase64: btoa(String.fromCharCode(12, 20, 30, 255)) }, ['req-1']);
    expect(methods.qualificationRoute('task-1', 'candidate-4', 3, scope)).toBe('exhausted');
  });
  it('allows a failed method to retry with changed inputs but blocks the exact failed tuple', async () => {
    let id = 0; const methods = new GeneralImageMethods(() => `id-${++id}`);
    const method = (await methods.create(definition, null, 'test-sol', 'repair'))!;
    const first = (await methods.begin(method, invocation, [asset], 'task-1', 0, null))!;
    methods.finish(first.invocationId, 'failed-here');
    expect(methods.reusable(method.methodId, method.contentDigest)).toEqual(method);
    expect(methods.export(method.methodId, method.contentDigest, 'task-1', 0, new Set())).toBeNull();
    expect(await methods.begin(method, invocation, [asset], 'task-1', 0, null)).toBeNull();
    const changed = { ...invocation, parameters: [{ name: 'amount', value: 0.7 }] };
    const retry = await methods.begin(method, changed, [asset], 'task-1', 0, null);
    expect(retry).not.toBeNull();
    expect(await methods.begin(method, invocation, [asset], 'task-1', 1, null)).not.toBeNull();
    expect(await methods.begin(method, invocation, [asset], 'task-1', 0, 'c'.repeat(64))).not.toBeNull();
    const changedSource = { ...asset, rgbaBase64: btoa(String.fromCharCode(11, 20, 30, 255)) };
    expect(await methods.begin(method, invocation, [changedSource], 'task-1', 0, null)).not.toBeNull();
    const protection: GeneralImageAsset = { ...asset, id: 'mask', role: 'mask' };
    expect(await methods.begin(method, invocation, [asset, protection], 'task-1', 0, null)).not.toBeNull();
  });
  it.each(['composition', 'image-service'] as const)('blocks reordered failed named parameters for %s without changing execution digests', async kind => {
    let id = 0; const methods = new GeneralImageMethods(() => `id-${++id}`);
    const artifact: GeneralImageMethodDefinition['artifact'] = kind === 'composition'
      ? { kind, plan: { kind: 'masked-adjustment', adjustment: 'brightness-contrast', regionId: 'method-region', values: { brightness: 0, contrast: 0 }, name: 'Tone' }, bindings: [{ field: 'brightness', parameter: 'amount' }, { field: 'contrast', parameter: 'contrast' }] }
      : { kind, target: 'region-required', promptParts: [{ kind: 'literal', text: 'Adjust tone ' }, { kind: 'parameter', name: 'amount' }, { kind: 'parameter', name: 'contrast' }] };
    const method = (await methods.create({ ...definition, schema: kind === 'image-service' ? 'general-image-method-v2' : 'general-image-method-v1', parameters: [...definition.parameters, { name: 'contrast', type: 'number', min: 0, max: 1, default: 0.2 }], artifact }, null, 'test-sol', 'repair'))!;
    expect(method).not.toBeNull();
    const input = { ...invocation, parameters: [...invocation.parameters, { name: 'contrast', value: 0.2 }], targetRegionId: 'target' };
    const reordered = { ...input, parameters: [...input.parameters].reverse() };
    const service = kind === 'image-service' ? 'b'.repeat(64) : undefined;
    const first = (await methods.begin(method, input, [asset], 'task-1', 0, null, service))!;
    expect(first.execution.invocation).toEqual(input);
    expect(first.execution.invocationDigest).toBe(await digestGeneralImageMethodInvocation(input));
    const interrupted = (await methods.begin(method, reordered, [asset], 'task-1', 0, null, service))!;
    expect(interrupted.execution.invocation).toEqual(reordered);
    expect(interrupted.execution.invocationDigest).toBe(await digestGeneralImageMethodInvocation(reordered));
    expect(interrupted.execution.invocationDigest).not.toBe(first.execution.invocationDigest);
    methods.finish(interrupted.invocationId, 'unreviewed');
    expect(await methods.begin(method, reordered, [asset], 'task-1', 0, null, service)).not.toBeNull();
    methods.finish(first.invocationId, 'failed-here');
    expect(await methods.begin(method, reordered, [asset], 'task-1', 0, null, service)).toBeNull();
    expect(await methods.begin(method, { ...reordered, parameters: [{ name: 'contrast', value: 0.3 }, ...invocation.parameters] }, [asset], 'task-1', 0, null, service)).not.toBeNull();
    expect(await methods.begin(method, reordered, [asset], 'task-2', 0, null, service)).not.toBeNull();
    expect(await methods.begin(method, reordered, [asset], 'task-1', 1, null, service)).not.toBeNull();
    expect(await methods.begin(method, reordered, [asset], 'task-1', 0, scope, service)).not.toBeNull();
    expect(await methods.begin(method, reordered, [{ ...asset, rgbaBase64: btoa(String.fromCharCode(11, 20, 30, 255)) }], 'task-1', 0, null, service)).not.toBeNull();
    expect(await methods.begin(method, reordered, [asset, { ...asset, id: 'mask', role: 'mask' }], 'task-1', 0, null, service)).not.toBeNull();
    if (service) expect(await methods.begin(method, reordered, [asset], 'task-1', 0, null, 'c'.repeat(64))).not.toBeNull();
  });

  it.each(['composition', 'python'] as const)('compares named reference pixels without changing %s ordering semantics', async kind => {
    let id = 0; const methods = new GeneralImageMethods(() => `id-${++id}`);
    const artifact: GeneralImageMethodDefinition['artifact'] = kind === 'python' ? definition.artifact : { kind, plan: { kind: 'masked-adjustment', adjustment: 'brightness-contrast', regionId: 'method-region', values: { brightness: 0, contrast: 0 }, name: 'Tone' }, bindings: [{ field: 'brightness', parameter: 'amount' }] };
    const method = (await methods.create({ ...definition, referenceSlots: [{ name: 'first', required: true }, { name: 'second', required: true }], artifact }, null, 'test-sol', 'repair'))!;
    expect(method).not.toBeNull();
    const reference: GeneralImageAsset = { ...asset, id: 'reference', role: 'reference' };
    const alias = { ...reference, id: 'alias' };
    const input = { ...invocation, referenceBindings: [{ name: 'first', assetId: reference.id }, { name: 'second', assetId: reference.id }], targetRegionId: 'target' };
    const first = (await methods.begin(method, input, [asset, reference, alias], 'task-1', 0, null))!;
    methods.finish(first.invocationId, 'failed-here');
    const reordered = { ...input, referenceBindings: [...input.referenceBindings].reverse() };
    const retry = await methods.begin(method, reordered, [asset, reference, alias], 'task-1', 0, null);
    if (kind === 'python') expect(retry).not.toBeNull();
    else {
      expect(retry).toBeNull();
      expect(await methods.begin(method, { ...input, referenceBindings: input.referenceBindings.map(binding => ({ ...binding, assetId: alias.id })) }, [asset, reference, alias], 'task-1', 0, null)).toBeNull();
      expect(await methods.begin(method, reordered, [asset, { ...reference, rgbaBase64: btoa(String.fromCharCode(12, 20, 30, 255)) }], 'task-1', 0, null)).not.toBeNull();
    }
  });

  it('retains Python parameter insertion order as a distinct trial input', async () => {
    const methods = new GeneralImageMethods(() => 'python-order');
    const method = (await methods.create({ ...definition, parameters: [...definition.parameters, { name: 'second', type: 'boolean', default: false }] }, null, 'test-sol', 'repair'))!;
    const input = { ...invocation, parameters: [...invocation.parameters, { name: 'second', value: true }] };
    const first = (await methods.begin(method, input, [asset], 'task-1', 0, null))!;
    methods.finish(first.invocationId, 'failed-here');
    expect(await methods.begin(method, { ...input, parameters: [...input.parameters].reverse() }, [asset], 'task-1', 0, null)).not.toBeNull();
  });
  it('retains bounded local settled observations without granting proof or changing repeat failure', async () => {
    let id = 0; const methods = new GeneralImageMethods(() => `learning-${++id}`);
    const method = (await methods.create(definition, null, 'test-sol', 'repair'))!;
    const trial = (await methods.begin(method, invocation, [asset], 'task-1', 0, null))!;
    await methods.attach(trial.invocationId, 'candidate', asset, ['req-1']);
    methods.review('task-1', 'candidate', 0, 'model', false, [], undefined, null, { summary: 'private critique '.repeat(100), reviewBasis: 'routine' });
    expect(methods.views()[0]?.latestTrial?.summary).toHaveLength(400);
    const observations = methods.views()[0]!.learningObservations!;
    expect(observations[0]).toMatchObject({ methodId: method.methodId, contentDigest: method.contentDigest, outcome: 'failed-here', reason: 'critic-rejected', reviewBasis: 'routine', conditions: { artifactKind: 'python', referenceCount: 0, targetMode: 'whole-image', protectedArea: false } });
    expect(await methods.begin(method, invocation, [asset], 'task-1', 0, null)).toBeNull();
    const loaded = new GeneralImageMethods(() => 'loaded');
    expect(await loaded.addSelected([method], [], [{ methodId: method.methodId, contentDigest: method.contentDigest, observations }])).toBe(true);
    expect(loaded.views()[0]?.learningObservations).toEqual(observations);
    expect(JSON.stringify(loaded.plannerLearning())).not.toContain('private critique');
    expect(loaded.proves('candidate', 'task-1', 0, ['req-1'], 'method-tested')).toBe(false);
    expect(loaded.export(method.methodId, method.contentDigest, 'task-1', 0, new Set(['candidate']))).toBeNull();
    expect(await loaded.begin(method, invocation, [asset], 'task-1', 0, null)).not.toBeNull();
    const mismatch = new GeneralImageMethods(() => 'mismatch');
    expect(await mismatch.addSelected([method], [], [{ methodId: method.methodId, contentDigest: 'f'.repeat(64), observations }])).toBe(false);
  });

  it('captures uncertain and interrupted trials locally with a four-observation bound', async () => {
    let id = 0; const methods = new GeneralImageMethods(() => `learning-${++id}`);
    const method = (await methods.create(definition, null, 'test-sol', 'repair'))!;
    for (let epoch = 0; epoch < 6; epoch += 1) {
      const trial = (await methods.begin(method, invocation, [asset], 'task-1', epoch, null))!;
      methods.finish(trial.invocationId, 'unreviewed', { reason: 'critic-uncertain', summary: `Local detail ${epoch}`, reviewBasis: 'expert' });
    }
    expect(methods.views()[0]?.learningObservations).toHaveLength(4);
    expect(methods.views()[0]?.learningObservations?.map(observation => observation.summary)).toEqual(['Local detail 2', 'Local detail 3', 'Local detail 4', 'Local detail 5']);
    expect(methods.views()[0]?.latestTrial?.summary).toBe('Local detail 5');
    expect(methods.views()[0]?.learningObservations?.[0]?.reviewBasis).toBe('expert');
    const learning = methods.plannerLearning();
    expect(learning).toHaveLength(4);
    expect(learning).toEqual(methods.views()[0]!.learningObservations!.map(({ summary: _summary, ...observation }) => observation));
    expect(learning.every(observation => observation.outcome === 'unreviewed' && observation.reason === 'critic-uncertain')).toBe(true);
    expect(JSON.stringify(learning)).not.toContain('Local detail');
    expect(methods.proves('candidate', 'task-1', 5, ['req-1'], 'method-tested')).toBe(false);
    expect(methods.export(method.methodId, method.contentDigest, 'task-1', 5, new Set(['candidate']))).toBeNull();
  });

  it('keeps eight selected methods separate from eight immutable creations, including retired versions', async () => {
    let id = 0; const source = new GeneralImageMethods(() => `source-${++id}`);
    const selected = [];
    for (let index = 0; index < 8; index += 1) selected.push((await source.create({ ...definition, name: `Saved ${index}` }, null, 'test-sol', 'repair'))!);
    const methods = new GeneralImageMethods(() => `new-${++id}`);
    expect(await methods.addSelected(selected)).toBe(true);
    for (let index = 0; index < 8; index += 1) expect(await methods.create({ ...definition, name: `New ${index}` }, null, 'test-sol', 'repair')).not.toBeNull();
    expect(methods.metadata()).toHaveLength(16);
    expect(methods.remainingCreations()).toBe(0);
    expect(methods.retire(selected[0]!.methodId, selected[0]!.contentDigest)).toBe(true);
    expect(await methods.create({ ...definition, name: 'Overflow' }, null, 'test-sol', 'repair')).toBeNull();
  });

  it('admits host-generated UUIDs beginning with digits', async () => {
    const methods = new GeneralImageMethods(() => '12345678-1234-4123-8123-123456789abc');
    const version = await methods.create(definition, null, 'test-sol', 'repair');
    expect(version?.methodId).toBe('method-12345678-1234-4123-8123-123456789abc');
  });

  it('rejects parameters outside the declared domain and partial or unrelated review', async () => {
    const methods = new GeneralImageMethods(() => 'identifier');
    const method = (await methods.create(definition, null, 'test-sol', 'repair'))!;
    expect(await methods.begin(method, { ...invocation, parameters: [{ name: 'amount', value: 2 }] }, [asset], 'task-1', 0, null)).toBeNull();
    const trial = (await methods.begin(method, invocation, [asset], 'task-1', 0, null))!;
    await methods.attach(trial.invocationId, 'candidate-1', asset, ['req-1', 'req-2']);
    methods.review('task-1', 'candidate-1', 0, 'model', true, ['req-1']);
    expect(methods.export(method.methodId, method.contentDigest, 'task-1', 0, new Set(['candidate-1']))).toBeNull();
    expect(methods.views()[0]).toMatchObject({ status: 'failed-here' });
  });
});

describe('generalImageMethods.supportSet', () => {
const model = { modelId: 'sam', checkpointSha256: 'a'.repeat(64), executionRevision: 'native-v1' };
const capability: GeneralImageMethodSupportSetCapability = { version: 'general-image-method-support-set-v1', executionRevision: 'sam-support-set-preparation-v1', ready: true, models: [model] };
const scope = 'b'.repeat(64);
const expert = (taskId: string) => ({ taskId, intentEpoch: 0, policyId: 'c'.repeat(64), route: 'expert-critic' as const, model: 'expert', reservedMicros: 100, usage: null });
async function fixture(taskId = 'task-1', value = 10, imageService = false) {
  const data = Uint8Array.from([value, 20, 30, 255, 40, 50, 60, 255]);
  const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...encodeGeneralImagePixels(2, 1, data)! };
  const definition: Extract<GeneralImageMethodDefinition, { schema: 'general-image-method-v5' }> = {
    schema: 'general-image-method-v5', name: 'Tint group', purpose: 'Tint selected equipment', appliesWhen: 'The named equipment is visible', excludes: '', guidance: '',
    parameters: [{ name: 'tint', type: 'number', min: 0, max: 1, default: 0.5 }], referenceSlots: [],
    artifact: imageService ? { kind: 'image-service', target: 'region-required', promptParts: [{ kind: 'literal', text: 'Tint the selected equipment.' }] } : { kind: 'python', program: 'def edit(images, context): pass' },
    regionPreparation: { kind: 'sam-support-set', model, groups: [{ name: 'equipment', queryParts: [{ kind: 'literal', text: 'equipment' }], matches: 'exactly-one' }], target: 'inside' },
  };
  const method: GeneralImageMethodVersion = { methodId: 'method-shared', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'planner', route: 'repair' } };
  const invocation = { parameters: [{ name: 'tint', value: 0.5 }], referenceBindings: [] }, handle = `region-${taskId}`, resolved = { ...invocation, targetRegionId: handle };
  const originalInvocationDigest = await digestGeneralImageMethodInvocation(invocation), sourceSha256 = await sha256Bytes(data), alpha = Uint8Array.from([255, 0]);
  const maskSha256 = await sha256Bytes(alpha), lineage = { id: handle, version: 1, maskSha256 };
  const effectiveBytes = Uint8Array.from([0, 0, 0, 255, 0, 0, 0, 0]);
  const request: GeneralImageMethodRegionPreparationRequest = { version: 'general-image-v13', taskId, intentEpoch: 0, source, protectionMask: null, method, invocation, invocationDigest: originalInvocationDigest };
  const preparationId = `preparation-${taskId}`, registryId = `registry-${taskId}`;
  const receipt: GeneralImageMethodSupportSetReceipt = {
    schema: 'general-image-method-region-preparation-v4', proofRevision: 'sam-support-set-v1', preparationId, originPreparationId: preparationId, taskId, intentEpoch: 0, registryId,
    methodContentDigest: method.contentDigest, originalInvocationDigest, resolvedInvocationDigest: await digestGeneralImageMethodInvocation(resolved), sourceDigest: sourceSha256, sourceSha256, protectionDigest: null, effectiveMaskSha256: await sha256Bytes(effectiveBytes), model, targetRegionId: handle,
    target: 'inside', groups: [{ name: 'equipment', query: 'equipment', matches: 'exactly-one', matchedCount: 1, returnedCount: 1, hasMore: false, nativeRegions: [lineage], region: lineage, preAdmitInstances: 0, cumulativeInstances: 1, operationsBefore: 0, cumulativeOperations: 1, preAdmitRegions: 0, cumulativeRegions: 1 }],
    combinedRegion: lineage, supportRegion: lineage, logicalOperations: 1, logicalRegions: 1, registeredRegions: 1, chargedRegionOperations: 1, completedOperations: 1, supportOrigin: 'computed', supportKey: await digestGeneralImageMethodSupportSetKey(request, registryId, capability),
  };
  const result: GeneralImageMethodRegionPreparationResult = { receipt, invocation: resolved,
    region: { ...lineage, taskId, intentEpoch: 0, sourceAssetId: source.id, sourceSha256, width: 2, height: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 0.5, parentIds: [], overlayPreviewId: null, provenance: 'model', modelId: model.modelId, checkpointSha256: model.checkpointSha256, score: 0.9, scoreKind: 'detector-confidence', alpha8Base64: btoa(String.fromCharCode(...alpha)) },
    effectiveMask: { id: 'mask', name: 'Support', role: 'mask', ...encodeGeneralImagePixels(2, 1, effectiveBytes)! },
  };
  return { source, definition, method, request, result, receipt, invocation };
}
async function prepared(f: Awaited<ReturnType<typeof fixture>>) {
  const value = await verifyGeneralImageMethodPreparation(f.request, f.result, capability, () => true);
  if (!value) throw new Error('Expected independently verified support-set preparation.');
  return value;
}

describe('ordinary methods with V5 support sets', () => {
  it('requires the distinct actual capability for creation, selection and live use', async () => {
    const f = await fixture(); const unavailable = new GeneralImageMethods(() => 'missing');
    expect(await unavailable.create(f.definition, null, 'planner', 'repair')).toBeNull(); expect(await unavailable.addSelected([f.method])).toBe(false);
    const methods = new GeneralImageMethods(() => 'shared', undefined, capability);
    const method = (await methods.create(f.definition, null, 'planner', 'repair'))!; expect(method).toEqual(f.method);
    methods.setSupportSetCapability({ ...capability, ready: false });
    expect(methods.find(method.methodId, method.contentDigest)).toBeNull(); expect(methods.metadata()).toEqual([]);
    methods.setSupportSetCapability(capability); expect(methods.find(method.methodId, method.contentDigest)).toEqual(method);
    expect(await methods.begin(method, f.result.invocation, [f.source], 'task-1', 0, f.receipt.effectiveMaskSha256)).toBeNull();
  });
  it('requires one privately verified source-only preparation and consumes it once', async () => {
    const f = await fixture(); const methods = new GeneralImageMethods(() => 'shared', undefined, capability);
    const method = (await methods.create(f.definition, null, 'planner', 'repair'))!, support = await prepared(f);
    const reference: GeneralImageAsset = { ...f.source, id: 'reference', role: 'reference' };
    expect(await methods.begin(method, f.result.invocation, [f.source, reference], 'task-1', 0, f.receipt.effectiveMaskSha256, undefined, support)).toBeNull();
    expect(await methods.begin(method, f.result.invocation, [f.source], 'task-1', 0, f.receipt.effectiveMaskSha256, undefined, JSON.parse(JSON.stringify(support)))).toBeNull();
    const trial = await methods.begin(method, f.result.invocation, [f.source], 'task-1', 0, f.receipt.effectiveMaskSha256, undefined, support);
    expect(trial?.execution.preparation).toEqual(f.receipt);
    expect(await methods.begin(method, f.result.invocation, [f.source], 'task-1', 0, f.receipt.effectiveMaskSha256, undefined, support)).toBeNull();
  });
  it('threads support-set preparation into actual qualification and preserves same-method/scope exemplar reuse', async () => {
    const first = await fixture(); const methods = new GeneralImageMethods(() => 'shared', undefined, capability);
    const method = (await methods.create(first.definition, null, 'planner', 'repair'))!, firstSupport = await prepared(first);
    const trial = (await methods.begin(method, first.result.invocation, [first.source], 'task-1', 0, first.receipt.effectiveMaskSha256, undefined, firstSupport))!;
    await methods.attach(trial.invocationId, 'candidate-1', first.source, ['req-1']);
    expect(methods.qualificationRoute('task-1', 'candidate-1', 0, scope)).toBe('required');
    methods.review('task-1', 'candidate-1', 0, 'model', true, ['req-1'], scope, expert('task-1'));
    const evidence = methods.evidence(method.methodId, method.contentDigest, 'task-1', 0, new Set(['candidate-1']))!;
    expect(evidence.preparation).toEqual(firstSupport.summary); expect(evidence.qualification?.preparation?.proofRevision).toBe('sam-support-set-v1');
    if (firstSupport.summary.proofRevision !== 'sam-support-set-v1') throw new Error('Expected support-set summary.');
    const mismatched = new GeneralImageMethods(() => 'mismatched', undefined, capability);
    expect(await mismatched.addSelected([method], [{ methodId: method.methodId, contentDigest: method.contentDigest, ...evidence, preparation: { ...firstSupport.summary, groups: firstSupport.summary.groups.map(group => ({ ...group, name: 'other' })) } }])).toBe(false);
    const selected = new GeneralImageMethods(() => 'selected', undefined, capability);
    expect(await selected.addSelected([method], [{ methodId: method.methodId, contentDigest: method.contentDigest, ...evidence }])).toBe(true);
    const next = await fixture('task-2', 11), nextSupport = await prepared(next);
    const reuse = (await selected.begin(method, next.result.invocation, [next.source], 'task-2', 0, next.receipt.effectiveMaskSha256, undefined, nextSupport))!;
    await selected.attach(reuse.invocationId, 'candidate-2', next.source, ['req-1']);
    expect(selected.qualificationRoute('task-2', 'candidate-2', 0, scope)).toBe('qualified');
    selected.review('task-2', 'candidate-2', 0, 'model', true, ['req-1'], scope);
    expect(selected.proves('candidate-2', 'task-2', 0, ['req-1'], 'method-reused')).toBe(true);
    expect(selected.evidence(method.methodId, method.contentDigest, 'task-2', 0, new Set(['candidate-2']))?.qualification).toBe(evidence.qualification);
  });
  it('refuses capability revocation during trial hashing without consuming the verified preparation', async () => {
    const f = await fixture(); const methods = new GeneralImageMethods(() => 'shared', undefined, capability);
    const method = (await methods.create(f.definition, null, 'planner', 'repair'))!, support = await prepared(f);
    const pending = methods.begin(method, f.result.invocation, [f.source], 'task-1', 0, f.receipt.effectiveMaskSha256, undefined, support);
    methods.setSupportSetCapability(undefined); expect(await pending).toBeNull(); methods.setSupportSetCapability(capability);
    expect(await methods.begin(method, f.result.invocation, [f.source], 'task-1', 0, f.receipt.effectiveMaskSha256, undefined, support)).not.toBeNull();
  });
  it('retains the service-context binding for a region-required V5 image-service method', async () => {
    const f = await fixture('task-service', 10, true); const methods = new GeneralImageMethods(() => 'shared', undefined, capability);
    const method = (await methods.create(f.definition, null, 'planner', 'repair'))!, support = await prepared(f), service = 'd'.repeat(64);
    expect(await methods.begin(method, f.result.invocation, [f.source], 'task-service', 0, f.receipt.effectiveMaskSha256, undefined, support)).toBeNull();
    expect(await methods.begin(method, f.result.invocation, [f.source], 'task-service', 0, f.receipt.effectiveMaskSha256, service, support)).toMatchObject({ execution: { serviceContextDigest: service, preparation: f.receipt } });
  });
});
});

describe('generalImageMethodPreparation', () => {
  type SourcePreparationResult = Omit<GeneralImageMethodRegionPreparationResult, 'receipt'> & Readonly<{ receipt: GeneralImageMethodSourceRegionPreparationReceipt }>;

  async function fixture(handle = 'region-1', tint = 1, taskId = 'task-1', query = 'chair') {
    const sourceBytes = new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255]);
    const source = { id: 'source', name: 'Photo', role: 'source' as const, ...encodeGeneralImagePixels(2, 1, sourceBytes)! };
    const model = { modelId: 'sam', checkpointSha256: 'a'.repeat(64), executionRevision: 'sam-revision' };
    const definition: Extract<GeneralImageMethodDefinition, { schema: 'general-image-method-v3' }> = { schema: 'general-image-method-v3', name: 'Tint target', purpose: 'Tint target', appliesWhen: 'A target is visible', excludes: '', guidance: '', parameters: [{ name: 'tint', type: 'number', min: 0, max: 10, default: 1 }], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' }, regionPreparation: { kind: 'sam-text', model, queryParts: [{ kind: 'literal', text: query }], matches: 'exactly-one', target: 'inside' } };
    const method = { methodId: 'method-1', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'planner', route: 'repair' as const } };
    const invocation = { parameters: [{ name: 'tint', value: tint }], referenceBindings: [] };
    const resolved = { ...invocation, targetRegionId: handle };
    const effectiveBytes = new Uint8Array([0, 0, 0, 255, 0, 0, 0, 0]);
    const sourceSha256 = await sha256Bytes(sourceBytes);
    const receipt = { schema: 'general-image-method-region-preparation-v2' as const, proofRevision: 'sam-support-reuse-v1' as const, supportOrigin: 'computed' as const, originPreparationId: `prep-${handle}`, registryId: 'registry-1', supportKey: '0'.repeat(64), logicalOperations: 1, preparationId: `prep-${handle}`, taskId, intentEpoch: 0, methodContentDigest: method.contentDigest, originalInvocationDigest: await digestGeneralImageMethodInvocation(invocation), resolvedInvocationDigest: await digestGeneralImageMethodInvocation(resolved), sourceDigest: await digestGeneralImagePixels(source), sourceSha256, protectionDigest: null, effectiveMaskSha256: await sha256Bytes(effectiveBytes), model, targetRegionId: handle, completedOperations: 1 };
    const request: GeneralImageMethodRegionPreparationRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId, intentEpoch: 0, source, protectionMask: null, method, invocation, invocationDigest: receipt.originalInvocationDigest };
    receipt.supportKey = await digestGeneralImageMethodRegionPreparationSupportKey(request, receipt.registryId);
    const result: SourcePreparationResult = { receipt, invocation: resolved, region: { id: handle, taskId, intentEpoch: 0, sourceAssetId: 'source', sourceSha256, maskSha256: await sha256Bytes(new Uint8Array([255, 0])), width: 2, height: 1, version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 0.5, parentIds: [], overlayPreviewId: null, provenance: 'model', modelId: model.modelId, checkpointSha256: model.checkpointSha256, score: 0.9, scoreKind: 'detector-confidence', alpha8Base64: btoa(String.fromCharCode(255, 0)) }, effectiveMask: { id: 'mask', name: 'Support', role: 'mask', ...encodeGeneralImagePixels(2, 1, effectiveBytes)! } };
    const capability: GeneralImageMethodRegionPreparationCapability = { version: 'general-image-method-region-preparation-v2', ready: true, executionRevision: 'sam-text-region-preparation-v2', models: [model] };
    return { request, result, capability };
  }

  describe('browser-verified method preparation', () => {
    it('renders the verified support with the same bounded alpha-weighted overlay as the worker', async () => {
      const f = await fixture();
      const overlay = generalImageMethodPreparationOverlay(f.request.source, f.result.effectiveMask)!;
      expect([...decodeGeneralImagePixels(overlay)!]).toEqual([35, 75, 138, 255, 40, 50, 60, 255]);
    });

    it('issues a local token only after binding actual source, support and resolved inputs', async () => {
      const f = await fixture();
      const prepared = await verifyGeneralImageMethodPreparation(f.request, f.result, f.capability, () => true);
      expect(prepared).not.toBeNull();
      expect(isVerifiedGeneralImageMethodPreparation(prepared)).toBe(true);
      expect(isVerifiedGeneralImageMethodPreparation(JSON.parse(JSON.stringify(prepared)))).toBe(false);
      expect(prepared?.summary).not.toHaveProperty('targetRegionId');
      expect(f.request.invocation).not.toHaveProperty('targetRegionId');
    });

    it('refuses substituted receipt identities and effective mask bytes', async () => {
      const f = await fixture();
      for (const receipt of [ { ...f.result.receipt, sourceDigest: 'b'.repeat(64) }, { ...f.result.receipt, originalInvocationDigest: 'b'.repeat(64) }, { ...f.result.receipt, protectionDigest: 'b'.repeat(64) }, { ...f.result.receipt, intentEpoch: 1 }, { ...f.result.receipt, model: { ...f.result.receipt.model, executionRevision: 'other' } } ]) {
        expect(await verifyGeneralImageMethodPreparation(f.request, { ...f.result, receipt }, f.capability, () => true)).toBeNull();
      }
      const expanded = { ...f.result.effectiveMask, ...encodeGeneralImagePixels(2, 1, new Uint8Array([0, 0, 0, 255, 0, 0, 0, 255]))! };
      expect(await verifyGeneralImageMethodPreparation(f.request, { ...f.result, effectiveMask: expanded, receipt: { ...f.result.receipt, effectiveMaskSha256: await sha256Bytes(new Uint8Array([0, 0, 0, 255, 0, 0, 0, 255])) } }, f.capability, () => true)).toBeNull();
      expect(await verifyGeneralImageMethodPreparation(f.request, f.result, { ...f.capability, ready: false }, () => true)).toBeNull();
    });

    it('does not retain preparation after Stop during a worker await', async () => {
      const f = await fixture(); const abort = new AbortController();
      const worker = { prepareMethodRegion: vi.fn(async () => { abort.abort(); return f.result; }) };
      expect(await prepareGeneralImageMethodRegion(worker, f.request, f.capability, abort.signal, () => true)).toBeNull();
      expect(await verifyGeneralImageMethodPreparation(f.request, f.result, f.capability, () => false)).toBeNull();
    });

    it('requires a privately observed same-worker computation before accepting zero-work reuse', async () => {
      const first = await fixture();
      const next = await fixture('region-1', 2);
      const reused: SourcePreparationResult = { ...next.result, receipt: { ...next.result.receipt, preparationId: 'prep-reused', originPreparationId: first.result.receipt.preparationId, supportOrigin: 'same-task-reuse', completedOperations: 0 } };
      const abort = new AbortController();
      const worker = { prepareMethodRegion: vi.fn().mockResolvedValueOnce(first.result).mockResolvedValueOnce(reused) };
      expect(await verifyGeneralImageMethodPreparation(next.request, reused, next.capability, () => true)).toBeNull();
      const computed = await prepareGeneralImageMethodRegion(worker, first.request, first.capability, abort.signal, () => true);
      const prepared = await prepareGeneralImageMethodRegion(worker, next.request, next.capability, abort.signal, () => true);
      expect(computed).not.toBeNull();
      expect(prepared).not.toBeNull();
      expect(prepared?.result.receipt.completedOperations).toBe(0);
      expect(prepared?.result.receipt.logicalOperations).toBe(1);
      expect(prepared?.summary).not.toHaveProperty('registryId');
      expect(prepared).not.toBe(computed);
    });

    it('refuses origin claims across workers, task identities, epochs, signals and changed support', async () => {
      for (const boundary of ['worker', 'task', 'epoch', 'signal', 'origin', 'registry', 'logical', 'source', 'support'] as const) {
        const first = await fixture(); const next = await fixture('region-1', 2);
        const abort = new AbortController();
        const reused: SourcePreparationResult = { ...next.result, receipt: { ...next.result.receipt, preparationId: 'prep-reused', originPreparationId: first.result.receipt.preparationId, supportOrigin: 'same-task-reuse', completedOperations: 0 } };
        let request = next.request;
        let result = reused;
        if (boundary === 'task') { request = { ...request, taskId: 'other-task' }; result = { ...result, receipt: { ...result.receipt, taskId: request.taskId }, region: { ...result.region, taskId: request.taskId } }; }
        if (boundary === 'epoch') { request = { ...request, intentEpoch: 1 }; result = { ...result, receipt: { ...result.receipt, intentEpoch: 1 }, region: { ...result.region, intentEpoch: 1 } }; }
        if (boundary === 'source') request = { ...request, source: { ...request.source, id: 'other-source' } };
        if (boundary === 'origin') result = { ...result, receipt: { ...result.receipt, originPreparationId: 'unobserved' } };
        if (boundary === 'registry') result = { ...result, receipt: { ...result.receipt, registryId: 'other-registry' } };
        if (boundary === 'logical') result = { ...result, receipt: { ...result.receipt, logicalOperations: 2 } };
        if (boundary === 'support') result = { ...result, region: { ...result.region, version: 2 } };
        result = { ...result, receipt: { ...result.receipt, supportKey: await digestGeneralImageMethodRegionPreparationSupportKey(request, result.receipt.registryId) } };
        const worker = { prepareMethodRegion: vi.fn().mockResolvedValueOnce(first.result).mockResolvedValueOnce(result) };
        expect(await prepareGeneralImageMethodRegion(worker, first.request, first.capability, abort.signal, () => true)).not.toBeNull();
        const targetWorker = boundary === 'worker' ? { prepareMethodRegion: vi.fn().mockResolvedValue(result) } : worker;
        expect(await prepareGeneralImageMethodRegion(targetWorker, request, next.capability, boundary === 'signal' ? new AbortController().signal : abort.signal, () => true)).toBeNull();
      }
    });

    it('refuses reuse of the original invocation and false actual-operation claims', async () => {
      for (const completedOperations of [0, 1]) {
        const first = await fixture(); const abort = new AbortController();
        const reused: SourcePreparationResult = { ...first.result, receipt: { ...first.result.receipt, preparationId: 'prep-reused', supportOrigin: 'same-task-reuse', completedOperations } };
        const worker = { prepareMethodRegion: vi.fn().mockResolvedValueOnce(first.result).mockResolvedValueOnce(reused) };
        expect(await prepareGeneralImageMethodRegion(worker, first.request, first.capability, abort.signal, () => true)).not.toBeNull();
        expect(await prepareGeneralImageMethodRegion(worker, first.request, first.capability, abort.signal, () => true)).toBeNull();
      }
    });

    it('rejects repeated preparation IDs and keeps attempt history after clearing uncertain origins', async () => {
      const first = await fixture(); const next = await fixture('region-1', 2); const third = await fixture('region-1', 3);
      const abort = new AbortController();
      const reused: SourcePreparationResult = { ...next.result, receipt: { ...next.result.receipt, preparationId: 'prep-reused', originPreparationId: first.result.receipt.preparationId, supportOrigin: 'same-task-reuse', completedOperations: 0 } };
      const replay: SourcePreparationResult = { ...third.result, receipt: { ...third.result.receipt, preparationId: reused.receipt.preparationId, originPreparationId: first.result.receipt.preparationId, supportOrigin: 'same-task-reuse', completedOperations: 0 } };
      const worker = { prepareMethodRegion: vi.fn().mockResolvedValueOnce(first.result).mockResolvedValueOnce(reused).mockResolvedValueOnce(replay).mockResolvedValueOnce(first.result) };
      expect(await prepareGeneralImageMethodRegion(worker, first.request, first.capability, abort.signal, () => true)).not.toBeNull();
      expect(await prepareGeneralImageMethodRegion(worker, next.request, next.capability, abort.signal, () => true)).not.toBeNull();
      expect(await prepareGeneralImageMethodRegion(worker, third.request, third.capability, abort.signal, () => true)).toBeNull();
      expect(await prepareGeneralImageMethodRegion(worker, first.request, first.capability, abort.signal, () => true)).toBeNull();
      expect(worker.prepareMethodRegion).toHaveBeenCalledTimes(3);
    });


    it('allows a different query to compute after a localization refusal without retrying the failed invocation', async () => {
      const first = await fixture(); const next = await fixture('region-next', 2, 'task-1', 'table');
      const abort = new AbortController();
      const worker = { prepareMethodRegion: vi.fn().mockRejectedValueOnce(new Error('Preparation unavailable.')).mockResolvedValueOnce(next.result) };
      expect(await prepareGeneralImageMethodRegion(worker, first.request, first.capability, abort.signal, () => true)).toBeNull();
      expect(await prepareGeneralImageMethodRegion(worker, first.request, first.capability, abort.signal, () => true)).toBeNull();
      expect(await prepareGeneralImageMethodRegion(worker, next.request, next.capability, abort.signal, () => true)).not.toBeNull();
      expect(worker.prepareMethodRegion).toHaveBeenCalledTimes(2);
    });

    it('does not let an old task rejection clear a newly observed task origin', async () => {
      const old = await fixture(); const first = await fixture('region-next', 1, 'task-next'); const next = await fixture('region-next', 2, 'task-next');
      const oldAbort = new AbortController(); const newAbort = new AbortController();
      let rejectOld: ((reason: Error) => void) | undefined;
      let signalStarted: (() => void) | undefined;
      const started = new Promise<void>(resolve => { signalStarted = resolve; });
      const pendingResult = new Promise<SourcePreparationResult>((_resolve, reject) => { rejectOld = reject; });
      const reused: SourcePreparationResult = { ...next.result, receipt: { ...next.result.receipt, preparationId: 'prep-reused', originPreparationId: first.result.receipt.preparationId, supportOrigin: 'same-task-reuse', completedOperations: 0 } };
      const worker = { prepareMethodRegion: vi.fn().mockImplementationOnce(() => { signalStarted!(); return pendingResult; }).mockResolvedValueOnce(first.result).mockResolvedValueOnce(reused) };
      const oldPending = prepareGeneralImageMethodRegion(worker, old.request, old.capability, oldAbort.signal, () => true);
      await started;
      oldAbort.abort();
      expect(await prepareGeneralImageMethodRegion(worker, first.request, first.capability, newAbort.signal, () => true)).not.toBeNull();
      rejectOld!(new Error('Preparation unavailable.'));
      expect(await oldPending).toBeNull();
      expect(await prepareGeneralImageMethodRegion(worker, next.request, next.capability, newAbort.signal, () => true)).not.toBeNull();
    });

    it('bounds concurrent preparation callers before the first request digest awaits', async () => {
      const first = await fixture(); const abort = new AbortController();
      let finish: ((value: SourcePreparationResult) => void) | undefined;
      const response = new Promise<SourcePreparationResult>(resolve => { finish = resolve; });
      const worker = { prepareMethodRegion: vi.fn(() => response) };
      const pending = prepareGeneralImageMethodRegion(worker, first.request, first.capability, abort.signal, () => true);
      expect(await prepareGeneralImageMethodRegion(worker, first.request, first.capability, abort.signal, () => true)).toBeNull();
      finish!(first.result);
      expect(await pending).not.toBeNull();
      expect(worker.prepareMethodRegion).toHaveBeenCalledTimes(1);
    });

    it('requires fresh verified preparation for V3 trials and suppresses failed inputs across handle changes', async () => {
      const f = await fixture(); const next = await fixture('region-2');
      const methods = new GeneralImageMethods(() => 'trial');
      expect(await methods.addSelected([f.request.method])).toBe(true);
      expect(await methods.begin(f.request.method, f.result.invocation, [f.request.source], 'task-1', 0, f.result.receipt.effectiveMaskSha256)).toBeNull();
      const token = (await verifyGeneralImageMethodPreparation(f.request, f.result, f.capability, () => true))!;
      const trial = (await methods.begin(f.request.method, f.result.invocation, [f.request.source], 'task-1', 0, f.result.receipt.effectiveMaskSha256, undefined, token))!;
      expect(trial.execution.preparation).toEqual(f.result.receipt);
      expect(await methods.begin(f.request.method, f.result.invocation, [f.request.source], 'task-1', 0, f.result.receipt.effectiveMaskSha256, undefined, token)).toBeNull();
      methods.finish(trial.invocationId, 'failed-here');
      const nextToken = (await verifyGeneralImageMethodPreparation(next.request, next.result, next.capability, () => true))!;
      expect(await methods.begin(f.request.method, next.result.invocation, [f.request.source], 'task-1', 0, next.result.receipt.effectiveMaskSha256, undefined, nextToken)).toBeNull();
      expect(methods.proves('missing', 'task-1', 0, ['req-1'], 'method-tested')).toBe(false);
    });
  });
});

describe('generalImageMethodSupportSetIntake', () => {
  async function fixture(){
    const f=await createGeneralImageSupportSetFixture();
    const source={id:'source',name:'Source',role:'source' as const,...encodeGeneralImagePixels(1,1,Uint8Array.from([20,40,60,255]))!};
    const status:GeneralImageWorkerStatus={version:'general-image-v13',workerId:'worker',runtime:'ready',provider:'openai',model:'test',providerReady:true,modelRouting:GENERAL_IMAGE_TEST_POLICY,imageService:null,methodSupportSet:f.capability};
    return {...f,source,status,invocation:{parameters:[],referenceBindings:[]}};
  }
  describe('ordinary V5 support-set intake',()=>{
    it('selects only the explicit ready support-set capability and keeps the original source-only invocation',async()=>{
      const f=await fixture();
      const result=(await ordinaryGeneralImageMethodPreparation(f.version,f.invocation,[f.source],'task',0,f.status))!;
      expect(result.capability).toEqual(f.capability);expect(result.request.source).toEqual(f.source);expect(result.request.invocation).toEqual(f.invocation);expect(result.reference).toBeUndefined();expect(result.request.referencePreparation).toBeUndefined();
      expect(ordinaryGeneralImageSupportSetCapability(f.status,[f.source])).toEqual(f.capability);
      expect(await ordinaryGeneralImageMethodPreparation(f.version,f.invocation,[f.source],'task',0,{...f.status,methodSupportSet:undefined})).toBeNull();
      expect(await ordinaryGeneralImageMethodPreparation(f.version,f.invocation,[f.source],'task',0,{...f.status,methodSupportSet:{...f.capability,ready:false}})).toBeNull();
      const reference={...f.source,id:'reference',role:'reference' as const};
      expect(ordinaryGeneralImageSupportSetCapability(f.status,[f.source,reference])).toBeUndefined();
      expect(await ordinaryGeneralImageMethodPreparation(f.version,f.invocation,[f.source,reference],'task',0,f.status)).toBeNull();
    });
    it('obtains the selected V5 peer capability without treating missing or unavailable status as ready',async()=>{
      const f=await fixture(),controller=new AbortController();
      const worker={status:vi.fn(async()=>f.status)};
      expect(await ordinaryGeneralImageSelectedSupportSetCapability(worker,[f.version],controller.signal)).toEqual(f.capability);
      expect(worker.status).toHaveBeenCalledOnce();
      worker.status.mockResolvedValue({...f.status,runtime:'unavailable'});
      expect(await ordinaryGeneralImageSelectedSupportSetCapability(worker,[f.version],controller.signal)).toBeUndefined();
      controller.abort();worker.status.mockResolvedValue(f.status);
      expect(await ordinaryGeneralImageSelectedSupportSetCapability(worker,[f.version],controller.signal)).toBeUndefined();
    });
  });
});

describe('generalImageCollectionReference', () => {
  async function fixture() {
    const rgba = new Uint8Array([200, 100, 50, 1]);
    const png = new Uint8Array(encodeRgba8Png({ width: 1, height: 1, data: rgba }));
    const policy: GeneralImageCollectionReferencePolicy = { version: GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, executionRevision: GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, assetId: GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID, source: { originalSha256: await sha256Bytes(png), sourcePixelDigest: await sha256Bytes(rgba), width: 1, height: 1, encodedBytes: png.length, decodeRevision: 'general-image-raster-decode-v1' }, canonicalPngDigest: await sha256Bytes(png), canonicalPngBytes: png.length, bindings: [{ name: 'logo', assetId: GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID }] };
    const parent = issueGeneralImageCollectionReceipt({ collectionId: 'collection', manifestDigest: 'b'.repeat(64), ledgerId: 'ledger', admissionId: 'admission', executionEpoch: 1, ledgerRevision: 1, retained: { modelMicros: 0, imageMicros: 0, totalMicros: 0 }, authorizedMemberIds: ['member'], canaryMemberId: 'member', continued: false, stopped: false })!;
    const worker = { registerReference: vi.fn(async (request: GeneralImageCollectionReferenceRegistrationRequest, _signal: AbortSignal) => ({ version: request.version, collectionId: request.collectionId, manifestDigest: request.manifestDigest, ledgerId: request.ledgerId, admissionId: request.admissionId, executionEpoch: request.executionEpoch, schema: GENERAL_IMAGE_COLLECTION_REFERENCE_REGISTRATION_SCHEMA, referenceSetDigest: request.referenceSetDigest, registrationId: 'registration' })) };
    const capability = { version: GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, executionRevision: GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, ready: true };
    const control = new AbortController();
    return { rgba, png, policy, parent, worker, capability, control, current: () => !control.signal.aborted };
  }

  describe('current collection reference registration', () => {
    it('binds exact straight-alpha reference pixels to one parent epoch and revokes its private token', async () => {
      const f = await fixture();
      const token = (await registerGeneralImageCollectionReference(f.worker, f.parent, f.policy, f.png, f.capability, f.control.signal, f.current))!;
      expect(isVerifiedGeneralImageCollectionReference(token, f.parent, f.policy)).toBe(true);
      expect(token.asset).toMatchObject({ id: 'collection-reference', name: 'Reference', role: 'reference', width: 1, height: 1 });
      expect(decodeGeneralImagePixels(token.asset)).toEqual(f.rgba);
      expect(isVerifiedGeneralImageCollectionReference(JSON.parse(JSON.stringify(token)), f.parent, f.policy)).toBe(false);
      expect(isVerifiedGeneralImageCollectionReference(token, { ...f.parent, executionEpoch: 2 }, f.policy)).toBe(false);
      expect(isVerifiedGeneralImageCollectionReference(token, f.parent, { ...f.policy, canonicalPngDigest: 'c'.repeat(64) })).toBe(false);
      expect(f.worker.registerReference).toHaveBeenCalledOnce();
      token.release(); expect(isVerifiedGeneralImageCollectionReference(token)).toBe(false); expect(() => token.asset).toThrow();
      expect(f.png.some(byte => byte !== 0)).toBe(true);
    });
    it('refuses missing capability, changed PNG bytes, and a receipt for another epoch', async () => {
      const f = await fixture();
      expect(await registerGeneralImageCollectionReference(f.worker, f.parent, f.policy, f.png, undefined, f.control.signal, f.current)).toBeNull();
      expect(await registerGeneralImageCollectionReference(f.worker, { ...f.parent }, f.policy, f.png, f.capability, f.control.signal, f.current)).toBeNull();
      expect(f.worker.registerReference).not.toHaveBeenCalled();
      const changed = new Uint8Array(f.png); changed[changed.length - 1] = (changed[changed.length - 1] ?? 0) ^ 1;
      expect(await registerGeneralImageCollectionReference(f.worker, f.parent, f.policy, changed, f.capability, f.control.signal, f.current)).toBeNull();
      expect(f.worker.registerReference).not.toHaveBeenCalled();
      f.worker.registerReference.mockImplementation(async request => ({ version: request.version, collectionId: request.collectionId, manifestDigest: request.manifestDigest, ledgerId: request.ledgerId, admissionId: request.admissionId, executionEpoch: 2, schema: GENERAL_IMAGE_COLLECTION_REFERENCE_REGISTRATION_SCHEMA, referenceSetDigest: request.referenceSetDigest, registrationId: 'other-registration' }));
      expect(await registerGeneralImageCollectionReference(f.worker, f.parent, f.policy, f.png, f.capability, f.control.signal, f.current)).toBeNull();
    });
    it('does not promote a late registration response after Stop', async () => {
      const f = await fixture();
      let finish!: () => void;
      const original = f.worker.registerReference.getMockImplementation()!;
      f.worker.registerReference.mockImplementation(async (request, signal) => { await new Promise<void>(resolve => { finish = resolve; }); return original(request, signal); });
      const pending = registerGeneralImageCollectionReference(f.worker, f.parent, f.policy, f.png, f.capability, f.control.signal, f.current);
      await vi.waitFor(() => expect(f.worker.registerReference).toHaveBeenCalledOnce());
      f.control.abort(); finish(); expect(await pending).toBeNull();
    });
  });
});
