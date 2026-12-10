import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageCandidate, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { generalImagePresentedPhase } from './generalImageRecoveryContext';
import { ENGINE_FAIL_FAST, engineFailFastGuard, engineProviderOutcome, isEngineProviderFailure, nextEngineFailFastState, type EngineFailFastState } from './engineFailFastGuard';

const MINUTE = 60_000;
const empty: EngineFailFastState = { failures: [], paused: false };
const fail = (state: EngineFailFastState, at: number) => nextEngineFailFastState(state, { kind: 'failure', at });

describe('nextEngineFailFastState', () => {
  it('pauses on the third failure inside the window, not before', () => {
    const two = fail(fail(empty, 0), MINUTE);
    expect(two.paused).toBe(false);
    expect(fail(two, 2 * MINUTE).paused).toBe(true);
    expect(ENGINE_FAIL_FAST).toEqual({ failures: 3, windowMs: 10 * MINUTE, pauseMs: MINUTE });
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
    // Stamps at or before now: a failure stamped in the future reads as a clock set back, which never pauses longer.
    const now = Date.now() - 10;
    engineFailFastGuard.recordFailure(now);
    engineFailFastGuard.recordFailure(now + 1);
    expect(engineFailFastGuard.isPaused()).toBe(false);
    engineFailFastGuard.recordFailure(now + 2);
    expect(engineFailFastGuard.isPaused()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(3);
    engineFailFastGuard.clear();
    expect(engineFailFastGuard.isPaused()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(4);
    unsubscribe();
    engineFailFastGuard.recordFailure(now + 3);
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

describe('engineFailFastGuard pause expiry (fix round 1)', () => {
  afterEach(() => { engineFailFastGuard.clear(); vi.useRealTimers(); });

  it('lifts the pause about a minute after the last failure and tells subscribers, as its copy promises', () => {
    vi.useFakeTimers();
    vi.setSystemTime(100 * MINUTE);
    const listener = vi.fn();
    const unsubscribe = engineFailFastGuard.subscribe(listener);
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    expect(engineFailFastGuard.isPaused()).toBe(true);
    vi.advanceTimersByTime(MINUTE - 1_000);
    expect(engineFailFastGuard.isPaused()).toBe(true);
    const before = listener.mock.calls.length;
    vi.advanceTimersByTime(1_000);
    expect(engineFailFastGuard.isPaused()).toBe(false);
    expect(listener.mock.calls.length).toBeGreaterThan(before);
    unsubscribe();
  });

  it('is not still paused an hour after the failures', () => {
    vi.useFakeTimers();
    vi.setSystemTime(100 * MINUTE);
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    vi.setSystemTime(160 * MINUTE);
    expect(engineFailFastGuard.isPaused()).toBe(false);
  });

  it('one more failure soon after the pause lifts pauses again (the streak is still inside the window)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(100 * MINUTE);
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    vi.advanceTimersByTime(2 * MINUTE);
    expect(engineFailFastGuard.isPaused()).toBe(false);
    engineFailFastGuard.recordFailure();
    expect(engineFailFastGuard.isPaused()).toBe(true);
  });
});

describe('engineFailFastGuard with a wall clock set back (fix round 3)', () => {
  afterEach(() => { engineFailFastGuard.clear(); vi.useRealTimers(); vi.restoreAllMocks(); });
  const trip = () => { engineFailFastGuard.recordFailure(); engineFailFastGuard.recordFailure(); engineFailFastGuard.recordFailure(); };

  for (const back of [50, 10_000, 90_000, 10 * MINUTE]) {
    it(`a clock set back ${back} ms keeps the pause, and lifts it pauseMs after the newest failure`, () => {
      vi.useFakeTimers();
      vi.setSystemTime(100 * MINUTE);
      const listener = vi.fn();
      const unsubscribe = engineFailFastGuard.subscribe(listener);
      trip();
      vi.setSystemTime(100 * MINUTE - back);
      expect(engineFailFastGuard.isPaused()).toBe(true);
      vi.advanceTimersByTime(ENGINE_FAIL_FAST.pauseMs - 1_000);
      expect(engineFailFastGuard.isPaused()).toBe(true);
      const before = listener.mock.calls.length;
      vi.advanceTimersByTime(1_000);
      expect(engineFailFastGuard.isPaused()).toBe(false);
      expect(listener.mock.calls.length).toBeGreaterThan(before);
      // The wall clock comes back inside the old window: the pause does not return.
      vi.advanceTimersByTime(back);
      expect(engineFailFastGuard.isPaused()).toBe(false);
      unsubscribe();
    });
  }

  it('a failure stamped after now (the clock went back between stamp and record) never pauses longer than pauseMs', () => {
    vi.useFakeTimers();
    vi.setSystemTime(100 * MINUTE);
    const at = 100 * MINUTE + 5 * MINUTE;
    engineFailFastGuard.recordFailure(at);
    engineFailFastGuard.recordFailure(at);
    engineFailFastGuard.recordFailure(at);
    expect(engineFailFastGuard.isPaused()).toBe(true);
    vi.advanceTimersByTime(ENGINE_FAIL_FAST.pauseMs);
    expect(engineFailFastGuard.isPaused()).toBe(false);
  });
});

describe('isEngineProviderFailure', () => {
  it('does not count a refusal of the request itself (fix round 1), only the provider failing', () => {
    const refused = { phase: 'failed', terminalReason: 'provider-unavailable', candidates: [], steps: [] } as unknown as GeneralImageTaskView;
    for (const cause of ['allowance-exhausted', 'request-too-large', 'schema-rejected', 'call-over-limit', 'provider-rejected'] as const) {
      expect(isEngineProviderFailure({ ...refused, modelRefusalCause: cause })).toBe(false);
      expect(isEngineProviderFailure({ ...refused, phase: 'partial', modelRefusalCause: cause })).toBe(false);
    }
    for (const cause of ['provider-unavailable', 'provider-auth', 'provider-rate-limited', 'provider-quota', 'turn-deadline', null] as const) {
      expect(isEngineProviderFailure({ ...refused, modelRefusalCause: cause })).toBe(true);
    }
  });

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

describe('engineProviderOutcome (fix round 1)', () => {
  const view = (patch: Partial<GeneralImageTaskView>) => ({ phase: 'ready', terminalReason: 'accepted', candidates: [{ id: 'c1' }], steps: [], modelCalls: 1, ...patch }) as unknown as GeneralImageTaskView;
  it('a delivered candidate the provider served is a success', () => {
    expect(engineProviderOutcome(view({}))).toBe('success');
    expect(engineProviderOutcome(view({ phase: 'published' }))).toBe('success');
  });
  it('an on-device task with no model call is neither', () => {
    expect(engineProviderOutcome(view({ modelCalls: 0 }))).toBeNull();
  });
  it('a result on show after the provider failed (a kept best-effort draft, Original compared, a follow-up that fell back) is neither (fix round 2)', () => {
    expect(engineProviderOutcome(view({ terminalReason: 'provider-unavailable' }))).toBeNull();
    expect(engineProviderOutcome(view({ phase: 'published', terminalReason: 'provider-unavailable' }))).toBeNull();
    expect(engineProviderOutcome(view({ terminalReason: 'provider-unavailable', modelRefusalCause: 'allowance-exhausted' }))).toBeNull();
  });
  it('says failure exactly when isEngineProviderFailure does, for every phase, result and reason (fix round 2)', () => {
    const phases = ['idle', 'planning', 'experimenting', 'reviewing', 'needs-input', 'ready', 'partial', 'unsupported', 'expired', 'stopped', 'held', 'failed', 'publishing', 'published'] as const;
    const reasons = ['provider-unavailable', 'accepted', 'source-changed', null] as const;
    let checked = 0;
    for (const phase of phases) for (const candidates of [[], [{ id: 'c1' }]]) for (const steps of [[], [{}]]) for (const terminalReason of reasons) {
      const each = view({ phase, candidates, steps, terminalReason } as unknown as Partial<GeneralImageTaskView>);
      expect(engineProviderOutcome(each) === 'failure').toBe(isEngineProviderFailure(each));
      checked += 1;
    }
    expect(checked).toBe(224);
  });
  it('running, stopped or no view is neither', () => {
    expect(engineProviderOutcome(view({ phase: 'planning', terminalReason: null }))).toBeNull();
    expect(engineProviderOutcome(view({ phase: 'stopped' }))).toBeNull();
    expect(engineProviderOutcome(null)).toBeNull();
  });
});
