import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import jpeg from 'jpeg-js';
import { afterEach, expect, it } from 'vitest';

import { GEMINI_HELIUM_MODEL } from '@/lib/automation/provider/providerDefaults';

import { askByKey, inPlaces, Lanes, WishPurse, type KeyContent, type KeyDeps } from './claudeByKey';
import { askGoogleByKey, googleApiAddress, googleUsdFor, type GoogleAnswer, type GoogleQuestion } from './geminiByKey';

const KEY = 'AIzaSyTestKey0000000000000000000000000';
const CLAUDE_KEY = 'sk-ant-test-0000';
const never = new AbortController().signal;
const question: GoogleQuestion = { model: GEMINI_HELIUM_MODEL, system: 'The page.', content: [{ type: 'text', text: 'A wish.' }] };

const okReply = (text = 'Hello.', usage: Record<string, unknown> | null = { promptTokenCount: 1000, cachedContentTokenCount: 200, candidatesTokenCount: 400, thoughtsTokenCount: 100, totalTokenCount: 1500 }, extra: Record<string, unknown> = {}): Response =>
  Response.json({
    candidates: [{ content: { role: 'model', parts: [{ text: 'hidden thought', thought: true }, { text }] }, finishReason: 'STOP', ...extra }],
    ...(usage === null ? {} : { usageMetadata: usage }),
  });

const over = (send: (init: RequestInit, url: string) => Response | Promise<Response>): KeyDeps => ({
  address: 'http://127.0.0.1:9',
  fetch: (url, init) => Promise.resolve().then(() => send(init!, String(url))),
  lanes: new Lanes(),
  wait: () => Promise.resolve(),
});

const open: (() => void)[] = [];
async function serve(answer: (request: IncomingMessage, response: ServerResponse, body: string) => void): Promise<string> {
  const server = createServer((request, response) => {
    let body = '';
    request.setEncoding('utf8').on('data', (piece: string) => { body += piece; }).on('end', () => { answer(request, response, body); });
  });
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
  open.push(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port.toString()}`;
}
afterEach(() => { for (const close of open.splice(0)) close(); });

it('names no other address than Google and this computer', () => {
  for (const bad of ['https://127.0.0.1:1', 'http://localhost:1', 'http://user:pass@127.0.0.1:1', 'http://evil.com']) {
    expect(() => googleApiAddress({ GIMPSHOP_GOOGLE_API: bad }), bad).toThrow();
  }
  expect([{}, { GIMPSHOP_GOOGLE_API: '' }, { GIMPSHOP_GOOGLE_API: 'http://127.0.0.1:81/x' }, { GIMPSHOP_GOOGLE_API: 'http://[::1]:81' }].map(googleApiAddress))
    .toEqual(['https://generativelanguage.googleapis.com', 'https://generativelanguage.googleapis.com', 'http://127.0.0.1:81', 'http://[::1]:81']);
});

it('sends thinking low, no tools, pictures and words in order, strips thought parts, and records exact tokens and cents', async () => {
  const seen: { url: string; body: Record<string, unknown>; headers: Record<string, string> }[] = [];
  const pic1: KeyContent = { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AA==' } };
  const pic2: KeyContent = { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AQ==' } };
  const content = inPlaces('First\n[picture 1]\nMiddle\n[picture 2]\nLast', [pic1, pic2]);
  const deps = over((init, url) => {
    seen.push({ url, body: JSON.parse(init.body as string) as Record<string, unknown>, headers: init.headers as Record<string, string> });
    return okReply('The answer.');
  });
  const answer = await askGoogleByKey(deps, KEY, { model: GEMINI_HELIUM_MODEL, system: 'Sys.', content }, new WishPurse(1), never, 2000);
  expect(seen).toHaveLength(1);
  expect(seen[0]!.url).toBe(`http://127.0.0.1:9/v1/models/${GEMINI_HELIUM_MODEL}:generateContent`);
  expect(seen[0]!.headers['x-goog-api-key']).toBe(KEY);
  expect(seen[0]!.body).not.toHaveProperty('tools');
  expect(seen[0]!.body).not.toHaveProperty('toolConfig');
  expect(seen[0]!.body.generationConfig).toMatchObject({ thinkingConfig: { thinkingLevel: 'LOW', includeThoughts: false } });
  const parts = ((seen[0]!.body.contents as { parts: Record<string, unknown>[] }[])[0]!).parts;
  expect(parts.map((part) => ('text' in part ? `text:${String(part.text)}` : `img:${String((part.inlineData as { data: string }).data)}`)))
    .toEqual(['text:First', 'img:AA==', 'text:Middle', 'img:AQ==', 'text:Last']);
  // 800 fresh @ $1.50/1M + 200 cached @ $0.075/1M + 500 out+thoughts @ $7.50/1M
  const expectedUsd = (800 * 1.5 + 200 * 0.075 + 500 * 7.5) / 1e6;
  expect(answer).toEqual({ is: 'answer', text: 'The answer.', usd: expectedUsd, tokens: { in: 1000, out: 500, cached: 200, thoughts: 100 } });
});

it('never treats an unknown model or missing usage price as zero', async () => {
  expect(() => googleUsdFor('gemini-unknown-model', { prompt: 10, cached: 0, out: 10, thoughts: 0 })).toThrow();
  let calls = 0;
  const deps = over(() => { calls += 1; return okReply('Hi', null); });
  expect(await askGoogleByKey(deps, KEY, { ...question, model: 'gemini-unknown-model' }, new WishPurse(1), never, 2000)).toEqual({ is: 'none', why: 'failed', usd: 0 });
  expect(calls).toBe(0);
  // Missing usageMetadata keeps the full held upper bound, never zero.
  const purse = new WishPurse(1);
  const missing = await askGoogleByKey(deps, KEY, question, purse, never, 2000);
  expect(missing.is).toBe('answer');
  expect(missing.usd).toBeGreaterThan(0);
  expect((missing as Extract<GoogleAnswer, { is: 'answer' }>).isGuess).toBe(true);
  expect(purse.spentUsd).toBe(missing.usd);
});

it('holds Haiku and Helium together in one purse under one ceiling', async () => {
  const purse = new WishPurse(0.03);
  const claudeDeps = over((init) => {
    const { max_tokens: out } = JSON.parse(init.body as string) as { max_tokens: number };
    const events = [
      { type: 'message_start', message: { usage: { input_tokens: 1000, output_tokens: 1 } } },
      { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Haiku.' } },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: Math.min(out, 10_000) } },
      { type: 'message_stop' },
    ];
    return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''));
  });
  const googleDeps = over((init) => {
    const out = (JSON.parse(init.body as string) as { generationConfig: { maxOutputTokens: number } }).generationConfig.maxOutputTokens;
    return okReply('Helium.', { promptTokenCount: 20, candidatesTokenCount: out, totalTokenCount: 20 + out });
  });
  const haiku = await askByKey(claudeDeps, CLAUDE_KEY, { model: 'claude-haiku-5-5', system: '', content: [{ type: 'text', text: 'hi' }] }, purse, never, 2000);
  const helium1 = await askGoogleByKey(googleDeps, KEY, question, purse, never, 2000);
  const helium2 = await askGoogleByKey(googleDeps, KEY, question, purse, never, 2000);
  expect([haiku.is, helium1.is, helium2]).toEqual(['answer', 'answer', { is: 'none', why: 'limit', usd: 0 }]);
  expect(purse.spentUsd).toBeLessThanOrEqual(0.03);
  expect(purse.spentUsd).toBeCloseTo(haiku.usd + helium1.usd, 9);
});

it('puts the key only in x-goog-api-key, follows no redirect, and drops any echoed key', async () => {
  const others: string[] = [], seen: { url: string; key: unknown; rest: string }[] = [];
  const other = await serve((req, res) => { others.push(req.url!); res.end(); });
  const address = await serve((req, res, body) => {
    const { 'x-goog-api-key': key, ...headers } = req.headers;
    seen.push({ url: req.url!, key, rest: JSON.stringify(headers) + body });
    if (seen.length === 1) { res.writeHead(307, { location: `${other}/v1/models/${GEMINI_HELIUM_MODEL}:generateContent` }).end(); return; }
    res.writeHead(400, { 'x-echo': KEY }).end(JSON.stringify({ error: { message: `API key not valid: ${KEY}` } }));
  });
  const realDeps: KeyDeps = { address, fetch: (...args) => fetch(...args), lanes: new Lanes(), wait: () => Promise.resolve() };
  const first = await askGoogleByKey(realDeps, KEY, question, new WishPurse(1), never, 2000);
  const second = await askGoogleByKey(realDeps, KEY, question, new WishPurse(1), never, 2000);
  const echoed = await askGoogleByKey(over(() => okReply(`leaked ${KEY}`)), KEY, question, new WishPurse(1), never, 2000);
  expect([others, first.is, second, echoed.is]).toEqual([[], 'none', { is: 'none', why: 'key-refused', usd: 0 }, 'none']);
  expect(seen.every(({ key, rest, url }) => key === KEY && !url.includes(KEY) && !rest.includes(KEY))).toBe(true);
  expect(JSON.stringify([first, second, echoed])).not.toContain(KEY);
});

it('maps Google errors (refused, no credit, busy, offline, safety, cut-off, unexpected tool call) to plain kinds', async () => {
  const run = (send: (init: RequestInit, url: string) => Response | Promise<Response>) => askGoogleByKey(over(send), KEY, question, new WishPurse(1), never, 2000);
  expect(await run(() => new Response(JSON.stringify({ error: { message: 'API key not valid.' } }), { status: 400 }))).toMatchObject({ is: 'none', why: 'key-refused' });
  expect(await run(() => new Response('unauthorized', { status: 401 }))).toMatchObject({ is: 'none', why: 'key-refused' });
  expect(await run(() => new Response(JSON.stringify({ error: { message: 'Billing account not enabled.' } }), { status: 403 }))).toMatchObject({ is: 'none', why: 'no-credit' });
  expect(await run(() => new Response('rate limited', { status: 429 }))).toMatchObject({ is: 'none', why: 'busy' });
  const tooFast = 'You exceeded your current quota, please check your plan and billing details. limit: 1000000. Please retry in 7s.';
  expect(await run(() => new Response(tooFast, { status: 429 }))).toMatchObject({ is: 'none', why: 'busy' });
  expect(await run(() => new Response('Your prepayment credits are depleted.', { status: 429 }))).toMatchObject({ is: 'none', why: 'no-credit' });
  expect(await run(() => Promise.reject(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } })))).toMatchObject({ is: 'none', why: 'offline', usd: 0 });
  expect(await run(() => Response.json({ promptFeedback: { blockReason: 'SAFETY' }, usageMetadata: { promptTokenCount: 500, totalTokenCount: 500 } }))).toMatchObject({ is: 'none', why: 'safety' });
  expect(await run(() => okReply('stopped', undefined, { finishReason: 'SAFETY' }))).toMatchObject({ is: 'none', why: 'safety' });
  expect(await run(() => okReply('half', undefined, { finishReason: 'MAX_TOKENS' }))).toMatchObject({ is: 'none', why: 'too-long' });
  expect(await run(() => Response.json({ candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'shell', args: {} } }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, totalTokenCount: 120 } }))).toMatchObject({ is: 'none', why: 'failed' });
});

const jpegImage = (width: number, height: number): KeyContent => ({
  type: 'image',
  source: { type: 'base64', media_type: 'image/jpeg', data: jpeg.encode({ data: Buffer.alloc(width * height * 4, 180), width, height }, 80).data.toString('base64') },
});

it('reckons pictures by Google’s 1,120-token ceiling, prefers :countTokens without clamping it down, and stays under the purse for small, large, many, and uncounted pictures', async () => {
  const small = jpegImage(100, 100), medium = jpegImage(240, 180), large = jpegImage(2000, 1500);
  const runCase = async ({ billedPerImage, capUsd, countFails = false, countOverride, images, textBytes }: {
    readonly images: readonly KeyContent[]; readonly textBytes: number; readonly billedPerImage: number; readonly capUsd: number; readonly countFails?: boolean; readonly countOverride?: number;
  }) => {
    const purse = new WishPurse(capUsd);
    const realPrompt = countOverride ?? (images.length * billedPerImage + Math.ceil(textBytes / 4));
    let countCalls = 0, sentMaxOut = 0;
    const deps = over((init, url) => {
      if (url.endsWith(':countTokens')) {
        countCalls += 1;
        return countFails ? new Response('err', { status: 500 }) : Response.json({ totalTokens: realPrompt });
      }
      sentMaxOut = (JSON.parse(init.body as string) as { generationConfig: { maxOutputTokens: number } }).generationConfig.maxOutputTokens;
      return okReply('ok', { promptTokenCount: realPrompt, candidatesTokenCount: sentMaxOut, totalTokenCount: realPrompt + sentMaxOut });
    });
    const answer = await askGoogleByKey(deps, KEY, { model: GEMINI_HELIUM_MODEL, system: '', content: [...images, { type: 'text', text: 'a'.repeat(textBytes) }] }, purse, never, 2000);
    return { answer, countCalls, purse, sentMaxOut };
  };

  // Many small/medium pictures billed at Google's 1,120 tok/img never breach $0.02 (with or without :countTokens).
  for (const countFails of [false, true]) {
    const res = await runCase({ images: Array.from({ length: 10 }, () => medium), textBytes: 200, billedPerImage: 1120, capUsd: 0.02, countFails });
    expect(res.answer).toEqual({ is: 'none', why: 'limit', usd: 0 });
    expect(res.purse.spentUsd).toBeLessThanOrEqual(0.02);
  }
  // When :countTokens succeeds with 10x 100x100 @ 258 tok/img, Google's own count goes before our 1,120 guess and stays <= $0.02.
  const lowCount = await runCase({ images: Array.from({ length: 10 }, () => small), textBytes: 200, billedPerImage: 258, capUsd: 0.02 });
  expect(lowCount.countCalls).toBe(1);
  expect(lowCount.answer.is).toBe('answer');
  expect(lowCount.purse.spentUsd).toBeLessThanOrEqual(0.02);
  // When :countTokens fails on 10x 100x100 with a $0.03 purse, Google's 1,120/img fallback holds enough so real billing stays <= $0.03.
  const failedCount = await runCase({ images: Array.from({ length: 10 }, () => small), textBytes: 200, billedPerImage: 1120, capUsd: 0.03, countFails: true });
  expect(failedCount.answer.is).toBe('answer');
  expect(failedCount.purse.spentUsd).toBeLessThanOrEqual(0.03);
  // Large picture whose :countTokens count exceeds our local utmost is never clamped down.
  const highCount = await runCase({ images: [large], textBytes: 200, billedPerImage: 1120, countOverride: 20_000, capUsd: 0.05 });
  expect(highCount.countCalls).toBe(1);
  expect(highCount.answer.is).toBe('answer');
  expect(highCount.purse.spentUsd).toBeLessThanOrEqual(0.05);
  // When :countTokens fails on a large picture billed at 1,120 tok/img under a $0.02 cap, it stays <= $0.02.
  const largeFailed = await runCase({ images: [large], textBytes: 200, billedPerImage: 1120, capUsd: 0.02, countFails: true });
  expect(largeFailed.answer.is).toBe('answer');
  expect(largeFailed.purse.spentUsd).toBeLessThanOrEqual(0.02);
});

it('does not pollute word density when pictures and words cannot be told apart, and learns only from TEXT details when they can', async () => {
  const medium = jpegImage(240, 180), words = 'a'.repeat(4000);
  // No promptTokensDetails with images: word density must not learn from mixed promptTokenCount.
  const mixedPurse = new WishPurse(0.5);
  const mixedDeps = over(() => okReply('ok', { promptTokenCount: 12_200, candidatesTokenCount: 100, totalTokenCount: 12_300 }));
  await askGoogleByKey(mixedDeps, KEY, { model: GEMINI_HELIUM_MODEL, system: '', content: [...Array.from({ length: 10 }, () => medium), { type: 'text', text: words }] }, mixedPurse, never, 2000);
  expect(mixedPurse.most(1000)).toBe(1000);

  // With promptTokensDetails separating IMAGE and TEXT: word density learns only from TEXT (4000 tokens / 2000 reckoned = 2x).
  const splitPurse = new WishPurse(0.5);
  const splitDeps = over(() => okReply('ok', {
    promptTokenCount: 15_200, candidatesTokenCount: 100, totalTokenCount: 15_300,
    promptTokensDetails: [{ modality: 'IMAGE', tokenCount: 11_200 }, { modality: 'TEXT', tokenCount: 4000 }],
  }));
  await askGoogleByKey(splitDeps, KEY, { model: GEMINI_HELIUM_MODEL, system: '', content: [...Array.from({ length: 10 }, () => medium), { type: 'text', text: words }] }, splitPurse, never, 2000);
  expect(splitPurse.most(1000)).toBe(2000);
});

it('never passes the purse with concurrent small, large, and many-picture calls, whether :countTokens answers or fails', async () => {
  const small = jpegImage(100, 100), large = jpegImage(2000, 1500);
  const batches: readonly KeyContent[][] = [
    [small, { type: 'text', text: 'a'.repeat(400) }],
    [large, { type: 'text', text: 'a'.repeat(400) }],
    [...Array.from({ length: 6 }, () => small), { type: 'text', text: 'a'.repeat(400) }],
  ];
  for (const countFails of [false, true]) {
    const purse = new WishPurse(0.05);
    const deps = over((init, url) => {
      const body = JSON.parse(init.body as string) as { generateContentRequest?: { contents: { parts: { inlineData?: unknown; text?: string }[] }[] }; contents?: { parts: { inlineData?: unknown; text?: string }[] }[]; generationConfig?: { maxOutputTokens: number } };
      const parts = (body.generateContentRequest?.contents ?? body.contents)![0]!.parts;
      const imgs = parts.filter((part) => 'inlineData' in part).length;
      const textLen = parts.reduce((sum, part) => sum + (typeof part.text === 'string' ? part.text.length : 0), 0);
      const realPrompt = imgs * 1120 + Math.ceil(textLen / 4);
      if (url.endsWith(':countTokens')) return countFails ? new Response('err', { status: 500 }) : Response.json({ totalTokens: realPrompt });
      const out = body.generationConfig!.maxOutputTokens;
      return okReply('ok', { promptTokenCount: realPrompt, candidatesTokenCount: out, totalTokenCount: realPrompt + out });
    });
    const results = await Promise.all(Array.from({ length: 9 }, (_, index) => askGoogleByKey(deps, KEY, { model: GEMINI_HELIUM_MODEL, system: '', content: batches[index % batches.length]! }, purse, never, 2000)));
    expect(purse.spentUsd).toBeLessThanOrEqual(0.05 + 1e-12);
    expect(purse.spentUsd).toBeCloseTo(results.reduce((sum, one) => sum + one.usd, 0), 9);
    expect(results.some((one) => one.is === 'answer')).toBe(true);
    expect(results.some((one) => one.is === 'none' && one.why === 'limit')).toBe(true);
  }
});
