/**
 * Council-shaped dispatch: N independent, role-scoped provider calls (DT5).
 *
 * The existing transports are one-request-at-a-time responders, which is the
 * right shape for a single planning turn and the wrong shape for a council. A
 * council is N calls that must be *independent* — one role's failure must not
 * cancel, delay, or contaminate another's — and whose combined result is a
 * count, not a boolean.
 *
 * Three properties are load-bearing:
 *
 * 1. **Partial success is an outcome, not an error.** Two of three directions
 *    arriving is a real, reportable result; the person is told "2 of 3" rather
 *    than shown a failure. This function therefore never throws for a refused
 *    call. It throws only for a malformed *call list* — a duplicate id, an
 *    empty list, a nonsense budget — because that is a programming error in the
 *    caller, not an outcome of the world.
 * 2. **Ordering is by declaration, never by completion.** Otherwise the same
 *    council would present its directions in a different order on every run,
 *    and a digest over the result set would be unstable.
 * 3. **Telemetry is cost, never authority** (ADR 0025). Latency and token
 *    counts are recorded and totalled, and nothing here reads them back to
 *    decide a status, an order, or a value. Spending more can never buy a
 *    different outcome.
 *
 * Authority: none. ADR 0041 — the calls this schedules are propose-only.
 * Node/loopback only; a browser path must not import it.
 */
import type { AutomationProvider } from './providerModelSelection';

/** Default 3, at most 5 — the north star's council size. */
export const MAX_COUNCIL_CALLS_V1 = 5;
export const MAX_COUNCIL_CALL_TIMEOUT_MS_V1 = 600_000;
export const MAX_COUNCIL_CALL_OUTPUT_TOKENS_V1 = 128_000;

const COUNCIL_ID_PATTERN = /^[a-z][a-z0-9-]{0,31}$/u;

/**
 * The closed refusal vocabulary. A report never carries provider prose, a
 * status line, a stack, or a model id beyond the one the caller declared —
 * a council that leaked provider text here would have re-opened the free-text
 * channel ADR 0041 closes.
 */
export const COUNCIL_CALL_REFUSALS_V1 = [
  'timeout',
  'cancelled',
  'transport-failed',
  'provider-refused',
  'structured-output-invalid',
  'budget-exhausted',
] as const;
export type CouncilCallRefusalV1 = (typeof COUNCIL_CALL_REFUSALS_V1)[number];

/**
 * The way a runner reports a classified failure. Anything else a runner throws
 * is reported as `transport-failed`: the dispatcher deliberately does not try
 * to interpret vendor error types, so a runner that knows a Gemini or Anthropic
 * terminal error means "the provider declined" must say so by throwing this.
 */
export class CouncilCallRefusedError extends Error {
  readonly code: CouncilCallRefusalV1;

  constructor(code: CouncilCallRefusalV1) {
    super('Council call refused: ' + code);
    this.name = 'CouncilCallRefusedError';
    this.code = code;
  }
}

export interface CouncilCallUsageV1 {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadInputTokens: number;
  readonly cacheCreationInputTokens: number;
}

export interface CouncilCallV1 {
  /** Stable, unique within the dispatch; closed charset so it can key a digest. */
  readonly callId: string;
  readonly role: string;
  readonly provider: AutomationProvider;
  readonly model: string | null;
  /** Per-call cost budget the runner is expected to spend against. */
  readonly maxOutputTokens: number;
  /** Per-call latency budget, enforced here with an AbortSignal. */
  readonly timeoutMs: number;
}

export interface CouncilCallContextV1 {
  readonly call: CouncilCallV1;
  /** Aborts on this call's own timeout or on the dispatch-wide signal. */
  readonly signal: AbortSignal;
  /** Call once per provider request; accumulates this call's cost telemetry. */
  readonly reportUsage: (usage: CouncilCallUsageV1) => void;
}

export type CouncilCallRunnerV1<TResult> = (context: CouncilCallContextV1) => Promise<TResult>;

export interface CouncilCallTelemetryV1 extends CouncilCallUsageV1 {
  readonly latencyMs: number;
  readonly requestCount: number;
}

export interface CouncilCallReportV1<TResult> {
  readonly callId: string;
  readonly role: string;
  readonly provider: AutomationProvider;
  readonly model: string | null;
  readonly status: 'fulfilled' | 'refused';
  readonly value: TResult | null;
  readonly refusal: CouncilCallRefusalV1 | null;
  readonly telemetry: CouncilCallTelemetryV1;
}

export type CouncilDispatchOutcomeV1 = 'complete' | 'partial' | 'empty';

export interface CouncilDispatchReportV1<TResult> {
  /** Declaration order, always. */
  readonly calls: readonly CouncilCallReportV1<TResult>[];
  readonly fulfilledCount: number;
  readonly refusedCount: number;
  readonly outcome: CouncilDispatchOutcomeV1;
  readonly telemetry: CouncilCallTelemetryV1;
}

export interface CouncilDispatchOptionsV1<TResult> {
  readonly calls: readonly CouncilCallV1[];
  readonly run: CouncilCallRunnerV1<TResult>;
  /** Bounded fan-out; defaults to running every declared call at once. */
  readonly maxConcurrency?: number;
  /** Cancels every in-flight call; each reports `cancelled`. */
  readonly signal?: AbortSignal;
  /** Injectable monotonic clock for deterministic latency assertions in tests. */
  readonly now?: () => number;
}

const ZERO_USAGE: CouncilCallUsageV1 = Object.freeze({
  cacheCreationInputTokens: 0,
  cacheReadInputTokens: 0,
  inputTokens: 0,
  outputTokens: 0,
});

function nonNegativeCount(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function assertCallList(calls: readonly CouncilCallV1[]): void {
  if (calls.length === 0) throw new TypeError('A council dispatch needs at least one call.');
  if (calls.length > MAX_COUNCIL_CALLS_V1) throw new TypeError('A council dispatch admits at most 5 calls.');
  const ids = new Set<string>();
  for (const call of calls) {
    if (!COUNCIL_ID_PATTERN.test(call.callId)) throw new TypeError('Council call ids use the closed id charset.');
    if (!COUNCIL_ID_PATTERN.test(call.role)) throw new TypeError('Council roles use the closed id charset.');
    if (ids.has(call.callId)) throw new TypeError('Council call ids must be unique.');
    ids.add(call.callId);
    if (!Number.isSafeInteger(call.timeoutMs) || call.timeoutMs <= 0 || call.timeoutMs > MAX_COUNCIL_CALL_TIMEOUT_MS_V1) {
      throw new TypeError('Council call timeouts are bounded positive integers.');
    }
    if (!Number.isSafeInteger(call.maxOutputTokens) || call.maxOutputTokens <= 0
      || call.maxOutputTokens > MAX_COUNCIL_CALL_OUTPUT_TOKENS_V1) {
      throw new TypeError('Council call output budgets are bounded positive integers.');
    }
  }
}

function refusedReport<TResult>(call: CouncilCallV1, refusal: CouncilCallRefusalV1): CouncilCallReportV1<TResult> {
  return Object.freeze({
    callId: call.callId,
    model: call.model,
    provider: call.provider,
    refusal,
    role: call.role,
    status: 'refused',
    telemetry: Object.freeze({ ...ZERO_USAGE, latencyMs: 0, requestCount: 0 }),
    value: null,
  } as const);
}

interface MutableUsage {
  cacheCreationInputTokens: number;
  cacheReadInputTokens: number;
  inputTokens: number;
  outputTokens: number;
  requestCount: number;
}

async function runOneCall<TResult>(
  call: CouncilCallV1,
  options: CouncilDispatchOptionsV1<TResult>,
  now: () => number,
): Promise<CouncilCallReportV1<TResult>> {
  const usage: MutableUsage = {
    cacheCreationInputTokens: 0, cacheReadInputTokens: 0, inputTokens: 0, outputTokens: 0, requestCount: 0,
  };
  // An already-cancelled dispatch never reaches the runner at all. Handing a
  // pre-aborted signal to a runner and hoping it checks is how a "cancelled"
  // council still spends a provider request.
  if (options.signal?.aborted) return refusedReport(call, 'cancelled');

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException('Council call exceeded its latency budget.', 'TimeoutError'));
  }, call.timeoutMs);
  // A pending council timer must never hold a Node process (or a test run) open.
  (timer as unknown as { unref?: () => void }).unref?.();
  const cancel = (): void => controller.abort(new DOMException('Council dispatch was cancelled.', 'AbortError'));
  options.signal?.addEventListener('abort', cancel, { once: true });

  const startedAt = now();
  let value: TResult | null = null;
  let refusal: CouncilCallRefusalV1 | null = null;
  try {
    value = await options.run({
      call,
      reportUsage: (reported) => {
        usage.requestCount += 1;
        usage.inputTokens += nonNegativeCount(reported.inputTokens);
        usage.outputTokens += nonNegativeCount(reported.outputTokens);
        usage.cacheReadInputTokens += nonNegativeCount(reported.cacheReadInputTokens);
        usage.cacheCreationInputTokens += nonNegativeCount(reported.cacheCreationInputTokens);
      },
      signal: controller.signal,
    });
  } catch (error) {
    // Order matters: an explicit runner classification wins, then this
    // dispatcher's own two causes, then the honest catch-all. Nothing here
    // reads the error's message, so provider prose cannot reach the report.
    refusal = error instanceof CouncilCallRefusedError ? error.code
      : timedOut ? 'timeout'
        : options.signal?.aborted === true ? 'cancelled'
          : 'transport-failed';
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', cancel);
  }
  const latencyMs = Math.max(0, Math.round(now() - startedAt));

  return Object.freeze({
    callId: call.callId,
    model: call.model,
    provider: call.provider,
    refusal,
    role: call.role,
    status: refusal === null ? 'fulfilled' : 'refused',
    telemetry: Object.freeze({
      cacheCreationInputTokens: usage.cacheCreationInputTokens,
      cacheReadInputTokens: usage.cacheReadInputTokens,
      inputTokens: usage.inputTokens,
      latencyMs,
      outputTokens: usage.outputTokens,
      requestCount: usage.requestCount,
    }),
    value: refusal === null ? value : null,
  } as const);
}

/**
 * Runs every declared call, bounded by `maxConcurrency`, and reports them in
 * declaration order. Never throws for a provider outcome.
 */
export async function dispatchCouncilCallsV1<TResult>(
  options: CouncilDispatchOptionsV1<TResult>,
): Promise<CouncilDispatchReportV1<TResult>> {
  const { calls } = options;
  assertCallList(calls);
  const now = options.now ?? Date.now;
  const requestedConcurrency = options.maxConcurrency ?? calls.length;
  if (!Number.isSafeInteger(requestedConcurrency) || requestedConcurrency <= 0) {
    throw new TypeError('Council concurrency is a positive integer.');
  }
  const concurrency = Math.min(requestedConcurrency, calls.length);

  // Slots are filled by index, so a completion never reorders the report.
  const reports = new Array<CouncilCallReportV1<TResult> | undefined>(calls.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (true) {
      const index = next;
      next += 1;
      if (index >= calls.length) return;
      reports[index] = await runOneCall(calls[index], options, now);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const settled = reports.map((report, index) => {
    if (!report) throw new Error('Council call ' + calls[index].callId + ' produced no report.');
    return report;
  });
  const fulfilledCount = settled.filter((report) => report.status === 'fulfilled').length;
  const totals = settled.reduce((sum, report) => ({
    cacheCreationInputTokens: sum.cacheCreationInputTokens + report.telemetry.cacheCreationInputTokens,
    cacheReadInputTokens: sum.cacheReadInputTokens + report.telemetry.cacheReadInputTokens,
    inputTokens: sum.inputTokens + report.telemetry.inputTokens,
    // The dispatch's latency is the wall clock a caller waited for, which for
    // parallel calls is the slowest one, not the sum.
    latencyMs: Math.max(sum.latencyMs, report.telemetry.latencyMs),
    outputTokens: sum.outputTokens + report.telemetry.outputTokens,
    requestCount: sum.requestCount + report.telemetry.requestCount,
  }), { ...ZERO_USAGE, latencyMs: 0, requestCount: 0 });

  return Object.freeze({
    calls: Object.freeze(settled),
    fulfilledCount,
    outcome: fulfilledCount === settled.length ? 'complete' : fulfilledCount === 0 ? 'empty' : 'partial',
    refusedCount: settled.length - fulfilledCount,
    telemetry: Object.freeze(totals),
  } as const);
}

/** A one-line, provider-neutral summary a UI can show without inventing wording. */
export function councilDispatchSummaryV1(report: CouncilDispatchReportV1<unknown>): string {
  return report.fulfilledCount.toString() + ' of ' + report.calls.length.toString() + ' directions valid';
}
