/**
 * What the person told the project to forget: one localStorage key per project, value
 * `{ v: 1, entries: [{ lookId, reason, at }] }`. An entry means "for this Look, earlier choices on photos held for this
 * (normalised) reason, up to `at`, no longer count". Choices made after `at` count again, so repeating a choice
 * re-teaches it. A missing, malformed, other-version or unreadable value reads as nothing forgotten. Writing replaces
 * only this key; nothing here deletes stored data or touches decisions, fixes, the ledger or notes.
 */

const KEY_PREFIX = 'gimpshop.projectContextForget.v1:';
/**
 * Most distinct Look and reason entries per project. A full store refuses a new pair rather than evicting an older
 * Forget, which would silently bring forgotten choices back.
 */
export const MAX_CONTEXT_FORGET_ENTRIES = 512;
const MAX_FIELD = 256;

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;
const defaultStorage = (): StorageLike => globalThis.localStorage;

export interface ContextForgetEntryV1 {
  readonly lookId: string;
  /** A normalised hold reason (`normalizeHoldReason`). */
  readonly reason: string;
  readonly at: number;
}

export interface ContextForgetRecordV1 {
  readonly v: 1;
  readonly entries: readonly ContextForgetEntryV1[];
}

export const contextForgetKey = (projectId: string) => `${KEY_PREFIX}${JSON.stringify([projectId])}`;

const field = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= MAX_FIELD;
const time = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function validEntry(value: unknown): value is ContextForgetEntryV1 {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<ContextForgetEntryV1>;
  return field(entry.lookId) && field(entry.reason) && time(entry.at);
}

/** The project's forget entries; any malformed, other-version or unreadable value, or storage failure, reads empty. */
export function readContextForget(projectId: string, storage: () => StorageLike = defaultStorage): readonly ContextForgetEntryV1[] {
  try {
    const raw = storage().getItem(contextForgetKey(projectId));
    if (raw === null) return [];
    const value = JSON.parse(raw) as Partial<ContextForgetRecordV1> | null;
    if (!value || typeof value !== 'object' || value.v !== 1 || !Array.isArray(value.entries)) return [];
    return value.entries.filter(validEntry).map(entry => ({ lookId: entry.lookId, reason: entry.reason, at: entry.at }));
  } catch {
    return [];
  }
}

/**
 * Adds (or moves forward) the entry for this Look and reason. Never drops another entry. Returns false, changing
 * nothing, when the input is invalid, the pair is new and `MAX_CONTEXT_FORGET_ENTRIES` are already stored, or storage
 * refuses.
 */
export function writeContextForget(projectId: string, entry: ContextForgetEntryV1,
  storage: () => StorageLike = defaultStorage): boolean {
  if (typeof projectId !== 'string' || projectId.length === 0) return false;
  if (!validEntry(entry)) return false;
  try {
    const others = readContextForget(projectId, storage)
      .filter(existing => existing.lookId !== entry.lookId || existing.reason !== entry.reason);
    if (others.length >= MAX_CONTEXT_FORGET_ENTRIES) return false;
    const entries = [{ lookId: entry.lookId, reason: entry.reason, at: entry.at }, ...others]
      .sort((a, b) => b.at - a.at);
    const value: ContextForgetRecordV1 = { v: 1, entries };
    storage().setItem(contextForgetKey(projectId), JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/** True when a choice for `lookId` on a photo held for `reason` (normalised) at time `at` is forgotten. */
export function isForgotten(entries: readonly ContextForgetEntryV1[], lookId: string, reason: string, at: number): boolean {
  return entries.some(entry => entry.lookId === lookId && entry.reason === reason && at <= entry.at);
}
