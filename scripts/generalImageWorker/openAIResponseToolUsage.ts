/** Closed no-tool billing evidence for Node Responses transports; raw provider envelopes remain unchanged. */
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { isRecord } from '@/lib/guards';

/** Only an absent field or the recognized zero image-generation/web-search counters rule out tool charges. */
export function hasNoOpenAIResponseToolUsage(response: unknown): boolean {
  try {
    if (!isRecord(response)) return false;
    const prototype = Object.getPrototypeOf(response);
    if (prototype !== Object.prototype && prototype !== null) return false;
    const field = Object.getOwnPropertyDescriptor(response, 'tool_usage');
    if (!field) return !('tool_usage' in response);
    if (!field.enumerable || !Object.hasOwn(field, 'value')) return false;
    const tools = readExactDataRecord(field.value, { required: ['image_gen', 'web_search'] });
    if (!tools) return false;
    const image = readExactDataRecord(tools.image_gen, { required: ['input_tokens', 'input_tokens_details', 'output_tokens', 'output_tokens_details', 'total_tokens'] });
    const web = readExactDataRecord(tools.web_search, { required: ['num_requests'] });
    if (!image || !web) return false;
    const input = readExactDataRecord(image.input_tokens_details, { required: ['image_tokens', 'text_tokens'] });
    const output = readExactDataRecord(image.output_tokens_details, { required: ['image_tokens', 'text_tokens'] });
    if (!input || !output) return false;
    return [image.input_tokens, image.output_tokens, image.total_tokens, input.image_tokens, input.text_tokens, output.image_tokens, output.text_tokens, web.num_requests].every(value => Object.is(value, 0));
  } catch { return false; }
}
