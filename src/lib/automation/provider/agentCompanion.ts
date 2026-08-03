import {
  AGENT_RUN_PROFILE,
  AGENT_RUN_PROTOCOL_VERSION,
  canonicalStableJson,
  fingerprintAgentProposalV1,
  MAX_AGENT_JSON_BYTES,
  parseAgentTurnRequestV1,
  parseAgentTurnResponseV1,
  type AgentProposalV1,
  type AgentTurnRequestV1,
  type AgentTurnResponseV1,
} from '../agent/agentRunProtocol';
import type { AgentSelectRectProposalV2 } from '../agent/agentObservationContractV2';
import {
  LOCAL_AI_COMPANION_NONCE_HEADER,
  localAiCompanionNonce,
} from './aiTreatmentCompanion';
import { readBoundedJsonResponseText } from './boundedJsonResponse';

/** Browser-only paths for the separately enabled, local Agent Run companion. */
export const LOCAL_AGENT_COMPANION_STATUS_PATH = '/__gimpshop/local-ai/agent/status';
export const LOCAL_AGENT_COMPANION_TURN_PATH = '/__gimpshop/local-ai/agent/turn';

export const LOCAL_AGENT_COMPANION_MODEL = 'gemini-3.6-flash' as const;
const STATUS_TIMEOUT_MS = 4_000;
const TURN_TIMEOUT_MS = 45_000;
const AGENT_RESPONSE_REVIEW_ADVISORY_DIGEST_VERSION_V1 = 'agent-response-review-advisory-v1' as const;
const AGENT_RESPONSE_NARRATION_DIGEST_VERSION_V1 = 'agent-response-narration-v1' as const;

/** ADR 0009 display/advisory narration correlated into the response digest. */
export interface AgentResponseNarrationV1 {
  readonly expectation: string | null;
  readonly intent: string | null;
}
// Cache this intrinsic at module initialization. The protocol boundary may run
// after third-party code has modified global prototypes, so indexed array
// writes must not dispatch an inherited numeric setter.
const defineOwnProperty = Object.defineProperty;

/**
 * Correlates the local-only rectangle advisory with the otherwise executable
 * proposal. The advisory remains non-authoritative: this only prevents a
 * different rectangle from being displayed as part of the same response.
 */
export async function fingerprintAgentResponseCorrelationV2(
  proposal: AgentProposalV1,
  reviewProposalV2?: AgentSelectRectProposalV2,
  narration?: AgentResponseNarrationV1,
): Promise<Readonly<{ actionDigest: string }>> {
  // Narration-free non-spatial responses keep the plain V1 proposal digest
  // byte for byte; ADR 0009 narration uses a separated digest domain so the
  // displayed “Agent says” text cannot be substituted within one response.
  const intent = narration?.intent ?? null;
  const expectation = narration?.expectation ?? null;
  if (intent === null && expectation === null && !reviewProposalV2) return fingerprintAgentProposalV1(proposal);
  const payload = intent === null && expectation === null
    ? { proposal, reviewProposalV2, version: AGENT_RESPONSE_REVIEW_ADVISORY_DIGEST_VERSION_V1 }
    : { expectation, intent, proposal, reviewProposalV2: reviewProposalV2 ?? null, version: AGENT_RESPONSE_NARRATION_DIGEST_VERSION_V1 };
  const bytes = new TextEncoder().encode(canonicalStableJson(payload));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  let actionDigest = '';
  for (const byte of digest) actionDigest += byte.toString(16).padStart(2, '0');
  return Object.freeze({ actionDigest });
}

/**
 * Readiness is deliberately all-or-nothing: a compatible planning companion
 * is not an Agent Run companion unless its separate Node-only flag is on.
 */
export interface AgentCompanionStatus {
  readonly ready: boolean;
  readonly model?: typeof LOCAL_AGENT_COMPANION_MODEL;
  readonly profile?: typeof AGENT_RUN_PROFILE;
  readonly reason?: 'incompatible';
}

export const AGENT_COMPANION_FAILURE_CODES = [
  'busy',
  'cancelled',
  'companion-unavailable',
  'invalid-request',
  'invalid-response',
  'invalid-plan',
  'provider-request-failed',
  'provider-unavailable',
  'rate-limited',
  'stale-response',
  'timeout',
] as const;
export type AgentCompanionFailureCode = typeof AGENT_COMPANION_FAILURE_CODES[number];

/** A closed UI result; no provider text, credentials, or response IDs escape. */
export class AgentCompanionFailureError extends Error {
  readonly code: AgentCompanionFailureCode;

  constructor(code: AgentCompanionFailureCode) {
    super(agentCompanionFailureMessage(code));
    this.code = code;
    this.name = 'AgentCompanionFailureError';
  }
}

export function isAgentCompanionFailureCode(value: unknown): value is AgentCompanionFailureCode {
  return typeof value === 'string' && (AGENT_COMPANION_FAILURE_CODES as readonly string[]).includes(value);
}

export function isAgentCompanionFailureError(value: unknown): value is AgentCompanionFailureError {
  return value instanceof AgentCompanionFailureError
    || (isRecord(value) && isAgentCompanionFailureCode(value.code));
}

function agentCompanionFailureMessage(code: AgentCompanionFailureCode): string {
  switch (code) {
    case 'busy': return 'The local Agent Run companion is busy.';
    case 'cancelled': return 'The Agent Run request was cancelled.';
    case 'invalid-request': return 'The Agent Run request is invalid.';
    case 'invalid-response': return 'The local Agent Run companion returned an invalid response.';
    case 'invalid-plan': return 'The local Agent Run companion could not validate its proposal.';
    case 'provider-request-failed': return 'The Agent Run provider request failed.';
    case 'provider-unavailable': return 'The Agent Run provider is unavailable.';
    case 'rate-limited': return 'The local Agent Run companion is rate limited.';
    case 'stale-response': return 'The Agent Run response no longer matches the current observation.';
    case 'timeout': return 'The Agent Run request timed out.';
    default: return 'The local Agent Run companion is unavailable.';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null || Object.getOwnPropertySymbols(value).length !== 0) return false;
  return Object.values(Object.getOwnPropertyDescriptors(value)).every((descriptor) => 'value' in descriptor && descriptor.enumerable);
}

function requestAllowsPreview(value: unknown): boolean {
  const request = isRecord(value) ? value : null;
  const observation = request && isRecord(request.observation) ? request.observation : null;
  return observation !== null && Object.prototype.hasOwnProperty.call(observation, 'preview');
}

function localUrl(path: string, locationRef: Pick<Location, 'origin'>): URL {
  return new URL(path, locationRef.origin);
}

function browserDocument(options: { documentRef?: Pick<Document, 'querySelector'> }): Pick<Document, 'querySelector'> | null {
  if (options.documentRef) return options.documentRef;
  return typeof document === 'undefined' ? null : document;
}

function browserLocation(options: { locationRef?: Pick<Location, 'origin'> }): Pick<Location, 'origin'> | null {
  if (options.locationRef) return options.locationRef;
  return typeof window === 'undefined' ? null : window.location;
}

type JsonWireValue = boolean | number | string | null | JsonWireValue[] | { readonly [key: string]: JsonWireValue };

/**
 * Rebuild validated protocol values into inert JSON containers before either
 * serializing or returning them from an async boundary. JSON.stringify reads
 * inherited `toJSON`; promise resolution reads inherited `then`. The protocol
 * parser has already narrowed every leaf to a JSON primitive, so this copier
 * never retains caller-owned objects, accessors, or prototypes.
 */
function agentCompanionWire(value: unknown): JsonWireValue {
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
        value: agentCompanionWire(descriptor.value),
        writable: true,
      });
    }
    return Object.setPrototypeOf(output, null);
  }
  if (!isRecord(value)) throw new TypeError('Validated Agent Run protocol contains a non-JSON value.');
  const output: Record<string, JsonWireValue> = Object.create(null);
  for (const key of Object.keys(value)) output[key] = agentCompanionWire(value[key]);
  return output;
}

function serializeAgentCompanionRequest(request: AgentTurnRequestV1): string {
  const wire = agentCompanionWire(request) as Record<string, JsonWireValue>;
  // Preserve the V1 wire shape when no V2 checkpoint evidence exists.
  if (Array.isArray(request.checkpointDiffResults) && request.checkpointDiffResults.length === 0) delete wire.checkpointDiffResults;
  return JSON.stringify(wire);
}

async function boundedResponseText(response: Response, signal: AbortSignal): Promise<string | null> {
  try { return await readBoundedJsonResponseText(response, { maxBytes: MAX_AGENT_JSON_BYTES, signal }); }
  catch (error) {
    // Abort/deadline is an operational failure, not an invalid JSON reply.
    if (signal.aborted) throw error;
    return null;
  }
}

/**
 * Native fetch normally honors AbortSignal. The explicit race keeps the UI
 * bounded with test/custom fetchers too, and clears both timer/listeners.
 */
async function fetchLocalAgentCompanion<T>(
  fetcher: typeof fetch,
  input: RequestInfo | URL,
  init: RequestInit,
  timeoutMs: number,
  signal: AbortSignal | undefined,
  consume: (response: Response, signal: AbortSignal) => Promise<T>,
): Promise<T> {
  if (signal?.aborted) throw new AgentCompanionFailureError('cancelled');
  const controller = new AbortController();
  let timedOut = false;
  let externallyCancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let activeResponse: Response | null = null;
  let settled = false;
  let rejectPending: ((reason: AgentCompanionFailureError) => void) | null = null;
  const settle = (callback: () => void) => {
    if (settled) return;
    settled = true;
    callback();
  };
  const cancel = () => {
    externallyCancelled = true;
    controller.abort(signal?.reason);
    // A custom/injected fetch may never observe AbortSignal. Settle this
    // browser boundary ourselves so Stop never waits for the turn deadline.
    settle(() => rejectPending?.(new AgentCompanionFailureError('cancelled')));
    void activeResponse?.body?.cancel().catch(() => undefined);
  };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    return await new Promise<T>((resolve, reject) => {
      rejectPending = reject;
      // Close the narrow race between the initial signal check and installing
      // the listener. No fetch is started once cancellation has won.
      if (signal?.aborted) {
        cancel();
        return;
      }
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
        settle(() => reject(new AgentCompanionFailureError('timeout')));
      }, Math.max(1, timeoutMs));
      try {
        void fetcher(input, { ...init, signal: controller.signal }).then(async (response) => {
          activeResponse = response;
          if (settled) { void response.body?.cancel().catch(() => undefined); return; }
          try {
            const value = await consume(response, controller.signal);
            settle(() => resolve(value));
          } catch {
            settle(() => reject(new AgentCompanionFailureError(externallyCancelled ? 'cancelled' : timedOut ? 'timeout' : 'companion-unavailable')));
          }
        }, () => settle(() => reject(new AgentCompanionFailureError(externallyCancelled ? 'cancelled' : timedOut ? 'timeout' : 'companion-unavailable'))));
      } catch {
        settle(() => reject(new AgentCompanionFailureError(externallyCancelled ? 'cancelled' : timedOut ? 'timeout' : 'companion-unavailable')));
      }
    });
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    rejectPending = null;
    signal?.removeEventListener('abort', cancel);
  }
}

function statusFromWire(value: unknown): AgentCompanionStatus {
  if (!isRecord(value) || value.ready !== true) return { ready: false };
  if (value.model !== LOCAL_AGENT_COMPANION_MODEL || value.profile !== AGENT_RUN_PROFILE) {
    return Object.freeze({ ready: false, reason: 'incompatible' });
  }
  return Object.freeze({ model: LOCAL_AGENT_COMPANION_MODEL, profile: AGENT_RUN_PROFILE, ready: true });
}

function failureFromWire(value: unknown): AgentCompanionFailureCode | null {
  if (!isRecord(value) || !isAgentCompanionFailureCode(value.code)) return null;
  return value.code;
}

/** Fetches only fixed-route readiness, never provider configuration or metadata. */
export async function getAgentCompanionStatus(options: {
  documentRef?: Pick<Document, 'querySelector'>;
  fetcher?: typeof fetch;
  locationRef?: Pick<Location, 'origin'>;
  timeoutMs?: number;
} = {}): Promise<AgentCompanionStatus> {
  const documentRef = browserDocument(options);
  const locationRef = browserLocation(options);
  const nonce = documentRef ? localAiCompanionNonce(documentRef) : null;
  if (!nonce || !locationRef) return { ready: false };
  try {
    const result = await fetchLocalAgentCompanion(options.fetcher ?? fetch, localUrl(LOCAL_AGENT_COMPANION_STATUS_PATH, locationRef), {
      credentials: 'same-origin', headers: { [LOCAL_AI_COMPANION_NONCE_HEADER]: nonce }, method: 'GET',
    }, options.timeoutMs ?? STATUS_TIMEOUT_MS, undefined, async (response, signal) => ({ ok: response.ok, text: await boundedResponseText(response, signal) }));
    const text = result.text;
    let value: unknown = null;
    try { value = text === null ? null : JSON.parse(text); } catch { /* closed below */ }
    return result.ok ? statusFromWire(value) : { ready: false };
  } catch {
    return { ready: false };
  }
}

/**
 * Requests exactly one local provider proposal. The browser validates both
 * protocol envelopes and binds the reply to this run, turn, observation and
 * local document fence before the UI can consider executing it.
 */
export async function requestAgentCompanionTurn(requestValue: unknown | AgentTurnRequestV1, options: {
  documentRef?: Pick<Document, 'querySelector'>;
  fetcher?: typeof fetch;
  locationRef?: Pick<Location, 'origin'>;
  signal?: AbortSignal;
  timeoutMs?: number;
} = {}): Promise<AgentTurnResponseV1> {
  let request: AgentTurnRequestV1 | null;
  try {
    request = parseAgentTurnRequestV1(requestValue, requestAllowsPreview(requestValue));
  } catch {
    throw new AgentCompanionFailureError('invalid-request');
  }
  if (!request) throw new AgentCompanionFailureError('invalid-request');
  const documentRef = browserDocument(options);
  const locationRef = browserLocation(options);
  const nonce = documentRef ? localAiCompanionNonce(documentRef) : null;
  if (!nonce || !locationRef) throw new AgentCompanionFailureError('companion-unavailable');
  if (options.signal?.aborted) throw new AgentCompanionFailureError('cancelled');

  let response: { readonly ok: boolean; readonly text: string | null };
  try {
    response = await fetchLocalAgentCompanion(options.fetcher ?? fetch, localUrl(LOCAL_AGENT_COMPANION_TURN_PATH, locationRef), {
      body: serializeAgentCompanionRequest(request), credentials: 'same-origin',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', [LOCAL_AI_COMPANION_NONCE_HEADER]: nonce },
      method: 'POST',
    }, options.timeoutMs ?? TURN_TIMEOUT_MS, options.signal, async (wire, signal) => ({ ok: wire.ok, text: await boundedResponseText(wire, signal) }));
  } catch (error) {
    if (error instanceof AgentCompanionFailureError) throw error;
    throw new AgentCompanionFailureError(options.signal?.aborted ? 'cancelled' : 'companion-unavailable');
  }
  if (options.signal?.aborted) throw new AgentCompanionFailureError('cancelled');
  // Response.json() resolves a parsed object through Promise machinery, which
  // can invoke a polluted inherited `then` before validation. Text is a
  // primitive; parse its bounded JSON synchronously in this async frame.
  const text = response.text;
  let value: unknown = null;
  try { value = text === null ? null : JSON.parse(text); } catch { /* closed below */ }
  if (!response.ok) throw new AgentCompanionFailureError(failureFromWire(value) ?? 'companion-unavailable');
  const proposal = isRecord(value) ? value.proposal : null;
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
  if (parsed.model !== LOCAL_AGENT_COMPANION_MODEL) throw new AgentCompanionFailureError('invalid-response');
  let fingerprint: Readonly<{ actionDigest: string }>;
  try {
    fingerprint = await fingerprintAgentResponseCorrelationV2(parsed.proposal, parsed.reviewProposalV2, {
      expectation: parsed.expectation ?? null,
      intent: parsed.intent ?? null,
    });
  } catch {
    throw new AgentCompanionFailureError('invalid-response');
  }
  if (fingerprint.actionDigest !== parsed.actionDigest) throw new AgentCompanionFailureError('invalid-response');
  return agentCompanionWire(parsed) as unknown as AgentTurnResponseV1;
}
