import { afterEach, describe, expect, it, vi } from 'vitest';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { codexQuotaRefusal, createCodexQuotaPause, weeklyCodexUsedPercent } from './codexQuota';

vi.mock('node:timers/promises', () => ({
  setTimeout: (ms: number, value: undefined, { signal }: { signal: AbortSignal }) => new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve(value);
    }, ms);
    signal.addEventListener('abort', abort, { once: true });
  }),
}));

const usage = new GeneralImageModelTurnError('provider-refused', null, 'codex-cli:process:protocol-error:usageLimitExceeded', 'provider-rate-limited');

afterEach(() => vi.useRealTimers());

describe('Codex score quota pause', () => {
  it('reads the weekly Codex window by duration, even when the short window is full', () => {
    const burst = { windowDurationMins: 300, usedPercent: 100 };
    const week = { windowDurationMins: 10_080, usedPercent: 30 };
    expect(weeklyCodexUsedPercent({ rateLimits: { primary: week } })).toBe(30);
    expect(weeklyCodexUsedPercent({ rateLimitsByLimitId: {
      codex: { primary: burst, secondary: week },
      other: { primary: { ...week, usedPercent: 100 } },
    } })).toBe(30);
    expect(weeklyCodexUsedPercent({ rateLimits: { primary: burst } })).toBeNull();
  });

  it('holds peer dispatch and retries the original turn with 2, 5, then 10 minute pauses', async () => {
    vi.useFakeTimers();
    const signal = new AbortController().signal;
    const readWeekly = vi.fn().mockResolvedValue(30);
    const onPause = vi.fn();
    const onStop = vi.fn();
    const gate = createCodexQuotaPause({ signal, readWeekly, onPause, onStop });
    const original = vi.fn().mockRejectedValueOnce(usage).mockRejectedValueOnce(usage).mockRejectedValueOnce(usage).mockResolvedValue('recovered');
    const retry = gate.run(original, signal);
    await vi.advanceTimersByTimeAsync(0);
    const peer = vi.fn().mockResolvedValue('peer');
    const waiting = gate.run(peer, signal);
    expect(peer).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(119_999);
    expect(original).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(original).toHaveBeenCalledTimes(2);
    expect(peer).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(original).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(await retry).toBe('recovered');
    expect(await waiting).toBe('peer');
    expect(onPause.mock.calls).toEqual([[120_000, 30], [300_000, 30], [600_000, 30]]);
    expect(readWeekly).toHaveBeenCalledTimes(3);
    expect(onStop).not.toHaveBeenCalled();
  });

  it('shares one gauge read and releases an expired task without dropping the pause', async () => {
    vi.useFakeTimers();
    const run = new AbortController();
    const task = new AbortController();
    const readWeekly = vi.fn().mockResolvedValue(null);
    const onPause = vi.fn();
    const gate = createCodexQuotaPause({ signal: run.signal, readWeekly, onPause, onStop: vi.fn() });
    const aborted = new Error('Task expired.');
    const pending = expect(gate.run(async () => { throw usage; }, task.signal)).rejects.toBe(aborted);
    const peer = vi.fn().mockRejectedValueOnce(usage).mockResolvedValue('recovered');
    const retry = gate.run(peer, run.signal);
    await vi.advanceTimersByTimeAsync(0);
    task.abort(aborted);
    await pending;
    expect(onPause.mock.calls).toEqual([[120_000, null]]);
    expect(readWeekly).toHaveBeenCalledTimes(1);
    expect(peer).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(await retry).toBe('recovered');
  });

  it.each([
    ['weekly', usage, 100],
    ['billing', new GeneralImageModelTurnError('provider-refused', null, 'codex-cli:process:protocol-error:402', 'provider-rate-limited'), 30],
  ] as const)('stops dispatch on %s exhaustion', async (reason, refusal, used) => {
    const signal = new AbortController().signal;
    const readWeekly = vi.fn().mockResolvedValue(used);
    const onPause = vi.fn();
    const onStop = vi.fn();
    const gate = createCodexQuotaPause({ signal, readWeekly, onPause, onStop });
    const call = vi.fn().mockRejectedValueOnce(refusal);
    await expect(gate.run(call, signal)).rejects.toThrow();
    await expect(gate.run(call, signal)).rejects.toThrow();
    expect(call).toHaveBeenCalledTimes(1);
    expect(onStop).toHaveBeenCalledExactlyOnceWith(reason);
    expect(onPause).not.toHaveBeenCalled();
    expect(readWeekly).toHaveBeenCalledTimes(reason === 'weekly' ? 1 : 0);
  });
});

describe('codexQuotaRefusal', () => {
  it('reads both the quota and the rate-limit cause, billing only for a 402', () => {
    expect(codexQuotaRefusal(new GeneralImageModelTurnError('provider-refused', null, 'codex-cli:process:exit:402', 'provider-quota'))).toBe('billing');
    expect(codexQuotaRefusal(new GeneralImageModelTurnError('provider-refused', null, 'codex-cli:process:protocol-error:usageLimitExceeded', 'provider-quota'))).toBe('usage');
    expect(codexQuotaRefusal(usage)).toBe('usage');
    expect(codexQuotaRefusal(new GeneralImageModelTurnError('provider-refused', null, 'codex-cli:process:exit', 'provider-unavailable'))).toBeNull();
  });
});
