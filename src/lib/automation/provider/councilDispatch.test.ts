import { describe, expect, it } from 'vitest';

import {
  COUNCIL_CALL_REFUSALS_V1,
  CouncilCallRefusedError,
  MAX_COUNCIL_CALLS_V1,
  councilDispatchSummaryV1,
  dispatchCouncilCallsV1,
  type CouncilCallV1,
} from './councilDispatch';

function call(overrides: Partial<CouncilCallV1> = {}): CouncilCallV1 {
  return {
    callId: 'call-a',
    maxOutputTokens: 8_000,
    model: 'claude-opus-5',
    provider: 'anthropic',
    role: 'art-director',
    timeoutMs: 5_000,
    ...overrides,
  };
}

const THREE: readonly CouncilCallV1[] = [
  call({ callId: 'call-a', role: 'art-director' }),
  call({ callId: 'call-b', provider: 'openai', role: 'layout-type' }),
  call({ callId: 'call-c', provider: 'gemini', role: 'production' }),
];

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

/** Sleeps unless the call's own signal fires first; clears its timer either way. */
function abortableDelay(signal: AbortSignal, ms: number): Promise<void> {
  if (signal.aborted) return Promise.reject(signal.reason as Error);
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason as Error); }, { once: true });
  });
}

describe('council dispatch', () => {
  it('reports two of three as a partial success rather than an error', async () => {
    const report = await dispatchCouncilCallsV1<string>({
      calls: THREE,
      run: async ({ call: pending }) => {
        if (pending.callId === 'call-b') throw new CouncilCallRefusedError('provider-refused');
        return pending.callId + '-direction';
      },
    });

    expect(report.outcome).toBe('partial');
    expect(report.fulfilledCount).toBe(2);
    expect(report.refusedCount).toBe(1);
    expect(councilDispatchSummaryV1(report)).toBe('2 of 3 directions valid');
    expect(report.calls.map((entry) => entry.status)).toEqual(['fulfilled', 'refused', 'fulfilled']);
    expect(report.calls[1]).toMatchObject({ refusal: 'provider-refused', value: null });
    expect(report.calls[0].value).toBe('call-a-direction');
  });

  it('names complete and empty outcomes honestly', async () => {
    const complete = await dispatchCouncilCallsV1<number>({ calls: THREE, run: async () => 1 });
    expect(complete.outcome).toBe('complete');
    expect(councilDispatchSummaryV1(complete)).toBe('3 of 3 directions valid');

    const empty = await dispatchCouncilCallsV1<number>({
      calls: THREE,
      run: async () => { throw new CouncilCallRefusedError('structured-output-invalid'); },
    });
    expect(empty.outcome).toBe('empty');
    expect(empty.fulfilledCount).toBe(0);
    expect(empty.calls.every((entry) => entry.refusal === 'structured-output-invalid')).toBe(true);
  });

  /**
   * The council's presentation order is its declaration order. If completion
   * order leaked through, the same brief would present its directions in a
   * different order on every run and a digest over the set would be unstable.
   */
  it('reports in declaration order even when completion order is reversed', async () => {
    const completed: string[] = [];
    const report = await dispatchCouncilCallsV1<string>({
      calls: THREE,
      run: async ({ call: pending }) => {
        const waits: Record<string, number> = { 'call-a': 30, 'call-b': 15, 'call-c': 0 };
        await delay(waits[pending.callId]);
        completed.push(pending.callId);
        return pending.callId;
      },
    });

    expect(completed).toEqual(['call-c', 'call-b', 'call-a']);
    expect(report.calls.map((entry) => entry.callId)).toEqual(['call-a', 'call-b', 'call-c']);
    expect(report.calls.map((entry) => entry.value)).toEqual(['call-a', 'call-b', 'call-c']);
  });

  it('runs the calls concurrently by default and respects a concurrency bound', async () => {
    const track = (): { peak: () => number; run: () => Promise<number> } => {
      let live = 0;
      let peak = 0;
      return {
        peak: () => peak,
        run: async () => {
          live += 1;
          peak = Math.max(peak, live);
          await delay(10);
          live -= 1;
          return 1;
        },
      };
    };

    const parallel = track();
    await dispatchCouncilCallsV1({ calls: THREE, run: parallel.run });
    expect(parallel.peak()).toBe(3);

    const serial = track();
    await dispatchCouncilCallsV1({ calls: THREE, maxConcurrency: 1, run: serial.run });
    expect(serial.peak()).toBe(1);
  });

  it('refuses only the call that blew its own latency budget', async () => {
    const report = await dispatchCouncilCallsV1<string>({
      calls: [
        call({ callId: 'call-slow', timeoutMs: 10 }),
        call({ callId: 'call-fast', role: 'production', timeoutMs: 5_000 }),
      ],
      run: async ({ call: pending, signal }) => {
        if (pending.callId === 'call-fast') return 'fast';
        await abortableDelay(signal, 2_000);
        return 'slow';
      },
    });

    expect(report.calls[0]).toMatchObject({ callId: 'call-slow', refusal: 'timeout', status: 'refused' });
    expect(report.calls[1]).toMatchObject({ callId: 'call-fast', status: 'fulfilled', value: 'fast' });
    expect(report.outcome).toBe('partial');
  });

  it('reports a dispatch-wide cancellation as cancelled, not as a transport failure', async () => {
    const controller = new AbortController();
    controller.abort();
    const report = await dispatchCouncilCallsV1<string>({
      calls: THREE,
      run: async ({ signal }) => {
        await abortableDelay(signal, 2_000);
        return 'never';
      },
      signal: controller.signal,
    });
    // An already-aborted dispatch signal must reach every call immediately, and
    // must be distinguishable from a call blowing its own latency budget.
    expect(report.calls.every((entry) => entry.refusal === 'cancelled')).toBe(true);
    expect(report.outcome).toBe('empty');
    // Nothing was spent: a cancelled dispatch must not issue provider requests.
    expect(report.telemetry.requestCount).toBe(0);
  });

  /**
   * The dispatcher deliberately does not interpret vendor error types, so an
   * unclassified throw is `transport-failed` — and, critically, none of the
   * thrown message survives into the report. A council that leaked provider
   * prose here would have re-opened the free-text channel ADR 0041 closes.
   */
  it('classifies an unrecognised throw as transport-failed and keeps its text out of the report', async () => {
    const report = await dispatchCouncilCallsV1<string>({
      calls: [call()],
      run: async () => { throw new Error('anthropic said: your brief mentions a competitor'); },
    });
    expect(report.calls[0].refusal).toBe('transport-failed');
    expect(JSON.stringify(report)).not.toContain('competitor');
    for (const entry of report.calls) {
      expect(entry.refusal === null || COUNCIL_CALL_REFUSALS_V1.includes(entry.refusal)).toBe(true);
    }
  });

  it('accumulates per-call telemetry and totals it without letting it change a status', async () => {
    let clock = 1_000;
    const report = await dispatchCouncilCallsV1<string>({
      calls: [call({ callId: 'call-a' }), call({ callId: 'call-b', role: 'production' })],
      now: () => { clock += 25; return clock; },
      run: async ({ call: pending, reportUsage }) => {
        reportUsage({ cacheCreationInputTokens: 1, cacheReadInputTokens: 2, inputTokens: 100, outputTokens: 10 });
        reportUsage({ cacheCreationInputTokens: 0, cacheReadInputTokens: 0, inputTokens: 50, outputTokens: 5 });
        return pending.callId;
      },
    });

    expect(report.calls[0].telemetry).toMatchObject({
      cacheCreationInputTokens: 1, cacheReadInputTokens: 2, inputTokens: 150, outputTokens: 15, requestCount: 2,
    });
    expect(report.telemetry).toMatchObject({ inputTokens: 300, outputTokens: 30, requestCount: 4 });
    // Wall clock, not a sum: parallel calls are waited on together, so the
    // dispatch latency is the slowest call rather than the total of all of them.
    const perCall = report.calls.map((entry) => entry.telemetry.latencyMs);
    expect(report.telemetry.latencyMs).toBe(Math.max(...perCall));
    expect(report.telemetry.latencyMs).toBeLessThan(perCall.reduce((sum, value) => sum + value, 0));
    // Spending is recorded; it never buys or costs a different status.
    expect(report.calls.every((entry) => entry.status === 'fulfilled')).toBe(true);
  });

  it('ignores a malformed usage report rather than corrupting the totals', async () => {
    const report = await dispatchCouncilCallsV1<string>({
      calls: [call()],
      run: async ({ reportUsage }) => {
        reportUsage({ cacheCreationInputTokens: 0, cacheReadInputTokens: 0, inputTokens: -5, outputTokens: 1.5 });
        return 'ok';
      },
    });
    expect(report.calls[0].telemetry).toMatchObject({ inputTokens: 0, outputTokens: 0, requestCount: 1 });
    expect(report.calls[0].status).toBe('fulfilled');
  });

  it('throws for a malformed call list, which is a caller bug rather than an outcome', async () => {
    const run = async (): Promise<string> => 'x';
    await expect(dispatchCouncilCallsV1({ calls: [], run })).rejects.toThrow('at least one call');
    await expect(dispatchCouncilCallsV1({ calls: [call(), call()], run })).rejects.toThrow('must be unique');
    await expect(dispatchCouncilCallsV1({
      calls: Array.from({ length: MAX_COUNCIL_CALLS_V1 + 1 }, (_, index) => call({ callId: 'call-' + index.toString() })),
      run,
    })).rejects.toThrow('at most 5 calls');
    await expect(dispatchCouncilCallsV1({ calls: [call({ callId: 'Call A' })], run })).rejects.toThrow('closed id charset');
    await expect(dispatchCouncilCallsV1({ calls: [call({ role: 'Art Director' })], run })).rejects.toThrow('closed id charset');
    await expect(dispatchCouncilCallsV1({ calls: [call({ timeoutMs: 0 })], run })).rejects.toThrow('bounded positive integers');
    await expect(dispatchCouncilCallsV1({ calls: [call({ maxOutputTokens: 0 })], run })).rejects.toThrow('bounded positive integers');
    await expect(dispatchCouncilCallsV1({ calls: [call()], maxConcurrency: 0, run })).rejects.toThrow('positive integer');
  });

  it('freezes the report so a consumer cannot rewrite an outcome in place', async () => {
    const report = await dispatchCouncilCallsV1<string>({ calls: [call()], run: async () => 'ok' });
    expect(Object.isFrozen(report)).toBe(true);
    expect(Object.isFrozen(report.calls)).toBe(true);
    expect(Object.isFrozen(report.calls[0])).toBe(true);
    expect(Object.isFrozen(report.calls[0].telemetry)).toBe(true);
  });
});
