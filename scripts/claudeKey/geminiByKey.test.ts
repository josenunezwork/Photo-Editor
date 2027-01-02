import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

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
  expect(await run(() => Promise.reject(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } })))).toMatchObject({ is: 'none', why: 'offline', usd: 0 });
  expect(await run(() => Response.json({ promptFeedback: { blockReason: 'SAFETY' }, usageMetadata: { promptTokenCount: 500, totalTokenCount: 500 } }))).toMatchObject({ is: 'none', why: 'safety' });
  expect(await run(() => okReply('stopped', undefined, { finishReason: 'SAFETY' }))).toMatchObject({ is: 'none', why: 'safety' });
  expect(await run(() => okReply('half', undefined, { finishReason: 'MAX_TOKENS' }))).toMatchObject({ is: 'none', why: 'too-long' });
  expect(await run(() => Response.json({ candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'shell', args: {} } }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, totalTokenCount: 120 } }))).toMatchObject({ is: 'none', why: 'failed' });
});
