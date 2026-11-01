import { describe, expect, it } from 'vitest';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation, instantiateGeneralImageMethodComposition, parseGeneralImageMethodDefinition, parseGeneralImageMethodExecution, parseGeneralImageMethodInvocation, validateGeneralImageMethodInvocation, verifyGeneralImageMethodExecution } from './methodProtocol';
import { parseGeneralImageProposalForRole } from './protocol';
import { GENERAL_IMAGE_METHOD_SCHEMA, type GeneralImageMethodDefinition, type GeneralImageMethodInvocation } from './methodTypes';

const definition: GeneralImageMethodDefinition = {
  schema: GENERAL_IMAGE_METHOD_SCHEMA, name: 'Tint', purpose: 'Recolor the selected object', appliesWhen: 'An object region is available', excludes: 'No object region', guidance: 'Preserve source alpha.',
  parameters: [{ name: 'strength', type: 'number', min: 0, max: 1, default: 0.5 }], referenceSlots: [{ name: 'reference', required: true }], artifact: { kind: 'python', program: 'def edit(images, context):\n return None' },
};
const invocation: GeneralImageMethodInvocation = { parameters: [{ name: 'strength', value: 0.7 }], referenceBindings: [{ name: 'reference', assetId: 'reference1' }], targetRegionId: 'region1' };
const assets = [{ id: 'source', name: 'Source', role: 'source' as const, width: 10, height: 10 }, { id: 'reference1', name: 'Reference', role: 'reference' as const, width: 10, height: 10 }];

describe('model-created method boundaries', () => {
  it('binds definition and invocation digests and rejects tampering', async () => {
    const execution = { definition, invocation, contentDigest: await digestGeneralImageMethodDefinition(definition), invocationDigest: await digestGeneralImageMethodInvocation(invocation) };
    expect(parseGeneralImageMethodExecution(execution)).toEqual(execution);
    expect(await verifyGeneralImageMethodExecution(execution)).toBe(true);
    const reordered = Object.fromEntries(Object.entries(definition).reverse()) as unknown as GeneralImageMethodDefinition;
    expect(await digestGeneralImageMethodDefinition(reordered)).toBe(execution.contentDigest);
    expect(await verifyGeneralImageMethodExecution({ ...execution, definition: { ...definition, guidance: 'Changed' } })).toBe(false);
    expect(await verifyGeneralImageMethodExecution({ ...execution, invocation: { ...invocation, parameters: [{ name: 'strength', value: 1 }] } })).toBe(false);
  });
  it('requires declared values and admitted reference roles', () => {
    expect(validateGeneralImageMethodInvocation(definition, invocation, assets)).toBe(true);
    expect(validateGeneralImageMethodInvocation(definition, { ...invocation, parameters: [{ name: 'strength', value: 2 }] }, assets)).toBe(false);
    expect(validateGeneralImageMethodInvocation(definition, { ...invocation, parameters: [] }, assets)).toBe(false);
    expect(validateGeneralImageMethodInvocation(definition, { ...invocation, referenceBindings: [{ name: 'reference', assetId: 'source' }] }, assets)).toBe(false);
    expect(parseGeneralImageMethodInvocation({ ...invocation, extra: true })).toBeNull();
    expect(parseGeneralImageMethodDefinition({ ...definition, parameters: [definition.parameters[0], definition.parameters[0]] })).toBeNull();
    expect(parseGeneralImageMethodDefinition({ ...definition, parameters: [{ name: 'strength', type: 'number', min: 0, max: 1 }] })).toBeNull();
    expect(parseGeneralImageMethodInvocation({ ...invocation, parameters: [...invocation.parameters, { name: 'strength', value: 0.2 }] })).toBeNull();
    expect(parseGeneralImageMethodInvocation({ ...invocation, parameters: [{ name: 'strength', value: null }] })).toBeNull();
    const hostile = { ...definition }; Object.defineProperty(hostile, 'guidance', { get: () => 'unsafe', enumerable: true });
    expect(parseGeneralImageMethodDefinition(hostile)).toBeNull();
  });
  it('binds only explicit native fields and a fresh region to a closed composition', () => {
    const native = { ...definition, referenceSlots: [], artifact: { kind: 'composition', plan: { kind: 'masked-adjustment', adjustment: 'brightness-contrast', regionId: 'method-region', values: { brightness: 0, contrast: 0 }, name: 'Tint' }, bindings: [{ field: 'brightness', parameter: 'strength' }] } };
    const parsed = parseGeneralImageMethodDefinition(native);
    expect(parsed).not.toBeNull();
    expect(instantiateGeneralImageMethodComposition(parsed!, { ...invocation, referenceBindings: [] })).toMatchObject({ regionId: 'region1', values: { brightness: 0.7, contrast: 0 } });
    expect(parseGeneralImageMethodDefinition({ ...native, artifact: { ...native.artifact, bindings: [{ field: 'regionId', parameter: 'strength' }] } })).toBeNull();
    expect(parseGeneralImageMethodDefinition({ ...native, artifact: { ...native.artifact, bindings: [{ field: 'brightness', parameter: 'strength' }, { field: 'brightness', parameter: 'strength' }] } })).toBeNull();
    expect(instantiateGeneralImageMethodComposition(parsed!, { ...invocation, parameters: [{ name: 'strength', value: -0.2 }] })).toBeNull();
    expect(parseGeneralImageMethodDefinition({ ...native, artifact: { ...native.artifact, plan: { ...native.artifact.plan, regionId: 'old-task-region' } } })).toBeNull();
    const hostileBindings = [...native.artifact.bindings];
    Object.defineProperty(hostileBindings, '0', { get: () => { throw new Error('must not execute'); }, enumerable: true });
    expect(parseGeneralImageMethodDefinition({ ...native, artifact: { ...native.artifact, bindings: hostileBindings } })).toBeNull();
  });
  it('keeps planner methods from critics and requires a closed uncertainty reason', () => {
    const proposal = { kind: 'method-create', definition, invocation, parentDigest: null, requirementIds: [] };
    expect(parseGeneralImageProposalForRole(proposal, 'planner')).not.toBeNull();
    expect(parseGeneralImageProposalForRole(proposal, 'critic')).toBeNull();
    const critique = { kind: 'critique', verdict: 'uncertain', summary: 'Cannot tell', issues: [], uncertainReason: 'ambiguous-result' };
    expect(parseGeneralImageProposalForRole(critique, 'critic')).not.toBeNull();
    expect(parseGeneralImageProposalForRole({ ...critique, uncertainReason: null }, 'critic')).toBeNull();
    expect(parseGeneralImageProposalForRole({ ...critique, verdict: 'accept' }, 'critic')).toBeNull();
  });
  it('keeps color-balance method arrays fixed and admits only a name binding on V1 native methods', () => {
    const plan = { kind: 'masked-adjustment', adjustment: 'color-balance', regionId: 'method-region', values: { cyanRed: [-0.2, 0, 0.3], magentaGreen: [0, 0.1, 0], yellowBlue: [0, 0, 0], preserveLuminosity: true }, name: 'Tint' };
    const native = { ...definition, parameters: [{ name: 'label', type: 'text', maxLength: 80, default: 'Tint' }], referenceSlots: [], artifact: { kind: 'composition', plan, bindings: [{ field: 'name', parameter: 'label' }] } };
    const parsed = parseGeneralImageMethodDefinition(native);
    expect(parsed).not.toBeNull();
    const resolved = instantiateGeneralImageMethodComposition(parsed!, { parameters: [{ name: 'label', value: 'Blue Finish' }], referenceBindings: [], targetRegionId: 'fresh-region' });
    expect(resolved).toEqual({ ...plan, regionId: 'fresh-region', name: 'Blue Finish' });
    if (resolved?.kind !== 'masked-adjustment' || resolved.adjustment !== 'color-balance') throw new Error('Expected color balance.');
    expect(resolved.values.cyanRed).not.toBe(plan.values.cyanRed);
    plan.values.cyanRed[0] = 1;
    expect(resolved.values.cyanRed).toEqual([-0.2, 0, 0.3]);
    for (const field of ['cyanRed', 'cyanRed.0', 'cyanRed[0]', 'magentaGreen', 'yellowBlue', 'preserveLuminosity', 'overlap', 'brightness', 'regionId']) {
      expect(parseGeneralImageMethodDefinition({ ...native, artifact: { ...native.artifact, bindings: [{ field, parameter: 'label' }] } })).toBeNull();
    }
    expect(parseGeneralImageMethodDefinition({ ...native, schema: 'general-image-method-v2' })).toBeNull();
    expect(parseGeneralImageMethodDefinition({ ...native, schema: 'general-image-method-v3', regionPreparation: { kind: 'sam-text', model: { modelId: 'sam3', checkpointSha256: 'a'.repeat(64), executionRevision: 'native-v1' }, queryParts: [{ kind: 'literal', text: 'chair' }], matches: 'exactly-one', target: 'inside' } })).toBeNull();
  });

});
