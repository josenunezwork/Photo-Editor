import { isRecord } from '@/lib/guards';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_LIMITS, type GeneralImageModelReceipt, type GeneralImageModelRoutingPolicy } from '@/lib/automation/generalImage/types';
import type { GeneralImageImageVariantSelectionBackend } from '@/lib/automation/generalImage/imageVariantTypes';
import { parseGeneralImageImageVariantSelectionRequest } from '@/lib/automation/generalImage/imageVariantProtocol';
import { prepareImageVariantSelectionContract, validateImageVariantSelectionChoice, digestImageVariantSelectionRequest } from './imageVariantSelectionModelContract';
import { requestProviderPreflight } from './providerPreflight';
import { parseProviderUsage, upperModelCostMicros } from './providerRouting';
import { collectionRepairUsageOverage } from './collectionRepairModelContract';
import { hasNoOpenAIResponseToolUsage } from './openAIResponseToolUsage';
import { createAnsweredModelGuard, isAnsweredAsModel, type AnsweredModelGuard } from './answeredModel';

const endpoint = 'https://api.openai.com/v1/responses';
/** Reads the whole bounded reply; the request's own signal ends the transfer on Stop, and the caller checks Stop after. */
async function boundedPayload(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Missing selector response.');
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 262144) throw new Error('Selector response exceeds its bound.');
      chunks.push(part.value);
    }
    return JSON.parse(Buffer.concat(chunks, size).toString('utf8')) as unknown;
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}
function selectionText(payload: Record<string, unknown>): string | null {
  if (!Array.isArray(payload.output) || payload.output.length > 128) return null;
  let text = '';
  for (const item of payload.output) {
    if (!isRecord(item)) return null;
    if (item.type === 'reasoning') {
      if (Object.keys(item).some(key=>!['id','type','summary','content','encrypted_content','status'].includes(key)) || item.status!==undefined&&item.status!=='completed' || !Array.isArray(item.summary) || item.summary.some(part=>!isRecord(part)||part.type!=='summary_text'||typeof part.text!=='string'||part.text.length>65536)) return null;
      continue;
    }
    if (item.type !== 'message' || item.role !== 'assistant' || item.status !== 'completed' || !Array.isArray(item.content)) return null;
    for (const part of item.content) {
      if (!isRecord(part) || part.type !== 'output_text' || typeof part.text !== 'string') return null;
      text += part.text;
      if (text.length > 65536) return null;
    }
  }
  return text || null;
}

/** The only paid call selects a random alias; preflight retries never retry selection. */
export function createImageVariantSelectorProvider(options: Readonly<{ key: string; fetcher: typeof fetch; routing: (signal: AbortSignal) => Promise<GeneralImageModelRoutingPolicy>; answered?: AnsweredModelGuard }>): GeneralImageImageVariantSelectionBackend {
  const answered = options.answered ?? createAnsweredModelGuard();
  const replacedModel = (receipt: GeneralImageModelReceipt | null) => new GeneralImageModelTurnError('provider-refused', receipt, 'the reply named another model', 'model-replaced');
  return {
    async selectImageVariant(raw, callerSignal, deadlineAt) {
      const signal = AbortSignal.any([callerSignal, AbortSignal.timeout(Math.max(1, deadlineAt === undefined ? GENERAL_IMAGE_LIMITS.taskTimeoutMs : deadlineAt - Date.now()))]);
      let receipt: GeneralImageModelReceipt | null = null;
      try {
        signal.throwIfAborted();
        const request = parseGeneralImageImageVariantSelectionRequest(raw);
        if (!request || !options.key) throw new Error('Selector input is invalid.');
        const { requestDigest, ...unsigned } = request;
        if (digestImageVariantSelectionRequest(unsigned) !== requestDigest) throw new Error('Selector binding differs.');
        const policy = await options.routing(signal), selected = policy['expert-critic'];
        signal.throwIfAborted();
        if (policy.plannerProvider !== 'openai' || request.routingPolicyId !== policy.policyId || request.maxModelCostMicros !== selected.maxCostMicrosPerCall) throw new Error('Selector policy differs.');
        if (answered.replaced(selected.model)) throw replacedModel(null);
        const contract = prepareImageVariantSelectionContract(request);
        const content = [{ type: 'input_text', text: contract.metadata }, ...contract.previews.flatMap(preview => [{ type: 'input_text', text: preview.metadata }, { type: 'input_image', image_url: preview.dataUrl, detail: 'high' }])];
        const body = { model: selected.model, ...(selected.reasoningEffort ? { reasoning: { effort: selected.reasoningEffort } } : {}), instructions: contract.instructions, input: [{ role: 'user', content }], text: { format: { type: 'json_schema', name: 'general_image_variant_choice', strict: true, schema: contract.schema } }, max_output_tokens: policy.maxOutputTokens, service_tier: 'default', store: false };
        const count = await requestProviderPreflight({ operation: { kind: 'input-token-count', key: options.key, body: JSON.stringify({ model: body.model, instructions: body.instructions, input: body.input, text: body.text }) }, fetcher: options.fetcher, signal, deadlineAt, maximumResponseBytes: 65536 });
        signal.throwIfAborted();
        if (!isRecord(count) || typeof count.input_tokens !== 'number' || !Number.isSafeInteger(count.input_tokens) || count.input_tokens < 1 || count.input_tokens > policy.maxInputTokens || upperModelCostMicros(selected.model, count.input_tokens, policy.maxOutputTokens) > selected.maxCostMicrosPerCall) throw new Error('Selector exceeds its allowance.');
        receipt = { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: policy.policyId, route: 'expert-critic', model: selected.model, reservedMicros: selected.maxCostMicrosPerCall, usage: null };
        const response = await options.fetcher(endpoint, { method: 'POST', redirect: 'error', signal, headers: { Authorization: `Bearer ${options.key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        if (!response.ok) { await response.body?.cancel(); throw new Error('Selector transport refused.'); }
        const payload = await boundedPayload(response);
        const redirected = isRecord(payload) && answered.record(selected.model, payload.model);
        signal.throwIfAborted();
        if (redirected) throw replacedModel(receipt);
        if (!isRecord(payload) || !isAnsweredAsModel(selected.model, payload.model) || payload.service_tier !== 'default') throw new Error('Selector identity differs.');
        const usage = parseProviderUsage(payload.usage, selected.model, count.input_tokens, policy.maxOutputTokens) ?? collectionRepairUsageOverage(payload.usage,'openai',(input,output)=>upperModelCostMicros(selected.model,input,output));
        const completed=typeof payload.id==='string'&&payload.id.length>0&&payload.id.length<=200&&payload.status==='completed'&&payload.error===null&&payload.incomplete_details===null&&Array.isArray(payload.tools)&&payload.tools.length===0&&hasNoOpenAIResponseToolUsage(payload)&&!!usage&&isRecord(payload.usage)&&payload.usage.total_tokens===usage.inputTokens+usage.outputTokens;
        if (completed && usage) receipt = { ...receipt, usage };
        signal.throwIfAborted();
        if (!completed || !usage || usage.inputTokens>count.input_tokens || usage.outputTokens>policy.maxOutputTokens || usage.estimatedCostMicros>selected.maxCostMicrosPerCall) throw new Error('Selector result is incomplete.');
        const text = selectionText(payload);
        let choice: unknown = null;
        if (text !== null) { try { choice = JSON.parse(text) as unknown; } catch { /* Invalid JSON settles this paid call without a choice. */ } }
        return { batchId: request.batchId, selectionId: request.selectionId, requestDigest: request.requestDigest, choice: validateImageVariantSelectionChoice(choice, request), receipt };
      } catch (error) {
        if (error instanceof GeneralImageModelTurnError) throw error;
        throw new GeneralImageModelTurnError('provider-refused', receipt);
      }
    },
  };
}
