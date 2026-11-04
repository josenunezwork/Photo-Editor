import { Buffer } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { createGeminiVariantRanker, geminiVariantRankerCeilingMicros, parseGeminiVariantRanking, rankerEdgeTiles, rankerViewCrop } from './geminiVariantRanker';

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
    await expect(ranker.rank(input, signal, Date.now() + 60_000)).rejects.toMatchObject({ dispatch: 'sent', reason: 'usage-invalid', chargedMicros: 20_000 });
    const inconsistent = harness(answer([1, 2, 3], { usageMetadata: { ...usage, thoughtsTokenCount: undefined } }));
    await expect(inconsistent.ranker.rank(input, signal, Date.now() + 60_000)).rejects.toMatchObject({ dispatch: 'sent', reason: 'usage-invalid', chargedMicros: 20_000 });
    const failed = harness({}, 4000, 429);
    await expect(failed.ranker.rank(input, signal, Date.now() + 60_000)).rejects.toMatchObject({ dispatch: 'sent', reason: 'http-429', chargedMicros: 20_000 });
  });
  it('settles a ranking whose usage omits thinking, as Gemini reports it (w14 truck rank-1)', async () => {
    const truck = { promptTokenCount: 5836, candidatesTokenCount: 54, totalTokenCount: 5890, promptTokensDetails: [{ modality: 'TEXT', tokenCount: 436 }, { modality: 'IMAGE', tokenCount: 5400 }], serviceTier: 'standard' };
    const { ranker } = harness(answer([3, 1, 2], { usageMetadata: truck, responseId: 'r' }), 5836);
    await expect(ranker.rank(input, signal, Date.now() + 60_000)).resolves.toMatchObject({ order: [2, 0, 1], costStatus: 'reported', chargedMicros: Math.ceil(5836 * 0.75 + 54 * 3.75) });
  });
  it('adds native edge tiles for downscaled views and drops them when the count is over bound', async () => {
    const big = { ...input, source: solid(100, 1000, 800), candidates: [solid(110, 1000, 800), solid(120, 1000, 800), solid(130, 1000, 800)] };
    const counts: boolean[] = [];
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      const tiled = String(init?.body).includes('TILE 1');
      if (!String(url).endsWith(':countTokens')) return new Response(JSON.stringify(answer([2, 1, 3])));
      counts.push(tiled);
      return new Response(JSON.stringify({ totalTokens: tiled ? 16_001 : 9000 }));
    });
    const ranker = createGeminiVariantRanker({ apiKey: 'test-key', fetcher });
    await expect(ranker.rank(big, signal, Date.now() + 60_000)).resolves.toMatchObject({ order: [1, 0, 2] });
    expect(counts).toEqual([true, false]);
    const sent = JSON.parse(String(fetcher.mock.calls[2]![1]!.body));
    expect(sent.contents[0].parts.filter((part: Record<string, unknown>) => part.inlineData)).toHaveLength(4);
    const fits = harness(answer([1, 2, 3]), 9000);
    await fits.ranker.rank(big, signal, Date.now() + 60_000);
    const tiled = JSON.parse(String(fits.fetcher.mock.calls[1]![1]!.body));
    const labels = tiled.contents[0].parts.flatMap((part: Record<string, unknown>) => typeof part.text === 'string' && part.text.includes('TILE') ? [part.text] : []);
    expect(labels).toEqual(['SOURCE TILE 1', 'CANDIDATE 1 TILE 1', 'CANDIDATE 2 TILE 1', 'CANDIDATE 3 TILE 1', 'SOURCE TILE 2', 'CANDIDATE 1 TILE 2', 'CANDIDATE 2 TILE 2', 'CANDIDATE 3 TILE 2']);
    expect(tiled.contents[0].parts.filter((part: Record<string, unknown>) => part.inlineData)).toHaveLength(12);
    const over = harness(answer([1, 2, 3]), 16_001);
    await expect(over.ranker.rank(big, signal, Date.now() + 60_000)).rejects.toMatchObject({ reason: 'input-over-bound', dispatch: 'notSent', chargedMicros: 0 });
    expect(over.fetcher).toHaveBeenCalledTimes(2);
  });
  it('places tiles where candidates disagree along the mask edge, clamped and non-overlapping', () => {
    const width = 600, height = 400, pixels = (paint: (x: number, y: number) => number) => {
      const data = Buffer.alloc(width * height * 4, 100); for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.fill(paint(x, y), (y * width + x) * 4, (y * width + x) * 4 + 3);
      return { width, height, rgbaBase64: data.toString('base64') };
    };
    const mask = Buffer.alloc(width * height * 4); for (let y = 100; y < 300; y++) for (let x = 100; x < 500; x++) mask[(y * width + x) * 4 + 3] = 255;
    const maskPixels = { width, height, rgbaBase64: mask.toString('base64') };
    // Disagreement at the mask's right edge and, louder, deep inside the mask where no edge is.
    const candidates = [0, 1, 2].map(index => pixels((x, y) => (x >= 490 && x < 510 && y >= 180 && y < 220) || (x >= 280 && x < 320 && y >= 180 && y < 220) ? 60 + index * 60 : 100));
    const tiles = rankerEdgeTiles(candidates, maskPixels);
    expect(tiles[0]).toMatchObject({ width: 256, height: 256, x: 344 });
    expect(tiles[0]!.y).toBeLessThanOrEqual(180); expect(tiles[0]!.y + 256).toBeGreaterThanOrEqual(220);
    for (const tile of tiles) { expect(tile.x).toBeGreaterThanOrEqual(0); expect(tile.x + tile.width).toBeLessThanOrEqual(width); expect(tile.y + tile.height).toBeLessThanOrEqual(height); }
    if (tiles[1]) expect(tiles[1].x + 256 <= tiles[0]!.x || tiles[1].y + 256 <= tiles[0]!.y || tiles[1].y >= tiles[0]!.y + 256).toBe(true);
    const anywhere = rankerEdgeTiles(candidates, null);
    // Without a mask the larger interior disagreement wins; the edge region is too close for a second disjoint tile.
    expect(anywhere).toHaveLength(1);
    expect(anywhere[0]!.x).toBeLessThanOrEqual(280); expect(anywhere[0]!.x + 256).toBeGreaterThanOrEqual(320);
    expect(rankerEdgeTiles([solid(1, 40, 30), solid(1, 40, 30)], null)).toEqual([]);
    expect(rankerEdgeTiles([solid(1, 40, 30), solid(9, 40, 30)], null)).toEqual([{ x: 0, y: 0, width: 40, height: 30 }]);
  });
  it('validates one-based permutations and crops local edit areas', () => {
    expect(parseGeminiVariantRanking({ ranking: [3, 1, 2], rationale: 'r' }, 3)?.order).toEqual([2, 0, 1]);
    expect(parseGeminiVariantRanking({ ranking: [0, 1], rationale: 'r' }, 2)).toBeNull();
    expect(parseGeminiVariantRanking({ ranking: [2, 1], rationale: 'r', edgeDefects: [true, false] }, 2)?.edgeDefects).toEqual([true, false]);
    expect(parseGeminiVariantRanking({ ranking: [2, 1], rationale: 'r', edgeDefects: [true] }, 2)).toEqual({ order: [1, 0], rationale: 'r' });
    const mask = Buffer.alloc(100 * 100 * 4); for (let y = 10; y < 20; y++) for (let x = 40; x < 50; x++) mask[(y * 100 + x) * 4 + 3] = 255;
    expect(rankerViewCrop(100, 100, { width: 100, height: 100, rgbaBase64: mask.toString('base64') })).toEqual({ x: 35, y: 5, width: 20, height: 20 });
    expect(rankerViewCrop(100, 100, null)).toEqual({ x: 0, y: 0, width: 100, height: 100 });
  });
});
