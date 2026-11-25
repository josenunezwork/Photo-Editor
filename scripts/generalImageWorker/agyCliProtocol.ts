/** Projects the shared model contract and admits only bound, tool-free Antigravity CLI ACP turns. */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { isRecord } from '@/lib/guards';
import { GeneralImageModelTurnError, type GeneralImageModelTurnFailureReason } from '@/lib/automation/generalImage/errors';
import {
  GENERAL_IMAGE_LIMITS,
  type GeneralImageModelRequest,
  type GeneralImageModelUsage,
  type GeneralImageProposal,
} from '@/lib/automation/generalImage/types';
import { generalImageModelInputParts, prepareGeneralImageModelContract, validateGeneralImageModelProposal } from './modelContract';

export const AGY_CLI_DEFAULT_MODEL = 'gemini-4-neon-low';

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
  readonly compactSchemaReminder: string;
  readonly stableMetadata: string;
  readonly previews: readonly AgyProjectedPreview[];
  readonly turnMetadata: string;
  readonly turnGuidance: string;
  readonly schemaLead: string;
  readonly promptBlocks: readonly AgyPromptBlock[];
  readonly imageCount: number;
}

export interface AgySessionPromptState {
  readonly lastStableMetadata: string;
  readonly lastTurnGuidance: string;
  readonly lastSchemaText: string;
  readonly sentPreviewDigests: ReadonlySet<string>;
  readonly sentImageContentDigests: ReadonlySet<string>;
}

function previewDigest(metadata: string, mimeType: string, data: string): string {
  return createHash('sha256').update(metadata).update('\0').update(mimeType).update('\0').update(data).digest('hex');
}

function imageContentDigest(mimeType: string, data: string): string {
  return createHash('sha256').update(mimeType).update('\0').update(data).digest('hex');
}

const COMPACT_ENUM_FIELDS = new Set(['kind', 'input', 'repairScope', 'outcome', 'verdict', 'sourceAssetId']);

/**
 * Derives a compact but complete JSON Schema reminder for warm ACP continuation turns directly from the turn's schema.
 * Keeps every allowed proposal kind, required field list, and key discriminator enum visible without resending the full schema.
 */
export function buildCompactAgySchemaReminder(schema: Record<string, unknown>): string {
  const header = 'Return ONLY one raw JSON object {"proposal": ...} conforming strictly to the exact same JSON Schema from the previous turn in this session. Do not wrap it in prose, do not use markdown fences, and do not call any tool.';
  const props = isRecord(schema.properties) ? schema.properties : null;
  const proposal = props && isRecord(props.proposal) ? props.proposal : null;
  const branches = proposal && Array.isArray(proposal.anyOf) ? proposal.anyOf : null;
  if (!branches || branches.length === 0) return header;

  const byKind = new Map<string, string[]>();
  for (const branch of branches) {
    if (!isRecord(branch) || !isRecord(branch.properties)) continue;
    const branchProps = branch.properties;
    const kindProp = isRecord(branchProps.kind) ? branchProps.kind : null;
    const kindEnum = kindProp && Array.isArray(kindProp.enum) && typeof kindProp.enum[0] === 'string'
      ? kindProp.enum[0]
      : 'proposal';
    const required = Array.isArray(branch.required)
      ? branch.required.filter((item): item is string => typeof item === 'string')
      : Object.keys(branchProps);
    const fields = required.map(field => {
      const propSchema = isRecord(branchProps[field]) ? branchProps[field] : null;
      if (COMPACT_ENUM_FIELDS.has(field) && propSchema && Array.isArray(propSchema.enum) && propSchema.enum.length > 0 && propSchema.enum.length <= 4) {
        const values = propSchema.enum.map(value => JSON.stringify(value)).join('|');
        return `${field}:${values}`;
      }
      return field;
    });
    const signature = `{${fields.join(', ')}}`;
    const list = byKind.get(kindEnum) ?? [];
    if (!list.includes(signature)) list.push(signature);
    byKind.set(kindEnum, list);
  }
  if (byKind.size === 0) return header;
  const lines = [...byKind.entries()].map(([kind, signatures]) => `- ${kind}: ${signatures.join(' | ')}`);
  return `${header}\nAllowed proposal shapes:\n${lines.join('\n')}`;
}

/**
 * Projects the shared contract into an ACP system prompt append plus ordered multimodal prompt blocks.
 * Images are passed inline as ACP base64 image blocks because `agy --input-format stream-json` rejects image blocks.
 */
export function projectAgyRequest(request: GeneralImageModelRequest): AgyCliProjectedRequest {
  const contract = prepareGeneralImageModelContract(request);
  const schemaText = JSON.stringify(contract.schema);
  if (Buffer.byteLength(schemaText) > MAX_SCHEMA_BYTES) throw new GeneralImageModelTurnError('provider-refused');
  const systemAppend = [
    contract.instructions,
    '',
    'CRITICAL OUTPUT AND TOOL RULES:',
    '- Do NOT call any tool, run any command, read or write any file, browse the web, search, or spawn subagents.',
    '- Return ONLY one raw JSON object matching the required JSON Schema. No prose, no markdown fences, and no text outside the JSON object.',
  ].join('\n');
  // Place task-stable parts (metadata + ORIGINAL preview) before turn-specific parts and append schemaLead last so
  // dynamic schema transitions between turns do not invalidate the prompt-cache prefix over stable metadata and images.
  const schemaLead = `Return ONLY one raw JSON object conforming strictly to this JSON Schema. Do not wrap it in prose and do not call any tool:\n${schemaText}`;
  const promptBlocks: AgyPromptBlock[] = [];
  const previews: AgyProjectedPreview[] = [];
  let imageCount = 0;
  let totalBytes = Buffer.byteLength(systemAppend) + Buffer.byteLength(schemaLead);
  let pendingPreviewMetadata: string | null = null;
  for (const part of generalImageModelInputParts(contract)) {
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
    const mimeType = `image/${match[1]}` as 'image/png' | 'image/jpeg' | 'image/webp';
    const data = match[2]!;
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
  promptBlocks.push(Object.freeze({ type: 'text', text: schemaLead }));
  if (totalBytes > MAX_INPUT_BYTES) {
    throw new GeneralImageModelTurnError('provider-refused', null, 'agy-cli:input-bound', 'request-too-large');
  }
  return Object.freeze({
    systemAppend,
    schemaText,
    compactSchemaReminder: buildCompactAgySchemaReminder(contract.schema),
    stableMetadata: contract.metadata,
    previews: Object.freeze(previews),
    turnMetadata: contract.turnMetadata,
    turnGuidance: contract.turnGuidance,
    schemaLead,
    promptBlocks: Object.freeze(promptBlocks),
    imageCount,
  });
}

/** Captures the sent prompt state after a cold first turn on a fresh ACP session. */
export function initialAgySessionPromptState(projected: AgyCliProjectedRequest): AgySessionPromptState {
  return Object.freeze({
    lastStableMetadata: projected.stableMetadata,
    lastTurnGuidance: projected.turnGuidance,
    lastSchemaText: projected.schemaText,
    sentPreviewDigests: new Set(projected.previews.map(preview => preview.digest)),
    sentImageContentDigests: new Set(projected.previews.map(preview => preview.contentDigest)),
  });
}

/**
 * Counts distinct images already pinned in an append-only warm ACP session that are no longer referenced
 * by the current turn's previews (e.g. replaced candidate drafts or retired region overlays).
 */
export function countSupersededAgySessionImages(
  projected: AgyCliProjectedRequest,
  prior: AgySessionPromptState,
): number {
  const active = new Set(projected.previews.map(preview => preview.contentDigest));
  let superseded = 0;
  for (const digest of prior.sentImageContentDigests) {
    if (!active.has(digest)) superseded += 1;
  }
  return superseded;
}

/**
 * Projects a follow-up turn for an already-warm ACP session whose earlier turns stay in the KV cache.
 * Byte-identical stable metadata (including pythonTools), already-attached preview images, unchanged turn guidance,
 * and an unchanged JSON Schema are referenced briefly rather than resent verbatim; any new or modified piece is sent in full.
 */
export function projectAgySessionContinuation(
  projected: AgyCliProjectedRequest,
  prior: AgySessionPromptState,
): Readonly<{ promptBlocks: readonly AgyPromptBlock[]; nextState: AgySessionPromptState; omittedImages: number }> {
  const blocks: AgyPromptBlock[] = [];
  if (projected.stableMetadata === prior.lastStableMetadata) {
    blocks.push(Object.freeze({
      type: 'text' as const,
      text: 'Task-stable metadata (role, pythonTools, regionCapabilities, experimentContract, taskId, goal, assets) is unchanged from earlier in this session.',
    }));
  } else {
    blocks.push(Object.freeze({ type: 'text' as const, text: projected.stableMetadata }));
  }

  const sentPreviewDigests = new Set(prior.sentPreviewDigests);
  const sentImageContentDigests = new Set(prior.sentImageContentDigests);
  let omittedImages = 0;
  for (const preview of projected.previews) {
    if (sentPreviewDigests.has(preview.digest)) {
      omittedImages += 1;
      blocks.push(Object.freeze({
        type: 'text' as const,
        text: `Previously attached preview (unchanged in this session): ${preview.metadata}`,
      }));
    } else {
      sentPreviewDigests.add(preview.digest);
      sentImageContentDigests.add(preview.contentDigest);
      blocks.push(Object.freeze({ type: 'text' as const, text: preview.metadata }));
      blocks.push(Object.freeze({ type: 'image' as const, mimeType: preview.mimeType, data: preview.data }));
    }
  }

  blocks.push(Object.freeze({ type: 'text' as const, text: projected.turnMetadata }));

  if (projected.turnGuidance) {
    if (projected.turnGuidance === prior.lastTurnGuidance) {
      blocks.push(Object.freeze({
        type: 'text' as const,
        text: 'Additional guidance for this turn is unchanged from the previous turn in this session.',
      }));
    } else {
      blocks.push(Object.freeze({ type: 'text' as const, text: projected.turnGuidance }));
    }
  } else if (prior.lastTurnGuidance) {
    blocks.push(Object.freeze({
      type: 'text' as const,
      text: 'No additional conditional guidance applies for this turn.',
    }));
  }

  if (projected.schemaText === prior.lastSchemaText) {
    blocks.push(Object.freeze({
      type: 'text' as const,
      text: projected.compactSchemaReminder,
    }));
  } else {
    blocks.push(Object.freeze({ type: 'text' as const, text: projected.schemaLead }));
  }

  const nextState: AgySessionPromptState = Object.freeze({
    lastStableMetadata: projected.stableMetadata,
    lastTurnGuidance: projected.turnGuidance,
    lastSchemaText: projected.schemaText,
    sentPreviewDigests,
    sentImageContentDigests,
  });
  return Object.freeze({ promptBlocks: Object.freeze(blocks), nextState, omittedImages });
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
 * Extracts a single raw JSON object string: accepts a bare `{...}` object or one unambiguous ` ```json ` fenced block
 * (even with brief surrounding prose) while rejecting multiple fenced blocks, unclosed fences, or competing objects.
 */
export function extractAgyJsonText(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) return trimmed;
  const fenceMarkers = trimmed.match(/```/g);
  if (!fenceMarkers || fenceMarkers.length !== 2) return null;
  const fenced = /```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```/i.exec(trimmed);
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
}

export type AgyCliAdmission = Readonly<{
  proposal: GeneralImageProposal | null;
  error: GeneralImageModelTurnError | null;
  diagnostic: AgyCliStreamDiagnostic;
  usage: GeneralImageModelUsage | null;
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

  const buildDiagnostic = (admission: AgyCliStreamDiagnostic['admission']): AgyCliStreamDiagnostic => Object.freeze({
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
  });

  const refuse = (
    admission: AgyCliStreamDiagnostic['admission'],
    reason: GeneralImageModelTurnFailureReason = 'provider-refused',
  ): AgyCliAdmission => Object.freeze({
    proposal: null,
    error: new GeneralImageModelTurnError(reason, null, `agy-cli:${admission}`),
    diagnostic: buildDiagnostic(admission),
    usage,
  });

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
      if (sessionId !== null && typeof params.sessionId === 'string' && params.sessionId !== sessionId) {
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
  if (protocolError) return refuse('turn-failed');
  if (!initialized || sessionId === null || !modelSet || promptResponses !== 1 || !promptResult) {
    return refuse('stream-invalid');
  }
  if (stopReason !== 'end_turn') return refuse('output-incomplete', 'output-incomplete');

  const jsonText = extractAgyJsonText(messageParts.join(''));
  if (jsonText === null) return refuse('binding-refused', 'invalid-json');
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return refuse('binding-refused', 'invalid-json');
  }
  if (!usage) return refuse('usage-missing');

  try {
    const proposal = validateGeneralImageModelProposal(parsed, request);
    return Object.freeze({ proposal, error: null, diagnostic: buildDiagnostic('accepted'), usage });
  } catch (error) {
    if (!(error instanceof GeneralImageModelTurnError)) throw error;
    return Object.freeze({ proposal: null, error, diagnostic: buildDiagnostic('proposal-refused'), usage });
  }
}
