// The `keys` section against a real temporary data folder with a fake `safeStorage` (a reversible
// scramble, so ciphertext never equals or contains the key). Every key here is a synthetic
// SENTINEL; every reply, thrown error, console call and on-disk byte is searched for it.

import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fsFaults = { renameFails: false };
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>();
  const rename = (async (...args: Parameters<typeof real.rename>) => {
    if (fsFaults.renameFails && String(args[0]).endsWith('.tmp')) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
    return real.rename(...args);
  }) as typeof real.rename;
  return { ...real, default: { ...real, rename }, rename };
});
vi.mock('electron', () => ({ safeStorage: {} }));

import { createRoute, type AppWindowLike, type InvokeEventLike } from '../ipcRouter';
import { createKeyStore, createSection, electronDeps, KEYS_FILE_NAME, keysSmoke, parseKeysFile, type SafeStorageLike } from './keys';

const SENTINEL = 'SENTINEL-keychain-0000111122223333';
const SENTINEL_2 = 'SENTINEL-keychain-4444555566667777';

interface FakeSafeStorage extends SafeStorageLike {
  available: boolean;
  decryptFails: boolean;
  encryptLies: boolean;
}

/** Reversible and key-free: each byte XOR 0x5a, behind a 4-byte marker. */
function fakeSafeStorage(): FakeSafeStorage {
  const fake: FakeSafeStorage = {
    available: true,
    decryptFails: false,
    encryptLies: false,
    isEncryptionAvailable: () => fake.available,
    encryptString: (plain: string) => {
      const bytes = Buffer.from(fake.encryptLies ? `${plain}x` : plain, 'utf8').map(byte => byte ^ 0x5a);
      return Buffer.concat([Buffer.from('v10:'), bytes]);
    },
    decryptString: (encrypted: Buffer) => {
      if (fake.decryptFails || encrypted.subarray(0, 4).toString() !== 'v10:') throw new Error(`Error while decrypting the ciphertext provided to safeStorage.decryptString. ${SENTINEL}`);
      return Buffer.from(encrypted.subarray(4).map(byte => byte ^ 0x5a)).toString('utf8');
    },
  };
  return fake;
}

let dir = '';
let safe: FakeSafeStorage;
const consoleCalls: unknown[][] = [];

beforeEach(() => {
  dir = mkdtempSync(nodePath.join(tmpdir(), 'gimpshop-keys-test-'));
  safe = fakeSafeStorage();
  fsFaults.renameFails = false;
  consoleCalls.length = 0;
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => { consoleCalls.push(args); });
  }
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

const keyFile = () => nodePath.join(dir, KEYS_FILE_NAME);

function makeRoute() {
  const section = createSection({ userDataPath: dir, isSmoke: false } as never, { safeStorage: safe });
  const frame = { url: 'gimpshop://app/index.html', parent: null };
  const window = {
    webContents: { mainFrame: frame, send: () => undefined, isDestroyed: () => false },
    isDestroyed: () => false,
    isMinimized: () => false,
    restore: () => undefined,
    show: () => undefined,
    focus: () => undefined,
  } as AppWindowLike;
  const route = createRoute({ getWindow: () => window, sections: { names: ['window', 'keys'], sections: new Map([['keys', section]]) } });
  const trusted: InvokeEventLike = { sender: window.webContents, senderFrame: frame };
  const replies: unknown[] = [];
  const call = async (channel: string, payload: unknown, event: InvokeEventLike = trusted): Promise<unknown> => {
    const reply = await route(channel, event, payload);
    replies.push(reply);
    return reply;
  };
  return { call, replies, window, section };
}

/** Everything a key could escape into, outside the one `keys.get` reply that must carry it. */
function expectNoSentinel(texts: readonly unknown[]): void {
  for (const text of texts) {
    const serialized = JSON.stringify(text) ?? String(text);
    expect(serialized.includes('SENTINEL')).toBe(false);
  }
}

describe('keys section: encrypted store in <userData>/provider-keys.json', () => {
  it('round-trips through the router; only ciphertext reaches disk, 0600', async () => {
    const { call, replies } = makeRoute();
    expect(await call('keys.list', {})).toEqual({ ok: true, value: { providers: [] } });
    expect(await call('keys.get', { provider: 'openai' })).toEqual({ ok: true, value: { value: null } });
    expect(await call('keys.set', { provider: 'openai', value: SENTINEL })).toEqual({ ok: true, value: null });
    expect(await call('keys.set', { provider: 'gemini', value: SENTINEL_2 })).toEqual({ ok: true, value: null });
    expect(await call('keys.list', {})).toEqual({ ok: true, value: { providers: ['openai', 'gemini'] } });
    expect(await call('keys.get', { provider: 'openai' })).toEqual({ ok: true, value: { value: SENTINEL } });

    const text = readFileSync(keyFile(), 'utf8');
    expect(text.includes('SENTINEL')).toBe(false);
    expect(Object.keys(parseKeysFile(text) ?? {})).toEqual(['openai', 'gemini']);
    expect(statSync(keyFile()).mode & 0o777).toBe(0o600);
    expect(readdirSync(dir).filter(name => name.endsWith('.tmp'))).toEqual([]);

    expect(await call('keys.forget', { provider: 'openai' })).toEqual({ ok: true, value: null });
    expect(await call('keys.get', { provider: 'openai' })).toEqual({ ok: true, value: { value: null } });
    expect(await call('keys.list', {})).toEqual({ ok: true, value: { providers: ['gemini'] } });
    // Only the one get reply carried a key; nothing else did.
    expectNoSentinel(replies.filter(reply => !JSON.stringify(reply).includes(`"value":"SENTINEL`)));
    expectNoSentinel(consoleCalls);
  });

  it('answers unavailable and never writes plaintext when encryption is unavailable', async () => {
    safe.available = false;
    const { call } = makeRoute();
    expect(await call('keys.set', { provider: 'openai', value: SENTINEL })).toEqual({ ok: false, code: 'unavailable' });
    expect(await call('keys.get', { provider: 'openai' })).toEqual({ ok: false, code: 'unavailable' });
    expect(await call('keys.list', {})).toEqual({ ok: false, code: 'unavailable' });
    expect(existsSync(keyFile())).toBe(false);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('refuses to store a ciphertext that does not decrypt back to the key', async () => {
    safe.encryptLies = true;
    const { call } = makeRoute();
    expect(await call('keys.set', { provider: 'openai', value: SENTINEL })).toEqual({ ok: false, code: 'unavailable' });
    expect(existsSync(keyFile())).toBe(false);
  });

  it('a ciphertext that no longer decrypts (rebuilt identity) answers unavailable, is not listed, and can be replaced', async () => {
    const { call, replies } = makeRoute();
    await call('keys.set', { provider: 'openai', value: SENTINEL });
    safe.decryptFails = true;
    expect(await call('keys.get', { provider: 'openai' })).toEqual({ ok: false, code: 'unavailable' });
    expect(await call('keys.list', {})).toEqual({ ok: true, value: { providers: [] } });
    safe.decryptFails = false;
    expect(await call('keys.set', { provider: 'openai', value: SENTINEL_2 })).toEqual({ ok: true, value: null });
    expect(await call('keys.get', { provider: 'openai' })).toEqual({ ok: true, value: { value: SENTINEL_2 } });
    // The decrypt error's own message carried a sentinel; no reply did.
    expectNoSentinel(replies.slice(0, 3));
  });

  it('a corrupt file fails closed and is moved aside, never deleted, before the next write', async () => {
    writeFileSync(keyFile(), '{"version":1,"keys":{"openai":"not base64!"}}', { mode: 0o600 });
    const { call } = makeRoute();
    expect(await call('keys.list', {})).toEqual({ ok: true, value: { providers: [] } });
    expect(await call('keys.get', { provider: 'openai' })).toEqual({ ok: true, value: { value: null } });
    expect(await call('keys.set', { provider: 'gemini', value: SENTINEL })).toEqual({ ok: true, value: null });
    const aside = readdirSync(dir).filter(name => name.startsWith(`${KEYS_FILE_NAME}.corrupt-`));
    expect(aside).toHaveLength(1);
    expect(readFileSync(nodePath.join(dir, aside[0]!), 'utf8')).toContain('not base64!');
    expect(await call('keys.list', {})).toEqual({ ok: true, value: { providers: ['gemini'] } });
  });

  it.each([
    ['not json', '{'],
    ['wrong version', '{"version":2,"keys":{}}'],
    ['extra field', '{"version":1,"keys":{},"plain":"x"}'],
    ['unsafe provider name', '{"version":1,"keys":{"__proto__":"AAAA"}}'],
    ['malformed provider name', '{"version":1,"keys":{"Other Name":"AAAA"}}'],
    ['array keys', '{"version":1,"keys":[]}'],
  ])('parseKeysFile refuses %s', (_name, text) => {
    expect(parseKeysFile(text)).toBeNull();
  });

  it('a provider this build does not know (a newer build wrote it) is kept, not treated as corrupt', async () => {
    // Fix round 1: a file from a build with one more provider used to read as empty and be moved aside.
    const first = makeRoute();
    await first.call('keys.set', { provider: 'openai', value: SENTINEL });
    const written = JSON.parse(readFileSync(keyFile(), 'utf8')) as { version: number; keys: Record<string, string> };
    const futureCiphertext = safe.encryptString('SENTINEL-keychain-future-provider').toString('base64');
    writeFileSync(keyFile(), JSON.stringify({ version: 1, keys: { ...written.keys, 'future-provider': futureCiphertext } }), { mode: 0o600 });

    const store = createKeyStore(dir, safe);
    expect(await store.list()).toEqual(['openai']);
    await store.set('gemini', SENTINEL_2);
    expect(await store.get('openai')).toBe(SENTINEL);
    expect(await store.get('gemini')).toBe(SENTINEL_2);
    await store.forget('gemini');
    expect(await store.get('openai')).toBe(SENTINEL);

    expect(readdirSync(dir).filter(name => name.includes('.corrupt-'))).toEqual([]);
    const after = JSON.parse(readFileSync(keyFile(), 'utf8')) as { keys: Record<string, string> };
    expect(after.keys['future-provider']).toBe(futureCiphertext);
    expect(Object.keys(parseKeysFile(readFileSync(keyFile(), 'utf8')) ?? { missing: true })).toEqual(['openai']);
    expect(readFileSync(keyFile(), 'utf8').includes('SENTINEL')).toBe(false);
    expectNoSentinel(first.replies);
    expectNoSentinel(consoleCalls);
  });

  it('a write that fails before the rename leaves the previous file whole and answers failed', async () => {
    const { call } = makeRoute();
    await call('keys.set', { provider: 'openai', value: SENTINEL });
    const before = readFileSync(keyFile(), 'utf8');
    fsFaults.renameFails = true;
    expect(await call('keys.set', { provider: 'gemini', value: SENTINEL_2 })).toEqual({ ok: false, code: 'failed' });
    expect(readFileSync(keyFile(), 'utf8')).toBe(before);
    expect(readdirSync(dir).filter(name => name.endsWith('.tmp'))).toEqual([]);
    fsFaults.renameFails = false;
    expect(await call('keys.get', { provider: 'openai' })).toEqual({ ok: true, value: { value: SENTINEL } });
  });

  it('a leftover temp file from a crash is ignored', async () => {
    const { call } = makeRoute();
    await call('keys.set', { provider: 'openai', value: SENTINEL });
    writeFileSync(`${keyFile()}.deadbeefdeadbeef.tmp`, '{"version":1,"keys":{"openai":"', { mode: 0o600 });
    expect(await call('keys.get', { provider: 'openai' })).toEqual({ ok: true, value: { value: SENTINEL } });
  });

  it('serialises concurrent writes so neither is lost', async () => {
    const store = createKeyStore(dir, safe);
    await Promise.all([store.set('openai', SENTINEL), store.set('gemini', SENTINEL_2)]);
    expect(await store.list()).toEqual(['openai', 'gemini']);
  });

  it('refuses keys.get from a subframe (the capability srcdoc iframe) and from another sender', async () => {
    const { call, window } = makeRoute();
    await call('keys.set', { provider: 'openai', value: SENTINEL });
    const subframe = { url: 'gimpshop://app/index.html', parent: window.webContents.mainFrame };
    expect(await call('keys.get', { provider: 'openai' }, { sender: window.webContents, senderFrame: subframe })).toEqual({ ok: false, code: 'denied' });
    const srcdoc = { url: 'about:srcdoc', parent: window.webContents.mainFrame };
    expect(await call('keys.get', { provider: 'openai' }, { sender: window.webContents, senderFrame: srcdoc })).toEqual({ ok: false, code: 'denied' });
    expect(await call('keys.get', { provider: 'openai' }, { sender: {}, senderFrame: window.webContents.mainFrame as never })).toEqual({ ok: false, code: 'denied' });
  });

  it('a malformed set never echoes the value in its reply', async () => {
    const { call, replies } = makeRoute();
    await call('keys.set', { provider: 'openai', value: `${SENTINEL} with space` });
    await call('keys.set', { provider: 'nobody', value: SENTINEL });
    expect(replies).toEqual([{ ok: false, code: 'bad-request' }, { ok: false, code: 'bad-request' }]);
    expect(existsSync(keyFile())).toBe(false);
  });

  it('smoke round-trips a synthetic key in its own folder and reads back an earlier run', async () => {
    const smokeDir = nodePath.join(dir, 'keys-smoke');
    expect(await keysSmoke(safe, smokeDir)).toEqual({ 'encryption-available': true, 'round-trip': true });
    expect(await keysSmoke(safe, smokeDir)).toEqual({ 'encryption-available': true, 'earlier-entry-readable': true, 'round-trip': true });
    safe.decryptFails = true;
    expect((await keysSmoke(safe, smokeDir))['earlier-entry-readable']).toBe(false);
    expect(existsSync(keyFile())).toBe(false);
  });

  it('a smoke run uses the mock keychain, so it never reaches the login Keychain or waits on its dialog', () => {
    const appendSwitch = vi.fn();
    const electron = { safeStorage: safe, app: { commandLine: { appendSwitch } } };
    expect(electronDeps(false, electron).safeStorage).toBe(safe);
    expect(appendSwitch).not.toHaveBeenCalled();
    electronDeps(true, electron);
    expect(appendSwitch).toHaveBeenCalledWith('use-mock-keychain');
  });

  it('the section runs smoke checks only under --smoke', async () => {
    const quiet = createSection({ userDataPath: dir, isSmoke: false } as never, { safeStorage: safe });
    expect(await quiet.smoke?.()).toEqual({});
    expect(readdirSync(dir)).toEqual([]);
  });
});

describe('keys.describe: the last four characters only', () => {
  it('answers each stored key\'s last four characters, in contract order', async () => {
    const { call, replies } = makeRoute();
    expect(await call('keys.describe', {})).toEqual({ ok: true, value: { providers: [] } });
    await call('keys.set', { provider: 'gemini', value: `${SENTINEL_2}_x-Z9` });
    await call('keys.set', { provider: 'openai', value: SENTINEL });
    expect(await call('keys.describe', {})).toEqual({ ok: true, value: { providers: [{ provider: 'openai', hint: '3333' }, { provider: 'gemini', hint: '_x-Z9'.slice(-4) }] } });
    expectNoSentinel(replies);
    expectNoSentinel(consoleCalls);
  });

  it('leaves out a key whose last four characters are not [A-Za-z0-9_-]', async () => {
    const { call } = makeRoute();
    await call('keys.set', { provider: 'openai', value: `${SENTINEL}.abc` });
    await call('keys.set', { provider: 'gemini', value: SENTINEL_2 });
    expect(await call('keys.describe', {})).toEqual({ ok: true, value: { providers: [{ provider: 'gemini', hint: '7777' }] } });
  });

  it('leaves out an entry that no longer decrypts, as list does', async () => {
    const { call } = makeRoute();
    await call('keys.set', { provider: 'openai', value: SENTINEL });
    await call('keys.set', { provider: 'gemini', value: SENTINEL_2 });
    // Corrupt only the openai ciphertext's marker, so it alone stops decrypting.
    const file = JSON.parse(readFileSync(keyFile(), 'utf8')) as { version: number; keys: Record<string, string> };
    file.keys.openai = Buffer.from('v11:zzzz').toString('base64');
    writeFileSync(keyFile(), JSON.stringify(file));
    expect(await call('keys.list', {})).toEqual({ ok: true, value: { providers: ['gemini'] } });
    expect(await call('keys.describe', {})).toEqual({ ok: true, value: { providers: [{ provider: 'gemini', hint: '7777' }] } });
    safe.decryptFails = true;
    expect(await call('keys.describe', {})).toEqual({ ok: true, value: { providers: [] } });
  });

  it('answers unavailable without encryption', async () => {
    const { call } = makeRoute();
    safe.available = false;
    expect(await call('keys.describe', {})).toEqual({ ok: false, code: 'unavailable' });
  });
});
