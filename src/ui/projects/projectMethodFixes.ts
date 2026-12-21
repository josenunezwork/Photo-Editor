import {
  PROJECT_METHOD_FIX_KINDS, projectMethodFixHead,
  type ProjectMethodFix, type ProjectMethodFixHead, type ProjectMethodFixKind,
} from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import { isRecord } from '@/lib/guards';
import type { LibraryDocumentRef } from '@/lib/library/types';

/**
 * The per-project Fix ledger: which run results a person resolved themselves.
 * It holds opaque ids, heads and a time only — no pixels, names, paths or file handles — and never leaves the device.
 * Reads fail closed: a malformed or oversized envelope reads as unavailable, so no photo is treated as fixed, and
 * writes refuse to replace it.
 */
interface ProjectIdentity {
  readonly id: string;
  readonly createdAt: number;
}

type FixStorage = Pick<Storage, 'getItem' | 'setItem'>;
export type LoadedFixes = { readonly ok: true; readonly fixes: readonly ProjectMethodFix[] } | { readonly ok: false };

export const MAX_PROJECT_METHOD_FIXES = 1000;
/** A saved envelope longer than this is refused unparsed; writes drop the oldest records to stay under it. */
export const MAX_PROJECT_METHOD_FIXES_CHARS = 1_000_000;
const MAX_ID_LENGTH = 256;
const KEY_PREFIX = 'gimpshop.projectMethodFixes.v1:';
const RECORD_KEYS = ['jobId', 'ordinal', 'documentRefId', 'kind', 'recordedHead', 'fixedHead', 'decidedAt'] as const;
const HEAD_KEYS = ['tileDocumentId', 'revisionAtAdd', 'versionCount'] as const;
const listeners = new Set<() => void>();

/** Reports saved fix changes from this tab and, in a browser, from other tabs. */
export function subscribeFixes(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith(KEY_PREFIX)) listener();
  };
  listeners.add(listener);
  if (typeof window !== 'undefined') window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
  };
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= MAX_ID_LENGTH;
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every(key => Object.prototype.hasOwnProperty.call(value, key));
}

function isHead(value: unknown): value is ProjectMethodFixHead {
  return isRecord(value) && hasExactKeys(value, HEAD_KEYS)
    && (value.tileDocumentId === null || isId(value.tileDocumentId))
    && (value.revisionAtAdd === null || isCount(value.revisionAtAdd))
    && isCount(value.versionCount);
}

function isKind(value: unknown): value is ProjectMethodFixKind {
  return typeof value === 'string' && (PROJECT_METHOD_FIX_KINDS as readonly string[]).includes(value);
}

function isFix(value: unknown): value is ProjectMethodFix {
  return isRecord(value) && hasExactKeys(value, RECORD_KEYS)
    && isId(value.jobId) && isCount(value.ordinal) && isId(value.documentRefId) && isKind(value.kind)
    && isHead(value.recordedHead) && isHead(value.fixedHead) && isCount(value.decidedAt);
}

function storageKey(project: ProjectIdentity): string {
  if (!isId(project.id) || !isCount(project.createdAt)) throw new Error('Invalid fix scope');
  return `${KEY_PREFIX}${project.id}:${project.createdAt}`;
}

/** Validates the whole envelope; throws on anything unexpected so callers fail closed. */
export function parseProjectMethodFixes(saved: string | null): ProjectMethodFix[] {
  if (saved === null) return [];
  if (saved.length > MAX_PROJECT_METHOD_FIXES_CHARS) throw new Error('Saved fixes are too large');
  const value: unknown = JSON.parse(saved);
  if (!isRecord(value) || !hasExactKeys(value, ['v', 'fixes']) || value.v !== 1 || !Array.isArray(value.fixes)) {
    throw new Error('Invalid saved fixes');
  }
  if (value.fixes.length > MAX_PROJECT_METHOD_FIXES) throw new Error('Too many saved fixes');
  const seen = new Set<string>();
  const fixes: ProjectMethodFix[] = [];
  for (const record of value.fixes as unknown[]) {
    if (!isFix(record)) throw new Error('Invalid saved fix');
    const slot = JSON.stringify([record.jobId, record.ordinal]);
    if (seen.has(slot)) throw new Error('Duplicate saved fix');
    seen.add(slot);
    fixes.push(record);
  }
  return fixes;
}

export function loadFixes(project: ProjectIdentity, storage?: FixStorage): LoadedFixes {
  try {
    return { ok: true, fixes: parseProjectMethodFixes((storage ?? window.localStorage).getItem(storageKey(project))) };
  } catch {
    return { ok: false };
  }
}

/** What one ledger write saved, and the oldest records it dropped to stay within both bounds. */
interface UpdatedFixes {
  readonly dropped: readonly ProjectMethodFix[];
  /** The envelope exactly as written; null when the update wrote nothing. */
  readonly saved: string | null;
}

/**
 * The one place the ledger is written, and so the one place its bounds are kept: every write, a restore included,
 * drops the oldest records first. Null when the ledger could not be read or written.
 */
function updateFixes(project: ProjectIdentity, storage: FixStorage | undefined,
  update: (fixes: ProjectMethodFix[], saved: string | null) => ProjectMethodFix[] | null): UpdatedFixes | null {
  try {
    const store = storage ?? window.localStorage;
    const key = storageKey(project);
    const current = store.getItem(key);
    const next = update(parseProjectMethodFixes(current), current);
    if (next === null) return { dropped: [], saved: null };
    const dropped = next.splice(0, Math.max(0, next.length - MAX_PROJECT_METHOD_FIXES));
    let saved = JSON.stringify({ v: 1, fixes: next });
    while (saved.length > MAX_PROJECT_METHOD_FIXES_CHARS && next.length) {
      dropped.push(next.shift()!);
      saved = JSON.stringify({ v: 1, fixes: next });
    }
    store.setItem(key, saved);
    for (const listener of [...listeners]) listener();
    return { dropped, saved };
  } catch {
    return null;
  }
}

export interface RecordProjectMethodFix {
  readonly jobId: string;
  readonly ordinal: number;
  readonly kind: ProjectMethodFixKind;
  /** The head the run recorded for this photo (the job target's head). */
  readonly recordedHead: ProjectMethodFixHead;
}

export interface RecordProjectMethodFixEntry {
  readonly fix: RecordProjectMethodFix;
  /** The photo as it is now; its head is the fixed head. */
  readonly photo: LibraryDocumentRef;
}

/** What one ledger write did: the records it wrote, and the earlier records of the same results it took the place of. */
export interface RecordedProjectMethodFixes {
  readonly records: readonly ProjectMethodFix[];
  /** Exactly as they were saved. An undo of this write hands each back through `clearFixes`' `restore`. */
  readonly replaced: readonly ProjectMethodFix[];
  /**
   * Records of other results this write dropped because the ledger was at its bound; absent when it dropped none.
   * An undo hands it to `clearFixes`, which puts them back only while the ledger is still exactly what this write
   * saved: the ledger keeps no history, so after any later write a slot left empty could be one a person cleared
   * since, and putting an old decision back there would undo their clear.
   */
  readonly evicted?: EvictedProjectMethodFixes;
}

/** The records one write dropped at the bound, oldest first, and the envelope that write saved (memory only). */
export interface EvictedProjectMethodFixes {
  readonly records: readonly ProjectMethodFix[];
  readonly savedAs: string;
}

/**
 * Records that the person resolved several run results, in one read, one write and one listener round. All or
 * nothing: an entry whose photo has no saved head, or whose record would not be valid, writes nothing. A later fix
 * of the same result replaces the earlier one; past the bound, the oldest records are dropped. Returns what was
 * written and what it replaced (an empty list writes nothing), or null when nothing was written.
 */
export function recordFixesReplacing(project: ProjectIdentity, entries: readonly RecordProjectMethodFixEntry[],
  storage?: FixStorage, now: number = Date.now()): RecordedProjectMethodFixes | null {
  const decidedAt = Math.floor(now);
  const written = new Map<string, ProjectMethodFix>();
  for (const { fix, photo } of entries) {
    const fixedHead = projectMethodFixHead(photo);
    const record = { jobId: fix.jobId, ordinal: fix.ordinal, documentRefId: photo.id, kind: fix.kind,
      recordedHead: fix.recordedHead, fixedHead, decidedAt };
    if (!fixedHead || !isFix(record)) return null;
    const slot = JSON.stringify([record.jobId, record.ordinal]);
    written.delete(slot);
    written.set(slot, record);
  }
  if (written.size === 0) return { records: [], replaced: [] };
  const records = [...written.values()];
  let replaced: ProjectMethodFix[] = [];
  const updated = updateFixes(project, storage, fixes => {
    // Read in the same pass that overwrites them: a second read could miss a record another tab wrote in between.
    replaced = fixes.filter(entry => written.has(JSON.stringify([entry.jobId, entry.ordinal])));
    const kept = fixes.filter(entry => !replaced.includes(entry));
    kept.push(...records);
    return kept;
  });
  if (!updated) return null;
  const evicted = updated.dropped.filter(entry => !records.includes(entry));
  return { records, replaced, ...(evicted.length > 0 && updated.saved !== null ? { evicted: { records: evicted, savedAs: updated.saved } } : {}) };
}

/** `recordFixesReplacing` for callers with no undo: returns the records written, or null when nothing was written. */
export function recordFixes(project: ProjectIdentity, entries: readonly RecordProjectMethodFixEntry[],
  storage?: FixStorage, now: number = Date.now()): readonly ProjectMethodFix[] | null {
  return recordFixesReplacing(project, entries, storage, now)?.records ?? null;
}

/**
 * Records that the person resolved one run result. The fixed head is read from `photo` as it is now, so call this
 * after the person's edit is saved. Writes nothing but the ledger. A later fix of the same result replaces the
 * earlier one; past the bound, the oldest records are dropped.
 */
export function recordFix(project: ProjectIdentity, fix: RecordProjectMethodFix, photo: LibraryDocumentRef,
  storage?: FixStorage, now: number = Date.now()): boolean {
  return recordFixes(project, [{ fix, photo }], storage, now) !== null;
}

/** Which record to clear: the one under `ordinal`, and, when given, only while it still has this kind and time. */
export interface ClearProjectMethodFixMatch {
  readonly ordinal: number;
  readonly kind?: ProjectMethodFixKind;
  readonly decidedAt?: number;
  /**
   * The record the cleared one had replaced (`recordFixesReplacing`): it is put back in the same write, so undoing a
   * fix leaves the result as it was decided before, not undecided. Never written when the match clears nothing.
   */
  readonly restore?: ProjectMethodFix;
}

/**
 * Clears several records of one run in one write. A match with `kind` or `decidedAt` removes the saved record only
 * while it still has them, so a fix recorded since (by hand, with Ask, in another tab) is left alone. `evicted`, from
 * the write being undone, puts back the records it dropped at the bound, oldest first, only while the saved ledger is
 * still exactly what that write saved and only when this clear removes something.
 */
export function clearFixes(project: ProjectIdentity, jobId: string, matches: readonly ClearProjectMethodFixMatch[],
  storage?: FixStorage, evicted?: EvictedProjectMethodFixes): boolean {
  if (!isId(jobId) || !matches.every(match => isCount(match.ordinal) && (match.restore === undefined
    || (isFix(match.restore) && match.restore.jobId === jobId && match.restore.ordinal === match.ordinal)))) return false;
  if (evicted && !evicted.records.every(isFix)) return false;
  const byOrdinal = new Map(matches.map(match => [match.ordinal, match]));
  return updateFixes(project, storage, (fixes, saved) => {
    let changed = false;
    const next = fixes.flatMap(entry => {
      const match = entry.jobId === jobId ? byOrdinal.get(entry.ordinal) : undefined;
      if (!match || (match.kind !== undefined && match.kind !== entry.kind)
        || (match.decidedAt !== undefined && match.decidedAt !== entry.decidedAt)) return [entry];
      changed = true;
      return match.restore ? [match.restore] : [];
    });
    if (!changed) return null;
    if (!evicted || saved !== evicted.savedAs) return next;
    const taken = new Set(next.map(entry => JSON.stringify([entry.jobId, entry.ordinal])));
    const back = evicted.records.filter(entry => {
      const slot = JSON.stringify([entry.jobId, entry.ordinal]);
      if (taken.has(slot)) return false;
      taken.add(slot);
      return true;
    });
    return [...back, ...next];
  }) !== null;
}

export function clearFix(project: ProjectIdentity, jobId: string, ordinal: number, storage?: FixStorage): boolean {
  return clearFixes(project, jobId, [{ ordinal }], storage);
}
