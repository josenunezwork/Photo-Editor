import { isExactDataRecord } from '@/lib/automation/guards';
import {
  AGENT_RUN_PROFILE,
  AGENT_TURN_STREAM_MAX_EVENTS,
  fingerprintAgentResponseCorrelationV2,
  MAX_AGENT_INTENT_CHARS,
  MAX_AGENT_JSON_BYTES,
  MAX_AGENT_TURN_STREAM_EVENT_BYTES,
  parseAgentTurnRequestV1,
  parseAgentTurnResponseV1,
  parseAgentTurnStreamEventV1,
  parseAutopilotProviderRequestCountV1,
  type AutopilotProviderRequestCountV1,
  type AgentTurnRequestV1,
  type AgentTurnResponseV1,
  type AgentTurnStreamStageV1,
} from '@/lib/automation/agent/agentRunProtocol';
import {
  LOCAL_AI_COMPANION_NONCE_HEADER,
  localAiCompanionNonce,
} from './aiTreatmentCompanion';
import { readBoundedJsonResponseText } from './boundedJsonResponse';
import { GEMINI_AGENT_RUN_MODEL } from './providerDefaults';
import { AGENT_TURN_MAX_REQUEST_WIRE_BYTES_V1 } from '@/lib/automation/core/agentTurnWireBudget';

/** Browser-only paths for the separately enabled, local Agent Run companion. */
export const LOCAL_AGENT_COMPANION_STATUS_PATH = '/__gimpshop/local-ai/agent/status';
export const LOCAL_AGENT_COMPANION_TURN_PATH = '/__gimpshop/local-ai/agent/turn';

/**
 * ADR 0013. The operator's Plan Mode arming gesture, carried as a single
 * request header rather than a request field — the same shape
 * `x-gimpshop-agent-eval-scenario` already uses to hand the local companion a
 * turn-local, content-free selector.
 *
 * It is one bit, it names nothing, and it is consumed entirely by the local
 * companion: the turn builder uses it to decide whether turn 1 may *offer* the
 * plan function, and it is never placed in the request body, the journal, a
 * receipt, or anything the provider sees. An un-armed turn omits the header
 * outright, so its POST is byte-identical to the pre-ADR-0013 tree.
 */
export const LOCAL_AGENT_PLAN_ARMED_HEADER = 'x-gimpshop-agent-plan-armed';

export const LOCAL_AGENT_COMPANION_MODEL = GEMINI_AGENT_RUN_MODEL;
const STATUS_TIMEOUT_MS = 4_000;
const TURN_TIMEOUT_MS = 45_000;

// Cache this intrinsic at module initialization. The protocol boundary may run
// after third-party code has modified global prototypes, so indexed array
// writes must not dispatch an inherited numeric setter.
const defineOwnProperty = Object.defineProperty;

/**
 * The response-correlation digest is owned by the shared protocol module;
 * re-exported here for the browser-side callers and tests of this boundary.
 */
export { fingerprintAgentResponseCorrelationV2 };
export type { AgentResponseNarrationV1 } from '@/lib/automation/agent/agentRunProtocol';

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
  /** Present only when an Autopilot responder returned a strict count. */
  readonly providerRequestCount: AutopilotProviderRequestCountV1 | undefined;

  constructor(code: AgentCompanionFailureCode, providerRequestCount?: AutopilotProviderRequestCountV1) {
    super(agentCompanionFailureMessage(code));
    this.code = code;
    this.name = 'AgentCompanionFailureError';
    this.providerRequestCount = providerRequestCount;
  }
}

/** Autopilot's responder-accounted success payload. */
export interface AutopilotAgentTurnResultV1 {
  readonly proposal: AgentTurnResponseV1;
  readonly providerRequestCount: Exclude<AutopilotProviderRequestCountV1, 0>;
}

export function isAgentCompanionFailureCode(value: unknown): value is AgentCompanionFailureCode {
  return typeof value === 'string' && (AGENT_COMPANION_FAILURE_CODES as readonly string[]).includes(value);
}

export function isAgentCompanionFailureError(value: unknown): value is AgentCompanionFailureError {
  return value instanceof AgentCompanionFailureError
    || (isExactDataRecord(value) && isAgentCompanionFailureCode(value.code));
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

function requestAllowsPreview(value: unknown): boolean {
  const request = isExactDataRecord(value) ? value : null;
  const observation = request && isExactDataRecord(request.observation) ? request.observation : null;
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
  if (!isExactDataRecord(value)) throw new TypeError('Validated Agent Run protocol contains a non-JSON value.');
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

/**
 * ADR 0009 streamed-turn events surfaced to the UI (wave-2 subscribers).
 * `intent-delta` text (and its cumulative `intentSoFar`) is model-authored:
 * render it only inside the visually distinct, explicitly labeled “Agent says”
 * block, as plain text. `status` stages are a closed enum and must map to
 * enum-driven local strings only — never to model text.
 */
export type AgentCompanionStreamEvent =
  | Readonly<{ kind: 'status'; seq: number; stage: AgentTurnStreamStageV1 }>
  | Readonly<{ kind: 'intent-delta'; seq: number; text: string; intentSoFar: string }>;
export type AgentCompanionStreamListener = (event: AgentCompanionStreamEvent) => void;

const NDJSON_CONTENT_TYPE = /^application\/x-ndjson(?:;|$)/i;
const MAX_AGENT_TURN_STREAM_TOTAL_BYTES = MAX_AGENT_JSON_BYTES + AGENT_TURN_STREAM_MAX_EVENTS * MAX_AGENT_TURN_STREAM_EVENT_BYTES;

/**
 * Early-exit UTF-8 byte counter, equivalent to `TextEncoder` output length
 * (a lone surrogate counts as the 3-byte replacement character) without
 * materializing an encoded copy of every streamed line.
 */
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

type AgentTurnStreamOutcome =
  | Readonly<{ result: 'proposal'; envelope: unknown; intentFromDeltas: string | null }>
  | Readonly<{ result: 'failure'; code: string }>
  | Readonly<{ result: 'protocol-violation' }>;

/**
 * Strict bounded NDJSON consumer for one streamed Agent Run turn. Grammar:
 * `status`/`intent-delta` events, then exactly one `proposal` carrying the
 * full blocking envelope, then exactly one final `terminal`. `seq` must be
 * contiguous from 1 with at most 64 events, and intent deltas are cumulatively
 * capped at the 280-character intent limit. Any unknown kind, out-of-order
 * seq, over-budget event, malformed line, or truncation aborts the read and
 * reports a protocol violation (the caller classifies it fail-closed).
 */
async function consumeAgentTurnStream(
  response: Response,
  signal: AbortSignal,
  onStreamEvent: AgentCompanionStreamListener | undefined,
): Promise<AgentTurnStreamOutcome> {
  const violation = Object.freeze({ result: 'protocol-violation' as const });
  const body = response.body;
  if (!body) return violation;
  const reader = body.getReader();
  const cancelReader = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener('abort', cancelReader, { once: true });
  const decoder = new TextDecoder();
  let buffer = '';
  let totalBytes = 0;
  let seq = 0;
  let intentFromDeltas: string | null = null;
  let envelope: unknown = null;
  let sawProposal = false;
  let terminal: AgentTurnStreamOutcome | null = null;
  const consumeLine = (line: string): boolean => {
    // Nothing may follow the single terminal event; blank lines are invalid.
    if (terminal !== null || line.length === 0) return false;
    let parsedLine: unknown;
    try { parsedLine = JSON.parse(line); } catch { return false; }
    const event = parseAgentTurnStreamEventV1(parsedLine);
    if (!event || event.seq !== seq + 1) return false;
    if (event.kind !== 'proposal' && utf8ByteLengthExceeds(line, MAX_AGENT_TURN_STREAM_EVENT_BYTES)) return false;
    seq = event.seq;
    if (event.kind === 'status') {
      if (sawProposal) return false;
      onStreamEvent?.(Object.freeze({ kind: 'status' as const, seq: event.seq, stage: event.stage }));
      return true;
    }
    if (event.kind === 'intent-delta') {
      if (sawProposal) return false;
      const next = (intentFromDeltas ?? '') + event.text;
      if (next.length > MAX_AGENT_INTENT_CHARS) return false;
      intentFromDeltas = next;
      onStreamEvent?.(Object.freeze({ kind: 'intent-delta' as const, seq: event.seq, text: event.text, intentSoFar: next }));
      return true;
    }
    if (event.kind === 'proposal') {
      if (sawProposal) return false;
      sawProposal = true;
      envelope = event.envelope;
      return true;
    }
    if (event.outcome === 'proposal') {
      if (!sawProposal) return false;
      terminal = Object.freeze({ result: 'proposal' as const, envelope, intentFromDeltas });
      return true;
    }
    if (sawProposal || event.code === null) return false;
    terminal = Object.freeze({ result: 'failure' as const, code: event.code });
    return true;
  };
  try {
    for (;;) {
      const next = await reader.read();
      totalBytes += next.value?.byteLength ?? 0;
      if (totalBytes > MAX_AGENT_TURN_STREAM_TOTAL_BYTES) return violation;
      buffer += decoder.decode(next.value ?? new Uint8Array(), { stream: !next.done });
      // Walk complete lines with a cursor and compact the buffer once per
      // chunk; re-slicing the whole buffer per line is quadratic while a large
      // proposal envelope is still pending.
      let start = 0;
      let index: number;
      while ((index = buffer.indexOf('\n', start)) >= 0) {
        const line = buffer.slice(start, index);
        start = index + 1;
        if (!consumeLine(line)) return violation;
      }
      if (start > 0) buffer = buffer.slice(start);
      if (buffer.length > MAX_AGENT_JSON_BYTES) return violation;
      if (next.done) break;
    }
    if (buffer.length > 0 && !consumeLine(buffer)) return violation;
    // A stream that ends without its terminal event is truncated dispatch
    // evidence, never a retriable transport error.
    return terminal ?? violation;
  } catch (error) {
    // Abort/deadline settles at the outer transport boundary; a hostile
    // reader is conservatively a protocol violation.
    if (signal.aborted) throw error;
    return violation;
  } finally {
    signal.removeEventListener('abort', cancelReader);
    cancelReader();
  }
}

function statusFromWire(value: unknown): AgentCompanionStatus {
  if (!isExactDataRecord(value) || value.ready !== true) return { ready: false };
  if (value.model !== LOCAL_AGENT_COMPANION_MODEL || value.profile !== AGENT_RUN_PROFILE) {
    return Object.freeze({ ready: false, reason: 'incompatible' });
  }
  return Object.freeze({ model: LOCAL_AGENT_COMPANION_MODEL, profile: AGENT_RUN_PROFILE, ready: true });
}

function failureFromWire(value: unknown): AgentCompanionFailureCode | null {
  if (!isExactDataRecord(value) || !isAgentCompanionFailureCode(value.code)) return null;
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

type AgentTurnWire =
  | Readonly<{ mode: 'json'; ok: boolean; text: string | null }>
  | Readonly<{ mode: 'stream'; outcome: AgentTurnStreamOutcome }>;

/**
 * Requests exactly one local provider proposal. The browser validates both
 * protocol envelopes and binds the reply to this run, turn, observation and
 * local document fence before the UI can consider executing it.
 *
 * Passing `onStreamEvent` opts the turn into ADR 0009 NDJSON streaming when
 * the local companion supports it; the blocking JSON reply remains the
 * default and the automatic fallback when the companion does not stream.
 */
type AgentCompanionTurnOptions = {
  documentRef?: Pick<Document, 'querySelector'>;
  fetcher?: typeof fetch;
  locationRef?: Pick<Location, 'origin'>;
  onStreamEvent?: AgentCompanionStreamListener;
  /** ADR 0013 Plan Mode arming. Anything but `true` is un-armed. */
  planArmed?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
};

async function requestAgentCompanionTurnInternal(
  requestValue: unknown | AgentTurnRequestV1,
  options: AgentCompanionTurnOptions = {},
  onJsonWireValue?: (value: unknown) => void,
): Promise<AgentTurnResponseV1> {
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
  let body: string;
  try {
    body = serializeAgentCompanionRequest(request);
  } catch {
    // Preserve the browser boundary's existing fail-closed classification if
    // a compromised parser returns an unsafe value after validation.
    throw new AgentCompanionFailureError('companion-unavailable');
  }
  if (utf8ByteLengthExceeds(body, AGENT_TURN_MAX_REQUEST_WIRE_BYTES_V1)) {
    throw new AgentCompanionFailureError('invalid-request');
  }

  const streamingRequested = options.onStreamEvent !== undefined;
  let response: AgentTurnWire;
  try {
    response = await fetchLocalAgentCompanion(options.fetcher ?? fetch, localUrl(LOCAL_AGENT_COMPANION_TURN_PATH, locationRef), {
      body, credentials: 'same-origin',
      // The established companion idiom advertises exactly one streamed media
      // type; a companion that does not stream ignores it and replies JSON.
      // ADR 0013: the arming header exists only on an armed turn. An un-armed
      // turn's header set is exactly what it was before Plan Mode existed.
      headers: {
        Accept: streamingRequested ? 'application/x-ndjson' : 'application/json',
        'Content-Type': 'application/json',
        [LOCAL_AI_COMPANION_NONCE_HEADER]: nonce,
        ...(options.planArmed === true ? { [LOCAL_AGENT_PLAN_ARMED_HEADER]: '1' } : {}),
      },
      method: 'POST',
    }, options.timeoutMs ?? TURN_TIMEOUT_MS, options.signal, async (wire, signal): Promise<AgentTurnWire> => {
      if (streamingRequested && wire.ok && NDJSON_CONTENT_TYPE.test(wire.headers.get('content-type') ?? '')) {
        return { mode: 'stream', outcome: await consumeAgentTurnStream(wire, signal, options.onStreamEvent) };
      }
      return { mode: 'json', ok: wire.ok, text: await boundedResponseText(wire, signal) };
    });
  } catch (error) {
    if (error instanceof AgentCompanionFailureError) throw error;
    throw new AgentCompanionFailureError(options.signal?.aborted ? 'cancelled' : 'companion-unavailable');
  }
  if (options.signal?.aborted) throw new AgentCompanionFailureError('cancelled');
  let proposal: unknown;
  let intentFromDeltas: string | null = null;
  if (response.mode === 'stream') {
    // A committed NDJSON stream means companion dispatch already began, so
    // every malformed, truncated, or over-budget stream classifies
    // conservatively into the existing fail-closed recovery (the workspace
    // already recorded “sent or may have been sent” and consumed consent
    // before dispatch); no new recovery state is introduced here.
    const outcome = response.outcome;
    if (outcome.result === 'protocol-violation') throw new AgentCompanionFailureError('invalid-response');
    if (outcome.result === 'failure') {
      throw new AgentCompanionFailureError(isAgentCompanionFailureCode(outcome.code) ? outcome.code : 'companion-unavailable');
    }
    proposal = outcome.envelope;
    intentFromDeltas = outcome.intentFromDeltas;
  } else {
    // Response.json() resolves a parsed object through Promise machinery,
    // which can invoke a polluted inherited `then` before validation. Text is
    // a primitive; parse its bounded JSON synchronously in this async frame.
    const text = response.text;
    let value: unknown = null;
    try { value = text === null ? null : JSON.parse(text); } catch { /* closed below */ }
    onJsonWireValue?.(value);
    if (!response.ok) throw new AgentCompanionFailureError(failureFromWire(value) ?? 'companion-unavailable');
    proposal = isExactDataRecord(value) ? value.proposal : null;
  }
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
    }, request.interactionMode);
  } catch {
    throw new AgentCompanionFailureError('invalid-response');
  }
  if (fingerprint.actionDigest !== parsed.actionDigest) throw new AgentCompanionFailureError('invalid-response');
  // Streamed display integrity: intent deltas the UI already rendered must
  // reconstruct exactly the digest-bound envelope intent, or the whole turn
  // fails closed rather than leaving substituted “Agent says” text on screen.
  if (intentFromDeltas !== null && parsed.intent !== intentFromDeltas) throw new AgentCompanionFailureError('invalid-response');
  return agentCompanionWire(parsed) as unknown as AgentTurnResponseV1;
}

export async function requestAgentCompanionTurn(
  requestValue: unknown | AgentTurnRequestV1,
  options: AgentCompanionTurnOptions = {},
): Promise<AgentTurnResponseV1> {
  return requestAgentCompanionTurnInternal(requestValue, options);
}

/**
 * Autopilot's JSON-only companion route. The count is read from the responder
 * envelope itself, rather than inferred from a browser fetch, because one
 * provider turn can make a bounded corrective request after a bad proposal.
 * Ordinary companion calls keep their existing JSON/NDJSON surface untouched.
 */
export async function requestAutopilotAgentCompanionTurn(
  requestValue: unknown | AgentTurnRequestV1,
  options: Omit<AgentCompanionTurnOptions, 'onStreamEvent'> = {},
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
    const proposal = await requestAgentCompanionTurnInternal(request, options, readReportedCount);
    if (reportedCount !== 1 && reportedCount !== 2) {
      // A zero response count is valid only on a failure that the responder
      // proved happened before dispatch. A successful zero is untrusted and
      // must remain unknown so the runtime settles pessimistically.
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
