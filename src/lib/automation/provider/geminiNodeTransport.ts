import type { OpenAiResponsesRequest } from './responsesProtocol';
import {
  GEMINI_AUTOMATION_DEFAULT_MODEL,
  type GeminiThinkingLevel,
} from './providerDefaults';
import { readBoundedJsonResponseText } from './boundedJsonResponse';

/** The external CLI defaults here; no Gemini code or credential reaches the browser bundle. */
export { GEMINI_AUTOMATION_DEFAULT_MODEL } from './providerDefaults';
export const GEMINI_AUTOMATION_DEFAULT_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta';
export const GEMINI_AUTOMATION_INTERACTIONS_ENDPOINT = GEMINI_AUTOMATION_DEFAULT_ENDPOINT + '/interactions';

type GeminiPart =
  | { text: string; thought?: boolean; thoughtSignature?: string; partMetadata?: Record<string, unknown> }
  | { inlineData: { data: string; mimeType: string } }
  | { functionCall: { args: Record<string, unknown>; id?: string; name: string }; thought?: boolean; thoughtSignature?: string; partMetadata?: Record<string, unknown> }
  | { thought?: boolean; thoughtSignature?: string }
  | { functionResponse: { id?: string; name: string; response: { result: unknown } } };

interface GeminiContent {
  parts: GeminiPart[];
  role: 'model' | 'user';
}

interface GeminiReplayBinding {
  argumentsJson: string;
  callId: string;
  name: string;
  providerCallId?: string;
}

function sameReplayBinding(left: GeminiReplayBinding, right: GeminiReplayBinding): boolean {
  return left.argumentsJson === right.argumentsJson
    && left.callId === right.callId
    && left.name === right.name
    && left.providerCallId === right.providerCallId;
}

/**
 * The Responses harness needs a local call ID even when GenerateContent omits
 * one. Keep the provider-origin ID separate so continuation requests never
 * replay a locally synthesized ID as a Gemini-owned ID.
 */
const GEMINI_PROVIDER_CALL_ID = 'gemini_provider_call_id';
const GEMINI_REPLAY_TOKEN = 'gemini_replay_token';
const GEMINI_REPLAY_MAX_ENTRIES = 32;
const GEMINI_REPLAY_TTL_MS = 60_000;

class GeminiReplayVault {
  private counter = 0;
  private expiryTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly entries = new Map<string, { binding: GeminiReplayBinding; content: GeminiContent; expiresAt: number }>();

  constructor(
    private readonly maxEntries = GEMINI_REPLAY_MAX_ENTRIES,
    private readonly ttlMs = GEMINI_REPLAY_TTL_MS,
    private readonly onExpiry?: (count: number) => void,
  ) {}

  clear(): void {
    this.entries.clear();
    if (this.expiryTimer !== null) clearTimeout(this.expiryTimer);
    this.expiryTimer = null;
  }

  count(): number {
    this.cleanup();
    return this.entries.size;
  }

  remember(content: GeminiContent, binding: GeminiReplayBinding): string | null {
    this.cleanup();
    if (this.entries.size >= this.maxEntries) {
      this.clear();
      return null;
    }
    const random = typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : (++this.counter).toString(36);
    const token = 'gemini-replay-' + random;
    this.entries.set(token, { binding, content, expiresAt: Date.now() + this.ttlMs });
    this.scheduleExpiry();
    return token;
  }

  take(value: unknown, binding: GeminiReplayBinding): GeminiContent | null {
    this.cleanup();
    if (typeof value !== 'string' || !/^gemini-replay-[A-Za-z0-9-]+$/.test(value)) return null;
    const entry = this.entries.get(value) ?? null;
    if (!entry || !sameReplayBinding(entry.binding, binding)) return null;
    // The Responses harness retains earlier output items in every later round.
    // Replay is therefore once per request assembly, for this exact immutable
    // call only, until bounded TTL/terminal cleanup.
    return entry.content;
  }

  private cleanup(): void {
    const now = Date.now();
    for (const [token, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(token);
    }
  }

  private scheduleExpiry(): void {
    if (this.expiryTimer !== null) clearTimeout(this.expiryTimer);
    this.expiryTimer = null;
    this.cleanup();
    let earliest = Number.POSITIVE_INFINITY;
    for (const entry of this.entries.values()) earliest = Math.min(earliest, entry.expiresAt);
    if (!Number.isFinite(earliest)) return;
    this.expiryTimer = setTimeout(() => {
      this.expiryTimer = null;
      this.cleanup();
      this.onExpiry?.(this.entries.size);
      this.scheduleExpiry();
    }, Math.max(0, earliest - Date.now()));
    const timerWithUnref = this.expiryTimer as unknown as { unref?: () => void };
    timerWithUnref.unref?.();
  }
}

/**
 * Keep thought-bearing text private only for the bounded active responder
 * session. The opaque token reaches the harness, never the provider text.
 */
/**
 * Resolve the local credential once for every Gemini CLI entrypoint. Empty or
 * whitespace-only preferred values intentionally fall through to GOOGLE_API_KEY.
 */
export function resolveGeminiApiKey(environment: {
  GEMINI_API_KEY?: string;
  GOOGLE_API_KEY?: string;
}): string {
  return environment.GEMINI_API_KEY?.trim() || environment.GOOGLE_API_KEY?.trim() || '';
}

function dataUrlPart(url: string): GeminiPart | null {
  const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/i.exec(url);

  return match ? { inlineData: { data: match[2], mimeType: match[1] } } : null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

const GEMINI_PROVIDER_TERMINAL_ERROR = 'Gemini provider response was blocked or incomplete.';
const GEMINI_NETWORK_ERROR = 'Gemini request failed before a response was received.';
const GEMINI_INTERACTIONS_NETWORK_ERROR = 'Gemini Interactions request failed before a response was received.';
const GEMINI_INTERACTION_CARDINALITY_ERROR = 'Gemini interaction returned multiple function calls; this automation run permits exactly one mutation call per round.';

export class GeminiInteractionFunctionCallCardinalityError extends Error {
  constructor() {
    super(GEMINI_INTERACTION_CARDINALITY_ERROR);
    this.name = 'GeminiInteractionFunctionCallCardinalityError';
  }
}

/**
 * A closed, provider-safe explanation of why GenerateContent did not yield a
 * usable terminal response. Values deliberately exclude provider prose, IDs,
 * safety categories, and finish-reason strings.
 */
export enum GeminiProviderTerminalClassification {
  PromptBlocked = 'prompt-blocked',
  CandidateCount = 'candidate-count',
  FinishMaxTokens = 'finish-max-tokens',
  FinishSafetyPolicy = 'finish-safety-policy',
  FinishMalformedFunctionCall = 'finish-malformed-function-call',
  MissingEmptyContent = 'missing-empty-content',
  UnsupportedPartShape = 'unsupported-part-shape',
  FinishOtherKnown = 'finish-other-known',
}

/** Preserves the legacy-safe message while allowing local callers to branch safely. */
export class GeminiProviderTerminalError extends Error {
  readonly classification: GeminiProviderTerminalClassification;

  constructor(classification: GeminiProviderTerminalClassification) {
    super(GEMINI_PROVIDER_TERMINAL_ERROR);
    this.name = 'GeminiProviderTerminalError';
    this.classification = classification;
  }
}

function terminalError(classification: GeminiProviderTerminalClassification): GeminiProviderTerminalError {
  return new GeminiProviderTerminalError(classification);
}

const GEMINI_JSON_MAX_DEPTH = 32;
const GEMINI_JSON_MAX_NODES = 10_000;
const GEMINI_JSON_MAX_SIZE = 256 * 1024;

async function parseBoundedGeminiJson(response: Response, signal?: AbortSignal): Promise<unknown> {
  const text = await readBoundedJsonResponseText(response, { maxBytes: GEMINI_JSON_MAX_SIZE, signal });
  return JSON.parse(text) as unknown;
}

/** Clones only bounded ordinary JSON data; never stringify provider-owned values directly. */
function normalizedJsonData(value: unknown): unknown | null {
  let nodes = 0;
  let size = 0;
  const ancestors = new Set<object>();
  try {
    const visit = (item: unknown, depth: number): unknown | null => {
      if (depth > GEMINI_JSON_MAX_DEPTH || ++nodes > GEMINI_JSON_MAX_NODES) return null;
      if (item === null || typeof item === 'boolean') return item;
      if (typeof item === 'string') {
        size += item.length;
        return size <= GEMINI_JSON_MAX_SIZE ? item : null;
      }
      if (typeof item === 'number') return Number.isFinite(item) ? item : null;
      if (typeof item !== 'object' || ancestors.has(item)) return null;

      const prototype = Object.getPrototypeOf(item);
      if (Array.isArray(item)) {
        if (prototype !== Array.prototype) return null;
        const names = Object.getOwnPropertyNames(item);
        const symbols = Object.getOwnPropertySymbols(item);
        if (symbols.length > 0 || names.length !== item.length + 1 || names[names.length - 1] !== 'length') return null;
        const output: unknown[] = [];
        ancestors.add(item);
        for (let index = 0; index < item.length; index += 1) {
          const key = index.toString();
          if (names[index] !== key) return null;
          const descriptor = Object.getOwnPropertyDescriptor(item, key);
          if (!descriptor || !descriptor.enumerable || descriptor.get || descriptor.set) return null;
          const child = visit(descriptor.value, depth + 1);
          if (child === null && descriptor.value !== null) return null;
          output.push(child);
        }
        ancestors.delete(item);
        return output;
      }
      if (prototype !== Object.prototype) return null;
      const names = Object.getOwnPropertyNames(item);
      if (Object.getOwnPropertySymbols(item).length > 0 || Object.keys(item).length !== names.length) return null;
      const output: Record<string, unknown> = {};
      ancestors.add(item);
      for (const key of names) {
        const descriptor = Object.getOwnPropertyDescriptor(item, key);
        if (!descriptor || !descriptor.enumerable || descriptor.get || descriptor.set || key === 'toJSON') return null;
        size += key.length;
        if (size > GEMINI_JSON_MAX_SIZE) return null;
        const child = visit(descriptor.value, depth + 1);
        if (child === null && descriptor.value !== null) return null;
        Object.defineProperty(output, key, { configurable: true, enumerable: true, value: child, writable: true });
      }
      ancestors.delete(item);
      return output;
    };
    return visit(value, 0);
  } catch {
    return null;
  }
}

function functionArguments(value: unknown): Record<string, unknown> {
  if (typeof value === 'string') {
    try {
      return requiredFunctionArguments(JSON.parse(value) as unknown, 'Gemini function call');
    } catch {
      throw new Error('Gemini function call must contain a JSON object of arguments.');
    }
  }

  return requiredFunctionArguments(value, 'Gemini function call');
}

function requiredFunctionArguments(value: unknown, label: string): Record<string, unknown> {
  if (typeof value === 'string') {
    try {
      const parsed = normalizedJsonData(JSON.parse(value) as unknown);
      const argumentsObject = record(parsed);
      if (argumentsObject) return argumentsObject;
    } catch {
      // Report the provider/history boundary rather than silently changing the call.
    }
  }

  const parsed = normalizedJsonData(value);
  const argumentsObject = record(parsed);
  if (argumentsObject) return argumentsObject;
  throw new Error(label + ' must contain a JSON object of arguments.');
}

function validOpaqueProviderValue(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.trim() === value
    && value.length <= 4096
    && !/[\p{Cc}\p{Cf}]/u.test(value);
}

/** Bytes fields are base64, not provider IDs: permit their documented size and alphabet separately. */
function validThoughtSignature(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > GEMINI_JSON_MAX_SIZE) return false;
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(value)) return false;
  const firstPadding = value.indexOf('=');
  const payloadLength = firstPadding === -1 ? value.length : firstPadding;
  const paddingLength = firstPadding === -1 ? 0 : value.length - firstPadding;
  return payloadLength % 4 !== 1 && (paddingLength === 0 || value.length % 4 === 0);
}

function normalizedPartMetadata(value: unknown): Record<string, unknown> | null {
  const normalized = normalizedJsonData(value);
  return record(normalized);
}

function validThought(value: unknown): value is boolean {
  return typeof value === 'boolean';
}

function terminalFinishReason(value: unknown): GeminiProviderTerminalClassification | null {
  if (typeof value !== 'string') return GeminiProviderTerminalClassification.UnsupportedPartShape;
  if (value === 'STOP') return null;
  if (value === 'MAX_TOKENS') return GeminiProviderTerminalClassification.FinishMaxTokens;
  if (value === 'SAFETY' || value === 'BLOCKLIST' || value === 'PROHIBITED_CONTENT' || value === 'SPII' || value === 'RECITATION'
    || value === 'IMAGE_SAFETY' || value === 'IMAGE_PROHIBITED_CONTENT' || value === 'IMAGE_RECITATION' || value === 'ESCALATION') {
    return GeminiProviderTerminalClassification.FinishSafetyPolicy;
  }
  if (value === 'MALFORMED_FUNCTION_CALL') return GeminiProviderTerminalClassification.FinishMalformedFunctionCall;
  if (value === 'FINISH_REASON_UNSPECIFIED' || value === 'LANGUAGE' || value === 'OTHER'
    || value === 'IMAGE_OTHER' || value === 'NO_IMAGE' || value === 'UNEXPECTED_TOOL_CALL'
    || value === 'TOO_MANY_TOOL_CALLS' || value === 'MISSING_THOUGHT_SIGNATURE' || value === 'MALFORMED_RESPONSE') {
    return GeminiProviderTerminalClassification.FinishOtherKnown;
  }
  return GeminiProviderTerminalClassification.UnsupportedPartShape;
}

function validPromptBlockReason(value: unknown): value is string {
  return value === 'BLOCK_REASON_UNSPECIFIED' || value === 'SAFETY' || value === 'OTHER'
    || value === 'BLOCKLIST' || value === 'PROHIBITED_CONTENT' || value === 'IMAGE_SAFETY';
}

function isCancellation(error: unknown): boolean {
  return error instanceof DOMException && (error.name === 'AbortError' || error.name === 'TimeoutError');
}

function requestContents(request: OpenAiResponsesRequest, replayVault?: GeminiReplayVault): GeminiContent[] {
  const contents: GeminiContent[] = [];
  const functionCalls = new Map<string, { name: string; providerCallId?: string }>();
  const replayTokens = new Set<string>();

  for (const item of request.input) {
    const input = record(item);
    if (!input) continue;

    if (input.role === 'user' && Array.isArray(input.content)) {
      const parts: GeminiPart[] = [];
      for (const content of input.content) {
        const part = record(content);
        if (!part) continue;
        if (part.type === 'input_text' && typeof part.text === 'string') parts.push({ text: part.text });
        if (part.type === 'input_image' && typeof part.image_url === 'string') {
          const image = dataUrlPart(part.image_url);
          if (image) parts.push(image);
        }
      }
      if (parts.length > 0) contents.push({ parts, role: 'user' });
      continue;
    }

    if (input.type === 'function_call' && typeof input.name === 'string') {
      const hasReplayToken = Object.prototype.hasOwnProperty.call(input, GEMINI_REPLAY_TOKEN);
      const callId = typeof input.call_id === 'string' ? input.call_id : undefined;
      const providerCallId = typeof input[GEMINI_PROVIDER_CALL_ID] === 'string'
        ? input[GEMINI_PROVIDER_CALL_ID]
        : undefined;
      if (hasReplayToken) {
        if (!callId || typeof input.arguments !== 'string'
          || (input[GEMINI_PROVIDER_CALL_ID] !== undefined && typeof input[GEMINI_PROVIDER_CALL_ID] !== 'string')
          || input.thoughtSignature !== undefined) {
          throw new Error('Gemini continuation metadata is unavailable.');
        }
        const token = input[GEMINI_REPLAY_TOKEN];
        if (typeof token !== 'string' || replayTokens.has(token)) throw new Error('Gemini continuation metadata is unavailable.');
        replayTokens.add(token);
        const replayContent = replayVault?.take(token, {
          argumentsJson: input.arguments,
          callId,
          name: input.name,
          ...(providerCallId ? { providerCallId } : {}),
        }) ?? null;
        if (!replayContent) throw new Error('Gemini continuation metadata is unavailable.');
        functionCalls.set(callId, { name: input.name, providerCallId });
        contents.push(replayContent);
        continue;
      }
      const thoughtSignature = input.thoughtSignature === undefined
        ? undefined
        : validOpaqueProviderValue(input.thoughtSignature) ? input.thoughtSignature : null;
      if (thoughtSignature === null) throw new Error('Gemini thought signature is invalid.');
      if (callId) functionCalls.set(callId, { name: input.name, providerCallId });
      contents.push({
        parts: [{
          functionCall: {
            args: functionArguments(input.arguments),
            ...(providerCallId ? { id: providerCallId } : {}),
            name: input.name,
          },
          ...(thoughtSignature !== undefined ? { thoughtSignature } : {}),
        }],
        role: 'model',
      });
      continue;
    }

    if (input.type === 'function_call_output' && typeof input.call_id === 'string') {
      const functionCall = functionCalls.get(input.call_id);
      if (!functionCall || typeof input.output !== 'string') throw new Error('Gemini function call output is malformed.');
      let result: unknown = input.output;
      try { result = JSON.parse(input.output) as unknown; } catch { /* retain text */ }
      contents.push({
        parts: [{
          functionResponse: {
            ...(functionCall.providerCallId ? { id: functionCall.providerCallId } : {}),
            name: functionCall.name,
            response: { result },
          },
        }],
        role: 'user',
      });
    }
  }
  return contents;
}

/**
 * GenerateContent accepts a deliberately smaller JSON Schema subset than the
 * local proposal parsers. Keep the local definitions precise, then project
 * them only at the provider boundary. The provider schema remains advisory:
 * every returned argument is revalidated against the original local contract.
 */
const GEMINI_FUNCTION_SCHEMA_KEYS = new Set([
  '$anchor', '$defs', '$id', '$ref', 'additionalProperties', 'anyOf', 'description',
  'enum', 'format', 'items', 'maximum', 'maxItems', 'minimum', 'minItems',
  'prefixItems', 'properties', 'propertyOrdering', 'required', 'title', 'type',
]);

function geminiFunctionSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(geminiFunctionSchema);
  const source = record(value);
  if (!source) return value;
  const projected: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(source)) {
    if (!GEMINI_FUNCTION_SCHEMA_KEYS.has(key)) continue;
    if (key === 'properties' || key === '$defs') {
      const properties = record(item);
      if (!properties) continue;
      projected[key] = Object.fromEntries(Object.entries(properties).map(([name, schema]) => [name, geminiFunctionSchema(schema)]));
      continue;
    }
    if (key === 'additionalProperties') {
      projected[key] = typeof item === 'boolean' ? item : geminiFunctionSchema(item);
      continue;
    }
    projected[key] = geminiFunctionSchema(item);
  }
  return projected;
}

/**
 * ADR 0033: the harness expresses image fidelity as the provider-neutral
 * `detail` field; generateContent has no per-part equivalent, so any 'high'
 * part raises the request-level media resolution. Requests without a
 * high-detail image keep their previous byte shape.
 */
function requestsHighMediaResolution(request: OpenAiResponsesRequest): boolean {
  for (const item of request.input) {
    const input = record(item);
    if (!input || input.role !== 'user' || !Array.isArray(input.content)) continue;
    for (const content of input.content) {
      const part = record(content);
      if (part && part.type === 'input_image' && part.detail === 'high') return true;
    }
  }
  return false;
}

function geminiRequest(request: OpenAiResponsesRequest, thinkingLevel?: GeminiThinkingLevel, replayVault?: GeminiReplayVault): Record<string, unknown> {
  const functionCallingConfig = request.tool_choice === 'required'
    ? {
        allowedFunctionNames: request.tools.map((tool) => tool.name),
        mode: 'ANY',
      }
    : { mode: 'AUTO' };
  return {
    contents: requestContents(request, replayVault),
    generationConfig: {
      maxOutputTokens: request.max_output_tokens,
      ...(requestsHighMediaResolution(request) ? { mediaResolution: 'MEDIA_RESOLUTION_HIGH' } : {}),
      ...(thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {}),
    },
    // Explicitly opt out of provider-side request storage for every call,
    // including follow-up tool rounds.
    store: false,
    systemInstruction: { parts: [{ text: request.instructions }] },
    toolConfig: { functionCallingConfig },
    tools: [{ functionDeclarations: request.tools.map((tool) => ({
      description: tool.description,
      name: tool.name,
      parametersJsonSchema: geminiFunctionSchema(tool.parameters),
    })) }],
  };
}

function normalizedGenerateContentPart(value: unknown): GeminiPart | null {
  const part = record(value);
  if (!part) return null;
  const hasText = Object.prototype.hasOwnProperty.call(part, 'text');
  const hasFunctionCall = Object.prototype.hasOwnProperty.call(part, 'functionCall');
  const hasThought = Object.prototype.hasOwnProperty.call(part, 'thought');
  const hasSignature = Object.prototype.hasOwnProperty.call(part, 'thoughtSignature');
  const hasMetadata = Object.prototype.hasOwnProperty.call(part, 'partMetadata');
  const keys = Object.keys(part);
  const allowed = (key: string) => key === 'text' || key === 'functionCall' || key === 'thought' || key === 'thoughtSignature' || key === 'partMetadata';
  if (keys.some((key) => !allowed(key)) || (hasText && hasFunctionCall)) return null;
  if (hasThought && !validThought(part.thought)) return null;
  if (hasSignature && !validThoughtSignature(part.thoughtSignature)) return null;
  // Metadata is an opaque ordinary JSON object. It is only ever retained by a
  // private replay token, never reflected into output text or tool arguments.
  const partMetadata = hasMetadata ? normalizedPartMetadata(part.partMetadata) : undefined;
  if (hasMetadata && !partMetadata) return null;
  const metadata = partMetadata ? { partMetadata } : {};
  const thought = hasThought ? { thought: part.thought as boolean } : {};
  const thoughtSignature = hasSignature ? { thoughtSignature: part.thoughtSignature as string } : {};

  if (hasText) {
    if (typeof part.text !== 'string') return null;
    return { text: part.text, ...thought, ...thoughtSignature, ...metadata };
  }
  if (hasFunctionCall) {
    const functionCall = record(part.functionCall);
    if (!functionCall || !Object.prototype.hasOwnProperty.call(functionCall, 'args')
      || !validOpaqueProviderValue(functionCall.name)
      || Object.keys(functionCall).some((key) => key !== 'args' && key !== 'id' && key !== 'name')
      || (functionCall.id !== undefined && !validOpaqueProviderValue(functionCall.id))) return null;
    try {
      return {
        functionCall: {
          args: requiredFunctionArguments(functionCall.args, 'Gemini function call ' + functionCall.name),
          ...(functionCall.id === undefined ? {} : { id: functionCall.id }),
          name: functionCall.name,
        },
        ...thought,
        ...thoughtSignature,
        ...metadata,
      };
    } catch {
      return null;
    }
  }
  // Gemini may emit a signature-only thought Part between ordinary Parts. It
  // is nonterminal but must survive in exact order for a later tool round.
  if (!hasMetadata && (hasThought || hasSignature)) return { ...thought, ...thoughtSignature };
  return null;
}

/** Converts Gemini's function-call response into the harness's provider-neutral Responses shape. */
function normalizeGeminiAutomationResponseValue(response: unknown, replayVault?: GeminiReplayVault): unknown {
  const root = record(response);
  if (!root) throw terminalError(GeminiProviderTerminalClassification.UnsupportedPartShape);
  const hasPromptFeedback = Object.prototype.hasOwnProperty.call(root, 'promptFeedback');
  const promptFeedback = hasPromptFeedback ? record(root.promptFeedback) : null;
  if (hasPromptFeedback && !promptFeedback) {
    throw terminalError(GeminiProviderTerminalClassification.UnsupportedPartShape);
  }
  if (promptFeedback && Object.prototype.hasOwnProperty.call(promptFeedback, 'blockReason')) {
    if (!validPromptBlockReason(promptFeedback.blockReason)) {
      throw terminalError(GeminiProviderTerminalClassification.UnsupportedPartShape);
    }
    throw terminalError(GeminiProviderTerminalClassification.PromptBlocked);
  }
  if (!Array.isArray(root.candidates) || root.candidates.length !== 1) {
    throw terminalError(GeminiProviderTerminalClassification.CandidateCount);
  }
  const candidate = record(root.candidates[0]);
  if (!candidate) throw terminalError(GeminiProviderTerminalClassification.CandidateCount);
  const finishClassification = terminalFinishReason(candidate.finishReason);
  if (finishClassification) throw terminalError(finishClassification);
  const content = candidate ? record(candidate.content) : null;
  if (!content || !Array.isArray(content.parts) || content.parts.length === 0) {
    throw terminalError(GeminiProviderTerminalClassification.MissingEmptyContent);
  }
  const parts = content.parts;
  const output: unknown[] = [];
  const texts: string[] = [];
  const providerCallIds = new Set<string>();
  const localCallIds = new Set<string>();
  const normalizedParts: GeminiPart[] = [];
  let hasTerminalPart = false;

  for (const value of parts) {
    const part = normalizedGenerateContentPart(value);
    if (!part) throw terminalError(GeminiProviderTerminalClassification.UnsupportedPartShape);
    normalizedParts.push(part);
    if ('text' in part && part.thought !== true && part.text.trim()) hasTerminalPart = true;
    if ('functionCall' in part) {
      hasTerminalPart = true;
      if (part.functionCall.id !== undefined && providerCallIds.has(part.functionCall.id)) {
        throw terminalError(GeminiProviderTerminalClassification.UnsupportedPartShape);
      }
      if (part.functionCall.id !== undefined) providerCallIds.add(part.functionCall.id);
    }
  }
  if (!hasTerminalPart) throw terminalError(GeminiProviderTerminalClassification.MissingEmptyContent);

  const functionPartCount = normalizedParts.filter((part) => 'functionCall' in part).length;
  if (replayVault && functionPartCount > 1) {
    throw terminalError(GeminiProviderTerminalClassification.UnsupportedPartShape);
  }
  const replayFunctionPart = normalizedParts.find((part): part is Extract<GeminiPart, { functionCall: unknown }> => 'functionCall' in part);
  let replayCallId: string | undefined;
  if (replayFunctionPart) {
    replayCallId = replayFunctionPart.functionCall.id;
    if (!replayCallId) {
      const prefix = 'gemini-call-' + normalizedParts.indexOf(replayFunctionPart).toString();
      replayCallId = prefix;
      let suffix = 1;
      while (providerCallIds.has(replayCallId)) {
        replayCallId = prefix + '-' + suffix.toString();
        suffix += 1;
      }
    }
  }
  const replayToken = functionPartCount === 1
    && replayFunctionPart && replayCallId
    ? replayVault?.remember({ parts: normalizedParts, role: 'model' }, {
      argumentsJson: JSON.stringify(replayFunctionPart.functionCall.args),
      callId: replayCallId,
      name: replayFunctionPart.functionCall.name,
      ...(replayFunctionPart.functionCall.id ? { providerCallId: replayFunctionPart.functionCall.id } : {}),
    })
    : undefined;
  if (replayVault && functionPartCount === 1 && !replayToken) {
    throw terminalError(GeminiProviderTerminalClassification.UnsupportedPartShape);
  }
  normalizedParts.forEach((part, index) => {
    // Thought text is execution metadata, not user-visible provider prose.
    if ('text' in part) {
      if (part.thought !== true) texts.push(part.text);
    }
    if ('functionCall' in part) {
      const functionCall = part.functionCall;
      const providerCallId = functionCall.id;
      let callId = providerCallId;
      if (!callId) {
        const localIdPrefix = 'gemini-call-' + index.toString();
        callId = localIdPrefix;
        let suffix = 1;
        while (providerCallIds.has(callId) || localCallIds.has(callId)) {
          callId = localIdPrefix + '-' + suffix.toString();
          suffix += 1;
        }
      }
      localCallIds.add(callId);
      const normalizedCall: Record<string, unknown> = {
        arguments: JSON.stringify(functionCall.args),
        // This is a harness-local correlation ID when Gemini omitted its optional ID.
        call_id: callId,
        name: functionCall.name,
        type: 'function_call',
      };
      if (providerCallId) normalizedCall[GEMINI_PROVIDER_CALL_ID] = providerCallId;
      // Reconstructing individual Parts would lose the provider Content's
      // grouping. Replay its complete validated model Content as exact bounded
      // history for the matching call only.
      if (replayToken) normalizedCall[GEMINI_REPLAY_TOKEN] = replayToken;
      output.push(normalizedCall);
    }
  });

  return { id: typeof root.responseId === 'string' ? root.responseId : null, output, output_text: texts.join('\n').trim() };
}

export function normalizeGeminiAutomationResponse(response: unknown): unknown {
  try {
    // The exported parser is intentionally storage-free. Only a responder
    // closure owns replay state for an immediate in-process continuation.
    return normalizeGeminiAutomationResponseValue(response);
  } catch (error) {
    if (error instanceof GeminiProviderTerminalError) throw error;
    throw terminalError(GeminiProviderTerminalClassification.UnsupportedPartShape);
  }
}

function requestHasGeminiReplayMetadata(request: OpenAiResponsesRequest): boolean {
  for (const value of request.input) {
    const item = record(value);
    if (!item) continue;
    if (Object.prototype.hasOwnProperty.call(item, GEMINI_REPLAY_TOKEN)) return true;
  }
  return false;
}

function normalizedResponseHasFunctionCall(value: unknown): boolean {
  const root = record(value);
  const output = root && Array.isArray(root.output) ? root.output : [];
  return output.some((item) => record(item)?.type === 'function_call');
}

function reducedReplayLimit(value: unknown, maximum: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return maximum;
  return Math.max(1, Math.min(maximum, Math.floor(value)));
}

/**
 * A responder owns its continuation vault for one in-process automation run.
 * Call dispose when that run settles so retained model Content is not kept
 * around merely for its bounded TTL. This opaque callable deliberately exposes
 * neither replay tokens nor provider content.
 */
export type GeminiNodeResponder = (request: OpenAiResponsesRequest) => Promise<unknown>;

const geminiResponderDisposers = new WeakMap<GeminiNodeResponder, () => void>();

/**
 * Synchronously discard one responder's continuation-only state. This is safe
 * to call more than once and does not make a network request.
 */
export function disposeGeminiNodeResponder(responder: GeminiNodeResponder): void {
  geminiResponderDisposers.get(responder)?.();
}

export function geminiNodeResponder(options: {
  apiKey?: string;
  endpoint?: string;
  fetcher?: typeof fetch;
  signal?: AbortSignal;
  thinkingLevel?: GeminiThinkingLevel;
  /** Test-only count observer; it never receives replay tokens or provider data. */
  replayVaultTestOptions?: { maxEntries?: number; onCount?: (count: number) => void; ttlMs?: number };
}): GeminiNodeResponder {
  const apiKey = options.apiKey?.trim() ?? '';
  if (!apiKey) throw new Error('GEMINI_API_KEY or GOOGLE_API_KEY is required for live Gemini automation.');
  const testOptions = options.replayVaultTestOptions;
  const replayVault = new GeminiReplayVault(
    reducedReplayLimit(testOptions?.maxEntries, GEMINI_REPLAY_MAX_ENTRIES),
    reducedReplayLimit(testOptions?.ttlMs, GEMINI_REPLAY_TTL_MS),
    testOptions?.onCount,
  );
  const reportVaultCount = () => testOptions?.onCount?.(replayVault.count());

  let disposed = false;
  const responder: GeminiNodeResponder = async (request) => {
    if (!requestHasGeminiReplayMetadata(request)) replayVault.clear();
    reportVaultCount();
    const model = request.model.trim() || GEMINI_AUTOMATION_DEFAULT_MODEL;
    const endpoint = (options.endpoint ?? GEMINI_AUTOMATION_DEFAULT_ENDPOINT).replace(/\/$/, '')
      + '/models/' + encodeURIComponent(model) + ':generateContent';
    let body: string;
    try {
      body = JSON.stringify(geminiRequest(request, options.thinkingLevel, replayVault));
    } catch (error) {
      replayVault.clear();
      reportVaultCount();
      throw error;
    }
    let response: Response;
    try {
      response = await (options.fetcher ?? fetch)(endpoint, {
        body,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey }, method: 'POST', signal: options.signal,
      });
    } catch (error) {
      replayVault.clear();
      reportVaultCount();
      if (isCancellation(error)) throw error;
      throw new Error(GEMINI_NETWORK_ERROR);
    }
    if (!response.ok) {
      replayVault.clear();
      reportVaultCount();
      throw new Error('Gemini request failed: ' + response.status.toString());
    }
    try {
      const normalized = normalizeGeminiAutomationResponseValue(await parseBoundedGeminiJson(response, options.signal), replayVault);
      if (!normalizedResponseHasFunctionCall(normalized)) replayVault.clear();
      reportVaultCount();
      return normalized;
    } catch (error) {
      replayVault.clear();
      reportVaultCount();
      if (isCancellation(error)) throw error;
      if (error instanceof GeminiProviderTerminalError) throw error;
      throw terminalError(GeminiProviderTerminalClassification.UnsupportedPartShape);
    }
  };
  geminiResponderDisposers.set(responder, () => {
    if (disposed) return;
    disposed = true;
    replayVault.clear();
    // The only observer is test-only and receives this safe cardinality alone.
    reportVaultCount();
  });
  return responder;
}

type GeminiInteractionContent =
  | { text: string; type: 'text' }
  | { data: string; mime_type: string; resolution?: 'high' | 'low'; type: 'image' }
  | { resolution?: 'high' | 'low'; type: 'image'; uri: string };

type GeminiInteractionStep =
  | { content: GeminiInteractionContent[]; type: 'user_input' }
  | { arguments: Record<string, unknown>; id: string; name: string; type: 'function_call' }
  | { call_id: string; name: string; result: Array<{ text: string; type: 'text' }>; type: 'function_result' }
  | { signature: string; summary?: GeminiInteractionContent[]; type: 'thought' }
  | { content: GeminiInteractionContent[]; type: 'model_output' };

function requiredProviderId(value: unknown, label: string): string {
  if (validOpaqueProviderValue(value)) return value;
  throw new Error(label + ' is missing the provider function-call ID.');
}

const GEMINI_INTERACTIONS_IMAGE_MIME_TYPES = new Set([
  'image/png', 'image/jpeg', 'image/webp', 'image/heic', 'image/heif',
  'image/gif', 'image/bmp', 'image/tiff',
]);

function interactionImageResolution(value: unknown): 'high' | 'low' | undefined {
  if (value === undefined || value === 'auto') return undefined;
  if (value === 'low' || value === 'high') return value;
  throw new Error('Gemini image detail must be "low", "high", or "auto".');
}

function interactionImage(url: unknown, detail: unknown): Extract<GeminiInteractionContent, { type: 'image' }> {
  if (typeof url !== 'string' || url.trim().length === 0) {
    throw new Error('Gemini image input must contain an image_url string.');
  }

  const resolution = interactionImageResolution(detail);
  const data = /^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/i.exec(url);
  if (data) {
    const mimeType = data[1].toLowerCase();
    if (!GEMINI_INTERACTIONS_IMAGE_MIME_TYPES.has(mimeType)) {
      throw new Error('Gemini image input uses unsupported MIME type "' + data[1] + '".');
    }
    return { data: data[2], mime_type: mimeType, ...(resolution ? { resolution } : {}), type: 'image' };
  }
  if (url.startsWith('data:')) {
    throw new Error('Gemini image input contains a malformed data URL.');
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('Gemini image input must use a valid https or http URL.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Gemini image input uses unsupported URL scheme "' + parsed.protocol + '".');
  }
  return { ...(resolution ? { resolution } : {}), type: 'image', uri: url };
}

function interactionContent(value: unknown, label: string): GeminiInteractionContent[] {
  if (!Array.isArray(value)) throw new Error(label + ' must be an array.');

  return value.map((item, index) => {
    const content = record(item);
    if (!content || typeof content.type !== 'string') {
      throw new Error(label + '[' + index.toString() + '] is malformed.');
    }
    if (content.type === 'text' && typeof content.text === 'string') {
      return { text: content.text, type: 'text' };
    }
    if (content.type === 'image' && typeof content.data === 'string' && typeof content.mime_type === 'string') {
      return { data: content.data, mime_type: content.mime_type, type: 'image' };
    }
    throw new Error(label + '[' + index.toString() + '] has unsupported content.');
  });
}

/**
 * Turns the provider-neutral harness history into the stateless Interactions
 * history. The returned values are request-local; no provider response is
 * retained by this transport between calls.
 */
function interactionInput(request: OpenAiResponsesRequest): GeminiInteractionStep[] {
  const steps: GeminiInteractionStep[] = [];
  const functionNames = new Map<string, string>();

  for (const item of request.input) {
    const input = record(item);
    if (!input) continue;

    if (input.role === 'user' && Array.isArray(input.content)) {
      const content: GeminiInteractionContent[] = [];
      for (const value of input.content) {
        const part = record(value);
        if (!part) continue;
        if (part.type === 'input_text' && typeof part.text === 'string') {
          content.push({ text: part.text, type: 'text' });
        } else if (part.type === 'input_image') {
          content.push(interactionImage(part.image_url, part.detail));
        }
      }
      if (content.length > 0) steps.push({ content, type: 'user_input' });
      continue;
    }

    if (input.type === 'thought') {
      const signature = validOpaqueProviderValue(input.signature)
        ? input.signature
        : null;
      if (!signature) throw new Error('Gemini thought step is missing its signature.');
      const summary = input.summary === undefined ? undefined : interactionContent(input.summary, 'Gemini thought summary');
      steps.push(summary ? { signature, summary, type: 'thought' } : { signature, type: 'thought' });
      continue;
    }

    if (input.type === 'model_output') {
      steps.push({ content: interactionContent(input.content, 'Gemini model output'), type: 'model_output' });
      continue;
    }

    if (input.type === 'function_call') {
      const id = requiredProviderId(input.id, 'Gemini function call');
      if (typeof input.name !== 'string' || input.name.trim().length === 0) {
        throw new Error('Gemini function call is missing its name.');
      }
      const argumentsValue = requiredFunctionArguments(input.arguments, 'Gemini function call ' + input.name);
      if (functionNames.has(id)) throw new Error('Gemini function call IDs must be unique non-empty provider values.');
      functionNames.set(id, input.name);
      steps.push({ arguments: argumentsValue, id, name: input.name, type: 'function_call' });
      continue;
    }

    if (input.type === 'function_call_output') {
      const callId = requiredProviderId(input.call_id, 'Gemini function result');
      const name = functionNames.get(callId);
      if (!name) throw new Error('Gemini function result does not match a provider function-call ID.');
      if (typeof input.output !== 'string') throw new Error('Gemini function result must be text.');
      steps.push({ call_id: callId, name, result: [{ text: input.output, type: 'text' }], type: 'function_result' });
    }
  }

  return steps;
}

function geminiInteractionsRequest(request: OpenAiResponsesRequest, thinkingLevel?: GeminiThinkingLevel): Record<string, unknown> {
  return {
    generation_config: {
      max_output_tokens: request.max_output_tokens,
      ...(thinkingLevel ? { thinking_level: thinkingLevel } : {}),
      ...(request.tool_choice === 'required' ? {
        tool_choice: {
          allowed_tools: {
            mode: 'any',
            tools: request.tools.map((tool) => tool.name),
          },
        },
      } : {}),
    },
    input: interactionInput(request),
    model: request.model.trim() || GEMINI_AUTOMATION_DEFAULT_MODEL,
    store: false,
    system_instruction: request.instructions,
    tools: request.tools.map((tool) => ({
      description: tool.description,
      name: tool.name,
      parameters: geminiFunctionSchema(tool.parameters),
      type: 'function',
    })),
  };
}

function interactionResponseStep(value: unknown, index: number): GeminiInteractionStep {
  const step = record(value);
  if (!step || typeof step.type !== 'string') throw new Error('Gemini interaction step[' + index.toString() + '] is malformed.');

  if (step.type === 'thought') {
    const signature = validOpaqueProviderValue(step.signature) ? step.signature : null;
    if (!signature) throw new Error('Gemini thought step[' + index.toString() + '] is missing its signature.');
    const summary = step.summary === undefined ? undefined : interactionContent(step.summary, 'Gemini thought step[' + index.toString() + '].summary');
    return summary ? { signature, summary, type: 'thought' } : { signature, type: 'thought' };
  }
  if (step.type === 'function_call') {
    const id = requiredProviderId(step.id, 'Gemini function call step[' + index.toString() + ']');
    if (typeof step.name !== 'string' || step.name.trim().length === 0) {
      throw new Error('Gemini function call step[' + index.toString() + '] is missing its name.');
    }
    return { arguments: requiredFunctionArguments(step.arguments, 'Gemini function call ' + step.name), id, name: step.name, type: 'function_call' };
  }
  if (step.type === 'model_output') {
    return { content: interactionContent(step.content, 'Gemini model output step[' + index.toString() + ']'), type: 'model_output' };
  }
  throw new Error('Gemini interaction step[' + index.toString() + '] has unsupported type "' + step.type + '".');
}

/** Converts a terminal Interactions response to the existing harness response shape. */
function normalizeGeminiInteractionsAutomationResponseValue(response: unknown): unknown {
  const root = record(response);
  if (!root) throw new Error('Gemini interaction response must be an object.');
  const status = typeof root.status === 'string' ? root.status : null;
  if (status === 'blocked' || status === 'incomplete' || root.incomplete_details !== undefined || root.blocked === true) {
    throw new Error(GEMINI_PROVIDER_TERMINAL_ERROR);
  }
  if (status !== 'completed' && status !== 'requires_action') {
    throw new Error(GEMINI_PROVIDER_TERMINAL_ERROR);
  }
  if (!Array.isArray(root.steps)) throw new Error('Gemini interaction response is missing steps.');

  const output = root.steps.map(interactionResponseStep);
  const seenFunctionIds = new Set<string>();
  for (const step of output) {
    if (step.type === 'function_call') {
      if (seenFunctionIds.has(step.id)) throw new Error('Gemini function call IDs must be unique non-empty provider values.');
      seenFunctionIds.add(step.id);
    }
  }
  const functionCallCount = output.filter((step) => step.type === 'function_call').length;
  const text = output
    .filter((step): step is Extract<GeminiInteractionStep, { type: 'model_output' }> => step.type === 'model_output')
    .flatMap((step) => step.content)
    .flatMap((content) => content.type === 'text' ? [content.text] : []);

  if (status === 'requires_action' && functionCallCount === 0) {
    throw new Error('Gemini interaction requires action but returned no usable function calls.');
  }
  if (status === 'requires_action' && functionCallCount > 1) {
    throw new GeminiInteractionFunctionCallCardinalityError();
  }
  if (status === 'completed' && functionCallCount > 0) {
    throw new Error('Gemini interaction completed with unresolved function calls.');
  }
  if (status === 'completed' && text.length === 0) {
    throw new Error('Gemini interaction completed without terminal text output.');
  }
  if (status === 'completed' && !text.some((value) => value.trim().length > 0)) {
    throw new Error('Gemini interaction completed without terminal text output.');
  }

  return {
    id: typeof root.id === 'string' ? root.id : null,
    output,
    output_text: text.join('\n').trim(),
  };
}

export function normalizeGeminiInteractionsAutomationResponse(response: unknown): unknown {
  try {
    return normalizeGeminiInteractionsAutomationResponseValue(response);
  } catch (error) {
    if (error instanceof GeminiInteractionFunctionCallCardinalityError) throw error;
    throw new Error(GEMINI_PROVIDER_TERMINAL_ERROR);
  }
}

/**
 * Direct REST transport for the stateless Gemini Interactions API. It is not
 * wired into current callers so the generateContent path remains unchanged.
 */
export function geminiInteractionsNodeResponder(options: {
  apiKey?: string;
  endpoint?: string;
  fetcher?: typeof fetch;
  signal?: AbortSignal;
  thinkingLevel?: GeminiThinkingLevel;
}): (request: OpenAiResponsesRequest) => Promise<unknown> {
  const apiKey = options.apiKey?.trim() ?? '';
  if (!apiKey) throw new Error('GEMINI_API_KEY or GOOGLE_API_KEY is required for live Gemini automation.');

  return async (request) => {
    const body = JSON.stringify(geminiInteractionsRequest(request, options.thinkingLevel));
    let response: Response;
    try {
      response = await (options.fetcher ?? fetch)(options.endpoint ?? GEMINI_AUTOMATION_INTERACTIONS_ENDPOINT, {
        body,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey }, method: 'POST', signal: options.signal,
      });
    } catch (error) {
      if (isCancellation(error)) throw error;
      throw new Error(GEMINI_INTERACTIONS_NETWORK_ERROR);
    }
    if (!response.ok) {
      throw new Error('Gemini Interactions request failed: ' + response.status.toString());
    }
    try {
      return normalizeGeminiInteractionsAutomationResponse(await parseBoundedGeminiJson(response, options.signal));
    } catch (error) {
      if (isCancellation(error)) throw error;
      if (error instanceof GeminiInteractionFunctionCallCardinalityError) throw error;
      throw new Error(GEMINI_PROVIDER_TERMINAL_ERROR);
    }
  };
}
