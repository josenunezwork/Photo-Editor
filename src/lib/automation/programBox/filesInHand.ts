/** What the app itself saw of a program over many files: which of them it had read for each result. A name is only the program's word. */
import type { ProgramBoxResult } from './programBox';

/** A result, or its name alone where nobody wrote down what was read for it. */
export type Made = string | Pick<ProgramBoxResult, 'kind' | 'name' | 'read'>;
interface Reading {
  /** The one file that was in hand when it came, where the program worked file by file. */
  readonly sure: string | null;
  /** In hand behind something else, like a logo that is read once: it counts when the name of the result says so, too. */
  readonly likely: string | null;
  /** That it comes from this file, as its name says, cannot be. */
  readonly speaksAgainst: (named: string, isNumber: ReadonlySet<string>) => boolean;
}
interface Group { readonly read: readonly string[]; readonly results: string[]; readonly before: ReadonlySet<string> }

/** The results that came between two readings belong together. A list tells nothing: it may be about them all. */
function groupsIn(made: readonly Made[], isGiven: ReadonlySet<string>): Group[] {
  const groups: Group[] = [], before = new Set<string>();
  let read: string[] = [];
  for (const one of made) {
    if (typeof one === 'string' || one.read === undefined || one.kind === 'layer') continue;
    read.push(...one.read.filter(name => isGiven.has(name)));
    if (one.kind === 'move') { read = []; continue; }
    if (one.kind === 'file') continue;
    for (const name of read) before.add(name);
    if (read.length > 0 || groups.length === 0) groups.push({ read, results: [one.name], before: new Set(before) }); else groups.at(-1)!.results.push(one.name);
    read = [];
  }
  return groups;
}

/** The names count the results: “product-1”, “product-2”. */
function countUp(names: readonly string[]): boolean {
  const numbers = names.map(name => [...name.replace(/\.[^.]*$/u, '').matchAll(/\d+/gu)].map(([digits]) => Number(digits)));
  return names.length > 1 && numbers[0]!.some((first, place) => numbers.every((some, at) => some[place] === first + at));
}

/** By the name of the result. Empty where nothing was written down. `photos`: the given files that are pictures. */
export function readingsOf(made: readonly Made[], photos: readonly string[]): ReadonlyMap<string, Reading> {
  const groups = groupsIn(made, new Set(photos)), isSole = groups.length === 1;
  if (groups.length === 0) return new Map();
  // A logo that is read again for each photo is no photo of its own.
  const always = photos.filter(name => !isSole && groups.every(({ read }) => read.includes(name))), common = new Set(groups.every(({ read }) => read.some(name => !always.includes(name))) ? always : []);
  const inHand = groups.map(({ read }) => {
    const own = read.filter(name => !common.has(name)), last = own.at(-1) ?? null;
    // All measured first, then one by one: the first of them is read a second time.
    return { last, isOne: last !== null && (new Set(own).size === 1 || own.indexOf(last) < own.length - 1) };
  });
  const sizes = groups.slice(0, -1).map(({ results }) => results.length), least = isSole ? Infinity : Math.min(...sizes), extra = isSole ? 0 : groups.at(-1)!.results.length - least;
  // It reads the next file while it works on this one: what is in hand is always one too far.
  const isAhead = !isSole && !inHand[0]?.isOne && inHand.slice(1).every(({ isOne }) => isOne) && extra > 0;
  const order = isSole ? [...new Set(groups[0]!.read)] : [], counted = isSole && countUp(groups[0]!.results) ? groups[0]!.results : [];
  return new Map(groups.flatMap(({ before, read, results }, group) => results.map((result, at): [string, Reading] => {
    const { isOne, last } = inHand[group]!, isLast = !isSole && group === groups.length - 1;
    return [result, {
      likely: !isSole && !isOne && !isAhead && !(isLast && at >= least) ? last : null,
      // Behind the last file there may be a sheet of them all.
      sure: isOne && !isAhead && !(isLast && at >= least) ? last : null,
      speaksAgainst: (named, isNumber) => {
        if (before.size === 0) return false;
        if (!before.has(named)) return true;
        if (!isNumber.has(named)) return false;
        if (!isSole) return !read.includes(named);
        if (!counted.length) return false;
        const queue = order.length === counted.length ? order : order.filter(name => isNumber.has(name));
        return queue[at] !== named;
      },
    }];
  })));
}
