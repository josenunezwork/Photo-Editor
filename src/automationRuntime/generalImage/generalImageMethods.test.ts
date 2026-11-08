import { describe, expect, it } from 'vitest';
import { digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { GeneralImageMethods } from './generalImageMethods';
import type { GeneralImageAsset } from '@/lib/automation/generalImage/types';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';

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
