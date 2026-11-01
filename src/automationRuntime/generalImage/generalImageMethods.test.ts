import { describe, expect, it } from 'vitest';
import { GeneralImageMethods } from './generalImageMethods';
import type { GeneralImageAsset } from '@/lib/automation/generalImage/types';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';

const definition: GeneralImageMethodDefinition = { schema: 'general-image-method-v1', name: 'Warmth', purpose: 'Warm a photo', appliesWhen: 'Warmer tone requested', excludes: 'Preserve colors exactly', guidance: 'Preserve alpha.', parameters: [{ name: 'amount', type: 'number', min: 0, max: 1, default: 0.2 }], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } };
const asset: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', width: 1, height: 1, rgbaBase64: btoa(String.fromCharCode(10, 20, 30, 255)) };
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
    methods.review('task-1', 'candidate-1', 0, 'model', true, ['req-1']);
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
    methods.review('task-3', 'candidate-1', 0, 'model', true, ['req-1']);
    expect(methods.proves('candidate-1', 'task-3', 0, ['req-1'], 'method-reused')).toBe(false);
    methods.review('task-2', 'candidate-1', 0, 'model', false, []);
    expect(methods.views()[0]?.status).toBe('tested-here');
    expect(methods.export(method.methodId, method.contentDigest, 'task-3', 0, new Set(['candidate-1']))).not.toBeNull();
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
