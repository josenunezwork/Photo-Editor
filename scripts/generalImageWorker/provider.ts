import { runWorkerRaster } from './computePool';
import { createOpenAIImageService, type GeneralImageImageServiceConfiguration } from './openAIImageService';
import { ImageServiceFailure } from './imageServiceFailure';
import { boundedOpenAIJson as boundedJson } from './openAIResponseBody';

export { cropAndRestore, OPENAI_IMAGE_EXECUTION_REVISION, planOpenAIFocusWindow, type GeneralImageImageServiceConfiguration } from './openAIImageService';
import { createImageVariantSelectorProvider } from './imageVariantSelectorProvider';
import type { GeneralImageImageVariantSelectionBackend } from '@/lib/automation/generalImage/imageVariantTypes';
import { requestProviderPreflight } from './providerPreflight';
import { GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA } from '@/lib/automation/generalImage/collection/collectionSelectionTypes';
import { collectionRepairUsageOverage, prepareGeneralImageCollectionRepairModelContract, validateGeneralImageCollectionRepairModelDecision, type GeneralImageCollectionRepairBackend } from './collectionRepairModelContract';
import { prepareGeneralImageCollectionSampleModelContract, validateGeneralImageCollectionSampleModelDecision } from './collectionSampleSelectionModelContract';
import type { GeneralImageCollectionSampleBackend } from '@/lib/automation/generalImage/collection/collectionSampleSelectionTypes';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal, generalImageModelInputParts } from './modelContract';
/**
 * Node-only model and optional image-edit broker for the General Image worker.
 * It translates bounded task data into provider requests; it never publishes a
 * result or gives generated programs a network path.
 */
import { createHash } from 'node:crypto';
import { parseProviderUsage, resolveRoutingPolicy, upperModelCostMicros } from './providerRouting';
import { matchesProviderRoutingPolicy } from './policyIdentity';
import { createAnsweredModelGuard, isAnsweredAsModel } from './answeredModel';

import { isRecord } from '@/lib/guards';
import { GeneralImageModelTurnError, generalImageModelRefusalCauseForStatus } from '@/lib/automation/generalImage/errors';
import { generalImageNoReplyProblem } from '@/lib/automation/generalImage/engineProblem';
import {
  GENERAL_IMAGE_LIMITS,
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageModelRequest,
  type GeneralImagePartialPreviewListener,
  type GeneralImageProposal,
  type GeneralImageModelReceipt,
  type GeneralImageModelRoutingPolicy,
  type GeneralImageModelTurnResult,
  type GeneralImageServiceRequest,
  type GeneralImageServiceResult,
  type GeneralImageWorkerStatus,
} from '@/lib/automation/generalImage/types';

const OPENAI_RESPONSES_ENDPOINT = 'https://api.openai.com/v1/responses';
const MAX_PROVIDER_RESPONSE_BYTES = 512 * 1024;
export interface GeneralImageProviderBackend extends Partial<GeneralImageImageVariantSelectionBackend>, Partial<GeneralImageCollectionSampleBackend>, Partial<GeneralImageCollectionRepairBackend> {
  status(signal: AbortSignal): Promise<GeneralImageWorkerStatus>;
  /** Readies a local model tool before the first request, with nothing about a photo or request; never rejects. */
  warmup?(): Promise<void>;
  propose(request: GeneralImageModelRequest, signal: AbortSignal, deadlineAt?: number): Promise<GeneralImageModelTurnResult>;
  imageEdit(request: GeneralImageServiceRequest, signal: AbortSignal, onPartial?: GeneralImagePartialPreviewListener): Promise<GeneralImageServiceResult>;
  imageEditMany?(request: GeneralImageServiceRequest, count: 3, signal: AbortSignal, onPartial?: GeneralImagePartialPreviewListener): Promise<readonly GeneralImageServiceResult[]>;
  close?(): Promise<void>;
}

export interface GeneralImageProviderEnvironment {
  readonly OPENAI_API_KEY?: string;
}

/** One resend after a 429: wait what the provider states (at most 20 s; 2 s when it states nothing) and only with a minute of the call's time left. */
export const RATE_RETRY_MAX_WAIT_MS = 20_000, RATE_RETRY_DEFAULT_WAIT_MS = 2_000, RATE_RETRY_MIN_REMAINING_MS = 60_000;

/** Off until a runner probe proves the Responses endpoint accepts prompt_cache_key; preflight counts and pricing never see it. */
export const GENERAL_IMAGE_PROMPT_CACHE_KEY_ENABLED = false;
/** One cache-routing key per task, role and route; the lean runner's shared-backend.mjs must produce the same string. */
export function generalImagePromptCacheKey(role: string, route: string, taskId: string): string {
  return `gi-${role}-${route}-${createHash('sha256').update(taskId).digest('hex').slice(0, 16)}`;
}
/** Spread into a dispatched Responses body only, never into the input-token-count body. */
export function generalImagePromptCacheField(role: string, route: string, taskId: string, enabled = GENERAL_IMAGE_PROMPT_CACHE_KEY_ENABLED): { prompt_cache_key?: string } {
  return enabled ? { prompt_cache_key: generalImagePromptCacheKey(role, route, taskId) } : {};
}

export interface GeneralImageProviderOptions {
  readonly environment: GeneralImageProviderEnvironment;
  readonly fetcher?: typeof fetch;
  readonly imageService?: GeneralImageImageServiceConfiguration | null;
  readonly model?: string;
  readonly criticModel?: string;
  readonly reasoningEffort?: import('./providerRouting').GeneralImageRoutingConfiguration['reasoningEffort'];
  readonly workerId: string;
  readonly maxRepairCallsPerTask?: number;
  readonly maxConcurrentModelCalls?: number;
}

function validString(value: unknown, maximum: number, minimum = 0): value is string {
  return typeof value === 'string' && value.length >= minimum && value.length <= maximum;
}

function finiteInteger(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}

function extractOutputText(value: unknown): string | null {
  if (!isRecord(value)) return null;
  if (validString(value.output_text, MAX_PROVIDER_RESPONSE_BYTES, 1)) return value.output_text;
  if (!Array.isArray(value.output)) return null;
  let text = '';
  for (const item of value.output) {
    if (!isRecord(item) || !Array.isArray(item.content)) continue;
    for (const part of item.content) {
      if (!isRecord(part) || part.type !== 'output_text' || !validString(part.text, MAX_PROVIDER_RESPONSE_BYTES, 1)) continue;
      text += part.text;
      if (text.length > MAX_PROVIDER_RESPONSE_BYTES) return null;
    }
  }
  return text || null;
}

function responseFailureReason(value: unknown): 'output-incomplete' | 'provider-refused' | null {
  if (!isRecord(value)) return null;
  if (value.status === 'incomplete') return 'output-incomplete';
  if (value.status !== 'completed') return 'provider-refused';
  if (!Array.isArray(value.output)) return null;
  return value.output.some(item => isRecord(item) && Array.isArray(item.content)
    && item.content.some(part => isRecord(part) && part.type === 'refusal'))
    ? 'provider-refused'
    : null;
}

/** Selection accepts text and inert reasoning only; other Responses output items cannot settle a decision. */
function closedSelectionOutput(value: Record<string, unknown>): boolean {
  if (value.output_text !== undefined && !validString(value.output_text, MAX_PROVIDER_RESPONSE_BYTES, 1)) return false;
  if (value.output === undefined) return value.output_text !== undefined;
  if (!Array.isArray(value.output) || value.output.length > 128) return false;
  let messageText = '';
  for (const item of value.output) {
    if (!isRecord(item)) return false;
    if (item.type === 'reasoning') {
      if (Object.keys(item).some(key => !['id', 'type', 'summary', 'content', 'encrypted_content', 'status'].includes(key))
        || (item.id !== undefined && !validString(item.id, 256, 1))
        || (item.status !== undefined && item.status !== 'completed')
        || !Array.isArray(item.summary) || item.summary.length > 128
        || item.summary.some(part => !isRecord(part) || Object.keys(part).some(key => !['type', 'text'].includes(key)) || part.type !== 'summary_text' || !validString(part.text, MAX_PROVIDER_RESPONSE_BYTES))
        || (item.content !== undefined && (!Array.isArray(item.content) || item.content.length > 128 || item.content.some(part => !isRecord(part) || Object.keys(part).some(key => !['type', 'text'].includes(key)) || part.type !== 'reasoning_text' || !validString(part.text, MAX_PROVIDER_RESPONSE_BYTES))))
        || (item.encrypted_content !== undefined && item.encrypted_content !== null && !validString(item.encrypted_content, MAX_PROVIDER_RESPONSE_BYTES))) return false;
      continue;
    }
    if (item.type !== 'message' || item.role !== 'assistant'
      || Object.keys(item).some(key => !['id', 'type', 'role', 'status', 'content'].includes(key))
      || (item.id !== undefined && !validString(item.id, 256, 1))
      || (item.status !== undefined && item.status !== 'completed')
      || !Array.isArray(item.content) || item.content.length < 1 || item.content.length > 128) return false;
    for (const part of item.content) {
      if (!isRecord(part)) return false;
      if (part.type === 'refusal') {
        if (Object.keys(part).some(key => !['type', 'refusal'].includes(key)) || !validString(part.refusal, MAX_PROVIDER_RESPONSE_BYTES, 1)) return false;
      } else if (part.type !== 'output_text' || !validString(part.text, MAX_PROVIDER_RESPONSE_BYTES, 1)
        || Object.keys(part).some(key => !['type', 'text', 'annotations', 'logprobs'].includes(key))
        || (part.annotations !== undefined && (!Array.isArray(part.annotations) || part.annotations.length !== 0))
        || (part.logprobs !== undefined && (!Array.isArray(part.logprobs) || part.logprobs.length !== 0))) return false;
      if (part.type === 'output_text') messageText += part.text as string;
      if (messageText.length > MAX_PROVIDER_RESPONSE_BYTES) return false;
    }
  }
  return value.output_text === undefined || messageText.length === 0 || value.output_text === messageText;
}

function serviceConfiguration(value: GeneralImageImageServiceConfiguration | null | undefined): GeneralImageImageServiceConfiguration | null {
  if (!value || !finiteInteger(value.maxCostMicrosPerCall, 1, Number.MAX_SAFE_INTEGER)) return null;
  if (value.model !== undefined && !validString(value.model, 128, 1)) return null;
  return value;
}

function apiKey(environment: GeneralImageProviderEnvironment): string {
  return environment.OPENAI_API_KEY?.trim() ?? '';
}

export function createGeneralImageProviderBackend(options: GeneralImageProviderOptions): GeneralImageProviderBackend {
  const key = apiKey(options.environment);
  const imageConfiguration = serviceConfiguration(options.imageService);
  const fetcher = options.fetcher ?? fetch;
  const imageService = imageConfiguration && createOpenAIImageService({ ...imageConfiguration, apiKey: key, fetcher });
  const configuration = { model: options.model, criticModel: options.criticModel, reasoningEffort: options.reasoningEffort, maxRepairCallsPerTask: options.maxRepairCallsPerTask, maxConcurrentModelCalls: options.maxConcurrentModelCalls };
  const unavailableCore = { plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, routine: { model: 'unavailable', maxCostMicrosPerCall: 210_000 }, repair: { model: 'unavailable', maxCostMicrosPerCall: 210_000 }, critic: { model: 'unavailable', maxCostMicrosPerCall: 210_000 }, 'expert-critic': { model: 'unavailable', maxCostMicrosPerCall: 210_000 }, maxRepairCallsPerTask: options.maxRepairCallsPerTask ?? 24, maxConcurrentModelCalls: options.maxConcurrentModelCalls ?? 4, maxInputTokens: 64_000, maxOutputTokens: 8192 };
  const unavailablePolicy: GeneralImageModelRoutingPolicy = Object.freeze({ policyId: createHash('sha256').update(JSON.stringify(unavailableCore)).digest('hex'), ...unavailableCore, routine: Object.freeze(unavailableCore.routine), repair: Object.freeze(unavailableCore.repair), critic: Object.freeze(unavailableCore.critic), 'expert-critic': Object.freeze(unavailableCore['expert-critic']) });
  let resolution: { controller: AbortController; promise: Promise<GeneralImageModelRoutingPolicy>; waiters: number; settled: boolean } | null = null;
  let newerModel = null as string | null;
  // Planner, critic, repair, sample choice and the variant selector share one memory of models that answered as another.
  const answered = createAnsweredModelGuard();
  const replacedModel = (receipt: GeneralImageModelReceipt | null = null) => new GeneralImageModelTurnError('provider-refused', receipt, 'the reply named another model', 'model-replaced');
  const refuseReplaced = (model: string) => { if (answered.replaced(model)) throw replacedModel(); };
  const routing = async (signal: AbortSignal): Promise<GeneralImageModelRoutingPolicy> => {
    if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
    if (!resolution) {
      const controller = new AbortController();
      const state = { controller, promise: Promise.resolve(unavailablePolicy), waiters: 0, settled: false };
      state.promise = resolveRoutingPolicy(fetcher, key, AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]), configuration, newer => { newerModel = newer; }).then(
        value => { state.settled = true; return value; },
        error => { state.settled = true; if (resolution === state) resolution = null; throw error; },
      );
      resolution = state;
    }
    const current = resolution;
    return await new Promise<GeneralImageModelRoutingPolicy>((resolve, reject) => {
      let settled = false;
      current.waiters += 1;
      const finish = () => {
        if (settled) return false;
        settled = true; signal.removeEventListener('abort', abort); current.waiters -= 1;
        if (!current.settled && current.waiters === 0) { current.controller.abort(); if (resolution === current) resolution = null; }
        return true;
      };
      const abort = () => { if (finish()) reject(new DOMException('The operation was aborted.', 'AbortError')); };
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
      void current.promise.then(value => { if (finish()) resolve(value); }, error => { if (finish()) reject(error); });
    });
  };

  return {
    ...(key ? createImageVariantSelectorProvider({ key, fetcher, routing, answered }) : {}),
    async status(signal) {
      if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
      let modelRouting = unavailablePolicy; let providerReady = false;
      if (key) {
        try { modelRouting = await routing(signal); providerReady = true; }
        catch (error) { if (signal.aborted) throw error; }
      }
      return {
        version: GENERAL_IMAGE_PROTOCOL, workerId: options.workerId, runtime: 'ready', provider: 'openai', model: modelRouting.routine.model, modelRouting,
        providerReady,
        ...(key ? {} : { engineProblem: { kind: 'key-missing' as const, tool: 'openai' as const } }),
        collectionSelection: { version: GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA, ready: providerReady },
        imageService: providerReady && imageService ? await imageService.status(signal) : null,
        ...(providerReady && newerModel ? { newerModels: [newerModel] } : {}),
      };
    },
    async propose(request, signal, deadlineAt) {
      const active = () => { if (signal.aborted || (deadlineAt !== undefined && Date.now() >= deadlineAt)) throw new DOMException('The operation was aborted.', 'AbortError'); };
      active();
      if (!key) throw new Error('The configured model provider is unavailable.');
      const contract = await runWorkerRaster(signal, () => prepareGeneralImageModelContract(request));
      // Cache-prefix order (stable metadata, previews, per-turn metadata, per-turn guidance) comes from the contract.
      const content: Array<Record<string, string>> = generalImageModelInputParts(contract).map((part): Record<string, string> => 'text' in part ? { type: 'input_text', text: part.text } : { type: 'input_image', image_url: part.image, detail: part.detail ?? 'high' });
      let modelRouting: GeneralImageModelRoutingPolicy;
      try { modelRouting = await routing(deadlineAt === undefined ? signal : AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, Math.min(60_000, deadlineAt - Date.now())))])); }
      catch (error) { if (signal.aborted) throw error; active(); throw new GeneralImageModelTurnError('provider-refused', null, 'model routing could not be read', 'provider-unavailable'); }
      active();
      if (!matchesProviderRoutingPolicy(request, modelRouting.policyId) || (request.role === 'critic' ? !['critic', 'expert-critic'].includes(request.routing.route) : !['routine', 'repair'].includes(request.routing.route))) throw new GeneralImageModelTurnError('provider-refused', null, 'the request names a different routing policy or route than the worker serves');
      const selected = modelRouting[request.routing.route];
      refuseReplaced(selected.model);
      const body = { model: selected.model, ...(selected.reasoningEffort ? { reasoning: { effort: selected.reasoningEffort } } : {}), instructions: contract.instructions, input: [{ role: 'user', content }], text: { format: { type: 'json_schema', name: 'general_image_proposal', strict: true, schema: contract.schema } }, max_output_tokens: modelRouting.maxOutputTokens, service_tier: 'default', store: false, ...generalImagePromptCacheField(request.role, request.routing.route, request.taskId) };
      const headers = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' };
      let countValue: unknown;
      let countStatus: number | null = null;
      try {
        countValue = await requestProviderPreflight({ operation: { kind: 'input-token-count', key, body: JSON.stringify({ model: body.model, instructions: body.instructions, input: body.input, text: body.text }) }, fetcher, signal, deadlineAt, maximumResponseBytes: 65_536, observe: attempt => { if (attempt.httpStatus !== null) countStatus = attempt.httpStatus; } });
      } catch (error) { if (signal.aborted) throw error; active(); throw new GeneralImageModelTurnError('provider-refused', null, `the input token count request failed${countStatus === null ? ' before a response' : ` with HTTP ${String(countStatus)}`}; the request carried ${String(content.filter(part => part.type === 'input_image').length)} images`, generalImageModelRefusalCauseForStatus(countStatus), undefined, countStatus === null ? generalImageNoReplyProblem(error, deadlineAt) : null); }
      if (!isRecord(countValue) || !finiteInteger(countValue.input_tokens, 0, modelRouting.maxInputTokens)) throw new GeneralImageModelTurnError('provider-refused', null, `the request is ${isRecord(countValue) && typeof countValue.input_tokens === 'number' ? String(countValue.input_tokens) : 'an unknown number of'} input tokens; the limit is ${String(modelRouting.maxInputTokens)}`, isRecord(countValue) && typeof countValue.input_tokens === 'number' && countValue.input_tokens > modelRouting.maxInputTokens ? 'request-too-large' : null);
      const reservedMicros = upperModelCostMicros(selected.model, countValue.input_tokens, modelRouting.maxOutputTokens);
      if (reservedMicros > selected.maxCostMicrosPerCall) throw new GeneralImageModelTurnError('provider-refused', null, `this call would reserve ${String(reservedMicros)} micro-dollars; the per-call limit is ${String(selected.maxCostMicrosPerCall)}`, 'call-over-limit');
      if (reservedMicros > request.maxModelCostMicros) throw new GeneralImageModelTurnError('provider-refused', null, `this call would reserve ${String(reservedMicros)} micro-dollars; the task has ${String(request.maxModelCostMicros)} left`, 'allowance-exhausted');
      active();
      refuseReplaced(selected.model);
      const send = () => fetcher(OPENAI_RESPONSES_ENDPOINT, {
        method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, deadlineAt === undefined ? GENERAL_IMAGE_LIMITS.taskTimeoutMs : deadlineAt - Date.now()))]), redirect: 'error', headers, body: JSON.stringify(body),
      });
      // A failure before any response is an unreachable service; nothing came back to bill against, and the ceiling stays charged.
      const sendOrRefuse = async () => { try { return await send(); } catch (error) { if (signal.aborted) throw error; active(); throw new GeneralImageModelTurnError('provider-refused', null, 'the model request failed before a response', 'provider-unavailable', undefined, generalImageNoReplyProblem(error, deadlineAt)); } };
      let response = await sendOrRefuse();
      // A 429 is a rate refusal: nothing was generated or billed, so one resend after the provider's stated wait is not a paid retry.
      // Every other failure stays single-shot, because it may have run.
      if (response.status === 429) {
        const stated = Number(response.headers.get('retry-after')), waitMs = Number.isFinite(stated) && stated >= 0 ? Math.min(stated * 1000, RATE_RETRY_MAX_WAIT_MS) : RATE_RETRY_DEFAULT_WAIT_MS;
        if (deadlineAt === undefined || Date.now() + waitMs + RATE_RETRY_MIN_REMAINING_MS < deadlineAt) {
          await response.body?.cancel();
          await new Promise<void>((resolve, reject) => { const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, waitMs); const stop = () => { clearTimeout(timer); reject(new DOMException('The operation was aborted.', 'AbortError')); }; signal.addEventListener('abort', stop, { once: true }); });
          active();
          response = await sendOrRefuse();
        }
      }
      if (!response.ok) {
        let schemaRejected = false;
        if (response.status === 400 || response.status === 404) {
          try {
            const failure = await boundedJson(response, 65_536);
            if (isRecord(failure) && isRecord(failure.error)) {
              if (failure.error.code === 'model_not_found') resolution = null;
              if (response.status === 400 && (failure.error.code === 'invalid_json_schema'
                || (typeof failure.error.message === 'string' && /invalid_json_schema|invalid schema for response_format/i.test(failure.error.message)))) {
                schemaRejected = true;
              }
            }
          } catch { /* An uncertain error never triggers another generation. */ }
        } else await response.body?.cancel();
        if (schemaRejected) {
          throw new GeneralImageModelTurnError('provider-refused', null, 'openai:schema-rejected:400', 'schema-rejected');
        }
        throw new GeneralImageModelTurnError('provider-refused', null, `the model request failed with HTTP ${String(response.status)}`, generalImageModelRefusalCauseForStatus(response.status));
      }
      let payload: unknown;
      try { payload = await boundedJson(response); }
      catch (error) {
        if (signal.aborted || error instanceof DOMException) throw error;
        if (error instanceof SyntaxError) throw new GeneralImageModelTurnError('invalid-json');
        throw new GeneralImageModelTurnError('provider-refused');
      }
      // A reply from another model is remembered before Stop is honoured, so the next call is refused either way.
      const redirected = isRecord(payload) && answered.record(selected.model, payload.model);
      if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
      if (redirected) throw replacedModel();
      if (!isRecord(payload) || !isAnsweredAsModel(selected.model, payload.model) || (payload.status !== 'completed' && payload.status !== 'incomplete') || (payload.service_tier !== undefined && payload.service_tier !== 'default')) throw new GeneralImageModelTurnError('provider-refused');
      const usage = parseProviderUsage(payload.usage, selected.model, countValue.input_tokens, modelRouting.maxOutputTokens);
      if (payload.usage !== undefined && usage === null) throw new GeneralImageModelTurnError('provider-refused');
      const receipt: GeneralImageModelReceipt = { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: modelRouting.policyId, route: request.routing.route, model: selected.model, reservedMicros: usage && payload.service_tier === 'default' ? reservedMicros : selected.maxCostMicrosPerCall, usage: payload.service_tier === 'default' ? usage : null };
      const failureReason = responseFailureReason(payload);
      if (failureReason !== null) throw new GeneralImageModelTurnError(failureReason, receipt);
      const outputText = extractOutputText(payload);
      if (outputText === null) throw new GeneralImageModelTurnError('output-incomplete', receipt);
      let parsed: unknown;
      try { parsed = JSON.parse(outputText) as unknown; } catch { throw new GeneralImageModelTurnError('invalid-json', receipt); }
      let proposal: GeneralImageProposal;
      try { proposal = validateGeneralImageModelProposal(parsed, request); }
      catch (error) { if (error instanceof GeneralImageModelTurnError) throw new GeneralImageModelTurnError(error.reason, receipt, error.detail, error.refusalCause, undefined, error.problem); throw error; }
      return { proposal, receipt };
    },
    async selectRepresentative(request, signal) {
      const active = () => { if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError'); };
      active();
      if (!key) throw new GeneralImageModelTurnError('provider-refused');
      const contract = await runWorkerRaster(signal, () => prepareGeneralImageCollectionSampleModelContract(request));
      const sample = request.sampleContext !== undefined;
      if (sample && (!resolution || !resolution.settled)) throw new GeneralImageModelTurnError('provider-refused');
      const policy = await routing(signal);
      active();
      const selected = policy.routine;
      if (request.routingPolicyId !== policy.policyId || request.model !== selected.model || request.modelCeilingMicros !== selected.maxCostMicrosPerCall) throw new GeneralImageModelTurnError('provider-refused');
      refuseReplaced(selected.model);
      const content = [{ type: 'input_text', text: contract.metadata }, { type: 'input_text', text: contract.preview.metadata }, { type: 'input_image', image_url: contract.preview.dataUrl, detail: 'high' }];
      const body = { model: selected.model, ...(selected.reasoningEffort ? { reasoning: { effort: selected.reasoningEffort } } : {}), instructions: contract.instructions, input: [{ role: 'user', content }], text: { format: { type: 'json_schema', name: 'general_image_cohort_selection', strict: true, schema: contract.schema } }, max_output_tokens: policy.maxOutputTokens, service_tier: 'default', store: false, ...generalImagePromptCacheField('cohort-selection', 'routine', request.selectionId) };
      const headers = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' };
      const count = await requestProviderPreflight({ operation: { kind: 'input-token-count', key, body: JSON.stringify({ model: body.model, instructions: body.instructions, input: body.input, text: body.text }) }, fetcher, signal, maximumResponseBytes: 65_536 });
      active();
      if (!isRecord(count) || !finiteInteger(count.input_tokens, 0, policy.maxInputTokens) || upperModelCostMicros(selected.model, count.input_tokens, policy.maxOutputTokens) > selected.maxCostMicrosPerCall) throw new GeneralImageModelTurnError('provider-refused');
      refuseReplaced(selected.model);
      const hold: GeneralImageModelReceipt = { taskId: request.selectionId, intentEpoch: 0, policyId: policy.policyId, route: 'routine', model: selected.model, reservedMicros: selected.maxCostMicrosPerCall, usage: null };
      let payload: unknown;
      try {
        const response = await fetcher(OPENAI_RESPONSES_ENDPOINT, { method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)]), redirect: 'error', headers, body: JSON.stringify(body) });
        if (!sample) active();
        if (!response.ok) { await response.body?.cancel(); throw new GeneralImageModelTurnError('provider-refused', sample ? hold : undefined); }
        payload = await boundedJson(response);
      } catch (error) {
        if (!sample || error instanceof GeneralImageModelTurnError) throw error;
        throw new GeneralImageModelTurnError(error instanceof SyntaxError ? 'invalid-json' : 'provider-refused', hold);
      }
      const redirected = isRecord(payload) && answered.record(selected.model, payload.model);
      if (!sample) active();
      if (redirected) throw replacedModel(sample ? hold : null);
      if (!isRecord(payload) || !isAnsweredAsModel(selected.model, payload.model) || (!sample && payload.status !== 'completed') || payload.service_tier !== 'default') throw new GeneralImageModelTurnError('provider-refused', sample ? hold : undefined);
      const usage = parseProviderUsage(payload.usage, selected.model, count.input_tokens, policy.maxOutputTokens)
        ?? (sample ? collectionRepairUsageOverage(payload.usage, 'openai', (input, output) => upperModelCostMicros(selected.model, input, output)) : null);
      const receipt: GeneralImageModelReceipt = { ...hold, usage };
      if (!usage || (sample && (usage.inputTokens > count.input_tokens || usage.outputTokens > policy.maxOutputTokens || usage.estimatedCostMicros > selected.maxCostMicrosPerCall)) || responseFailureReason(payload) !== null) throw new GeneralImageModelTurnError('provider-refused', sample ? receipt : undefined);
      if (sample && signal.aborted) throw new GeneralImageModelTurnError('provider-refused', receipt);
      if (!closedSelectionOutput(payload)) throw new GeneralImageModelTurnError('provider-refused', receipt);
      const output = extractOutputText(payload);
      if (output === null) throw new GeneralImageModelTurnError('output-incomplete', receipt);
      let parsed: unknown;
      try { parsed = JSON.parse(output) as unknown; } catch { return { decision: null, receipt }; }
      const decision = validateGeneralImageCollectionSampleModelDecision(parsed, request);
      if (sample && decision === null && isRecord(parsed) && parsed.kind === 'uncertain') throw new GeneralImageModelTurnError('provider-refused', receipt);
      active();
      return { decision, receipt };
    },
    async proposeCollectionRepair(request, signal, deadlineAt) {
      const active = () => { if (signal.aborted || (deadlineAt !== undefined && Date.now() >= deadlineAt)) throw new DOMException('The operation was aborted.', 'AbortError'); };
      active();
      if (!key) throw new GeneralImageModelTurnError('provider-refused');
      const contract = await runWorkerRaster(signal, () => prepareGeneralImageCollectionRepairModelContract(request));
      const policy = await routing(AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, Math.min(60_000, deadlineAt - Date.now())))]));
      active();
      const selected = policy.routine;
      if (request.routingPolicyId !== policy.policyId || request.model !== selected.model || request.modelCeilingMicros !== selected.maxCostMicrosPerCall) throw new GeneralImageModelTurnError('provider-refused');
      refuseReplaced(selected.model);
      const content: Array<Record<string, string>> = [{ type: 'input_text', text: contract.metadata }];
      for (const preview of contract.previews) content.push({ type: 'input_text', text: preview.metadata }, { type: 'input_image', image_url: preview.dataUrl, detail: 'high' });
      const body = { model: selected.model, ...(selected.reasoningEffort ? { reasoning: { effort: selected.reasoningEffort } } : {}), instructions: contract.instructions, input: [{ role: 'user', content }], text: { format: { type: 'json_schema', name: 'general_image_collection_repair', strict: true, schema: contract.schema } }, max_output_tokens: policy.maxOutputTokens, service_tier: 'default', store: false, ...generalImagePromptCacheField('collection-repair', 'routine', request.taskId) };
      const headers = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' };
      const count = await requestProviderPreflight({ operation: { kind: 'input-token-count', key, body: JSON.stringify({ model: body.model, instructions: body.instructions, input: body.input, text: body.text }) }, fetcher, signal, deadlineAt, maximumResponseBytes: 65_536 });
      active();
      if (!isRecord(count) || !finiteInteger(count.input_tokens, 0, policy.maxInputTokens) || upperModelCostMicros(selected.model, count.input_tokens, policy.maxOutputTokens) > selected.maxCostMicrosPerCall) throw new GeneralImageModelTurnError('provider-refused');
      refuseReplaced(selected.model);
      const hold: GeneralImageModelReceipt = { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: policy.policyId, route: 'routine', model: selected.model, reservedMicros: selected.maxCostMicrosPerCall, usage: null };
      let payload: unknown;
      try {
        const response = await fetcher(OPENAI_RESPONSES_ENDPOINT, { method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, deadlineAt === undefined ? GENERAL_IMAGE_LIMITS.taskTimeoutMs : deadlineAt - Date.now()))]), redirect: 'error', headers, body: JSON.stringify(body) });
        if (!response.ok) { await response.body?.cancel(); throw new GeneralImageModelTurnError('provider-refused', hold); }
        payload = await boundedJson(response);
      } catch (error) {
        if (error instanceof GeneralImageModelTurnError) throw error;
        throw new GeneralImageModelTurnError(error instanceof SyntaxError ? 'invalid-json' : 'provider-refused', hold);
      }
      if (isRecord(payload) && answered.record(selected.model, payload.model)) throw replacedModel(hold);
      if (!isRecord(payload) || !isAnsweredAsModel(selected.model, payload.model) || payload.service_tier !== 'default') throw new GeneralImageModelTurnError('provider-refused', hold);
      const usage = parseProviderUsage(payload.usage, selected.model, policy.maxInputTokens, policy.maxOutputTokens) ?? collectionRepairUsageOverage(payload.usage, 'openai', (input, output) => upperModelCostMicros(selected.model, input, output));
      const receipt: GeneralImageModelReceipt = { ...hold, usage };
      if (signal.aborted || (deadlineAt !== undefined && Date.now() >= deadlineAt)) throw new GeneralImageModelTurnError('provider-refused', receipt);
      if (!usage || usage.inputTokens > policy.maxInputTokens || usage.outputTokens > policy.maxOutputTokens || usage.estimatedCostMicros > selected.maxCostMicrosPerCall) throw new GeneralImageModelTurnError('provider-refused', receipt);
      const failure = responseFailureReason(payload);
      if (failure !== null) throw new GeneralImageModelTurnError(failure, receipt);
      if (!closedSelectionOutput(payload)) throw new GeneralImageModelTurnError('provider-refused', receipt);
      const output = extractOutputText(payload);
      if (output === null) throw new GeneralImageModelTurnError('output-incomplete', receipt);
      let parsed: unknown;
      try { parsed = JSON.parse(output) as unknown; } catch { return { proposal: null, receipt }; }
      const decision = validateGeneralImageCollectionRepairModelDecision(parsed, request);
      if (signal.aborted || (deadlineAt !== undefined && Date.now() >= deadlineAt)) throw new GeneralImageModelTurnError('provider-refused', receipt);
      return { proposal: decision, receipt };
    },
    async imageEdit(request, signal, onPartial) {
      if (!imageService) throw new ImageServiceFailure('auth', 'notSent', 'The optional image service is unavailable.');
      return imageService.imageEdit(request, signal, onPartial);
    },
    async imageEditMany(request, count, signal, onPartial) {
      if (!imageService?.imageEditMany) throw new ImageServiceFailure('auth', 'notSent', 'The optional image service is unavailable.');
      return imageService.imageEditMany(request, count, signal, onPartial);
    },
  };
}
