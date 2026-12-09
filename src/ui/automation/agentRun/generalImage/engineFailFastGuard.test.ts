import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageCandidate, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { generalImagePresentedPhase } from './generalImageRecoveryContext';
import { ENGINE_FAIL_FAST, engineFailFastGuard, isEngineProviderFailure, nextEngineFailFastState, type EngineFailFastState } from './engineFailFastGuard';

const MINUTE = 60_000;
const empty: EngineFailFastState = { failures: [], paused: false };
const fail = (state: EngineFailFastState, at: number) => nextEngineFailFastState(state, { kind: 'failure', at });

describe('nextEngineFailFastState', () => {
  it('pauses on the third failure inside the window, not before', () => {
    const two = fail(fail(empty, 0), MINUTE);
    expect(two.paused).toBe(false);
    expect(fail(two, 2 * MINUTE).paused).toBe(true);
    expect(ENGINE_FAIL_FAST).toEqual({ failures: 3, windowMs: 10 * MINUTE });
  });

  it('does not pause when the failures are spread beyond the window', () => {
    const spread = fail(fail(fail(empty, 0), 6 * MINUTE), 12 * MINUTE);
    expect(spread.paused).toBe(false);
    expect(spread.failures).toEqual([6 * MINUTE, 12 * MINUTE]);
  });

  it('resets on a success between failures', () => {
    const reset = nextEngineFailFastState(fail(fail(empty, 0), MINUTE), { kind: 'success' });
    expect(reset).toEqual(empty);
    expect(fail(reset, 2 * MINUTE).paused).toBe(false);
  });

  it('unpauses on clear', () => {
    const paused = fail(fail(fail(empty, 0), 1), 2);
    expect(paused.paused).toBe(true);
    expect(nextEngineFailFastState(paused, { kind: 'clear' })).toEqual(empty);
  });
});

describe('engineFailFastGuard store', () => {
  afterEach(() => { engineFailFastGuard.clear(); });

  it('pauses after three recorded failures and notifies subscribers on each change', () => {
    const listener = vi.fn();
    const unsubscribe = engineFailFastGuard.subscribe(listener);
    engineFailFastGuard.recordFailure(0);
    engineFailFastGuard.recordFailure(1);
    expect(engineFailFastGuard.isPaused()).toBe(false);
    engineFailFastGuard.recordFailure(2);
    expect(engineFailFastGuard.isPaused()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(3);
    engineFailFastGuard.clear();
    expect(engineFailFastGuard.isPaused()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(4);
    unsubscribe();
    engineFailFastGuard.recordFailure(3);
    expect(listener).toHaveBeenCalledTimes(4);
  });

  it('a success between failures keeps it unpaused', () => {
    engineFailFastGuard.recordFailure(0);
    engineFailFastGuard.recordFailure(1);
    engineFailFastGuard.recordSuccess();
    engineFailFastGuard.recordFailure(2);
    expect(engineFailFastGuard.isPaused()).toBe(false);
  });
});

describe('isEngineProviderFailure', () => {
  const base = { phase: 'failed', terminalReason: 'provider-unavailable', candidates: [], steps: [] } as unknown as GeneralImageTaskView;
  const candidate = { id: 'c1' } as GeneralImageCandidate;

  it('is true for a failed request the model provider could not serve', () => {
    expect(isEngineProviderFailure(base)).toBe(true);
  });

  it('is true for a refused turn that ended partial with nothing delivered', () => {
    expect(isEngineProviderFailure({ ...base, phase: 'partial' })).toBe(true);
  });

  it('is false for a partial with a candidate, other reasons, other phases or no view', () => {
    expect(isEngineProviderFailure({ ...base, phase: 'partial', candidates: [candidate] })).toBe(false);
    expect(isEngineProviderFailure({ ...base, terminalReason: 'internal' })).toBe(false);
    expect(isEngineProviderFailure({ ...base, terminalReason: null } as unknown as GeneralImageTaskView)).toBe(false);
    expect(isEngineProviderFailure({ ...base, phase: 'stopped' })).toBe(false);
    expect(isEngineProviderFailure(null)).toBe(false);
  });

  it('agrees with the panel\'s presented phase for every phase, with and without a result', () => {
    const phases = ['idle', 'planning', 'experimenting', 'reviewing', 'needs-input', 'ready', 'partial', 'unsupported', 'expired', 'stopped', 'held', 'failed', 'publishing', 'published'] as const;
    for (const phase of phases) for (const candidates of [[], [candidate]]) for (const steps of [[], [{}]]) {
      const view = { ...base, phase, candidates, steps } as unknown as GeneralImageTaskView;
      expect(isEngineProviderFailure(view)).toBe(generalImagePresentedPhase(view) === 'failed');
    }
  });
});
