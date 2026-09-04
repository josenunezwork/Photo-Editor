import { describe, expect, it } from 'vitest';

import {
  AGENT_PLAN_PRESET_IDS_V1,
  type AgentPlanPresetIdV1,
} from '@/lib/automation/agent/plan/agentPlanPresets';
import { AI_TREATMENT_PORTABLE_LOOK_IDS } from '@/lib/automation/project/aiTreatmentPlan';
import type { AgentLocalPlannerTurnV1 } from '@/lib/automation/agent/local/agentLocalPlanner';

import {
  AGENT_FAN_ELIGIBLE_REFUSAL_CODES_V1,
  AGENT_FAN_GOAL_ROWS_V1,
  AGENT_FAN_MAX_CANDIDATES_V1,
  AGENT_FAN_PORTABLE_LOOK_IDS_V1,
  agentFanCandidatesForGoalV1,
  agentFanCatalogMatchesV1,
  agentFanGoalDigestV1,
  agentFanGoalTokensV1,
  agentFanShippableCandidatesForGoalV1,
  deriveAgentFanRefusalPresentationV1,
  isFanShippableCandidateV1,
  resolveAgentFanCandidateV1,
  type AgentFanPortableLookIdV1,
  type AgentFanPresetIdV1,
} from './agentFanCandidates';

function refusalTurn(
  reasonCode: AgentLocalPlannerTurnV1 extends infer _ ? string : never,
): AgentLocalPlannerTurnV1 {
  return Object.freeze({
    kind: 'refusal',
    reasonCode,
    copy: 'closed refusal copy',
  }) as AgentLocalPlannerTurnV1;
}

const SOURCE = {
  goal: 'Make it pop somehow.',
  documentId: 'doc-1',
  revision: 4,
  activeLayerId: 'layer-1',
  runId: 'run-1',
} as const;

describe('the declared portable-Look union', () => {
  it('is exactly the audited catalog, in catalog order, at length 24', () => {
    expect(AGENT_FAN_PORTABLE_LOOK_IDS_V1).toHaveLength(24);
    expect(AI_TREATMENT_PORTABLE_LOOK_IDS).toHaveLength(24);
    // Set equality: neither table may gain, lose, or rename an id alone.
    expect(new Set(AGENT_FAN_PORTABLE_LOOK_IDS_V1)).toEqual(
      new Set(AI_TREATMENT_PORTABLE_LOOK_IDS),
    );
    expect([...AGENT_FAN_PORTABLE_LOOK_IDS_V1]).toEqual([...AI_TREATMENT_PORTABLE_LOOK_IDS]);
    expect(agentFanCatalogMatchesV1()).toBe(true);
  });

  it('is CLOSED at compile time: a non-catalog look id is a type error', () => {
    // @ts-expect-error -- 'not-a-shipped-look' is outside the declared union.
    const rejected: AgentFanPortableLookIdV1 = 'not-a-shipped-look';
    expect(rejected).toBe('not-a-shipped-look');
    // @ts-expect-error -- and so is the namespaced form of the same id.
    const namespaced: AgentFanPresetIdV1 = 'look:not-a-shipped-look';
    expect(namespaced).toBe('look:not-a-shipped-look');
    // The `plan:` half stays closed against the 23-member preset union too.
    // @ts-expect-error -- 'plan:no-such-preset' is not an AgentPlanPresetIdV1.
    const plan: AgentFanPresetIdV1 = 'plan:no-such-preset';
    expect(plan).toBe('plan:no-such-preset');
  });

  it('covers the 23 shipped plan preset ids without adding a 24th', () => {
    expect(AGENT_PLAN_PRESET_IDS_V1).toHaveLength(23);
    const planned = new Set<AgentPlanPresetIdV1>();
    for (const row of AGENT_FAN_GOAL_ROWS_V1)
      for (const candidate of row.candidates)
        if (candidate.startsWith('plan:'))
          planned.add(candidate.slice('plan:'.length) as AgentPlanPresetIdV1);
    for (const id of planned) expect(AGENT_PLAN_PRESET_IDS_V1).toContain(id);
  });
});

describe('the versioned goal-word table', () => {
  it('holds eight rows whose ids all resolve in their own namespace', () => {
    expect(AGENT_FAN_GOAL_ROWS_V1).toHaveLength(8);
    for (const row of AGENT_FAN_GOAL_ROWS_V1) {
      expect(row.candidates).toHaveLength(4);
      expect(new Set(row.candidates).size).toBe(4);
      for (const candidate of row.candidates) {
        if (candidate.startsWith('look:'))
          expect(AGENT_FAN_PORTABLE_LOOK_IDS_V1).toContain(candidate.slice('look:'.length));
        else
          expect(AGENT_PLAN_PRESET_IDS_V1).toContain(candidate.slice('plan:'.length));
      }
    }
  });

  it('tokenizes case-folded Unicode words exactly, with no stemming', () => {
    expect(agentFanGoalTokensV1('Make it POP, somehow.')).toEqual(['make', 'it', 'pop', 'somehow']);
    // `warmth` is not `warm`; nothing here stems.
    expect(agentFanShippableCandidatesForGoalV1('add some warmth')).toEqual([]);
    expect(agentFanShippableCandidatesForGoalV1('add some warm light')).not.toEqual([]);
  });

  it('derives every printed row in order, deduplicated and capped at four', () => {
    const rows: readonly (readonly [string, readonly AgentFanPresetIdV1[]])[] = [
      ['Make it pop somehow.', ['look:clarity-pop', 'plan:clarity-boost', 'plan:contrast-punchy', 'look:vivid']],
      ['make it warmer', ['plan:warm-subtle', 'look:warm-sunset', 'look:portra-soft', 'look:vintage']],
      ['a cinematic grade', ['plan:cool-subtle', 'look:cool-cinema', 'look:teal-orange', 'look:cyanotype']],
      ['something moody', ['look:dramatic', 'look:matte-fade', 'look:portra-soft', 'look:bw-film']],
      ['make it dreamy', ['plan:soften-subtle', 'look:dreamy-glow', 'look:portra-soft', 'look:matte-fade']],
      ['give it a retro feel', ['look:vintage', 'look:vintage-sepia', 'look:lomo', 'look:retro-dither']],
      ['make the colours bold', ['look:vivid', 'plan:saturate-subtle', 'look:clarity-pop', 'look:teal-orange']],
      ['surprise me', ['look:cross-process', 'look:cool-cinema', 'look:matte-fade', 'look:vivid']],
    ];
    for (const [goal, expected] of rows)
      expect(agentFanCandidatesForGoalV1(goal), goal).toEqual(expected);
  });

  it('orders matched rows by earliest matching token, then by table order', () => {
    // `moody` at token 4 beats nothing; `warm` at token 2 wins the window.
    expect(agentFanCandidatesForGoalV1('make it warm and moody')).toEqual([
      'plan:warm-subtle', 'look:warm-sunset', 'look:portra-soft', 'look:vintage',
    ]);
    // Reverse the two words and the other row wins — the offset decides.
    expect(agentFanCandidatesForGoalV1('make it moody and warm')).toEqual([
      'look:dramatic', 'look:matte-fade', 'look:portra-soft', 'look:bw-film',
    ]);
    // A tie at the SAME token index resolves by table order: `vintage` is in
    // rows 6 and — via no other row — nowhere else, so pair two rows whose
    // words both land at index 0.
    expect(agentFanCandidatesForGoalV1('pop')).toEqual(
      agentFanCandidatesForGoalV1('pop punch'),
    );
  });

  it('caps at four at every size, with no size-dependent branch', () => {
    const wide = agentFanCandidatesForGoalV1(
      'pop warm cool film soft vintage bold surprise',
    );
    expect(wide).toHaveLength(AGENT_FAN_MAX_CANDIDATES_V1);
    expect(wide).toEqual(['look:clarity-pop', 'plan:clarity-boost', 'plan:contrast-punchy', 'look:vivid']);
  });

  it('is honestly empty for an unmatched goal', () => {
    expect(agentFanCandidatesForGoalV1('rotate the canvas ninety degrees')).toEqual([]);
    expect(agentFanShippableCandidatesForGoalV1('')).toEqual([]);
    expect(agentFanShippableCandidatesForGoalV1('   ')).toEqual([]);
  });
});

describe('the shipped look-only filter', () => {
  it('admits look ids and refuses the whole plan namespace', () => {
    expect(isFanShippableCandidateV1('look:vivid')).toBe(true);
    expect(isFanShippableCandidateV1('plan:warm-subtle')).toBe(false);
  });

  it('shows two to four candidates for every matched row', () => {
    const shipped: readonly (readonly [string, readonly string[]])[] = [
      ['Make it pop somehow.', ['look:clarity-pop', 'look:vivid']],
      ['make it warmer', ['look:warm-sunset', 'look:portra-soft', 'look:vintage']],
      ['a cinematic grade', ['look:cool-cinema', 'look:teal-orange', 'look:cyanotype']],
      ['something moody', ['look:dramatic', 'look:matte-fade', 'look:portra-soft', 'look:bw-film']],
      ['make it dreamy', ['look:dreamy-glow', 'look:portra-soft', 'look:matte-fade']],
      ['give it a retro feel', ['look:vintage', 'look:vintage-sepia', 'look:lomo', 'look:retro-dither']],
      ['make the colours bold', ['look:vivid', 'look:clarity-pop', 'look:teal-orange']],
      ['surprise me', ['look:cross-process', 'look:cool-cinema', 'look:matte-fade', 'look:vivid']],
    ];
    for (const [goal, expected] of shipped) {
      const candidates = agentFanShippableCandidatesForGoalV1(goal);
      expect(candidates, goal).toEqual(expected);
      expect(candidates.length, goal).toBeGreaterThanOrEqual(2);
      expect(candidates.length, goal).toBeLessThanOrEqual(4);
    }
  });
});

describe('resolution', () => {
  it('resolves every shipped look id to its audited snapshot and canonical digest', () => {
    for (const id of AGENT_FAN_PORTABLE_LOOK_IDS_V1) {
      const resolved = resolveAgentFanCandidateV1(`look:${id}`);
      expect(resolved, id).not.toBeNull();
      expect(resolved!.source).toBe('look');
      expect(resolved!.snapshot.id).toBe(id);
      expect(resolved!.label).toBe(resolved!.snapshot.label);
      expect(resolved!.previewDigest.length).toBeGreaterThan(0);
      // Preview and commit must resolve the SAME string, every time.
      expect(resolveAgentFanCandidateV1(`look:${id}`)!.previewDigest).toBe(resolved!.previewDigest);
    }
  });

  it('refuses unknown and cross-namespace IDs without fallback', () => {
    expect(resolveAgentFanCandidateV1('look:not-a-shipped-look')).toBeNull();
    expect(resolveAgentFanCandidateV1('plan:clarity-boost')).toBeNull();
    expect(resolveAgentFanCandidateV1('clarity-pop')).toBeNull();
    expect(resolveAgentFanCandidateV1('')).toBeNull();
    expect(resolveAgentFanCandidateV1('look:')).toBeNull();
    expect(resolveAgentFanCandidateV1('LOOK:vivid')).toBeNull();
  });
});

describe('the refusal presentation wrapper', () => {
  it('wraps the two eligible reasons and nests the EXACT refusal object', () => {
    for (const reasonCode of AGENT_FAN_ELIGIBLE_REFUSAL_CODES_V1) {
      const turn = refusalTurn(reasonCode);
      const presentation = deriveAgentFanRefusalPresentationV1({
        ...SOURCE, runSource: 'local-planner', turn,
      });
      expect(presentation, reasonCode).not.toBeNull();
      // Object identity, not a copy: ADR 0024's byte-identical refusal and the
      // planner's own deep-equality pins both depend on it.
      expect(presentation!.refusal).toBe(turn);
      expect(presentation!.executionAuthority).toBe('none');
      expect(presentation!.fanCandidates).toEqual(['look:clarity-pop', 'look:vivid']);
      expect(presentation!.source.goalDigest).toBe(agentFanGoalDigestV1(SOURCE.goal));
    }
  });

  it('refuses every ineligible reason code', () => {
    for (const reasonCode of [
      'goal-ambiguous', 'goal-unsafe-for-local-planner', 'goal-negated-constraint',
      'goal-clause-ambiguous', 'goal-too-many-steps', 'plan-declined',
      'plan-approval-missing', 'observation-unavailable', 'capability-unavailable',
      'budget-exhausted',
    ])
      expect(
        deriveAgentFanRefusalPresentationV1({
          ...SOURCE, runSource: 'local-planner', turn: refusalTurn(reasonCode),
        }),
        reasonCode,
      ).toBeNull();
  });

  it('refuses every provider seat and every non-refusal turn', () => {
    for (const runSource of ['gemini', 'gemini-browser', 'openai-browser'] as const)
      expect(
        deriveAgentFanRefusalPresentationV1({
          ...SOURCE, runSource, turn: refusalTurn('goal-unmatched'),
        }),
        runSource,
      ).toBeNull();
    expect(
      deriveAgentFanRefusalPresentationV1({
        ...SOURCE,
        runSource: 'local-planner',
        turn: { kind: 'turn' } as unknown as AgentLocalPlannerTurnV1,
      }),
    ).toBeNull();
  });

  it('carries an honest empty array rather than a popular-Looks fallback', () => {
    const presentation = deriveAgentFanRefusalPresentationV1({
      ...SOURCE,
      goal: 'rotate the canvas ninety degrees',
      runSource: 'local-planner',
      turn: refusalTurn('no-safe-action'),
    });
    expect(presentation).not.toBeNull();
    expect(presentation!.fanCandidates).toEqual([]);
  });

  it('refuses a source witness it cannot state exactly', () => {
    const turn = refusalTurn('goal-unmatched');
    expect(deriveAgentFanRefusalPresentationV1({
      ...SOURCE, documentId: '', runSource: 'local-planner', turn,
    })).toBeNull();
    expect(deriveAgentFanRefusalPresentationV1({
      ...SOURCE, activeLayerId: '', runSource: 'local-planner', turn,
    })).toBeNull();
    expect(deriveAgentFanRefusalPresentationV1({
      ...SOURCE, revision: Number.NaN, runSource: 'local-planner', turn,
    })).toBeNull();
  });

  it('never carries provider or execution vocabulary', () => {
    const presentation = deriveAgentFanRefusalPresentationV1({
      ...SOURCE, runSource: 'local-planner', turn: refusalTurn('goal-unmatched'),
    });
    const serialized = JSON.stringify(presentation);
    expect(serialized).toContain('"executionAuthority":"none"');
    expect(serialized).not.toMatch(/proposal|tool-call|envelope|provider/iu);
  });
});
