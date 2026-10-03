import { describe, expect, it } from 'vitest';

import { PINNED_EDITOR_COMMANDS } from '@/lib/automation/recipe/editorCommandCatalogPin';
import { AI_TREATMENT_PORTABLE_LOOK_IDS } from '@/lib/automation/project/aiTreatmentPlan';
import {
  AGENT_COMMAND_PARITY_DECISIONS_V1,
  AGENT_COMMAND_PARITY_TIERS_V1,
  AGENT_COMMAND_REACHABILITY_V1,
  AGENT_OPS_WITHOUT_MENU_COMMANDS_V1,
  AGENT_PARITY_REGISTRY_CLOSURE_V1,
  agentCommandParityDecisionV1,
  agentCommandReachabilityV1,
  isAgentReachableCommandV1,
  parseAgentCommandParityTierV1,
} from './agentCommandParityDecisions';

const OWN = Object.prototype.hasOwnProperty;
const pinnedIds = PINNED_EDITOR_COMMANDS.map((command) => command.id);
const decisionIds = Object.keys(AGENT_COMMAND_PARITY_DECISIONS_V1);

/**
 * Deliberately no assertion on the size of the pin: it grows every round, and a
 * hardcoded 407 would be a merge-conflict generator. Every test here asserts a
 * relationship instead.
 */
describe('agent command parity decisions', () => {
  it('covers the pin in both directions', () => {
    expect([...decisionIds].sort()).toEqual([...pinnedIds].sort());
  });

  it('decides every pinned id with a parseable tier and a real rationale', () => {
    const undecided: string[] = [];
    const unparseable: string[] = [];
    const blank: string[] = [];
    for (const id of pinnedIds) {
      const decision = agentCommandParityDecisionV1(id);
      if (decision === null) {
        undecided.push(id);
        continue;
      }
      if (parseAgentCommandParityTierV1(decision.tier) === null) unparseable.push(id);
      if (decision.rationale.trim().length === 0) blank.push(id);
    }
    expect({ undecided, unparseable, blank }).toEqual({ undecided: [], unparseable: [], blank: [] });
  });

  it('freezes the exported tables', () => {
    expect(Object.isFrozen(AGENT_COMMAND_PARITY_TIERS_V1)).toBe(true);
    expect(Object.isFrozen(AGENT_COMMAND_PARITY_DECISIONS_V1)).toBe(true);
    expect(Object.isFrozen(AGENT_COMMAND_REACHABILITY_V1)).toBe(true);
    expect(Object.isFrozen(AGENT_OPS_WITHOUT_MENU_COMMANDS_V1)).toBe(true);
    expect(Object.isFrozen(AGENT_PARITY_REGISTRY_CLOSURE_V1)).toBe(true);
  });

  it('records no reachability row for an id outside the pin', () => {
    const pinned = new Set(pinnedIds);
    expect(Object.keys(AGENT_COMMAND_REACHABILITY_V1).filter((id) => !pinned.has(id))).toEqual([]);
  });

  it('tiers every reachable id agent-run and every agent-run id reachable', () => {
    const mismatched = pinnedIds.filter((id) => {
      const tier = agentCommandParityDecisionV1(id)?.tier;
      return (tier === 'agent-run') !== isAgentReachableCommandV1(id);
    });
    expect(mismatched).toEqual([]);
  });
});

describe('parseAgentCommandParityTierV1', () => {
  it('accepts exactly the closed union', () => {
    for (const tier of AGENT_COMMAND_PARITY_TIERS_V1) expect(parseAgentCommandParityTierV1(tier)).toBe(tier);
  });

  it('rejects near-misses, empties, and non-strings rather than defaulting', () => {
    for (const value of ['agent_run', 'AGENT-RUN', 'Agent-Run', ' agent-run', '', 'unknown']) {
      expect(parseAgentCommandParityTierV1(value)).toBeNull();
    }
    for (const value of [null, undefined, 0, 1, Number.NaN, true, [], {}, Symbol('agent-run')]) {
      expect(parseAgentCommandParityTierV1(value)).toBeNull();
    }
  });

  it('rejects a prototype-polluted object instead of coercing it', () => {
    const polluted: unknown = JSON.parse('{"__proto__":{"tier":"agent-run"}}');
    expect(parseAgentCommandParityTierV1(polluted)).toBeNull();
    const stringly: unknown = Object.create({ toString: () => 'agent-run' });
    expect(parseAgentCommandParityTierV1(stringly)).toBeNull();
  });

  it('answers only for own properties of the decision table', () => {
    expect(agentCommandParityDecisionV1('toString')).toBeNull();
    expect(agentCommandParityDecisionV1('__proto__')).toBeNull();
    expect(agentCommandReachabilityV1('constructor')).toBeNull();
  });
});

/**
 * The regression case, named after the bug. `editor.filter.lens-correction` slid
 * into the provider's `manage_effect` vocabulary the moment it was registered
 * with eight scalar params and no seed, and nobody wrote that down. The tier and
 * the reachability row must move together from now on.
 */
describe('lens-correction reachability regression', () => {
  it('declares lens-correction reachable via manage-effect and tiered agent-run', () => {
    expect(agentCommandReachabilityV1('editor.filter.lens-correction')).toEqual({ surface: 'manage-effect', op: 'lens-correction' });
    expect(agentCommandParityDecisionV1('editor.filter.lens-correction')?.tier).toBe('agent-run');
  });
});

describe('portable look parity', () => {
  const portable = AI_TREATMENT_PORTABLE_LOOK_IDS.map((id) => 'editor.preset.look.' + id);

  it('marks every immutable audited portable look reachable', () => {
    for (const id of portable) {
      expect(agentCommandReachabilityV1(id)?.surface).toBe('apply-portable-look');
      expect(agentCommandParityDecisionV1(id)?.tier).toBe('agent-run');
    }
  });

  it('does not infer a portable look from a custom or invisible identifier', () => {
    expect(isAgentReachableCommandV1('editor.preset.look.custom')).toBe(false);
    expect(agentCommandParityDecisionV1('editor.preset.look.custom')).toBeNull();
  });
});

describe('registry closure', () => {
  it('claims or excuses every member of every swept registry', () => {
    const claimed = new Set(Object.values(AGENT_COMMAND_REACHABILITY_V1).map((row) => `${row.surface}:${row.op}`));
    const unresolved: string[] = [];
    for (const registry of AGENT_PARITY_REGISTRY_CLOSURE_V1) {
      for (const member of registry.members) {
        const key = `${registry.surface}:${member}`;
        const excuse = OWN.call(AGENT_OPS_WITHOUT_MENU_COMMANDS_V1, key) ? AGENT_OPS_WITHOUT_MENU_COMMANDS_V1[key] : undefined;
        if (!claimed.has(key) && (typeof excuse !== 'string' || excuse.trim().length === 0)) unresolved.push(key);
      }
    }
    expect(unresolved).toEqual([]);
  });

  it('names a real registry member in every claim on a swept surface', () => {
    const members = new Set<string>();
    for (const registry of AGENT_PARITY_REGISTRY_CLOSURE_V1) {
      for (const member of registry.members) members.add(`${registry.surface}:${member}`);
    }
    const swept = new Set(AGENT_PARITY_REGISTRY_CLOSURE_V1.map((registry) => registry.surface));
    const unknown = Object.entries(AGENT_COMMAND_REACHABILITY_V1)
      .filter(([, row]) => swept.has(row.surface) && !members.has(`${row.surface}:${row.op}`))
      .map(([id]) => id);
    expect(unknown).toEqual([]);
  });
});

describe('Ungroup parity boundary', () => {
  it('retains the typed single-group route while the generic editor command requires review input', () => {
    const id = 'editor.layer.ungroup-layer';
    expect(agentCommandReachabilityV1(id)).toEqual({ surface: 'manage-layer-stack', op: 'ungroup' });
    expect(agentCommandParityDecisionV1(id)?.tier).toBe('agent-run');
    expect(PINNED_EDITOR_COMMANDS.find((command) => command.id === id)).toMatchObject({ requiresInput: true, requiresConfirmation: false, sideEffect: 'reversible-edit' });
  });
});
