import { createHash } from 'node:crypto';
import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ASKED_FOR, type PaintAsk, type Pixels } from '@/lib/automation/askChain/types';
import { sortQuestion } from '@/lib/automation/imagine/sort';
import { packedHole, paintKey } from '@/lib/automation/generalImage/chainClient';
import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { isRecord } from '@/lib/guards';
import * as chainReply from './chainReply';
import type { ChainMeans } from './chainService';
import * as geminiImageService from './geminiImageService';
import { createGeminiInteractions } from './geminiImageService';
import { createGeneralImageWorkerService, type GeneralImageWorkerBackend, type GeneralImageWorkerService, type GeneralImageWorkerServiceOptions } from './service';

const origin = 'http://127.0.0.1:38483', token = 'c'.repeat(64), secret = 'made-up-secret-key-1234567890';
const W = 160, H = 128;

/** Grain and edges that repeat nowhere, with or without a disc in the middle. */
function scene(hasDisc: boolean): Pixels {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const v = 125 + 26 * Math.sin(x / 11 + y / 23) + 18 * Math.sin(y / 8 - x / 31) + ((Math.floor(x / 23) * 3 + Math.floor(y / 17) * 2) % 7 < 2 ? -38 : 0);
    data.set(hasDisc && Math.hypot(x - 80, y - 64) < 18 ? [30, 60, 190, 255] : [v + 12, v, v - 14, 255], (y * W + x) * 4);
  }
  return { width: W, height: H, data };
}
const png = ({ data, height, width }: Pixels): string => Buffer.from(encodeRgba8PngFastBytes({ width, height, data: new Uint8Array(data) })).toString('base64');
const hole = Uint8Array.from({ length: W * H }, (_, p) => (Math.abs(p % W - 80) < 24 && Math.abs(Math.floor(p / W) - 64) < 24 ? 1 : 0));
const asked: PaintAsk = { part: scene(true), hole, words: 'Take the blue disc away.', shape: '5:4', attempt: 1 };
const paintBody = (more: object = {}) => ({ part: png(asked.part), hole: Buffer.from(packedHole(hole)).toString('base64'), words: asked.words, shape: asked.shape, attempt: 1, ...more });
const small = (width = 40, height = 30): string => Buffer.from(jpeg.encode({ width, height, data: Buffer.alloc(width * height * 4, 120) }, 80).data).toString('base64');
const question = (more: object = {}) => ({ for: 'steer', model: 'small', page: 'You steer.', words: 'What next?', pictures: [{ jpeg: small() }], ...more });
/** Google's reply with a picture, and what it says it used. */
const reply = (): Response => new Response(JSON.stringify({ model: 'gemini-nano-banana-3', steps: [{ content: [{ type: 'image', mime_type: 'image/png', data: png(scene(false)) }] }] }));

let desk = '', service: GeneralImageWorkerService | null = null, port = 0;
beforeEach(async () => { desk = await mkdtemp(join(tmpdir(), 'chain-service-')); });
afterEach(async () => { await service?.close(); service = null; await rm(desk, { recursive: true, force: true }); });

/** A made-up claude: a small program that is approved as this very file. */
async function command(program: string): Promise<NonNullable<ChainMeans['claude']>> {
  const path = join(desk, 'claude'), text = `#!${process.execPath}\nconst fs = require('node:fs'), at = (name) => ${JSON.stringify(desk)} + '/' + name;\nfs.writeFileSync(at('started'), JSON.stringify({ pid: process.pid, args: process.argv.slice(2), env: process.env }));\nlet given = ''; process.stdin.on('data', (one) => { given += one; }).on('end', () => {\n${program}\n});\n`;
  await writeFile(path, text);
  await chmod(path, 0o755);
  return { path, profile: { version: 'made up', bytes: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex') } };
}
const result = (more: object = {}): string => JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'Cut out the disc.', total_cost_usd: 0.002, ...more });

async function start(chain?: Partial<ChainMeans>): Promise<void> {
  port = await new Promise((resolve, reject) => {
    const probe = createServer().once('error', reject);
    probe.listen(0, '127.0.0.1', () => { const address = probe.address(); probe.close(() => { if (address && typeof address === 'object') resolve(address.port); else reject(new Error('no port')); }); });
  });
  service = createGeneralImageWorkerService({ origin, token, port, backend: {} as GeneralImageWorkerBackend, reservationLedgerPath: join(desk, 'data', 'image-reservations.json'),
    chain: { claude: null, google: 'no key', maxCostMicros: 2_000_000, ...chain },
    runner: { available: () => Promise.resolve(true), cancel: () => Promise.resolve(), close: () => Promise.resolve() } as unknown as GeneralImageWorkerServiceOptions['runner'] });
  await service.listen();
}
const call = (path: string, body?: unknown, signal?: AbortSignal, bearer = token): Promise<Response> => fetch(`http://127.0.0.1:${port.toString()}/v1/chain/${path}`, {
  method: body === undefined ? 'GET' : 'POST', headers: { Origin: origin, Authorization: `Bearer ${bearer}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), ...(signal ? { signal } : {}),
});
async function said(response: Promise<Response>): Promise<{ status: number; body: Record<string, unknown> }> {
  const got = await response, body: unknown = await got.json();
  expect(JSON.stringify(body)).not.toContain(secret);
  return { status: got.status, body: isRecord(body) ? body : {} };
}
async function finished(key: string): ReturnType<typeof said> {
  for (;;) { const got = await said(call(`paint/${key}`)); if (got.status !== 202) return got; await new Promise((done) => { setTimeout(done, 20); }); }
}
/** The engine's own door to Google with a made-up net behind it. */
const door = (net: () => Promise<Response>) => { const post = vi.fn(net); return { post, google: createGeminiInteractions(secret, post as unknown as typeof fetch) }; };

it('asks the one command, with the pictures, without a key, and gives its answer', async () => {
  vi.stubEnv('GEMINI_API_KEY', secret);
  try {
    await start({ claude: await command(`const { content } = JSON.parse(given).message; console.log(JSON.stringify({ type: 'system' })); console.log(JSON.stringify({ ...${result()}, result: content.map((one) => one.type).join() }));`) });
    expect((await call('can', undefined, undefined, 'd'.repeat(64))).status).toBe(403);
    expect((await said(call('can'))).body).toMatchObject({ ask: true, paint: false });
    expect(await said(call('ask', question({ model: 'large' })))).toMatchObject({ status: 200, body: { text: 'image,text', usd: 0.002 } });
    const started = await readFile(join(desk, 'started'), 'utf8');
    expect(started).toContain('"--model","claude-sonnet-5-6"');
    expect(started).not.toContain(secret);
  } finally { vi.unstubAllEnvs(); }
});

it('has nothing kept of a question whose page is too short to come again at a saving, and keeps a long one', async () => {
  await start({ claude: await command(`console.log(${JSON.stringify(result())});`) });
  const kept = async (page: string): Promise<boolean> => { await said(call('ask', question({ page }))); return !(await readFile(join(desk, 'started'), 'utf8')).includes('"DISABLE_PROMPT_CACHING":"1"'); };
  expect([await kept('You steer.'), await kept('You write. '.repeat(400))]).toEqual([false, true]);
});

it('lets the command put nothing of its own behind a question of the desk, for up to there it is kept for the next one', async () => {
  await start({ claude: await command(`console.log(${JSON.stringify(result())});`) });
  const page = 'You write. '.repeat(400), started = async (more: object): Promise<string> => { expect((await said(call('ask', question({ page, ...more })))).status).toBe(200); return readFile(join(desk, 'started'), 'utf8'); };
  const step = await started({ for: 'desk', pictures: Array.from({ length: 36 }, () => ({ jpeg: small(40, 30) })) });
  for (const one of ['"CLAUDE_CODE_DISABLE_ENVIRONMENT_INFO":"1"', '"CLAUDE_CODE_DISABLE_CURRENT_DATE":"1"', '"FORCE_PROMPT_CACHING_5M":"1"']) expect(step).toContain(one);
  // None of the person's notes, settings or folders, with a short page, too.
  const short = await started({ page: 'You steer.' });
  for (const one of ['"--setting-sources",""', '"CLAUDE_CODE_DISABLE_CLAUDE_MDS":"1"', '"CLAUDE_CODE_DISABLE_AUTO_MEMORY":"1"', '"CLAUDE_CODE_DISABLE_ENVIRONMENT_INFO":"1"']) expect(short).toContain(one);
  expect(step).not.toContain('--max-budget-usd');
  expect(await started({})).toContain('--max-budget-usd');
  expect((await said(call('ask', question({ page, pictures: Array.from({ length: 13 }, () => ({ jpeg: small(40, 30) })) })))).status).toBe(400);
});

it('takes every kind of question the app asks', async () => {
  await start({ claude: await command(`console.log(${JSON.stringify(result())});`) });
  for (const what of ASKED_FOR) expect([what, (await said(call('ask', question({ for: what })))).status]).toEqual([what, 200]);
  expect((await said(call('ask', question({ for: 'anything' })))).status).toBe(400);
});

it('takes the sheet of close pairs at every size the app makes it, for that question and for no other', async () => {
  await start({ claude: await command(`console.log(${JSON.stringify(result())});`) });
  const photo = { width: 40, height: 30, data: new Uint8ClampedArray(4800).fill(200) }, box = { left: 10, top: 10, right: 20, bottom: 20 };
  const sheets = Array.from({ length: 12 }, (_, last) => sortQuestion('Clear it.', photo, photo, Array.from({ length: last + 1 }, (_one, k) => ({ n: k + 1, box })), new Uint8Array(1200)).picture);
  const largest = sheets.reduce((most, one) => (Math.max(one.width, one.height) > Math.max(most.width, most.height) ? one : most)), pictures = [{ jpeg: small(largest.width, largest.height) }];
  expect(Math.max(largest.width, largest.height)).toBeGreaterThan(1000);
  expect((await said(call('ask', question({ for: 'changes', pictures })))).status).toBe(200);
  expect((await said(call('ask', question({ for: 'result', pictures })))).status).toBe(400);
  expect((await said(call('ask', question({ for: 'changes', pictures: [{ jpeg: small(1481, 8) }] })))).status).toBe(400);
});

it('refuses another model, a large picture and too many, and starts nothing', async () => {
  await start({ claude: await command(`console.log(${JSON.stringify(result())});`) });
  for (const wrong of [{ model: 'claude-opus-5-6' }, { model: 'toString' }, { pictures: [{ jpeg: small(1001, 8) }] }, { pictures: Array.from({ length: 13 }, () => ({ jpeg: small() })) }]) {
    expect((await said(call('ask', question(wrong)))).status).toBe(400);
  }
  expect(await readdir(desk)).not.toContain('started');
});

it.each([
  ['cut off in the middle of a line', `process.stdout.write(${JSON.stringify(result().slice(0, -20))});`],
  ['whole, but the command failed', `console.log(${JSON.stringify(result())}); process.exitCode = 1;`],
  ['ended by the length limit', `console.log(${JSON.stringify(result({ stop_reason: 'max_tokens' }))});`],
  ['without its result', `console.log(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Cut out' }] } }));`],
])('gives no answer and not half of one: %s', async (_, program) => {
  await start({ claude: await command(program) });
  const got = await said(call('ask', question()));
  expect(got.status).toBe(409);
  expect(got.body).not.toHaveProperty('text');
  expect(JSON.stringify(got.body)).not.toContain('Cut out');
});

it('ends the command when the page goes away', async () => {
  await start({ claude: await command('setInterval(() => undefined, 1000);') });
  const page = new AbortController(), asking = call('ask', question(), page.signal).catch(() => null);
  const started = async (): Promise<number> => (JSON.parse(await readFile(join(desk, 'started'), 'utf8')) as { pid: number }).pid;
  const pid = await vi.waitFor(started, { timeout: 8000, interval: 20 });
  page.abort();
  await asking;
  await vi.waitFor(() => { expect(() => process.kill(pid, 0)).toThrow(); }, { timeout: 5000, interval: 20 });
});

it('paints on without the page, once for the same question, also after a restart, and tells the cost once', async () => {
  let answer = (_: Response): void => undefined;
  const { google, post } = door(() => new Promise((done) => { answer = done; })), key = await paintKey(asked), page = new AbortController();
  await start({ google });
  expect((await call(`paint/${key}`)).status).toBe(404);
  expect(await said(call('paint', paintBody(), page.signal))).toEqual({ status: 202, body: { key } });
  page.abort();
  expect((await said(call(`paint/${key}`))).status).toBe(202);
  expect((await said(call('paint', paintBody()))).status).toBe(202);
  await vi.waitFor(() => { expect(post).toHaveBeenCalledTimes(1); }, { timeout: 5000 });
  answer(reply());
  const first = await finished(key);
  expect(first).toMatchObject({ status: 200, body: { isNew: true } });
  expect(first.body.usd).toBeGreaterThan(0);
  // The journal has the same name for it, so nothing is asked under two names.
  expect(await readdir(join(desk, 'data', 'chain-paint'))).toEqual(expect.arrayContaining([`${key}.json`, `${key}.reply`, `${key}.ask`]));
  await call('paint', paintBody());
  expect((await finished(key)).body).toMatchObject({ isNew: false, usd: 0, patch: first.body.patch });
  await service?.close();
  await start({ google: 'no key' });
  expect((await finished(key)).body).toMatchObject({ isNew: false, usd: 0, patch: first.body.patch });
  expect(post).toHaveBeenCalledTimes(1);
}, 30_000);

it('lays the same paid reply over anew when something else is to stay', async () => {
  const { google, post } = door(() => Promise.resolve(reply())), key = await paintKey(asked);
  await start({ google });
  await call('paint', paintBody());
  await finished(key);
  await call('paint', paintBody({ keep: Buffer.from(packedHole(new Uint8Array(W * H))).toString('base64') }));
  expect(await finished(key)).toMatchObject({ status: 200, body: { isNew: false, usd: 0 } });
  expect((await said(call('paint', paintBody({ keep: 'AAAA' })))).status).toBe(400);
  const laid = (await finished(key)).body.patch;
  await call('paint', paintBody({ asDrawn: true }));
  const { body: { patch, usd } } = await finished(key);
  expect([patch === laid, usd]).toEqual([false, 0]);
  expect(post).toHaveBeenCalledTimes(1);
}, 30_000);

it('sends a whole photo with the others beside it, books it as that, and refuses too many of them', async () => {
  const lamp = { ...scene(false), width: W, height: H }, all = { ...asked, hole: new Uint8Array(W * H).fill(1), whole: true, others: [lamp] }, body = { hole: Buffer.from(packedHole(all.hole)).toString('base64'), whole: true };
  const { google, post } = door(() => Promise.resolve(reply())), key = await paintKey(all);
  await start({ google });
  await call('paint', paintBody({ ...body, others: [png(lamp)] }));
  expect((await finished(key)).status).toBe(200);
  const sent = JSON.parse(String((post.mock.calls[0] as unknown as [string, { body: string }])[1].body)) as { input: { type: string }[] };
  expect(sent.input.map(({ type }) => type)).toEqual(['image', 'image', 'text']);
  // The whole body, so that nothing more can go out unseen: the photo, the others, the words, and how to answer.
  expect({ ...sent, input: sent.input.map((one) => (one.type === 'image' ? { ...one, data: 'a picture' } : one)) }).toEqual({
    model: 'gemini-nano-banana-3', store: false, tools: [], generation_config: { tool_choice: 'none' }, response_format: { type: 'image', mime_type: 'image/jpeg', aspect_ratio: '5:4', image_size: '1K' },
    input: [...[0, 1].map(() => ({ type: 'image', mime_type: 'image/png', data: 'a picture' })), { type: 'text', text: expect.stringContaining(asked.words) as string }],
  });
  for (const wrong of [{ ...body, others: Array.from({ length: 5 }, () => png(lamp)) }, { others: [png(lamp)] }, { ...body, others: ['AAAA'] }]) expect((await said(call('paint', paintBody(wrong)))).status).toBe(400);
  expect(post).toHaveBeenCalledTimes(1);
}, 30_000);

it('counts a question whose reply was lost as paid, and never sends it again', async () => {
  const { google, post } = door(() => Promise.reject(new Error(`reset ${secret}`))), key = await paintKey(asked);
  await start({ google });
  await call('paint', paintBody());
  expect((await finished(key)).body.say).toContain('counts as paid');
  await call('paint', paintBody());
  // It was counted when it left: asked again it costs nothing, and says that its reply is lost.
  expect(await finished(key)).toMatchObject({ status: 409, body: { lost: true, usd: 0 } });
  expect(post).toHaveBeenCalledTimes(1);
  expect(service?.allUnconfirmedHolds?.()).toHaveLength(1);
}, 30_000);

it('sends a refused question again, and says why it was refused', async () => {
  const replies = [new Response(JSON.stringify({ error: { message: `bad ${secret}` } }), { status: 503 }), reply()];
  const { google, post } = door(() => Promise.resolve(replies.shift()!)), key = await paintKey(asked);
  await start({ google });
  await call('paint', paintBody());
  const no = await finished(key);
  expect(no).toMatchObject({ status: 409, body: { say: expect.stringContaining('out of order') as string } });
  expect(no.body).toMatchObject({ usd: 0 });
  await call('paint', paintBody());
  expect((await finished(key)).status).toBe(200);
  expect(post).toHaveBeenCalledTimes(2);
  expect(service?.allUnconfirmedHolds?.()).toHaveLength(0);
}, 30_000);

it('pays nothing for a refusal, and says whose limit it is and who can raise it', async () => {
  const refusal = (message: string): Response => new Response(JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message } }), { status: 429 });
  const replies = [refusal('Your project is temporarily rate-limited to prevent exceeding its monthly spending cap.'), refusal(`Too many. ${secret}`)], { google } = door(() => Promise.resolve(replies.shift()!)), key = await paintKey(asked);
  await start({ google });
  await call('paint', paintBody());
  const month = await finished(key);
  expect(month).toMatchObject({ status: 409, body: { usd: 0, refusal: true, say: expect.stringMatching(/^Google .*monthly spending limit.*can raise it/u) as string } });
  await call('paint', paintBody());
  const many = await finished(key);
  expect(many).toMatchObject({ status: 409, body: { usd: 0, refusal: true, say: expect.stringContaining('too many') as string } });
  expect(JSON.stringify([month, many])).not.toContain(secret);
  expect(service?.allUnconfirmedHolds?.()).toHaveLength(0);
}, 30_000);

it('without a key or with too low a limit it says so and sends nothing', async () => {
  await start();
  const can = await said(call('can'));
  expect(can.body).toMatchObject({ ask: false, paint: false, say: expect.stringContaining('no Gemini key') as string });
  expect(await said(call('paint', paintBody()))).toMatchObject({ status: 409, body: { say: expect.stringContaining('no Gemini key') as string } });
  await service?.close();
  const { google, post } = door(() => Promise.resolve(reply()));
  await start({ google, maxCostMicros: 1000 });
  await call('paint', paintBody());
  expect((await finished(await paintKey(asked))).body).toMatchObject({ usd: 0, say: expect.stringContaining('could cost more') as string });
  expect(post).not.toHaveBeenCalled();
}, 30_000);

it('reads a reply by the same limits and words as the engine\'s own service', async () => {
  expect(chainReply.MAX_CATALOG_BYTES).toBe(geminiImageService.MAX_CATALOG_BYTES);
  expect(chainReply.MAX_RESPONSE_BYTES).toBe(geminiImageService.MAX_RESPONSE_BYTES);
  expect([...chainReply.GEMINI_GENERATION_BLOCK_CODES]).toEqual([...geminiImageService.GEMINI_GENERATION_BLOCK_CODES]);
  expect(chainReply.boundedErrorBodyAllowNonOk.toString()).toBe(geminiImageService.boundedErrorBodyAllowNonOk.toString());
  expect(await chainReply.boundedErrorBodyAllowNonOk(new Response('{"error":1}'), 100)).toEqual({ payload: { error: 1 }, rawText: '{"error":1}' });
});
