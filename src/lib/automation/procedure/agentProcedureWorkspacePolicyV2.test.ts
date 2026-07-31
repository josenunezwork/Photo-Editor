import { describe, expect, it } from 'vitest';
import { admitAgentProcedureWorkspacePolicyV1 } from './agentProcedureWorkspacePolicy';
import { MAX_AGENT_PROCEDURE_V2_JSON_BYTES } from './agentProcedureV2';
import { admitAgentProcedureWorkspacePolicyV2 } from './agentProcedureWorkspacePolicyV2';

const role = { key: 'base', label: 'Base Layer', accepts: ['raster'] };
const step = (id: string, tool: string, args: Record<string, unknown>, target = false) => ({ id, title: `Step ${id}`, tool, args, ...(target ? { target: { kind: 'layer-role', role: 'base' } } : {}) });
const plan = (steps: unknown[]) => ({ version: 'agent-procedure-v2', title: 'Reviewed Procedure', roles: [role], steps });

describe('agent procedure V2 workspace admission', () => {
  it('admits a frozen local review audit with roles and symbolic targets only', async () => {
    const result = await admitAgentProcedureWorkspacePolicyV2(plan([step('status', 'gimpshop.get_status', {}), step('hide', 'gimpshop.set_layer_properties', { visible: false }, true)]));
    expect(result).toMatchObject({ status: 'admitted', audit: { roles: [role], mutationCount: 1, mutationBudget: 4, providerContacted: false, durability: 'in-tab-only', steps: [{ target: { kind: 'none' } }, { target: { kind: 'layer-role', targetRole: 'base', semantics: 'symbolic-role-only' }, canonicalArgsJson: '{"visible":false}' }] } });
    if (result.status !== 'admitted') throw new Error('Expected admission.');
    expect(Object.isFrozen(result.audit)).toBe(true);
    expect(Object.isFrozen(result.audit.roles)).toBe(true);
    expect(Object.isFrozen(result.audit.steps[1]!.target)).toBe(true);
    expect(Object.getPrototypeOf(result.procedure.roles)).toBeNull();
    expect(Object.getPrototypeOf(result.procedure.steps)).toBeNull();
    expect(Object.getPrototypeOf(result.audit.roles)).toBeNull();
    expect(Object.getPrototypeOf(result.audit.steps)).toBeNull();
    expect(JSON.stringify(result.audit)).not.toContain('layer-1');
  });

  it('caps mounted admission at four mutations and rejects malformed/digest claims', async () => {
    const write = (id: string) => step(id, 'gimpshop.set_layer_properties', { visible: false }, true);
    await expect(admitAgentProcedureWorkspacePolicyV2(plan([write('a'), write('b'), write('c'), write('d')]))).resolves.toMatchObject({ status: 'admitted', audit: { mutationCount: 4 } });
    await expect(admitAgentProcedureWorkspacePolicyV2(plan([write('a'), write('b'), write('c'), write('d'), write('e')]))).resolves.toEqual({ status: 'rejected', code: 'mutation-budget-exceeded' });
    await expect(admitAgentProcedureWorkspacePolicyV2('{oops')).resolves.toEqual({ status: 'rejected', code: 'invalid-json' });
    await expect(admitAgentProcedureWorkspacePolicyV2(plan([write('one')]), 'bad')).resolves.toEqual({ status: 'rejected', code: 'invalid-expected-digest' });
  });

  it('caps raw UTF-8 JSON before parsing, including whitespace, at the exported V2 limit', async () => {
    const encoded = JSON.stringify(plan([step('hide', 'gimpshop.set_layer_properties', { visible: false }, true)]));
    const bytes = new TextEncoder().encode(encoded).byteLength;
    const exactlyAtLimit = `${encoded}${' '.repeat(MAX_AGENT_PROCEDURE_V2_JSON_BYTES - bytes)}`;
    expect(new TextEncoder().encode(exactlyAtLimit).byteLength).toBe(MAX_AGENT_PROCEDURE_V2_JSON_BYTES);
    await expect(admitAgentProcedureWorkspacePolicyV2(exactlyAtLimit)).resolves.toMatchObject({ status: 'admitted' });
    await expect(admitAgentProcedureWorkspacePolicyV2(`${exactlyAtLimit} `)).resolves.toEqual({ status: 'rejected', code: 'invalid-json' });
    // The cheap UTF-16 length gate runs before TextEncoder allocation for both
    // ASCII and multi-byte strings that are far beyond the raw import bound.
    await expect(admitAgentProcedureWorkspacePolicyV2('x'.repeat(MAX_AGENT_PROCEDURE_V2_JSON_BYTES * 8))).resolves.toEqual({ status: 'rejected', code: 'invalid-json' });
    await expect(admitAgentProcedureWorkspacePolicyV2('🖼️'.repeat(MAX_AGENT_PROCEDURE_V2_JSON_BYTES))).resolves.toEqual({ status: 'rejected', code: 'invalid-json' });
  });

  it('keeps V1 policy separately importable and behaviorally available', async () => {
    const v1 = { version: 'agent-procedure-v1', title: 'Reviewed procedure', steps: [{ id: 'status', title: 'Step status', tool: 'gimpshop.get_status', args: {} }] };
    await expect(admitAgentProcedureWorkspacePolicyV1(v1)).resolves.toMatchObject({ status: 'admitted', audit: { mutationCount: 0 } });
  });

  it('keeps the audit exact when Array.prototype has an inherited numeric setter', async () => {
    const procedure = plan([
      step('status', 'gimpshop.get_status', {}),
      step('inspect', 'gimpshop.inspect_image', { scope: 'document', metrics: ['contrast'] }),
      step('hide', 'gimpshop.set_layer_properties', { visible: false }, true),
    ]);
    const original = Object.getOwnPropertyDescriptor(Array.prototype, '0');
    let setterCalls = 0;
    Object.defineProperty(Array.prototype, '0', {
      configurable: true,
      set() { setterCalls += 1; },
    });
    let result: Awaited<ReturnType<typeof admitAgentProcedureWorkspacePolicyV2>>;
    let callsDuringAdmission: number;
    try {
      result = await admitAgentProcedureWorkspacePolicyV2(procedure);
      callsDuringAdmission = setterCalls;
    } finally {
      if (original) Object.defineProperty(Array.prototype, '0', original);
      else delete (Array.prototype as unknown as Record<string, unknown>)['0'];
    }
    expect(callsDuringAdmission!).toBe(0);
    if (result!.status === 'rejected') throw new Error(`Expected admission, received ${result!.code}.`);
    expect(result!).toMatchObject({
        status: 'admitted',
        audit: {
          mutationCount: 1,
          steps: [
            { tool: 'gimpshop.get_status', target: { kind: 'none' }, canonicalArgsJson: '{}' },
            { tool: 'gimpshop.inspect_image', target: { kind: 'none' }, canonicalArgsJson: '{"metrics":["contrast"],"scope":"document"}' },
            { tool: 'gimpshop.set_layer_properties', target: { kind: 'layer-role', targetRole: 'base' }, canonicalArgsJson: '{"visible":false}' },
          ],
        },
      });
  });
});
