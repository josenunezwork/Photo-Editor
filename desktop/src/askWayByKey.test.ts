// Ask by the person's own key, through the real router and the real key store in a throwaway folder, against a server of its
// own on this Mac. The key is made up; every reply, event, console line and file is searched for it.

import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ safeStorage: {} }));

import { ASK_WAY_FILE, readAskWay } from '../../scripts/claudeKey/askWayChoice';
import { parseRequest } from '../../src/lib/platform/host/desktopBridgeContract';
import { createEmitter, createRoute, type AppWindowLike } from './ipcRouter';
import { createSection, KEYS_FILE_NAME, type SafeStorageLike } from './sections/keys';

const KEY = 'sk-ant-test-made-up-0000', JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
const id = (n: number): string => n.toString(16).padStart(32, '0');
/** Not the key, and not readable as it: each byte is changed. */
const safeStorage: SafeStorageLike = {
  isEncryptionAvailable: () => true,
  encryptString: (plain) => Buffer.from(plain, 'utf8').map((byte) => byte ^ 0x5a) as Buffer,
  decryptString: (hidden) => Buffer.from(hidden.map((byte) => byte ^ 0x5a)).toString('utf8'),
};
const written = (usage: object, text = 'Hello.'): string => [
  { type: 'message_start', message: { usage: { input_tokens: 0, output_tokens: 1 } } }, { type: 'content_block_delta', delta: { type: 'text_delta', text } },
  { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage }, { type: 'message_stop' },
].map((one) => `data: ${JSON.stringify(one)}\n\n`).join('');

let folder = '', address = '', answer: (response: ServerResponse, body: string) => void, sent: { key: unknown; body: string }[] = [], shut: () => void;
const said: unknown[] = [];
beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'ask-way-by-key-'));
  sent = [];
  said.length = 0;
  answer = (response) => { response.end(written({ output_tokens: 10 })); };
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, method).mockImplementation((...all: unknown[]) => { said.push(all); });
  const server = createServer((request, response) => {
    let body = '';
    request.setEncoding('utf8').on('data', (piece: string) => { body += piece; }).on('end', () => { sent.push({ key: request.headers['x-api-key'], body }); answer(response, body); });
  });
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
  shut = () => { server.closeAllConnections(); server.close(); };
  address = `http://127.0.0.1:${(server.address() as AddressInfo).port.toString()}`;
  vi.stubEnv('GIMPSHOP_CLAUDE_API', address);
  vi.stubEnv('ANTHROPIC_API_KEY', undefined);
});
afterEach(() => { shut(); vi.unstubAllEnvs(); vi.restoreAllMocks(); rmSync(folder, { recursive: true, force: true }); });

type Reply = { readonly ok: true; readonly value: Readonly<Record<string, unknown>> } | { readonly ok: false; readonly code: string };
function app() {
  const frame = { url: 'gimpshop://app/index.html', parent: null }, window = {
    webContents: { mainFrame: frame, send: (...all: unknown[]) => { said.push(all); }, isDestroyed: () => false },
    isDestroyed: () => false, isMinimized: () => false, restore: () => undefined, show: () => undefined, focus: () => undefined,
  } as AppWindowLike;
  const section = createSection({ userDataPath: folder, isSmoke: false, isPackaged: false, getWindow: () => window, emit: createEmitter(() => window) }, { safeStorage, fetch: (url, init) => fetch(url, init) });
  const route = createRoute({ getWindow: () => window, sections: { names: ['window', 'keys'], sections: new Map([['keys', section]]) } });
  const call = async (channel: string, payload: unknown = {}): Promise<Reply> => { const reply = await route(channel, { sender: window.webContents, senderFrame: frame }, payload) as Reply; said.push(reply); return reply; };
  let count = 1000;
  const ask = (more: object = {}): Promise<Reply> => call('askWay.ask', { runId: id((count += 1)), wish: id(1), mostUsd: 0.5, model: 'claude-sonnet-5-6', system: 'The page.', prompt: 'A wish.', timeoutMs: 2000, ...more });
  return { section, call, ask };
}
const withKey = async (way: 'plan' | 'key' | null) => { const one = app(); await one.call('askWay.saveKey', { value: KEY }); if (way) await one.call('askWay.choose', { way }); return one; };
const usdOf = (reply: Reply): number => (reply.ok ? reply.value.usd as number : NaN);

it('gives the page nothing of the key but its last four characters, whatever it calls and whatever the other side says', async () => {
  const { call, ask } = await withKey('key');
  await ask({ pieces: true, images: [JPEG] });
  answer = (response) => { response.writeHead(400, { 'x-echo': KEY }).end(`{"error":{"message":"bad key ${KEY}"}}`); };
  await ask();
  for (const channel of ['keys.get', 'keys.test', 'keys.forget']) expect(await call(channel, { provider: 'claude' }), channel).toEqual({ ok: false, code: 'bad-request' });
  expect(await call('keys.set', { provider: 'claude', value: KEY })).toMatchObject({ ok: false });
  expect([await call('keys.list'), await call('keys.describe')]).toEqual([{ ok: true, value: { providers: [] } }, { ok: true, value: { providers: [] } }]);
  expect(await call('askWay.state')).toEqual({ ok: true, value: { chosen: 'key', hasKey: true, hint: '0000' } });
  await call('askWay.testKey');
  await call('askWay.saveKey', { value: `${KEY} ` });
  vi.stubEnv('GIMPSHOP_CLAUDE_API', 'https://evil.example');
  await app().ask();
  const all = JSON.stringify(said) + readdirSync(folder).map((name) => readFileSync(join(folder, name), 'utf8')).join('\n');
  expect(all).toContain('Hello.');
  expect(all).not.toContain(KEY);
  expect(all).not.toContain(Buffer.from(KEY).toString('base64'));
  expect(sent.length).toBeGreaterThan(1);
  expect(sent.every(({ body, key }) => key === KEY && !body.includes(KEY))).toBe(true);
});

it.each<[string, (() => void) | null]>([
  ['the plan is chosen', null],
  ['nobody has chosen', () => { rmSync(join(folder, ASK_WAY_FILE)); }],
  ...['', '{', 'null', '[]', '"key"', '{"way":"KEY"}', '{"way":["key"]}', '{"chosen":"key"}'].map((text): [string, () => void] => [`the saved choice is damaged: ${text}`, () => { writeFileSync(join(folder, ASK_WAY_FILE), text); }]),
])('sends nothing with the key while %s', async (_name, spoil) => {
  const { ask } = await withKey('plan');
  spoil?.();
  expect(await ask()).toMatchObject({ ok: true, value: { usd: 0 } });
  expect(sent).toEqual([]);
});

it('takes the later questions of one wish too, whose words are longer than the router takes as text', async () => {
  const { ask } = await withKey('key'), prompt = `${'ä letter – '.repeat(6000)}The end.`, system = 'A page. '.repeat(4000);
  const asked = parseRequest('askWay.ask', { runId: id(7), wish: id(7), mostUsd: 2, model: 'claude-sonnet-5-6', system, prompt, timeoutMs: 2000 });
  expect(await ask({ system, prompt })).toEqual({ ok: false, code: 'too-large' });
  expect(await ask(asked.ok ? asked.value : {})).toMatchObject({ ok: true, value: { text: 'Hello.' } });
  const body = JSON.parse(sent[0]!.body) as { system: { text: string }[]; messages: { content: { text: string }[] }[] };
  expect([body.system[0]!.text, body.messages[0]!.content[0]!.text]).toEqual([system, prompt]);
  // Not text, or longer than any question: refused before anything is sent.
  for (const wrong of [new Uint8Array([0xff, 0xfe]), new Uint8Array(180_001).fill(65), new Uint8Array(0)]) expect(await ask({ prompt: wrong })).toEqual({ ok: false, code: 'bad-request' });
  expect(sent).toHaveLength(1);
});

it('sends nothing more once the choice is the plan again in the middle of a wish, and takes “once” for that one question alone', async () => {
  const { ask, call } = await withKey('key');
  await ask();
  await call('askWay.choose', { way: 'plan' });
  await ask();
  expect(sent).toHaveLength(1);
  await ask({ once: true });
  await ask();
  expect([sent.length, readAskWay(folder)]).toEqual([2, 'plan']);
});

it('does not make the key the choice by saving it, nor send with one that is gone', async () => {
  const { ask, call } = await withKey(null);
  expect(await call('askWay.state')).toMatchObject({ value: { chosen: null, hasKey: true } });
  await ask();
  await call('askWay.choose', { way: 'key' });
  await call('askWay.forgetKey');
  expect(await ask()).toEqual({ ok: true, value: { why: 'no-key', usd: 0 } });
  expect(sent).toEqual([]);
  expect(readFileSync(join(folder, KEYS_FILE_NAME), 'utf8')).not.toContain('claude');
});

/** Each question costs all it may. */
const dear = (): void => { answer = (response, body) => { response.end(written({ output_tokens: (JSON.parse(body) as { max_tokens: number }).max_tokens })); }; };

it('holds a wish to the first limit it named, and every wish to two dollars', async () => {
  const { ask } = await withKey('key');
  dear();
  const first = await Promise.all(Array.from({ length: 6 }, (_one, n) => ask({ mostUsd: n === 0 ? 0.2 : 100 })));
  expect(first.reduce((sum, one) => sum + usdOf(one), 0)).toBeLessThanOrEqual(0.2);
  const large = await Promise.all(Array.from({ length: 30 }, () => ask({ wish: id(2), mostUsd: 1e9 })));
  expect(large.reduce((sum, one) => sum + usdOf(one), 0)).toBeLessThanOrEqual(2);
});

it('does not give a wish its money a second time after many others', async () => {
  const { ask } = await withKey('key');
  dear();
  const before = usdOf(await ask({ mostUsd: 0.1 }));
  for (let n = 0; n < 64; n += 1) await ask({ wish: id(100 + n), mostUsd: 0.000001 });
  expect(before + usdOf(await ask({ mostUsd: 0.1 }))).toBeLessThanOrEqual(0.1);
});

it('sends one question for one id', async () => {
  const { ask } = await withKey('key'), both = await Promise.all([ask({ runId: id(5) }), ask({ runId: id(5) })]);
  expect(both.map((one) => (one.ok ? 'ok' : one.code)).sort()).toEqual(['exists', 'ok']);
  expect(sent).toHaveLength(1);
});

it.each(['askWay.cancel', 'pageGone', 'stop'] as const)('ends a question that hangs, at %s, and leaves no line open', async (how) => {
  const { ask, call, section } = await withKey('key');
  let isShut = false;
  answer = (response) => { response.on('close', () => { isShut = true; }); response.write('data: {}\n\n'); };
  const waiting = [ask({ runId: id(7) }), ...(how === 'askWay.cancel' ? [] : Array.from({ length: 14 }, () => ask({ model: 'claude-haiku-5-5' })))];
  await vi.waitFor(() => { expect(sent.length).toBe(how === 'askWay.cancel' ? 1 : 12); });
  if (how === 'askWay.cancel') await call(how, { runId: id(7) }); else await section[how]?.();
  for (const one of await Promise.all(waiting)) expect(one).toMatchObject({ ok: true, value: { why: 'cancelled' } });
  await vi.waitFor(() => { expect(isShut).toBe(true); });
  expect(sent.length).toBeLessThanOrEqual(12);
});
