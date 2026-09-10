/**
 * BYO-key store for the `agentic` artifact (ADR 0046, FA1 stage C).
 *
 * The user pastes their own provider key; it lives in the client-only
 * `gimpshop-library` scope and travels only to the provider they pointed it at.
 * It never enters a project file, a recipe or run report, an Agent Run receipt,
 * an export, or a Cloud backup — `providerKeyNeverLeaves.test.ts` pins each of
 * those five surfaces against a sentinel value.
 *
 * Three rules shape everything below.
 *
 *   - **Validation is shape-based, never vendor-prefix-based.** A key is a
 *     bounded, single-token string with no whitespace and no control
 *     characters; which vendor issued it is not this module's business. Beyond
 *     staying honest about a format only the vendor controls, a literal key
 *     prefix in shipped source is exactly what the build-time key-shape rule in
 *     `scripts/inspect-client-privacy-dist.ts` fails artifacts for, in every
 *     mode. This file must never be the thing that trips it.
 *   - **A key value is never logged and never carried in a thrown error.** Every
 *     rejection message states the rule, not the input, and every read fails
 *     closed to `null` rather than throwing a value-bearing error.
 *   - **The module stays import-light.** It is reachable from the eager entry
 *     chunk through `libraryDb.ts`, so it takes exactly one narrow runtime
 *     import and no parser, codec, or catalog hub.
 *
 * Storing a key grants nothing: it only makes a source selectable. The per-run
 * one-use grant that actually authorizes spending it lives with the consent
 * layer, not here.
 */

import { runProviderKeyStore } from './libraryDb';

/** The two providers ADR 0046 wires a browser transport for. */
export type BrowserProviderId = 'openai' | 'gemini';

/** Canonical order for {@link listStoredProviders}; also the membership guard. */
export const BROWSER_PROVIDER_IDS: readonly BrowserProviderId[] = ['openai', 'gemini'];

/**
 * Bounds on a stored key, in UTF-16 code units. Both are deliberately loose:
 * the vendors own their key formats and may lengthen them without warning, so
 * these exist to reject a paste accident (a stray character, a whole document)
 * rather than to describe any particular vendor's key.
 */
export const MIN_PROVIDER_KEY_CHARS = 20;
export const MAX_PROVIDER_KEY_CHARS = 512;

/**
 * Everything a key may not contain: Unicode whitespace (a pasted key that
 * wrapped, or two keys pasted at once), control characters (`Cc` — the C0
 * range, DEL, and C1), and invisible format characters (`Cf` — the zero-width
 * and bidi marks a rich-text copy drags along). Anything left is treated as
 * opaque: the value's meaning belongs to the provider, not to us.
 *
 * Written as Unicode property escapes rather than as codepoint ranges so the
 * pattern states its intent and carries no control characters of its own.
 */
const FORBIDDEN_KEY_CHARACTER = /[\s\p{Cc}\p{Cf}]/u;

/** One row of the `providerKeys` store, keyed in-line by the provider id. */
interface ProviderKeyRecord {
  id: BrowserProviderId;
  key: string;
}

function isBrowserProviderId(value: unknown): value is BrowserProviderId {
  return typeof value === 'string' && (BROWSER_PROVIDER_IDS as readonly string[]).includes(value);
}

/** True when the value is a storable opaque key. Never reads the value's content. */
function isStorableProviderKey(value: unknown): value is string {
  return typeof value === 'string'
    && value.length >= MIN_PROVIDER_KEY_CHARS
    && value.length <= MAX_PROVIDER_KEY_CHARS
    && !FORBIDDEN_KEY_CHARACTER.test(value);
}

/**
 * Trims and validates a pasted key, returning the value to store. The thrown
 * message names the rule and never the input: an error string is the one place
 * a key reliably escapes into a log, a toast, and a bug report at once.
 */
function assertStorableProviderKey(value: string): string {
  const trimmed = value.trim();

  if (!isStorableProviderKey(trimmed)) {
    throw new Error(
      `A provider key must be ${MIN_PROVIDER_KEY_CHARS}–${MAX_PROVIDER_KEY_CHARS} characters with no whitespace or control characters.`,
    );
  }

  return trimmed;
}

/**
 * Re-validates a durable row before it reaches a transport. The store is
 * client-only but not tamper-proof, and a row that no longer passes the write
 * contract reads as "no key" rather than as a value worth sending anywhere.
 */
function providerKeyFromRecord(value: unknown, provider: BrowserProviderId): string | null {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const record = value as Partial<ProviderKeyRecord>;
  return record.id === provider && isStorableProviderKey(record.key) ? record.key : null;
}

/**
 * Stores the user's key for one provider, replacing any previous value.
 * Throws on a malformed key or an unavailable IndexedDB — a silent failure here
 * would read to the user as "saved" and then fail at the first run instead.
 */
export async function setProviderKey(provider: BrowserProviderId, value: string): Promise<void> {
  if (!isBrowserProviderId(provider)) {
    throw new Error(`"${String(provider)}" is not a browser-provider id.`);
  }

  const key = assertStorableProviderKey(value);
  await runProviderKeyStore('readwrite', (store) => store.put({ id: provider, key } satisfies ProviderKeyRecord));
}

/**
 * Reads one provider's stored key, or `null` when there is none.
 *
 * Never throws: an unavailable database, a missing store, or a corrupt row all
 * read as "no key", which fails closed — no key means the source is not
 * selectable and no request is made.
 */
export async function getProviderKey(provider: BrowserProviderId): Promise<string | null> {
  if (!isBrowserProviderId(provider)) {
    return null;
  }

  try {
    const value = await runProviderKeyStore<unknown>('readonly', (store) => store.get(provider));
    return providerKeyFromRecord(value, provider);
  } catch {
    return null;
  }
}

/**
 * The explicit Forget control, and half of ADR 0046's kill path. Returns whether
 * the store is now known not to hold a key for this provider; "no IndexedDB at
 * all" counts as forgotten, because nothing was ever written.
 */
export async function forgetProviderKey(provider: BrowserProviderId): Promise<boolean> {
  if (!isBrowserProviderId(provider) || typeof indexedDB === 'undefined') {
    return true;
  }

  try {
    await runProviderKeyStore('readwrite', (store) => store.delete(provider));
    return true;
  } catch {
    return false;
  }
}

/**
 * The result of asking which providers have a stored key.
 *
 * An unreadable store is not an empty one, and this type exists so a caller
 * cannot accidentally treat it as one. {@link listStoredProviders} deliberately
 * collapses both onto `[]` — it answers "is this source selectable", and a
 * store nobody can read makes nothing selectable, which fails closed. A caller
 * that instead *tells the user something about their own stored keys* needs the
 * difference: "there is no key here" and "we could not look" are different
 * sentences, and only one of them is safe to say about a credential.
 */
export type StoredProviderListingV1 =
  | { readonly status: 'listed'; readonly providers: readonly BrowserProviderId[] }
  | { readonly status: 'unreadable' };

/**
 * Which providers currently have a stored key, in {@link BROWSER_PROVIDER_IDS}
 * order, or an explicit `unreadable` when the store could not be consulted at
 * all. Like {@link listStoredProviders} this reports *providers*, never key
 * values, and rows under an unrecognized id are ignored rather than reported.
 */
export async function readStoredProviderListing(): Promise<StoredProviderListingV1> {
  try {
    const ids = await runProviderKeyStore<IDBValidKey[]>('readonly', (store) => store.getAllKeys());
    return { providers: BROWSER_PROVIDER_IDS.filter((provider) => ids.includes(provider)), status: 'listed' };
  } catch {
    return { status: 'unreadable' };
  }
}

/**
 * Which providers currently have a stored key, in {@link BROWSER_PROVIDER_IDS}
 * order. Named for what it returns: this lists *providers*, never key values,
 * and there is deliberately no API that hands out every stored key at once.
 * Rows under an unrecognized id are ignored rather than reported.
 *
 * An unreadable store reads as an empty list here — the fail-closed answer for
 * source selection. Anything that reports the state of the user's stored keys
 * back to them must call {@link readStoredProviderListing} instead, so it can
 * say "could not read" rather than "no keys".
 */
export async function listStoredProviders(): Promise<BrowserProviderId[]> {
  const listing = await readStoredProviderListing();
  return listing.status === 'listed' ? [...listing.providers] : [];
}

/**
 * Empties the BYO-key side table in place, for the account-level erase and the
 * other half of the kill path. Follows `clearRecentAssets`: the durable
 * `gimpshop-library` database itself is never deleted, and the boolean reports
 * a known-empty store rather than implying keys are gone when they may not be.
 */
export async function clearProviderKeys(): Promise<boolean> {
  if (typeof indexedDB === 'undefined') {
    return true;
  }

  try {
    await runProviderKeyStore('readwrite', (store) => store.clear());
    return true;
  } catch {
    return false;
  }
}
