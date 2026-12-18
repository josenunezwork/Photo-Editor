/**
 * The photos the person leaves out of a look, chosen from the grid (ADR draft-ps-m3-scope). Before the look exists the
 * choice is held on this page and written by `commitPending` once the look is used; with a look, each choice is
 * written at once. A record write never blocks the person: a refused write still holds for this visit.
 *
 * The page imports this hook statically, so the record code comes in with `import()` only.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { LeftAloneDecision } from '@/lib/automation/project/record/lookScope';
import type { LibraryProject } from '@/lib/library/types';
import { loadLookScopeRecord, notifyLeftAloneChanged, subscribeLeftAlone } from './lookScopeCoverage';

/**
 * Held on the page across remounts: the choice before a look exists, and every choice made with a look, per look.
 * Held choices override the record for this visit, so a refused write still holds and nothing flickers back while the
 * record is re-read.
 */
interface VisitScope {
  pending: ReadonlySet<string>;
  readonly heldChoices: Map<string, Map<string, LeftAloneDecision>>;
}

const visits = new Map<string, VisitScope>();
const visitListeners = new Set<() => void>();
let visitVersion = 0;
const EMPTY: ReadonlySet<string> = new Set();

const keyOf = (project: LibraryProject) => `${project.id}\u0000${project.createdAt}`;

/**
 * The choice made before the look exists also lives in this tab's session storage, so a reload keeps it until the look
 * is used (and written to the record) or the tab closes. Only photo ids; never required: a blocked store holds it for
 * the visit only.
 */
const PENDING_PREFIX = 'gimpshop.lookScope.pending.v1:';
function readPending(key: string): ReadonlySet<string> {
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(PENDING_PREFIX + key) ?? '[]');
    return Array.isArray(parsed) && parsed.length && parsed.every(id => typeof id === 'string') ? new Set(parsed as string[]) : EMPTY;
  } catch {
    return EMPTY;
  }
}
function writePending(key: string, pending: ReadonlySet<string>): void {
  try {
    if (pending.size) sessionStorage.setItem(PENDING_PREFIX + key, JSON.stringify([...pending]));
    else sessionStorage.removeItem(PENDING_PREFIX + key);
  } catch { /* Held for this visit only. */ }
}
function setPending(key: string, visit: VisitScope, pending: ReadonlySet<string>): void {
  visit.pending = pending;
  writePending(key, pending);
}

function visitOf(key: string): VisitScope {
  let visit = visits.get(key);
  if (!visit) visits.set(key, visit = { pending: readPending(key), heldChoices: new Map() });
  return visit;
}
function changed(): void {
  visitVersion += 1;
  for (const listener of [...visitListeners]) listener();
}
const subscribeVisits = (listener: () => void) => { visitListeners.add(listener); return () => { visitListeners.delete(listener); }; };
const readVisitVersion = () => visitVersion;

/** Forgets every page-held choice, and the session copy unless `reload` (which is what a page reload forgets). Tests only. */
export function resetLookScopeForTests(options: { readonly reload?: boolean } = {}): void {
  if (!options.reload) for (const key of visits.keys()) writePending(key, EMPTY);
  visits.clear();
  changed();
}

async function writeChoice(project: LibraryProject, lookMethodId: string, refIds: readonly string[], decision: LeftAloneDecision) {
  try {
    const { writeLeftAlone, projectRecord } = await loadLookScopeRecord();
    return await writeLeftAlone(projectRecord(), { projectId: project.id, projectCreatedAt: project.createdAt }, lookMethodId, refIds, decision);
  } catch {
    return { written: 0, refused: refIds.length };
  }
}

async function readRecorded(project: LibraryProject, lookMethodId: string): Promise<ReadonlySet<string>> {
  try {
    const { readLeftAlone, projectRecord } = await loadLookScopeRecord();
    return (await readLeftAlone(projectRecord(), { projectId: project.id, projectCreatedAt: project.createdAt })).byLook.get(lookMethodId) ?? EMPTY;
  } catch {
    return EMPTY;
  }
}

function holdForVisit(visit: VisitScope, lookMethodId: string, refIds: readonly string[], decision: LeftAloneDecision): void {
  let held = visit.heldChoices.get(lookMethodId);
  if (!held) visit.heldChoices.set(lookMethodId, held = new Map());
  for (const id of refIds) held.set(id, decision);
}

export interface LookScope {
  readonly leftAloneIds: ReadonlySet<string>;
  /** The record has answered for this look (always true before a look exists): an empty set then means none. */
  readonly known: boolean;
  /** Leaves out the photos with no result yet; returns how many it took. */
  leaveAlone(ids: readonly string[]): Promise<number>;
  /** Brings left-alone photos back to the look; returns how many came back. */
  useOnTheseToo(ids: readonly string[]): Promise<number>;
  /** Writes the choice made before the look existed under that look's id, once. */
  commitPending(lookMethodId: string): Promise<void>;
}

export function useLookScope(
  project: LibraryProject, lookMethodId: string | null, lookStates: ReadonlyMap<string, ProjectPhotoResolvedLookState>,
): LookScope {
  const key = keyOf(project);
  const version = useSyncExternalStore(subscribeVisits, readVisitVersion);
  const [recorded, setRecorded] = useState<{ key: string; look: string; ids: ReadonlySet<string> } | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => subscribeLeftAlone(id => { if (id === project.id) setRevision(value => value + 1); }), [project.id]);
  useEffect(() => {
    if (!lookMethodId) return;
    let current = true;
    void readRecorded(project, lookMethodId).then(ids => { if (current) setRecorded({ key, look: lookMethodId, ids }); });
    return () => { current = false; };
  }, [key, lookMethodId, project, revision]);

  const leftAloneIds = useMemo(() => {
    void version; // The page-held store changes in place; its version alone triggers the re-read.
    const visit = visitOf(key);
    if (!lookMethodId) return visit.pending;
    const out = new Set(recorded?.key === key && recorded.look === lookMethodId ? recorded.ids : EMPTY);
    for (const [id, decision] of visit.heldChoices.get(lookMethodId) ?? []) {
      if (decision === 'leave') out.add(id);
      else out.delete(id);
    }
    return out;
  }, [key, lookMethodId, recorded, version]);

  const leaveAlone = useCallback(async (ids: readonly string[]) => {
    // Only a photo with no result under the look may be left alone (`none → left-alone` in PHOTO_LOOK_MOVES): leaving
    // out a photo with a draft, a kept result or a fix would hide work the person can still act on.
    const taken = [...new Set(ids)].filter(id => (lookStates.get(id) ?? 'none') === 'none' && !leftAloneIds.has(id));
    if (!taken.length) return 0;
    const visit = visitOf(key);
    if (!lookMethodId) {
      setPending(key, visit, new Set([...visit.pending, ...taken]));
      changed();
      return taken.length;
    }
    holdForVisit(visit, lookMethodId, taken, 'leave');
    changed();
    await writeChoice(project, lookMethodId, taken, 'leave');
    notifyLeftAloneChanged(project.id);
    return taken.length;
  }, [key, leftAloneIds, lookMethodId, lookStates, project]);

  const useOnTheseToo = useCallback(async (ids: readonly string[]) => {
    const back = [...new Set(ids)].filter(id => leftAloneIds.has(id));
    if (!back.length) return 0;
    const visit = visitOf(key);
    if (!lookMethodId) {
      setPending(key, visit, new Set([...visit.pending].filter(id => !back.includes(id))));
      changed();
      return back.length;
    }
    holdForVisit(visit, lookMethodId, back, 'use-the-look');
    changed();
    await writeChoice(project, lookMethodId, back, 'use-the-look');
    notifyLeftAloneChanged(project.id);
    return back.length;
  }, [key, leftAloneIds, lookMethodId, project]);

  const commitPending = useCallback(async (usedLookId: string) => {
    const visit = visitOf(key);
    const pending = [...visit.pending];
    if (!pending.length) return;
    // Cleared before the write, so a second call (or a second run of the same look) writes nothing again.
    setPending(key, visit, EMPTY);
    holdForVisit(visit, usedLookId, pending, 'leave');
    changed();
    await writeChoice(project, usedLookId, pending, 'leave');
    notifyLeftAloneChanged(project.id);
  }, [key, project]);

  const known = !lookMethodId || (recorded?.key === key && recorded.look === lookMethodId);
  return { leftAloneIds, known, leaveAlone, useOnTheseToo, commitPending };
}
