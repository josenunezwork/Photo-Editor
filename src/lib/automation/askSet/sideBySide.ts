import { FEWEST_ASKS } from '@/lib/automation/askRoad/contract';

/** How much of a set a computer does at once, by its cores and its memory. */
export interface SideBySide {
  /** Photos cut out at once. All share one finder: it holds more than all else, and a second one saves little of a set's time. */
  readonly cuts: number;
  /** Questions under way at once. */
  readonly asks: number;
}

const GB = 1024 ** 3;
/** Left for the window, the program box and whatever else runs. */
const CORES_LEFT = 4;
/** A cut keeps about three cores busy; a fourth beside the others would mostly wait for the finder. */
const CORES_A_CUT = 3, MEMORY_FOR_A_CUT = 10 * GB, FEWEST_CUTS = 2, MOST_CUTS = 3;
/** Each question is a command of its own on this Mac. */
const BYTES_AN_ASK = 8 * GB, MOST_ASKS = 12;

const between = (least: number, value: number, most: number): number => Math.max(least, Math.min(most, Math.floor(value)));
export const asksAtOnce = (memoryBytes: number): number => between(FEWEST_ASKS, memoryBytes / BYTES_AN_ASK, MOST_ASKS);
export function sideBySide(cores: number, memoryBytes: number): SideBySide {
  return { cuts: between(FEWEST_CUTS, Math.min((cores - CORES_LEFT) / CORES_A_CUT, memoryBytes / MEMORY_FOR_A_CUT), MOST_CUTS), asks: asksAtOnce(memoryBytes) };
}

/**
 * Hard work worked out once (onceForAll.ts): photos and desks under way at once. They wait for answers and for a cut most of the time, while the
 * box takes the program of another one. Each holds its whole photo and what was made of it.
 */
const MEMORY_FOR_A_DESK = 6 * GB, FEWEST_DESKS = 2, MOST_DESKS = 4;
export const desksAtOnce = (memoryBytes: number): number => between(FEWEST_DESKS, memoryBytes / MEMORY_FOR_A_DESK, MOST_DESKS);

/** Finished pictures stored at once: more than four wait for the same disk and database. */
export const keepsAtOnce = (cores: number): number => between(1, cores / 4, 4);

/** So many at a time; the others wait in the order they came. */
export function places(most: number): <T>(work: () => Promise<T>) => Promise<T> {
  const waiting: (() => void)[] = [];
  let going = 0;
  return async (work) => {
    if (going >= most) await new Promise<void>((next) => { waiting.push(next); }); else going += 1;
    try { return await work(); } finally { const next = waiting.shift(); if (next) next(); else going -= 1; }
  };
}

/** Each piece of work takes a free one of these for itself, the last first: the first box is also that of a single wish. The others wait in the order they came. */
export function oneOf<One>(all: readonly One[]): <T>(work: (one: One) => Promise<T>) => Promise<T> {
  const free = [...all], inTurn = places(all.length);
  return (work) => inTurn(async () => { const one = free.pop()!; try { return await work(one); } finally { free.push(one); } });
}

/** Puts names that become ready in any order into parts of `most` in their own order, and gives each part away as soon as it is whole: the same parts as if all had been waited for. */
export function partsInOrder(names: readonly string[], most: number, belongs: (name: string) => boolean, give: (part: readonly string[]) => Promise<void>): { readonly ready: (name: string) => void; readonly all: () => Promise<void> } {
  const done = new Set<string>(), given: Promise<void>[] = [];
  let at = 0, part: string[] = [];
  return {
    ready(name) {
      done.add(name);
      while (at < names.length && done.has(names[at]!)) {
        const one = names[at]!;
        at += 1;
        if (belongs(one)) part.push(one);
        if (part.length === most || (at === names.length && part.length)) { const work = give(part); work.catch(() => undefined); given.push(work); part = []; }
      }
    },
    all: async () => { await Promise.all(given); },
  };
}

/** For work whose last part is done by one at a time: `turn` waits until all who asked before have said `end`. Whoever never asks holds up nobody. */
export function oneAfterAnother(): () => { readonly turn: () => Promise<void>; readonly end: () => void } {
  let last: Promise<void> = Promise.resolve();
  return () => {
    let end = (): void => undefined;
    return { end: () => { end(); }, turn: () => { const before = last; last = new Promise((resolve) => { end = resolve; }); return before; } };
  };
}
