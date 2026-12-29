/**
 * What the person told the project to forget: one localStorage key per project, Look and (normalised) reason, value
 * `{ v: 1, at }`. An entry means "for this Look, earlier choices on photos held for this reason, up to `at`, no
 * longer count". Choices made after `at` count again, so repeating a choice re-teaches it. A missing, malformed,
 * other-version or unreadable value reads as nothing forgotten. A write sets only its own pair's key, so two tabs
 * forgetting different pairs at once can never overwrite each other; nothing here deletes stored data or touches
 * decisions, fixes, the ledger or notes. This is the store's first stored format, so there are no older records to
 * read.
 */
import { storeText } from '@/lib/platform/storedList';

const KEY_PREFIX = 'gimpshop.projectContextForget.v1:';
/**
 * Most distinct Look and reason entries per project. A full store refuses a new pair rather than evicting an older
 * Forget, which would silently bring forgotten choices back.
 */
export const MAX_CONTEXT_FORGET_ENTRIES = 512;
const MAX_FIELD = 256;

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'key' | 'length'>;
const defaultStorage = (): StorageLike => globalThis.localStorage;

export interface ContextForgetEntryV1 {
  readonly lookId: string;
  /** A normalised hold reason (`normalizeHoldReason`). */
  readonly reason: string;
  readonly at: number;
}

interface ContextForgetRecordV1 {
  readonly v: 1;
  readonly at: number;
}

/** The key holding this project's Forget for one Look and reason. */
export const contextForgetKey = (projectId: string, lookId: string, reason: string) =>
  `${KEY_PREFIX}${JSON.stringify([projectId, lookId, reason])}`;

/** True when `key` is one of this project's Forget keys. */
export function isContextForgetKey(key: string, projectId: string): boolean {
  return pairOf(key, projectId) !== null;
}

const field = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= MAX_FIELD;
const time = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function validEntry(value: unknown): value is ContextForgetEntryV1 {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<ContextForgetEntryV1>;
  return field(entry.lookId) && field(entry.reason) && time(entry.at);
}

function pairOf(key: string, projectId: string): { lookId: string; reason: string } | null {
  if (!key.startsWith(KEY_PREFIX)) return null;
  try {
    const parts = JSON.parse(key.slice(KEY_PREFIX.length)) as unknown;
    if (!Array.isArray(parts) || parts.length !== 3 || parts[0] !== projectId) return null;
    const [, lookId, reason] = parts as unknown[];
    return field(lookId) && field(reason) ? { lookId, reason } : null;
  } catch {
    return null;
  }
}

function readAt(raw: string | null): number | null {
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw) as Partial<ContextForgetRecordV1> | null;
    return value && typeof value === 'object' && value.v === 1 && time(value.at) ? value.at : null;
  } catch {
    return null;
  }
}

function isJson(raw: string): boolean {
  try { return JSON.parse(raw) !== null; } catch { return false; }
}

function projectPairKeys(projectId: string, store: StorageLike): string[] {
  const keys: string[] = [];
  for (let i = 0; i < store.length; i++) {
    const key = store.key(i);
    if (key !== null && pairOf(key, projectId)) keys.push(key);
  }
  return keys;
}

/**
 * The project's forget entries, latest first; malformed, other-version or unreadable values are skipped, and a
 * storage failure reads empty.
 */
export function readContextForget(projectId: string, storage: () => StorageLike = defaultStorage): readonly ContextForgetEntryV1[] {
  try {
    const store = storage();
    const entries: ContextForgetEntryV1[] = [];
    for (const key of projectPairKeys(projectId, store)) {
      const pair = pairOf(key, projectId);
      const at = readAt(store.getItem(key));
      if (pair && at !== null) entries.push({ lookId: pair.lookId, reason: pair.reason, at });
    }
    return entries.sort((a, b) => b.at - a.at);
  } catch {
    return [];
  }
}

/**
 * Adds (or moves forward) the entry for this Look and reason, writing only that pair's key. Never drops another
 * entry and never moves one back. Returns false, changing nothing, when the input is invalid, the pair holds a value of
 * another version, the pair is new and `MAX_CONTEXT_FORGET_ENTRIES` are already stored, or storage refuses.
 */
export function writeContextForget(projectId: string, entry: ContextForgetEntryV1,
  storage: () => StorageLike = defaultStorage): boolean {
  if (typeof projectId !== 'string' || projectId.length === 0) return false;
  if (!validEntry(entry)) return false;
  try {
    const store = storage();
    const key = contextForgetKey(projectId, entry.lookId, entry.reason);
    const raw = store.getItem(key);
    const existing = readAt(raw);
    if (raw !== null && existing === null && isJson(raw)) return false; // A newer version's: it stays.
    if (existing === null && projectPairKeys(projectId, store).filter(k => k !== key).length >= MAX_CONTEXT_FORGET_ENTRIES) {
      return false;
    }
    const value: ContextForgetRecordV1 = { v: 1, at: Math.max(entry.at, existing ?? 0) };
    if (!storeText(key, JSON.stringify(value), true, store)) return false;
    return true;
  } catch {
    return false;
  }
}

/** True when a choice for `lookId` on a photo held for `reason` (normalised) at time `at` is forgotten. */
export function isForgotten(entries: readonly ContextForgetEntryV1[], lookId: string, reason: string, at: number): boolean {
  return entries.some(entry => entry.lookId === lookId && entry.reason === reason && at <= entry.at);
}
