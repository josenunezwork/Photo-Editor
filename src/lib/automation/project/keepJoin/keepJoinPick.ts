/**
 * The half of the "Keep N" rule the project page and Ask import directly: which ordinals a bulk keep may take, given
 * the record's answer, and Ask's engine test. It imports nothing at run time, so importing it never pulls the record
 * code into the page's or Ask's chunk; the record reading lives in `keepJoin.ts`, loaded with `import()`.
 */

/**
 * For one run: the ordinals "Keep N" may take, those the person has to open one by one, and those the record holds
 * back for another reason (set aside, or a check that needs the person). Every ordinal with a readable row is in
 * exactly one of the three; an ordinal with none is in none.
 */
export interface KeepJoin {
  readonly join: ReadonlySet<number>;
  readonly openEach: ReadonlySet<number>;
  readonly held: ReadonlySet<number>;
  /**
   * For ordinals in `openEach` that more clean spot checks would let join: how many more each of its taught steps
   * needs, by step. An ordinal not here is only ever kept by opening it. Steps share a run, so these do not add up to
   * a number a person can be told; `spotCheckWait` counts that along the run's plan.
   */
  readonly checksLeft?: ReadonlyMap<number, ReadonlyMap<string, number>>;
  /** Of a run a taught step changed: ordinals whose spot check or turn-down is in the count already, so looking at one again adds nothing. */
  readonly counted?: ReadonlySet<number>;
}

/**
 * 'loading': the record has not answered yet (the page just opened, or a new run is on the grid); nothing joins.
 * 'no-record': the record answered that it could not tell. `openEach` then holds the ordinals whose stored run items
 * say a part written by the image engine acted on them, when the items could be read.
 */
export type KeepJoinRead =
  | { readonly status: 'loading' }
  | { readonly status: 'no-record'; readonly openEach?: ReadonlySet<number> }
  | ({ readonly status: 'ready' } & KeepJoin);

export const NO_KEEP_JOIN_RECORD: KeepJoinRead = Object.freeze({ status: 'no-record' as const });
export const KEEP_JOIN_LOADING: KeepJoinRead = Object.freeze({ status: 'loading' as const });

/**
 * The ordinals Keep N may take, in the given order. While 'loading': none, so a press in the moment before the
 * record answers cannot sweep up a result nobody looked at. With a ready answer: those in `join`, plus those the record has
 * no row for only when `openEach` is empty, so a run with no engine-written part keeps exactly as before. With
 * 'no-record': all of them except the ones the run's own items put in `openEach`; a failed record write must never
 * block the person.
 */
export function joinable(ordinals: readonly number[], read: KeepJoinRead): readonly number[] {
  if (read.status === 'loading') return [];
  if (read.status === 'no-record') return read.openEach?.size ? ordinals.filter(ordinal => !read.openEach!.has(ordinal)) : ordinals;
  const unknownJoins = read.openEach.size === 0;
  return ordinals.filter(ordinal => read.join.has(ordinal) || (unknownJoins && !read.held.has(ordinal)));
}

/** Ask's set: an engine result never joins a bulk keep; it is kept from its own opened view. */
export function askTileMayJoinKeepAll(tile: { readonly engineDraft?: boolean }): boolean {
  return tile.engineDraft !== true;
}
