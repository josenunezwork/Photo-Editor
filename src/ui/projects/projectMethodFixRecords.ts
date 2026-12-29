import { storeText } from '@/lib/platform/storedList';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { type ProjectMethodFix, projectMethodFixHead } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import { loadGroupDecisions, recordKey } from './groupDecisionRecords';
import { type ProjectIdentity, type ClearProjectMethodFixMatch, type FixStorage, type EvictedProjectMethodFixes, isId, isCount, isFix, type RecordProjectMethodFixEntry, type RecordProjectMethodFix, type RecordedProjectMethodFixes, storageKey, parseProjectMethodFixes, listeners, type UpdatedFixes, MAX_PROJECT_METHOD_FIXES_CHARS, MAX_PROJECT_METHOD_FIXES } from '@/ui/projects/projectMethodFixes';

const slotOf = (fix: Pick<ProjectMethodFix, 'jobId' | 'ordinal'>) => JSON.stringify([fix.jobId, fix.ordinal]);

/** Finds the delivery decision that repeats a ledger record; null when the decisions cannot be read. */
function readRepeats(project: ProjectIdentity) {
  const saved = loadGroupDecisions(project);
  if (!saved) return null;
  const decided = new Map(saved.map(record => [recordKey(record), record]));
  return (fix: ProjectMethodFix) => {
    const decision = decided.get(recordKey(fix));
    return decision !== undefined && (decision.kind === 'omit' ? 'left-out' : 'original') === fix.kind
      && decision.recordedHead.headTileDocumentId === fix.recordedHead.tileDocumentId
      && decision.recordedHead.revisionAtAdd === fix.recordedHead.revisionAtAdd && decision.recordedHead.versionCount === fix.recordedHead.versionCount
      ? decision : undefined;
  };
}

/**
 * For a record a write took out while a decision repeated it: when that decision was made. The person can take the
 * answer back while the record is out, which leaves no trace in the ledger. Handed back after that, the record would
 * bring the answer back on its own. In memory by object, like the undo that holds the record.
 */
const repeatedAt = new WeakMap<ProjectMethodFix, number>();

/**
 * Whether an undo may hand back a record: not once the decision that repeated it is gone. While the decisions cannot be
 * read it may, because in doubt a photo stays out.
 */
function handBack(project: ProjectIdentity): (fix: ProjectMethodFix) => boolean {
  const repeats = readRepeats(project);
  return fix => !repeats || !repeatedAt.has(fix) || repeats(fix)?.decidedAt === repeatedAt.get(fix);
}

/**
 * The order records are dropped in at the bound: oldest first, but before all others the ones a delivery decision
 * repeats. Readers take those answers from the decision, while a Ready card's answer and a hand or Ask fix are saved
 * nowhere else. `deciding` are records being written whose decision is saved next: without them one press of a large
 * group would push out every answer the ledger alone holds.
 */
function dropOrder(project: ProjectIdentity, fixes: readonly ProjectMethodFix[], deciding: ReadonlySet<ProjectMethodFix>): readonly ProjectMethodFix[] {
  const repeats = readRepeats(project);
  const repeated = new Set(fixes.filter(fix => deciding.has(fix) || repeats?.(fix)));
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
    if (!storeText(key, saved, true, store)) return null;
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
  const out = [...replaced, ...evicted], repeats = out.length > 0 ? readRepeats(project) : null;
  for (const entry of out) {
    const decision = repeats?.(entry);
    if (decision) repeatedAt.set(entry, decision.decidedAt);
  }
  const atBound = evicted.length > 0 || replaced.length > 0 && before.length >= MAX_PROJECT_METHOD_FIXES;
  return { records, replaced, ...(atBound && updated.saved !== null
    ? { evicted: { records: evicted, order: before.map(slotOf), savedAs: updated.saved } } : {}) };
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
 * the write being undone, also puts back the records it dropped at the bound, only while the saved ledger is still
 * exactly what that write saved and only when this clear removes something. Every record then returns to its old place:
 * the write before, undone next, must find the ledger as it saved it to give back its own. Neither `evicted` nor a
 * match's `restore` brings back a record whose delivery decision is gone (`repeatedAt`).
 */
export function clearFixes(project: ProjectIdentity, jobId: string, matches: readonly ClearProjectMethodFixMatch[],
  storage?: FixStorage, evicted?: EvictedProjectMethodFixes): boolean {
  if (!isId(jobId) || !matches.every(match => isCount(match.ordinal) && (match.restore === undefined
    || (isFix(match.restore) && match.restore.jobId === jobId && match.restore.ordinal === match.ordinal)))) return false;
  if (evicted && !evicted.records.every(isFix)) return false;
  const byOrdinal = new Map(matches.map(match => [match.ordinal, match]));
  return updateFixes(project, storage, (fixes, saved) => {
    let changed = false;
    const mayReturn = handBack(project);
    const next = fixes.flatMap(entry => {
      const match = entry.jobId === jobId ? byOrdinal.get(entry.ordinal) : undefined;
      if (!match || (match.kind !== undefined && match.kind !== entry.kind)
        || (match.decidedAt !== undefined && match.decidedAt !== entry.decidedAt)) return [entry];
      changed = true;
      return match.restore && mayReturn(match.restore) ? [match.restore] : [];
    });
    if (!changed) return null;
    if (!evicted || saved !== evicted.savedAs) return next;
    const taken = new Set(next.map(slotOf));
    const back = evicted.records.filter(entry => !taken.has(slotOf(entry)) && mayReturn(entry));
    const places = new Map(evicted.order.map((slot, index) => [slot, index]));
    const placeOf = (entry: ProjectMethodFix) => places.get(slotOf(entry)) ?? places.size;
    return [...next, ...back].sort((left, right) => placeOf(left) - placeOf(right));
  }) !== null;
}

export function clearFix(project: ProjectIdentity, jobId: string, ordinal: number, storage?: FixStorage): boolean {
  return clearFixes(project, jobId, [{ ordinal }], storage);
}
