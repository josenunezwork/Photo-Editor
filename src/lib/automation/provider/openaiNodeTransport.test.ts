import { describe, expect, it, vi } from 'vitest';

import { openAiNodeResponder } from './openaiNodeTransport';

const minimalRequest = {
  input: [],
  instructions: '',
  max_output_tokens: 100,
  model: 'gpt-test',
  parallel_tool_calls: false as const,
  store: false as const,
  tool_choice: 'auto' as const,
  tools: [],
};

describe('OpenAI Node transport', () => {
  it('sends a provider-neutral request with Node-only authorization', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ id: 'resp_node' })));
    const responder = openAiNodeResponder({ apiKey: 'sk-node-test', fetcher });

    await expect(responder(minimalRequest)).resolves.toEqual({ id: 'resp_node' });
    expect(fetcher).toHaveBeenCalledWith('https://api.openai.com/v1/responses', expect.objectContaining({
      body: JSON.stringify(minimalRequest),
      headers: {
        Authorization: 'Bearer sk-node-test',
        'Content-Type': 'application/json',
      },
      method: 'POST',
    }));
  });

  it('redacts provider response secrets while retaining actionable status', async () => {
    const responder = openAiNodeResponder({
      apiKey: 'sk-node-test',
      fetcher: async () => new Response('Provider rejected sk-live-secret-1234567890', {
        status: 401,
        statusText: 'Unauthorized',
      }),
    });

    await expect(responder(minimalRequest))
      .rejects.toThrow('OpenAI request failed: 401 Unauthorized\nProvider rejected sk-...redacted');
  });
});
