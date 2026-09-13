/**
 * ADR 0046. The browser sibling of `hostedAgentTurnCore.ts`: one collapsed
 * Agent Run provider turn dispatched straight from the page, authenticated
 * with a key the operator supplied and holds. It ships in the `agentic`
 * artifact only — `__AGENTIC_PROVIDERS__` is false in `standalone` and
 * `hosted`, which is what keeps a provider endpoint string out of those
 * bundles rather than merely unreachable inside them.
 *
 * There is deliberately almost no new wire code here. The harness speaks ONE
 * internal wire (`OpenAiResponsesRequest`), each vendor already owns a pure
 * request translator, a pure bounded response normalizer, and a `fetch`-seamed
 * responder, and `runAgentProviderTurnV1` is environment-neutral by
 * construction. A browser turn therefore swaps exactly two things — the
 * `fetch` seam and the credential source — and reuses the translators and
 * normalizers byte for byte. The companion test proves that as wire parity
 * against the Node responders instead of trusting the claim.
 *
 * NOT routed through `providerResponderFactory.ts`, on purpose: that module is
 * pinned Node-only because it reaches every vendor, so importing it would drag
 * the Anthropic transport and its environment-record credential surface into
 * the browser graph. The two-arm switch below is over a deliberately narrower
 * union whose third vendor is absent by construction, and a test walks this
 * module's import graph to prove the factory never appears in it.
 *
 * Authority: none — exactly a hosted or companion turn's. Validation, consent,
 * exact preview, review, checkpoint, witness, telemetry, and receipt are the
 * identical downstream code paths, because this module hands back the same
 * normalized envelope the Node responders hand back.
 *
 * Credential rule (AGENTS.md as amended by ADR 0046): the key arrives as a
 * caller-supplied value or closure, is read exactly once per turn into a local
 * that dies with it, is never held in module state, and travels only in the
 * vendor's own auth header. It appears in no return value, no thrown error,
 * and no log.
 *
 * Bound: one turn gets `AGENT_BROWSER_PROVIDER_TURN_TIMEOUT_MS`, at parity with
 * the companion and hosted transports. On expiry the page signals cancellation
 * to the in-flight fetch and settles the whole turn — including local response
 * validation — onto the existing closed `timeout` code. No code is added to
 * the taxonomy and nothing downstream changes.
 */

import { isPlainRecord } from '@/lib/automation/guards';
import {
  AGENT_RUN_PROFILE,
  parseAgentTurnRequestV1,
  parseAutopilotProviderRequestCountV1,
  type AutopilotProviderRequestCountV1,
  type AgentTurnResponseV1,
} from '@/lib/automation/agent/agentRunProtocol';
import {
  disposeGeminiNodeResponder,
  geminiNodeResponder,
} from './geminiNodeTransport';
import type { HostedAgentTurnFailureCode } from './hostedAgentTurnCore';
import {
  MAX_HOSTED_AGENT_PROVIDER_REQUESTS_PER_TURN,
} from './hostedAgentTurnLimits';
import {
  OPENAI_AUTOMATION_DEFAULT_MODEL,
  openAiNodeResponder,
} from './openaiNodeTransport';
import { GEMINI_AGENT_RUN_MODEL } from './providerDefaults';
import type { AutomationProvider } from './providerModelSelection';
import type { OpenAiResponsesRequest } from './responsesProtocol';

const loadAgentProviderTurn = typeof __AGENTIC_PROVIDERS__ !== 'undefined' && __AGENTIC_PROVIDERS__
  ? () => import('@/lib/automation/agent/agentProviderTurn')
  : null;

/**
 * The vendors a browser turn may dispatch to. Narrowed from the closed vendor
 * union rather than restated, so removing or renaming an arm over there is a
 * compile error here rather than a silently orphaned string. Anthropic stays
 * out by construction: its transport must not enter the browser graph.
 */
export type AgentBrowserProviderV1 = Extract<AutomationProvider, 'gemini' | 'openai'>;

/** Canonical order for anything that must enumerate the browser vendors. */
export const AGENT_BROWSER_PROVIDERS_V1: readonly AgentBrowserProviderV1[] = Object.freeze([
  'gemini', 'openai',
] as const);

/**
 * Fixed per-vendor routes, pinned exactly as the hosted core pins its own: the
 * model is part of a run's provenance, so it belongs to the artifact rather
 * than to whatever a caller passes in. Both values come from their existing
 * single source — `providerDefaults.ts` for Gemini (a bare model literal
 * outside it fails `scripts/gemini-model-literal.test.ts`) and the Responses
 * protocol for OpenAI.
 */
export const AGENT_BROWSER_PROVIDER_MODELS_V1: Readonly<Record<AgentBrowserProviderV1, string>> = Object.freeze({
  gemini: GEMINI_AGENT_RUN_MODEL,
  openai: OPENAI_AUTOMATION_DEFAULT_MODEL,
});

export const AGENT_BROWSER_PROVIDER_TURN_PROFILE = AGENT_RUN_PROFILE;

/** An Agent Run turn is the reasoning profile, matching the hosted route. */
const AGENT_BROWSER_GEMINI_THINKING_LEVEL = 'medium' as const;

/**
 * The dispatch deadline for one collapsed browser turn, matching the local
 * companion's `TURN_TIMEOUT_MS` and the hosted transport's
 * `HOSTED_TURN_TIMEOUT_MS` — both 45_000, both module-local, both bounding a
 * whole TURN rather than one hop. That is the parity that matters: a single
 * companion or hosted POST already covers the same up-to-three provider
 * requests on the far side, so a per-dispatch bound here would quietly buy
 * this route three times the wall clock the other two get.
 *
 * Before this existed the browser route's only bound was the operator's Stop
 * button: a provider that accepted the request and never answered held the run
 * open forever, with the run's grant unit already spent.
 */
const AGENT_BROWSER_PROVIDER_TURN_TIMEOUT_MS = 45_000;

/**
 * A value or a closure. The closure form exists so a caller can hand over the
 * per-run one-use grant it mints at dispatch time (ADR 0046 §4) without the
 * key sitting in an options object that outlives the turn; it is read exactly
 * once per turn, because consuming a one-use grant twice would void it.
 */
export type AgentBrowserProviderKeyV1 = string | (() => string);

/**
 * The closed hosted taxonomy, reused rather than extended (ADR 0046 §3): six
 * codes, `invalid-plan` included. The runtime list stays in
 * `hostedAgentTurnCore.ts` and is imported here as a type only, so single
 * sourcing the taxonomy costs the browser graph nothing.
 */
export type AgentBrowserProviderTurnFailureCode = HostedAgentTurnFailureCode;

export interface AgentBrowserProviderTurnSuccessV1 {
  readonly ok: true;
  /** The strict protocol envelope; exactly what a hosted turn returns. */
  readonly proposal: AgentTurnResponseV1;
  /** Counts only — safe to log. Never carries goal text or provider data. */
  readonly providerRequestCount: number;
}
export interface AgentBrowserProviderTurnFailureV1 {
  readonly ok: false;
  readonly code: AgentBrowserProviderTurnFailureCode;
  readonly providerRequestCount: number;
}
export type AgentBrowserProviderTurnResultV1 =
  | AgentBrowserProviderTurnSuccessV1
  | AgentBrowserProviderTurnFailureV1;

export type AutopilotBrowserProviderTurnResultV1 =
  | Readonly<{ ok: true; proposal: AgentTurnResponseV1; providerRequestCount: AutopilotProviderRequestCountV1 }>
  | Readonly<{ code: AgentBrowserProviderTurnFailureCode; ok: false; providerRequestCount: AutopilotProviderRequestCountV1 }>;

/**
 * What crossed the `fetch` seam on the most recent dispatch.
 *
 * Both vendor transports fold a transport failure and a non-2xx status into
 * prose Errors — OpenAI's carries up to 1000 characters of provider response
 * body — and the hosted core recovers a status by regexing that prose. Reading
 * it off the seam instead is what makes "no provider text is parsed here, so
 * none can leak from here" a structural property of this module rather than a
 * property of a regex that has to keep matching two vendors' wording.
 */
interface BrowserProviderWireProbe {
  cancelled: boolean;
  status: number | undefined;
  transportFailed: boolean;
}

/** The per-turn dispatch cap, mirroring the hosted core's hard bound. */
class BrowserProviderRequestCapError extends Error {
  constructor() {
    super('Browser agent turn provider-request cap exceeded.');
    this.name = 'BrowserProviderRequestCapError';
  }
}

/**
 * `AbortSignal` cancellation, whatever the host threw. Browsers and Node both
 * reject with a `DOMException`, which extends `Error` in both, so the name is
 * the portable discriminator — and OpenAI's transport rewrites an abort into a
 * plain `Error`, which is why the probe records cancellation at the seam too.
 */
function isCancellationError(error: unknown): boolean {
  const name = error instanceof Error ? error.name : '';
  return name === 'AbortError' || name === 'TimeoutError';
}

interface AgentBrowserProviderTurnDeadline {
  readonly boundary: Promise<Readonly<{
    readonly kind: 'aborted';
    readonly reason: DOMException;
  }>>;
  readonly dispose: () => void;
  readonly signal: AbortSignal;
}

function normalizedAbortReason(reason: unknown, message: string): DOMException {
  return reason instanceof DOMException && (reason.name === 'AbortError' || reason.name === 'TimeoutError')
    ? reason
    : new DOMException(message, 'AbortError');
}

/**
 * One signal for the whole turn: the caller's cancellation OR this module's
 * deadline, whichever arrives first. The resolved boundary also races the
 * complete turn promise: the transport signal cannot interrupt the local
 * response-correlation digest that runs after the final provider response, so
 * signal composition alone would still permit a success after the deadline.
 * The turn promise is normalized before racing, which contains any late
 * rejection after the deadline has already won.
 *
 * A fresh controller per turn is disposed in the turn's `finally`, so a
 * 20-turn run leaves neither a pending timer nor a growing pile of listeners
 * on the workspace's long-lived run controller.
 *
 * The deadline aborts with a `TimeoutError` `DOMException` rather than a bare
 * `abort()` on purpose. `geminiNodeTransport`'s `isCancellation` admits only a
 * `DOMException` named `AbortError`/`TimeoutError`; a body read aborted
 * mid-stream carries `signal.reason` verbatim, and anything else would be
 * rewritten into a terminal parse classification and reach the operator as
 * `provider-request-failed` instead of `timeout`.
 */
function turnDeadlineSignal(
  signal: AbortSignal | undefined,
  timeoutMs: number,
): AgentBrowserProviderTurnDeadline {
  const controller = new AbortController();
  let resolveBoundary: (outcome: Readonly<{ readonly kind: 'aborted'; readonly reason: DOMException }>) => void = () => undefined;
  const boundary = new Promise<Readonly<{ readonly kind: 'aborted'; readonly reason: DOMException }>>((resolve) => {
    resolveBoundary = resolve;
  });
  const settleBoundary = () => {
    resolveBoundary(Object.freeze({
      kind: 'aborted',
      reason: normalizedAbortReason(
        controller.signal.reason,
        'The browser provider turn was cancelled.',
      ),
    }));
  };
  controller.signal.addEventListener('abort', settleBoundary, { once: true });
  const forwardCallerAbort = () => {
    controller.abort(normalizedAbortReason(
      signal?.reason,
      'The browser provider turn was cancelled.',
    ));
  };
  if (signal?.aborted) forwardCallerAbort();
  else signal?.addEventListener('abort', forwardCallerAbort, { once: true });
  const timer = setTimeout(() => {
    controller.abort(new DOMException(
      'The browser provider turn exceeded its dispatch deadline.',
      'TimeoutError',
    ));
  }, Math.max(1, timeoutMs));
  return Object.freeze({
    boundary,
    dispose: () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', forwardCallerAbort);
      controller.signal.removeEventListener('abort', settleBoundary);
    },
    signal: controller.signal,
  });
}

function probedFetcher(probe: BrowserProviderWireProbe, fetcher: typeof fetch | undefined): typeof fetch {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    // Reset per dispatch: a turn may make several, and only the one that
    // actually failed may inform the code.
    probe.cancelled = false;
    probe.status = undefined;
    probe.transportFailed = false;
    let response: Response;
    try {
      response = await (fetcher ?? fetch)(input, init);
    } catch (error) {
      if (isCancellationError(error)) probe.cancelled = true;
      else probe.transportFailed = true;
      throw error;
    }
    if (!response.ok) probe.status = response.status;
    return response;
  };
}

/**
 * The hosted core's status table, restated because it is private there. Keep
 * the two identical: a browser turn and a hosted turn that meet the same
 * provider status must reach every downstream surface with the same code.
 */
function failureCodeForStatus(status: number): AgentBrowserProviderTurnFailureCode {
  if (status === 408 || status === 504) return 'timeout';
  if (status === 429) return 'rate-limited';
  if (status === 401 || status === 403 || status === 404 || status >= 500) return 'provider-unavailable';
  return 'provider-request-failed';
}

function browserProviderFailureCode(
  error: unknown,
  probe: BrowserProviderWireProbe,
): AgentBrowserProviderTurnFailureCode {
  if (error instanceof BrowserProviderRequestCapError) return 'provider-request-failed';
  if (probe.cancelled || isCancellationError(error)) return 'timeout';
  if (probe.status !== undefined) return failureCodeForStatus(probe.status);
  // A `TypeError` raised by the page's own `fetch` — offline, DNS, a blocked
  // origin, a CSP refusal — arrives with no status at all.
  if (probe.transportFailed) return 'provider-unavailable';
  return 'provider-request-failed';
}

export interface AgentBrowserProviderResponderOptionsV1 {
  readonly apiKey: AgentBrowserProviderKeyV1;
  /** Defaults to the page's `fetch`; injected by tests and cassette replay. */
  readonly fetcher?: typeof fetch;
  readonly provider: AgentBrowserProviderV1;
  readonly signal?: AbortSignal;
}

export interface AgentBrowserProviderResponderHandleV1 {
  /**
   * Releases per-run continuation state. Idempotent, synchronous, and makes no
   * request. This matters more in a browser than under Node: the hosted core's
   * process exits after a turn, whereas a page holding a Gemini responder
   * would keep its replay vault alive for the lifetime of the tab.
   */
  readonly dispose: () => void;
  /**
   * Collapses anything thrown while this responder was in flight — a transport
   * failure, a provider status, a cancellation, or the turn core's own
   * `AgentProviderTurnError` — onto one closed code. Provider prose is
   * discarded, never inspected.
   */
  readonly failureCode: (error: unknown) => AgentBrowserProviderTurnFailureCode;
  readonly respond: (request: OpenAiResponsesRequest) => Promise<unknown>;
}

function vendorResponder(
  provider: AgentBrowserProviderV1,
  transport: { apiKey: string; fetcher: typeof fetch; signal?: AbortSignal },
): (request: OpenAiResponsesRequest) => Promise<unknown> {
  switch (provider) {
    case 'gemini':
      return geminiNodeResponder({ ...transport, thinkingLevel: AGENT_BROWSER_GEMINI_THINKING_LEVEL });
    case 'openai':
      return openAiNodeResponder(transport);
    default: {
      // A widened browser-vendor union fails to compile here, on purpose.
      const exhaustive: never = provider;
      throw new Error('Unsupported browser provider: ' + String(exhaustive));
    }
  }
}

/**
 * Builds one credentialed, `fetch`-seamed vendor responder plus its teardown
 * and its error collapse. Exported because the seam is exactly what a wire
 * parity test has to compare against the Node responders — and because a
 * caller driving several turns from one page needs a teardown it can name.
 *
 * Throws the vendor transport's own credential-absent error on a blank key —
 * a message that names environment variables and carries no key. Callers
 * wanting a closed code for that case should use `runAgentBrowserProviderTurnV1`,
 * which refuses first and never constructs a transport.
 */
export function createAgentBrowserProviderResponderV1(
  options: AgentBrowserProviderResponderOptionsV1,
): AgentBrowserProviderResponderHandleV1 {
  const probe: BrowserProviderWireProbe = { cancelled: false, status: undefined, transportFailed: false };
  const respond = vendorResponder(options.provider, {
    apiKey: resolveBrowserProviderKey(options.apiKey),
    fetcher: probedFetcher(probe, options.fetcher),
    signal: options.signal,
  });
  return Object.freeze({
    // Only Gemini retains continuation state, but a caller that dispatches by
    // union should not have to know which vendor that is — the same reasoning
    // `disposeAutomationProviderResponder` records for the Node union.
    dispose: () => { disposeGeminiNodeResponder(respond); },
    failureCode: (error: unknown) => browserProviderFailureCode(error, probe),
    respond,
  });
}

export interface AgentBrowserProviderTurnOptionsV1 {
  /** The operator's own key, read once and never retained by this module. */
  readonly apiKey: AgentBrowserProviderKeyV1;
  readonly fetcher?: typeof fetch;
  /** ADR 0013 plan arming, carried exactly like the hosted core's bit. */
  readonly planArmed?: boolean;
  readonly provider: AgentBrowserProviderV1;
  readonly request: unknown;
  readonly signal?: AbortSignal;
  /**
   * Test-only override; production callers always take the module deadline.
   * Mirrors `HostedAgentTurnRequestOptions.timeoutMs`.
   */
  readonly timeoutMs?: number;
}

/**
 * True only in the `agentic` artifact. The `typeof` guard covers the case
 * where the define is absent altogether (a bare Node import of this module),
 * which must read as "capability absent" rather than throw.
 */
export function agentBrowserProviderTurnAvailable(): boolean {
  return typeof __AGENTIC_PROVIDERS__ !== 'undefined' && __AGENTIC_PROVIDERS__;
}

/**
 * Runs exactly one collapsed browser provider turn. Fail closed everywhere: a
 * build without the capability never dispatches, an invalid request never
 * dispatches, an absent key never constructs a transport, the dispatch counter
 * is a hard cap, and every error path returns a closed code — provider text,
 * IDs, reasoning, and the operator's key are structurally absent from the
 * result.
 */
export async function runAgentBrowserProviderTurnV1(
  options: AgentBrowserProviderTurnOptionsV1,
): Promise<AgentBrowserProviderTurnResultV1> {
  if (!agentBrowserProviderTurnAvailable()) {
    return { code: 'provider-unavailable', ok: false, providerRequestCount: 0 };
  }

  // Reject before any provider dispatch, exactly as the hosted core does.
  // `runAgentProviderTurnV1` re-parses internally; this early parse exists so
  // an invalid or extra-field request is refused without ever reading the key.
  let parsed: ReturnType<typeof parseAgentTurnRequestV1>;
  try {
    parsed = parseAgentTurnRequestV1(options.request, requestAllowsPreview(options.request));
  } catch {
    parsed = null;
  }
  if (!parsed) return { code: 'invalid-request', ok: false, providerRequestCount: 0 };

  // Read the credential once for the whole turn. An absent key is an absent
  // capability rather than a provider fault, so it fails closed here instead
  // of letting a vendor transport be constructed with a blank credential.
  const apiKey = resolveBrowserProviderKey(options.apiKey);
  if (apiKey === '') return { code: 'provider-unavailable', ok: false, providerRequestCount: 0 };

  let providerRequestCount = 0;
  let providerTurnError: typeof import('@/lib/automation/agent/agentProviderTurn').AgentProviderTurnError | null = null;
  const deadline = turnDeadlineSignal(
    options.signal,
    options.timeoutMs ?? AGENT_BROWSER_PROVIDER_TURN_TIMEOUT_MS,
  );
  let handle: AgentBrowserProviderResponderHandleV1 | null = null;
  try {
    handle = createAgentBrowserProviderResponderV1({
      apiKey,
      fetcher: options.fetcher,
      provider: options.provider,
      signal: deadline.signal,
    });
    const activeHandle = handle;
    const cappedResponder = async (providerRequest: OpenAiResponsesRequest): Promise<unknown> => {
      // Preserve the existing first-dispatch semantics for an already-aborted
      // caller (the provider count remains one and the fetch sees the signal),
      // but never let a late result start another round after the boundary won.
      if (providerRequestCount > 0 && deadline.signal.aborted) throw deadline.signal.reason;
      if (providerRequestCount >= MAX_HOSTED_AGENT_PROVIDER_REQUESTS_PER_TURN) {
        throw new BrowserProviderRequestCapError();
      }
      providerRequestCount += 1;
      return activeHandle.respond(providerRequest);
    };
    // Keep the full provider grammar out of standalone/hosted artifacts. This
    // branch is compile-false there, while the agentic artifact loads it only
    // after all local admission gates have passed.
    if (loadAgentProviderTurn === null) throw new Error('Agentic provider turn is unavailable.');
    const providerTurn = await loadAgentProviderTurn();
    providerTurnError = providerTurn.AgentProviderTurnError;
    const turn = providerTurn.runAgentProviderTurnV1({
      planArmed: options.planArmed === true,
      request: options.request,
      responder: cappedResponder,
      route: {
        model: AGENT_BROWSER_PROVIDER_MODELS_V1[options.provider],
        profile: AGENT_BROWSER_PROVIDER_TURN_PROFILE,
      },
    }).then(
      (proposal) => Object.freeze({ kind: 'proposal' as const, proposal }),
      (error: unknown) => Object.freeze({ error, kind: 'failure' as const }),
    );
    const outcome = await Promise.race([turn, deadline.boundary]);
    if (outcome.kind === 'aborted') throw outcome.reason;
    if (outcome.kind === 'failure') throw outcome.error;
    return { ok: true, proposal: outcome.proposal, providerRequestCount };
  } catch (error) {
    return {
      code: providerTurnError !== null && error instanceof providerTurnError
        ? 'invalid-plan'
        : handle?.failureCode(error) ?? (isCancellationError(error) ? 'timeout' : 'provider-request-failed'),
      ok: false,
      providerRequestCount,
    };
  } finally {
    deadline.dispose();
    // A page outlives a turn; the vault must not.
    handle?.dispose();
  }
}

/**
 * Counted Autopilot facade over the actual browser responder boundary. The
 * ordinary browser method deliberately retains its historical broad result
 * type; this one accepts only the parsed Autopilot posture and exposes the
 * hard two-request counter to the task runtime.
 */
export async function runAutopilotBrowserProviderTurnV1(
  options: AgentBrowserProviderTurnOptionsV1,
): Promise<AutopilotBrowserProviderTurnResultV1> {
  let request: ReturnType<typeof parseAgentTurnRequestV1>;
  try {
    request = parseAgentTurnRequestV1(options.request, requestAllowsPreview(options.request));
  } catch {
    request = null;
  }
  if (!request || request.interactionMode !== 'autopilot') {
    return Object.freeze({ code: 'invalid-request', ok: false, providerRequestCount: 0 });
  }
  const result = await runAgentBrowserProviderTurnV1(options);
  const providerRequestCount = parseAutopilotProviderRequestCountV1(result.providerRequestCount);
  // The wrapped responder has the same hard two-request cap. Retain a
  // fail-closed result if that invariant ever drifts instead of handing the
  // runtime an unbounded number.
  if (providerRequestCount === null) {
    return Object.freeze({ code: 'provider-request-failed', ok: false, providerRequestCount: 2 });
  }
  return result.ok
    ? Object.freeze({ ok: true, proposal: result.proposal, providerRequestCount })
    : Object.freeze({ code: result.code, ok: false, providerRequestCount });
}

function resolveBrowserProviderKey(key: AgentBrowserProviderKeyV1): string {
  return (typeof key === 'function' ? key() : key).trim();
}

/** Mirror of the companion boundary's preview admission rule. */
function requestAllowsPreview(value: unknown): boolean {
  const observation = isPlainRecord(value) ? value.observation : undefined;
  return isPlainRecord(observation) && Object.prototype.hasOwnProperty.call(observation, 'preview');
}
