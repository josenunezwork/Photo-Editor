import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageCandidate, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import type { GeneralImageProviderState } from '@/lib/automation/generalImage/providerState';
import { generalImagePresentedPhase } from './generalImageRecoveryContext';
import { GeneralImageModelTurnError, GeneralImageUnsentModelRequestError } from '@/lib/automation/generalImage/errors';
import { ENGINE_FAIL_FAST, engineErrorLimit, engineFailFastGuard, engineProviderOutcome, engineStopLimit, isEngineProviderError, isEngineProviderFailure, nextEngineFailFastState, type EngineFailFastState } from './engineFailFastGuard';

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
    for (const cause of ['allowance-exhausted', 'request-too-large', 'schema-rejected', 'call-over-limit', 'provider-rejected', 'provider-quota'] as const) {
      expect(isEngineProviderFailure({ ...refused, modelRefusalCause: cause })).toBe(false);
      expect(isEngineProviderFailure({ ...refused, phase: 'partial', modelRefusalCause: cause })).toBe(false);
    }
    for (const cause of ['provider-unavailable', 'provider-auth', 'provider-rate-limited'] as const) {
      expect(isEngineProviderFailure({ ...refused, modelRefusalCause: cause })).toBe(true);
    }
  });

  it('counts only a provider cause, or no cause while the engine\'s status header says the provider is limited (round 4)', () => {
    const refused = { phase: 'failed', terminalReason: 'provider-unavailable', candidates: [], steps: [] } as unknown as GeneralImageTaskView;
    // A program task's own error, a request the browser never sent, a routing change: no cause, provider not limited.
    expect(isEngineProviderFailure({ ...refused, modelRefusalCause: null })).toBe(false);
    expect(isEngineProviderFailure(refused)).toBe(false);
    expect(isEngineProviderFailure({ ...refused, modelRefusalCause: 'turn-deadline' })).toBe(false);
    // The worker said the provider is unavailable without a cause, and its status header names a quota, rate limit,
    // sign-out or halt.
    expect(isEngineProviderFailure({ ...refused, modelRefusalCause: null }, true)).toBe(true);
    // A request-level refusal stays uncounted whatever the header says.
    expect(isEngineProviderFailure({ ...refused, modelRefusalCause: 'allowance-exhausted' }, true)).toBe(false);
  });

  const base = { phase: 'failed', terminalReason: 'provider-unavailable', modelRefusalCause: 'provider-unavailable', candidates: [], steps: [] } as unknown as GeneralImageTaskView;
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
  const view = (patch: Partial<GeneralImageTaskView>) => ({ phase: 'ready', terminalReason: 'accepted', modelRefusalCause: 'provider-rate-limited', candidates: [{ id: 'c1' }], steps: [], modelCalls: 1, ...patch }) as unknown as GeneralImageTaskView;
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
  it('a candidate or a question the provider made is a success too (round 5)', () => {
    expect(engineProviderOutcome(view({ phase: 'partial', terminalReason: 'accepted' }))).toBe('success');
    expect(engineProviderOutcome(view({ phase: 'needs-input', terminalReason: null, candidates: [], question: { text: 'Which sign?', options: [] } } as unknown as Partial<GeneralImageTaskView>))).toBe('success');
    expect(engineProviderOutcome(view({ phase: 'needs-input', terminalReason: null, candidates: [], question: { text: 'Which sign?', options: [] }, modelCalls: 0 } as unknown as Partial<GeneralImageTaskView>))).toBeNull();
    expect(engineProviderOutcome(view({ phase: 'partial', terminalReason: 'provider-unavailable' }))).toBeNull();
  });
  it('running, stopped or no view is neither', () => {
    expect(engineProviderOutcome(view({ phase: 'planning', terminalReason: null }))).toBeNull();
    expect(engineProviderOutcome(view({ phase: 'stopped' }))).toBeNull();
    expect(engineProviderOutcome(null)).toBeNull();
  });
});

describe('isEngineProviderError: what a start that throws counts (round 4)', () => {
  it('counts a provider cause or the worker saying the provider is unavailable', () => {
    expect(isEngineProviderError(new GeneralImageModelTurnError('model-provider-unavailable'))).toBe(true);
    expect(isEngineProviderError(new GeneralImageModelTurnError('provider-refused', null, null, 'provider-auth'))).toBe(true);
    expect(isEngineProviderError(Object.assign(new Error('admission'), { reason: 'provider-unavailable', refusalCause: 'provider-rate-limited' }))).toBe(true);
  });
  it('does not count a local bug, a capture or read failure, an unsent request or a request-level refusal', () => {
    expect(isEngineProviderError(new Error('worker down'))).toBe(false);
    expect(isEngineProviderError(new TypeError('x is undefined'))).toBe(false);
    expect(isEngineProviderError(new GeneralImageUnsentModelRequestError('invalid-request'))).toBe(false);
    expect(isEngineProviderError(new GeneralImageUnsentModelRequestError('transport-mismatch'))).toBe(false);
    expect(isEngineProviderError(new GeneralImageModelTurnError('routing-policy-changed'))).toBe(false);
    expect(isEngineProviderError(new GeneralImageModelTurnError('provider-refused', null, null, 'request-too-large'))).toBe(false);
    expect(isEngineProviderError(null)).toBe(false);
    expect(isEngineProviderError('quota')).toBe(false);
  });
});

describe('engineFailFastGuard clock (round 4)', () => {
  afterEach(() => { engineFailFastGuard.clear(); vi.useRealTimers(); });
  const fakeClocks = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] });

  it('failures stamped before a clock set back leave the window windowMs of real time later (postcheck A2)', () => {
    fakeClocks();
    vi.setSystemTime(500 * MINUTE);
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    vi.setSystemTime(500 * MINUTE - 180 * MINUTE);
    vi.advanceTimersByTime(ENGINE_FAIL_FAST.windowMs);
    engineFailFastGuard.recordFailure();
    expect(engineFailFastGuard.isPaused()).toBe(false);
  });

  it('failures hours apart in real time do not count as one streak after a clock set back (postcheck A)', () => {
    fakeClocks();
    vi.setSystemTime(500 * MINUTE);
    engineFailFastGuard.recordFailure();
    vi.advanceTimersByTime(MINUTE);
    engineFailFastGuard.recordFailure();
    vi.advanceTimersByTime(50 * MINUTE);
    vi.setSystemTime(Date.now() - 60 * MINUTE);
    engineFailFastGuard.recordFailure();
    expect(engineFailFastGuard.isPaused()).toBe(false);
  });

  it('a failure stamped in the future is clamped to now and leaves the window on time', () => {
    fakeClocks();
    vi.setSystemTime(500 * MINUTE);
    engineFailFastGuard.recordFailure(Date.now() + 60 * MINUTE);
    engineFailFastGuard.recordFailure(Date.now() + 60 * MINUTE);
    vi.advanceTimersByTime(ENGINE_FAIL_FAST.windowMs);
    engineFailFastGuard.recordFailure();
    expect(engineFailFastGuard.isPaused()).toBe(false);
  });

  it('a read after a forward jump notifies subscribers without waiting for the timer (postcheck clock forward)', async () => {
    fakeClocks();
    vi.setSystemTime(500 * MINUTE);
    const listener = vi.fn();
    const unsubscribe = engineFailFastGuard.subscribe(listener);
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    expect(engineFailFastGuard.isPaused()).toBe(true);
    listener.mockClear();
    vi.advanceTimersByTime(5_000);
    vi.setSystemTime(Date.now() + 60 * MINUTE);
    expect(engineFailFastGuard.isPaused()).toBe(false);
    await Promise.resolve();
    expect(listener).toHaveBeenCalledTimes(1);
    // Reading again with nothing new to say notifies no one.
    expect(engineFailFastGuard.isPaused()).toBe(false);
    await Promise.resolve();
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it('a lift by a clock set forward is latched: setting the clock back does not pause again (round 5, Sonnet 5b)', async () => {
    fakeClocks();
    vi.setSystemTime(500 * MINUTE);
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    vi.advanceTimersByTime(5_000);
    vi.setSystemTime(Date.now() + 60 * MINUTE);
    expect(engineFailFastGuard.isPaused()).toBe(false);
    await Promise.resolve();
    vi.setSystemTime(Date.now() - 60 * MINUTE);
    vi.advanceTimersByTime(1_000);
    expect(engineFailFastGuard.isPaused()).toBe(false);
    // The streak is still inside the window: one new failure pauses again.
    engineFailFastGuard.recordFailure();
    expect(engineFailFastGuard.isPaused()).toBe(true);
  });

  it('a lift by the timer is latched too: a clock set back after it does not pause again (round 5)', () => {
    fakeClocks();
    vi.setSystemTime(500 * MINUTE);
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    vi.advanceTimersByTime(ENGINE_FAIL_FAST.pauseMs + 1);
    vi.setSystemTime(Date.now() - 30 * MINUTE);
    expect(engineFailFastGuard.isPaused()).toBe(false);
  });

  it('a clock set forward between failures does not drop the streak: the window is real elapsed time (round 5, Sonnet 5c)', () => {
    fakeClocks();
    vi.setSystemTime(500 * MINUTE);
    engineFailFastGuard.recordFailure();
    engineFailFastGuard.recordFailure();
    vi.setSystemTime(Date.now() + 11 * MINUTE);
    vi.advanceTimersByTime(1_000);
    engineFailFastGuard.recordFailure();
    expect(engineFailFastGuard.isPaused()).toBe(true);
  });
});

describe('a used-up plan the engine named', () => {
  afterEach(() => { engineFailFastGuard.recordSuccess(); vi.useRealTimers(); });
  const failThrice = () => { for (let failure = 0; failure < ENGINE_FAIL_FAST.failures; failure += 1) engineFailFastGuard.recordFailure(); };
  const stopped = { phase: 'failed', terminalReason: 'provider-unavailable', modelRefusalCause: null, candidates: [], steps: [], modelCalls: 1 } as unknown as GeneralImageTaskView;

  it('is its own outcome and never a failure, whether the stop has the problem or only the cause', () => {
    const engineProblem = { kind: 'usage-limit', tool: 'claude-cli' } as const;
    expect(engineProviderOutcome({ ...stopped, modelRefusalCause: 'provider-quota' })).toBe('limit');
    expect(engineProviderOutcome({ ...stopped, engineProblem })).toBe('limit');
    expect(engineProviderOutcome({ ...stopped, phase: 'partial', candidates: [{ id: 'c1' } as GeneralImageCandidate], engineProblem })).toBe('limit');
    // A result delivered since: what an earlier stop said does not name this end.
    expect(engineProviderOutcome({ ...stopped, phase: 'ready', terminalReason: 'accepted', engineProblem })).toBe('success');
    expect(isEngineProviderError(new GeneralImageModelTurnError('provider-refused', null, null, 'provider-quota'))).toBe(false);
  });

  it('has the time its own stop gave, or none', () => {
    const until = Date.now() + 5 * MINUTE;
    expect(engineStopLimit({ ...stopped, engineProblem: { kind: 'usage-limit', until } })?.until).toBe(until);
    expect(engineErrorLimit(Object.assign(new Error('refused'), { problem: { kind: 'usage-limit', until } }))?.until).toBe(until);
    expect(engineStopLimit({ ...stopped, modelRefusalCause: 'provider-quota' })).toEqual({});
    expect(engineErrorLimit(new GeneralImageModelTurnError('provider-refused', null, null, 'provider-quota'))).toEqual({});
    expect(engineStopLimit({ ...stopped, engineProblem: { kind: 'offline' } })).toBeNull();
    for (const other of [null, new Error('a local bug'), new GeneralImageModelTurnError('model-provider-unavailable')]) expect(engineErrorLimit(other)).toBeNull();
  });

  it('is known from the engine’s status too, as when another tab used the plan up, for as long as the status says so', () => {
    const until = Date.now() + 120 * MINUTE, says = (state: GeneralImageProviderState | null) => engineFailFastGuard.hearStatus('engine-1', state);
    failThrice();
    says({ kind: 'rate-limited', since: 1 });
    expect(engineFailFastGuard.isPaused()).toBe(true);
    says({ kind: 'quota', since: 1, until });
    failThrice();
    expect(engineFailFastGuard.isPaused()).toBe(false);
    expect(engineFailFastGuard.limit()?.until).toBe(until);
    // Each status read says it again, which is no news.
    const listener = vi.fn(), unsubscribe = engineFailFastGuard.subscribe(listener);
    says({ kind: 'quota', since: 1, until });
    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
    says(null);
    expect(engineFailFastGuard.limit()).toBeNull();
    failThrice();
    // A status whose own time has come says nothing any more.
    says({ kind: 'quota', since: 1, until: Date.now() - 1 });
    expect(engineFailFastGuard.isPaused()).toBe(true);
  });

  it('ends a pause, starts none while it is on, and tells readers the moment the plan is back', () => {
    vi.useFakeTimers();
    vi.setSystemTime(100 * MINUTE);
    failThrice();
    expect(engineFailFastGuard.isPaused()).toBe(true);
    const until = Date.now() + 120 * MINUTE;
    engineFailFastGuard.recordLimit('engine-1', until);
    expect(engineFailFastGuard.isPaused()).toBe(false);
    failThrice();
    expect(engineFailFastGuard.isPaused()).toBe(false);
    const listener = vi.fn();
    const unsubscribe = engineFailFastGuard.subscribe(listener);
    vi.advanceTimersByTime(120 * MINUTE - 1);
    expect(engineFailFastGuard.limit()?.until).toBe(until);
    expect(listener).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(engineFailFastGuard.limit()).toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    // Back is back: a clock set back afterwards does not bring the limit back, and the guard counts again.
    vi.setSystemTime(until - 60 * MINUTE);
    expect(engineFailFastGuard.limit()).toBeNull();
    failThrice();
    expect(engineFailFastGuard.isPaused()).toBe(true);
  });

  it.each([['with a time', 120 * MINUTE], ['without one', null]])('%s goes early only when the engine serves a request or another engine answers', (_, ahead) => {
    const name = () => engineFailFastGuard.recordLimit('engine-1', ahead === null ? undefined : Date.now() + ahead);
    name();
    const named = engineFailFastGuard.limit();
    // Neither another kind of failure, nor the provider being ready again, nor what its status says makes the plan come back.
    failThrice();
    engineFailFastGuard.clear();
    engineFailFastGuard.hearStatus('engine-1', null);
    engineFailFastGuard.hearStatus('engine-1', { kind: 'quota', since: 1, until: Date.now() + MINUTE });
    expect(engineFailFastGuard.limit()).toBe(named);
    expect(engineFailFastGuard.isPaused()).toBe(false);
    engineFailFastGuard.hearStatus('engine-2', null);
    expect(engineFailFastGuard.limit()).toBeNull();
    name();
    engineFailFastGuard.recordSuccess();
    expect(engineFailFastGuard.limit()).toBeNull();
  });
});
