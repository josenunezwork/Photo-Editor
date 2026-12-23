import type { LibraryDocumentRef } from '@/lib/library/types';
import { type ProjectMethodFix, projectMethodFixHead } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import { loadGroupDecisions, recordKey } from './groupDecisionRecords';
import { type ProjectIdentity, type ClearProjectMethodFixMatch, type FixStorage, type EvictedProjectMethodFixes, isId, isCount, isFix, type RecordProjectMethodFixEntry, type RecordProjectMethodFix, type RecordedProjectMethodFixes, storageKey, parseProjectMethodFixes, listeners, type UpdatedFixes, MAX_PROJECT_METHOD_FIXES_CHARS, MAX_PROJECT_METHOD_FIXES } from '@/ui/projects/projectMethodFixes';

const slotOf = (fix: Pick<ProjectMethodFix, 'jobId' | 'ordinal'>) => JSON.stringify([fix.jobId, fix.ordinal]);

/**
 * The order records are dropped in at the bound: oldest first, but before all others the ones a delivery decision
 * repeats. Readers take those answers from the decision, while a Ready card's answer and a hand or Ask fix are saved
 * nowhere else. `deciding` are records being written whose decision is saved next: without them one press of a large
 * group would push out every answer the ledger alone holds.
 */
function dropOrder(project: ProjectIdentity, fixes: readonly ProjectMethodFix[], deciding: ReadonlySet<ProjectMethodFix>): readonly ProjectMethodFix[] {
  const decided = new Map((loadGroupDecisions(project) ?? []).map(record => [recordKey(record), record]));
  const repeated = new Set(fixes.filter(fix => {
    const decision = decided.get(recordKey(fix));
    return deciding.has(fix) || decision !== undefined && (decision.kind === 'omit' ? 'left-out' : 'original') === fix.kind
      && decision.recordedHead.headTileDocumentId === fix.recordedHead.tileDocumentId
      && decision.recordedHead.revisionAtAdd === fix.recordedHead.revisionAtAdd && decision.recordedHead.versionCount === fix.recordedHead.versionCount;
  }));
  return [...repeated, ...fixes.filter(fix => !repeated.has(fix))];
}

/**
 * The one place the ledger is written, and so the one place its bounds are kept, on every write, a restore included.
 * Null when the ledger could not be read or written.
 */
export function updateFixes(project: ProjectIdentity, storage: FixStorage | undefined,
  update: (fixes: ProjectMethodFix[], saved: string | null) => ProjectMethodFix[] | null,
  deciding: ReadonlySet<ProjectMethodFix> = new Set()): UpdatedFixes | null {
  try {
    const store = storage ?? window.localStorage;
    const key = storageKey(project);
    const current = store.getItem(key);
    let next = update(parseProjectMethodFixes(current), current);
    if (next === null) return { dropped: [], saved: null };
    let dropped: readonly ProjectMethodFix[] = [];
    let saved = JSON.stringify({ v: 1, fixes: next });
    if (next.length > MAX_PROJECT_METHOD_FIXES || saved.length > MAX_PROJECT_METHOD_FIXES_CHARS) {
      const all = next, order = dropOrder(project, all, deciding);
      let count = Math.max(0, all.length - MAX_PROJECT_METHOD_FIXES);
      do {
        dropped = order.slice(0, count++);
        const gone = new Set(dropped);
        next = all.filter(fix => !gone.has(fix));
        saved = JSON.stringify({ v: 1, fixes: next });
      } while (saved.length > MAX_PROJECT_METHOD_FIXES_CHARS && next.length);
    }
    store.setItem(key, saved);
    for (const listener of [...listeners]) listener();
    return { dropped, saved };
  } catch {
    return null;
  }
}

/**
 * Records that the person resolved several run results, in one read, one write and one listener round. All or
 * nothing: an entry whose photo has no saved head, or whose record would not be valid, writes nothing. A later fix
 * of the same result replaces the earlier one; past the bound, records are dropped in `dropOrder`, the ones being
 * written included. Returns what was written and what it replaced (an empty list writes nothing), or null when nothing
 * was written.
 */
export function recordFixesReplacing(project: ProjectIdentity, entries: readonly RecordProjectMethodFixEntry[],
  storage?: FixStorage, now: number = Date.now()): RecordedProjectMethodFixes | null {
  const decidedAt = Math.floor(now);
  const written = new Map<string, ProjectMethodFix>();
  const deciding = new Set<ProjectMethodFix>();
  for (const { fix, photo, decided } of entries) {
    const fixedHead = projectMethodFixHead(photo);
    const record = {
      jobId: fix.jobId, ordinal: fix.ordinal, documentRefId: photo.id, kind: fix.kind,
      recordedHead: fix.recordedHead, fixedHead, decidedAt
    };
    if (!fixedHead || !isFix(record)) return null;
    const slot = slotOf(record);
    written.delete(slot);
    written.set(slot, record);
    if (decided) deciding.add(record);
  }
  if (written.size === 0) return { records: [], replaced: [] };
  const records = [...written.values()];
  let before: readonly ProjectMethodFix[] = [];
  const updated = updateFixes(project, storage, fixes => {
    // Read in the same pass that overwrites them: a second read could miss a record another tab wrote in between.
    before = fixes;
    return [...fixes.filter(entry => !written.has(slotOf(entry))), ...records];
  }, deciding);
  if (!updated) return null;
  const replaced = before.filter(entry => written.has(slotOf(entry)));
  const dropped = new Set(updated.dropped);
  const evicted = before.filter(entry => dropped.has(written.get(slotOf(entry)) ?? entry));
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
 * earlier one; past the bound, records are dropped in `dropOrder`.
 */
export function recordFix(project: ProjectIdentity, fix: RecordProjectMethodFix, photo: LibraryDocumentRef,
  storage?: FixStorage, now: number = Date.now()): boolean {
  return recordFixes(project, [{ fix, photo }], storage, now) !== null;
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
