/** Closed Claude CLI proposal projection and stream admission; see ADR 0092. */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { isRecord } from '@/lib/guards';
import { GeneralImageModelTurnError, type GeneralImageModelTurnFailureReason } from '@/lib/automation/generalImage/errors';
import type { GeneralImageModelRequest, GeneralImageModelUsage, GeneralImageProposal } from '@/lib/automation/generalImage/types';
import { generalImageModelInputParts, prepareGeneralImageModelContract, validateGeneralImageModelProposal } from './modelContract';

export const CLAUDE_CLI_DEFAULT_MODEL = 'claude-fable-5-2';
const ACKNOWLEDGEMENT = 'Structured output provided successfully';
/** StructuredOutput calls one CLI turn may make: the process allows the same count (MAX_STRUCTURED_OUTPUT_RETRIES, --max-turns). */
export const CLAUDE_CLI_MAX_STRUCTURED_OUTPUT_ATTEMPTS = 3;
const MAX_VALIDATION_ERROR = 65_536;
const MAX_INPUT = 12 * 1024 * 1024;
const MAX_SCHEMA = 65_536;
const MAX_IMAGE_URL = 8 * 1024 * 1024;
const MAX_IMAGES = 16;
const MAX_STREAM_EVENTS = 4096;
const SCHEMA_MISMATCH = 'Output does not match required schema: ';
const KNOWN_SYSTEM_SUBTYPES = new Set(['init', 'status', 'thinking_tokens', 'notification', 'compact_boundary', 'api_retry']);
const CONTENT_FIELDS = ['message', 'content', 'result', 'structured_output', 'tool_use_result', 'tool_use_id', 'tool_use', 'parent_tool_use_id', 'error', 'is_error'];
const THINKING_PROGRESS_FIELDS = new Set(['type', 'subtype', 'estimated_tokens', 'estimated_tokens_delta', 'uuid', 'session_id']);
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
const record = (value: unknown): Record<string, unknown> | null => isRecord(value) ? value : null;
const own = (value: Record<string, unknown>, key: string) => Object.prototype.hasOwnProperty.call(value, key);
const modelClass = (value: unknown, model: string) => typeof value !== 'string' ? 'missing' : value === model ? 'requested' : /haiku/i.test(value) ? 'haiku-auxiliary' : 'other';
const idHash = (value: unknown) => typeof value === 'string' && value.length > 0 && value.length <= 160 ? hash(value) : null;
const stopReason = (value: unknown) => value === null || value === undefined ? null : typeof value === 'string' && ['tool_use', 'end_turn', 'max_tokens', 'stop_sequence', 'refusal', 'pause_turn'].includes(value) ? value : 'other';

/** JSON equality preserves array order and ignores object key order; excess bounds refuse admission. */
function canonical(value: unknown): { text: string; bytes: number; sha256: string } | null {
  const parts: string[] = [];
  let nodes = 0;
  let bytes = 0;
  const append = (part: string) => {
    bytes += Buffer.byteLength(part);
    if (bytes > 262_144) return false;
    parts.push(part);
    return true;
  };
  const visit = (item: unknown, depth: number): boolean => {
    if (depth > 32 || ++nodes > 8192) return false;
    if (item === null || typeof item === 'boolean' || typeof item === 'string') return append(JSON.stringify(item));
    if (typeof item === 'number') return Number.isFinite(item) && append(JSON.stringify(item));
    if (Array.isArray(item)) {
      if (!append('[')) return false;
      for (let index = 0; index < item.length; index += 1) {
        if (index > 0 && !append(',')) return false;
        if (!visit(item[index], depth + 1)) return false;
      }
      return append(']');
    }
    const object = record(item);
    if (!object || !append('{')) return false;
    const keys = Object.keys(object).sort();
    for (let index = 0; index < keys.length; index += 1) {
      if (index > 0 && !append(',')) return false;
      if (!append(JSON.stringify(keys[index])) || !append(':') || !visit(object[keys[index]], depth + 1)) return false;
    }
    return append('}');
  };
  if (!visit(value, 0)) return null;
  const text = parts.join('');
  return { text, bytes, sha256: hash(text) };
}

function messageUsage(value: unknown) {
  const raw = record(value);
  return raw ? Object.fromEntries(['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens'].map(name => [name, number(raw[name])])) : null;
}
function usageReceipt(item: Record<string, unknown> | null, model: string) {
  const raw = record(item?.modelUsage);
  const names = raw ? Object.keys(raw) : [];
  const validModels = names.length === 1 && names[0] === model;
  const modelUsage = raw ? Object.fromEntries(names.slice(0, 8).map((name, index) => {
    const detail = record(raw[name]) ?? {};
    const label = name === model ? model : `${modelClass(name, model)}-${index}`;
    return [label, Object.fromEntries(['inputTokens', 'outputTokens', 'cacheReadInputTokens', 'cacheCreationInputTokens', 'webSearchRequests', 'costUSD', 'contextWindow', 'maxOutputTokens'].map(key => [key, number(detail[key])]))];
  })) : null;
  const subtype = item?.subtype;
  return {
    terminalType: item?.type === 'result' ? 'result' : null,
    subtype: typeof subtype === 'string' && ['success', 'error_max_turns', 'error_max_budget_usd', 'error_during_execution', 'error_max_structured_output_retries'].includes(subtype) ? subtype : subtype === undefined ? null : 'other',
    isError: typeof item?.is_error === 'boolean' ? item.is_error : null,
    model: modelClass(item?.model, model), modelUsage, modelUsageRawCount: names.length, modelUsageTruncated: names.length > 8,
    modelUsageValid: validModels, totalCostUsd: number(item?.total_cost_usd), numTurns: number(item?.num_turns),
    stopReason: stopReason(item?.stop_reason), terminalReason: item?.terminal_reason === 'completed' ? 'completed' : item?.terminal_reason === undefined ? null : 'other',
    permissionDenials: Array.isArray(item?.permission_denials) ? item.permission_denials.length : null,
    subagentsSpawned: number(record(item?.subagent_stats)?.spawned),
  };
}

/** These checks concern stream metadata only; proposal payload keys are validated by modelProposal. */
function unsupportedMetadata(value: Record<string, unknown>, serializerWireEcho = false): boolean {
  if (Object.keys(value).some(key => /batch|retract|tombstone|supersed|fallback/i.test(key))) return true;
  if (['type', 'subtype'].some(key => typeof value[key] === 'string' && /batch|retract|tombstone|supersed|fallback|task|hook|subagent/i.test(value[key] as string))) return true;
  if (own(value, 'wire_tool_inputs')) {
    const inputs = record(value.wire_tool_inputs);
    if (!inputs || Object.keys(inputs).length !== 0 && !serializerWireEcho) return true;
  }
  return ['agent_id', 'subagent_id', 'isSidechain', 'is_sidechain', 'isSynthetic', 'is_synthetic', 'is_replay', 'isReplay'].some(key => own(value, key) && value[key] !== null && value[key] !== false);
}

/** A source-emitted wire echo is inert only when it exactly repeats the sole serializer input. */
function supportedSerializerWireEcho(event: Record<string, unknown>): boolean {
  if (event.type !== 'assistant' || !own(event, 'wire_tool_inputs')) return false;
  const inputs = record(event.wire_tool_inputs), message = record(event.message);
  if (!inputs || !message || !Array.isArray(message.content)) return false;
  const tools = message.content.map(record).filter(value => value?.type === 'tool_use');
  if (tools.length !== 1) return false;
  const tool = tools[0]!;
  if (tool.name !== 'StructuredOutput' || typeof tool.id !== 'string' || tool.id.length === 0 || tool.id.length > 160 || !record(tool.input)) return false;
  const keys = Object.keys(inputs);
  if (keys.length !== 1 || keys[0] !== tool.id || !record(inputs[tool.id])) return false;
  const echoed = canonical(inputs[tool.id]), emitted = canonical(tool.input);
  return echoed !== null && emitted !== null && echoed.text === emitted.text;
}

/**
 * The CLI's answer to a StructuredOutput call whose input failed to parse or validate: a closed envelope that invites the next
 * attempt. Its text is never retained; only the count of such attempts reaches diagnostics.
 */
function structuredOutputValidationError(event: Record<string, unknown>, block: Record<string, unknown>): boolean {
  const text = block.content, echo = event.tool_use_result;
  const bounded = (value: unknown): value is string => typeof value === 'string' && value.length <= MAX_VALIDATION_ERROR;
  if (block.is_error !== true || !bounded(text) || own(event, 'tool_use_result') && !bounded(echo)) return false;
  // A JSON parse failure (CLI 2.1.314): the wrapped InputValidationError envelope.
  if (text.startsWith('<tool_use_error>InputValidationError: ') && text.endsWith('</tool_use_error>')) return !own(event, 'tool_use_result') || (echo as string).startsWith('InputValidationError: ');
  // A schema mismatch (CLI 2.1.340): unwrapped text, echoed with an "Error: " prefix.
  return text.startsWith(SCHEMA_MISMATCH) && (!own(event, 'tool_use_result') || (echo as string).startsWith(`Error: ${SCHEMA_MISMATCH}`));
}

/**
 * Non-content system frames of subtypes this adapter does not know (CLI 2.1.340 added ui_invalidate and post_turn_summary) are
 * inert: they are counted, never retained, and admit nothing. A frame that names a tool, task, hook, agent or fallback, or carries
 * message, result or tool fields, stays refused.
 */
function ignorableSystemFrame(event: Record<string, unknown>): boolean {
  const subtype = event.subtype;
  return event.type === 'system' && typeof subtype === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(subtype) && !KNOWN_SYSTEM_SUBTYPES.has(subtype)
    && !/task|hook|tool|agent/.test(subtype) && !unsupportedMetadata(event) && !CONTENT_FIELDS.some(key => own(event, key));
}

/** Progress estimates are ignored; the closed shape cannot replace full stream admission. */
function supportedThinkingProgress(event: Record<string, unknown>): boolean {
  const keys = Object.keys(event);
  const total = number(event.estimated_tokens);
  const delta = number(event.estimated_tokens_delta);
  return (keys.length === THINKING_PROGRESS_FIELDS.size || keys.length === THINKING_PROGRESS_FIELDS.size + 1)
    && [...THINKING_PROGRESS_FIELDS].every(key => own(event, key))
    && keys.every(key => THINKING_PROGRESS_FIELDS.has(key) || key === 'user_message_uuid')
    && (!own(event, 'user_message_uuid') || typeof event.user_message_uuid === 'string' && event.user_message_uuid.length > 0 && event.user_message_uuid.length <= 160)
    && event.type === 'system' && event.subtype === 'thinking_tokens'
    && total !== null && delta !== null && Number.isSafeInteger(total) && Number.isSafeInteger(delta) && delta <= total
    && typeof event.uuid === 'string' && event.uuid.length > 0 && event.uuid.length <= 160
    && typeof event.session_id === 'string' && event.session_id.length > 0 && event.session_id.length <= 160;
}

/** A used-up plan the CLI itself named. `resetsAtMs` is the time in the records that refused the request, or null. */
export type ClaudeCliUsageLimit = Readonly<{ resetsAtMs: number | null }>;

/**
 * The CLI's own limit record (`resetsAt` is epoch seconds) of one window, such as the five-hour or the weekly one. Every
 * recorded warning also carries overageStatus "rejected", and a rejected plan whose turn extra usage paid for was still
 * answered, so only these two fields say "refused".
 */
function limitRecord(value: unknown): Readonly<{ window: string; refused: boolean; resetsAtMs: number | null }> {
  const info = record(value), seconds = number(info?.resets_at ?? info?.resetsAt), window = info?.rate_limit_type ?? info?.rateLimitType;
  return { window: typeof window === 'string' ? window : '', refused: info?.status === 'rejected' && info.isUsingOverage !== true, resetsAtMs: seconds === null ? null : seconds * 1000 };
}

/** What the CLI writes itself when it stops: its own model name, or an error on the message. Anything else is the model's answer. */
function cliOwnWords(event: Record<string, unknown>, message: Record<string, unknown>): boolean {
  return message.model === '<synthetic>' || [event.error, event.api_error, message.error].some(value => value !== undefined && value !== null);
}

/** The sentences the CLI writes for a used-up plan; a server throttle ("not your usage limit") starts with none of them. */
const LIMIT_SENTENCE = /^(?:you['\u2019]ve (?:hit|reached) your (?:[^.\n]{0,60} )?limit\b|you['\u2019]re out of (?:extra usage|usage credits)\b|your org(?:anization)? is out of usage\b|(?:claude (?:ai |code )?)?usage limit reached\b)/i;

export function parseClaudeStream(raw: string, model: string) {
  let item: Record<string, unknown> | null = null;
  let eventCount = 0, terminalCount = 0, malformedEvents = 0, toolAttempts = 0, postTerminalMessages = 0, postAcknowledgementAssistantFrames = 0;
  let serializationCalls = 0, acknowledgementCount = 0, userFrames = 0, failedAttempts = 0;
  const refusalDiagnostics = { version: 1, unsupportedEventMetadata: 0, unsupportedMessageMetadata: 0, unsupportedBlockMetadata: 0, wireEchoAccepted: 0, wireEchoRejected: 0, syntheticMetadataRejected: 0, otherToolMetadataRejected: 0, serializerCallRejected: 0, acknowledgementRejected: 0, parentToolReferenceRejected: 0 };
  // The open StructuredOutput call: each attempt must be answered, under its own ID, before the next may start.
  let pendingToolId: string | null = null;
  let toolId: string | null = null;
  let toolInput: Record<string, unknown> | null = null;
  let assistantFrames = 0, assistantModelMismatch = false;
  const eventTypes = { system: 0, assistant: 0, user: 0, result: 0, rate_limit_event: 0, unknown: 0 };
  const systemSubtypes = { init: 0, status: 0, thinkingTokens: 0, other: 0 };
  const systemEventDiagnostics = {
    version: 1, init: 0, status: 0, thinkingTokens: 0, notification: 0, compactBoundary: 0, apiRetry: 0,
    missingSubtype: 0, nonStringSubtype: 0, unknownStringSubtype: 0,
  };
  /**
   * The windows a limit event refused, with their resets, and the limit the CLI's typed error class names (2.1.346 sends
   * both). An answer from the model clears them: that request was served, whatever they said. A recorded limit event
   * comes after the answer of its own request, so once a turn was `answered` an event alone does not explain its failure.
   */
  const refusedWindows = new Map<string, number | null>();
  let answered = false, classedLimit = null as ClaudeCliUsageLimit | null;
  const assistantMetadata: { idSha256: string | null; model: string; stopReason: ReturnType<typeof stopReason>; usage: ReturnType<typeof messageUsage> }[] = [];
  let assistantMetadataTruncated = false;
  const terminalUsage: ReturnType<typeof usageReceipt>[] = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    eventCount += 1;
    if (eventCount > MAX_STREAM_EVENTS) { malformedEvents += 1; break; }
    let event: Record<string, unknown> | null = null;
    try { event = record(JSON.parse(line)); } catch { malformedEvents += 1; continue; }
    if (!event || typeof event.type !== 'string') { malformedEvents += 1; continue; }
    const type = event.type;
    const known = type === 'system' || type === 'assistant' || type === 'user' || type === 'result' || type === 'rate_limit_event';
    if (!known) { eventTypes.unknown += 1; malformedEvents += 1; continue; }
    eventTypes[type] += 1;
    const ignorable = ignorableSystemFrame(event);
    if (terminalCount > 0 && !ignorable) postTerminalMessages += 1;
    const wireEcho = supportedSerializerWireEcho(event);
    if (wireEcho) refusalDiagnostics.wireEchoAccepted += 1;
    else if (own(event, 'wire_tool_inputs') && (!record(event.wire_tool_inputs) || Object.keys(record(event.wire_tool_inputs)!).length !== 0)) refusalDiagnostics.wireEchoRejected += 1;
    const badEventMetadata = unsupportedMetadata(event, wireEcho);
    if (badEventMetadata) refusalDiagnostics.unsupportedEventMetadata += 1;
    if (['isSynthetic', 'is_synthetic', 'is_replay', 'isReplay', 'isSidechain', 'is_sidechain'].some(key => own(event, key) && event[key] !== null && event[key] !== false)) refusalDiagnostics.syntheticMetadataRejected += 1;
    const directToolMetadata = own(event, 'tool_use_id') || type !== 'user' && own(event, 'tool_use_result');
    if (directToolMetadata) refusalDiagnostics.otherToolMetadataRejected += 1;
    if (badEventMetadata || directToolMetadata) toolAttempts += 1;
    if (type === 'system') {
      if (!own(event, 'subtype')) systemEventDiagnostics.missingSubtype += 1;
      else if (typeof event.subtype !== 'string') systemEventDiagnostics.nonStringSubtype += 1;
      else {
        switch (event.subtype) {
          case 'init': systemEventDiagnostics.init += 1; break;
          case 'status': systemEventDiagnostics.status += 1; break;
          case 'thinking_tokens': systemEventDiagnostics.thinkingTokens += 1; break;
          case 'notification': systemEventDiagnostics.notification += 1; break;
          case 'compact_boundary': systemEventDiagnostics.compactBoundary += 1; break;
          case 'api_retry': systemEventDiagnostics.apiRetry += 1; break;
          default: systemEventDiagnostics.unknownStringSubtype += 1;
        }
      }
      if (event.subtype === 'init' || event.subtype === 'status') systemSubtypes[event.subtype] += 1;
      else if (event.subtype === 'thinking_tokens' && supportedThinkingProgress(event)) systemSubtypes.thinkingTokens += 1;
      else if (ignorable) systemSubtypes.other += 1;
      else { systemSubtypes.other += 1; malformedEvents += 1; }
      if (typeof event.subtype === 'string' && /task|hook|tool|agent/i.test(event.subtype)) toolAttempts += 1;
      continue;
    }
    if (type === 'rate_limit_event') {
      const { window, refused, resetsAtMs } = limitRecord(event.rate_limit_info ?? event.rateLimitInfo ?? event);
      // A warning about one window says nothing about another that refused.
      if (refused) refusedWindows.set(window, resetsAtMs); else refusedWindows.delete(window);
      continue;
    }
    if (event.api_error === 'usage_limit_reached') classedLimit = { resetsAtMs: limitRecord(record(event.api_error_params)?.rate_limit_info).resetsAtMs ?? classedLimit?.resetsAtMs ?? null };
    if (type === 'assistant' || type === 'user') {
      if (event.parent_tool_use_id !== null && event.parent_tool_use_id !== undefined) { toolAttempts += 1; refusalDiagnostics.parentToolReferenceRejected += 1; }
      const message = record(event.message);
      if (!message || !Array.isArray(message.content)) { malformedEvents += 1; continue; }
      if (own(message, 'type') && message.type !== 'message'
        || own(event, 'is_error') && event.is_error !== false
        || own(message, 'is_error') && message.is_error !== false) malformedEvents += 1;
      if (unsupportedMetadata(message) || message.role !== undefined && message.role !== type) { toolAttempts += 1; refusalDiagnostics.unsupportedMessageMetadata += 1; }
      if (type === 'assistant') {
        if (!cliOwnWords(event, message)) { answered = true; classedLimit = null; refusedWindows.clear(); }
        assistantFrames += 1;
        if (acknowledgementCount > 0) postAcknowledgementAssistantFrames += 1;
        if (message.model !== model) assistantModelMismatch = true;
        if (event.error !== undefined && event.error !== null || message.error !== undefined && message.error !== null) malformedEvents += 1;
        const metadata = { idSha256: idHash(message.id), model: modelClass(message.model, model), stopReason: stopReason(message.stop_reason), usage: messageUsage(message.usage) };
        const matching = metadata.idSha256 ? assistantMetadata.findIndex(value => value.idSha256 === metadata.idSha256) : -1;
        if (matching >= 0) {
          const prior = assistantMetadata[matching];
          const usage = prior.usage === null ? metadata.usage : metadata.usage === null ? prior.usage : Object.fromEntries(Object.keys(prior.usage).map(key => [key, metadata.usage?.[key] ?? prior.usage?.[key] ?? null]));
          assistantMetadata[matching] = { ...metadata, stopReason: metadata.stopReason ?? prior.stopReason, usage };
        } else if (assistantMetadata.length < 8) assistantMetadata.push(metadata);
        else assistantMetadataTruncated = true;
        // Metadata can merge by message ID; each completed content block still counts independently.
        for (const block of message.content) {
          const value = record(block);
          if (!value) { malformedEvents += 1; continue; }
          if (unsupportedMetadata(value)) { toolAttempts += 1; refusalDiagnostics.unsupportedBlockMetadata += 1; }
          if (value.type === 'tool_use') {
            serializationCalls += 1;
            if (serializationCalls > CLAUDE_CLI_MAX_STRUCTURED_OUTPUT_ATTEMPTS || pendingToolId !== null || acknowledgementCount !== 0 || value.name !== 'StructuredOutput' || typeof value.id !== 'string' || value.id.length === 0 || value.id.length > 160 || !record(value.input)) {
              toolAttempts += 1; refusalDiagnostics.serializerCallRejected += 1; continue;
            }
            // Only the last attempt's input can bind: an earlier one was answered by a validation error.
            pendingToolId = toolId = value.id;
            toolInput = record(value.input);
          } else if (value.type !== 'text' && value.type !== 'thinking') { toolAttempts += 1; refusalDiagnostics.otherToolMetadataRejected += 1; }
        }
      } else {
        userFrames += 1;
        const block = message.content.length === 1 ? record(message.content[0]) : null;
        if (!block || unsupportedMetadata(block) || userFrames !== serializationCalls || pendingToolId === null || acknowledgementCount !== 0 || block.type !== 'tool_result' || block.tool_use_id !== pendingToolId) {
          toolAttempts += 1; refusalDiagnostics.acknowledgementRejected += 1;
        } else if (structuredOutputValidationError(event, block)) { failedAttempts += 1; pendingToolId = null; }
        else if (block.is_error !== undefined && block.is_error !== false || block.content !== ACKNOWLEDGEMENT || own(event, 'tool_use_result') && event.tool_use_result !== ACKNOWLEDGEMENT) {
          toolAttempts += 1; refusalDiagnostics.acknowledgementRejected += 1;
        } else { acknowledgementCount += 1; pendingToolId = null; }
      }
      continue;
    }
    terminalCount += 1;
    item = event;
    if (acknowledgementCount !== 1) malformedEvents += 1;
    if (terminalUsage.length < 4) terminalUsage.push(usageReceipt(event, model));
  }
  return { refusalDiagnostics, item, eventCount, terminalCount, malformedEvents, toolAttempts, postTerminalMessages, postAcknowledgementAssistantFrames,
    serializationCalls, failedAttempts, acknowledgementCount, userFrames, toolId, toolInput, assistantFrames, assistantModelMismatch, eventTypes, systemSubtypes, systemEventDiagnostics,
    refusedWindows, answered, classedLimit, assistantMetadata, assistantMetadataTruncated, terminalUsage, terminalUsageTruncated: terminalCount > 4 };
}

/**
 * A turn that failed because the plan is used up, from the CLI's own words only: its typed error class, an errored result
 * that starts with its limit sentence, or a limit event that refused a turn the model never answered. The time is the
 * refusing record's: the one in the sentence ("resets 3pm") is not read, and a warning's may belong to another window.
 */
function claudeUsageLimit({ item, terminalCount, refusedWindows, answered, classedLimit }: ReturnType<typeof parseClaudeStream>): ClaudeCliUsageLimit | null {
  if (terminalCount > 1 || item && item.is_error !== true) return null;
  const said = typeof item?.result === 'string' && item.terminal_reason !== 'completed' && LIMIT_SENTENCE.test(item.result.slice(0, 200).trimStart());
  const refusals = [...refusedWindows.values()];
  if (!classedLimit && !said && (answered || refusals.length === 0)) return null;
  // The plan is back only when every refused window is, so one without a time leaves the end unknown.
  const times = refusals.filter(at => at !== null), refusedUntil = times.length > 0 && times.length === refusals.length ? Math.max(...times) : null;
  return Object.freeze({ resetsAtMs: classedLimit?.resetsAtMs ?? refusedUntil });
}

export interface ClaudeCliProjectedRequest { readonly system: string; readonly schemaText: string; readonly input: string; readonly imageCount: number }

/**
 * The shared contract, unmodified: instructions become the system prompt, the full schema (including its count, range and
 * pattern bounds) becomes --json-schema, and the cache-ordered input parts become one stream-json user frame with images inline.
 */
export function projectClaudeRequest(request: GeneralImageModelRequest): ClaudeCliProjectedRequest {
  const contract = prepareGeneralImageModelContract(request);
  const system = `${contract.instructions}\nReturn the required proposal through exactly one StructuredOutput serialization call. Do not use any other tool, file, browser, shell, or delegation.`;
  // The CLI enforces the full shared schema; a malformed or out-of-bound answer is retried inside the call (at most three attempts).
  const schemaText = JSON.stringify(contract.schema);
  if (Buffer.byteLength(schemaText) > MAX_SCHEMA) throw new GeneralImageModelTurnError('provider-refused');
  const content: Record<string, unknown>[] = [];
  let imageCount = 0;
  for (const part of generalImageModelInputParts(contract)) {
    if ('text' in part) { content.push({ type: 'text', text: part.text }); continue; }
    const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(part.image);
    if (!match || part.image.length > MAX_IMAGE_URL || ++imageCount > MAX_IMAGES) throw new GeneralImageModelTurnError('invalid-proposal');
    content.push({ type: 'image', source: { type: 'base64', media_type: `image/${match[1]}`, data: match[2] } });
  }
  const input = `${JSON.stringify({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content } })}\n`;
  if (Buffer.byteLength(input) + Buffer.byteLength(system) + Buffer.byteLength(schemaText) > MAX_INPUT) throw new GeneralImageModelTurnError('provider-refused', null, 'claude-cli:input-bound', 'request-too-large');
  return Object.freeze({ system, schemaText, input, imageCount });
}

/**
 * Subscription usage: tokens are exact CLI-reported totals for the one requested model; the CLI's own dollar figure is
 * telemetry only, so estimatedCostMicros is 0. Missing, auxiliary-model or out-of-policy totals yield null.
 *
 * The CLI reports usage summed over every StructuredOutput attempt of one turn (up to three), while the limits are per model call.
 * `attempts` scales the limits to the turn, and the returned usage is the per-attempt average (rounded up), so one answer that needed a
 * retry is not refused for the tokens its earlier attempts spent.
 */
export function claudeCliModelUsage(item: unknown, model: string, inputLimit: number, outputLimit: number, attempts = 1): GeneralImageModelUsage | null {
  const terminal = record(item), raw = record(terminal?.modelUsage);
  if (!raw || Object.keys(raw).length !== 1) return null;
  const detail = record(raw[model]);
  if (!detail) return null;
  const read = (key: string) => detail[key] === undefined ? 0 : detail[key];
  const values = [read('inputTokens'), read('outputTokens'), read('cacheReadInputTokens'), read('cacheCreationInputTokens')];
  if (!values.every(value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) || detail.inputTokens === undefined || detail.outputTokens === undefined) return null;
  if (!Number.isSafeInteger(attempts) || attempts < 1 || attempts > CLAUDE_CLI_MAX_STRUCTURED_OUTPUT_ATTEMPTS) return null;
  const [fresh, totalOutput, totalCached, totalWrite] = values as number[];
  const each = (value: number) => Math.ceil(value / attempts);
  const cachedInputTokens = each(totalCached), cacheWriteTokens = each(totalWrite), inputTokens = each(fresh) + cachedInputTokens + cacheWriteTokens, outputTokens = each(totalOutput);
  if (inputTokens > inputLimit || outputTokens > outputLimit) return null;
  return Object.freeze({ inputTokens, outputTokens, cachedInputTokens, cacheWriteTokens, estimatedCostMicros: 0 });
}

export interface ClaudeCliStreamDiagnostic {
  readonly version: 1;
  readonly admission: 'accepted' | 'invalid-utf8' | 'stream-invalid' | 'tool-refused' | 'terminal-refused' | 'model-mismatch' | 'binding-refused' | 'proposal-refused';
  readonly terminalSuccess: boolean;
  readonly modelMatched: boolean;
  readonly reportedCostUsd: number | null;
  readonly modelTurns: number | null;
  /** StructuredOutput calls seen, and how many of them the CLI answered with a validation error. */
  readonly structuredOutputAttempts: number;
  readonly failedStructuredOutputAttempts: number;
  readonly events: number;
  readonly thinkingEvents: number;
  readonly malformedEvents: number;
  readonly postTerminalMessages: number;
  readonly postAcknowledgementAssistantFrames: number;
  readonly systemEventCounters: Readonly<ReturnType<typeof parseClaudeStream>['systemEventDiagnostics']> | null;
  readonly refusalCounters: Readonly<ReturnType<typeof parseClaudeStream>['refusalDiagnostics']> | null;
}
export type ClaudeCliAdmission = Readonly<{
  proposal: GeneralImageProposal | null;
  error: GeneralImageModelTurnError | null;
  diagnostic: ClaudeCliStreamDiagnostic;
  /** The admitted terminal frame, for usage extraction only; null when no single terminal was found. */
  terminal: Record<string, unknown> | null;
  /** Set when the turn was refused because the plan is used up. */
  usageLimit?: ClaudeCliUsageLimit;
}>;

/** Only the independently parsed proposal can reach the worker's existing action grammar. */
export function admitClaudeStream(bytes: Uint8Array, request: GeneralImageModelRequest, model: string): ClaudeCliAdmission {
  let stream: ReturnType<typeof parseClaudeStream>;
  try { stream = parseClaudeStream(new TextDecoder('utf-8', { fatal: true }).decode(bytes), model); }
  catch { return Object.freeze({ proposal: null, error: new GeneralImageModelTurnError('invalid-json'), diagnostic: Object.freeze({ version: 1, admission: 'invalid-utf8', terminalSuccess: false, modelMatched: false, reportedCostUsd: null, modelTurns: null, structuredOutputAttempts: 0, failedStructuredOutputAttempts: 0, events: 0, thinkingEvents: 0, malformedEvents: 0, postTerminalMessages: 0, postAcknowledgementAssistantFrames: 0, systemEventCounters: null, refusalCounters: null }), terminal: null }); }
  const item = stream.item;
  const terminal = stream.terminalCount === 1 ? item : null;
  const usage = usageReceipt(item, model);
  const terminalSuccess = item?.type === 'result' && item.subtype === 'success' && item.is_error === false;
  const modelMatched = usage.modelUsageValid && stream.assistantFrames > 0 && !stream.assistantModelMismatch && (usage.model === 'missing' || usage.model === 'requested');
  const detail = (admission: ClaudeCliStreamDiagnostic['admission']): ClaudeCliStreamDiagnostic => Object.freeze({ version: 1, admission, terminalSuccess, modelMatched, reportedCostUsd: usage.totalCostUsd, modelTurns: usage.numTurns, structuredOutputAttempts: stream.serializationCalls, failedStructuredOutputAttempts: stream.failedAttempts, events: stream.eventCount, thinkingEvents: stream.systemSubtypes.thinkingTokens, malformedEvents: stream.malformedEvents, postTerminalMessages: stream.postTerminalMessages, postAcknowledgementAssistantFrames: stream.postAcknowledgementAssistantFrames, systemEventCounters: Object.freeze({ ...stream.systemEventDiagnostics }), refusalCounters: Object.freeze({ ...stream.refusalDiagnostics }) });
  const refuse = (admission: ClaudeCliStreamDiagnostic['admission'], reason: GeneralImageModelTurnFailureReason = 'provider-refused'): ClaudeCliAdmission => Object.freeze({ proposal: null, error: new GeneralImageModelTurnError(reason, null, `claude-cli:${admission}`), diagnostic: detail(admission), terminal });
  const usageLimit = claudeUsageLimit(stream);
  if (usageLimit) return Object.freeze({ proposal: null, error: new GeneralImageModelTurnError('provider-refused', null, 'claude-cli:usage-limit', 'provider-quota'), diagnostic: detail('terminal-refused'), terminal, usageLimit });
  if (!item || stream.terminalCount !== 1 || stream.malformedEvents > 0 || stream.postTerminalMessages > 0 || stream.postAcknowledgementAssistantFrames > 0) return refuse('stream-invalid');
  const attempts = stream.serializationCalls;
  if (stream.toolAttempts > 0 || attempts < 1 || attempts > CLAUDE_CLI_MAX_STRUCTURED_OUTPUT_ATTEMPTS || stream.acknowledgementCount !== 1 || stream.userFrames !== attempts || (usage.permissionDenials ?? 0) > 0 || (usage.subagentsSpawned ?? 0) > 0) return refuse('tool-refused');
  // The CLI counts one turn per answered attempt plus one: num_turns 2 for a first-try answer, 4 after two validation errors.
  if (!terminalSuccess || usage.numTurns !== attempts + 1 || item.stop_reason !== 'tool_use' || item.terminal_reason !== 'completed' || usage.permissionDenials !== 0) return refuse('terminal-refused', 'output-incomplete');
  if (!modelMatched) return refuse('model-mismatch');
  const tool = stream.toolInput === null ? null : canonical(stream.toolInput);
  const answer = record(item.structured_output) ? canonical(item.structured_output) : null;
  if (!tool || !answer || tool.text !== answer.text) return refuse('binding-refused', 'invalid-json');
  try {
    const proposal = validateGeneralImageModelProposal(item.structured_output, request);
    return Object.freeze({ proposal, error: null, diagnostic: detail('accepted'), terminal });
  } catch (error) {
    if (!(error instanceof GeneralImageModelTurnError)) return refuse('proposal-refused', 'invalid-proposal');
    return Object.freeze({ proposal: null, error: new GeneralImageModelTurnError(error.reason, null, error.detail, error.refusalCause), diagnostic: detail('proposal-refused'), terminal });
  }
}


export interface ClaudeCliFailureDiagnostic {
  readonly version: 1;
  readonly category: 'single-terminal' | 'invalid-utf8' | 'stream-refused' | 'missing-terminal' | 'multiple-terminals';
  readonly terminalSubtype: 'success' | 'error_max_turns' | 'error_max_budget_usd' | 'error_during_execution' | 'error_max_structured_output_retries' | 'other' | null;
  readonly isError: boolean | null;
  readonly modelTurns: number | null;
  readonly terminalModel: 'requested' | 'other' | 'missing';
  readonly usageModel: 'requested-only' | 'other-or-multiple' | 'missing';
  readonly aggregateUsage: Readonly<{ inputTokens: number | null; outputTokens: number | null; cacheReadInputTokens: number | null; cacheCreationInputTokens: number | null }> | null;
  readonly reportedCostUsd: number | null;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly cacheReadInputTokens: number | null;
  readonly cacheCreationInputTokens: number | null;
  /** What the CLI itself said: it could not authenticate, or it refused an option this worker passes. A closed label, never its text. */
  readonly cliCause?: 'not-signed-in' | 'too-old';
  /** Set when the CLI said the plan is used up; then `cliCause` is absent. */
  readonly usageLimit?: ClaudeCliUsageLimit;
}

/** Nonzero-exit telemetry describes captured structure only; it grants no proposal or cause attribution. */
export function diagnoseClaudeFailureStream(bytes: Uint8Array, model: string): ClaudeCliFailureDiagnostic {
  const empty = (category: ClaudeCliFailureDiagnostic['category']): ClaudeCliFailureDiagnostic => Object.freeze({
    version: 1, category, terminalSubtype: null, isError: null, modelTurns: null, terminalModel: 'missing', usageModel: 'missing', aggregateUsage: null,
    reportedCostUsd: null, inputTokens: null, outputTokens: null, cacheReadInputTokens: null, cacheCreationInputTokens: null,
  });
  if (bytes.byteLength > 1_048_576) return empty('stream-refused');
  let raw: string;
  try { raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return empty('invalid-utf8'); }
  let stream: ReturnType<typeof parseClaudeStream>;
  try { stream = parseClaudeStream(raw, model); }
  catch { return empty('stream-refused'); }
  if (stream.eventCount > MAX_STREAM_EVENTS) return empty('stream-refused');
  if (stream.terminalCount > 1) return empty('multiple-terminals');
  const usageLimit = claudeUsageLimit(stream);
  if (stream.terminalCount !== 1 || stream.item === null) return usageLimit ? Object.freeze({ ...empty('missing-terminal'), usageLimit }) : empty('missing-terminal');
  const item = stream.item;
  const subtype = item.subtype;
  const terminalSubtype: ClaudeCliFailureDiagnostic['terminalSubtype'] = subtype === undefined ? null
    : subtype === 'success' || subtype === 'error_max_turns' || subtype === 'error_max_budget_usd' || subtype === 'error_during_execution' || subtype === 'error_max_structured_output_retries' ? subtype : 'other';
  const usage = record(item.modelUsage), models = usage === null ? [] : Object.keys(usage);
  const requestedOnly = models.length === 1 && models[0] === model;
  const detail = requestedOnly ? record(usage![model]) : null;
  const aggregate = record(item.usage);
  const tokens = (value: unknown): number | null => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
  return Object.freeze({
    version: 1, category: 'single-terminal', terminalSubtype,
    isError: typeof item.is_error === 'boolean' ? item.is_error : null,
    modelTurns: tokens(item.num_turns),
    terminalModel: typeof item.model !== 'string' ? 'missing' : item.model === model ? 'requested' : 'other',
    usageModel: models.length === 0 ? 'missing' : requestedOnly ? 'requested-only' : 'other-or-multiple',
    aggregateUsage: aggregate === null ? null : Object.freeze({ inputTokens: tokens(aggregate.input_tokens), outputTokens: tokens(aggregate.output_tokens), cacheReadInputTokens: tokens(aggregate.cache_read_input_tokens), cacheCreationInputTokens: tokens(aggregate.cache_creation_input_tokens) }),
    reportedCostUsd: number(item.total_cost_usd),
    inputTokens: tokens(detail?.inputTokens), outputTokens: tokens(detail?.outputTokens),
    cacheReadInputTokens: tokens(detail?.cacheReadInputTokens), cacheCreationInputTokens: tokens(detail?.cacheCreationInputTokens),
    // The CLI ends an expired or missing sign-in as an errored terminal with no model turn's usage and this wording in its result.
    // A limit sentence may end by offering another sign-in, so a used-up plan is told apart first.
    ...(usageLimit ? { usageLimit }
      : item.is_error === true && item.terminal_reason === 'api_error' && typeof item.result === 'string' && /failed to authenticate|oauth|not logged in|\/login/i.test(item.result.slice(0, 400)) ? { cliCause: 'not-signed-in' as const } : {}),
  });
}
