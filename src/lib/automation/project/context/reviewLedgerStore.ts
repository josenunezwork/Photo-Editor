/**
 * Review override ledger: which held photos the person promoted from Review (keep size, smaller result, margin text
 * left out, product click, outline shown) and the closed hold reason each override answered. Kept in localStorage beside the job
 * records, one key per project and job, so the item record and its exact-key decoder never change and older builds
 * never read it. The ledger is an index, not the record of truth: the candidate still carries the override, and a
 * reader falls back to the candidate for any photo the ledger does not name (older runs, a refused or lost write).
 * Capped: 500 entries per job (oldest dropped) and 5 jobs per project (the job with the oldest entries dropped).
 */
import { storeText } from '@/lib/platform/storedList';
import { CONTEXT_HOLD_REASONS, type ContextHoldReason } from './contextTypes';

export const MAX_REVIEW_LEDGER_ENTRIES_PER_JOB = 500;
export const MAX_REVIEW_LEDGER_JOBS = 5;

export const REVIEW_LEDGER_KINDS = ['keep-size', 'smaller-result', 'margin-text-leave-out', 'product-click', 'person-outline'] as const;
export type ReviewLedgerKind = typeof REVIEW_LEDGER_KINDS[number];

export interface ReviewLedgerEntry {
  readonly ordinal: number;
  readonly kind: ReviewLedgerKind;
  /** The closed token from `normalizeHoldReason`, never a raw failure string. */
  readonly holdReason: ContextHoldReason;
  /** The promotion's commit time, equal to the promoted item's `endedAt`. */
  readonly at: number;
}

interface StoredValue {
  readonly v: 1;
  readonly entries: readonly ReviewLedgerEntry[];
}

export type ReviewLedgerStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

/** `globalThis.localStorage` when the runtime has a usable one, otherwise null (writes and reads become no-ops). */
export function defaultReviewLedgerStorage(): ReviewLedgerStorage | null {
  try {
    const local = (globalThis as { localStorage?: ReviewLedgerStorage }).localStorage;
    return local && typeof local.getItem === 'function' && typeof local.setItem === 'function' ? local : null;
  } catch {
    return null;
  }
}

const KEY_PREFIX = 'gimpshop.projectMethodReviewLedger.v1:';
const KINDS: ReadonlySet<string> = new Set(REVIEW_LEDGER_KINDS);
const HOLD_REASONS: ReadonlySet<string> = new Set(CONTEXT_HOLD_REASONS);

/** One job's key: the prefix then `[projectId, jobId]` as JSON, so no project or job id can read as another's. */
export const reviewLedgerKey = (projectId: string, jobId: string) => `${KEY_PREFIX}${JSON.stringify([projectId, jobId])}`;

const count = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

function validEntry(value: unknown): value is ReviewLedgerEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<ReviewLedgerEntry>;
  return count(entry.ordinal) && typeof entry.kind === 'string' && KINDS.has(entry.kind)
    && typeof entry.holdReason === 'string' && HOLD_REASONS.has(entry.holdReason) && count(entry.at);
}

/** The valid entries of a stored value; null when the value is not a v1 ledger at all. Malformed entries are skipped. */
function decode(raw: string | null): ReviewLedgerEntry[] | null {
  if (raw === null) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return null; }
  const value = parsed as Partial<StoredValue> | null;
  if (!value || typeof value !== 'object' || value.v !== 1 || !Array.isArray(value.entries)) return null;
  return (value.entries as unknown[]).filter(validEntry)
    .map(({ ordinal, kind, holdReason, at }) => ({ ordinal, kind, holdReason, at }));
}

/** The job ids keyed under a project, in storage order. */
function projectJobIds(local: ReviewLedgerStorage, projectId: string): string[] {
  const prefix = `${KEY_PREFIX}[${JSON.stringify(projectId)},`;
  const ids: string[] = [];
  for (let i = 0; i < local.length; i++) {
    const key = local.key(i);
    if (key === null || !key.startsWith(prefix)) continue;
    let parsed: unknown;
    try { parsed = JSON.parse(key.slice(KEY_PREFIX.length)); } catch { continue; }
    if (Array.isArray(parsed) && parsed.length === 2 && parsed[0] === projectId && typeof parsed[1] === 'string') ids.push(parsed[1]);
  }
  return ids;
}

/**
 * One job's ledger as the newest entry per ordinal (latest `at`; on a tie, the later-written entry). Unavailable
 * storage, a missing key, a value of another version or an unreadable value all read as an empty map.
 */
export function readReviewLedger(projectId: string, jobId: string,
  storage: () => ReviewLedgerStorage | null = defaultReviewLedgerStorage): ReadonlyMap<number, ReviewLedgerEntry> {
  const byOrdinal = new Map<number, ReviewLedgerEntry>();
  try {
    const local = storage();
    if (!local) return byOrdinal;
    for (const entry of decode(local.getItem(reviewLedgerKey(projectId, jobId))) ?? []) {
      const prior = byOrdinal.get(entry.ordinal);
      if (!prior || entry.at >= prior.at) byOrdinal.set(entry.ordinal, entry);
    }
  } catch {
    return new Map();
  }
  return byOrdinal;
}

/**
 * Appends one entry to its job's key. At the entry cap the oldest entries are dropped; after a project's first write
 * for a job beyond the job cap succeeds, the job whose newest entry is oldest is dropped. Never writes over a value of
 * another version (a newer build's). Returns false, changing nothing, when the entry is malformed or storage refuses
 * or is missing.
 */
export function recordReviewLedgerEntry(projectId: string, jobId: string, entry: ReviewLedgerEntry,
  storage: () => ReviewLedgerStorage | null = defaultReviewLedgerStorage): boolean {
  if (typeof projectId !== 'string' || projectId.length === 0 || typeof jobId !== 'string' || jobId.length === 0
    || !validEntry(entry)) return false;
  try {
    const local = storage();
    if (!local) return false;
    const key = reviewLedgerKey(projectId, jobId);
    const raw = local.getItem(key);
    const current = decode(raw);
    if (raw !== null && current === null && isOtherVersion(raw)) return false;
    const entries = [...(current ?? []), { ordinal: entry.ordinal, kind: entry.kind, holdReason: entry.holdReason, at: entry.at }];
    if (entries.length > MAX_REVIEW_LEDGER_ENTRIES_PER_JOB) {
      // Stable sort keeps write order among equal times, so the newest writes survive.
      entries.sort((a, b) => a.at - b.at);
      entries.splice(0, entries.length - MAX_REVIEW_LEDGER_ENTRIES_PER_JOB);
    }
    // An entry only a newer version can read stays behind the others.
    const unread = current ? (JSON.parse(raw!) as { entries: unknown[] }).entries.filter(row => !validEntry(row)) : [];
    if (!storeText(key, JSON.stringify({ v: 1, entries: [...entries, ...unread] }), true, local)) return false;
    // Evict only after the new value is stored, so a refused write or a closed tab never loses an older job's
    // record; a crash between the two leaves one job over the cap, trimmed by the project's next new-job write.
    if (raw === null) {
      try { evictOldestJobs(local, projectId, key); } catch { /* the entry is stored; eviction retries next time */ }
    }
    return true;
  } catch {
    return false;
  }
}

/** Readable JSON in a form of its own: another version's, never written over. */
function isOtherVersion(raw: string): boolean {
  try { return JSON.parse(raw) !== null; } catch { return false; }
}

/** Trims a project to the job cap: drops its v1 jobs with the oldest newest entry, never the just-written `keepKey`. */
function evictOldestJobs(local: ReviewLedgerStorage, projectId: string, keepKey: string) {
  const jobs = projectJobIds(local, projectId).flatMap(jobId => {
    const key = reviewLedgerKey(projectId, jobId);
    if (key === keepKey) return [];
    const entries = decode(local.getItem(key));
    // Only this ledger's own readable values are dropped; anything else under the prefix stays as it is.
    return entries ? [{ key, newest: entries.reduce((max, entry) => Math.max(max, entry.at), 0) }] : [];
  }).sort((a, b) => a.newest - b.newest);
  for (let excess = jobs.length - (MAX_REVIEW_LEDGER_JOBS - 1), i = 0; excess > 0 && i < jobs.length; excess--, i++) {
    local.removeItem(jobs[i]!.key);
  }
}
