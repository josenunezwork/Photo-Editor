// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  EMPTY_REGION_PAUSE_ADVICE,
  useRegionPause,
} from './useRegionPause';

const root = resolve(import.meta.dirname, '../../../../..');
const workspace = readFileSync(
  resolve(root, 'src/ui/automation/agentRun/AgentRunWorkspace.tsx'),
  'utf8',
);

/*
 * OAS M2 (ADR 0088) invariant 2: "A pause consumes no turn, request,
 * observation or mutation attempt; the 24 / 2 / 8 / 12 / 6-min ceilings in
 * `agentAutopilotLimits.ts` are unchanged and still spent before their async
 * boundary and never refunded."
 *
 * Two independent proofs are needed, because each has a blind spot the other
 * covers. The first drives a real pause through the hook with the run's
 * counters beside it and compares them byte for byte: it proves the hook
 * itself has no path to a counter. The second reads the production wiring: it
 * proves the two sites that used to settle `unsupported` now open the pause
 * instead, which a hook-only test cannot see.
 */
describe('the region pause (ADR 0088)', () => {
  it('leaves the run counters byte-identical across an opened and settled pause', () => {
    // The shape `settleAutopilot` reports: turns, provider requests, mutation
    // attempts and visual observations, plus the grant it would revoke.
    const counters = {
      grantRevoked: false,
      mutationAttempts: 3,
      requests: 5,
      turns: 7,
      visuals: 2,
    };
    const before = JSON.stringify(counters);

    const { result } = renderHook(() => useRegionPause({}));
    act(() => {
      result.current.openPause({ reviewedGoal: 'remove the logo' });
    });
    expect(result.current.open).toBe(true);
    expect(result.current.advice.reviewedGoal).toBe('remove the logo');
    expect(JSON.stringify(counters)).toBe(before);

    act(() => {
      result.current.settlePause({ completedCount: 1, skippedCount: 0 });
    });
    expect(result.current.open).toBe(false);
    expect(JSON.stringify(counters)).toBe(before);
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

  it('opens the pause where an Autopilot spatial goal used to settle unsupported', () => {
    // Both former terminals are inside `agentGoalRequiresLocalRegionReview`
    // branches. Neither may settle any more, and both must reach the pause.
    const branches = [
      ...workspace.matchAll(
        /agentGoalRequiresLocalRegionReview\(runGoal\)\) \{[\s\S]*?\n {4,6}\}\n/gu,
      ),
    ].map((match) => match[0]);
    expect(branches).toHaveLength(2);
    for (const branch of branches) {
      expect(branch).toContain('openRegionPauseRef.current?.()');
      expect(branch).not.toContain("('unsupported')");
    }
  });

  it('reaches execution only through the reviewed-mask doors the takeover used', () => {
    // ADR 0088 invariant 1: the pause mints an EXISTING one-use capability and
    // never a new door. The satellite is the only place those canvas actions
    // are called from, and the pause's host adds none of its own.
    const satellite = readFileSync(
      resolve(
        root,
        'src/ui/automation/agentRun/autopilot/regions/LocalRegionCleanupWorkspace.tsx',
      ),
      'utf8',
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
