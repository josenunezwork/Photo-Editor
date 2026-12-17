import { runWorkerRaster } from './computePool';
import { GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA } from '@/lib/automation/generalImage/collection/collectionSelectionTypes';
import { collectionRepairUsageOverage, prepareGeneralImageCollectionRepairModelContract, validateGeneralImageCollectionRepairModelDecision } from './collectionRepairModelContract';
import { Buffer } from 'node:buffer';
import { isRecord } from '@/lib/guards';
import { GeneralImageModelTurnError, generalImageModelRefusalCauseForStatus } from '@/lib/automation/generalImage/errors';
import { generalImageNoReplyProblem } from '@/lib/automation/generalImage/engineProblem';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageModelReceipt, type GeneralImageModelRoutingPolicy } from '@/lib/automation/generalImage/types';
import { prepareGeneralImageCollectionSampleModelContract, validateGeneralImageCollectionSampleModelDecision } from './collectionSampleSelectionModelContract';
import type { GeneralImageProviderBackend } from './provider';
import { ImageServiceFailure } from './imageServiceFailure';
import { createAnsweredModelGuard, isAnsweredAsModel } from './answeredModel';
import { matchesProviderRoutingPolicy } from './policyIdentity';
import { generalImageModelInputParts, prepareGeneralImageModelContract, validateGeneralImageModelProposal } from './modelContract';
import {
  boundedGeminiJson, createGeminiRoutingPolicy, geminiModelCostMicros, geminiPlannerPricingReady, parseGeminiProviderUsage, resolveGeminiRoutingPolicy, upperGeminiModelCostMicros,
  type GeminiPlannerRoutingConfiguration,
} from './geminiProviderRouting';

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1/models/';
const MAX_REQUEST_BYTES = 20 * 1024 * 1024;
export interface GeminiGeneralImageProviderOptions extends GeminiPlannerRoutingConfiguration {
  readonly environment: Readonly<{ GEMINI_API_KEY?: string }>;
  readonly workerId: string;
  readonly fetcher?: typeof fetch;
  /**
   * Planner/critic response-schema dialect. 'as-is' sends the shared JSON Schema minus string constraints;
   * 'inline-refs' also inlines every local $ref and drops $defs; 'openapi' (default) drops additionalProperties and turns
   * ["T","null"] type unions into { type: T, nullable: true } and drops count/range bounds (minItems, maxItems, minimum,
   * maximum, exclusive*): with them the planner schema exceeds Gemini's schema-complexity limit (HTTP 400 INVALID_ARGUMENT;
   * flash fails on maxItems alone, argon on any one of them). Host admission enforces the full shared schema in every mode.
   */
  readonly responseSchemaMode?: GeminiResponseSchemaMode;
}
export type GeminiResponseSchemaMode = 'as-is' | 'inline-refs' | 'openapi';
/**
 * Thinking per route. Wave 35b ran repair and expert-critic on gemini-4-argon at HIGH: thoughts filled the 8192-token output on
 * 13 of 15 repair and 5 of 9 expert turns (finishReason MAX_TOKENS, empty answer). Replayed, the same repair requests answered
 * at LOW and the truncated expert reviews at MEDIUM (MEDIUM still truncated every repair).
 */
export const GEMINI_ROUTE_THINKING = Object.freeze({ routine: 'LOW', critic: 'LOW', repair: 'LOW', 'expert-critic': 'MEDIUM' } as const);

/** Provider guidance omits unsupported string constraints; shared host admission still enforces every constraint. */
export function geminiResponseSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(geminiResponseSchema);
  if (!isRecord(value)) return value;
  const result: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (key === 'pattern' || key === 'minLength' || key === 'maxLength') continue;
    if (key === 'properties' || key === '$defs') {
      if (!isRecord(child)) throw new Error('Invalid shared model schema.');
      result[key] = Object.fromEntries(Object.entries(child).map(([name, schema]) => [name, geminiResponseSchema(schema)]));
    } else result[key] = geminiResponseSchema(child);
  }
  return result;
}

const OPENAPI_DROPPED_KEYS = new Set(['additionalProperties', 'minItems', 'maxItems', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum']);

/** Applies a non-default dialect after geminiResponseSchema; bounded depth, local '#/$defs/' references only, no cycles. */
export function geminiResponseSchemaFor(value: unknown, mode: GeminiResponseSchemaMode = 'as-is'): unknown {
  const base = geminiResponseSchema(value);
  if (mode === 'as-is') return base;
  if (mode !== 'inline-refs' && mode !== 'openapi') throw new Error('Invalid Gemini response schema mode.');
  const definitions = isRecord(base) && isRecord(base.$defs) ? base.$defs : {};
  const visit = (node: unknown, depth: number, active: readonly string[]): unknown => {
    if (depth > 64) throw new Error('Shared model schema is too deep.');
    if (Array.isArray(node)) return node.map(item => visit(item, depth + 1, active));
    if (!isRecord(node)) return node;
    if (typeof node.$ref === 'string') {
      const match = /^#\/\$defs\/([A-Za-z0-9_-]+)$/.exec(node.$ref), name = match?.[1];
      if (!name || !isRecord(definitions[name]) || active.includes(name)) throw new Error('Unsupported shared model schema reference.');
      const { $ref: _ref, ...siblings } = node;
      return visit({ ...(definitions[name] as Record<string, unknown>), ...siblings }, depth + 1, [...active, name]);
    }
    const result: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(node)) {
      if (key === '$defs' || (mode === 'openapi' && OPENAPI_DROPPED_KEYS.has(key))) continue;
      if (key === 'properties' && isRecord(child)) result[key] = Object.fromEntries(Object.entries(child).map(([name, schema]) => [name, visit(schema, depth + 1, active)]));
      else result[key] = visit(child, depth + 1, active);
    }
    if (mode === 'openapi' && Array.isArray(result.type)) {
      const types = result.type.filter(type => type !== 'null');
      if (types.length !== 1 || typeof types[0] !== 'string') throw new Error('Unsupported shared model schema type union.');
      const nullable = result.type.includes('null');
      result.type = types[0];
      if (nullable) result.nullable = true;
    }
    return result;
  };
  return visit(base, 0, []);
}

/** An over-limit reply at the price in force; null, which keeps the whole hold, when the model's price ended during the call. */
function usageOverage(value: unknown, model: string) {
  const now = Date.now();
  return geminiPlannerPricingReady({ model }, now) ? collectionRepairUsageOverage(value, 'gemini', (input, output) => geminiModelCostMicros(model, input, output, now)) : null;
}
/** One fixed Gemini recipient serves every planner/critic route; image services remain separately composed. */
export function createGeminiGeneralImageProviderBackend(options: GeminiGeneralImageProviderOptions): GeneralImageProviderBackend {
  const key = options.environment.GEMINI_API_KEY?.trim() ?? '';
  const fetcher = options.fetcher ?? fetch;
  const responseSchemaMode = options.responseSchemaMode ?? 'openapi';
  if (!['as-is', 'inline-refs', 'openapi'].includes(responseSchemaMode)) throw new Error('Invalid Gemini response schema mode.');
  const unavailable = createGeminiRoutingPolicy(options, false);
  let admitted: GeneralImageModelRoutingPolicy | null = null;
  let newerModel = null as string | null;
  const answered = createAnsweredModelGuard();
  const replacedModel = (receipt: GeneralImageModelReceipt | null) => new GeneralImageModelTurnError('provider-refused', receipt, 'the reply named another model', 'model-replaced');
  const refuseReplaced = (model: string) => { if (answered.replaced(model)) throw replacedModel(null); };
  // Concurrent catalog requests can admit a policy while routing awaits its own response.
  const currentPolicy=():GeneralImageModelRoutingPolicy|null=>admitted;
  const routing = async (signal: AbortSignal) => {
    if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
    if (!geminiPlannerPricingReady(options)) throw new GeneralImageModelTurnError('model-provider-unavailable');
    if (admitted) return admitted;
    // Independent catalog requests avoid allowing one task's cancellation to cancel another task.
    const value = await resolveGeminiRoutingPolicy(fetcher, key, signal, options, newer => { newerModel = newer; });
    if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
    const current=currentPolicy();
    if (current && current.policyId !== value.policyId) throw new GeneralImageModelTurnError('routing-policy-changed');
    admitted = value;
    return value;
  };
  return {
    async status(signal) {
      let policy = unavailable, providerReady = false;
      try { if (key) { policy = await routing(signal); providerReady = true; } }
      catch (error) { if (signal.aborted) throw error; }
      if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
      return { version: GENERAL_IMAGE_PROTOCOL, workerId: options.workerId, runtime: 'ready', provider: 'gemini', model: policy.routine.model, modelRouting: policy, providerReady, ...(key ? {} : { engineProblem: { kind: 'key-missing' as const, tool: 'gemini' as const } }), collectionSelection: { version: GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA, ready: providerReady }, imageService: null, ...(providerReady && newerModel ? { newerModels: [newerModel] } : {}) };
    },
    async propose(request, signal, deadlineAt) {
      const active = () => {
        if (signal.aborted || (deadlineAt !== undefined && Date.now() >= deadlineAt)) throw new DOMException('The operation was aborted.', 'AbortError');
        if (!geminiPlannerPricingReady(options)) throw new GeneralImageModelTurnError('model-provider-unavailable');
      };
      active();
      if (!key) throw new GeneralImageModelTurnError('model-provider-unavailable');
      let policy: GeneralImageModelRoutingPolicy;
      try { policy = await routing(signal); }
      catch (error) { if (signal.aborted) throw error; throw new GeneralImageModelTurnError('provider-refused', null, 'model routing could not be read', 'provider-unavailable'); }
      active();
      if (!matchesProviderRoutingPolicy(request, policy.policyId) || (request.role === 'critic' ? !['critic', 'expert-critic'].includes(request.routing.route) : request.role !== 'planner' || !['routine', 'repair'].includes(request.routing.route))) throw new GeneralImageModelTurnError('provider-refused');
      const contract = await runWorkerRaster(signal, () => prepareGeneralImageModelContract(request));
      const parts: Record<string, unknown>[] = generalImageModelInputParts(contract).map(part => {
        if ('text' in part) return { text: part.text };
        const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(part.image);
        if (!match || part.image.length > 8 * 1024 * 1024) throw new GeneralImageModelTurnError('invalid-proposal');
        return { inlineData: { mimeType: match[1], data: match[2] } };
      });
      const selected = policy[request.routing.route];
      refuseReplaced(selected.model);
      const body = {
        contents: [{ role: 'user', parts }], systemInstruction: { parts: [{ text: contract.instructions }] },
        generationConfig: { responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema: geminiResponseSchemaFor(contract.schema, responseSchemaMode) } }, maxOutputTokens: policy.maxOutputTokens, thinkingConfig: { thinkingLevel: GEMINI_ROUTE_THINKING[request.routing.route], includeThoughts: false } },
        serviceTier: 'standard', store: false,
      };
      const serialized = JSON.stringify(body);
      if (Buffer.byteLength(serialized) > MAX_REQUEST_BYTES) throw new GeneralImageModelTurnError('provider-refused', null, 'the request is larger than the request byte limit', 'request-too-large');
      const headers = { 'x-goog-api-key': key, 'Content-Type': 'application/json' };
      // Full policy ceilings cover tokenizer drift and implicit-cache misses without relying on countTokens accuracy.
      const reservedMicros = selected.maxCostMicrosPerCall;
      if (upperGeminiModelCostMicros(selected.model, policy.maxInputTokens, policy.maxOutputTokens) > reservedMicros) throw new GeneralImageModelTurnError('provider-refused', null, 'the routing ceiling cannot cover one call', 'call-over-limit');
      if (!Number.isSafeInteger(request.maxModelCostMicros) || request.maxModelCostMicros < reservedMicros) throw new GeneralImageModelTurnError('provider-refused', null, 'the task allowance cannot cover one call', 'allowance-exhausted');
      const dispatchSignal = (timeout: number) => AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, Math.min(timeout, deadlineAt === undefined ? timeout : deadlineAt - Date.now())))]);
      let count: unknown, countStatus: number | null = null;
      try {
        const response = await fetcher(`${ENDPOINT}${selected.model}:countTokens`, { method: 'POST', headers, body: JSON.stringify({ generateContentRequest: { model: `models/${selected.model}`, ...body } }), redirect: 'error', signal: dispatchSignal(60_000) });
        countStatus = response.status;
        if (!response.ok) { await response.body?.cancel(); throw new Error('Gemini count unavailable.'); }
        count = await boundedGeminiJson(response, 65_536);
      } catch (error) { if (signal.aborted) throw error; throw new GeneralImageModelTurnError('provider-refused', null, `the input token count request failed${countStatus === null ? ' before a response' : ` with HTTP ${String(countStatus)}`}`, countStatus === null || countStatus < 200 || countStatus > 299 ? generalImageModelRefusalCauseForStatus(countStatus) : null, undefined, countStatus === null ? generalImageNoReplyProblem(error, deadlineAt) : null); }
      if (!isRecord(count) || !Number.isSafeInteger(count.totalTokens) || (count.totalTokens as number) < 0 || (count.totalTokens as number) > policy.maxInputTokens) throw new GeneralImageModelTurnError('provider-refused', null, 'the input token count is missing or over the limit', isRecord(count) && Number.isSafeInteger(count.totalTokens) && (count.totalTokens as number) > policy.maxInputTokens ? 'request-too-large' : null);
      active();
      refuseReplaced(selected.model);
      const hold: GeneralImageModelReceipt = { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: policy.policyId, route: request.routing.route, model: selected.model, reservedMicros, usage: null };
      let payload: unknown;
      try {
        const response = await fetcher(`${ENDPOINT}${selected.model}:generateContent`, { method: 'POST', headers, body: serialized, redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, deadlineAt === undefined ? GENERAL_IMAGE_LIMITS.taskTimeoutMs : deadlineAt - Date.now()))]) });
        if (!response.ok) {
          let schemaRejected = false;
          if (response.status === 400) {
            try {
              const failure = await boundedGeminiJson(response, 65_536);
              if (isRecord(failure) && isRecord(failure.error) && typeof failure.error.message === 'string'
                && /response_schema|invalid.*schema|schema.*too.*complex|too many states|nesting depth/i.test(failure.error.message)) {
                schemaRejected = true;
              }
            } catch { /* Closed refusal without raw provider text. */ }
          } else await response.body?.cancel();
          if (schemaRejected) {
            throw new GeneralImageModelTurnError('provider-refused', hold, 'gemini:schema-rejected:400', 'schema-rejected');
          }
          throw new GeneralImageModelTurnError('provider-refused', hold, `the model request failed with HTTP ${String(response.status)}`, generalImageModelRefusalCauseForStatus(response.status));
        }
        payload = await boundedGeminiJson(response);
      } catch (error) {
        if (signal.aborted) throw error;
        if (error instanceof GeneralImageModelTurnError) throw error;
        throw new GeneralImageModelTurnError(error instanceof SyntaxError ? 'invalid-json' : 'provider-refused', hold, null, error instanceof SyntaxError ? null : 'provider-unavailable', undefined, error instanceof SyntaxError ? null : generalImageNoReplyProblem(error, deadlineAt));
      }
      // A reply from another model is remembered before Stop is honoured, so the next call is refused either way.
      const redirected = isRecord(payload) && answered.record(selected.model, payload.modelVersion);
      active();
      if (redirected) throw replacedModel(hold);
      if (!isRecord(payload) || !isAnsweredAsModel(selected.model, payload.modelVersion)) throw new GeneralImageModelTurnError('provider-refused', hold);
      const usage = parseGeminiProviderUsage(payload.usageMetadata, selected.model, policy.maxInputTokens, policy.maxOutputTokens);
      const receipt = { ...hold, usage };
      if (isRecord(payload.promptFeedback) && payload.promptFeedback.blockReason !== undefined && payload.promptFeedback.blockReason !== 'BLOCK_REASON_UNSPECIFIED') throw new GeneralImageModelTurnError('provider-refused', receipt);
      if (!Array.isArray(payload.candidates) || payload.candidates.length !== 1 || !isRecord(payload.candidates[0])) throw new GeneralImageModelTurnError('provider-refused', receipt);
      const candidate = payload.candidates[0];
      if (candidate.finishReason === 'MAX_TOKENS' || candidate.finishReason === 'CONTINUATION' || candidate.continuationToken !== undefined || payload.continuationToken !== undefined) throw new GeneralImageModelTurnError('output-incomplete', receipt);
      if (candidate.finishReason !== 'STOP' || (Array.isArray(candidate.safetyRatings) && candidate.safetyRatings.some(rating => isRecord(rating) && rating.blocked === true)) || candidate.groundingMetadata !== undefined || candidate.urlContextMetadata !== undefined) throw new GeneralImageModelTurnError('provider-refused', receipt);
      if (!isRecord(candidate.content) || candidate.content.role !== 'model' || !Array.isArray(candidate.content.parts) || candidate.content.parts.length === 0 || candidate.content.parts.length > 64) throw new GeneralImageModelTurnError('output-incomplete', receipt);
      const texts: string[] = [];
      for (const part of candidate.content.parts) {
        if (!isRecord(part) || typeof part.text !== 'string' || Object.keys(part).some(name => !['text', 'thought', 'thoughtSignature'].includes(name)) || (part.thought !== undefined && typeof part.thought !== 'boolean')) throw new GeneralImageModelTurnError('provider-refused', receipt);
        if (part.thought !== true) texts.push(part.text);
      }
      if (texts.length === 0) throw new GeneralImageModelTurnError('output-incomplete', receipt);
      let parsed: unknown;
      try { parsed = JSON.parse(texts.join('')) as unknown; } catch { throw new GeneralImageModelTurnError('invalid-json', receipt); }
      try { return { proposal: validateGeneralImageModelProposal(parsed, request), receipt }; }
      catch (error) { if (error instanceof GeneralImageModelTurnError) throw new GeneralImageModelTurnError(error.reason, receipt, error.detail, error.refusalCause, undefined, error.problem); throw error; }
    },
    async selectRepresentative(request, signal, deadlineAt?: number) {
      const active = () => {
        if (signal.aborted || (deadlineAt !== undefined && Date.now() >= deadlineAt)) throw new DOMException('The operation was aborted.', 'AbortError');
        if (!geminiPlannerPricingReady(options)) throw new GeneralImageModelTurnError('model-provider-unavailable');
      };
      active();
      if (!key) throw new GeneralImageModelTurnError('model-provider-unavailable');
      const sample = request.sampleContext !== undefined;
      if (sample && admitted === null) throw new GeneralImageModelTurnError('provider-refused');
      let policy: GeneralImageModelRoutingPolicy;
      try { policy = await routing(signal); }
      catch (error) { if (signal.aborted) throw error; throw new GeneralImageModelTurnError('provider-refused'); }
      active();
      if (request.routingPolicyId !== policy.policyId || request.model !== policy.routine.model || request.modelCeilingMicros !== policy.routine.maxCostMicrosPerCall) throw new GeneralImageModelTurnError('provider-refused');
      const contract = await runWorkerRaster(signal, () => prepareGeneralImageCollectionSampleModelContract(request));
      const parts: Record<string, unknown>[] = [{ text: contract.metadata }];
      for (const preview of [contract.preview]) {
        const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(preview.dataUrl);
        if (!match || preview.dataUrl.length > 8 * 1024 * 1024) throw new GeneralImageModelTurnError('invalid-proposal');
        parts.push({ text: preview.metadata }, { inlineData: { mimeType: match[1], data: match[2] } });
      }
      const selected = policy.routine;
      refuseReplaced(selected.model);
      const body = {
        contents: [{ role: 'user', parts }], systemInstruction: { parts: [{ text: contract.instructions }] },
        generationConfig: { responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema: geminiResponseSchema(contract.schema) } }, maxOutputTokens: policy.maxOutputTokens, thinkingConfig: { thinkingLevel: 'LOW', includeThoughts: false } },
        serviceTier: 'standard', store: false,
      };
      const serialized = JSON.stringify(body);
      if (Buffer.byteLength(serialized) > MAX_REQUEST_BYTES) throw new GeneralImageModelTurnError('provider-refused');
      const headers = { 'x-goog-api-key': key, 'Content-Type': 'application/json' };
      // Full policy ceilings cover tokenizer drift and implicit-cache misses without relying on countTokens accuracy.
      const reservedMicros = selected.maxCostMicrosPerCall;
      if (!Number.isSafeInteger(request.modelCeilingMicros) || request.modelCeilingMicros < reservedMicros || upperGeminiModelCostMicros(selected.model, policy.maxInputTokens, policy.maxOutputTokens) > reservedMicros) throw new GeneralImageModelTurnError('provider-refused');
      const dispatchSignal = (timeout: number) => AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, Math.min(timeout, deadlineAt === undefined ? timeout : deadlineAt - Date.now())))]);
      let count: unknown;
      try {
        const response = await fetcher(`${ENDPOINT}${selected.model}:countTokens`, { method: 'POST', headers, body: JSON.stringify({ generateContentRequest: { model: `models/${selected.model}`, ...body } }), redirect: 'error', signal: dispatchSignal(60_000) });
        if (!response.ok) { await response.body?.cancel(); throw new Error('Gemini count unavailable.'); }
        count = await boundedGeminiJson(response, 65_536);
      } catch (error) { if (signal.aborted) throw error; throw new GeneralImageModelTurnError('provider-refused'); }
      if (!isRecord(count) || !Number.isSafeInteger(count.totalTokens) || (count.totalTokens as number) < 0 || (count.totalTokens as number) > policy.maxInputTokens) throw new GeneralImageModelTurnError('provider-refused');
      active();
      refuseReplaced(selected.model);
      const hold: GeneralImageModelReceipt = { taskId: request.selectionId, intentEpoch: 0, policyId: policy.policyId, route: 'routine', model: selected.model, reservedMicros, usage: null };
      let payload: unknown;
      try {
        const response = await fetcher(`${ENDPOINT}${selected.model}:generateContent`, { method: 'POST', headers, body: serialized, redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, deadlineAt === undefined ? GENERAL_IMAGE_LIMITS.taskTimeoutMs : deadlineAt - Date.now()))]) });
        if (!response.ok) { await response.body?.cancel(); throw new GeneralImageModelTurnError('provider-refused', hold); }
        payload = await boundedGeminiJson(response);
      } catch (error) {
        if (signal.aborted && !sample) throw error;
        if (error instanceof GeneralImageModelTurnError) throw error;
        throw new GeneralImageModelTurnError(error instanceof SyntaxError ? 'invalid-json' : 'provider-refused', hold);
      }
      const redirected = isRecord(payload) && answered.record(selected.model, payload.modelVersion);
      if (!sample) active();
      if (redirected) throw replacedModel(hold);
      if (!isRecord(payload) || !isAnsweredAsModel(selected.model, payload.modelVersion)) throw new GeneralImageModelTurnError('provider-refused', hold);
      const usage = parseGeminiProviderUsage(payload.usageMetadata, selected.model, policy.maxInputTokens, policy.maxOutputTokens)
        ?? (sample ? usageOverage(payload.usageMetadata, selected.model) : null);
      if (usage === null) throw new GeneralImageModelTurnError('provider-refused', hold);
      const receipt = { ...hold, usage };
      if (sample && (signal.aborted || usage.inputTokens > policy.maxInputTokens || usage.outputTokens > policy.maxOutputTokens || usage.estimatedCostMicros > reservedMicros)) throw new GeneralImageModelTurnError('provider-refused', receipt);
      if (isRecord(payload.promptFeedback) && payload.promptFeedback.blockReason !== undefined && payload.promptFeedback.blockReason !== 'BLOCK_REASON_UNSPECIFIED') throw new GeneralImageModelTurnError('provider-refused', receipt);
      if (!Array.isArray(payload.candidates) || payload.candidates.length !== 1 || !isRecord(payload.candidates[0])) throw new GeneralImageModelTurnError('provider-refused', receipt);
      const candidate = payload.candidates[0];
      if (candidate.finishReason === 'MAX_TOKENS' || candidate.finishReason === 'CONTINUATION' || candidate.continuationToken !== undefined || payload.continuationToken !== undefined) throw new GeneralImageModelTurnError('output-incomplete', receipt);
      if (candidate.finishReason !== 'STOP' || (Array.isArray(candidate.safetyRatings) && candidate.safetyRatings.some(rating => isRecord(rating) && rating.blocked === true)) || candidate.groundingMetadata !== undefined || candidate.urlContextMetadata !== undefined) throw new GeneralImageModelTurnError('provider-refused', receipt);
      if (!isRecord(candidate.content) || candidate.content.role !== 'model' || !Array.isArray(candidate.content.parts) || candidate.content.parts.length === 0 || candidate.content.parts.length > 64) throw new GeneralImageModelTurnError('output-incomplete', receipt);
      const texts: string[] = [];
      for (const part of candidate.content.parts) {
        if (!isRecord(part) || typeof part.text !== 'string' || Object.keys(part).some(name => !['text', 'thought', 'thoughtSignature'].includes(name)) || (part.thought !== undefined && typeof part.thought !== 'boolean')) throw new GeneralImageModelTurnError('provider-refused', receipt);
        if (part.thought !== true) texts.push(part.text);
      }
      if (texts.length === 0) throw new GeneralImageModelTurnError('output-incomplete', receipt);
      let parsed: unknown;
      try { parsed = JSON.parse(texts.join('')) as unknown; } catch { return { decision: null, receipt }; }
      active();
      const decision = validateGeneralImageCollectionSampleModelDecision(parsed, request);
      if (sample && decision === null && isRecord(parsed) && parsed.kind === 'uncertain') throw new GeneralImageModelTurnError('provider-refused', receipt);
      return { decision, receipt };
    },
    async proposeCollectionRepair(request, signal, deadlineAt) {
      const active = () => {
        if (signal.aborted || (deadlineAt !== undefined && Date.now() >= deadlineAt)) throw new DOMException('The operation was aborted.', 'AbortError');
        if (!geminiPlannerPricingReady(options)) throw new GeneralImageModelTurnError('model-provider-unavailable');
      };
      active();
      if (!key) throw new GeneralImageModelTurnError('model-provider-unavailable');
      let policy: GeneralImageModelRoutingPolicy;
      try { policy = await routing(signal); }
      catch (error) { if (signal.aborted) throw error; throw new GeneralImageModelTurnError('provider-refused'); }
      active();
      if (request.routingPolicyId !== policy.policyId || request.model !== policy.routine.model || request.modelCeilingMicros !== policy.routine.maxCostMicrosPerCall) throw new GeneralImageModelTurnError('provider-refused');
      const contract = await runWorkerRaster(signal, () => prepareGeneralImageCollectionRepairModelContract(request));
      const parts: Record<string, unknown>[] = [{ text: contract.metadata }];
      for (const preview of contract.previews) {
        const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(preview.dataUrl);
        if (!match || preview.dataUrl.length > 8 * 1024 * 1024) throw new GeneralImageModelTurnError('invalid-proposal');
        parts.push({ text: preview.metadata }, { inlineData: { mimeType: match[1], data: match[2] } });
      }
      const selected = policy.routine;
      refuseReplaced(selected.model);
      const body = {
        contents: [{ role: 'user', parts }], systemInstruction: { parts: [{ text: contract.instructions }] },
        generationConfig: { responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema: geminiResponseSchema(contract.schema) } }, maxOutputTokens: policy.maxOutputTokens, thinkingConfig: { thinkingLevel: 'LOW', includeThoughts: false } },
        serviceTier: 'standard', store: false,
      };
      const serialized = JSON.stringify(body);
      if (Buffer.byteLength(serialized) > MAX_REQUEST_BYTES) throw new GeneralImageModelTurnError('provider-refused');
      const headers = { 'x-goog-api-key': key, 'Content-Type': 'application/json' };
      // Full policy ceilings cover tokenizer drift and implicit-cache misses without relying on countTokens accuracy.
      const reservedMicros = selected.maxCostMicrosPerCall;
      if (!Number.isSafeInteger(request.modelCeilingMicros) || request.modelCeilingMicros < reservedMicros || upperGeminiModelCostMicros(selected.model, policy.maxInputTokens, policy.maxOutputTokens) > reservedMicros) throw new GeneralImageModelTurnError('provider-refused');
      const dispatchSignal = (timeout: number) => AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, Math.min(timeout, deadlineAt === undefined ? timeout : deadlineAt - Date.now())))]);
      let count: unknown;
      try {
        const response = await fetcher(`${ENDPOINT}${selected.model}:countTokens`, { method: 'POST', headers, body: JSON.stringify({ generateContentRequest: { model: `models/${selected.model}`, ...body } }), redirect: 'error', signal: dispatchSignal(60_000) });
        if (!response.ok) { await response.body?.cancel(); throw new Error('Gemini count unavailable.'); }
        count = await boundedGeminiJson(response, 65_536);
      } catch (error) { if (signal.aborted) throw error; throw new GeneralImageModelTurnError('provider-refused'); }
      if (!isRecord(count) || !Number.isSafeInteger(count.totalTokens) || (count.totalTokens as number) < 0 || (count.totalTokens as number) > policy.maxInputTokens) throw new GeneralImageModelTurnError('provider-refused');
      active();
      refuseReplaced(selected.model);
      const hold: GeneralImageModelReceipt = { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: policy.policyId, route: 'routine', model: selected.model, reservedMicros, usage: null };
      let payload: unknown;
      try {
        const response = await fetcher(`${ENDPOINT}${selected.model}:generateContent`, { method: 'POST', headers, body: serialized, redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, deadlineAt === undefined ? GENERAL_IMAGE_LIMITS.taskTimeoutMs : deadlineAt - Date.now()))]) });
        if (!response.ok) { await response.body?.cancel(); throw new GeneralImageModelTurnError('provider-refused', hold); }
        payload = await boundedGeminiJson(response);
      } catch (error) {
        if (error instanceof GeneralImageModelTurnError) throw error;
        throw new GeneralImageModelTurnError(error instanceof SyntaxError ? 'invalid-json' : 'provider-refused', hold);
      }
      if (isRecord(payload) && answered.record(selected.model, payload.modelVersion)) throw replacedModel(hold);
      if (!isRecord(payload) || !isAnsweredAsModel(selected.model, payload.modelVersion)) throw new GeneralImageModelTurnError('provider-refused', hold);
      const usage = parseGeminiProviderUsage(payload.usageMetadata, selected.model, policy.maxInputTokens, policy.maxOutputTokens) ?? usageOverage(payload.usageMetadata, selected.model);
      if (usage === null) throw new GeneralImageModelTurnError('provider-refused', hold);
      const receipt = { ...hold, usage };
      if (signal.aborted || (deadlineAt !== undefined && Date.now() >= deadlineAt)) throw new GeneralImageModelTurnError('provider-refused', receipt);
      if (usage.inputTokens > policy.maxInputTokens || usage.outputTokens > policy.maxOutputTokens || usage.estimatedCostMicros > reservedMicros) throw new GeneralImageModelTurnError('provider-refused', receipt);
      if (isRecord(payload.promptFeedback) && payload.promptFeedback.blockReason !== undefined && payload.promptFeedback.blockReason !== 'BLOCK_REASON_UNSPECIFIED') throw new GeneralImageModelTurnError('provider-refused', receipt);
      if (!Array.isArray(payload.candidates) || payload.candidates.length !== 1 || !isRecord(payload.candidates[0])) throw new GeneralImageModelTurnError('provider-refused', receipt);
      const candidate = payload.candidates[0];
      if (candidate.finishReason === 'MAX_TOKENS' || candidate.finishReason === 'CONTINUATION' || candidate.continuationToken !== undefined || payload.continuationToken !== undefined) throw new GeneralImageModelTurnError('output-incomplete', receipt);
      if (candidate.finishReason !== 'STOP' || (Array.isArray(candidate.safetyRatings) && candidate.safetyRatings.some(rating => isRecord(rating) && rating.blocked === true)) || candidate.groundingMetadata !== undefined || candidate.urlContextMetadata !== undefined) throw new GeneralImageModelTurnError('provider-refused', receipt);
      if (!isRecord(candidate.content) || candidate.content.role !== 'model' || !Array.isArray(candidate.content.parts) || candidate.content.parts.length === 0 || candidate.content.parts.length > 64) throw new GeneralImageModelTurnError('output-incomplete', receipt);
      const texts: string[] = [];
      for (const part of candidate.content.parts) {
        if (!isRecord(part) || typeof part.text !== 'string' || Object.keys(part).some(name => !['text', 'thought', 'thoughtSignature'].includes(name)) || (part.thought !== undefined && typeof part.thought !== 'boolean')) throw new GeneralImageModelTurnError('provider-refused', receipt);
        if (part.thought !== true) texts.push(part.text);
      }
      if (texts.length === 0) throw new GeneralImageModelTurnError('output-incomplete', receipt);
      let parsed: unknown;
      try { parsed = JSON.parse(texts.join('')) as unknown; } catch { return { proposal: null, receipt }; }
      if (signal.aborted || (deadlineAt !== undefined && Date.now() >= deadlineAt)) throw new GeneralImageModelTurnError('provider-refused', receipt);
      return { proposal: validateGeneralImageCollectionRepairModelDecision(parsed, request), receipt };
    },
    async imageEdit() { throw new ImageServiceFailure('auth', 'notSent', 'The optional image service is unavailable.'); },
  };
}
