/** Projects the shared model contract and admits only bound, tool-free Antigravity CLI ACP turns. */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { isRecord } from '@/lib/guards';
import { GeneralImageModelTurnError, type GeneralImageModelRefusalCause, type GeneralImageModelTurnFailureReason } from '@/lib/automation/generalImage/errors';
import {
  GENERAL_IMAGE_LIMITS,
  type GeneralImageModelRequest,
  type GeneralImageModelUsage,
  type GeneralImageProposal,
} from '@/lib/automation/generalImage/types';
import { agyWirePreview } from './agyPreviewJpeg';
import { repairAgyJsonText, type AgyJsonRepairKind } from './agyJsonRepair';
import { generalImageModelInputParts, prepareGeneralImageModelContract, validateGeneralImageModelProposal } from './modelContract';

/** Engine planner and critic default (owner, 2026-12-05): Gemini 4 Hydrogen at low effort. */
export const AGY_CLI_DEFAULT_MODEL = 'gemini-4-hydrogen-low';

/** Fixed JSON-RPC request IDs used by the single-turn ACP driver so admission can bind each step unambiguously. */
export const AGY_ACP_ID_INITIALIZE = 1;
export const AGY_ACP_ID_SESSION_NEW = 2;
export const AGY_ACP_ID_SET_MODEL = 3;
export const AGY_ACP_ID_SET_EFFORT = 5;
export const AGY_ACP_ID_PROMPT = 6;

const MAX_INPUT_BYTES = 12 * 1024 * 1024;
const MAX_SCHEMA_BYTES = 65_536;
const MAX_IMAGE_URL_CHARS = 8 * 1024 * 1024;
/** Matches the protocol preview cap (maxAssets + 1 + maxInspections * maxInspectionViews) so 17-preview repair requests are not refused. */
export const AGY_CLI_MAX_IMAGES = GENERAL_IMAGE_LIMITS.maxAssets + 1 + GENERAL_IMAGE_LIMITS.maxInspections * GENERAL_IMAGE_LIMITS.maxInspectionViews;
const MAX_STREAM_BYTES = 4 * 1024 * 1024;
const MAX_STREAM_LINES = 8192;
const MAX_MESSAGE_BYTES = 262_144;

export type AgyPromptBlock =
  | Readonly<{ type: 'text'; text: string }>
  | Readonly<{ type: 'image'; mimeType: 'image/png' | 'image/jpeg' | 'image/webp'; data: string }>;

export interface AgyProjectedPreview {
  readonly metadata: string;
  readonly mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  readonly data: string;
  /** Cryptographic digest binding preview metadata, mimeType, and base64 bytes for warm-session deduplication. */
  readonly digest: string;
  /** Cryptographic digest of image bytes and MIME type only, used to detect superseded images across turns. */
  readonly contentDigest: string;
}

export interface AgyCliProjectedRequest {
  readonly systemAppend: string;
  readonly schemaText: string;
  readonly stableMetadata: string;
  readonly previews: readonly AgyProjectedPreview[];
  readonly turnMetadata: string;
  readonly turnGuidance: string;
  readonly schemaLead: string;
  readonly promptBlocks: readonly AgyPromptBlock[];
  readonly imageCount: number;
}

function previewDigest(metadata: string, mimeType: string, data: string): string {
  return createHash('sha256').update(metadata).update('\0').update(mimeType).update('\0').update(data).digest('hex');
}

function imageContentDigest(mimeType: string, data: string): string {
  return createHash('sha256').update(mimeType).update('\0').update(data).digest('hex');
}

const ACP_OUTPUT_RULES = [
  'CRITICAL OUTPUT AND TOOL RULES:',
  '- Do NOT call any tool, run any command, read or write any file, browse the web, search, or spawn subagents.',
  '- Return ONLY one raw JSON object matching the required JSON Schema. No prose, no markdown fences, and no text outside the JSON object.',
].join('\n');

/**
 * Projects the shared contract into an ACP system prompt append plus ordered multimodal prompt blocks.
 * Images are passed inline as ACP base64 image blocks because `agy --input-format stream-json` rejects image blocks.
 */
export function projectAgyRequest(request: GeneralImageModelRequest): AgyCliProjectedRequest {
  try {
    return projectAgyRequestWith(request, false);
  } catch (error) {
    if (!(error instanceof GeneralImageModelTurnError) || error.detail !== 'agy-cli:input-bound') throw error;
    // Review crops travel lossless; a turn too large for the wire cap falls back to JPEG crops before it is refused.
    return projectAgyRequestWith(request, true);
  }
}

type AgyInputPart = ReturnType<typeof generalImageModelInputParts>[number];

/** Index of the first preview whose metadata names role "source", or -1. */
function sourcePreviewIndex(previews: readonly { readonly metadata: string }[]): number {
  return previews.findIndex(preview => {
    try {
      const parsed: unknown = JSON.parse(preview.metadata);
      return isRecord(parsed) && parsed.role === 'source';
    } catch {
      return false;
    }
  });
}

/**
 * Orders the instructions block among the input parts. Non-layer-program turns send no instructions block here, and
 * plan/repair/diff/point turns send it first, as before. Layer-program review (critic) turns carry round-specific review
 * text in it, so it moves, unchanged and whole, to just after the source preview image: consecutive critic turns then
 * share the schema, review metadata and source preview as a byte-identical prefix (es-criticorder).
 */
function layerProgramPartOrder(
  request: GeneralImageModelRequest,
  instructions: string,
  previews: readonly { readonly metadata: string }[],
  metadata: AgyInputPart,
  inputParts: readonly AgyInputPart[],
): AgyInputPart[] {
  if (!request.layerProgram) return [metadata, ...inputParts];
  const instructionsPart = { text: instructions };
  const source = request.layerProgram.mode === 'review' ? sourcePreviewIndex(previews) : -1;
  if (source < 0) return [instructionsPart, metadata, ...inputParts];
  // inputParts opens with each preview's metadata then its image, so the source image ends at 2 * source + 2.
  const split = 2 * source + 2;
  return [metadata, ...inputParts.slice(0, split), instructionsPart, ...inputParts.slice(split)];
}

function projectAgyRequestWith(request: GeneralImageModelRequest, shrinkReviewCrops: boolean): AgyCliProjectedRequest {
  const contract = prepareGeneralImageModelContract(request, true);
  const schemaText = JSON.stringify(contract.schema);
  if (Buffer.byteLength(schemaText) > MAX_SCHEMA_BYTES) throw new GeneralImageModelTurnError('provider-refused');
  const systemAppend = request.layerProgram ? ACP_OUTPUT_RULES : `${contract.instructions}\n\n${ACP_OUTPUT_RULES}`;
  const schemaLead = `Return ONLY one raw JSON object conforming strictly to this JSON Schema. Do not wrap it in prose and do not call any tool:\n${schemaText}`;
  const prefix = request.layerProgram
    ? [...(contract.declarations ? [contract.declarations] : []), schemaLead]
    : [];
  const promptBlocks: AgyPromptBlock[] = prefix.map(text => Object.freeze({ type: 'text', text }));
  const previews: AgyProjectedPreview[] = [];
  let imageCount = 0;
  const extraText = request.layerProgram ? prefix : [schemaLead];
  let totalBytes = Buffer.byteLength(systemAppend) + extraText.reduce((bytes, part) => bytes + Buffer.byteLength(part), 0);
  let pendingPreviewMetadata: string | null = null;
  const [metadata, ...inputParts] = generalImageModelInputParts(contract);
  // LayerProgram turns send the instructions (task-independent up to their per-photo hints) before the per-task plan
  // metadata, so the bytes-identical prefix every turn shares (declarations, schema, instructions) is as long as it can be;
  // review turns, whose instructions change per round, send them after the source preview instead.
  const parts = metadata ? layerProgramPartOrder(request, contract.instructions, contract.previews, metadata, inputParts) : inputParts;
  for (const part of parts) {
    if ('text' in part) {
      totalBytes += Buffer.byteLength(part.text);
      promptBlocks.push(Object.freeze({ type: 'text', text: part.text }));
      pendingPreviewMetadata = part.text;
      continue;
    }
    const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(part.image);
    if (!match || part.image.length > MAX_IMAGE_URL_CHARS) {
      throw new GeneralImageModelTurnError('invalid-proposal', null, 'agy-cli:invalid-image-preview');
    }
    if (++imageCount > AGY_CLI_MAX_IMAGES) {
      throw new GeneralImageModelTurnError('invalid-proposal', null, 'agy-cli:image-count-limit');
    }
    const wire = agyWirePreview(pendingPreviewMetadata ?? '', { mimeType: `image/${match[1]}` as 'image/png' | 'image/jpeg' | 'image/webp', data: match[2]! }, { shrinkReviewCrops });
    const mimeType = wire.mimeType;
    const data = wire.data;
    totalBytes += Buffer.byteLength(data);
    promptBlocks.push(Object.freeze({ type: 'image', mimeType, data }));
    const meta = pendingPreviewMetadata ?? '';
    previews.push(Object.freeze({
      metadata: meta,
      mimeType,
      data,
      digest: previewDigest(meta, mimeType, data),
      contentDigest: imageContentDigest(mimeType, data),
    }));
    pendingPreviewMetadata = null;
  }
  if (!request.layerProgram) promptBlocks.push(Object.freeze({ type: 'text', text: schemaLead }));
  if (totalBytes > MAX_INPUT_BYTES) {
    throw new GeneralImageModelTurnError('provider-refused', null, 'agy-cli:input-bound', 'request-too-large');
  }
  return Object.freeze({
    systemAppend,
    schemaText,
    stableMetadata: contract.metadata,
    previews: Object.freeze(previews),
    turnMetadata: contract.turnMetadata,
    turnGuidance: contract.turnGuidance,
    schemaLead,
    promptBlocks: Object.freeze(promptBlocks),
    imageCount,
  });
}

/**
 * Extracts subscription token usage from an ACP `session/prompt` result.
 * ACP reports uncached fresh input in `inputTokens` alongside `cachedReadTokens` and `cachedWriteTokens`
 * (`totalTokens = inputTokens + cachedReadTokens + cachedWriteTokens + outputTokens`), so the shared receipt
 * stores their sum as `inputTokens` to preserve the `cachedInputTokens + cacheWriteTokens <= inputTokens` invariant.
 * Subscription turns are not metered money, so real token counts are recorded without collapsing long turns to null.
 */
export function agyCliModelUsage(rawUsage: unknown, _inputLimit?: number, _outputLimit?: number): GeneralImageModelUsage | null {
  if (!isRecord(rawUsage)) return null;
  const rawInput = rawUsage.inputTokens;
  const output = rawUsage.outputTokens;
  const cachedRead = rawUsage.cachedReadTokens ?? 0;
  const cachedWrite = rawUsage.cachedWriteTokens ?? 0;
  const rawThought = rawUsage.thoughtTokens ?? 0;
  const totalTokens = rawUsage.totalTokens;
  if (![rawInput, output, cachedRead, cachedWrite, rawThought].every(value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)) {
    return null;
  }
  if (totalTokens !== undefined && (typeof totalTokens !== 'number' || !Number.isSafeInteger(totalTokens) || totalTokens < 0)) {
    return null;
  }
  const fresh = rawInput as number;
  const out = output as number;
  const cached = cachedRead as number;
  const written = cachedWrite as number;
  // Support both additive ACP accounting (observed on Gemini and Claude in agy) and inclusive inputTokens if ever reported.
  const inclusive = typeof totalTokens === 'number' && totalTokens === fresh + out && cached + written <= fresh;
  const inputTokens = inclusive ? fresh : fresh + cached + written;
  if (!Number.isSafeInteger(inputTokens) || cached + written > inputTokens) return null;
  return Object.freeze({ inputTokens, outputTokens: out, cachedInputTokens: cached, cacheWriteTokens: written, estimatedCostMicros: 0 });
}

/**
 * Returns the text of the only balanced top-level `{...}` in `text`, or null when there is none, more than one, a stray
 * brace outside it, or an unclosed one. Quotes are tracked only inside an object, so prose apostrophes never open a string.
 */
function soleBalancedObject(text: string): string | null {
  let depth = 0;
  let inString = false;
  let escaped = false;
  let start = -1;
  let found: string | null = null;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"' && depth > 0) {
      inString = true;
    } else if (char === '{') {
      if (depth === 0) {
        if (found !== null) return null;
        start = index;
      }
      depth += 1;
    } else if (char === '}') {
      if (depth === 0) return null;
      depth -= 1;
      if (depth === 0) found = text.slice(start, index + 1);
    }
  }
  if (depth !== 0 || inString || found === null) return null;
  // An object that is an element of a JSON array in the surrounding text is not a sole top-level object. A comma with
  // no bracket in play ("Sure, {...}" or "{...}, hope that helps") is prose.
  if (unclosedBrackets(text.slice(0, start)) > 0 || closingBrackets(text.slice(start + found.length)) > 0) return null;
  return found;
}

/** Counts `[` still open at the end of `text`, ignoring brackets inside balanced double-quoted spans. */
function unclosedBrackets(text: string): number {
  let open = 0;
  for (const char of text.replace(/"(?:[^"\\\n]|\\.)*"/g, '""')) {
    if (char === '[') open += 1;
    else if (char === ']' && open > 0) open -= 1;
  }
  return open;
}

/** Counts `]` in `text` that close nothing opened within it, ignoring brackets inside balanced double-quoted spans. */
function closingBrackets(text: string): number {
  let open = 0;
  let closing = 0;
  for (const char of text.replace(/"(?:[^"\\\n]|\\.)*"/g, '""')) {
    if (char === '[') open += 1;
    else if (char === ']') {
      if (open > 0) open -= 1;
      else closing += 1;
    }
  }
  return closing;
}

/**
 * Extracts a single raw JSON object string: accepts a bare `{...}` object, one unambiguous ` ```json ` fenced block
 * (multi-line or written on one line, even with brief surrounding prose), or exactly one balanced top-level object with
 * prose around it; rejects multiple fenced blocks, unclosed fences, an object outside the fence, or competing objects.
 */
export function extractAgyJsonText(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) return trimmed;
  const fenceMarkers = trimmed.match(/```/g);
  if (!fenceMarkers) return soleBalancedObject(trimmed);
  if (fenceMarkers.length !== 2) return null;
  const fenced = /```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```/i.exec(trimmed)
    ?? /```(?:json)?[ \t]*(\{[^\r\n]*\})[ \t]*```/i.exec(trimmed);
  if (!fenced || fenced.index === undefined) return null;
  const candidate = fenced[1]!.trim();
  if (!candidate.startsWith('{') || !candidate.endsWith('}')) return null;
  const outside = `${trimmed.slice(0, fenced.index)}\n${trimmed.slice(fenced.index + fenced[0].length)}`;
  if (/\{[\s\S]*\}/.test(outside)) return null;
  return candidate;
}

export interface AgyCliStreamDiagnostic {
  readonly version: 1;
  readonly admission:
    | 'accepted'
    | 'invalid-utf8'
    | 'stream-invalid'
    | 'tool-refused'
    | 'turn-failed'
    | 'output-incomplete'
    | 'binding-refused'
    | 'usage-missing'
    | 'proposal-refused';
  readonly events: number;
  readonly malformedEvents: number;
  readonly permissionRequests: number;
  readonly toolCalls: number;
  readonly messageChunks: number;
  readonly thoughtChunks: number;
  readonly thoughtTokens: number | null;
  readonly stopReason: string | null;
  /**
   * Set only when the reply parsed as JSON without a record `proposal` at its root: `host-wrapped` when the bare object,
   * wrapped as `{"proposal": ...}`, passed the unchanged contract admission; `missing` when it did not.
   */
  readonly proposalEnvelope?: 'host-wrapped' | 'missing';
  /** Set only when the strict reader refused the reply text and a syntax-only repair produced the object that was checked. */
  readonly jsonRepairs?: readonly AgyJsonRepairKind[];
}

export type AgyCliAdmission = Readonly<{
  proposal: GeneralImageProposal | null;
  error: GeneralImageModelTurnError | null;
  diagnostic: AgyCliStreamDiagnostic;
  usage: GeneralImageModelUsage | null;
  /** How long the used-up quota lasts, from the notice that refused this turn and nothing else. */
  resetWaitMs?: number;
}>;

export interface AgyAcpExpectedIds {
  readonly initializeId: number;
  readonly sessionNewId: number;
  readonly setModelId: number;
  readonly setEffortId?: number | null;
  readonly promptId: number;
}

const DEFAULT_EXPECTED_IDS: AgyAcpExpectedIds = Object.freeze({
  initializeId: AGY_ACP_ID_INITIALIZE,
  sessionNewId: AGY_ACP_ID_SESSION_NEW,
  setModelId: AGY_ACP_ID_SET_MODEL,
  setEffortId: AGY_ACP_ID_SET_EFFORT,
  promptId: AGY_ACP_ID_PROMPT,
});

/** What an agy failure text names: a sign-in problem, a usage limit, or a used-up quota (a kind of usage limit). */
export function classifyAgyFailureText(combinedDiag: string): Readonly<{ notSignedIn: boolean; usageLimited: boolean; quotaExhausted: boolean }> {
  // Match explicit auth failures only; bare "oauth" matches benign ACP initialize authMethods listings.
  const notSignedIn = /authentication required|not logged in|unauthenticated|failed to authenticate|oauth token|re-authenticate/i.test(combinedDiag);
  const usageLimited = /usage limit|rate limit|quota|resource_exhausted/i.test(combinedDiag);
  // A per-minute or retry-in limit clears on its own; only a used-up quota is told apart from a rate limit.
  const quotaExhausted = usageLimited && /usage limit|quota/i.test(combinedDiag)
    && !/per[ _-]?minute|rate[ _-]?limit|try again in|retry in/i.test(combinedDiag);
  return { notSignedIn, usageLimited, quotaExhausted };
}

/** The refusal cause an agy failure classification names (auth, then used-up quota, then rate limit), or null. */
export function agyRefusalCause(failure: Readonly<{ notSignedIn?: boolean; usageLimited?: boolean; quotaExhausted?: boolean }>): GeneralImageModelRefusalCause | null {
  return failure.notSignedIn ? 'provider-auth' : failure.quotaExhausted ? 'provider-quota' : failure.usageLimited ? 'provider-rate-limited' : null;
}

/**
 * The wait in the last "Resets in 44h9m1s" of `text`, or null. The seconds are required, so a line cut short never gives
 * an earlier time. The wait counts from when agy wrote the line, so pass only text one turn was refused with: the warm
 * server's error output is shared by every turn, and an old line read there again would start the wait over.
 */
export function agyResetWaitMs(text: string): number | null {
  const found = [...text.matchAll(/\bresets in (?:(\d{1,4})h)?(?:(\d{1,2})m)?(\d{1,2}(?:\.\d{1,9})?)s(?!\w)/gi)].at(-1);
  return found ? Math.round((Number(found[1] ?? 0) * 3600 + Number(found[2] ?? 0) * 60 + Number(found[3])) * 1000) : null;
}

/** Longest reply text read as an agy refusal notice; a longer non-JSON reply is model output, not a service error. */
const MAX_REFUSAL_NOTICE_BYTES = 2048;
/**
 * agy's own service-notice prefixes: `AGY_ERROR`, or the warning sign agy prints before a quota or sign-in notice
 * (2026-12-10: "⚠ Individual quota reached. … Resets in 44h9m1s." as the whole reply of a turn with no usage). A reply
 * text is read as a refusal notice only when it starts with one of them.
 */
const AGY_ERROR_NOTICE = /^\s*(?:AGY_ERROR\b|\u26A0)/u;
/**
 * Suffix on a refusal's operator detail when the provider knows no model turn ran in that call: the first and only
 * dispatch met agy's own refusal (an AGY_ERROR notice or a prompt JSON-RPC error), not a deadline or inactivity.
 */
export const AGY_REFUSED_BEFORE_ANY_TURN = ' [no-turn-ran]';

/** Independently verifies the captured ACP JSON-RPC transcript and admits only tool-free, schema-valid proposals. */
export function admitAgyStream(
  stdout: Uint8Array,
  request: GeneralImageModelRequest,
  inputLimit = 1_048_576,
  outputLimit = 65_536,
  expectedIds: AgyAcpExpectedIds = DEFAULT_EXPECTED_IDS,
): AgyCliAdmission {
  let events = 0;
  let malformedEvents = 0;
  let permissionRequests = 0;
  let toolCalls = 0;
  let messageChunks = 0;
  let thoughtChunks = 0;
  let thoughtTokens: number | null = null;
  let stopReason: string | null = null;
  let usage: GeneralImageModelUsage | null = null;
  let jsonRepairs = null as readonly AgyJsonRepairKind[] | null;

  const buildDiagnostic = (
    admission: AgyCliStreamDiagnostic['admission'],
    proposalEnvelope?: AgyCliStreamDiagnostic['proposalEnvelope'],
  ): AgyCliStreamDiagnostic => Object.freeze({
    version: 1,
    admission,
    events,
    malformedEvents,
    permissionRequests,
    toolCalls,
    messageChunks,
    thoughtChunks,
    thoughtTokens,
    stopReason,
    ...(proposalEnvelope ? { proposalEnvelope } : {}),
    ...(jsonRepairs ? { jsonRepairs } : {}),
  });

  const refuse = (
    admission: AgyCliStreamDiagnostic['admission'],
    reason: GeneralImageModelTurnFailureReason = 'provider-refused',
    cause: GeneralImageModelRefusalCause | null = null,
    said = '',
  ): AgyCliAdmission => {
    const resetWaitMs = cause === 'provider-quota' ? agyResetWaitMs(said) : null;
    return Object.freeze({
      proposal: null,
      error: new GeneralImageModelTurnError(cause ? 'provider-refused' : reason, null, `agy-cli:${admission}`, cause),
      diagnostic: buildDiagnostic(admission),
      usage,
      ...(resetWaitMs !== null ? { resetWaitMs } : {}),
    });
  };

  if (stdout.byteLength > MAX_STREAM_BYTES) return refuse('stream-invalid');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(stdout);
  } catch {
    return refuse('invalid-utf8', 'invalid-json');
  }

  const lines = text.split(/\r?\n/).filter(line => line.trim().length > 0);
  if (lines.length === 0 || lines.length > MAX_STREAM_LINES) return refuse('stream-invalid');

  let initialized = false;
  let sessionId: string | null = null;
  let modelSet = false;
  let promptResult: Record<string, unknown> | null = null;
  let promptResponses = 0;
  let protocolError = false;
  const errorMessages: string[] = [];
  let messageBytes = 0;
  const messageParts: string[] = [];

  for (const line of lines) {
    events += 1;
    let frame: unknown;
    try {
      frame = JSON.parse(line);
    } catch {
      malformedEvents += 1;
      return refuse('stream-invalid');
    }
    if (!isRecord(frame) || frame.jsonrpc !== '2.0') {
      malformedEvents += 1;
      return refuse('stream-invalid');
    }

    // Server-initiated permission request means the agent attempted a tool call.
    if (frame.method === 'session/request_permission') {
      permissionRequests += 1;
      continue;
    }

    if (frame.method === 'session/update') {
      if (promptResponses > 0) return refuse('stream-invalid');
      const params = isRecord(frame.params) ? frame.params : null;
      const update = params && isRecord(params.update) ? params.update : null;
      if (!params || !update || typeof update.sessionUpdate !== 'string') {
        malformedEvents += 1;
        return refuse('stream-invalid');
      }
      if (sessionId === null || params.sessionId !== sessionId) {
        return refuse('stream-invalid');
      }
      const kind = update.sessionUpdate;
      if (kind === 'tool_call' || kind === 'tool_call_update') {
        toolCalls += 1;
        continue;
      }
      if (kind === 'agent_message_chunk') {
        const content = isRecord(update.content) ? update.content : null;
        if (!content || content.type !== 'text' || typeof content.text !== 'string') {
          malformedEvents += 1;
          return refuse('stream-invalid');
        }
        messageChunks += 1;
        messageBytes += Buffer.byteLength(content.text);
        if (messageBytes > MAX_MESSAGE_BYTES) return refuse('stream-invalid');
        messageParts.push(content.text);
        continue;
      }
      if (kind === 'agent_thought_chunk') {
        thoughtChunks += 1;
        continue;
      }
      continue;
    }

    if (typeof frame.method === 'string') {
      // Unknown server-to-client method calls are never granted.
      malformedEvents += 1;
      return refuse('stream-invalid');
    }

    const id = frame.id;
    if (frame.error !== undefined) {
      protocolError = true;
      if (isRecord(frame.error) && typeof frame.error.message === 'string') errorMessages.push(frame.error.message.slice(0, MAX_REFUSAL_NOTICE_BYTES));
      continue;
    }
    const result = isRecord(frame.result) ? frame.result : null;
    if (!result) {
      malformedEvents += 1;
      return refuse('stream-invalid');
    }

    if (id === expectedIds.initializeId) {
      initialized = true;
    } else if (id === expectedIds.sessionNewId) {
      if (typeof result.sessionId !== 'string' || result.sessionId.length === 0) {
        malformedEvents += 1;
        return refuse('stream-invalid');
      }
      sessionId = result.sessionId;
    } else if (id === expectedIds.setModelId) {
      modelSet = true;
    } else if (expectedIds.setEffortId !== undefined && expectedIds.setEffortId !== null && id === expectedIds.setEffortId) {
      // Config option responses carry updated configOptions; no extra state required.
    } else if (id === expectedIds.promptId) {
      promptResponses += 1;
      promptResult = result;
      if (typeof result.stopReason === 'string') stopReason = result.stopReason;
      if (isRecord(result.usage)) {
        if (typeof result.usage.thoughtTokens === 'number' && Number.isSafeInteger(result.usage.thoughtTokens) && result.usage.thoughtTokens >= 0) {
          thoughtTokens = result.usage.thoughtTokens;
        }
        usage = agyCliModelUsage(result.usage, inputLimit, outputLimit);
      }
    } else {
      malformedEvents += 1;
      return refuse('stream-invalid');
    }
  }

  if (permissionRequests > 0 || toolCalls > 0) return refuse('tool-refused');
  if (protocolError) return refuse('turn-failed', 'provider-refused', agyRefusalCause(classifyAgyFailureText(errorMessages.join(' '))), errorMessages.join(' '));
  if (!initialized || sessionId === null || !modelSet || promptResponses !== 1 || !promptResult) {
    return refuse('stream-invalid');
  }
  if (stopReason !== 'end_turn') return refuse('output-incomplete', 'output-incomplete');

  const messageText = messageParts.join('');
  // agy can end a turn with its service error (a 429 quota notice, a sign-in prompt) as the reply text. Only a short,
  // non-JSON, AGY_ERROR- or ⚠-prefixed reply from a turn that reported no usage is read as that notice; anything else (prose
  // that merely mentions a quota included) stays the model's reply and keeps its JSON retry.
  const notice = () => usage === null && messageBytes <= MAX_REFUSAL_NOTICE_BYTES && AGY_ERROR_NOTICE.test(messageText)
    ? agyRefusalCause(classifyAgyFailureText(messageText))
    : null;
  const jsonText = extractAgyJsonText(messageText);
  let parsed: unknown;
  let strictParsed = false;
  if (jsonText !== null) {
    try {
      parsed = JSON.parse(jsonText);
      strictParsed = true;
    } catch { /* Read below as a notice or a mechanical defect. */ }
  }
  if (!strictParsed) {
    // A service notice is a refusal with its cause and is never repaired; only then may a syntax-only repair read the
    // text. A repaired object is checked by the same contract below, so a repair can change syntax, never the plan.
    const cause = notice();
    if (cause !== null) return refuse('binding-refused', 'invalid-json', cause, messageText);
    const repaired = AGY_ERROR_NOTICE.test(messageText) ? null : repairAgyJsonText(messageText);
    if (repaired === null) return refuse('binding-refused', 'invalid-json');
    parsed = repaired.value;
    jsonRepairs = repaired.repairs;
  }
  if (!usage) return refuse('usage-missing');

  try {
    const proposal = validateGeneralImageModelProposal(parsed, request);
    return Object.freeze({ proposal, error: null, diagnostic: buildDiagnostic('accepted'), usage });
  } catch (error) {
    if (!(error instanceof GeneralImageModelTurnError)) throw error;
    const missingEnvelope = error.reason === 'invalid-json' && (!isRecord(parsed) || !isRecord(parsed.proposal));
    if (!missingEnvelope) return Object.freeze({ proposal: null, error, diagnostic: buildDiagnostic('proposal-refused'), usage });
    // A reply that is exactly the proposal object without its `{"proposal": ...}` envelope is admitted only when the
    // wrapped value passes the unchanged contract; otherwise the original refusal stands and the provider may retry it.
    if (isRecord(parsed) && !Object.hasOwn(parsed, 'proposal') && typeof parsed.kind === 'string') {
      try {
        const proposal = validateGeneralImageModelProposal({ proposal: parsed }, request);
        return Object.freeze({ proposal, error: null, diagnostic: buildDiagnostic('accepted', 'host-wrapped'), usage });
      } catch (wrappedError) {
        if (!(wrappedError instanceof GeneralImageModelTurnError)) throw wrappedError;
      }
    }
    return Object.freeze({ proposal: null, error, diagnostic: buildDiagnostic('proposal-refused', 'missing'), usage });
  }
}
