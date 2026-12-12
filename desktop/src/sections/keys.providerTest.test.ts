// `keys.test`: a $0 check of a stored key. A fake fetch records every URL and header; the key is a synthetic
// SENTINEL that may appear in exactly one place, the provider's named header, and nowhere else (URL, reply, log).

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ safeStorage: {} }));

import { createRoute, type AppWindowLike, type InvokeEventLike } from '../ipcRouter';
import { createSection, KEY_TEST_MIN_INTERVAL_MS, type KeyTestFetch, type SafeStorageLike } from './keys';

const OPENAI_KEY = 'sk-SENTINEL-openai-0000111122223333';
const GEMINI_KEY = 'AIzaSENTINEL-gemini-44445555666677';

const plainSafeStorage: SafeStorageLike = {
  isEncryptionAvailable: () => true,
  encryptString: (plain: string) => Buffer.from(`v10:${Buffer.from(plain).toString('hex')}`),
  decryptString: (encrypted: Buffer) => Buffer.from(encrypted.toString().slice(4), 'hex').toString(),
};

interface Sent { readonly url: string; readonly headers: Readonly<Record<string, string>>; readonly init: Parameters<KeyTestFetch>[1] }

let dir = '';
let clock = 0;
let sent: Sent[] = [];
let answer: () => Promise<{ status: number }> = () => Promise.resolve({ status: 200 });
let bodyReads = 0;
const consoleCalls: unknown[][] = [];

const fakeFetch: KeyTestFetch = async (url, init) => {
  sent.push({ url, headers: { ...init.headers }, init });
  const { status } = await answer();
  return {
    status,
    // A body whose only allowed use is cancel; any read would count.
    body: { cancel: () => Promise.resolve(), getReader: () => { bodyReads += 1; throw new Error('read'); } } as never,
    statusText: `status text ${OPENAI_KEY}`,
    text: () => { bodyReads += 1; return Promise.resolve(`body ${OPENAI_KEY}`); },
    json: () => { bodyReads += 1; return Promise.resolve({ error: OPENAI_KEY }); },
  } as never;
};

beforeEach(() => {
  dir = mkdtempSync(nodePath.join(tmpdir(), 'gimpshop-keytest-'));
  clock = 1_000_000;
  sent = [];
  bodyReads = 0;
  answer = () => Promise.resolve({ status: 200 });
  consoleCalls.length = 0;
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => { consoleCalls.push(args); });
  }
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

function makeRoute() {
  const section = createSection({ userDataPath: dir, isSmoke: false } as never, { safeStorage: plainSafeStorage, fetch: fakeFetch, now: () => clock });
  const frame = { url: 'gimpshop://app/index.html', parent: null };
  const window = {
    webContents: { mainFrame: frame, send: () => undefined, isDestroyed: () => false },
    isDestroyed: () => false, isMinimized: () => false, restore: () => undefined, show: () => undefined, focus: () => undefined,
  } as AppWindowLike;
  const route = createRoute({ getWindow: () => window, sections: { names: ['window', 'keys'], sections: new Map([['keys', section]]) } });
  const trusted: InvokeEventLike = { sender: window.webContents, senderFrame: frame };
  const replies: unknown[] = [];
  const call = async (channel: string, payload: unknown): Promise<unknown> => {
    const reply = await route(channel, trusted, payload);
    replies.push(reply);
    return reply;
  };
  return { call, replies };
}

async function stored() {
  const route = makeRoute();
  await route.call('keys.set', { provider: 'openai', value: OPENAI_KEY });
  await route.call('keys.set', { provider: 'gemini', value: GEMINI_KEY });
  route.replies.length = 0;
  return route;
}

function expectNoSentinel(values: readonly unknown[]): void {
  for (const value of values) expect((JSON.stringify(value) ?? String(value)).includes('SENTINEL')).toBe(false);
}

describe('keys.test: the request', () => {
  it('OpenAI: GET /v1/models with the key only in Authorization: Bearer', async () => {
    const { call } = await stored();
    expect(await call('keys.test', { provider: 'openai' })).toEqual({ ok: true, value: { result: 'ok' } });
    expect(sent).toHaveLength(1);
    const [request] = sent;
    expect(request!.url).toBe('https://api.openai.com/v1/models');
    expect(request!.url.includes('SENTINEL')).toBe(false);
    expect(request!.headers).toEqual({ Authorization: `Bearer ${OPENAI_KEY}` });
    expect(request!.init.method).toBe('GET');
    expect(request!.init.redirect).toBe('error');
    expect(request!.init.credentials).toBe('omit');
    expect(request!.init.signal).toBeInstanceOf(AbortSignal);
    expect(Object.keys(request!.headers).some(name => name.toLowerCase() === 'user-agent')).toBe(false);
  });

  it('Gemini: GET v1beta/models?pageSize=1 with the key only in x-goog-api-key, never in the URL', async () => {
    const { call } = await stored();
    expect(await call('keys.test', { provider: 'gemini' })).toEqual({ ok: true, value: { result: 'ok' } });
    expect(sent).toHaveLength(1);
    const [request] = sent;
    expect(request!.url).toBe('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1');
    expect(request!.url.includes('SENTINEL')).toBe(false);
    expect(new URL(request!.url).searchParams.has('key')).toBe(false);
    expect(request!.headers).toEqual({ 'x-goog-api-key': GEMINI_KEY });
    expect(request!.init.redirect).toBe('error');
    expect(request!.init.credentials).toBe('omit');
  });
});

describe('keys.test: the result', () => {
  const cases: readonly [string, number, string][] = [
    ['openai', 200, 'ok'], ['openai', 401, 'rejected'], ['openai', 403, 'rejected'], ['openai', 400, 'failed'],
    ['openai', 429, 'rate-limited'], ['openai', 500, 'failed'], ['openai', 302, 'failed'],
    ['gemini', 200, 'ok'], ['gemini', 400, 'rejected'], ['gemini', 401, 'rejected'], ['gemini', 403, 'rejected'],
    ['gemini', 429, 'rate-limited'], ['gemini', 503, 'failed'],
  ];
  it.each(cases)('%s %i answers %s, and the reply is exactly { result }', async (provider, status, result) => {
    const { call, replies } = await stored();
    answer = () => Promise.resolve({ status });
    const reply = await call('keys.test', { provider }) as { ok: boolean; value: Record<string, unknown> };
    expect(reply).toEqual({ ok: true, value: { result } });
    expect(Object.keys(reply.value)).toEqual(['result']);
    expect(bodyReads).toBe(0);
    expectNoSentinel(replies);
    expectNoSentinel(consoleCalls);
  });

  it('a thrown fetch (network, redirect, timeout) answers unreachable, with no key anywhere', async () => {
    const { call, replies } = await stored();
    answer = () => Promise.reject(new Error(`connect ECONNREFUSED ${OPENAI_KEY}`));
    expect(await call('keys.test', { provider: 'openai' })).toEqual({ ok: true, value: { result: 'unreachable' } });
    clock += KEY_TEST_MIN_INTERVAL_MS;
    answer = () => Promise.reject(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
    expect(await call('keys.test', { provider: 'openai' })).toEqual({ ok: true, value: { result: 'unreachable' } });
    expectNoSentinel(replies);
    expectNoSentinel(consoleCalls);
  });

  it('a second test within 5 s makes no request and answers rate-limited; after 5 s it runs again', async () => {
    const { call } = await stored();
    await call('keys.test', { provider: 'openai' });
    expect(sent).toHaveLength(1);
    clock += KEY_TEST_MIN_INTERVAL_MS - 1;
    expect(await call('keys.test', { provider: 'openai' })).toEqual({ ok: true, value: { result: 'rate-limited' } });
    expect(sent).toHaveLength(1);
    // The other provider has its own window.
    expect(await call('keys.test', { provider: 'gemini' })).toEqual({ ok: true, value: { result: 'ok' } });
    expect(sent).toHaveLength(2);
    clock += 1;
    expect(await call('keys.test', { provider: 'openai' })).toEqual({ ok: true, value: { result: 'ok' } });
    expect(sent).toHaveLength(3);
  });

  it('no stored key answers not-found without a request', async () => {
    const { call } = makeRoute();
    expect(await call('keys.test', { provider: 'gemini' })).toEqual({ ok: false, code: 'not-found' });
    expect(sent).toHaveLength(0);
  });

  it('refuses an unknown provider at the contract, with no request', async () => {
    const { call } = await stored();
    expect(await call('keys.test', { provider: 'anthropic' })).toEqual({ ok: false, code: 'bad-request' });
    expect(sent).toHaveLength(0);
  });

  it('without a fetch (no Electron net) answers unavailable', async () => {
    const section = createSection({ userDataPath: dir, isSmoke: false } as never, { safeStorage: plainSafeStorage });
    await expect(Promise.resolve().then(() => section.handlers['keys.test']!({ provider: 'openai' }))).rejects.toMatchObject({ desktopCode: 'unavailable' });
    expect(sent).toHaveLength(0);
  });
});
