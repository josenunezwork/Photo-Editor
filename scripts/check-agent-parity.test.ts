import { describe, expect, it } from 'vitest';

import {
  type AgentParityInputs,
  collectAgentParityViolations,
  summarizeAgentParityTiers,
} from './check-agent-parity';

/**
 * A minimal clean world: two commands, one reachable and tiered `agent-run`, one
 * local and tiered `reviewed-local`, over a single one-member registry. Every
 * case below is this fixture with exactly one thing broken, so a failure names
 * the rule rather than the fixture.
 */
function cleanInputs(): AgentParityInputs {
  return {
    pinnedIds: ['editor.demo.reachable', 'editor.demo.local'],
    decisions: {
      'editor.demo.reachable': { tier: 'agent-run', rationale: 'Scalar effect op demo-op.' },
      'editor.demo.local': { tier: 'reviewed-local', rationale: 'Local instrument with no typed verb.' },
    },
    reachability: {
      'editor.demo.reachable': { surface: 'manage-effect', op: 'demo-op' },
    },
    excused: {},
    registries: [{ surface: 'manage-effect', registry: 'DEMO_OPS_V1', members: ['demo-op'] }],
  };
}

function rulesFired(inputs: AgentParityInputs): string[] {
  return collectAgentParityViolations(inputs).map((violation) => violation.rule).sort();
}

describe('collectAgentParityViolations', () => {
  it('reports nothing on a clean fixture', () => {
    expect(collectAgentParityViolations(cleanInputs())).toEqual([]);
  });

  it('R1 fires on a pinned id with no decision', () => {
    const inputs = cleanInputs();
    const decisions = { ...inputs.decisions };
    delete (decisions as Record<string, unknown>)['editor.demo.local'];
    expect(rulesFired({ ...inputs, decisions })).toEqual(['R1 undecided id']);
  });

  it('R1 fires on a decision for an id that is not in the pin', () => {
    const inputs = cleanInputs();
    const decisions = { ...inputs.decisions, 'editor.demo.deleted': { tier: 'manual-only', rationale: 'Gone.' } };
    expect(rulesFired({ ...inputs, decisions })).toEqual(['R1 orphan decision']);
  });

  it('R1 fires on a tier outside the closed union and on a blank rationale', () => {
    const inputs = cleanInputs();
    const decisions = {
      ...inputs.decisions,
      'editor.demo.local': { tier: 'agent_run', rationale: '   ' },
    };
    expect(rulesFired({ ...inputs, decisions })).toEqual(['R1 blank rationale', 'R1 unparseable tier']);
  });

  it('R2 fires on an agent-run tier with no reachability row', () => {
    const inputs = cleanInputs();
    const decisions = { ...inputs.decisions, 'editor.demo.local': { tier: 'agent-run', rationale: 'Claims exposure.' } };
    expect(rulesFired({ ...inputs, decisions })).toEqual(['R2 unreachable agent-run']);
  });

  it('R3 fires on a reachable id tiered below agent-run', () => {
    const inputs = cleanInputs();
    const decisions = {
      ...inputs.decisions,
      'editor.demo.reachable': { tier: 'manual-only', rationale: 'Hides a reachable command.' },
    };
    const violations = collectAgentParityViolations({ ...inputs, decisions });
    expect(violations.map((violation) => violation.rule)).toEqual(['R3 undeclared reachability']);
    expect(violations[0]?.evidence).toContain('manage-effect');
  });

  it('R3 fires on a reachability row for an id that is not in the pin', () => {
    const inputs = cleanInputs();
    const reachability = { ...inputs.reachability, 'editor.demo.ghost': { surface: 'manage-effect', op: 'demo-op' } };
    expect(rulesFired({ ...inputs, reachability })).toEqual(['R3 orphan reachability']);
  });

  it('R4 fires when a registry member is neither claimed nor excused', () => {
    const inputs = cleanInputs();
    const registries = [{ surface: 'manage-effect', registry: 'DEMO_OPS_V1', members: ['demo-op', 'unclaimed-op'] }];
    const violations = collectAgentParityViolations({ ...inputs, registries });
    expect(violations.map((violation) => violation.rule)).toEqual(['R4 unclaimed registry member']);
    expect(violations[0]?.subject).toBe('manage-effect:unclaimed-op');
  });

  it('R4 accepts an excused member and rejects a blank excuse', () => {
    const inputs = cleanInputs();
    const registries = [{ surface: 'manage-effect', registry: 'DEMO_OPS_V1', members: ['demo-op', 'unclaimed-op'] }];
    expect(collectAgentParityViolations({
      ...inputs,
      registries,
      excused: { 'manage-effect:unclaimed-op': 'No menu command exposes it.' },
    })).toEqual([]);
    expect(rulesFired({ ...inputs, registries, excused: { 'manage-effect:unclaimed-op': '  ' } }))
      .toEqual(['R4 unclaimed registry member']);
  });

  it('R4 fires on an excuse that is stale in either direction', () => {
    const inputs = cleanInputs();
    expect(rulesFired({ ...inputs, excused: { 'manage-effect:demo-op': 'Already claimed.' } })).toEqual(['R4 stale excuse']);
    expect(rulesFired({ ...inputs, excused: { 'manage-effect:not-a-member': 'Not in any registry.' } })).toEqual(['R4 stale excuse']);
  });

  it('R4 fires when a claim names an op the surface does not expose', () => {
    const inputs = cleanInputs();
    const reachability = { 'editor.demo.reachable': { surface: 'manage-effect', op: 'ghost-op' } };
    expect(rulesFired({ ...inputs, reachability }).filter((rule) => rule.startsWith('R4')))
      .toEqual(['R4 unclaimed registry member', 'R4 unknown claim']);
  });

  it('ignores inherited keys when deciding whether a command is covered', () => {
    const inputs = cleanInputs();
    const decisions = Object.create({ 'editor.demo.local': { tier: 'agent-run', rationale: 'Inherited.' } }) as Record<string, { tier: string; rationale: string }>;
    decisions['editor.demo.reachable'] = { tier: 'agent-run', rationale: 'Scalar effect op demo-op.' };
    expect(rulesFired({ ...inputs, decisions })).toEqual(['R1 undecided id']);
  });
});

describe('summarizeAgentParityTiers', () => {
  it('counts each closed-union tier and ignores unparseable ones', () => {
    expect(summarizeAgentParityTiers({
      a: { tier: 'agent-run', rationale: 'x' },
      b: { tier: 'reviewed-local', rationale: 'x' },
      c: { tier: 'manual-only', rationale: 'x' },
      d: { tier: 'manual-only', rationale: 'x' },
      e: { tier: 'not-a-tier', rationale: 'x' },
    })).toEqual({ 'agent-run': 1, 'reviewed-local': 1, 'manual-only': 2 });
  });
});
