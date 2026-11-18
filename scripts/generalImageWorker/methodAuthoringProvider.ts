import { isRecord } from '@/lib/guards';
import { MethodAuthoringBeforePaidDispatch, prepareMethodAuthoringContract, type MethodAuthorTransport, type MethodAuthorUsage } from './methodAuthoring';
import { latestOpenAIModelAlias, OPENAI_MODEL_TOKEN_LIMITS, readOpenAIModelIds } from './providerRouting';
import { boundedGeminiJson } from './geminiProviderRouting';

// OpenAI's default-tier rates in tenths of a microdollar per token.
// https://developers.openai.com/api/docs/models/gpt-6.1-sol
// https://openai.com/index/introducing-gpt-6-2-astra-sol/
const standardSolRates = { input: 20, cached: 1, write: 25, upperInput: 50, output: 100 };
const authorRates: Readonly<Partial<Record<string, typeof standardSolRates>>> = { 'gpt-6.1-sol': standardSolRates, 'gpt-6.2-sol': standardSolRates };
const reserveMicros = 500_000;
const usageCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 10_000_000;

/** A separate Responses route has no image broker, tools, task targets or implicit retry. */
export function createOpenAIMethodAuthor(options: { key: string; fetcher?: typeof fetch }): MethodAuthorTransport {
  const fetcher = options.fetcher ?? fetch;
  let resolved: string | undefined;
  return {
    recipient: 'openai', model: 'Sol-latest', reserveMicros,
    async dispatch(admission, images, signal, onPaidDispatch) {
      let paidDispatch = false;
      try {
        if (!options.key) throw new MethodAuthoringBeforePaidDispatch('Method author provider unavailable.');
        const contract = prepareMethodAuthoringContract(admission, images, 'preflight');
        const model = resolved ?? latestOpenAIModelAlias(await readOpenAIModelIds(fetcher, options.key, signal), 'sol');
        const rates = model ? authorRates[model] : undefined;
        if (!model || !rates) throw new MethodAuthoringBeforePaidDispatch('The latest Sol model has no reviewed authoring price.');
        resolved ??= model;
        const { input: maxInputTokens, output: maxOutputTokens } = OPENAI_MODEL_TOKEN_LIMITS;
        const upperCostMicros = (inputTokens: number) => Math.ceil((inputTokens * rates.upperInput + maxOutputTokens * rates.output) / 10);
        if (upperCostMicros(maxInputTokens) > reserveMicros) throw new MethodAuthoringBeforePaidDispatch('The resolved author model exceeds the reservation.', true);
        const content = [{ type: 'input_text', text: contract.metadata }, ...contract.images.flatMap(image => [
          { type: 'input_text', text: JSON.stringify({ id: image.id, role: image.role, sampleId: image.sampleId, width: image.width, height: image.height, evidence: image.evidence }) },
          { type: 'input_image', image_url: image.dataUrl, detail: 'high' },
        ])];
        const body = { model, instructions: contract.instructions, input: [{ role: 'user', content }], text: { format: { type: 'json_schema', name: 'project_method', strict: true, schema: contract.schema } }, max_output_tokens: maxOutputTokens, service_tier: 'default', store: false };
        const headers = { Authorization: `Bearer ${options.key}`, 'Content-Type': 'application/json' };
        const post = async (endpoint: string, value: unknown, maximum = 512 * 1024) => {
          signal.throwIfAborted();
          // Recheck immediately before each image-bearing send, including token-count preflight.
          prepareMethodAuthoringContract(admission, images, endpoint.endsWith('/input_tokens') ? 'preflight' : 'generation');
          if (endpoint.endsWith('/responses')) {
            await onPaidDispatch?.();
            paidDispatch = true;
          }
          const response = await fetcher(endpoint, { method: 'POST', headers, body: JSON.stringify(value), redirect: 'error', signal });
          if (!response.ok) { await response.body?.cancel(); throw new Error(`Method author request refused (HTTP ${response.status}).`); }
          return boundedGeminiJson(response, maximum);
        };
        const count = await post('https://api.openai.com/v1/responses/input_tokens', { model, instructions: body.instructions, input: body.input, text: body.text }, 65536);
        if (!isRecord(count) || typeof count.input_tokens !== 'number' || !Number.isSafeInteger(count.input_tokens) || count.input_tokens < 0) throw new MethodAuthoringBeforePaidDispatch('Method author token count was unavailable.');
        if (count.input_tokens > maxInputTokens || upperCostMicros(count.input_tokens) > reserveMicros)
          throw new MethodAuthoringBeforePaidDispatch('Method author input exceeds its token or cost limit.', true);
        const raw = await post('https://api.openai.com/v1/responses', body);
        const responseModel = isRecord(raw) && typeof raw.model === 'string'
          && (raw.model === model || raw.model.startsWith(`${model}-`) && /^\d{4}-\d{2}-\d{2}$/.test(raw.model.slice(model.length + 1)))
          ? raw.model : null;
        let actualMicros: number | null = null;
        let exceededTokenLimits = false;
        let usage: MethodAuthorUsage | undefined;
        // Keep observed overages truthful; token limits are an admission bound, not a billing assertion.
        if (isRecord(raw) && responseModel && raw.service_tier === 'default' && isRecord(raw.usage)) {
          const input = raw.usage.input_tokens, output = raw.usage.output_tokens, details = raw.usage.input_tokens_details;
          const cached = isRecord(details) ? details.cached_tokens ?? 0 : 0;
          const written = isRecord(details) ? details.cache_write_tokens ?? 0 : 0;
          if (usageCount(input) && usageCount(output) && (details === undefined || isRecord(details))
            && usageCount(cached) && usageCount(written) && cached + written <= input) {
            usage = { inputTokens: input, outputTokens: output, cachedInputTokens: cached, cacheWriteTokens: written };
            exceededTokenLimits = input > maxInputTokens || output > maxOutputTokens;
            actualMicros = Math.ceil(((input - cached - written) * rates.input + cached * rates.cached + written * rates.write + output * rates.output) / 10);
          }
        }
        let result: unknown = null;
        if (isRecord(raw) && responseModel && raw.status === 'completed') {
          const output = raw.output;
          const closed = output === undefined || Array.isArray(output) && output.every(item => isRecord(item) && (item.type === 'reasoning' || item.type === 'message' && item.role === 'assistant' && Array.isArray(item.content) && item.content.every(p => isRecord(p) && p.type === 'output_text')));
          const outputText = typeof raw.output_text === 'string' ? raw.output_text : Array.isArray(output) ? output.flatMap(item => isRecord(item) && item.type === 'message' && Array.isArray(item.content) ? item.content.flatMap(p => isRecord(p) && p.type === 'output_text' && typeof p.text === 'string' ? [p.text] : []) : []).join('') : '';
          if (closed && outputText.length <= 150000) { try { result = JSON.parse(outputText); } catch { /* The ledger settles reported usage even when the proposal is malformed. */ } }
        }
        return { method: result, actualMicros, model: responseModel ?? model, exceededTokenLimits, ...(usage ? { usage } : {}) };
      } catch (error) {
        if (paidDispatch || error instanceof MethodAuthoringBeforePaidDispatch) throw error;
        throw new MethodAuthoringBeforePaidDispatch(error instanceof Error ? error.message : 'Method author could not start.');
      }
    },
  };
}
