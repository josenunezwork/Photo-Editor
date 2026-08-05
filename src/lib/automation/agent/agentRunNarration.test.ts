import { describe, expect, it } from 'vitest';

import type { AgentRunStage } from '@/ui/automation/runWorkspace/types';

import type { AgentOutcomeVerdictV1 } from './agentOutcomeAssertion';
import type { AgentRunKeyStageV1 } from './agentRunKeymap';
import {
  AGENT_RUN_NARRATION_COPY_V1,
  AGENT_RUN_NARRATION_VERSION,
  agentRunNarrationEventV1,
  nextAgentRunNarrationV1,
  type AgentRunNarrationBudgetPressureV1,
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
