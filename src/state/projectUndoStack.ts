import { useMemo } from 'react';
import { create } from 'zustand';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import type { LibraryProject } from '@/lib/library/types';

const MAX_CHANGES_PER_PROJECT = 100;
/** Photo values held across all projects, about 9 MB: 20 changes of a whole 5,000-photo project. */
const MAX_PHOTO_VALUES = 100_000;

/** A write that has not settled after this long no longer holds back the ones behind it. */
const LONGEST_TURN_MS = 5_000;

/**
 * Every saved change to a photo's rating, flag, name, product details or grouping, to the project's name, and every
 * Use the Original or Leave Out pressed on the project page or in Full Review, newest first, for all projects. `recordedWrite` is the only way in. Kept in memory
 * for this tab, until the person leaves the project (`clearProjectChanges`). Archive, delete, export and anything a
 * run does never go in: each has its own way back, or none. Make Shop-Ready on many photos and Keep on a look's results
 * or of Ask's drafts do (`beginProjectStep`): each is one press, and one Undo takes all of it back. Removing photos goes in through `recordProjectRemoval`, as a step nothing takes back.
 */
const useOrder = create<readonly ProjectChange[]>(() => []);
/** Changes taken back whole, the last one first, until the project's next new change. */
const useTakenBack = create<readonly ProjectChange[]>(() => []);
/** Where each change stands in the order: a higher seat is newer. */
const seats = new WeakMap<ProjectChange, number>();
let lastSeat = 0;
/** Steps begun and not finished, per project. */
const running = new Map<string, number>();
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
 * Saves a change to one of those fields and puts it in the order as soon as it is committed, before anything else can
 * fail. `changeOf` returns what the write replaced, or null when it changed nothing. Writing one of those fields
 * without this makes Cmd+Z take back an older change instead.
 */
export function recordedWrite<R, C extends ProjectChange>(
  projectId: string, write: () => Promise<R>, changeOf: (written: R) => C | null,
): Promise<{ result: R; change: C | null }> {
  return inProjectTurn(projectId, async () => {
    const result = await write();
    const change = changeOf(result);
    if (change) record(change);
    return { result, change };
  });
}

/**
 * For a step that takes long: it stands in the order where it was pressed, so what the person does while it runs is
 * newer. Call the returned function once when it ends, with the change it made or null. Until then Undo and Redo must
 * wait (`projectStepRunning`): they would pass over it to an older change. Never call either inside a turn.
 */
export function beginProjectStep(projectId: string): (change: ProjectChange | null) => Promise<void> {
  running.set(projectId, (running.get(projectId) ?? 0) + 1);
  const seated = inProjectTurn(projectId, async () => (lastSeat += 1));
  return async change => {
    try {
      const seat = await seated;
      if (change) await inProjectTurn(projectId, async () => record(change, seat));
    } finally {
      const left = (running.get(projectId) ?? 1) - 1;
      if (left > 0) running.set(projectId, left); else running.delete(projectId);
    }
  };
}

export function projectStepRunning(projectId: string): boolean {
  return running.has(projectId);
}

/**
 * Puts photos just taken out of the project on top of the order, whatever took them out. Nothing brings them back, and
 * Undo says so instead of taking the step before for the newest. Removals in a row are one step. A step whose photos are
 * all gone leaves the order: no Undo can be offered for it any more.
 */
export function recordProjectRemoval({ id: projectId, createdAt, documents }: LibraryProject, removedIds: readonly string[]): void {
  if (removedIds.length === 0) return;
  const here = new Set(documents.map(ref => ref.id));
  useOrder.setState(order => order.filter(({ projectId: owner, field, changes }) => owner !== projectId || field === 'name' || field === 'removal'
    || changes.some(({ id }) => here.has(id))), true);
  const newest = newestProjectChange(projectId, createdAt);
  const before = newest?.field === 'removal' ? newest.changes : [];
  if (before.length > 0) useOrder.setState(order => order.filter(entry => entry !== newest), true);
  record({ projectId, createdAt, field: 'removal', changes: [...before, ...removedIds.map(id => ({ id, before: null, after: null }))] });
}

/** Lets go of a removal on top of the order and returns the step under it. With none under it, it stays: null. */
export function passProjectRemoval(removal: ProjectChange): ProjectChange | null {
  const own = useOrder.getState().filter(entry => entry.projectId === removal.projectId && entry.createdAt === removal.createdAt);
  const under = own.findIndex(entry => entry.field !== 'removal');
  if (under < 0) return null;
  own.slice(0, under).forEach(retireProjectChange);
  return own[under]!;
}

function record(change: ProjectChange, seat = lastSeat += 1): void {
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

/** `retireProjectChange` for a change taken back whole: Redo can make it again. One the person left behind is not kept. */
export function takeBackProjectChange(change: ProjectChange): void {
  const held = useOrder.getState().includes(change);
  retireProjectChange(change);
  if (held) useTakenBack.setState(order => [change, ...order], true);
}

/** Forgets a taken-back change. With `again`, the change Redo made from it becomes the newest one; the rest of Redo stays. */
export function settleProjectRedo(change: ProjectChange, again?: ProjectChange): void {
  if (!useTakenBack.getState().includes(change)) return;
  useTakenBack.setState(order => order.filter(entry => entry !== change), true);
  if (!again) return;
  undone.delete(again);
  seats.set(again, lastSeat += 1);
  useOrder.setState(order => [again, ...order], true);
}

/** Drops a project's Undo and Redo when the person leaves it. Dropped changes were not taken back: they stay saved. */
export function clearProjectChanges(projectId: string): void {
  shortened.delete(projectId);
  for (const use of [useOrder, useTakenBack]) {
    if (use.getState().some(entry => entry.projectId === projectId)) use.setState(order => order.filter(entry => entry.projectId !== projectId), true);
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

/** The change Redo makes again next. */
export function newestTakenBackChange(projectId: string, createdAt: number): ProjectChange | null {
  return useTakenBack.getState().find(change => change.projectId === projectId && change.createdAt === createdAt) ?? null;
}

/** What Undo and Redo would act on, for a control that names it. `stuck`: photos were removed and nothing under that can be undone. */
export function useProjectSteps(projectId: string | null, createdAt: number | null): { undo: ProjectChange | null; redo: ProjectChange | null; stuck: boolean } {
  const own = (change: ProjectChange) => change.projectId === projectId && change.createdAt === createdAt;
  const undo = useOrder(order => order.find(own)) ?? null;
  return { undo, redo: useTakenBack(order => order.find(own)) ?? null,
    stuck: useOrder(order => undo?.field === 'removal' && order.every(change => !own(change) || change.field === 'removal')) };
}

/** A project's changes, newest first. Every Undo control is offered only for the first one. */
export function useProjectChanges(projectId: string): readonly ProjectChange[] {
  const order = useOrder();
  return useMemo(() => order.filter(change => change.projectId === projectId), [order, projectId]);
}
