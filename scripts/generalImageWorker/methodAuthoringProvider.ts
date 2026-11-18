import { isRecord } from '@/lib/guards';
import { MethodAuthoringBeforePaidDispatch, prepareMethodAuthoringContract, type MethodAuthorTransport } from './methodAuthoring';
import { resolveRoutingPolicy, upperModelCostMicros } from './providerRouting';
import { boundedGeminiJson } from './geminiProviderRouting';

/** A separate Responses route has no image broker, tools, task targets or implicit retry. */
export function createOpenAIMethodAuthor(options: { key: string; fetcher?: typeof fetch }): MethodAuthorTransport {
  const fetcher = options.fetcher ?? fetch;
  let resolved: Awaited<ReturnType<typeof resolveRoutingPolicy>> | undefined;
  return {
    recipient: 'openai', model: 'Sol-latest', reserveMicros: 500000,
    async dispatch(admission, images, signal, onPaidDispatch) {
      let paidDispatch = false;
      try {
        if (!options.key) throw new MethodAuthoringBeforePaidDispatch('Method author provider unavailable.');
        const contract = prepareMethodAuthoringContract(admission, images, 'preflight');
        const policy = resolved ?? await resolveRoutingPolicy(fetcher, options.key, signal);
        resolved ??= policy;
        const model = policy.repair.model;
        if (upperModelCostMicros(model, policy.maxInputTokens, policy.maxOutputTokens) > 500000) throw new MethodAuthoringBeforePaidDispatch('The resolved author model exceeds the reservation.', true);
        const content = [{ type: 'input_text', text: contract.metadata }, ...contract.images.flatMap(image => [
          { type: 'input_text', text: JSON.stringify({ id: image.id, role: image.role, sampleId: image.sampleId, width: image.width, height: image.height, evidence: image.evidence }) },
          { type: 'input_image', image_url: image.dataUrl, detail: 'high' },
        ])];
        const body = { model, instructions: contract.instructions, input: [{ role: 'user', content }], text: { format: { type: 'json_schema', name: 'project_method', strict: true, schema: contract.schema } }, max_output_tokens: policy.maxOutputTokens, service_tier: 'default', store: false };
        const headers = { Authorization: `Bearer ${options.key}`, 'Content-Type': 'application/json' };
        const post = async (endpoint: string, value: unknown, maximum = 512 * 1024) => {
          signal.throwIfAborted();
          // Recheck immediately before each image-bearing send, including token-count preflight.
          prepareMethodAuthoringContract(admission, images, endpoint.endsWith('/input_tokens') ? 'preflight' : 'generation');
          if (endpoint.endsWith('/responses')) {
            onPaidDispatch?.();
            paidDispatch = true;
          }
          const response = await fetcher(endpoint, { method: 'POST', headers, body: JSON.stringify(value), redirect: 'error', signal });
          if (!response.ok) { await response.body?.cancel(); throw new Error(`Method author request refused (HTTP ${response.status}).`); }
          return boundedGeminiJson(response, maximum);
        };
        const count = await post('https://api.openai.com/v1/responses/input_tokens', { model, instructions: body.instructions, input: body.input, text: body.text }, 65536);
        if (!isRecord(count) || typeof count.input_tokens !== 'number' || !Number.isSafeInteger(count.input_tokens) || count.input_tokens < 0) throw new MethodAuthoringBeforePaidDispatch('Method author token count was unavailable.');
        if (count.input_tokens > policy.maxInputTokens || upperModelCostMicros(model, count.input_tokens, policy.maxOutputTokens) > 500000)
          throw new MethodAuthoringBeforePaidDispatch('Method author input exceeds its token or cost limit.', true);
        const raw = await post('https://api.openai.com/v1/responses', body);
        let actualMicros: number | null = null;
        let exceededTokenLimits = false;
        let usage: { inputTokens: number; outputTokens: number } | undefined;
        // Keep observed overages truthful; token limits are an admission bound, not a billing assertion.
        if (isRecord(raw) && raw.model === model && raw.service_tier === 'default' && isRecord(raw.usage)) {
          const input = raw.usage.input_tokens, output = raw.usage.output_tokens;
          if (Number.isSafeInteger(input) && Number.isSafeInteger(output) && (input as number) >= 0 && (output as number) >= 0 && (input as number) <= 10000000 && (output as number) <= 10000000) {
            usage = { inputTokens: input as number, outputTokens: output as number };
            exceededTokenLimits = (input as number) > policy.maxInputTokens || (output as number) > policy.maxOutputTokens;
            actualMicros = (input as number) * upperModelCostMicros(model, 1, 0) + (output as number) * upperModelCostMicros(model, 0, 1);
          }
        }
        let result: unknown = null;
        if (isRecord(raw) && raw.model === model && raw.status === 'completed') {
          const output = raw.output;
          const closed = output === undefined || Array.isArray(output) && output.every(item => isRecord(item) && (item.type === 'reasoning' || item.type === 'message' && item.role === 'assistant' && Array.isArray(item.content) && item.content.every(p => isRecord(p) && p.type === 'output_text')));
          const outputText = typeof raw.output_text === 'string' ? raw.output_text : Array.isArray(output) ? output.flatMap(item => isRecord(item) && item.type === 'message' && Array.isArray(item.content) ? item.content.flatMap(p => isRecord(p) && p.type === 'output_text' && typeof p.text === 'string' ? [p.text] : []) : []).join('') : '';
          if (closed && outputText.length <= 150000) { try { result = JSON.parse(outputText); } catch { /* The ledger settles reported usage even when the proposal is malformed. */ } }
        }
        return { method: result, actualMicros, model, exceededTokenLimits, ...(usage ? { usage } : {}) };
      } catch (error) {
        if (paidDispatch || error instanceof MethodAuthoringBeforePaidDispatch) throw error;
        throw new MethodAuthoringBeforePaidDispatch(error instanceof Error ? error.message : 'Method author could not start.');
      }
    },
  };
}
