// rec-webmodel: the web Ask-a-model route sends through the person's own stored browser key, by the existing
// browser responder, and only when called (the recorded compile calls it after the person's Send).
import { afterEach, expect, it, vi } from 'vitest';

const state = { available: true, keys: { openai: 'test-key' } as Record<string, string | null>, stored: ['openai'] as string[] };
vi.mock('./agentBrowserProviderTurn', async (original) => ({
  ...(await original<object>()),
  agentBrowserProviderTurnAvailable: () => state.available,
}));
vi.mock('@/lib/library/providerKeyStore', () => ({
  getProviderKey: async (provider: string) => state.keys[provider] ?? null,
  listStoredProviders: async () => [...state.stored],
}));

import { recordedWebAiV1, recordedWebSourcesV1, RECORDED_WEB_SOURCE_PREFIX_V1 } from './recordedBrowserProviderTurn';

afterEach(() => { state.available = true; state.keys = { openai: 'test-key' }; state.stored = ['openai']; });

function okResponse(text: string): Response {
  return new Response(JSON.stringify({
    id: 'r', object: 'response', status: 'completed',
    output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }],
  }), { status: 200, headers: { 'content-type': 'application/json' } });
}

it('lists one web source per stored key, none without the capability', async () => {
  const sources = await recordedWebSourcesV1();
  expect(sources.map((source) => source.id)).toEqual([RECORDED_WEB_SOURCE_PREFIX_V1 + 'openai']);
  expect(sources[0]!.billing).toBe('own-account');
  expect(sources[0]!.label).toMatch(/your own key/u);
  state.available = false;
  expect(await recordedWebSourcesV1()).toEqual([]);
});

it('sends the exact prompt text once and returns the reply text; no picture unless given', async () => {
  const bodies: string[] = [];
  const fetcher = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => { bodies.push(String(init?.body)); return okResponse('{"answers":[]}'); });
  const ai = recordedWebAiV1({ fetcher: fetcher as unknown as typeof fetch });
  const reply = await ai.run({ runId: 'a'.repeat(32), id: RECORDED_WEB_SOURCE_PREFIX_V1 + 'openai', prompt: 'EXACT PROMPT', timeoutMs: 5000 });
  expect(reply).toEqual({ ok: true, value: { text: '{"answers":[]}' } });
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(bodies[0]).toContain('EXACT PROMPT');
  expect(bodies[0]).not.toContain('input_image');
  expect(bodies[0]).not.toContain('test-key');
});

it('attaches the one picture as a JPEG data URL only when passed', async () => {
  const bodies: string[] = [];
  const fetcher = async (_url: RequestInfo | URL, init?: RequestInit) => { bodies.push(String(init?.body)); return okResponse('{}'); };
  const ai = recordedWebAiV1({ fetcher: fetcher as typeof fetch });
  await ai.run({ runId: 'b'.repeat(32), id: RECORDED_WEB_SOURCE_PREFIX_V1 + 'openai', prompt: 'p', timeoutMs: 5000, images: [new Uint8Array([0xff, 0xd8, 1])] });
  expect(bodies[0]).toContain('data:image/jpeg;base64,');
});

it('fails closed without a key, for an unknown source, or without the capability: nothing is fetched', async () => {
  const fetcher = vi.fn(async () => okResponse('{}'));
  const ai = recordedWebAiV1({ fetcher: fetcher as unknown as typeof fetch });
  state.keys = { openai: null };
  expect((await ai.run({ runId: 'c'.repeat(32), id: RECORDED_WEB_SOURCE_PREFIX_V1 + 'openai', prompt: 'p', timeoutMs: 5000 })).ok).toBe(false);
  state.keys = { openai: 'k' };
  expect((await ai.run({ runId: 'c'.repeat(32), id: 'claude', prompt: 'p', timeoutMs: 5000 })).ok).toBe(false);
  state.available = false;
  expect((await ai.run({ runId: 'c'.repeat(32), id: RECORDED_WEB_SOURCE_PREFIX_V1 + 'openai', prompt: 'p', timeoutMs: 5000 })).ok).toBe(false);
  expect(fetcher).not.toHaveBeenCalled();
});

it('cancel stops a turn in flight', async () => {
  const fetcher = (_url: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  });
  const ai = recordedWebAiV1({ fetcher: fetcher as typeof fetch });
  const runId = 'd'.repeat(32);
  const pending = ai.run({ runId, id: RECORDED_WEB_SOURCE_PREFIX_V1 + 'openai', prompt: 'p', timeoutMs: 5000 });
  await new Promise((resolve) => setTimeout(resolve, 0));
  await ai.cancel({ runId });
  expect(await pending).toEqual({ ok: false, code: 'cancelled' });
});
