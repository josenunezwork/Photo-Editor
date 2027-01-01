import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterEach, expect, it, vi } from 'vitest';

import { usdFor, wishPrice, type KeyTrouble } from '@/lib/automation/askWay/askWay';
import { ProgramBoxError, type ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import { WriterError, writeProgram, type Who } from '@/lib/automation/program/writeProgram';

import { apiAddress, askByKey, KEYS_AT_ONCE, Lanes, WishPurse, type KeyAnswer, type KeyDeps, type KeyQuestion } from './claudeByKey';

const KEY = 'sk-ant-test-0000', SONNET = 'claude-sonnet-5-6', HAIKU = 'claude-haiku-5-5';
const question: KeyQuestion = { model: SONNET, system: 'The page.', content: [{ type: 'text', text: 'A wish.' }] };
const never = new AbortController().signal;

type Event = Readonly<Record<string, unknown>>;
const START: Event = { type: 'message_start', message: { usage: { input_tokens: 100, output_tokens: 1 } } }, STOP: Event = { type: 'message_stop' };
const says = (text: string): Event => ({ type: 'content_block_delta', delta: { type: 'text_delta', text } });
const ends = (usage: Event = { output_tokens: 50 }, why = 'end_turn'): Event => ({ type: 'message_delta', delta: { stop_reason: why }, usage });
const written = (events: readonly Event[]): string => events.map((one) => `event: ${String(one.type)}\ndata: ${JSON.stringify(one)}\n\n`).join('');
const stream = (...events: readonly Event[]): Response => new Response(written(events));
const good = (): Response => stream(START, says('Hello.'), ends(), STOP);
const GOOD_USD = usdFor(SONNET, { fresh: 100, written: 0, read: 0, out: 50 });

const over = (send: (init: RequestInit) => Response | Promise<Response>, more: Partial<KeyDeps> = {}): KeyDeps => ({ address: 'http://127.0.0.1:9', fetch: (_url, init) => Promise.resolve().then(() => send(init!)), lanes: new Lanes(), wait: () => Promise.resolve(), ...more });
const ask = (deps: KeyDeps, { given = question, key = KEY, ms = 2000, purse = new WishPurse(1), signal = never }: { given?: KeyQuestion; key?: string; ms?: number; purse?: WishPurse; signal?: AbortSignal } = {}): Promise<KeyAnswer> => askByKey(deps, key, given, purse, signal, ms);
/** Claude counts beforehand as it bills; `tokens` may say something else. */
const counting = (tokens: () => number | null, send: (init: RequestInit) => Response, seen: string[] = []): KeyDeps => ({ ...over(send), fetch: (url, init) => {
  seen.push(String(url).replace('http://127.0.0.1:9', ''));
  if (!String(url).endsWith('/count_tokens')) return Promise.resolve().then(() => send(init!));
  const said = tokens();
  return Promise.resolve(said === null ? new Response('{}', { status: 404 }) : Response.json({ input_tokens: said }));
} });
const asked = (init: RequestInit): { readonly max_tokens: number } => JSON.parse(init.body as string) as { max_tokens: number };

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
const real = (address: string): KeyDeps => ({ address, fetch: (...given) => fetch(...given), lanes: new Lanes(), wait: () => Promise.resolve() });
afterEach(() => { for (const close of open.splice(0)) close(); });

it('names no other address than Claude and this computer', () => {
  for (const no of ['https://127.0.0.1:1', 'http://127.0.0.1.evil.com', 'http://localhost:1', 'http://user:pass@127.0.0.1:1', 'http://127.0.0.1@evil.com', 'http://[::2]:1', 'http://[::ffff:127.0.0.1]:1', 'http://0.0.0.0:1', 'http://evil.com/127.0.0.1', 'file:///etc', 'data:,x', '127.0.0.1:1', 'x']) expect(() => apiAddress({ GIMPSHOP_CLAUDE_API: no }), no).toThrow();
  expect([{}, { GIMPSHOP_CLAUDE_API: '' }, { GIMPSHOP_CLAUDE_API: 'http://127.0.0.1:81/v9?to=evil.com#x' }, { GIMPSHOP_CLAUDE_API: 'http://[::1]:81' }].map(apiAddress)).toEqual(['https://api.anthropic.com', 'https://api.anthropic.com', 'http://127.0.0.1:81', 'http://[::1]:81']);
});

it('puts the key into one header of one address, follows no redirect with it, and hands nothing on that the other side echoes', async () => {
  const others: string[] = [], seen: { url?: string; key?: unknown; rest: string }[] = [], other = await serve((request, response) => { others.push(request.url!); response.end(); });
  const address = await serve((request, response, body) => {
    const { 'x-api-key': key, ...headers } = request.headers;
    seen.push({ url: request.url!, key, rest: JSON.stringify(headers) + body });
    if (seen.length === 1) { response.writeHead(307, { location: `${other}/v1/messages` }).end(); return; }
    response.writeHead(400, { 'x-echo': KEY }).end(JSON.stringify({ error: { message: `bad key ${KEY}` } }));
  });
  const answers = [await ask(real(address)), await ask(real(address))];
  expect(others).toEqual([]);
  expect(seen.map(({ key, url }) => [url, key])).toEqual([['/v1/messages', KEY], ['/v1/messages', KEY]]);
  expect(JSON.stringify([answers, seen.map(({ rest }) => rest)])).not.toContain(KEY);
});

it('hands no key on that comes back inside an answer', async () => {
  const pieces: string[] = [], answer = await ask(over(() => stream(START, says(`Your key is ${KEY}.`), ends(), STOP)), { given: { ...question, onPiece: (piece) => { pieces.push(piece); } } });
  expect(JSON.stringify([answer, pieces])).not.toContain(KEY);
});

it('never passes the limit of a wish with questions side by side, even when each costs all it may', async () => {
  const purse = new WishPurse(0.5), pictures = Array.from({ length: 4 }, () => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AA==' } }) as const), said = 'x'.repeat(9000);
  // A picture of 1480 x 1480, the largest sheet: 53 x 53 fields of 28 pixels, or its pixels divided by 750.
  const picture = Math.max(53 * 53, Math.ceil(1480 * 1480 / 750));
  const deps = over((init) => stream({ type: 'message_start', message: { usage: { input_tokens: 0, cache_creation_input_tokens: said.length / 3 + 4 * picture, output_tokens: 1 } } }, says('Yes.'), ends({ output_tokens: asked(init).max_tokens }), STOP));
  const answers = await Promise.all(Array.from({ length: 30 }, () => ask(deps, { purse, given: { model: SONNET, system: '', content: [...pictures, { type: 'text', text: said }] } })));
  expect(answers.some(({ is }) => is === 'answer') && answers.some((one) => one.is === 'none' && one.why === 'limit')).toBe(true);
  expect(purse.spentUsd).toBeCloseTo(answers.reduce((sum, { usd }) => sum + usd, 0), 9);
  expect(purse.spentUsd).toBeLessThanOrEqual(0.5);
  expect(purse.leftUsd).toBeCloseTo(0.5 - purse.spentUsd, 9);
});

it('an answer that is cut because little was left of the amount says so', async () => {
  const cut = (): Response => stream(START, says('Hel'), ends(undefined, 'max_tokens'), STOP);
  expect([await ask(over(cut), { purse: new WishPurse(0.1) }), await ask(over(cut))]).toMatchObject([{ why: 'limit', usd: GOOD_USD }, { why: 'too-long' }]);
});

it('sets the higher price aside for a question to Haiku that is long', async () => {
  // Every letter one token: past 100,000 of them the whole question costs five times as much.
  const text = '红'.repeat(120_000), purse = new WishPurse(0.2);
  const answer = await ask(counting(() => text.length, (init) => stream({ type: 'message_start', message: { usage: { input_tokens: 0, cache_creation_input_tokens: text.length, output_tokens: 1 } } }, says('Yes.'), ends({ output_tokens: asked(init).max_tokens }), STOP)), { purse, given: { model: HAIKU, system: '', content: [{ type: 'text', text }] } });
  expect(answer.usd).toBeGreaterThan(text.length * 0.625 / 1e6);
  expect(purse.spentUsd).toBeLessThanOrEqual(0.2);
});

it('sets enough aside for a text that is not English', async () => {
  // One Chinese letter is about one token; a list of a shop may hold 16,000 of them.
  const text = '红'.repeat(16_000), purse = new WishPurse(0.1);
  await ask(over((init) => stream({ type: 'message_start', message: { usage: { input_tokens: text.length, output_tokens: 1 } } }, says('Yes.'), ends({ output_tokens: asked(init).max_tokens }), STOP)), { purse, given: { model: SONNET, system: '', content: [{ type: 'text', text }] } });
  expect(purse.spentUsd).toBeLessThanOrEqual(0.1);
});

it.each([429, 500, 503, 529])('gives up after a few tries at %i, for nothing, and holds nothing back', async (status) => {
  const purse = new WishPurse(1), send = vi.fn(() => new Response('{}', { status }));
  expect(await ask(over(send), { purse })).toEqual({ is: 'none', why: 'busy', usd: 0 });
  expect([send.mock.calls.length, purse.leftUsd, purse.spentUsd]).toEqual([4, 1, 0]);
});

it('asks once more after a busy answer and counts only the one that was answered', async () => {
  const purse = new WishPurse(1), replies = [new Response('', { status: 529 }), new Response('', { status: 429, headers: { 'retry-after': '99999' } }), good()], waits: number[] = [];
  expect(await ask(over(() => replies.shift()!, { wait: (ms) => { waits.push(ms); return Promise.resolve(); } }), { purse })).toMatchObject({ is: 'answer', usd: GOOD_USD });
  expect(Math.max(...waits)).toBeLessThanOrEqual(30_000);
  expect([purse.spentUsd, purse.leftUsd]).toEqual([GOOD_USD, 1 - GOOD_USD]);
});

const broken = (...events: readonly Event[]): Response => new Response(new ReadableStream({ start(control) { control.enqueue(new TextEncoder().encode(written(events))); setTimeout(() => { control.error(new Error('cut')); }, 5); } }));
it.each<[string, () => Response]>([
  ['the connection is cut after the request left', () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }); }],
  ['the answer breaks off', () => broken(START, says('Hel'))],
  ['the answer has no end', () => stream(START, says('Hello.'), ends())],
  ['the answer has no counts at all', () => stream(says('Hello.'), ends(undefined, 'end_turn'), STOP)],
  ['only the count of what was sent is missing', () => stream({ type: 'message_start', message: {} }, says('Hello.'), ends({ output_tokens: 50 }), STOP)],
])('counts all that a question may have cost, and asks once, when %s', async (name, reply) => {
  const purse = new WishPurse(1), bodies: number[] = [], given = name.includes('no counts') ? (): Response => stream(says('Hello.'), { type: 'message_delta', delta: { stop_reason: 'end_turn' } }, STOP) : reply;
  await ask(over((init) => { bodies.push(asked(init).max_tokens); return given(); }), { purse });
  expect(bodies).toHaveLength(1);
  expect(purse.spentUsd).toBeGreaterThanOrEqual(usdFor(SONNET, { fresh: 0, written: 0, read: 0, out: bodies[0]! }));
  expect(purse.leftUsd).toBeCloseTo(1 - purse.spentUsd, 9);
});

it('lets no count below zero give money back', async () => {
  const purse = new WishPurse(1);
  await ask(over(() => stream(START, says('Hello.'), ends({ input_tokens: -1e9, cache_read_input_tokens: -5, output_tokens: -1e9 }), STOP)), { purse });
  expect(purse.spentUsd).toBeGreaterThan(0);
});

it('counts nothing for a question that surely never left', async () => {
  const purse = new WishPurse(1), send = vi.fn((): Response => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); });
  expect(await ask(over(send), { purse })).toEqual({ is: 'none', why: 'offline', usd: 0 });
  expect([send.mock.calls.length, purse.leftUsd]).toEqual([4, 1]);
});

it('counts nothing and does not blame the connection when the key has a letter no header can carry', async () => {
  // A dash that a notes app made longer.
  const seen: string[] = [], address = await serve((request, response) => { seen.push(request.url!); response.end(); }), purse = new WishPurse(1), answer = await ask(real(address), { purse, key: 'sk-ant—test-made-up-0000' });
  expect(seen).toEqual([]);
  expect(purse.spentUsd).toBe(0);
  expect(answer).not.toMatchObject({ why: 'offline' });
});

it.each<[string, () => Response, KeyTrouble]>([
  ['401', () => new Response('', { status: 401 }), 'key-refused'],
  ['403', () => new Response('', { status: 403 }), 'key-refused'],
  ['402', () => new Response('', { status: 402 }), 'no-credit'],
  ['400 without credit', () => new Response('{"error":{"message":"Your credit balance is too low to access the Anthropic API."}}', { status: 400 }), 'no-credit'],
  ['400 at the limit the person set', () => new Response('{"error":{"type":"invalid_request_error","message":"You have reached your specified API usage limits. You will regain access on 2027-01-01 at 00:00 UTC."}}', { status: 400 }), 'no-credit'],
  ['404', () => new Response('', { status: 404 }), 'failed'],
  ['413', () => new Response('', { status: 413 }), 'failed'],
  ['an answer at its limit', () => stream(START, says('Hel'), ends(undefined, 'max_tokens'), STOP), 'too-long'],
  ['busy in the middle of an answer', () => stream(START, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }), 'busy'],
])('says truly why there is no answer: %s', async (_name, reply, why) => {
  const send = vi.fn(reply);
  expect(await ask(over(send))).toMatchObject({ is: 'none', why });
  expect(send).toHaveBeenCalledTimes(1);
});

it.each<[string, (response: ServerResponse) => void]>([
  ['no answer', () => undefined],
  ['an answer without an end', (response) => { response.write(written([START, says('Hel')])); }],
  ['an error without an end', (response) => { response.writeHead(500); response.write('{'); }],
])('waits for ever for nobody: %s', async (_name, begin) => {
  const address = await serve((_request, response) => { begin(response); }), lanes = new Lanes(1), deps = { ...real(address), lanes }, purse = new WishPurse(1);
  expect(await ask(deps, { ms: 80, purse })).toMatchObject({ is: 'none', why: 'timeout' });
  const stop = new AbortController(), second = ask(deps, { signal: stop.signal, purse });
  setTimeout(() => { stop.abort(new Error('stopped')); }, 40);
  expect(await second).toMatchObject({ is: 'none', why: 'cancelled' });
  expect(purse.leftUsd).toBeCloseTo(1 - purse.spentUsd, 9);
  expect(await ask({ ...deps, fetch: () => Promise.resolve(good()) })).toMatchObject({ is: 'answer' });
});

it('stops a question that still waits for its place, for nothing, and leaves every other place as it was', async () => {
  const held: (() => void)[] = [], lanes = new Lanes(2), send = vi.fn(() => new Promise<Response>((done) => { held.push(() => { done(good()); }); })), deps = over(send, { lanes }), purse = new WishPurse(1), stop = new AbortController();
  const first = [ask(deps, { purse }), ask(deps, { purse })], waiting = ask(deps, { purse, signal: stop.signal }), last = ask(deps, { purse });
  await vi.waitFor(() => { expect(held).toHaveLength(2); });
  stop.abort(new Error('stopped'));
  expect(await waiting).toEqual({ is: 'none', why: 'cancelled', usd: 0 });
  held.splice(0).forEach((free) => { free(); });
  await vi.waitFor(() => { expect(held).toHaveLength(1); });
  held[0]!();
  expect((await Promise.all([...first, last])).map(({ is }) => is)).toEqual(['answer', 'answer', 'answer']);
  expect([send.mock.calls.length, purse.spentUsd.toFixed(9)]).toEqual([3, (GOOD_USD * 3).toFixed(9)]);
});

it('asks no more at once than there are places, and fewer after a “too many”', async () => {
  let now = 0, most = 0, count = 0;
  const lanes = new Lanes(), deps = over(async () => { const isFirst = (count += 1) === 1; now += 1; most = Math.max(most, now); await new Promise((done) => { setTimeout(done, 1); }); now -= 1; return isFirst ? new Response('', { status: 429 }) : good(); }, { lanes });
  const answers = await Promise.all(Array.from({ length: 40 }, () => ask(deps, { purse: new WishPurse(1), given: { ...question, model: HAIKU } })));
  expect(answers.every(({ is }) => is === 'answer')).toBe(true);
  expect(most).toBe(KEYS_AT_ONCE);
  expect(lanes.atOnce).toBeLessThan(KEYS_AT_ONCE);
});

it('goes on with the plan’s usual model when only the larger one is used up, and does not call the plan used up', async () => {
  const whom: (Who | undefined)[] = [], done: ProgramBoxOutcome = { results: [], printed: '', answer: { did: 'done', say: 'Done.', value: null } };
  const made = writeProgram({
    ask: (_prompt, _pictures, _signal, who) => { whom.push(who); return who === 'large' ? Promise.reject(new WriterError('plan-used-up')) : Promise.resolve(`\`\`\`js\n${whom.length.toString()}()\n\`\`\``); },
    run: (program) => (program === '4()' ? Promise.resolve(done) : Promise.reject(new ProgramBoxError('program', 'No.', 1, ''))),
    page: 'PAGE', task: { words: 'Blue, please', about: 'a.jpg: photo', pictures: 0 }, pictures: [], look: 'never', lookAt: () => Promise.resolve({ words: 'It came out.', pictures: [] }), onStep: () => undefined, signal: never,
  });
  await expect(made).resolves.toMatchObject({ program: '4()' });
  expect(whom).toEqual(['small', 'small', 'large', 'small']);
});

it('halves the pace once for a burst of refusals, sends them again in turn, and answers all without passing the purse', async () => {
  let now = 0, most = 0, count = 0;
  const lanes = new Lanes(), purse = new WishPurse(0.1), deps = over(async () => {
    const isBurst = (count += 1) <= KEYS_AT_ONCE;
    now += 1; if (!isBurst) most = Math.max(most, now);
    await new Promise((done) => { setTimeout(done, 1); });
    now -= 1;
    return isBurst ? new Response('', { status: 429 }) : good();
  }, { lanes });
  const all = await Promise.all(Array.from({ length: 30 }, () => askByKey(deps, KEY, { ...question, model: 'claude-haiku-5-5' }, purse, new AbortController().signal, 5000)));
  expect([all.filter(({ is }) => is === 'answer').length, count, lanes.pace]).toEqual([30, 30 + KEYS_AT_ONCE, 1]);
  // Half, and one more after each ten answers.
  expect(most).toBeGreaterThanOrEqual(KEYS_AT_ONCE / 2);
  expect(most).toBeLessThanOrEqual(KEYS_AT_ONCE / 2 + 3);
  expect(purse.spentUsd).toBeLessThanOrEqual(0.1);
});

it('a wish stays under its amount though Claude counts 1.27 times the tokens that three letters for each give, the worst of 991 recorded questions', async () => {
  const purse = new WishPurse(1), said = 'x'.repeat(45_000), whys: string[] = [];
  const deps = over((init) => stream({ type: 'message_start', message: { usage: { input_tokens: 0, cache_creation_input_tokens: Math.ceil(1.27 * said.length / 3), output_tokens: 1 } } }, says('Yes.'), ends({ output_tokens: asked(init).max_tokens }), STOP));
  while (!whys.includes('limit')) { const one = await ask(deps, { purse, given: { model: SONNET, system: '', content: [{ type: 'text', text: said }] } }); whys.push(one.is === 'answer' ? 'answer' : one.why); }
  expect([whys.length > 3, purse.spentUsd > 0.8, purse.spentUsd <= 1]).toEqual([true, true, true]);
});

it.each<[string, string, number, number]>([
  ['numbers and signs with a token each', '[12,7,255,3],[0,', 1, 2],
  ['a rare script with three tokens a letter', 'ཀཁགང', 3, 2],
  // Nothing in the text says it beforehand: the answers of the wish do.
  ['letters without words, as in a long key, with a token each', 'qXvZkJwQ', 1, 2],
])('a wish stays under its amount with %s', async (_name, said, each, least) => {
  const purse = new WishPurse(1), text = said.repeat(Math.ceil(16_000 / said.length / each)), whys: string[] = [];
  const deps = over((init) => stream({ type: 'message_start', message: { usage: { input_tokens: 0, cache_creation_input_tokens: text.length * each, output_tokens: 1 } } }, says('Yes.'), ends({ output_tokens: asked(init).max_tokens }), STOP));
  while (!whys.includes('limit')) { const one = await ask(deps, { purse, given: { model: SONNET, system: '', content: [{ type: 'text', text }] } }); whys.push(one.is === 'answer' ? 'answer' : one.why); }
  expect([whys.length > least, purse.spentUsd > 0.8, purse.spentUsd <= 1]).toEqual([true, true, true]);
});

const COUNT = '/v1/messages/count_tokens', picture = { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AA==' } } as const;
const billed = (tokens: number, most = (given: number) => given) => (init: RequestInit): Response => stream({ type: 'message_start', message: { usage: { input_tokens: 0, cache_creation_input_tokens: tokens, output_tokens: 1 } } }, says('Yes.'), ends({ output_tokens: most(asked(init).max_tokens) }), STOP);

// The answers after plain questions say nothing of what comes: only here did a wish pass its amount.
it.each<[string, string, number, number]>([
  ['dense print', 'qXvZkJw '.repeat(7500), 1, 0], ['a rare script', 'ཀཁགང'.repeat(5000), 3, 0], ['dense print and pictures of the largest kind', 'qXvZkJw '.repeat(4000), 1, 6],
])('a wish is held to its amount with %s after any number of plain questions, whether Claude counts beforehand, a little too low, or not at all', async (_name, dense, each, pictures) => {
  const page = 'words of a page '.repeat(900), past: number[] = [];
  for (const how of ['right', 'low', 'none']) for (const cap of [0.13, 0.5, 1]) for (let plain = 0; plain <= 16; plain += 2) for (const out of [300, 2000, 5000, 12_000]) {
    const purse = new WishPurse(cap);
    let now = 0;
    for (let n = 0, is = 'answer'; is === 'answer'; n += 1) {
      const text = n < plain ? 'Go on.' : dense;
      now = 40 + pictures * 4784 + Math.ceil(page.length / 4) + (n < plain ? 2 : dense.length * each);
      ({ is } = await ask(counting(() => (how === 'none' ? null : Math.ceil(now * (how === 'low' ? 0.96 : 1))), billed(now, (most) => (n < plain ? Math.min(out, most) : most))), { purse, given: { model: SONNET, system: page, content: [...Array.from({ length: pictures }, () => picture), { type: 'text', text }] } }));
    }
    if (purse.spentUsd > cap) past.push(purse.spentUsd);
  }
  expect(past).toEqual([]);
});

it('a long talk, its questions side by side and growing, is held to the amount, and only the bytes decide without a count', async () => {
  for (const has of [true, false]) {
    const purse = new WishPurse(0.53), seen: string[] = [];
    await Promise.all(Array.from({ length: 24 }, (_, n) => { const text = 'qXvZkJwQ'.repeat(600 * (n + 1)); return ask(counting(() => (has ? text.length : null), billed(text.length), seen), { purse, given: { model: SONNET, system: '', content: [{ type: 'text', text }] } }); }));
    expect([purse.spentUsd <= 0.53, purse.spentUsd > 0.3, seen.includes(COUNT)]).toEqual([true, true, true]);
  }
});

it.each<[string, number]>([['of 1', 0], ['30 % too low', 0.7]])('a count %s does not take a wish past its amount, for no less is set aside than by usual words', async (_name, share) => {
  // Prose with a rare script behind it: code knows both, and the utmost is far above them.
  const prose = 'words of a page '.repeat(1500), rare = 'ཀཁགང'.repeat(1000), text = prose + rare, tokens = Math.ceil(prose.length / 3.2) + rare.length * 3, past: number[] = [];
  for (const cap of [0.3, 0.5, 1]) {
    const purse = new WishPurse(cap), seen: string[] = [];
    await Promise.all(Array.from({ length: 12 }, () => ask(counting(() => Math.ceil(tokens * share) || 1, billed(tokens), seen), { purse, given: { model: SONNET, system: '', content: [{ type: 'text', text }] } })));
    expect(seen).toContain(COUNT);
    if (purse.spentUsd > cap) past.push(purse.spentUsd);
  }
  expect(past).toEqual([]);
});

it('a key that Claude refuses at the count is told as that, and not as a price, and nothing more is sent', async () => {
  for (const [status, why] of [[401, 'key-refused'], [403, 'key-refused'], [402, 'no-credit']] as const) {
    const seen: string[] = [], deps = { ...over(good), fetch: ((url: string) => { seen.push(url); return Promise.resolve(new Response('{}', { status })); }) as unknown as typeof fetch }, purse = new WishPurse(0.1);
    expect([await ask(deps, { purse, given: { model: SONNET, system: '', content: [{ type: 'text', text: 'x'.repeat(40_000) }] } }), seen, purse.spentUsd]).toEqual([{ is: 'none', why, usd: 0 }, [`http://127.0.0.1:9${COUNT}`], 0]);
  }
});

it('the usual wishes all go as before: most without a count, and where little is left Claude’s own count lets them go', async () => {
  // As recorded: three letters or more for a token; the page with the kit, looks with two pictures, a mend.
  const writes = { model: SONNET, letters: 45_000, pictures: 1, out: 1800 }, looks = { model: HAIKU, letters: 6000, pictures: 2, out: 400 }, checks = { ...looks, model: SONNET, out: 600 };
  for (const [programs, steps] of [[1, [writes, looks]], [3, [writes, looks, writes, looks, checks]], [5, [writes, looks, writes, looks, writes, looks, checks]]] as const) {
    const purse = new WishPurse(wishPrice(programs, true).mostUsd), seen: string[] = [], got: string[] = [];
    for (const { letters, model, out, pictures } of steps) {
      const tokens = Math.ceil(letters / 3.2) + pictures * 2916, text = 'The red mug. '.repeat(letters / 13);
      got.push((await ask(counting(() => tokens, billed(tokens, (most) => Math.min(out, most)), seen), { purse, given: { model, system: '', content: [...Array.from({ length: pictures }, () => picture), { type: 'text', text }] } })).is);
    }
    expect(got).toEqual(steps.map(() => 'answer'));
    expect(seen.filter((url) => url === COUNT).length).toBeLessThanOrEqual(steps.length);
  }
});

it('counts only what would be sent, and sends the same words and pictures to the same address for it', async () => {
  const sent: { url: string; body: Record<string, unknown> }[] = [], given: KeyQuestion = { model: SONNET, effort: 'low', system: 'The page.', content: [picture, { type: 'text', text: 'x'.repeat(40_000) }] };
  const deps = { ...over(good), fetch: ((url: string, init: RequestInit) => { sent.push({ url, body: JSON.parse(init.body as string) as Record<string, unknown> }); return Promise.resolve(url.endsWith('/count_tokens') ? Response.json({ input_tokens: 14_000 }) : good()); }) as unknown as typeof fetch };
  expect((await ask(deps, { given, purse: new WishPurse(0.1) })).is).toBe('answer');
  const [{ body: counted, url }, { body: { max_tokens: most, stream: isStream, ...rest }, url: to }] = sent as [typeof sent[0], typeof sent[0]];
  expect([url, to, counted, typeof most, isStream]).toEqual([`http://127.0.0.1:9${COUNT}`, 'http://127.0.0.1:9/v1/messages', rest, 'number', true]);
  sent.length = 0;
  // Too dear by usual words already: as before nothing leaves.
  expect([(await ask(deps, { given, purse: new WishPurse(0.03) })), sent]).toMatchObject([{ why: 'limit', usd: 0 }, []]);
  expect([(await ask(deps, { given, purse: new WishPurse(1) })).is, sent.length]).toEqual(['answer', 1]);
});

it('a wish of the desk never comes to more than its amount, whatever it asks and however Claude counts: one token for each byte, after any number of plain questions, with the longest answers and with pictures', async () => {
  const page = 'words of a guide '.repeat(1000), print = 'qXvZkJw '.repeat(7500), rare = 'ཀཁགང'.repeat(5000), sums: number[] = [], seen: string[] = [];
  for (const [dense, pictures] of [[print, 0], [print, 6], [rare, 2]] as const) for (let plain = 0; plain <= 24; plain += 2) for (const out of [300, 2000, 4100, 7300, 12_000]) {
    const purse = new WishPurse(1, true);
    let isPlain = true;
    // Around the words and pictures stand some tokens of the message itself.
    const real = (): number => 40 + pictures * 3000 + (isPlain ? Math.ceil(page.length / 4) : Buffer.byteLength(page + dense));
    const deps = counting(real, (init) => billed(real(), (most) => (isPlain ? Math.min(out, most) : most))(init), seen);
    for (let n = 0, is = 'answer'; is === 'answer'; n += 1) { isPlain = n < plain; ({ is } = await ask(deps, { purse, given: { model: SONNET, system: page, content: [...Array.from({ length: pictures }, () => picture), { type: 'text', text: isPlain ? 'Go on.' : dense }] } })); }
    sums.push(purse.spentUsd);
  }
  // Nothing rests on a count here, which is an estimate; and it is not by asking next to nothing.
  expect([Math.max(...sums) <= 1, Math.min(...sums) > 0.6, seen.includes(COUNT)]).toEqual([true, true, false]);
});

it('a picture and a short question say nothing about how dense words are', async () => {
  const purse = new WishPurse(1), counts = [3050, 24_000], content = (text: string) => [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AA==' } }, { type: 'text', text }] as const;
  const deps = over(() => stream({ type: 'message_start', message: { usage: { input_tokens: counts.shift(), output_tokens: 1 } } }, says('Yes.'), ends(), STOP));
  for (const text of ['A wish.', 'x'.repeat(45_000)]) await ask(deps, { purse, given: { model: SONNET, system: '', content: content(text) } });
  expect(purse.most(1000)).toBe(1000);
});
