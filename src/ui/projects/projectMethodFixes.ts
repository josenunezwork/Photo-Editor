import {
  PROJECT_METHOD_FIX_KINDS, 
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
export interface ProjectIdentity {
  readonly id: string;
  readonly createdAt: number;
}

export type FixStorage = Pick<Storage, 'getItem' | 'setItem'>;
export type LoadedFixes = { readonly ok: true; readonly fixes: readonly ProjectMethodFix[] } | { readonly ok: false };

export const MAX_PROJECT_METHOD_FIXES = 1000;
/** A saved envelope longer than this is refused unparsed; writes drop records to stay under it. */
export const MAX_PROJECT_METHOD_FIXES_CHARS = 1_000_000;
const MAX_ID_LENGTH = 256;
const KEY_PREFIX = 'gimpshop.projectMethodFixes.v1:';
const RECORD_KEYS = ['jobId', 'ordinal', 'documentRefId', 'kind', 'recordedHead', 'fixedHead', 'decidedAt'] as const;
const HEAD_KEYS = ['tileDocumentId', 'revisionAtAdd', 'versionCount'] as const;
export const listeners = new Set<() => void>();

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

export function isId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= MAX_ID_LENGTH;
}

export function isCount(value: unknown): value is number {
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

export function isFix(value: unknown): value is ProjectMethodFix {
  return isRecord(value) && hasExactKeys(value, RECORD_KEYS)
    && isId(value.jobId) && isCount(value.ordinal) && isId(value.documentRefId) && isKind(value.kind)
    && isHead(value.recordedHead) && isHead(value.fixedHead) && isCount(value.decidedAt);
}

export function storageKey(project: ProjectIdentity): string {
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

/** What one ledger write saved, and the records it dropped to stay within both bounds. */
export interface UpdatedFixes {
  readonly dropped: readonly ProjectMethodFix[];
  /** The envelope exactly as written; null when the update wrote nothing. */
  readonly saved: string | null;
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
  /**
   * The caller saves a delivery decision that says the same next, or puts the ledger back. At the bound the record is
   * then dropped before any that the ledger alone holds.
   */
  readonly decided?: true;
}

/** What one ledger write did: the records it wrote, and the earlier records of the same results it took the place of. */
export interface RecordedProjectMethodFixes {
  readonly records: readonly ProjectMethodFix[];
  /** Exactly as they were saved. An undo of this write hands these very objects back through `clearFixes`' `restore`. */
  readonly replaced: readonly ProjectMethodFix[];
  /**
   * What an undo needs to put a ledger at its bound back exactly as it was. Absent below it, or when this write took
   * nothing out.
   * An undo hands it to `clearFixes`, which uses it only while the ledger is still exactly what this write
   * saved: the ledger keeps no history, so after any later write a slot left empty could be one a person cleared
   * since, and putting an old decision back there would undo their clear.
   */
  readonly evicted?: EvictedProjectMethodFixes;
}

/** What one write at the bound took out of the ledger, and the envelope it saved (memory only). */
export interface EvictedProjectMethodFixes {
  /** Those it dropped, and those it replaced with a record that did not fit, oldest first. Empty when every new record fitted. */
  readonly records: readonly ProjectMethodFix[];
  /** The job and ordinal of every record in the ledger before that write, in the ledger's order. */
  readonly order: readonly string[];
  readonly savedAs: string;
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

