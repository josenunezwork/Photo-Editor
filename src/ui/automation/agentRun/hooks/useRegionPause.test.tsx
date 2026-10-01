// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  AGENT_RUN_REGION_PAUSE_OUTCOME_V1,
  agentRunPauseSettlementV1,
  agentRunDispatchReentryV1,
  EMPTY_REGION_PAUSE_ADVICE,
  openRegionPauseTargetV1,
  useRegionPause,
  type AgentRunPauseOutcomeV1,
} from './useRegionPause';

const root = resolve(import.meta.dirname, '../../../../..');
const source = (path: string) => readFileSync(resolve(root, path), 'utf8');
const workspace = source('src/ui/automation/agentRun/AgentRunWorkspace.tsx');

/** The two `agentGoalRequiresLocalRegionReview(runGoal)` branches, as text. */
function spatialGoalBranches(): readonly string[] {
  const branches = [
    ...workspace.matchAll(
      /agentGoalRequiresLocalRegionReview\(runGoal\)\) \{[\s\S]*?\n {4,6}\}\n/gu,
    ),
  ].map((match) => match[0]);
  expect(branches).toHaveLength(2);
  return branches;
}

/** What the executing branch hands back to the run driver, as a value. */
function outcomeReturnedBySpatialBranch(branch: string): AgentRunPauseOutcomeV1 {
  if (branch.includes('return AGENT_RUN_REGION_PAUSE_OUTCOME_V1;'))
    return AGENT_RUN_REGION_PAUSE_OUTCOME_V1;
  const literal = /return '([a-z-]+)';/u.exec(branch);
  return (literal?.[1] ?? 'none') as AgentRunPauseOutcomeV1;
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
    epoch: 4,
    grantRevoked: false,
    receipts,
    stage: 'working' as 'working' | 'paused' | 'finished',
  };
  const settle = (outcome: 'partial' | 'unsupported') => {
    run.epoch += 1;
    run.grantRevoked = true;
    run.stage = 'finished';
    receipts.push({ counts: { ...run.counters }, outcome });
  };
  return { run, settle };
}

describe('the region pause (ADR 0088)', () => {
  it('never settles the run, where an ordinary Autopilot pause does', () => {
    // The exact state F1 was found in: an Autopilot task is live and no
    // dispatch is pending, which is precisely when `'pause'` settles.
    for (const dispatchPending of [false, true])
      for (const autopilotActive of [false, true]) {
        expect(
          agentRunPauseSettlementV1(AGENT_RUN_REGION_PAUSE_OUTCOME_V1, {
            autopilotActive,
            dispatchPending,
          }),
        ).toBeNull();
      }
    expect(
      agentRunPauseSettlementV1('pause', {
        autopilotActive: true,
        dispatchPending: false,
      }),
    ).toBe('partial');
  });

  it('leaves the run identity, counters and grant byte-identical across the pause', () => {
    const { run, settle } = runUnderTest();
    const before = JSON.stringify(run);
    const { result } = renderHook(() =>
      useRegionPause({
        // What the workspace does on each outcome, as the workspace does it.
        onCancelled: () => {
          run.stage = 'paused';
        },
        onSettled: () => {
          run.stage = 'working';
        },
      }),
    );

    // The run driver's own rule decides whether the outcome settles. The
    // branch that produced this outcome is read from the shipped source, so
    // returning `'pause'` there again settles the run and fails this test.
    const [executing] = spatialGoalBranches();
    const outcome = outcomeReturnedBySpatialBranch(executing);
    const settlement = agentRunPauseSettlementV1(outcome, {
      autopilotActive: true,
      dispatchPending: false,
    });
    if (settlement !== null) settle(settlement);
    act(() => {
      result.current.openPause({ reviewedGoal: 'remove the logo' });
    });
    run.stage = 'paused';

    expect(settlement).toBeNull();
    expect(run.receipts).toEqual([]);
    expect(run.grantRevoked).toBe(false);
    expect(result.current.open).toBe(true);
    expect(result.current.advice.reviewedGoal).toBe('remove the logo');
    expect(JSON.stringify({ ...run, stage: 'working' })).toBe(before);

    // Settling the pause resumes the run; cancelling returns it to where the
    // spatial goal found it. Neither writes a receipt or latches the epoch.
    act(() => {
      result.current.settlePause({ completedCount: 1, skippedCount: 0 });
    });
    expect(run.stage).toBe('working');
    expect(JSON.stringify({ ...run, stage: 'working' })).toBe(before);

    act(() => {
      result.current.openPause();
    });
    run.stage = 'paused';
    act(() => {
      result.current.cancelPause();
    });
    expect(run.stage).toBe('paused');
    expect(run.receipts).toEqual([]);
    expect(JSON.stringify({ ...run, stage: 'working' })).toBe(before);
  });

  it('routes both pause outcomes through that one rule in the run driver', () => {
    const driver =
      /if \(next === 'pause' \|\| next === AGENT_RUN_REGION_PAUSE_OUTCOME_V1\) \{[\s\S]*?\n {8}\}/u.exec(
        workspace,
      );
    expect(driver).not.toBeNull();
    const branch = driver?.[0] ?? '';
    expect(branch).toContain('agentRunPauseSettlementV1(next, {');
    // The settlement is taken from the rule and from nowhere else: no literal
    // outcome may be settled inside this branch.
    expect(branch).toContain('if (pauseSettlement !== null)');
    expect(/settleThisAutopilot\('[a-z]+'\)/u.test(branch)).toBe(false);
  });

  it('holds the run at paused only once the pause has actually opened', () => {
    // F3: the opener is asynchronous and can report that it could not mount.
    // Both branches await it, and both keep the base `unsupported` settlement
    // for that case rather than leaving the run waiting for a surface.
    const [executing, commonPrelude] = spatialGoalBranches();
    expect(executing).toContain(
      "const opened = (await openRegionPauseRef.current?.('run', regionPauseCurrent)) ?? false;",
    );
    expect(commonPrelude).toContain(
      "const opened = (await openRegionPauseRef.current?.('run', regionPauseCurrent)) ?? false;",
    );
    for (const branch of [executing, commonPrelude]) {
      expect(branch).toMatch(/if \(!opened\) \{\n\s+settle\w+\('unsupported'\)/u);
      expect(branch.indexOf('!opened')).toBeLessThan(
        branch.indexOf("setStage('paused')"),
      );
      // One timeline entry per opening, emitted by the opener itself.
      expect(
        branch.match(/addTimeline\('local-region-review-required', 'ok'\)/gu)
          ?.length ?? 0,
      ).toBeLessThanOrEqual(1);
    }
    expect(
      agentRunPauseSettlementV1(outcomeReturnedBySpatialBranch(executing), {
        autopilotActive: true,
        dispatchPending: false,
      }),
    ).toBeNull();
  });

  it('reports a target only when the pause can really mount on it', async () => {
    const addDocumentToProject = vi.fn(async () => ({ id: 'doc-1' }));
    expect(
      await openRegionPauseTargetV1({
        addDocumentToProject,
        listProjectIds: () => ['project-1'],
        resolveProject: async () => ({ id: 'project-1' }),
      }),
    ).toEqual({
      code: 'opened',
      documentRefIds: ['doc-1'],
      projectId: 'project-1',
    });

    // No project, a project the live Library no longer holds, and a thrown
    // writer are all `unavailable`: the caller keeps its base behaviour.
    expect(
      await openRegionPauseTargetV1({
        addDocumentToProject,
        listProjectIds: () => ['project-1'],
        resolveProject: async () => null,
      }),
    ).toEqual({ code: 'unavailable' });
    expect(
      await openRegionPauseTargetV1({
        addDocumentToProject,
        listProjectIds: () => [],
        resolveProject: async () => ({ id: 'project-1' }),
      }),
    ).toEqual({ code: 'unavailable' });
    expect(
      await openRegionPauseTargetV1({
        addDocumentToProject: async () => {
          throw new Error('add-failed');
        },
        listProjectIds: () => ['project-1'],
        resolveProject: async () => ({ id: 'project-1' }),
      }),
    ).toEqual({ code: 'unavailable' });
  });

  it('carries a retained handoff goal into a pause opened later from a button', () => {
    // F4: the handoff document is not eligible, so nothing opens on the first
    // render. The reviewed goal must still be there when a button opens the
    // pause, exactly as the AI Treatment takeover retained it.
    const { result } = renderHook(() =>
      useRegionPause({
        initiallyOpen: false,
        retainedAdvice: { reviewedGoal: 'remove the sign from the wall' },
      }),
    );
    expect(result.current.open).toBe(false);

    act(() => {
      result.current.openPause({
        advisoryTreatment: 'opaque-cover',
        suggestionQuery: 'the sign',
      });
    });
    expect(result.current.advice.reviewedGoal).toBe(
      'remove the sign from the wall',
    );
    expect(result.current.advice.advisoryTreatment).toBe('opaque-cover');

    // Closing the surface clears the retention, as the takeover's close did.
    act(() => {
      result.current.cancelPause();
    });
    act(() => {
      result.current.openPause();
    });
    expect(result.current.advice).toEqual(EMPTY_REGION_PAUSE_ADVICE);
  });

  it('keeps that retention in the AI Treatment host rather than in each button', () => {
    const treatment = source(
      'src/ui/automation/aiTreatment/AiTreatmentWorkspace.tsx',
    );
    expect(treatment).toContain(
      'reviewedGoal: initialAgentLocalRegionHandoff?.reviewedGoal ?? null,',
    );
    expect(treatment).toMatch(/retainedAdvice: \{\n\s+reviewedGoal:/u);
  });

  it('drops its advice on both outcomes so no pause inherits the last one', () => {
    const onCancelled = vi.fn();
    const onSettled = vi.fn();
    const { result } = renderHook(() => useRegionPause({ onCancelled, onSettled }));

    act(() => {
      result.current.openPause({
        advisoryTreatment: 'opaque-cover',
        suggestionQuery: 'the sign',
      });
    });
    act(() => {
      result.current.cancelPause();
    });
    expect(onCancelled).toHaveBeenCalledTimes(1);
    expect(result.current.advice).toEqual(EMPTY_REGION_PAUSE_ADVICE);

    act(() => {
      result.current.openPause();
    });
    expect(result.current.advice).toEqual(EMPTY_REGION_PAUSE_ADVICE);
    act(() => {
      result.current.settlePause({ completedCount: 0, skippedCount: 2 });
    });
    expect(onSettled).toHaveBeenCalledWith({ completedCount: 0, skippedCount: 2 });
    expect(result.current.advice).toEqual(EMPTY_REGION_PAUSE_ADVICE);
  });


  it('carries every handoff field base retained into a later button-opened pause', () => {
    // The exact shape base was found in: the handoff document is NOT eligible,
    // so no pause is staged; base still held the reviewed goal, the suggestion
    // query and the suggested region in its own state, and a pause opened
    // later from one of the four buttons received all three.
    const suggestion = Object.freeze({
      rect: Object.freeze({ height: 40, width: 30, x: 10, y: 20 }),
      selectionMutation: false as const,
    });
    const { result } = renderHook(() =>
      useRegionPause({
        initiallyOpen: false,
        retainedAdvice: {
          reviewedGoal: 'remove the sign from the wall',
          suggestedRegion: suggestion,
          suggestionQuery: 'the sign',
        },
      }),
    );
    expect(result.current.open).toBe(false);

    act(() => {
      result.current.openPause({ advisoryTreatment: 'opaque-cover' });
    });
    expect(result.current.open).toBe(true);
    expect(result.current.advice.reviewedGoal).toBe(
      'remove the sign from the wall',
    );
    expect(result.current.advice.suggestedRegion).toEqual({
      rect: { height: 40, width: 30, x: 10, y: 20 },
      selectionMutation: false,
    });
    expect(result.current.advice.suggestedRegion?.selectionMutation).toBe(false);
    expect(result.current.advice.suggestionQuery).toBe('the sign');
    expect(result.current.advice.advisoryTreatment).toBe('opaque-cover');

    // A button that names a field still overrides the retention for it, as
    // base's setter overwrote that state on every button open.
    act(() => {
      result.current.openPause({ suggestionQuery: null });
    });
    expect(result.current.advice.suggestionQuery).toBeNull();
    expect(result.current.advice.suggestedRegion).not.toBeNull();

    // Closing drops all of it, exactly where base's `onClose` dropped it.
    act(() => {
      result.current.cancelPause();
    });
    act(() => {
      result.current.openPause();
    });
    expect(result.current.advice).toEqual(EMPTY_REGION_PAUSE_ADVICE);
  });

  it('retains the handoff suggestion in the AI Treatment host, not per button', () => {
    const treatment = source(
      'src/ui/automation/aiTreatment/AiTreatmentWorkspace.tsx',
    );
    const retained =
      /retainedAdvice: \{\n([\s\S]*?)\n {4}\},/u.exec(treatment)?.[1] ?? '';
    expect(retained).toContain(
      'reviewedGoal: initialAgentLocalRegionHandoff?.reviewedGoal ?? null,',
    );
    expect(retained).toContain(
      'suggestedRegion: initialAgentLocalRegionHandoff?.suggestion ?? null,',
    );
    expect(retained).toContain('suggestionQuery:');
    // Nothing base initialised from the handoff may be left as initial-only.
    expect(treatment).not.toContain('initialAdvice: {');
  });

  it('takes a retention supplied after mount into the next pause it opens', () => {
    // A host whose eligibility read resolves asynchronously supplies the
    // retention on a later render. The lazy initialiser alone would ignore it.
    const { rerender, result } = renderHook(
      ({ goal }: { goal: string | null }) =>
        useRegionPause({ retainedAdvice: { reviewedGoal: goal } }),
      { initialProps: { goal: null as string | null } },
    );
    act(() => {
      result.current.openPause();
    });
    expect(result.current.advice.reviewedGoal).toBeNull();
    act(() => {
      result.current.cancelPause();
    });

    rerender({ goal: 'remove the sign from the wall' });
    act(() => {
      result.current.openPause({ advisoryTreatment: 'opaque-cover' });
    });
    expect(result.current.advice.reviewedGoal).toBe(
      'remove the sign from the wall',
    );
    expect(result.current.advice.advisoryTreatment).toBe('opaque-cover');

    // Merge semantics are the first render's: a settled pause still clears it.
    act(() => {
      result.current.settlePause({ completedCount: 1, skippedCount: 0 });
    });
    act(() => {
      result.current.openPause();
    });
    expect(result.current.advice).toEqual(EMPTY_REGION_PAUSE_ADVICE);
  });

  it('arms the run\u2019s resume on a settled pause and nothing on a cancelled one', () => {
    // R3: `onSettled` does not call the run driver. It arms the dispatch flag,
    // and the effect whose condition is `agentRunDispatchReentryV1` re-enters
    // `run()`. Prove both halves with the shipped hook and the shipped
    // condition, on a run that is paused and holds a live task.
    const task = { output: { id: 'doc-1' } };
    const state = {
      dispatchPending: false,
      stage: 'paused' as 'paused' | 'working',
      timeline: [] as string[],
    };
    const { result } = renderHook(() =>
      useRegionPause({
        onCancelled: () => {
          state.stage = 'paused';
          state.timeline.push('local-region-review-cancelled');
        },
        onSettled: () => {
          state.timeline.push('local-region-review-settled');
          if (task !== null) state.dispatchPending = true;
        },
      }),
    );

    act(() => {
      result.current.openPause();
    });
    act(() => {
      result.current.settlePause({ completedCount: 1, skippedCount: 0 });
    });
    expect(state.timeline).toEqual(['local-region-review-settled']);
    expect(state.dispatchPending).toBe(true);
    expect(state.stage).toBe('paused');
    expect(
      agentRunDispatchReentryV1({
        controllerActive: false,
        dispatchPending: state.dispatchPending,
        executionOwner: null,
        output: task.output,
        previewDocument: task.output,
      }),
    ).toBe(true);
    // Each of the three transient holds keeps the resume from firing.
    for (const held of [
      { controllerActive: true, executionOwner: null, previewDocument: task.output },
      { controllerActive: false, executionOwner: 'agent', previewDocument: task.output },
      { controllerActive: false, executionOwner: null, previewDocument: { id: 'doc-2' } },
    ])
      expect(
        agentRunDispatchReentryV1({
          dispatchPending: true,
          output: task.output,
          ...held,
        }),
      ).toBe(false);

    // A cancelled pause arms nothing and leaves the run paused.
    state.dispatchPending = false;
    state.timeline.length = 0;
    act(() => {
      result.current.openPause();
    });
    act(() => {
      result.current.cancelPause();
    });
    expect(state.timeline).toEqual(['local-region-review-cancelled']);
    expect(state.dispatchPending).toBe(false);
    expect(state.stage).toBe('paused');
    expect(
      agentRunDispatchReentryV1({
        controllerActive: false,
        dispatchPending: state.dispatchPending,
        executionOwner: null,
        output: task.output,
        previewDocument: task.output,
      }),
    ).toBe(false);
  });

  it('routes the shipped dispatch effect through that same condition', () => {
    expect(workspace).toContain('agentRunDispatchReentryV1({ controllerActive:');
    expect(workspace).toMatch(
      /\}, \[autopilotDispatchPending, executionOwner, preview, run\]\);/u,
    );
  });

  it('reaches execution only through the reviewed-mask doors the takeover used', () => {
    // ADR 0088 invariant 1: the pause mints an EXISTING one-use capability and
    // never a new door. The satellite is the only place those canvas actions
    // are called from, and the pause's host adds none of its own.
    const satellite = source(
      'src/ui/automation/agentRun/autopilot/regions/LocalRegionCleanupWorkspace.tsx',
    );
    for (const door of [
      'contentAwareFillReviewedMask',
      'opaqueCoverReviewedMask',
      'regionalGaussianBlurReviewedMask',
    ]) {
      expect(satellite).toContain(door);
      expect(workspace).not.toContain(door);
    }
  });
});
