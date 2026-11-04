import { Buffer } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { createGeminiVariantRanker, geminiVariantRankerCeilingMicros, parseGeminiVariantRanking, rankerViewCrop } from './geminiVariantRanker';

const solid = (value: number, width = 8, height = 8): GeneralImagePixels => ({ width, height, rgbaBase64: Buffer.alloc(width * height * 4, value).toString('base64') });
const input = { prompt: 'Add a soft contact shadow under the vase.', source: solid(100), mask: null, candidates: [solid(110), solid(120), solid(130)] };
const usage = { serviceTier: 'standard', promptTokenCount: 4000, candidatesTokenCount: 40, thoughtsTokenCount: 200, totalTokenCount: 4240 };
const answer = (ranking: unknown, patch: Record<string, unknown> = {}) => ({ modelVersion: 'gemini-3.8-flash', candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: JSON.stringify({ ranking, rationale: 'Candidate 2 has the most natural shadow.' }) }] } }], usageMetadata: usage, ...patch });
function harness(payload: unknown, tokens = 4000, status = 200) {
  const fetcher = vi.fn<typeof fetch>(async url => String(url).endsWith(':countTokens') ? new Response(JSON.stringify({ totalTokens: tokens })) : new Response(JSON.stringify(payload), { status }));
  return { ranker: createGeminiVariantRanker({ apiKey: 'test-key', fetcher }), fetcher };
}
const signal = new AbortController().signal;

describe('Gemini variant ranker', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-04T12:00:00Z')); });
  afterEach(() => vi.useRealTimers());
  it('reserves a small flash ceiling', () => {
    expect(geminiVariantRankerCeilingMicros()).toBe(20_000);
  });
  it('ranks with one bounded generateContent call and settles to reported usage', async () => {
    const { ranker, fetcher } = harness(answer([2, 3, 1]));
    const result = await ranker.rank(input, signal, Date.now() + 60_000);
    expect(result).toMatchObject({ order: [1, 2, 0], costStatus: 'reported', chargedMicros: Math.ceil(4000 * 0.75 + 240 * 3.75) });
    expect(fetcher).toHaveBeenCalledTimes(2);
    const body = JSON.parse(String(fetcher.mock.calls[1]![1]!.body));
    expect(fetcher.mock.calls[1]![0]).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent');
    expect(body.store).toBe(false); expect(body.tools).toBeUndefined();
    expect(body.contents[0].parts.filter((part: Record<string, unknown>) => part.inlineData)).toHaveLength(4);
    expect(body.generationConfig.maxOutputTokens).toBe(2048);
  });
  it('refuses before the paid call when the counted input exceeds its bound', async () => {
    const { ranker, fetcher } = harness(answer([1, 2, 3]), 16_001);
    await expect(ranker.rank(input, signal, Date.now() + 60_000)).rejects.toMatchObject({ dispatch: 'notSent', chargedMicros: 0 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('reports the billed charge on an unusable ranking and never retries', async () => {
    const { ranker, fetcher } = harness(answer([1, 1, 2]));
    await expect(ranker.rank(input, signal, Date.now() + 60_000)).rejects.toMatchObject({ dispatch: 'sent', reason: 'invalid-ranking', chargedMicros: 3900 });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('keeps the full ceiling when billing is unknown', async () => {
    const { ranker } = harness(answer([1, 2, 3], { usageMetadata: undefined }));
    await expect(ranker.rank(input, signal, Date.now() + 60_000)).rejects.toMatchObject({ dispatch: 'sent', chargedMicros: 20_000 });
    const failed = harness({}, 4000, 429);
    await expect(failed.ranker.rank(input, signal, Date.now() + 60_000)).rejects.toMatchObject({ dispatch: 'sent', reason: 'http-429', chargedMicros: 20_000 });
  });
  it('validates one-based permutations and crops local edit areas', () => {
    expect(parseGeminiVariantRanking({ ranking: [3, 1, 2], rationale: 'r' }, 3)?.order).toEqual([2, 0, 1]);
    expect(parseGeminiVariantRanking({ ranking: [0, 1], rationale: 'r' }, 2)).toBeNull();
    const mask = Buffer.alloc(100 * 100 * 4); for (let y = 10; y < 20; y++) for (let x = 40; x < 50; x++) mask[(y * 100 + x) * 4 + 3] = 255;
    expect(rankerViewCrop(100, 100, { width: 100, height: 100, rgbaBase64: mask.toString('base64') })).toEqual({ x: 35, y: 5, width: 20, height: 20 });
    expect(rankerViewCrop(100, 100, null)).toEqual({ x: 0, y: 0, width: 100, height: 100 });
  });
});
