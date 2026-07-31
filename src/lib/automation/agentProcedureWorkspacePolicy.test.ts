import { describe, expect, it } from 'vitest';
import { digestAgentProcedureV1, parseAgentProcedureV1 } from './agentProcedure';
import { admitAgentProcedureWorkspacePolicyV1, type AgentProcedureWorkspaceAuditStepV1 } from './agentProcedureWorkspacePolicy';

const step = (id: string, tool: string, args: Record<string, unknown>, target?: 'active-layer') => ({
  id,
  title: `Step ${id}`,
  tool,
  ...(target ? { target } : {}),
  args,
});
const plan = (steps: unknown[]) => ({ version: 'agent-procedure-v1', title: 'Reviewed procedure', steps });
const mutation = (id: string) => step(id, 'gimpshop.manage_selection', { operation: 'clear' });

describe('reviewed procedure workspace admission policy', () => {
  it('admits an immutable exact local audit with canonical arguments and active-layer rebinding semantics', async () => {
    const input = plan([
      step('status', 'gimpshop.get_status', {}),
      step('hide', 'gimpshop.set_layer_properties', { visible: false }, 'active-layer'),
    ]);
    const parsed = parseAgentProcedureV1(input);
    expect(parsed).not.toBeNull();
    const expectedDigest = await digestAgentProcedureV1(parsed!);

    const result = await admitAgentProcedureWorkspacePolicyV1(JSON.stringify(input), expectedDigest);
    expect(result).toMatchObject({
      status: 'admitted',
      procedure: parsed,
      audit: {
        title: 'Reviewed procedure', digest: expectedDigest, mutationCount: 1, mutationBudget: 4,
        providerContacted: false, durability: 'in-tab-only',
        steps: [
          { number: 1, id: 'status', tool: 'gimpshop.get_status', canonicalArgsJson: '{}', sideEffect: 'read', target: { kind: 'none', semantics: 'no-layer-target' } },
          { number: 2, id: 'hide', tool: 'gimpshop.set_layer_properties', canonicalArgsJson: '{"visible":false}', sideEffect: 'mutation', target: { kind: 'active-layer', semantics: 'rebound-at-execution' } },
        ],
      },
    });
    if (result.status !== 'admitted') throw new Error('Expected procedure to be admitted.');
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.audit)).toBe(true);
    expect(Object.isFrozen(result.audit.steps)).toBe(true);
    expect(Object.isFrozen(result.audit.steps[1]!.target)).toBe(true);
    expect(Object.isFrozen(result.procedure)).toBe(true);
    expect(Object.isFrozen(result.procedure.steps)).toBe(true);
    expect(Object.isFrozen(result.procedure.steps[1]!.args)).toBe(true);
    expect(result.procedure).toEqual(parsed);
    expect(() => { (result.audit.steps as AgentProcedureWorkspaceAuditStepV1[]).push(result.audit.steps[0]!); }).toThrow();
  });

  it('has a deterministic digest and rejects an incorrect claimed digest', async () => {
    const input = plan([step('status', 'gimpshop.get_status', {})]);
    const first = await admitAgentProcedureWorkspacePolicyV1(input);
    const second = await admitAgentProcedureWorkspacePolicyV1(JSON.parse(JSON.stringify(input)));
    expect(first).toMatchObject({ status: 'admitted' });
    expect(second).toMatchObject({ status: 'admitted' });
    if (first.status !== 'admitted' || second.status !== 'admitted') throw new Error('Expected procedures to be admitted.');
    expect(first.audit.digest).toBe(second.audit.digest);
    await expect(admitAgentProcedureWorkspacePolicyV1(input, '0'.repeat(64))).resolves.toEqual({ status: 'rejected', code: 'digest-mismatch' });
    await expect(admitAgentProcedureWorkspacePolicyV1(input, 'not-a-digest')).resolves.toEqual({ status: 'rejected', code: 'invalid-expected-digest' });
  });

  it('audits document targeting and fresh active-layer rebinding without importing a layer handle', async () => {
    const documentTarget = plan([
      step('adjustment', 'gimpshop.add_adjustment', { action: 'add', target: 'document', op: 'exposure', params: { exposure: 1 } }),
      step('effect', 'gimpshop.manage_effect', { action: 'add', target: 'document', op: 'exposure' }),
    ]);
    const activeRebound = plan([
      step('adjustment', 'gimpshop.add_adjustment', { action: 'add', target: 'layer', op: 'exposure', params: { exposure: 1 } }, 'active-layer'),
      step('effect', 'gimpshop.manage_effect', { action: 'add', target: 'layer', op: 'exposure' }, 'active-layer'),
    ]);
    const documentResult = await admitAgentProcedureWorkspacePolicyV1(documentTarget);
    const reboundResult = await admitAgentProcedureWorkspacePolicyV1(activeRebound);
    expect(documentResult).toMatchObject({
      status: 'admitted',
      audit: { steps: [
        { canonicalArgsJson: '{"action":"add","op":"exposure","params":{"exposure":1},"target":"document"}', target: { kind: 'none', semantics: 'no-layer-target' } },
        { canonicalArgsJson: '{"action":"add","op":"exposure","target":"document"}', target: { kind: 'none', semantics: 'no-layer-target' } },
      ] },
    });
    expect(reboundResult).toMatchObject({
      status: 'admitted',
      audit: { steps: [
        { canonicalArgsJson: '{"action":"add","op":"exposure","params":{"exposure":1},"target":"layer"}', target: { kind: 'active-layer', semantics: 'rebound-at-execution' } },
        { canonicalArgsJson: '{"action":"add","op":"exposure","target":"layer"}', target: { kind: 'active-layer', semantics: 'rebound-at-execution' } },
      ] },
    });
    for(const input of [
      plan([step('adjustment', 'gimpshop.add_adjustment', { action: 'add', target: 'layer', layer: 'layer-99', op: 'exposure', params: { exposure: 1 } })]),
      plan([step('effect', 'gimpshop.manage_effect', { action: 'add', target: 'layer', layer: 'layer-99', op: 'exposure' })]),
    ]) {
      await expect(admitAgentProcedureWorkspacePolicyV1(input)).resolves.toEqual({ status: 'rejected', code: 'invalid-procedure' });
    }
  });

  it('admits exactly four mutations and rejects a fifth before any execution authority exists', async () => {
    await expect(admitAgentProcedureWorkspacePolicyV1(plan([mutation('one'), mutation('two'), mutation('three'), mutation('four')]))).resolves.toMatchObject({ status: 'admitted', audit: { mutationCount: 4, mutationBudget: 4 } });
    await expect(admitAgentProcedureWorkspacePolicyV1(plan([mutation('one'), mutation('two'), mutation('three'), mutation('four'), mutation('five')]))).resolves.toEqual({ status: 'rejected', code: 'mutation-budget-exceeded' });
  });

  it.each(['content-aware-fill', 'extract-palette', 'match-color-to-below'])('rejects unsafe apply_recipe action %s', async (action) => {
    await expect(admitAgentProcedureWorkspacePolicyV1(plan([
      step('unsafe', 'gimpshop.apply_recipe', { steps: [{ type: 'apply-photo-action', action }] }),
    ]))).resolves.toEqual({ status: 'rejected', code: 'invalid-procedure' });
  });

  it('returns precise parse failures for malformed JSON and unsafe procedure-shaped data', async () => {
    await expect(admitAgentProcedureWorkspacePolicyV1('{not json')).resolves.toEqual({ status: 'rejected', code: 'invalid-json' });
    await expect(admitAgentProcedureWorkspacePolicyV1(plan([step('unsafe', 'gimpshop.get_status', { filePath: 'nope' })]))).resolves.toEqual({ status: 'rejected', code: 'invalid-procedure' });
  });
});
