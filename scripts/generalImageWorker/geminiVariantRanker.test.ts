import { Buffer } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { createGeminiVariantRanker, geminiVariantRankerCeilingMicros, parseGeminiVariantRanking, rankerChangeTiles, rankerEdgeTiles, rankerPreviewPng, rankerViewCrop } from './geminiVariantRanker';

const solid = (value: number, width = 8, height = 8): GeneralImagePixels => ({ width, height, rgbaBase64: Buffer.alloc(width * height * 4, value).toString('base64') });
const input = { prompt: 'Add a soft contact shadow under the vase.', source: solid(100), mask: null, candidates: [solid(110), solid(120), solid(130)] };
const usage = { serviceTier: 'standard', promptTokenCount: 4000, candidatesTokenCount: 40, thoughtsTokenCount: 200, totalTokenCount: 4240 };
const answer = (ranking: unknown, patch: Record<string, unknown> = {}) => ({ modelVersion: 'gemini-4-carbon', candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: JSON.stringify({ ranking, rationale: 'Candidate 2 has the most natural shadow.' }) }] } }], usageMetadata: usage, ...patch });
function harness(payload: unknown, tokens = 4000, status = 200) {
  const fetcher = vi.fn<typeof fetch>(async url => String(url).endsWith(':countTokens') ? new Response(JSON.stringify({ totalTokens: tokens })) : new Response(JSON.stringify(payload), { status }));
  return { ranker: createGeminiVariantRanker({ apiKey: 'test-key', fetcher }), fetcher };
}
const signal = new AbortController().signal;

describe('Gemini variant ranker', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-04T12:00:00Z')); });
  afterEach(() => vi.useRealTimers());
  it('reserves a bounded ceiling on the newest Gemini model', () => {
    expect(geminiVariantRankerCeilingMicros()).toBe(105_000);
  });
  it('ranks with one bounded generateContent call and settles to reported usage', async () => {
    const { ranker, fetcher } = harness(answer([2, 3, 1]));
    const result = await ranker.rank(input, signal, Date.now() + 60_000);
    expect(result).toMatchObject({ order: [1, 2, 0], costStatus: 'reported', chargedMicros: Math.ceil(4000 * 4 + 240 * 20) });
    expect(fetcher).toHaveBeenCalledTimes(2);
    const body = JSON.parse(String(fetcher.mock.calls[1]![1]!.body));
    expect(fetcher.mock.calls[1]![0]).toBe('https://generativelanguage.googleapis.com/v1/models/gemini-4-carbon:generateContent');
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
    await expect(ranker.rank(input, signal, Date.now() + 60_000)).rejects.toMatchObject({ dispatch: 'sent', reason: 'invalid-ranking', chargedMicros: 20_800 });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('keeps the full ceiling when billing is unknown', async () => {
    const { ranker } = harness(answer([1, 2, 3], { usageMetadata: undefined }));
    await expect(ranker.rank(input, signal, Date.now() + 60_000)).rejects.toMatchObject({ dispatch: 'sent', reason: 'usage-invalid', chargedMicros: 105_000 });
    const inconsistent = harness(answer([1, 2, 3], { usageMetadata: { ...usage, thoughtsTokenCount: undefined } }));
    await expect(inconsistent.ranker.rank(input, signal, Date.now() + 60_000)).rejects.toMatchObject({ dispatch: 'sent', reason: 'usage-invalid', chargedMicros: 105_000 });
    const failed = harness({}, 4000, 429);
    await expect(failed.ranker.rank(input, signal, Date.now() + 60_000)).rejects.toMatchObject({ dispatch: 'sent', reason: 'http-429', chargedMicros: 105_000 });
  });
  it('settles a ranking whose usage omits thinking, as Gemini reports it (w14 truck rank-1)', async () => {
    const truck = { promptTokenCount: 5836, candidatesTokenCount: 54, totalTokenCount: 5890, promptTokensDetails: [{ modality: 'TEXT', tokenCount: 436 }, { modality: 'IMAGE', tokenCount: 5400 }], serviceTier: 'standard' };
    const { ranker } = harness(answer([3, 1, 2], { usageMetadata: truck, responseId: 'r' }), 5836);
    await expect(ranker.rank(input, signal, Date.now() + 60_000)).resolves.toMatchObject({ order: [2, 0, 1], costStatus: 'reported', chargedMicros: Math.ceil(5836 * 4 + 54 * 20) });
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
  it('treats candidate order as arbitrary: a permuted slate gets the same images under new numbers and maps the ranking back', async () => {
    // A position-free fake model: it reads which image sits under each CANDIDATE label and always prefers 130, then 110, then 120.
    const preference = [130, 110, 120];
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (String(url).endsWith(':countTokens')) return new Response(JSON.stringify({ totalTokens: 4000 }));
      const parts = JSON.parse(String(init?.body)).contents[0].parts as Record<string, unknown>[];
      const shown = parts.flatMap((part, index) => typeof part.text === 'string' && /^CANDIDATE \d+$/.test(part.text) ? [parts[index + 1]!.inlineData as { data: string }] : []);
      const values = shown.map(image => preference.find(value => image.data === rankerPreviewPng(solid(value), { x: 0, y: 0, width: 8, height: 8 }))!);
      return new Response(JSON.stringify(answer(preference.map(value => values.indexOf(value) + 1))));
    });
    const ranker = createGeminiVariantRanker({ apiKey: 'test-key', fetcher });
    const picks: number[][] = [], texts: string[] = [];
    for (const order of [[0, 1, 2], [2, 0, 1], [1, 2, 0]]) {
      const candidates = order.map(index => input.candidates[index]!);
      const result = await ranker.rank({ ...input, candidates }, signal, Date.now() + 60_000);
      picks.push(result.order.map(index => Buffer.from(candidates[index]!.rgbaBase64, 'base64')[0]!));
      const body = JSON.parse(String(fetcher.mock.calls.at(-1)![1]!.body));
      texts.push(JSON.stringify([body.systemInstruction ?? null, body.contents[0].parts.filter((part: Record<string, unknown>) => typeof part.text === 'string')]));
    }
    expect(picks).toEqual([preference, preference, preference]);
    expect(new Set(texts).size).toBe(1);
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
  it('keeps appliedRequestedChange when it has one boolean per candidate and tolerates its absence', () => {
    expect(parseGeminiVariantRanking({ ranking: [2, 1], rationale: 'r', appliedRequestedChange: [false, true] }, 2)).toEqual({ order: [1, 0], rationale: 'r', appliedRequestedChange: [false, true] });
    expect(parseGeminiVariantRanking({ ranking: [2, 1], rationale: 'r' }, 2)).toEqual({ order: [1, 0], rationale: 'r' });
    expect(parseGeminiVariantRanking({ ranking: [2, 1], rationale: 'r', appliedRequestedChange: [true] }, 2)).toEqual({ order: [1, 0], rationale: 'r' });
    expect(parseGeminiVariantRanking({ ranking: [2, 1], rationale: 'r', appliedRequestedChange: [true, 'yes'] }, 2)).toEqual({ order: [1, 0], rationale: 'r' });
  });
  it('asks for appliedRequestedChange, sends the targets, and returns the flags in presented order', async () => {
    const applied = answer([2, 1, 3]);
    (applied.candidates[0]!.content.parts[0] as { text: string }).text = JSON.stringify({ ranking: [2, 1, 3], rationale: 'r', appliedRequestedChange: [false, true, true] });
    const { ranker, fetcher } = harness(applied);
    const targets = [{ x: 1, y: 2, width: 3, height: 4 }];
    await expect(ranker.rank({ ...input, targets }, signal, Date.now() + 60_000)).resolves.toMatchObject({ order: [1, 0, 2], appliedRequestedChange: [false, true, true] });
    const body = JSON.parse(String(fetcher.mock.calls[1]![1]!.body));
    expect(body.generationConfig.responseFormat.text.schema.properties.appliedRequestedChange).toEqual({ type: 'array', items: { type: 'boolean' } });
    expect(body.systemInstruction.parts[0].text).toContain('appliedRequestedChange');
    expect(JSON.parse(body.contents[0].parts[0].text).targets).toEqual(targets);
    const legacy = harness(answer([2, 1, 3]));
    const ranking = await legacy.ranker.rank(input, signal, Date.now() + 60_000);
    expect(ranking).not.toHaveProperty('appliedRequestedChange');
    expect(JSON.parse(JSON.parse(String(legacy.fetcher.mock.calls[1]![1]!.body)).contents[0].parts[0].text)).not.toHaveProperty('targets');
  });
  it('adds a native tile over each candidate\'s change cluster away from the targets, clear of the edge tiles', async () => {
    const width = 1000, height = 800, base = Buffer.alloc(width * height * 4, 100);
    const paint = (boxes: readonly [number, number, number, number][]) => {
      const data = Buffer.from(base);
      for (const [x0, y0, x1, y1] of boxes) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data.fill(180, (y * width + x) * 4, (y * width + x) * 4 + 3);
      return { width, height, rgbaBase64: data.toString('base64') };
    };
    const source = { width, height, rgbaBase64: base.toString('base64') }, targets = [{ x: 800, y: 100, width: 40, height: 40 }];
    // Every candidate repaints the target; candidate 1 also drifts at (100..140, 600..640), candidate 3 at (500..520, 300..330).
    const candidates = [paint([[800, 100, 840, 140], [100, 600, 140, 640]]), paint([[800, 100, 840, 140]]), paint([[800, 100, 840, 140], [500, 300, 520, 330]])];
    const tiles = rankerChangeTiles(source, candidates, null, targets);
    expect(tiles).toHaveLength(3);
    expect(tiles[0]).toEqual({ x: 0, y: 488, width: 256, height: 256 });
    expect(tiles[1]!.x).toBeLessThanOrEqual(800); expect(tiles[1]!.x + 256).toBeGreaterThanOrEqual(840);
    expect(tiles[2]!.x).toBeLessThanOrEqual(500); expect(tiles[2]!.y).toBeLessThanOrEqual(300); expect(tiles[2]!.y + 256).toBeGreaterThanOrEqual(330);
    expect(rankerChangeTiles(source, candidates, null, targets, [tiles[0]!])).toHaveLength(2);
    const { ranker, fetcher } = harness(answer([1, 2, 3]), 9000);
    await ranker.rank({ prompt: 'Fix the box.', source, mask: null, candidates, targets }, signal, Date.now() + 60_000);
    const sent = JSON.parse(String(fetcher.mock.calls[1]![1]!.body));
    expect(JSON.parse(sent.contents[0].parts[0].text).tiles.length).toBeGreaterThan(2);
    const untargeted = harness(answer([1, 2, 3]), 9000);
    await untargeted.ranker.rank({ prompt: 'Fix the box.', source, mask: null, candidates }, signal, Date.now() + 60_000);
    expect(JSON.parse(JSON.parse(String(untargeted.fetcher.mock.calls[1]![1]!.body)).contents[0].parts[0].text).tiles.length).toBeLessThanOrEqual(2);
  });
  it('falls back from change tiles to the edge tiles alone before dropping every tile', async () => {
    const width = 1000, height = 800, base = Buffer.alloc(width * height * 4, 100);
    const paint = (boxes: readonly [number, number, number, number][]) => {
      const data = Buffer.from(base);
      for (const [x0, y0, x1, y1] of boxes) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data.fill(180, (y * width + x) * 4, (y * width + x) * 4 + 3);
      return { width, height, rgbaBase64: data.toString('base64') };
    };
    const source = { width, height, rgbaBase64: base.toString('base64') }, targets = [{ x: 800, y: 100, width: 40, height: 40 }];
    const candidates = [paint([[800, 100, 840, 140], [100, 600, 140, 640]]), paint([[800, 100, 840, 140]]), paint([[800, 100, 840, 140], [500, 300, 520, 330]])];
    const edge = rankerEdgeTiles(candidates, null);
    expect(edge.length).toBeGreaterThan(0);
    const tilesOf = (body: string) => {
      const parsed = JSON.parse(body) as { contents?: { parts: { text?: string }[] }[]; generateContentRequest?: { contents: { parts: { text?: string }[] }[] } };
      const contents = parsed.generateContentRequest?.contents ?? parsed.contents!;
      return (JSON.parse(contents[0]!.parts[0]!.text!) as { tiles?: unknown[] }).tiles ?? [];
    };
    const counts: number[] = [];
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (!String(url).endsWith(':countTokens')) return new Response(JSON.stringify(answer([1, 2, 3])));
      const n = tilesOf(String(init?.body)).length;
      counts.push(n);
      return new Response(JSON.stringify({ totalTokens: n > edge.length ? 19_000 : n > 0 ? 15_000 : 9000 }));
    });
    const ranker = createGeminiVariantRanker({ apiKey: 'test-key', fetcher });
    await ranker.rank({ prompt: 'Fix the box.', source, mask: null, candidates, targets }, signal, Date.now() + 60_000);
    expect(counts).toEqual([counts[0], edge.length]);
    expect(counts[0]).toBeGreaterThan(edge.length);
    const sent = String(fetcher.mock.calls[2]![1]!.body);
    expect(tilesOf(sent)).toEqual(edge);
    expect((JSON.parse(sent) as { contents: { parts: Record<string, unknown>[] }[] }).contents[0]!.parts.filter(part => part.inlineData)).toHaveLength(4 + 4 * edge.length);
  });
});

