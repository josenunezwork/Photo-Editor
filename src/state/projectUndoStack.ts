import { useMemo } from 'react';
import { create } from 'zustand';
import { stepWithoutUndo, type ProjectChange, type ProjectStepTurn } from '@/lib/library/projectChangeUndo';
import type { LibraryProject } from '@/lib/library/types';

const MAX_CHANGES_PER_PROJECT = 100;
/** Photo values held across all projects, about 9 MB: 20 changes of a whole 5,000-photo project. */
const MAX_PHOTO_VALUES = 100_000;

/** A write that has not settled after this long no longer holds back the ones behind it. */
const LONGEST_TURN_MS = 5_000;

/**
 * Everything a person did to a stored project, newest first, for all projects: the project page takes back the newest of
 * its project, the Library the newest that can be done on its list. Every write says how it goes back, or that it
 * cannot (`ProjectWriteStep`). Kept in memory for this tab, until the person goes elsewhere (`clearProjectChanges`).
 * Exports and what a run does never go in. Make Shop-Ready on many photos and Keep on a look's results
 * or of Ask's drafts do (`beginProjectStep` in `projectLongStep`): each is one press, and one Undo takes all of it back.
 */
const useOrder = create<readonly ProjectChange[]>(() => []);
/** Changes taken back whole, the last one first, until the project's next new change. */
const useTakenBack = create<readonly ProjectChange[]>(() => []);
// The one place where Redo ends, whatever ends it: photos taken out keep their pixels exactly that long.
useTakenBack.subscribe((order, before) => { for (const entry of before) if (!order.includes(entry)) entry.takenOut?.letGo(); });
/** Where each change stands in the order: a higher seat is newer. */
const seats = new WeakMap<ProjectChange, number>();
let lastSeat = 0;
const turns = new Map<string, Promise<void>>();
const undone = new WeakSet<ProjectChange>();
const retireListeners = new Set<(change: ProjectChange) => void>();
/** Projects (id to `createdAt`) whose oldest changes were dropped since the person was last told. */
const shortened = new Map<string, number>();

/** Subscribes to changes retired (undone or discarded) so UI state tied to a change clears with Cmd+Z. */
export function subscribeProjectChangeRetired(listener: (change: ProjectChange) => void): () => void {
  retireListeners.add(listener);
  return () => { retireListeners.delete(listener); };
}

/**
 * Runs one project's recorded writes and undos one at a time, in the order they were asked for. An undo therefore
 * starts only once every earlier write is in the order. A turn holds the write alone: reading or checking files in it
 * makes every other save in the project wait. Never ask for a turn inside a turn: it would wait for itself.
 */
export function inProjectTurn<T>(projectId: string, task: () => Promise<T>): Promise<T> {
  const before = turns.get(projectId);
  let finish!: () => void;
  const turn = new Promise<void>(resolve => {
    finish = () => {
      if (turns.get(projectId) === turn) turns.delete(projectId);
      resolve();
    };
  });
  turns.set(projectId, turn);
  const run = async () => {
    const limit = setTimeout(finish, LONGEST_TURN_MS);
    try { return await task(); } finally { clearTimeout(limit); finish(); }
  };
  return before ? before.then(run) : run();
}

/**
 * Saves a change and puts it in the order as soon as it is committed, before anything else can fail. `changeOf` returns
 * what the write replaced, `stepWithoutUndo` when nothing can take it back, or null when it changed nothing.
 */
export function recordedWrite<R, C extends ProjectChange>(
  projectId: string, write: (step: ProjectStepTurn) => Promise<R>, changeOf: (written: R) => C | null,
): Promise<{ result: R; change: C | null }> {
  return inProjectTurn(projectId, async () => {
    const result = await write(true as unknown as ProjectStepTurn);
    const change = changeOf(result);
    if (change) recordNewest(change);
    return { result, change };
  });
}

/** Steps a person takes for one: removals in a row, notes saved while they are written, the parts of one import, the same thing again. */
function joinedSteps(before: ProjectChange, change: ProjectChange): ProjectChange | null {
  if (before.field !== change.field || before.cannot !== change.cannot) return null;
  const [old, now] = [before.changes[0], change.changes[0]];
  if (!old || !now) return null;
  if (change.field === 'notes') return old.after === now.before ? { ...change, changes: [{ ...now, before: old.before }] } : null;
  const together = change.field === 'added' ? String(old.after).split('|')[0] === String(now.after).split('|')[0]
    : change.field === 'cannot' && (change.cannot === 'removal' || (old.id === now.id && before.changes.length === change.changes.length));
  if (!together) return null;
  const ids = new Set(change.changes.map(({ id }) => id));
  return { ...change, changes: [...before.changes.filter(({ id }) => !ids.has(id)), ...change.changes] };
}

/** Puts a change on top of the order, for one that is already saved, and returns the step it became. */
export function recordNewest(change: ProjectChange): ProjectChange {
  // Photos that arrive in a project just made (a drop, a backup brought back) belong to its making, whatever was set in between.
  const made = change.field === 'added' ? useOrder.getState().find(entry => entry.projectId === change.projectId && entry.cannot === 'created') : undefined;
  if (made) {
    clearProjectChanges(change.projectId);
    recordProjectChangeAt(made);
    return made;
  }
  // One import is one step, where it began, also when the person rated a photo while the rest was still arriving.
  const begun = change.field === 'added' ? useOrder.getState().find(entry => entry.projectId === change.projectId && entry.createdAt === change.createdAt && joinedSteps(entry, change)) : undefined;
  if (begun) {
    const whole = joinedSteps(begun, change)!;
    useOrder.setState(order => order.filter(entry => entry !== begun), true);
    recordProjectChangeAt(whole, seats.get(begun));
    return whole;
  }
  const newest = newestProjectChange(change.projectId, change.createdAt);
  // A color set back by hand or by its notice, and Restore on what was just deleted, take the step back: a second one would only return to it.
  // A set archived together is never taken back by one of its projects: the others are still archived.
  if (newest && !newest.kept && (change.field === 'colorTag' || change.field === 'archivedAt' || change.field === 'deletedAt')
    && newest.field === change.field && newest.changes[0]?.before === change.changes[0]?.after) {
    takeBackProjectChange(newest);
    return newest;
  }
  const joined = newest && joinedSteps(newest, change);
  if (joined) useOrder.setState(order => order.filter(entry => entry !== newest), true);
  recordProjectChangeAt(joined ?? change);
  return joined ?? change;
}

/**
 * Puts photos just taken out of the project on top of the order, whatever took them out. A step whose photos are all
 * gone leaves the order: no Undo can be offered for it any more.
 */
export function recordProjectRemoval(project: LibraryProject, removedIds: readonly string[]): void {
  if (removedIds.length === 0) return;
  const here = new Set([project.id, ...project.documents.map(ref => ref.id)]);
  useOrder.setState(order => order.filter(({ projectId, field, changes }) => projectId !== project.id || field === 'cannot'
    || changes.some(({ id }) => here.has(id))), true);
  recordNewest(stepWithoutUndo(project, 'removal', removedIds));
}

/** Lets go of a step nothing takes back and returns the one under it, in the project or in the Library's order. With none under it, it stays: null. */
export function passStepWithoutUndo(step: ProjectChange, inLibrary: boolean): ProjectChange | null {
  const own = useOrder.getState().filter(inLibrary ? isDoneInLibrary : entry => entry.projectId === step.projectId && entry.createdAt === step.createdAt);
  const under = own[own.indexOf(step) + 1];
  if (under) retireProjectChange(step);
  return under ?? null;
}

/** For `beginProjectStep` alone, inside a turn: a place in the order for a change that comes later, and the change put there. */
export const takeProjectSeat = (): number => lastSeat += 1;

export function recordProjectChangeAt(change: ProjectChange, seat = takeProjectSeat()): void {
  seats.set(change, seat);
  const { projectId, createdAt } = change;
  if (useTakenBack.getState().some(entry => entry.projectId === projectId)) useTakenBack.setState(order => order.filter(entry => entry.projectId !== projectId), true);
  const order = useOrder.getState().filter(entry => entry.projectId !== projectId || entry.createdAt === createdAt);
  let own = 1 + order.filter(entry => entry.projectId === projectId).length;
  let values = order.reduce((sum, entry) => sum + entry.changes.length, change.changes.length);
  const dropped = new Set<ProjectChange>();
  const oldestFirst = [...order].reverse();
  // This project pays for its own change first; another project loses its oldest only when that is not enough.
  for (const entry of oldestFirst.filter(entry => entry.projectId === projectId)) {
    if (own <= MAX_CHANGES_PER_PROJECT && values <= MAX_PHOTO_VALUES) break;
    dropped.add(entry);
    own -= 1;
    values -= entry.changes.length;
  }
  for (const entry of oldestFirst.filter(entry => entry.projectId !== projectId)) {
    if (values <= MAX_PHOTO_VALUES) break;
    dropped.add(entry);
    values -= entry.changes.length;
  }
  for (const entry of dropped) shortened.set(entry.projectId, entry.createdAt);
  const kept = order.filter(entry => !dropped.has(entry));
  const newer = kept.filter(entry => (seats.get(entry) ?? 0) > seat);
  useOrder.setState([...newer, change, ...kept.filter(entry => !newer.includes(entry))], true);
}

export function retireProjectChange(change: ProjectChange): void {
  const fresh = !undone.has(change);
  undone.add(change);
  useOrder.setState(order => order.filter(entry => entry !== change), true);
  if (fresh) for (const listener of retireListeners) listener(change);
}

/** `retireProjectChange` for a change taken back: Redo can make `again` of it. One the person left behind is not kept. */
export function takeBackProjectChange(change: ProjectChange, again = change): void {
  const held = useOrder.getState().includes(change);
  retireProjectChange(change);
  // What can never be made again is not offered: "Redo Keep" would only say no.
  if (held && again.kept?.noRedo === undefined) useTakenBack.setState(order => [again, ...order], true); else again.takenOut?.letGo();
}

/** Forgets a taken-back change. With `again`, the change Redo made from it becomes the newest one; the rest of Redo stays. */
export function settleProjectRedo(change: ProjectChange, again?: ProjectChange): void {
  if (!useTakenBack.getState().includes(change)) return;
  useTakenBack.setState(order => order.filter(entry => entry !== change), true);
  if (!again) return;
  undone.delete(again);
  seats.set(again, takeProjectSeat());
  useOrder.setState(order => [again, ...order], true);
}

/** Drops the Undo and Redo of one project, or of all when the person goes elsewhere. Dropped changes were not taken back: they stay saved. */
export function clearProjectChanges(projectId?: string): void {
  if (projectId === undefined) shortened.clear(); else shortened.delete(projectId);
  const goes = (entry: ProjectChange) => projectId === undefined || entry.projectId === projectId;
  for (const use of [useOrder, useTakenBack]) {
    if (use.getState().some(goes)) use.setState(order => order.filter(entry => !goes(entry)), true);
  }
}

/** Whether a change was taken back. One dropped at the limit was not: it stays in the project for good. */
export function projectChangeUndone(change: ProjectChange): boolean {
  return undone.has(change);
}

/** True once after the limit dropped changes of this project, for an Undo that finds nothing left. */
export function takeUndoLimitNotice(projectId: string, createdAt: number): boolean {
  return shortened.get(projectId) === createdAt && shortened.delete(projectId);
}

/** The change Undo takes back next. */
export function newestProjectChange(projectId: string, createdAt: number): ProjectChange | null {
  return useOrder.getState().find(change => change.projectId === projectId && change.createdAt === createdAt) ?? null;
}

/** Every change of a project that Undo still holds, newest first. */
export const projectChangesNewestFirst = (projectId: string, createdAt: number): readonly ProjectChange[] =>
  useOrder.getState().filter(change => change.projectId === projectId && change.createdAt === createdAt);

/** What a person can do on the Library's list: change a project itself (its one entry carries the project's id) or drop photos on it. */
const isDoneInLibrary = ({ projectId, field, changes }: ProjectChange): boolean => field === 'added' || changes[0]?.id === projectId;

/** The change Undo takes back next in the Library, whichever project it was made to. */
export const newestLibraryChange = (): ProjectChange | null => useOrder.getState().find(isDoneInLibrary) ?? null;
export const useNewestLibraryChange = (): ProjectChange | null => useOrder(order => order.find(isDoneInLibrary)) ?? null;

/** The import that brought this photo, if its step still stands. */
export const addedStepWith = (projectId: string, photoId: string): ProjectChange | undefined => useOrder.getState()
  .find(entry => entry.projectId === projectId && entry.field === 'added' && entry.changes.some(({ id }) => id === photoId));

/** The change Redo makes again next. */
export function newestTakenBackChange(projectId: string, createdAt: number): ProjectChange | null {
  return useTakenBack.getState().find(change => change.projectId === projectId && change.createdAt === createdAt) ?? null;
}

/** What Undo and Redo would act on, for a control that names it. `stuck`: nothing in the order can be undone. */
export function useProjectSteps(projectId: string | null, createdAt: number | null): { undo: ProjectChange | null; redo: ProjectChange | null; stuck: boolean } {
  const own = (change: ProjectChange) => change.projectId === projectId && change.createdAt === createdAt;
  const undo = useOrder(order => order.find(own)) ?? null;
  return { undo, redo: useTakenBack(order => order.find(own)) ?? null,
    stuck: useOrder(order => undo?.field === 'cannot' && order.every(change => !own(change) || change.field === 'cannot')) };
}

/** A project's changes, newest first. Every Undo control is offered only for the first one. */
export function useProjectChanges(projectId: string): readonly ProjectChange[] {
  const order = useOrder();
  return useMemo(() => order.filter(change => change.projectId === projectId), [order, projectId]);
}
