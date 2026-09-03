import { describe, expect, it } from 'vitest';

import type { AgentRunStage } from '@/ui/automation/agentRun/workspace/types';

import type { AgentOutcomeVerdictV1 } from '@/lib/automation/agent/agentOutcomeAssertion';
import {
  AGENT_RUN_BURNDOWN_PRESSURE_LABELS,
  type AgentRunBurndownPressure,
} from './agentRunBurndown';
import type { AgentRunKeyStageV1 } from './agentRunKeymap';
import {
  AGENT_RUN_NARRATION_COPY_V1,
  AGENT_RUN_NARRATION_VERSION,
  agentRunAttentionReasonV1,
  agentRunNarrationBudgetPressureFromBurndownV1,
  agentRunNarrationEventV1,
  nextAgentRunNarrationV1,
  type AgentRunAttentionReasonV1,
  type AgentRunNarrationBudgetPressureV1,
  type AgentRunNarrationContinuationV1,
  type AgentRunNarrationEventV1,
  type AgentRunNarrationInputV1,
  type AgentRunNarrationVerdictV1,
} from './agentRunNarration';

/**
 * Compile-time proof that the lib-side stage and verdict unions still mirror
 * the UI/protocol unions they deliberately restate to avoid a lib → ui import.
 * A drift on either side turns this file red at `tsc`, not at runtime.
 */
type Mutual<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const STAGES_MATCH: Mutual<AgentRunStage, AgentRunKeyStageV1> = true;
const VERDICTS_MATCH: Mutual<AgentOutcomeVerdictV1, AgentRunNarrationVerdictV1> = true;

const ALL_STAGES: readonly AgentRunKeyStageV1[] = [
  'idle',
  'preparing-preview',
  'awaiting-consent',
  'requesting',
  'executing',
  'paused',
  'finished',
  'stopped',
];

function input(overrides: Partial<AgentRunNarrationInputV1> = {}): AgentRunNarrationInputV1 {
  return { proposalPending: false, stage: 'idle', ...overrides };
}

describe('agentRunNarration contract', () => {
  it('pins its version and keeps the union/copy records in step', () => {
    expect(AGENT_RUN_NARRATION_VERSION).toBe('agent-run-narration-v1');
    expect(STAGES_MATCH).toBe(true);
    expect(VERDICTS_MATCH).toBe(true);
    expect(Object.isFrozen(AGENT_RUN_NARRATION_COPY_V1)).toBe(true);
    for (const message of Object.values(AGENT_RUN_NARRATION_COPY_V1)) {
      expect(message.length).toBeGreaterThan(0);
    }
  });

  it('gives every event a distinct local message', () => {
    const messages = Object.values(AGENT_RUN_NARRATION_COPY_V1);
    expect(new Set(messages).size).toBe(messages.length);
  });
});

describe('agentRunNarrationEventV1', () => {
  it('names one event per stage when nothing else is pending', () => {
    const expected: Readonly<Record<AgentRunKeyStageV1, AgentRunNarrationEventV1>> = {
      idle: 'stage-idle',
      'preparing-preview': 'stage-preparing-preview',
      'awaiting-consent': 'stage-awaiting-consent',
      requesting: 'stage-requesting',
      executing: 'stage-executing',
      paused: 'stage-paused',
      finished: 'stage-finished',
      stopped: 'stage-stopped',
    };
    for (const stage of ALL_STAGES) {
      expect(agentRunNarrationEventV1(input({ stage }))).toBe(expected[stage]);
    }
  });

  it('announces an arrived proposal over the current stage', () => {
    expect(
      agentRunNarrationEventV1(input({ proposalPending: true, stage: 'requesting' })),
    ).toBe('proposal-ready');
  });

  it('lets a terminal stage outrank a pending proposal, verdict, and budget pressure', () => {
    for (const stage of ['finished', 'stopped'] as const) {
      expect(
        agentRunNarrationEventV1(
          input({
            budgetPressure: 'critical',
            proposalPending: true,
            stage,
            verdict: 'fail',
          }),
        ),
      ).toBe(stage === 'finished' ? 'stage-finished' : 'stage-stopped');
    }
  });

  it('announces each verdict when no proposal is pending', () => {
    const expected: Readonly<Record<AgentRunNarrationVerdictV1, AgentRunNarrationEventV1>> = {
      pass: 'verdict-pass',
      fail: 'verdict-fail',
      unverifiable: 'verdict-unverifiable',
    };
    for (const verdict of ['pass', 'fail', 'unverifiable'] as const) {
      expect(agentRunNarrationEventV1(input({ stage: 'paused', verdict }))).toBe(
        expected[verdict],
      );
    }
  });

  it('ranks a pending proposal above a lingering verdict', () => {
    expect(
      agentRunNarrationEventV1(
        input({ proposalPending: true, stage: 'paused', verdict: 'pass' }),
      ),
    ).toBe('proposal-ready');
  });

  it('announces budget escalation only above nominal, and only without a verdict', () => {
    expect(agentRunNarrationEventV1(input({ budgetPressure: 'critical', stage: 'paused' }))).toBe(
      'budget-critical',
    );
    expect(agentRunNarrationEventV1(input({ budgetPressure: 'elevated', stage: 'paused' }))).toBe(
      'budget-elevated',
    );
    expect(agentRunNarrationEventV1(input({ budgetPressure: 'nominal', stage: 'paused' }))).toBe(
      'stage-paused',
    );
    expect(
      agentRunNarrationEventV1(
        input({ budgetPressure: 'critical', stage: 'paused', verdict: 'pass' }),
      ),
    ).toBe('verdict-pass');
  });

  it('treats an absent budget HUD as no escalation', () => {
    expect(agentRunNarrationEventV1(input({ stage: 'paused' }))).toBe('stage-paused');
    expect(agentRunNarrationEventV1(input({ budgetPressure: null, stage: 'paused' }))).toBe(
      'stage-paused',
    );
  });

  it('fails closed on an unrecognized stage rather than guessing', () => {
    expect(
      agentRunNarrationEventV1(
        input({ stage: 'teleported' as unknown as AgentRunKeyStageV1, proposalPending: true }),
      ),
    ).toBeNull();
  });

  it('fails closed on an unrecognized verdict rather than guessing', () => {
    expect(
      agentRunNarrationEventV1(
        input({
          stage: 'paused',
          verdict: 'maybe' as unknown as AgentRunNarrationVerdictV1,
        }),
      ),
    ).toBeNull();
  });

  it('fails closed on an unrecognized budget pressure by ignoring it', () => {
    expect(
      agentRunNarrationEventV1(
        input({
          budgetPressure: 'panic' as unknown as AgentRunNarrationBudgetPressureV1,
          stage: 'paused',
        }),
      ),
    ).toBe('stage-paused');
  });
});

describe('nextAgentRunNarrationV1', () => {
  it('returns a frozen view-model with the event and its local copy', () => {
    const next = nextAgentRunNarrationV1(null, input({ stage: 'paused' }));
    expect(next).toEqual({
      event: 'stage-paused',
      message: AGENT_RUN_NARRATION_COPY_V1['stage-paused'],
    });
    expect(Object.isFrozen(next)).toBe(true);
  });

  it('suppresses an identical consecutive announcement', () => {
    expect(nextAgentRunNarrationV1('stage-paused', input({ stage: 'paused' }))).toBeNull();
  });

  it('announces again once the event genuinely changes', () => {
    expect(nextAgentRunNarrationV1('stage-paused', input({ stage: 'stopped' }))?.event).toBe(
      'stage-stopped',
    );
  });

  it('re-announces a repeat that is separated by a different event', () => {
    expect(
      nextAgentRunNarrationV1('stage-requesting', input({ proposalPending: true, stage: 'requesting' }))
        ?.event,
    ).toBe('proposal-ready');
    expect(
      nextAgentRunNarrationV1('proposal-ready', input({ stage: 'requesting' }))?.event,
    ).toBe('stage-requesting');
  });

  it('returns null when the snapshot narrates nothing at all', () => {
    expect(
      nextAgentRunNarrationV1(null, input({ stage: 'teleported' as unknown as AgentRunKeyStageV1 })),
    ).toBeNull();
  });

  it('is deterministic for identical inputs', () => {
    const snapshot = input({ proposalPending: true, stage: 'requesting' });
    expect(nextAgentRunNarrationV1(null, snapshot)).toEqual(
      nextAgentRunNarrationV1(null, snapshot),
    );
  });
});

describe('agentRunNarrationBudgetPressureFromBurndownV1', () => {
  it('folds the burndown’s four levels onto narration’s three', () => {
    expect(agentRunNarrationBudgetPressureFromBurndownV1('ample')).toBe('nominal');
    expect(agentRunNarrationBudgetPressureFromBurndownV1('tightening')).toBe('elevated');
    expect(agentRunNarrationBudgetPressureFromBurndownV1('critical')).toBe('critical');
    expect(agentRunNarrationBudgetPressureFromBurndownV1('exhausted')).toBe('critical');
  });

  it('maps every level the burndown can produce, with nothing left over', () => {
    // Enumerated from the burndown's own copy table rather than a local list,
    // so a fifth pressure level cannot be added there and missed here.
    const levels = Object.keys(
      AGENT_RUN_BURNDOWN_PRESSURE_LABELS,
    ) as readonly AgentRunBurndownPressure[];
    expect(levels).toHaveLength(4);
    const mapped = levels.map((pressure) =>
      agentRunNarrationBudgetPressureFromBurndownV1(pressure),
    );
    expect(mapped).not.toContain(undefined);
    expect(new Set(mapped)).toEqual(new Set(['nominal', 'elevated', 'critical']));
  });

  it('reports nominal — which narrates nothing — for a level it cannot name', () => {
    expect(
      agentRunNarrationBudgetPressureFromBurndownV1(
        'incandescent' as unknown as AgentRunBurndownPressure,
      ),
    ).toBe('nominal');
  });
});

describe('agentRunNarrationEventV1 — surfaces that are waiting on the operator', () => {
  it('announces the plan consent gate, which is the run’s most important arrival', () => {
    expect(
      agentRunNarrationEventV1(input({ planReviewPending: true, stage: 'paused' })),
    ).toBe('plan-review-ready');
  });

  it('announces deferred milestone review and the repair offer', () => {
    expect(
      agentRunNarrationEventV1(input({ milestoneReviewPending: true, stage: 'paused' })),
    ).toBe('milestone-review-ready');
    expect(
      agentRunNarrationEventV1(input({ repairOfferPending: true, stage: 'paused' })),
    ).toBe('repair-offer-ready');
  });

  it('ranks all three above a terminal stage, because two of them only arrive at one', () => {
    for (const stage of ['finished', 'stopped'] as const) {
      expect(agentRunNarrationEventV1(input({ planReviewPending: true, stage }))).toBe(
        'plan-review-ready',
      );
      expect(
        agentRunNarrationEventV1(input({ milestoneReviewPending: true, stage })),
      ).toBe('milestone-review-ready');
      expect(agentRunNarrationEventV1(input({ repairOfferPending: true, stage }))).toBe(
        'repair-offer-ready',
      );
    }
  });

  it('orders the three gates plan → milestone → repair when they overlap', () => {
    expect(
      agentRunNarrationEventV1(
        input({
          milestoneReviewPending: true,
          planReviewPending: true,
          repairOfferPending: true,
          stage: 'paused',
        }),
      ),
    ).toBe('plan-review-ready');
    expect(
      agentRunNarrationEventV1(
        input({
          milestoneReviewPending: true,
          repairOfferPending: true,
          stage: 'paused',
        }),
      ),
    ).toBe('milestone-review-ready');
  });

  it('outranks a pending proposal, a verdict, and critical budget pressure', () => {
    expect(
      agentRunNarrationEventV1(
        input({
          budgetPressure: 'critical',
          planReviewPending: true,
          proposalPending: true,
          stage: 'requesting',
          verdict: 'fail',
        }),
      ),
    ).toBe('plan-review-ready');
  });

  it('says why a terminal run ended, which the stage event never does', () => {
    expect(
      agentRunNarrationEventV1(input({ continuation: 'budget-exhausted', stage: 'stopped' })),
    ).toBe('continuation-budget-reached');
    expect(
      agentRunNarrationEventV1(input({ continuation: 'input-needed', stage: 'finished' })),
    ).toBe('continuation-input-needed');
  });

  it('leaves the bare terminal stage in place when no reason is offered', () => {
    expect(agentRunNarrationEventV1(input({ continuation: null, stage: 'stopped' }))).toBe(
      'stage-stopped',
    );
    expect(agentRunNarrationEventV1(input({ stage: 'stopped' }))).toBe('stage-stopped');
  });

  it('lets a waiting gate outrank the terminal reason', () => {
    expect(
      agentRunNarrationEventV1(
        input({
          continuation: 'budget-exhausted',
          repairOfferPending: true,
          stage: 'stopped',
        }),
      ),
    ).toBe('repair-offer-ready');
  });

  it('ignores an unrecognized continuation reason rather than guessing one', () => {
    expect(
      agentRunNarrationEventV1(
        input({
          continuation: 'vibes' as unknown as AgentRunNarrationContinuationV1,
          stage: 'stopped',
        }),
      ),
    ).toBe('stage-stopped');
  });

  it('still fails closed on an unrecognized stage even with a gate pending', () => {
    expect(
      agentRunNarrationEventV1(
        input({
          planReviewPending: true,
          stage: 'teleported' as unknown as AgentRunKeyStageV1,
        }),
      ),
    ).toBeNull();
  });

  it('treats every new flag as absent when omitted, so the shipped behaviour is unchanged', () => {
    for (const stage of ALL_STAGES) {
      expect(agentRunNarrationEventV1(input({ stage }))).toBe(
        agentRunNarrationEventV1(
          input({
            continuation: null,
            milestoneReviewPending: false,
            planReviewPending: false,
            repairOfferPending: false,
            stage,
          }),
        ),
      );
    }
  });
});

describe('agentRunAttentionReasonV1 (AX12)', () => {
  /**
   * The pairing the whole feature rests on: exactly these events mean the run
   * is waiting on the operator, and each has one reason. Everything else —
   * working stages, bare terminal stages, verdicts, budget escalation — is
   * not attention.
   */
  const PAIRED_REASONS: Readonly<
    Partial<Record<AgentRunNarrationEventV1, AgentRunAttentionReasonV1>>
  > = {
    'plan-review-ready': 'plan-review',
    'milestone-review-ready': 'milestone-review',
    'repair-offer-ready': 'repair-offer',
    'continuation-budget-reached': 'continuation',
    'continuation-input-needed': 'continuation',
    'proposal-ready': 'proposal-review',
    'stage-awaiting-consent': 'preview-consent',
  };

  it('agrees with the narration event over every snapshot in a broad input matrix', () => {
    // Run BOTH derivations over the same inputs: every input whose narration
    // event is one of the paired waiting events must yield exactly the paired
    // reason, and every other input must yield null. This is the pin that
    // keeps a future badge and the announcement from ever disagreeing.
    const booleans = [false, true] as const;
    let waiting = 0;
    let notWaiting = 0;
    for (const stage of ALL_STAGES)
      for (const planReviewPending of booleans)
        for (const milestoneReviewPending of booleans)
          for (const repairOfferPending of booleans)
            for (const proposalPending of booleans)
              for (const continuation of [
                null,
                'budget-exhausted',
                'input-needed',
              ] as const)
                for (const verdict of [null, 'fail'] as const) {
                  const snapshot = input({
                    continuation,
                    milestoneReviewPending,
                    planReviewPending,
                    proposalPending,
                    repairOfferPending,
                    stage,
                    verdict,
                  });
                  const event = agentRunNarrationEventV1(snapshot);
                  const expected =
                    event === null ? null : PAIRED_REASONS[event] ?? null;
                  expect(agentRunAttentionReasonV1(snapshot)).toBe(expected);
                  if (expected === null) notWaiting += 1;
                  else waiting += 1;
                }
    // The matrix genuinely exercises both sides of the predicate.
    expect(waiting).toBeGreaterThan(0);
    expect(notWaiting).toBeGreaterThan(0);
  });

  it('keeps the narration precedence: plan review outranks a pending proposal', () => {
    // The drift this pins down: a hand-rolled re-derivation that consults
    // proposalPending first would answer 'proposal-review' here while the
    // narration announces the plan gate.
    const snapshot = input({
      planReviewPending: true,
      proposalPending: true,
      stage: 'requesting',
    });
    expect(agentRunNarrationEventV1(snapshot)).toBe('plan-review-ready');
    expect(agentRunAttentionReasonV1(snapshot)).toBe('plan-review');
  });

  it('maps the consent gate stage to preview-consent', () => {
    expect(agentRunAttentionReasonV1(input({ stage: 'awaiting-consent' }))).toBe(
      'preview-consent',
    );
  });

  it('treats paused, finished, and stopped alone as not attention', () => {
    for (const stage of ['paused', 'finished', 'stopped'] as const) {
      expect(agentRunAttentionReasonV1(input({ stage }))).toBeNull();
    }
  });

  it('fails closed to null on an unrecognized stage', () => {
    expect(
      agentRunAttentionReasonV1(
        input({
          planReviewPending: true,
          stage: 'teleported' as unknown as AgentRunKeyStageV1,
        }),
      ),
    ).toBeNull();
  });
});
