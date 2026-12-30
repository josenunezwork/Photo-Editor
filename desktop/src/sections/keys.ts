// The `keys` section: the person's BYO provider keys, held by main instead of the page's IndexedDB.
//
// - Each key is encrypted with Electron `safeStorage`, whose own encryption key lives in the macOS
//   login Keychain ("<app> Safe Storage"), and only the ciphertext (base64) is written, to
//   `<userData>/provider-keys.json`: 0600, atomic (temp file, fsync, rename). Copying the profile
//   folder copies ciphertext only.
// - `safeStorage.isEncryptionAvailable()` false answers `unavailable`. There is no plaintext fallback.
// - A ciphertext that no longer decrypts (an ad-hoc rebuild changed the app's identity, or the
//   Keychain item was removed) answers `unavailable` on `get` and is left out of `list`: the person
//   re-enters the key, and `set` overwrites the entry. It never crashes main.
// - A file that does not parse fails closed (no keys) and is moved aside, never deleted, before the
//   next write.
// - An entry for a provider this build does not know (a newer build wrote it) is not corruption: it
//   is ignored on read and written back unchanged, so the format stays additive and no key is lost.
// - Every failure is a contract code. A key value, a ciphertext or a path never crosses IPC in an
//   error, and nothing here logs.
//
// Who may call: `keys.set` and `keys.forget` answer the settings screen (and the one-time move of
// the page's own stored keys); `keys.get` answers the existing provider turn's read. The router has
// already refused any sender that is not the app window's main frame (ADR 0263).
//
// Spike (docs/adr/0265-draft-adr-provider-keys-on-desktop-live-in-the-shell.md): Keychain items written directly through
// `/usr/bin/security add-generic-password` take the secret either in argv (`-w <secret>`, visible to
// `ps`) or from an interactive tty prompt; the native API needs a native module. `safeStorage` needs
// neither, so it is the one used.

import { randomBytes } from 'node:crypto';
import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';

import {
  DESKTOP_KEY_PROVIDERS,
  DESKTOP_MAX_KEY_LENGTH,
  DESKTOP_MIN_KEY_LENGTH,
  type DESKTOP_KEY_TEST_RESULTS,
  type DesktopKeyHint,
  type DesktopKeyProvider,
} from '../../../src/lib/platform/host/desktopBridgeContract';
import { askWayHandlers, claudeTestUrl } from '../askWayByKey';
import { writeFileAtomic } from '../folderGrants';
import { DesktopSectionError, type DesktopSection, type SectionContext } from '../ipcRouter';

export const KEYS_FILE_NAME = 'provider-keys.json';
export const KEYS_FILE_VERSION = 1;
/** A ciphertext's base64 length bound: a 512-character key encrypts to well under this. */
const MAX_CIPHERTEXT_BASE64 = 8192;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/u;
const FORBIDDEN_KEY_CHARACTER = /[\s\p{Cc}\p{Cf}]/u;
/** The shape any provider name, known or from a newer build, must have. Rules out `__proto__`. */
const PROVIDER_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/u;

/** The part of Electron's `safeStorage` this section uses. */
export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

/** The part of `fetch` (Electron `net.fetch` in the app) the key test uses. */
export type KeyTestFetch = (url: string, init: {
  readonly method: 'GET';
  readonly headers: Readonly<Record<string, string>>;
  readonly redirect: 'error';
  readonly credentials: 'omit';
  readonly signal: AbortSignal;
}) => Promise<{ readonly status: number; readonly body?: { cancel(): Promise<void> } | null }>;

export interface KeysDeps {
  readonly safeStorage: SafeStorageLike;
  /** Defaults to Electron `net.fetch`. */
  readonly fetch?: KeyTestFetch;
  /** Milliseconds; defaults to `Date.now`. */
  readonly now?: () => number;
}

function isProvider(value: unknown): value is DesktopKeyProvider {
  return typeof value === 'string' && (DESKTOP_KEY_PROVIDERS as readonly string[]).includes(value);
}

function isStorableKey(value: unknown): value is string {
  return typeof value === 'string' && value.length >= DESKTOP_MIN_KEY_LENGTH && value.length <= DESKTOP_MAX_KEY_LENGTH
    && !FORBIDDEN_KEY_CHARACTER.test(value);
}

/** The Claude key is Ask's alone (askWayByKey.ts): `keys.*` neither lists nor hands it out, so the page never reads it. */
export type StoredKey = DesktopKeyProvider | 'claude';
const isStoredKey = (value: unknown): value is StoredKey => value === 'claude' || isProvider(value);

type Ciphertexts = Partial<Record<DesktopKeyProvider, string>>;
/** Every stored entry by provider name, including providers this build does not know. */
type StoredEntries = Map<string, string>;

/** The entries for providers this build knows, or null when the text is not a version-1 keys file. */
export function parseKeysFile(text: string): Ciphertexts | null {
  const stored = parseStoredEntries(text);
  if (stored === null) return null;
  const entries: Ciphertexts = {};
  for (const provider of DESKTOP_KEY_PROVIDERS) {
    const ciphertext = stored.get(provider);
    if (ciphertext !== undefined) entries[provider] = ciphertext;
  }
  return entries;
}

/** Every entry, known provider or not, or null when the text is not exactly a version-1 keys file. */
function parseStoredEntries(text: string): StoredEntries | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const file = parsed as { version?: unknown; keys?: unknown };
  if (Object.keys(file).sort().join(',') !== 'keys,version' || file.version !== KEYS_FILE_VERSION) return null;
  if (typeof file.keys !== 'object' || file.keys === null || Array.isArray(file.keys)) return null;
  const entries: StoredEntries = new Map();
  for (const [provider, ciphertext] of Object.entries(file.keys as Record<string, unknown>)) {
    if (!PROVIDER_NAME.test(provider)) return null;
    if (typeof ciphertext !== 'string' || ciphertext.length === 0 || ciphertext.length > MAX_CIPHERTEXT_BASE64 || !BASE64.test(ciphertext)) return null;
    entries.set(provider, ciphertext);
  }
  return entries;
}

/** The last four characters of a key, shown so the person can tell keys apart; null when they are not plain. */
const KEY_HINT = /^[A-Za-z0-9_-]{4}$/u;
export function keyHint(value: string): string | null {
  const hint = value.slice(-4);
  return KEY_HINT.test(hint) ? hint : null;
}

export interface KeyStore {
  list(): Promise<DesktopKeyProvider[]>;
  /** A hint per stored, decryptable key whose last four characters are plain; any other entry is left out. */
  describe(): Promise<DesktopKeyHint[]>;
  get(provider: StoredKey): Promise<string | null>;
  set(provider: StoredKey, value: string): Promise<void>;
  forget(provider: StoredKey): Promise<void>;
}

/** The encrypted store in `<directory>/provider-keys.json`. Every failure is a `DesktopSectionError`. */
export function createKeyStore(directory: string, safeStorage: SafeStorageLike): KeyStore {
  const file = nodePath.join(directory, KEYS_FILE_NAME);
  let corrupt = false;
  // Serialises read-modify-write so a `set` and a `forget` never lose each other's change.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const next = queue.then(task, task);
    queue = next.catch(() => undefined);
    return next;
  };

  const requireEncryption = (): void => {
    let available = false;
    try { available = safeStorage.isEncryptionAvailable() === true; } catch { available = false; }
    if (!available) throw new DesktopSectionError('unavailable');
  };

  const load = async (): Promise<StoredEntries> => {
    let text: string;
    try {
      text = await nodeFs.readFile(file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Map();
      throw new DesktopSectionError('failed');
    }
    const parsed = parseStoredEntries(text);
    corrupt = parsed === null;
    return parsed ?? new Map();
  };

  const save = async (entries: StoredEntries): Promise<void> => {
    if (corrupt) {
      // Fail closed kept the entries out; keep the bytes too, beside the new file (still 0600).
      await nodeFs.rename(file, `${file}.corrupt-${Date.now()}`).catch(() => undefined);
      corrupt = false;
    }
    // Known providers in contract order, then any a newer build wrote, unchanged.
    const keys: Record<string, string> = {};
    for (const provider of DESKTOP_KEY_PROVIDERS) {
      const ciphertext = entries.get(provider);
      if (ciphertext !== undefined) keys[provider] = ciphertext;
    }
    for (const [provider, ciphertext] of [...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      if (!isProvider(provider)) keys[provider] = ciphertext;
    }
    try {
      await writeFileAtomic(file, `${JSON.stringify({ version: KEYS_FILE_VERSION, keys })}\n`);
    } catch {
      throw new DesktopSectionError('failed');
    }
  };

  /** The plaintext, or null when it does not decrypt to a storable key. Never throws. */
  const decrypt = (ciphertext: string): string | null => {
    try {
      const value = safeStorage.decryptString(Buffer.from(ciphertext, 'base64'));
      return isStorableKey(value) ? value : null;
    } catch {
      return null;
    }
  };

  return {
    list: () => serial(async () => {
      requireEncryption();
      const entries = await load();
      return DESKTOP_KEY_PROVIDERS.filter(provider => {
        const ciphertext = entries.get(provider);
        return ciphertext !== undefined && decrypt(ciphertext) !== null;
      });
    }),
    describe: () => serial(async () => {
      requireEncryption();
      const entries = await load();
      const hints: DesktopKeyHint[] = [];
      for (const provider of DESKTOP_KEY_PROVIDERS) {
        const ciphertext = entries.get(provider);
        const value = ciphertext === undefined ? null : decrypt(ciphertext);
        const hint = value === null ? null : keyHint(value);
        if (hint !== null) hints.push({ provider, hint });
      }
      return hints;
    }),
    get: provider => serial(async () => {
      requireEncryption();
      if (!isStoredKey(provider)) throw new DesktopSectionError('bad-request');
      const ciphertext = (await load()).get(provider);
      if (ciphertext === undefined) return null;
      const value = decrypt(ciphertext);
      if (value === null) throw new DesktopSectionError('unavailable');
      return value;
    }),
    set: (provider, value) => serial(async () => {
      requireEncryption();
      if (!isStoredKey(provider) || !isStorableKey(value)) throw new DesktopSectionError('bad-request');
      let ciphertext: string;
      try {
        ciphertext = safeStorage.encryptString(value).toString('base64');
      } catch {
        throw new DesktopSectionError('unavailable');
      }
      // Only a ciphertext that decrypts back to the same value is worth writing.
      if (decrypt(ciphertext) !== value) throw new DesktopSectionError('unavailable');
      const entries = await load();
      entries.set(provider, ciphertext);
      await save(entries);
    }),
    forget: provider => serial(async () => {
      if (!isStoredKey(provider)) throw new DesktopSectionError('bad-request');
      const entries = await load();
      if (!entries.has(provider) && !corrupt) return;
      entries.delete(provider);
      await save(entries);
    }),
  };
}

// --- keys.test: a $0 check of a stored key against the provider's free model listing -----------------------------
//
// - Main sends it (Electron `net.fetch`), never the page. The key goes only in the provider's own header, never in
//   the URL; no redirect is followed (`redirect: 'error'`), no cookie is sent, no custom User-Agent is set.
// - Only `response.status` is read; the body is cancelled unread. The reply is one of five results and nothing else:
//   no key, header, status text or body reaches a reply, an error or a log.
// - One test per provider per 5 s; a click inside that answers `rate-limited` without a request.
// - Both endpoints list models and are free (prices: docs/adr/0274-draft-adr-the-desktop-shell-s-accounts-section-key-hint-and.md).

export type KeyTestResult = (typeof DESKTOP_KEY_TEST_RESULTS)[number];
export const KEY_TEST_TIMEOUT_MS = 10_000;
export const KEY_TEST_MIN_INTERVAL_MS = 5_000;

/** The request each provider's test sends: a fixed URL and the one header that carries the key. */
export function keyTestRequest(provider: StoredKey, key: string, claudeUrl: () => string = () => claudeTestUrl({ isPackaged: true })): { readonly url: string; readonly headers: Readonly<Record<string, string>> } {
  if (provider === 'claude') return { url: claudeUrl(), headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' } };
  return provider === 'openai'
    ? { url: 'https://api.openai.com/v1/models', headers: { Authorization: `Bearer ${key}` } }
    : { url: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', headers: { 'x-goog-api-key': key } };
}

/** The result a status answers. Gemini answers 400 (`API_KEY_INVALID`) for a malformed key. */
export function keyTestResult(provider: StoredKey, status: number): KeyTestResult {
  if (status === 200) return 'ok';
  if (status === 401 || status === 403 || (provider === 'gemini' && status === 400)) return 'rejected';
  if (status === 429) return 'rate-limited';
  return 'failed';
}

export interface KeyTester {
  test(provider: StoredKey): Promise<{ readonly result: KeyTestResult }>;
}

export function createKeyTester(store: Pick<KeyStore, 'get'>, fetchImpl: KeyTestFetch, now: () => number = Date.now, claudeUrl?: () => string): KeyTester {
  const lastTest = new Map<StoredKey, number>();
  return {
    async test(provider) {
      if (!isStoredKey(provider)) throw new DesktopSectionError('bad-request');
      const at = now();
      const previous = lastTest.get(provider);
      if (previous !== undefined && at - previous < KEY_TEST_MIN_INTERVAL_MS) return { result: 'rate-limited' };
      lastTest.set(provider, at);
      const key = await store.get(provider);
      if (key === null) {
        lastTest.delete(provider);
        throw new DesktopSectionError('not-found');
      }
      const { url, headers } = keyTestRequest(provider, key, claudeUrl);
      let status: number;
      try {
        const response = await fetchImpl(url, {
          method: 'GET', headers, redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(KEY_TEST_TIMEOUT_MS),
        });
        status = response.status;
        void response.body?.cancel().catch(() => undefined);
      } catch {
        return { result: 'unreachable' };
      }
      return { result: keyTestResult(provider, status) };
    },
  };
}

export interface ElectronKeysLike {
  readonly safeStorage: SafeStorageLike;
  readonly app: { readonly commandLine: { appendSwitch(name: string): void } };
  readonly net?: { fetch(url: string, init: Parameters<KeyTestFetch>[1]): Promise<{ readonly status: number; readonly body?: { cancel(): Promise<void> } | null }> };
}

export function electronDeps(isSmoke: boolean, electron?: ElectronKeysLike): KeysDeps {
  // A runtime require keeps `electron` out of this bundle and out of module load in tests.
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- electron is external to the section bundle.
  electron ??= require('electron') as ElectronKeysLike;
  // A smoke run is unattended and must never touch the person's login Keychain: an ad-hoc rebuild
  // changes the app's identity, and the Keychain then holds main on an "allow access" dialog.
  if (isSmoke) electron.app.commandLine.appendSwitch('use-mock-keychain');
  const net = electron.net;
  return {
    safeStorage: electron.safeStorage,
    ...(net === undefined ? {} : { fetch: (url, init) => net.fetch(url, init) }),
  };
}

/**
 * Smoke: a random synthetic key (never a real one) round-trips through a store in its own temp
 * folder, so a smoke run never reads or writes the person's key file. Under a shared smoke data
 * folder (`--smoke-user-data`) a synthetic entry left by an earlier run is read back first, which is
 * how a rebuild's effect on an existing ciphertext is measured.
 */
export async function keysSmoke(safeStorage: SafeStorageLike, smokeDirectory: string): Promise<Record<string, boolean>> {
  const checks: Record<string, boolean> = {};
  let available = false;
  try { available = safeStorage.isEncryptionAvailable() === true; } catch { available = false; }
  checks['encryption-available'] = available;
  await nodeFs.mkdir(smokeDirectory, { recursive: true, mode: 0o700 }).catch(() => undefined);
  const persistent = createKeyStore(smokeDirectory, safeStorage);
  try {
    const earlier = parseKeysFile(await nodeFs.readFile(nodePath.join(smokeDirectory, KEYS_FILE_NAME), 'utf8'));
    if (earlier?.gemini !== undefined) checks['earlier-entry-readable'] = (await persistent.get('gemini').catch(() => null)) !== null;
  } catch {
    // No earlier smoke entry: nothing to read back.
  }
  const scratch = await nodeFs.mkdtemp(nodePath.join(tmpdir(), 'gimpshop-keys-smoke-'));
  try {
    const store = createKeyStore(scratch, safeStorage);
    const synthetic = `SMOKE-${randomBytes(16).toString('hex')}`;
    await store.set('openai', synthetic);
    const read = await store.get('openai');
    const onDisk = await nodeFs.readFile(nodePath.join(scratch, KEYS_FILE_NAME), 'utf8');
    const mode = (await nodeFs.stat(nodePath.join(scratch, KEYS_FILE_NAME))).mode & 0o777;
    await store.forget('openai');
    const after = await store.list();
    checks['round-trip'] = read === synthetic && !onDisk.includes(synthetic) && mode === 0o600 && !after.includes('openai');
  } catch {
    checks['round-trip'] = false;
  } finally {
    await nodeFs.rm(scratch, { recursive: true, force: true }).catch(() => undefined);
  }
  // Leave a synthetic entry in the smoke data folder for the next smoke run to read back.
  await persistent.set('gemini', `SMOKE-${randomBytes(16).toString('hex')}`).catch(() => undefined);
  return checks;
}

export function createSection(context: SectionContext, deps?: KeysDeps): DesktopSection {
  const { safeStorage, fetch: fetchImpl, now } = deps ?? electronDeps(context.isSmoke);
  const store = createKeyStore(context.userDataPath, safeStorage);
  const tester = fetchImpl === undefined ? null : createKeyTester(store, fetchImpl, now, () => claudeTestUrl(context)), askWay = askWayHandlers(context, store);
  return {
    handlers: {
      'keys.list': async () => ({ providers: await store.list() }),
      'keys.get': async ({ provider }) => ({ value: await store.get(provider) }),
      'keys.set': async ({ provider, value }) => { await store.set(provider, value); return null; },
      'keys.forget': async ({ provider }) => { await store.forget(provider); return null; },
      'keys.describe': async () => ({ providers: await store.describe() }),
      'keys.test': async ({ provider }) => {
        if (tester === null) throw new DesktopSectionError('unavailable');
        return tester.test(provider);
      },
      ...askWay.handlers,
      'askWay.testKey': () => { if (tester === null) throw new DesktopSectionError('unavailable'); return tester.test('claude'); },
    },
    stop: askWay.stop,
    pageGone: askWay.stop,
    // Only a smoke run, whose data folder is a throwaway (or a shared smoke folder), ever runs this.
    smoke: () => (context.isSmoke ? keysSmoke(safeStorage, nodePath.join(context.userDataPath, 'keys-smoke')) : {}),
  };
}
