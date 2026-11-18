/**
 * ADR 0029. Browser transport for the hosted `agent-provider-turn` Supabase
 * Edge Function — the hosted sibling of the dev-only local companion transport
 * in `agentCompanion.ts`. It changes TRANSPORT, not authority: the request and
 * response cross this boundary as the identical closed Agent Run V1 DTOs, are
 * validated by the identical protocol parsers, and every budget, review, and
 * consent rule downstream is untouched.
 *
 * The module deliberately adds nothing beside `agentCompanion.ts`'s exports —
 * it is a new, parallel entry point. It contains no provider endpoint, no
 * credential, and no credential-shaped option: the Gemini key lives only in
 * the Edge Function's secret store and no type in this file can carry it.
 *
 * Activation is doubly gated: the hosted build flag (`config.enabled`, false
 * in every static/offline build) AND a signed-in hosted session access token.
 * Absent either, every call fails closed with `companion-unavailable` exactly
 * like today's absent local companion — which is also the kill-path: disable
 * the deployed function and the workspace falls back to the keyless planner.
 */

import { isExactDataRecord } from '@/lib/automation/guards';
import {
  AGENT_RUN_PROFILE,
  fingerprintAgentResponseCorrelationV2,
  MAX_AGENT_JSON_BYTES,
  parseAgentTurnRequestV1,
  parseAgentTurnResponseV1,
  parseAutopilotProviderRequestCountV1,
  type AutopilotProviderRequestCountV1,
  type AgentTurnRequestV1,
  type AgentTurnResponseV1,
} from '@/lib/automation/agent/agentRunProtocol';
import {
  AgentCompanionFailureError,
  type AutopilotAgentTurnResultV1,
  isAgentCompanionFailureCode,
  LOCAL_AGENT_PLAN_ARMED_HEADER,
  type AgentCompanionStatus,
} from './agentCompanion';
import { readBoundedJsonResponseText } from './boundedJsonResponse';
import {
  HOSTED_AGENT_TURN_FUNCTION_NAME,
  MAX_HOSTED_AGENT_TURN_REQUEST_BYTES,
} from './hostedAgentTurnLimits';
import { GEMINI_AGENT_RUN_EARLIER_MODELS, GEMINI_AGENT_RUN_MODEL } from './providerDefaults';

/** The turn deadline matches the local companion's `TURN_TIMEOUT_MS`. */
const HOSTED_TURN_TIMEOUT_MS = 45_000;

// Cache this intrinsic at module initialization (same defense as the local
// companion transport): indexed array writes during wire copying must not
// dispatch an inherited numeric setter installed after load.
const defineOwnProperty = Object.defineProperty;

/** The minimal hosted-config surface this transport reads. */
export interface HostedAgentTransportConfig {
  readonly enabled: boolean;
  readonly supabaseUrl: string;
  readonly supabaseAnonKey: string;
}

/** The signed-in hosted session evidence; absent token = transport absent. */
export interface HostedAgentTransportAuth {
  readonly accessToken: string;
}

export interface HostedAgentTransportGate {
  readonly auth: HostedAgentTransportAuth | null;
  readonly config: HostedAgentTransportConfig | null;
}

/**
 * The double gate. True only when the hosted build flag is on, the Supabase
 * URL is a plausible project origin, and a signed-in session token exists.
 * Pure and synchronous so callers (and tests) can prove the negative cheaply.
 */
export function hostedAgentTransportAvailable(gate: HostedAgentTransportGate): boolean {
  const config = gate.config;
  const token = gate.auth?.accessToken;
  return config !== null
    && config.enabled === true
    && typeof config.supabaseUrl === 'string'
    && /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(config.supabaseUrl)
    && typeof config.supabaseAnonKey === 'string'
    && config.supabaseAnonKey.length > 0
    && typeof token === 'string'
    && token.length > 0;
}

/**
 * Status mirror of `getAgentCompanionStatus`, derived locally: the hosted
 * function exposes no status route, so readiness is exactly the double gate.
 * The model/profile are the fixed hosted route — the browser cannot select a
 * model, profile, or thinking level, exactly like the local companion.
 */
export function getHostedAgentTransportStatus(gate: HostedAgentTransportGate): AgentCompanionStatus {
  if (!hostedAgentTransportAvailable(gate)) return { ready: false };
  return Object.freeze({ model: GEMINI_AGENT_RUN_MODEL, profile: AGENT_RUN_PROFILE, ready: true });
}

type JsonWireValue = boolean | number | string | null | JsonWireValue[] | { readonly [key: string]: JsonWireValue };

/**
 * Inert-copy defense identical in intent to the local transport's copier:
 * rebuild validated protocol values into null-prototype JSON containers before
 * serializing or resolving them across an async boundary, so inherited
 * `toJSON`/`then` pollution can never observe or substitute protocol data.
 */
function inertWire(value: unknown): JsonWireValue {
  if (value === null || typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') return value;
  if (Array.isArray(value)) {
    if (Object.keys(value).length !== value.length || Object.getOwnPropertySymbols(value).length !== 0) {
      throw new TypeError('Validated Agent Run protocol contains a malformed array.');
    }
    const output: JsonWireValue[] = [];
    for (let index = 0; index < value.length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      if (!descriptor || !('value' in descriptor) || !descriptor.enumerable) {
        throw new TypeError('Validated Agent Run protocol contains an accessor-backed array.');
      }
      defineOwnProperty(output, String(index), {
        configurable: true,
        enumerable: true,
        value: inertWire(descriptor.value),
        writable: true,
      });
    }
    return Object.setPrototypeOf(output, null);
  }
  if (!isExactDataRecord(value)) throw new TypeError('Validated Agent Run protocol contains a non-JSON value.');
  const output: Record<string, JsonWireValue> = Object.create(null);
  for (const key of Object.keys(value)) output[key] = inertWire(value[key]);
  return output;
}

function serializeHostedAgentTurnRequest(request: AgentTurnRequestV1): string {
  const wire = inertWire(request) as Record<string, JsonWireValue>;
  // Preserve the V1 wire shape when no V2 checkpoint evidence exists — the
  // same rule the local companion transport applies before POSTing.
  if (Array.isArray(request.checkpointDiffResults) && request.checkpointDiffResults.length === 0) delete wire.checkpointDiffResults;
  return JSON.stringify(wire);
}

/** Early-exit UTF-8 byte counter; avoids materializing an encoded copy. */
function utf8ByteLengthExceeds(text: string, maximum: number): boolean {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit < 0x80) bytes += 1;
    else if (unit < 0x800) bytes += 2;
    else if (unit >= 0xd800 && unit <= 0xdbff && index + 1 < text.length && text.charCodeAt(index + 1) >= 0xdc00 && text.charCodeAt(index + 1) <= 0xdfff) {
      bytes += 4;
      index += 1;
    } else bytes += 3;
    if (bytes > maximum) return true;
  }
  return false;
}

function requestAllowsPreview(value: unknown): boolean {
  const request = isExactDataRecord(value) ? value : null;
  const observation = request && isExactDataRecord(request.observation) ? request.observation : null;
  return observation !== null && Object.prototype.hasOwnProperty.call(observation, 'preview');
}

/**
 * Map a hosted control-plane error body (`{ error: { code } }`) onto the
 * closed companion failure taxonomy. Turn-level failures arrive as a
 * top-level `{ code }` instead and are admitted verbatim when they name a
 * known companion code; everything else fails closed as unavailable.
 */
function failureFromHostedWire(value: unknown, status: number): AgentCompanionFailureError {
  if (isExactDataRecord(value) && isAgentCompanionFailureCode(value.code)) {
    return new AgentCompanionFailureError(value.code);
  }
  const errorRecord = isExactDataRecord(value) && isExactDataRecord(value.error) ? value.error : null;
  const hostedCode = errorRecord && typeof errorRecord.code === 'string' ? errorRecord.code : null;
  if (status === 429 || hostedCode === 'agent_turn_quota_exceeded' || hostedCode === 'rate_limit_exceeded') {
    return new AgentCompanionFailureError('rate-limited');
  }
  if (status === 413 || hostedCode === 'body_too_large') {
    return new AgentCompanionFailureError('invalid-request');
  }
  if (status === 504 || status === 408) return new AgentCompanionFailureError('timeout');
  return new AgentCompanionFailureError('companion-unavailable');
}

export interface HostedAgentTurnRequestOptions {
  readonly auth: HostedAgentTransportAuth | null;
  readonly config: HostedAgentTransportConfig | null;
  readonly fetcher?: typeof fetch;
  /** Test-only override; production callers always use the shared constant. */
  readonly maxRequestBytes?: number;
  /** ADR 0013 Plan Mode arming. Anything but `true` is un-armed. */
  readonly planArmed?: boolean;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}

/**
 * Requests exactly one hosted provider proposal, with the same fail-closed
 * validation ladder as `requestAgentCompanionTurn`: strict request parse
 * before send, bounded response read, strict envelope parse, run/turn/
 * observation binding, fixed-model check, and digest re-verification. Only
 * the wire target differs — the deployed Edge Function instead of the local
 * loopback route. Streaming is intentionally absent: hosted turns use the
 * blocking JSON reply, which every workspace caller already handles as the
 * automatic non-streaming fallback.
 */
async function requestHostedAgentTurnInternal(
  requestValue: unknown | AgentTurnRequestV1,
  options: HostedAgentTurnRequestOptions,
  onJsonWireValue?: (value: unknown) => void,
): Promise<AgentTurnResponseV1> {
  let request: AgentTurnRequestV1 | null;
  try {
    request = parseAgentTurnRequestV1(requestValue, requestAllowsPreview(requestValue));
  } catch {
    throw new AgentCompanionFailureError('invalid-request');
  }
  if (!request) throw new AgentCompanionFailureError('invalid-request');
  const config = options.config;
  if (!hostedAgentTransportAvailable({ auth: options.auth, config }) || config === null || options.auth === null) {
    throw new AgentCompanionFailureError('companion-unavailable');
  }
  if (options.signal?.aborted) throw new AgentCompanionFailureError('cancelled');

  // Client-side size gate: an oversized request is refused before any bytes
  // leave the browser; the Edge Function enforces the same bound with a 413.
  const body = serializeHostedAgentTurnRequest(request);
  const maxRequestBytes = options.maxRequestBytes ?? MAX_HOSTED_AGENT_TURN_REQUEST_BYTES;
  if (utf8ByteLengthExceeds(body, maxRequestBytes)) throw new AgentCompanionFailureError('invalid-request');

  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => controller.abort();
  options.signal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, Math.max(1, options.timeoutMs ?? HOSTED_TURN_TIMEOUT_MS));

  let ok: boolean;
  let status: number;
  let text: string | null;
  try {
    const fetcher = options.fetcher ?? fetch;
    const response = await fetcher(`${config.supabaseUrl}/functions/v1/${HOSTED_AGENT_TURN_FUNCTION_NAME}`, {
      body,
      headers: {
        apikey: config.supabaseAnonKey,
        Authorization: `Bearer ${options.auth.accessToken}`,
        'Content-Type': 'application/json',
        ...(options.planArmed === true ? { [LOCAL_AGENT_PLAN_ARMED_HEADER]: '1' } : {}),
      },
      method: 'POST',
      signal: controller.signal,
    });
    ok = response.ok;
    status = response.status;
    try {
      text = await readBoundedJsonResponseText(response, { maxBytes: MAX_AGENT_JSON_BYTES, signal: controller.signal });
    } catch (error) {
      if (controller.signal.aborted) throw error;
      text = null;
    }
  } catch {
    if (options.signal?.aborted) throw new AgentCompanionFailureError('cancelled');
    throw new AgentCompanionFailureError(timedOut ? 'timeout' : 'companion-unavailable');
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onExternalAbort);
  }
  if (options.signal?.aborted) throw new AgentCompanionFailureError('cancelled');

  // Text is a primitive; parse its bounded JSON synchronously in this async
  // frame (same pollution defense as the local companion transport).
  let value: unknown = null;
  try { value = text === null ? null : JSON.parse(text); } catch { /* closed below */ }
  onJsonWireValue?.(value);
  if (!ok) throw failureFromHostedWire(value, status);
  const proposal = isExactDataRecord(value) ? value.proposal : null;

  const localDocumentId = request.observation.localBinding?.documentId;
  let parsed: AgentTurnResponseV1 | null;
  try {
    parsed = parseAgentTurnResponseV1(proposal, localDocumentId, request.observation.summary.document ? { width: request.observation.summary.document.width, height: request.observation.summary.document.height } : undefined);
  } catch {
    throw new AgentCompanionFailureError('invalid-response');
  }
  if (!parsed) throw new AgentCompanionFailureError('invalid-response');
  if (parsed.runId !== request.runId || parsed.turn !== request.turn || parsed.basedOnObservationDigest !== request.observation.observationDigest) {
    throw new AgentCompanionFailureError('stale-response');
  }
  if (parsed.model !== GEMINI_AGENT_RUN_MODEL && !GEMINI_AGENT_RUN_EARLIER_MODELS.includes(parsed.model)) throw new AgentCompanionFailureError('invalid-response');
  let fingerprint: Readonly<{ actionDigest: string }>;
  try {
    fingerprint = await fingerprintAgentResponseCorrelationV2(parsed.proposal, parsed.reviewProposalV2, {
      expectation: parsed.expectation ?? null,
      intent: parsed.intent ?? null,
    }, request.interactionMode);
  } catch {
    throw new AgentCompanionFailureError('invalid-response');
  }
  if (fingerprint.actionDigest !== parsed.actionDigest) throw new AgentCompanionFailureError('invalid-response');
  return inertWire(parsed) as unknown as AgentTurnResponseV1;
}

export async function requestHostedAgentTurn(
  requestValue: unknown | AgentTurnRequestV1,
  options: HostedAgentTurnRequestOptions,
): Promise<AgentTurnResponseV1> {
  return requestHostedAgentTurnInternal(requestValue, options);
}

/**
 * Autopilot's counted hosted JSON route. The Edge Function reports the count
 * at the responder boundary; the browser validates that closed scalar rather
 * than guessing from its one HTTP request.
 */
export async function requestAutopilotHostedAgentTurn(
  requestValue: unknown | AgentTurnRequestV1,
  options: HostedAgentTurnRequestOptions,
): Promise<AutopilotAgentTurnResultV1> {
  let request: AgentTurnRequestV1 | null;
  try {
    request = parseAgentTurnRequestV1(requestValue, requestAllowsPreview(requestValue));
  } catch {
    request = null;
  }
  if (!request || request.interactionMode !== 'autopilot') throw new AgentCompanionFailureError('invalid-request');

  let reportedCount: AutopilotProviderRequestCountV1 | undefined;
  const readReportedCount = (value: unknown): void => {
    const candidate = isExactDataRecord(value)
      ? parseAutopilotProviderRequestCountV1(value.providerRequestCount)
      : null;
    if (candidate !== null) reportedCount = candidate;
  };
  try {
    const proposal = await requestHostedAgentTurnInternal(request, options, readReportedCount);
    if (reportedCount !== 1 && reportedCount !== 2) {
      // A successful turn necessarily reached its responder. Zero is only a
      // known pre-dispatch failure count, never a success count.
      reportedCount = undefined;
      throw new AgentCompanionFailureError('invalid-response');
    }
    return Object.freeze({ proposal, providerRequestCount: reportedCount });
  } catch (error) {
    if (error instanceof AgentCompanionFailureError && reportedCount !== undefined) {
      throw new AgentCompanionFailureError(error.code, reportedCount);
    }
    throw error;
  }
}
