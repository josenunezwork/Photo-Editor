/** How much of a set a computer does at once, by its cores and its memory. */
export interface SideBySide {
  /** Photos cut out at once, each with a finder of its own. */
  readonly cuts: number;
  /** Threads for each of those finders: its mask is the same on any number of them. */
  readonly threads: number;
  /** Questions under way at once. */
  readonly asks: number;
}

const GB = 1024 ** 3;
/** Left for the window, the program box and whatever else runs. */
const CORES_LEFT = 4;
/** A cut keeps about three cores busy; its finder holds 1.7 GB, and a large photo half a gigabyte more. */
const CORES_A_CUT = 3, BYTES_A_CUT = 2.2 * GB, MEMORY_SHARE = 0.35;
const FEWEST_CUTS = 2, MOST_CUTS = 10, MOST_THREADS = 4;
/** Any engine takes so many. */
export const FEWEST_ASKS = 4;
/** Each question is a command of its own on this Mac. */
const BYTES_AN_ASK = 8 * GB, MOST_ASKS = 12;

const between = (least: number, value: number, most: number): number => Math.max(least, Math.min(most, Math.floor(value)));
export const asksAtOnce = (memoryBytes: number): number => between(FEWEST_ASKS, memoryBytes / BYTES_AN_ASK, MOST_ASKS);
export function sideBySide(cores: number, memoryBytes: number): SideBySide {
  const free = Math.max(1, cores - CORES_LEFT), cuts = between(FEWEST_CUTS, Math.min(free / CORES_A_CUT, memoryBytes * MEMORY_SHARE / BYTES_A_CUT), MOST_CUTS);
  return { cuts, threads: between(1, free / cuts, MOST_THREADS), asks: asksAtOnce(memoryBytes) };
}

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
