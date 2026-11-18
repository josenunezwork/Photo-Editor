/**
 * Anthropic Messages API transport (DT5).
 *
 * Structured exactly like `geminiNodeTransport.ts`, and for the same reason:
 * the harness speaks ONE internal wire (`OpenAiResponsesRequest`), and each
 * vendor gets a pure request translator, a pure bounded response normalizer,
 * and a `fetch`-seamed responder built from the two. Nothing upstream of this
 * file learns that a third vendor exists, and the recording seam stays the
 * injected `fetcher` so a cassette replay re-runs the whole normalizer rather
 * than a pre-digested result.
 *
 * Authority: none. ADR 0041 — a council provider call is propose-only. This
 * module moves bytes and refuses malformed ones; it cannot execute, publish,
 * or write storage, because the grammar it hands back has no field that could.
 *
 * Credentials: the key is read from an injected option, sent only as the
 * `x-api-key` header, and never interpolated into an error message. Failures
 * carry a status code or a closed classification — never a response body, and
 * never provider prose.
 *
 * Deliberately NOT sent, on every request: `temperature`, `top_p`, `top_k`, and
 * `thinking.budget_tokens`. All four are removed on the current models and
 * return 400. Adaptive thinking is the models' own default, so the absence of a
 * `thinking` field is the correct request, not an omission.
 */
import type { OpenAiResponsesRequest } from './responsesProtocol';
import { readBoundedJsonResponseText } from './boundedJsonResponse';
import { isCancellation, validOpaqueProviderValue } from './providerValueHygiene';
import { ANTHROPIC_AUTOMATION_DEFAULT_MODEL, type AnthropicEffortV1 } from './anthropicDefaults';

export { ANTHROPIC_AUTOMATION_DEFAULT_MODEL } from './anthropicDefaults';

/** The external Node runner's defaults; no Anthropic credential reaches the browser bundle. */
export const ANTHROPIC_AUTOMATION_DEFAULT_ENDPOINT = 'https://api.anthropic.com/v1/messages';
/**
 * Pinned wire version. Changing it is an API migration, not a tuning knob.
 * 2026-10-21 rejects `temperature`/`top_p`/`top_k` (never sent here), a
 * `document` block in an assistant turn and cited text in a user turn (this
 * transport builds neither), so the move from 2023-06-01 changed no body.
 */
export const ANTHROPIC_AUTOMATION_API_VERSION = '2026-10-21';

const ANTHROPIC_JSON_MAX_DEPTH = 32;
const ANTHROPIC_JSON_MAX_NODES = 10_000;
const ANTHROPIC_JSON_MAX_SIZE = 256 * 1024;
const ANTHROPIC_MAX_CONTENT_BLOCKS = 64;
const ANTHROPIC_MAX_TEXT_LENGTH = 32_768;
const ANTHROPIC_MAX_OUTPUT_TOKENS = 128_000;

const ANTHROPIC_PROVIDER_TERMINAL_ERROR = 'Anthropic provider response was blocked or incomplete.';
const ANTHROPIC_NETWORK_ERROR = 'Anthropic request failed before a response was received.';
const ANTHROPIC_REQUEST_IMAGE_ERROR = 'Anthropic image input must be a supported base64 data URL.';
const ANTHROPIC_REQUEST_TEXT_ERROR = 'Anthropic text input must be a non-empty string.';
const ANTHROPIC_REQUEST_TOOL_CALL_ERROR = 'Anthropic tool call history is malformed.';
const ANTHROPIC_REQUEST_TOOL_RESULT_ERROR = 'Anthropic tool result does not match a prior tool call.';
const ANTHROPIC_REQUEST_TRANSCRIPT_ERROR = 'Anthropic requests must begin with a user message.';
const ANTHROPIC_REQUEST_ITEM_ERROR = 'Anthropic transcript carries an item this transport does not translate.';
const ANTHROPIC_REQUEST_PART_ERROR = 'Anthropic user content carries a part this transport does not translate.';
const ANTHROPIC_REQUEST_BUDGET_ERROR = 'Anthropic max_tokens must be a positive bounded integer.';
const ANTHROPIC_REQUEST_TOOL_CHOICE_ERROR = 'Anthropic tool choice “required” needs at least one declared tool.';
const ANTHROPIC_REQUEST_OUTPUT_FORMAT_ERROR = 'Anthropic requests carry either declared tools or a JSON output format, never both.';

/** Only the media types the Messages API documents for image blocks. */
const ANTHROPIC_IMAGE_MEDIA_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);

type AnthropicRequestContent =
  | { text: string; type: 'text' }
  | { source: { data: string; media_type: string; type: 'base64' }; type: 'image' }
  | { id: string; input: Record<string, unknown>; name: string; type: 'tool_use' }
  | { content: string; tool_use_id: string; type: 'tool_result' };

interface AnthropicRequestMessage {
  content: AnthropicRequestContent[];
  role: 'assistant' | 'user';
}

/** A closed JSON-schema envelope for `output_config.format`. */
export interface AnthropicJsonOutputFormatV1 {
  readonly schema: Record<string, unknown>;
}

export interface AnthropicRequestOptionsV1 {
  /** Emitted as `output_config.effort`; omit (or pass null) for models that reject it. */
  readonly effort?: AnthropicEffortV1 | null;
  /** Emitted as `output_config.format`; refused alongside declared tools. */
  readonly outputFormat?: AnthropicJsonOutputFormatV1 | null;
}

/**
 * Bounded, per-turn token counts. These ride a callback rather than the
 * normalized wire record on purpose: adding an optional field to that record
 * would oblige EVERY reader of it to admit and parity-test a field none of them
 * needs (three prior regressions in this repo came from exactly that). They are
 * cost telemetry and never authority (ADR 0025).
 */
export interface AnthropicTurnUsageV1 {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadInputTokens: number;
  readonly cacheCreationInputTokens: number;
}

/**
 * A closed, provider-safe explanation of why a Messages response did not yield
 * a usable terminal answer. Values deliberately exclude provider prose, ids,
 * refusal categories, and raw stop-reason strings.
 */
export enum AnthropicProviderTerminalClassification {
  Refusal = 'refusal',
  FinishMaxTokens = 'finish-max-tokens',
  PauseUnsupported = 'pause-unsupported',
  ContextWindowExceeded = 'context-window-exceeded',
  MissingEmptyContent = 'missing-empty-content',
  UnsupportedBlockShape = 'unsupported-block-shape',
  UnsupportedResponseShape = 'unsupported-response-shape',
  DuplicateToolUseId = 'duplicate-tool-use-id',
}

export class AnthropicProviderTerminalError extends Error {
  readonly classification: AnthropicProviderTerminalClassification;

  constructor(classification: AnthropicProviderTerminalClassification) {
    super(ANTHROPIC_PROVIDER_TERMINAL_ERROR);
    this.name = 'AnthropicProviderTerminalError';
    this.classification = classification;
  }
}

function terminalError(classification: AnthropicProviderTerminalClassification): AnthropicProviderTerminalError {
  return new AnthropicProviderTerminalError(classification);
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/**
 * Clones only bounded ordinary JSON data. Each transport owns its own copy of
 * this walk with its own caps rather than sharing one: the caps are part of the
 * vendor contract (Anthropic tool inputs and Gemini function args have
 * different realistic ceilings), and a shared helper would make one vendor's
 * loosening silently loosen the other's.
 */
function normalizedJsonData(value: unknown): unknown | null {
  let nodes = 0;
  let size = 0;
  const ancestors = new Set<object>();
  try {
    const visit = (item: unknown, depth: number): unknown | null => {
      if (depth > ANTHROPIC_JSON_MAX_DEPTH || ++nodes > ANTHROPIC_JSON_MAX_NODES) return null;
      if (item === null || typeof item === 'boolean') return item;
      if (typeof item === 'string') {
        size += item.length;
        return size <= ANTHROPIC_JSON_MAX_SIZE ? item : null;
      }
      if (typeof item === 'number') return Number.isFinite(item) ? item : null;
      if (typeof item !== 'object' || ancestors.has(item)) return null;

      const prototype = Object.getPrototypeOf(item);
      if (Array.isArray(item)) {
        if (prototype !== Array.prototype) return null;
        const names = Object.getOwnPropertyNames(item);
        if (Object.getOwnPropertySymbols(item).length > 0 || names.length !== item.length + 1) return null;
        if (names[names.length - 1] !== 'length') return null;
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
        if (size > ANTHROPIC_JSON_MAX_SIZE) return null;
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

function requiredToolArguments(value: unknown, label: string): Record<string, unknown> {
  if (typeof value === 'string') {
    try {
      const parsed = record(normalizedJsonData(JSON.parse(value) as unknown));
      if (parsed) return parsed;
    } catch {
      // Report the provider/history boundary rather than silently changing the call.
    }
  }
  const parsed = record(normalizedJsonData(value));
  if (parsed) return parsed;
  throw new Error(label + ' must contain a JSON object of arguments.');
}


/** Resolves the local credential for every Anthropic entrypoint. */
export function resolveAnthropicApiKey(environment: { ANTHROPIC_API_KEY?: string }): string {
  return environment.ANTHROPIC_API_KEY?.trim() || '';
}

function anthropicImagePart(url: unknown): Extract<AnthropicRequestContent, { type: 'image' }> {
  if (typeof url !== 'string') throw new Error(ANTHROPIC_REQUEST_IMAGE_ERROR);
  // The harness only ever produces canvas data URLs. A remote URL is refused
  // rather than dropped: dropping a visual part silently changes what the model
  // was asked, which is repair by another name.
  const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/i.exec(url);
  if (!match) throw new Error(ANTHROPIC_REQUEST_IMAGE_ERROR);
  const mediaType = match[1].toLowerCase();
  if (!ANTHROPIC_IMAGE_MEDIA_TYPES.has(mediaType)) throw new Error(ANTHROPIC_REQUEST_IMAGE_ERROR);
  return { source: { data: match[2], media_type: mediaType, type: 'base64' }, type: 'image' };
}

/**
 * Turns the provider-neutral harness history into a Messages transcript.
 *
 * `detail` on an image has no per-part Messages equivalent and is dropped; that
 * is stated here rather than left to be discovered. Adjacent same-role parts
 * are merged into one message so the transcript is canonical and the cassette
 * key is stable.
 */
function anthropicMessages(request: OpenAiResponsesRequest): AnthropicRequestMessage[] {
  const messages: AnthropicRequestMessage[] = [];
  const toolCallIds = new Set<string>();

  const push = (role: AnthropicRequestMessage['role'], content: AnthropicRequestContent[]): void => {
    if (content.length === 0) return;
    const last = messages[messages.length - 1];
    if (last && last.role === role) {
      last.content.push(...content);
      return;
    }
    messages.push({ content: [...content], role });
  };

  // Every item must translate or the request is refused.
  //
  // Skipping an item this transport does not recognise sends a transcript that
  // is quietly different from the one the caller assembled — the model answers
  // a question nobody asked, and the caller has no way to tell. That is repair
  // by another name, and this file already refuses a non-data image URL for
  // exactly the same reason; the discipline has to apply to every arm, not just
  // the visible one.
  for (const item of request.input) {
    const input = record(item);
    if (!input) throw new Error(ANTHROPIC_REQUEST_ITEM_ERROR);

    if (input.role === 'user' && Array.isArray(input.content)) {
      const content: AnthropicRequestContent[] = [];
      for (const value of input.content) {
        const part = record(value);
        if (!part) throw new Error(ANTHROPIC_REQUEST_PART_ERROR);
        if (part.type === 'input_text') {
          if (typeof part.text !== 'string' || part.text.trim().length === 0) {
            throw new Error(ANTHROPIC_REQUEST_TEXT_ERROR);
          }
          content.push({ text: part.text, type: 'text' });
          continue;
        }
        if (part.type === 'input_image') {
          content.push(anthropicImagePart(part.image_url));
          continue;
        }
        throw new Error(ANTHROPIC_REQUEST_PART_ERROR);
      }
      push('user', content);
      continue;
    }

    if (input.type === 'function_call') {
      const callId = input.call_id;
      if (!validOpaqueProviderValue(callId) || !validOpaqueProviderValue(input.name) || toolCallIds.has(callId)) {
        throw new Error(ANTHROPIC_REQUEST_TOOL_CALL_ERROR);
      }
      toolCallIds.add(callId);
      push('assistant', [{
        id: callId,
        input: requiredToolArguments(input.arguments, 'Anthropic tool call ' + input.name),
        name: input.name,
        type: 'tool_use',
      }]);
      continue;
    }

    if (input.type === 'function_call_output') {
      const callId = input.call_id;
      if (typeof callId !== 'string' || !toolCallIds.has(callId) || typeof input.output !== 'string') {
        throw new Error(ANTHROPIC_REQUEST_TOOL_RESULT_ERROR);
      }
      push('user', [{ content: input.output, tool_use_id: callId, type: 'tool_result' }]);
      continue;
    }

    // An assistant text turn, a reasoning item, or anything else the internal
    // wire grows later: refused loudly rather than dropped silently, so the
    // gap shows up as a failing request instead of a subtly wrong answer.
    throw new Error(ANTHROPIC_REQUEST_ITEM_ERROR);
  }

  if (messages.length === 0 || messages[0].role !== 'user') {
    throw new Error(ANTHROPIC_REQUEST_TRANSCRIPT_ERROR);
  }
  return messages;
}

/**
 * The Messages API accepts ordinary JSON Schema, but the local proposal parsers
 * are richer than any provider needs. Keep the local definitions precise and
 * project them only at the provider boundary; the provider schema stays
 * advisory, because every returned argument is revalidated against the original
 * local contract anyway.
 */
const ANTHROPIC_TOOL_SCHEMA_KEYS = new Set([
  '$defs', '$ref', 'additionalProperties', 'allOf', 'anyOf', 'const', 'default',
  'description', 'enum', 'format', 'items', 'maxItems', 'maxLength', 'maximum',
  'minItems', 'minLength', 'minimum', 'multipleOf', 'oneOf', 'pattern',
  'prefixItems', 'properties', 'required', 'title', 'type', 'uniqueItems',
]);

function anthropicToolSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(anthropicToolSchema);
  const source = record(value);
  if (!source) return value;
  const projected: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(source)) {
    if (!ANTHROPIC_TOOL_SCHEMA_KEYS.has(key)) continue;
    if (key === 'properties' || key === '$defs') {
      const properties = record(item);
      if (!properties) continue;
      projected[key] = Object.fromEntries(Object.entries(properties).map(([name, schema]) => [name, anthropicToolSchema(schema)]));
      continue;
    }
    if (key === 'additionalProperties') {
      projected[key] = typeof item === 'boolean' ? item : anthropicToolSchema(item);
      continue;
    }
    projected[key] = anthropicToolSchema(item);
  }
  return projected;
}

/**
 * Builds the exact `POST /v1/messages` body. Key order is fixed and literal so
 * the serialized bytes are deterministic — the cassette key hashes the body
 * that actually went on the wire.
 */
export function anthropicMessagesRequestBody(
  request: OpenAiResponsesRequest,
  options: AnthropicRequestOptionsV1 = {},
): Record<string, unknown> {
  const maxTokens = request.max_output_tokens;
  if (!Number.isSafeInteger(maxTokens) || maxTokens <= 0 || maxTokens > ANTHROPIC_MAX_OUTPUT_TOKENS) {
    throw new Error(ANTHROPIC_REQUEST_BUDGET_ERROR);
  }
  const tools = request.tools ?? [];
  if (request.tool_choice === 'required' && tools.length === 0) {
    throw new Error(ANTHROPIC_REQUEST_TOOL_CHOICE_ERROR);
  }
  const outputFormat = options.outputFormat ?? null;
  if (outputFormat && tools.length > 0) {
    throw new Error(ANTHROPIC_REQUEST_OUTPUT_FORMAT_ERROR);
  }
  const messages = anthropicMessages(request);
  const system = request.instructions.trim();
  const effort = options.effort ?? null;
  const outputConfig = {
    ...(effort ? { effort } : {}),
    ...(outputFormat ? { format: { schema: outputFormat.schema, type: 'json_schema' } } : {}),
  };

  return {
    max_tokens: maxTokens,
    messages,
    model: request.model.trim() || ANTHROPIC_AUTOMATION_DEFAULT_MODEL,
    ...(Object.keys(outputConfig).length > 0 ? { output_config: outputConfig } : {}),
    ...(system.length > 0 ? { system: request.instructions } : {}),
    ...(tools.length > 0 ? {
      // `parallel_tool_calls: false` on the internal wire is expressed here;
      // the Messages API carries the flag on tool_choice, not at top level.
      // A forced choice (`any`) is a 400 on the newest Claude models, so a
      // required call is asked for as `auto`; the caller's instructions name
      // the tool and a text-only answer still fails the caller's own check.
      tool_choice: {
        disable_parallel_tool_use: true,
        type: 'auto',
      },
      tools: tools.map((tool) => ({
        description: tool.description,
        input_schema: anthropicToolSchema(tool.parameters),
        name: tool.name,
      })),
    } : {}),
  };
}

function stopReasonClassification(value: unknown): AnthropicProviderTerminalClassification | null {
  if (value === 'end_turn' || value === 'tool_use' || value === 'stop_sequence') return null;
  if (value === 'max_tokens') return AnthropicProviderTerminalClassification.FinishMaxTokens;
  if (value === 'refusal') return AnthropicProviderTerminalClassification.Refusal;
  if (value === 'pause_turn') return AnthropicProviderTerminalClassification.PauseUnsupported;
  if (value === 'model_context_window_exceeded') return AnthropicProviderTerminalClassification.ContextWindowExceeded;
  return AnthropicProviderTerminalClassification.UnsupportedResponseShape;
}

function boundedText(value: unknown): string | null {
  return typeof value === 'string' && value.length <= ANTHROPIC_MAX_TEXT_LENGTH ? value : null;
}

function nonNegativeCount(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

/**
 * Reads the per-turn counters. A malformed counter yields zero rather than a
 * refusal: usage is cost telemetry (ADR 0025), and letting a bad counter fail
 * an otherwise valid proposal would make spending data an authority channel.
 */
export function anthropicTurnUsage(response: unknown): AnthropicTurnUsageV1 {
  const usage = record(record(response)?.usage);
  return Object.freeze({
    cacheCreationInputTokens: nonNegativeCount(usage?.cache_creation_input_tokens),
    cacheReadInputTokens: nonNegativeCount(usage?.cache_read_input_tokens),
    inputTokens: nonNegativeCount(usage?.input_tokens),
    outputTokens: nonNegativeCount(usage?.output_tokens),
  });
}

function normalizeAnthropicAutomationResponseValue(response: unknown): unknown {
  const root = record(response);
  if (!root) throw terminalError(AnthropicProviderTerminalClassification.UnsupportedResponseShape);
  if (root.type !== undefined && root.type !== 'message') {
    throw terminalError(AnthropicProviderTerminalClassification.UnsupportedResponseShape);
  }
  if (root.role !== undefined && root.role !== 'assistant') {
    throw terminalError(AnthropicProviderTerminalClassification.UnsupportedResponseShape);
  }
  const stopClassification = stopReasonClassification(root.stop_reason);
  if (stopClassification) throw terminalError(stopClassification);

  if (!Array.isArray(root.content) || root.content.length > ANTHROPIC_MAX_CONTENT_BLOCKS) {
    throw terminalError(AnthropicProviderTerminalClassification.UnsupportedResponseShape);
  }
  if (root.id !== undefined && !validOpaqueProviderValue(root.id)) {
    throw terminalError(AnthropicProviderTerminalClassification.UnsupportedResponseShape);
  }

  const output: unknown[] = [];
  const texts: string[] = [];
  const toolUseIds = new Set<string>();
  let hasTerminalBlock = false;

  for (const value of root.content) {
    const block = record(value);
    if (!block) throw terminalError(AnthropicProviderTerminalClassification.UnsupportedBlockShape);

    if (block.type === 'text') {
      const text = boundedText(block.text);
      if (text === null) throw terminalError(AnthropicProviderTerminalClassification.UnsupportedBlockShape);
      if (text.trim().length > 0) hasTerminalBlock = true;
      texts.push(text);
      continue;
    }

    // Reasoning is execution metadata, not user-visible provider prose. It must
    // never reach `output_text`, exactly as Gemini's `thought` parts do not.
    if (block.type === 'thinking' || block.type === 'redacted_thinking') continue;

    if (block.type === 'tool_use') {
      if (!validOpaqueProviderValue(block.id) || !validOpaqueProviderValue(block.name)) {
        throw terminalError(AnthropicProviderTerminalClassification.UnsupportedBlockShape);
      }
      if (toolUseIds.has(block.id)) {
        throw terminalError(AnthropicProviderTerminalClassification.DuplicateToolUseId);
      }
      let toolInput: Record<string, unknown>;
      try {
        toolInput = requiredToolArguments(block.input, 'Anthropic tool call ' + block.name);
      } catch {
        throw terminalError(AnthropicProviderTerminalClassification.UnsupportedBlockShape);
      }
      toolUseIds.add(block.id);
      hasTerminalBlock = true;
      output.push({
        arguments: JSON.stringify(toolInput),
        call_id: block.id,
        name: block.name,
        type: 'function_call',
      });
      continue;
    }

    // Closed world: server tool blocks, fallback markers, and anything a future
    // API version adds are refused rather than ignored.
    throw terminalError(AnthropicProviderTerminalClassification.UnsupportedBlockShape);
  }

  if (!hasTerminalBlock) throw terminalError(AnthropicProviderTerminalClassification.MissingEmptyContent);

  return {
    id: typeof root.id === 'string' ? root.id : null,
    output,
    output_text: texts.join('\n').trim(),
  };
}

/** Converts a Messages response into the harness's provider-neutral Responses shape. */
export function normalizeAnthropicAutomationResponse(response: unknown): unknown {
  try {
    return normalizeAnthropicAutomationResponseValue(response);
  } catch (error) {
    if (error instanceof AnthropicProviderTerminalError) throw error;
    throw terminalError(AnthropicProviderTerminalClassification.UnsupportedResponseShape);
  }
}

async function parseBoundedAnthropicJson(response: Response, signal?: AbortSignal): Promise<unknown> {
  const text = await readBoundedJsonResponseText(response, { maxBytes: ANTHROPIC_JSON_MAX_SIZE, signal });
  return JSON.parse(text) as unknown;
}

export type AnthropicNodeResponder = (request: OpenAiResponsesRequest) => Promise<unknown>;

export interface AnthropicNodeResponderOptionsV1 extends AnthropicRequestOptionsV1 {
  readonly apiKey?: string;
  readonly endpoint?: string;
  readonly fetcher?: typeof fetch;
  readonly signal?: AbortSignal;
  /** Cost telemetry sink; never consulted for any decision this module makes. */
  readonly onUsage?: (usage: AnthropicTurnUsageV1) => void;
}

export function anthropicNodeResponder(options: AnthropicNodeResponderOptionsV1): AnthropicNodeResponder {
  const apiKey = options.apiKey?.trim() ?? '';
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY is required for live Anthropic automation.');

  return async (request) => {
    const body = JSON.stringify(anthropicMessagesRequestBody(request, options));
    let response: Response;
    try {
      response = await (options.fetcher ?? fetch)(options.endpoint ?? ANTHROPIC_AUTOMATION_DEFAULT_ENDPOINT, {
        body,
        headers: {
          'anthropic-version': ANTHROPIC_AUTOMATION_API_VERSION,
          'content-type': 'application/json',
          'x-api-key': apiKey,
        },
        method: 'POST',
        signal: options.signal,
      });
    } catch (error) {
      if (isCancellation(error)) throw error;
      // The original message can carry the request URL and transport detail;
      // report the boundary instead so nothing about the call leaks into logs.
      throw new Error(ANTHROPIC_NETWORK_ERROR);
    }
    if (!response.ok) {
      throw new Error('Anthropic request failed: ' + response.status.toString());
    }
    try {
      const parsed = await parseBoundedAnthropicJson(response, options.signal);
      // Report cost BEFORE normalizing: a refused turn still spent tokens, and
      // a caller reconciling spend must see them. A sink that throws is
      // swallowed for the same reason — telemetry can never fail a valid turn.
      if (options.onUsage) {
        try { options.onUsage(anthropicTurnUsage(parsed)); } catch { /* telemetry is never authority */ }
      }
      return normalizeAnthropicAutomationResponse(parsed);
    } catch (error) {
      if (isCancellation(error)) throw error;
      if (error instanceof AnthropicProviderTerminalError) throw error;
      throw terminalError(AnthropicProviderTerminalClassification.UnsupportedResponseShape);
    }
  };
}
