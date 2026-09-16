// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { AgentProcedureTerminalOutcomeProofV3 } from '@/lib/automation/procedure/procedureTerminalOutcomeProofV3';

import {
  AGENT_RUN_STEPS_PAUSE_OUTCOME_V1,
  agentProcedureTerminalProofSettlesRunV1,
  agentRunStepsDispatchSuppressionV1,
  agentRunStepsPauseSettlementV1,
  openStepsPauseTargetV1,
  useStepsPause,
  type AgentRunStepsIntakeOutcomeV1,
} from './useStepsPause';

/**
 * The runner's fixed-shape terminal proof, in the shape
 * `createAgentProcedureTerminalOutcomeProofV3` produces for a one-mutation
 * run. The overrides exist so a test can present the shapes the runner
 * withholds but a caller could still hand the pause.
 */
function terminalProof(
  overrides: Partial<AgentProcedureTerminalOutcomeProofV3> = {},
): AgentProcedureTerminalOutcomeProofV3 {
  return {
    version: 'agent-procedure-terminal-outcome-proof-v3',
    completion: 'complete',
    settlement: 'proven',
    humanReview: 'accepted',
    operationClassCounts: { inspection: 1, branch: 0, mutation: 1, assertion: 1 },
    closedActionClassCounts: { 'set-layer-opacity': 1, 'set-layer-visibility': 0 },
    assertionOutcomeCounts: { passed: 1, failed: 0 },
    ...overrides,
  } as AgentProcedureTerminalOutcomeProofV3;
}

const root = resolve(import.meta.dirname, '../../../../..');
const source = (path: string) => readFileSync(resolve(root, path), 'utf8');
const workspace = source('src/ui/automation/agentRun/AgentRunWorkspace.tsx');

/** The one intake-fence branch in the shipped workspace, as text. */
function intakeFenceBranch(): string {
  const branches = [
    ...workspace.matchAll(
      /if \(agentRunStepsDispatchSuppressionV1\([\s\S]*?\n {6}\}\n/gu,
    ),
  ].map((match) => match[0]);
  expect(branches).toHaveLength(1);
  return branches[0]!;
}

/**
 * A stand-in for `settleAutopilot` that does what the real one does to a run:
 * latches the execution epoch, revokes the grant and appends a terminal
 * receipt to run history. The counters are the ones the real settlement
 * reports. Nothing here is a no-op, so an unwanted settlement is visible as
 * changed state rather than only as a missing spy call.
 */
function runUnderTest() {
  const receipts: unknown[] = [];
  const run = {
    counters: { mutationAttempts: 3, requests: 5, turns: 7, visuals: 2 },
    dispatchArmed: false,
    epoch: 4,
    grantRevoked: false,
    receipts,
    stage: 'working' as 'working' | 'paused' | 'finished',
  };
  const settle = (outcome: 'unsupported' | 'created') => {
    run.epoch += 1;
    run.grantRevoked = true;
    run.stage = 'finished';
    receipts.push({ counts: { ...run.counters }, outcome });
  };
  return { run, settle };
}

describe('the steps pause (ADR 0088)', () => {
  it('never settles the run when the pause opens, and never strands it when it cannot', () => {
    for (const dispatchPending of [false, true])
      for (const autopilotActive of [false, true])
        expect(
          agentRunStepsPauseSettlementV1(AGENT_RUN_STEPS_PAUSE_OUTCOME_V1, {
            autopilotActive,
            dispatchPending,
          }),
        ).toBeNull();

    // A steps surface that cannot mount has no model turn to fall back to, so
    // a live task settles `unsupported` rather than waiting at `paused`.
    expect(
      agentRunStepsPauseSettlementV1('steps-unavailable', {
        autopilotActive: true,
        dispatchPending: false,
      }),
    ).toBe('unsupported');
    expect(
      agentRunStepsPauseSettlementV1('steps-unavailable', {
        autopilotActive: false,
        dispatchPending: false,
      }),
    ).toBeNull();
  });

  it('suppresses the dispatch for checked-local alone', () => {
    expect(agentRunStepsDispatchSuppressionV1('checked-local')).toBe(true);
    for (const rule of ['task', 'each-mutation', 'marked-region'] as const)
      expect(agentRunStepsDispatchSuppressionV1(rule)).toBe(false);
    expect(agentRunStepsDispatchSuppressionV1(null)).toBe(false);
  });

  it('answers opened only after every precondition the runner needs resolves', () => {
    const ports = {
      coordinatorPhase: () => 'idle' as const,
      executionAvailable: () => true,
      outputDocument: () => ({}),
    };
    expect(openStepsPauseTargetV1(ports).code).toBe('opened');
    expect(
      openStepsPauseTargetV1({ ...ports, outputDocument: () => null }).code,
    ).toBe('unavailable');
    expect(
      openStepsPauseTargetV1({ ...ports, executionAvailable: () => false }).code,
    ).toBe('unavailable');
    for (const phase of [
      'running',
      'settling',
      'recovery-required',
      'quarantined',
    ] as const)
      expect(
        openStepsPauseTargetV1({ ...ports, coordinatorPhase: () => phase }).code,
      ).toBe('unavailable');
    expect(
      openStepsPauseTargetV1({
        ...ports,
        coordinatorPhase: () => {
          throw new Error('library read failed');
        },
      }).code,
    ).toBe('unavailable');
  });

  it('leaves the run identity, counters and grant byte-identical across the pause', () => {
    const { run, settle } = runUnderTest();
    const before = JSON.stringify(run);
    const { result } = renderHook(() =>
      useStepsPause({
        // What the workspace does on each outcome, as the workspace does it.
        onCancelled: () => {
          run.stage = 'paused';
        },
        onSettled: () => {
          settle('created');
        },
      }),
    );

    // The intake fence's own rule decides whether the outcome settles, and
    // the branch that produced this outcome is read from the shipped source:
    // returning `'steps-unavailable'` there when the pause actually opened
    // would settle the run `unsupported` and fail this test.
    const fence = intakeFenceBranch();
    expect(fence).toContain('openStepsPauseRef.current?.(task.goal)');
    expect(fence).toContain('agentRunStepsPauseSettlementV1(intake, {');
    const outcome: AgentRunStepsIntakeOutcomeV1 =
      AGENT_RUN_STEPS_PAUSE_OUTCOME_V1;
    const settlement = agentRunStepsPauseSettlementV1(outcome, {
      autopilotActive: true,
      dispatchPending: false,
    });
    if (settlement !== null) settle(settlement);
    act(() => {
      result.current.openPause({ reviewedGoal: 'lighten the sky' });
    });
    run.stage = 'paused';

    expect(settlement).toBeNull();
    expect(run.receipts).toEqual([]);
    expect(run.grantRevoked).toBe(false);
    expect(run.dispatchArmed).toBe(false);
    expect(result.current.open).toBe(true);
    expect(result.current.advice.reviewedGoal).toBe('lighten the sky');
    expect(JSON.stringify({ ...run, stage: 'working' })).toBe(before);

    // CANCELLED — the run goes back exactly where the intake found it. No
    // receipt, no revocation, no epoch latch, and no dispatch armed.
    act(() => {
      result.current.cancelPause();
    });
    expect(run.stage).toBe('paused');
    expect(run.dispatchArmed).toBe(false);
    expect(JSON.stringify({ ...run, stage: 'working' })).toBe(before);

    // Re-opening after a cancel is the same run, not a new one: the grant is
    // alive and its ceilings are unspent, and only an open pause can settle.
    act(() => {
      result.current.openPause({ reviewedGoal: 'lighten the sky' });
    });
    expect(JSON.stringify({ ...run, stage: 'working' })).toBe(before);

    // SETTLED — the RUNNER observed a complete, proven, accepted outcome, so
    // the run really ends. This is the counter-identity proof's control: the
    // same `settle` the pause never called now latches the epoch, revokes the
    // grant and appends the receipt, so a pause that settled would have shown
    // here.
    act(() => {
      result.current.settlePause(terminalProof());
    });
    expect(run.stage).toBe('finished');
    expect(run.grantRevoked).toBe(true);
    expect(run.epoch).toBe(5);
    expect(run.receipts).toEqual([
      { counts: { mutationAttempts: 3, requests: 5, turns: 7, visuals: 2 }, outcome: 'created' },
    ]);
    expect(result.current.open).toBe(false);
    expect(result.current.advice.reviewedGoal).toBeNull();
  });

  it('settles created on the runner proof alone, exactly once, and arms nothing', () => {
    const { run, settle } = runUnderTest();
    const settlements: string[] = [];
    const { result } = renderHook(() =>
      useStepsPause({
        onSettled: (proof) => {
          settlements.push(proof.completion);
          settle('created');
        },
      }),
    );
    act(() => {
      result.current.openPause({ reviewedGoal: 'lighten the sky' });
    });

    // Every shape the runner withholds is refused here too, so no caller can
    // dress a reverted, stopped, unstarted or uncertain outcome as a success.
    for (const refused of [
      terminalProof({ humanReview: 'not-accepted' as never }),
      terminalProof({ settlement: 'uncertain' as never }),
      terminalProof({ completion: 'incomplete' as never }),
    ]) {
      expect(agentProcedureTerminalProofSettlesRunV1(refused)).toBe(false);
      act(() => {
        result.current.settlePause(refused);
      });
      expect(settlements).toEqual([]);
      expect(run.receipts).toEqual([]);
      expect(run.grantRevoked).toBe(false);
      expect(run.stage).toBe('working');
      // The pause stays open: the person's own Stop is still the only way out.
      expect(result.current.open).toBe(true);
    }

    const proof = terminalProof();
    expect(agentProcedureTerminalProofSettlesRunV1(proof)).toBe(true);
    act(() => {
      result.current.settlePause(proof);
    });
    expect(settlements).toEqual(['complete']);
    expect(run.receipts).toEqual([
      { counts: { mutationAttempts: 3, requests: 5, turns: 7, visuals: 2 }, outcome: 'created' },
    ]);
    expect(run.dispatchArmed).toBe(false);
    expect(result.current.open).toBe(false);
  });

  it('resumes through no model turn at all, and says so in the shipped hook', () => {
    const hook = source('src/ui/automation/agentRun/hooks/useStepsPause.ts');
    expect(hook).toContain(
      'WHICH EFFECT RESUMES A RUN AFTER A STEPS PAUSE, AND UNDER WHICH CONDITION.',
    );
    // The settled path settles the task; it must never arm the dispatch flag
    // that `agentRunDispatchReentryV1` watches, because a `checked-local`
    // grant may not reach a provider turn at all.
    const settled = workspace.slice(
      workspace.indexOf("addTimeline('procedure-steps-review-settled', 'ok');"),
      workspace.indexOf(
        '  /**\n   * What the person supplied beside the prompt',
      ),
    );
    expect(settled).toContain("settleAutopilot('created', task.epoch)");
    expect(settled).not.toContain('setAutopilotDispatchPending');
    const cancelled = workspace.slice(
      workspace.indexOf('    onCancelled: () => {\n      // Never silent, and never a settlement: the run is put back exactly\n      // where the intake found it'),
      workspace.indexOf("addTimeline('procedure-steps-review-settled', 'ok');"),
    );
    expect(cancelled).toContain("setStage('paused')");
    expect(cancelled).not.toContain('setAutopilotDispatchPending');
    expect(cancelled).not.toContain('settleAutopilot');
  });
});
