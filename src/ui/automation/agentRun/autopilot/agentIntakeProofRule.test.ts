import { describe, expect, it } from 'vitest';

import {
  AGENT_INTAKE_DEFAULT_PACE_V1,
  agentIntakeEntryV1,
  agentIntakePlanArmedV1,
  deriveAgentIntakeProofRuleV1,
  type AgentIntakeProofRuleInputV1,
} from './agentIntakeProofRule';

const NOTHING_BESIDE_THE_PROMPT: AgentIntakeProofRuleInputV1 = Object.freeze({
  pace: 'dont-stop',
  procedure: false,
  region: false,
});

describe('the one intake derives one rung (ADR 0088, OAS M4 decision 9)', () => {
  it('answers each of the four rungs from what was supplied beside the prompt', () => {
    // A sentence and nothing else.
    expect(deriveAgentIntakeProofRuleV1(NOTHING_BESIDE_THE_PROMPT)).toBe('task');
    // The pace moved off "don't stop" — to either reviewed position.
    expect(
      deriveAgentIntakeProofRuleV1({ ...NOTHING_BESIDE_THE_PROMPT, pace: 'review' }),
    ).toBe('each-mutation');
    expect(
      deriveAgentIntakeProofRuleV1({ ...NOTHING_BESIDE_THE_PROMPT, pace: 'plan' }),
    ).toBe('each-mutation');
    // A region was marked at intake.
    expect(
      deriveAgentIntakeProofRuleV1({ ...NOTHING_BESIDE_THE_PROMPT, region: true }),
    ).toBe('marked-region');
    // A step list was admitted at intake.
    expect(
      deriveAgentIntakeProofRuleV1({ ...NOTHING_BESIDE_THE_PROMPT, procedure: true }),
    ).toBe('checked-local');
  });

  it('is total and closed: every one of the twelve intake states has exactly one rung', () => {
    const answers = new Set<string>();
    for (const procedure of [false, true])
      for (const region of [false, true])
        for (const pace of ['dont-stop', 'plan', 'review'] as const)
          answers.add(deriveAgentIntakeProofRuleV1({ pace, procedure, region }));
    // Four rungs, all of them reachable, and nothing outside the closed set.
    expect([...answers].sort()).toEqual([
      'checked-local',
      'each-mutation',
      'marked-region',
      'task',
    ]);
  });

  it('orders the narrowest witness first, so a broader rung never shadows a narrower one', () => {
    /*
     * The precedence is the part a later edit can silently get wrong: a run
     * whose person supplied BOTH a step list and a slower pace must declare
     * `checked-local`, because the step list carries a one-use activation
     * minted on an exact local preview and the pace carries nothing. Each case
     * below sets a broader input alongside a narrower one and pins the
     * narrower answer.
     */
    expect(
      deriveAgentIntakeProofRuleV1({ pace: 'review', procedure: true, region: false }),
    ).toBe('checked-local');
    expect(
      deriveAgentIntakeProofRuleV1({ pace: 'dont-stop', procedure: true, region: true }),
    ).toBe('checked-local');
    expect(
      deriveAgentIntakeProofRuleV1({ pace: 'review', procedure: false, region: true }),
    ).toBe('marked-region');
    expect(
      deriveAgentIntakeProofRuleV1({ pace: 'review', procedure: true, region: true }),
    ).toBe('checked-local');
  });

  it('defaults the pace to "don’t stop", so an untouched intake is a task run', () => {
    expect(AGENT_INTAKE_DEFAULT_PACE_V1).toBe('dont-stop');
    expect(
      deriveAgentIntakeProofRuleV1({
        ...NOTHING_BESIDE_THE_PROMPT,
        pace: AGENT_INTAKE_DEFAULT_PACE_V1,
      }),
    ).toBe('task');
  });
  it('sends each-mutation to the reviewed run and every other rung to the one minting site', () => {
    /*
     * Root's decision 16. The one intake seat has two entries, not four: the
     * reviewed tempo is unamended under `each-mutation`, and the other three
     * rungs are one gesture that mints through the single site with the rule
     * the derivation answered. A rung added to the union without a decision
     * here fails to compile rather than silently taking the task entry.
     */
    for (const route of ['local', 'model'] as const) {
      expect(agentIntakeEntryV1('each-mutation', route)).toBe('reviewed-run');
      expect(agentIntakeEntryV1('marked-region', route)).toBe('autopilot-task');
      expect(agentIntakeEntryV1('checked-local', route)).toBe('autopilot-task');
    }
    expect(agentIntakeEntryV1('task', 'model')).toBe('autopilot-task');
  });

  /*
   * OAS M6 (root's decision 18). "Don't stop" is one position with two
   * routes: with a configured model it is the task rung (a new editable copy,
   * ADR 0087); on the PROVEN keyless seat it is today's Instant (ADR 0070: up
   * to four supported local edits on the open document behind a Library
   * restore point). `instant` is derived here from the pace and the route and
   * chosen nowhere else — the apply-edits radio is gone.
   */
  it('derives Instant from "don’t stop" on the local route, and only there', () => {
    expect(agentIntakeEntryV1('task', 'local')).toBe('instant-run');
    // A slower pace on the same seat is the reviewed run, never Instant.
    expect(agentIntakeEntryV1('each-mutation', 'local')).toBe('reviewed-run');
    // A marked region or a step list on the local route still mints through
    // the one site: the window's four-edit relief is the task rung's alone.
    expect(agentIntakeEntryV1('marked-region', 'local')).toBe('autopilot-task');
    expect(agentIntakeEntryV1('checked-local', 'local')).toBe('autopilot-task');
  });

  it('arms Plan Mode from the pace alone (ADR 0013 as a position, not a checkbox)', () => {
    expect(agentIntakePlanArmedV1('plan')).toBe(true);
    expect(agentIntakePlanArmedV1('review')).toBe(false);
    expect(agentIntakePlanArmedV1('dont-stop')).toBe(false);
  });

});
