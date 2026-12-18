import type { ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';

/**
 * Where each photo sits on the project grid once a look run has finished: the grid itself is the result. Photos that
 * need the person come first (in run order), then the ready ones, then everything else (kept, fixed, left out,
 * untouched). Ready photos keep the order the grid had (the person's sort) unless a measured difference is given, which
 * puts the most changed first; they are never re-sorted into run order, which shuffled the tiles on every run, set of
 * drafts and Keep while the sort still read "Added". Pure: the page builds the pinned row and the rest from it.
 */
export interface ResultGridOrderInput<T> {
  /** The photos as the grid would show them without a run (the current sort and filter). */
  readonly photos: readonly T[];
  readonly idOf: (photo: T) => string;
  /** Each photo's look state; a photo without one is not part of the result. */
  readonly states: ReadonlyMap<string, ProjectPhotoResolvedLookState>;
  /** The photo's place in the run's target list; photos outside the run sort after those in it. */
  readonly runOrdinal: (id: string) => number | undefined;
  /**
   * How much the run changed each ready photo (higher is more). A photo with no entry has not been measured and
   * counts as a small change.
   */
  readonly difference?: ReadonlyMap<string, number>;
  /** A ready photo whose difference is below this is a small change. Defaults to `RESULT_SMALL_CHANGE`. */
  readonly threshold?: number;
}

export interface ResultGridOrder<T> {
  /** Photos that need the person: a check, or a draft they held. */
  readonly pinned: readonly T[];
  /** Ready photos, most changed first. */
  readonly ready: readonly T[];
  /** Kept, fixed and left-out photos, and photos the run did not touch, in their given order. */
  readonly rest: readonly T[];
  /** `pinned`, `ready` and `rest` in one list, the order the grid shows. */
  readonly order: readonly T[];
  /**
   * Index in `order` of the first ready photo under the threshold, where "From here on, small changes" sits; null
   * when every ready photo is a big change or every one is small (a divider at the top says nothing).
   */
  readonly dividerIndex: number | null;
}

/** A measured difference at or above this is a change worth looking at first; the measure's flags score above zero. */
export const RESULT_SMALL_CHANGE = Number.EPSILON;

const NEEDS_YOU: ReadonlySet<ProjectPhotoResolvedLookState> = new Set(['needs-check', 'held']);

/** True when a look state means the photo waits on the person. */
export function resultNeedsYou(state: ProjectPhotoResolvedLookState | undefined): boolean {
  return state !== undefined && NEEDS_YOU.has(state);
}

export function resultGridOrder<T>(input: ResultGridOrderInput<T>): ResultGridOrder<T> {
  const { photos, idOf, states, runOrdinal, difference, threshold = RESULT_SMALL_CHANGE } = input;
  const position = new Map<string, number>();
  for (const [index, photo] of photos.entries()) if (!position.has(idOf(photo))) position.set(idOf(photo), index);
  const byRun = (a: T, b: T) => {
    const ra = runOrdinal(idOf(a)), rb = runOrdinal(idOf(b));
    if (ra !== rb) return ra === undefined ? 1 : rb === undefined ? -1 : ra - rb;
    return (position.get(idOf(a)) ?? 0) - (position.get(idOf(b)) ?? 0);
  };
  const pinned: T[] = [], ready: T[] = [], rest: T[] = [];
  for (const photo of photos) {
    const state = states.get(idOf(photo));
    if (resultNeedsYou(state)) pinned.push(photo);
    else if (state === 'ready') ready.push(photo);
    else rest.push(photo);
  }
  pinned.sort(byRun);
  const amount = (photo: T) => difference?.get(idOf(photo)) ?? 0;
  // Stable: equal amounts (every photo, when nothing was measured) stay in the grid's own order.
  ready.sort((a, b) => amount(b) - amount(a));
  const firstSmall = ready.findIndex(photo => amount(photo) < threshold);
  const dividerIndex = firstSmall > 0 ? pinned.length + firstSmall : null;
  return { pinned, ready, rest, order: [...pinned, ...ready, ...rest], dividerIndex };
}

/** True when a finished run's results are on the grid: some photo is ready or waits on the person. */
export function resultGridShown(order: Pick<ResultGridOrder<unknown>, 'pinned' | 'ready'>): boolean {
  return order.pinned.length > 0 || order.ready.length > 0;
}

/**
 * True for the key that holds the grid's Before: a bare B (no modifier, so Cmd+B and the like keep their meaning)
 * outside a text field, where B is a letter.
 */
export function resultBeforeKey(event: { readonly key: string; readonly metaKey: boolean; readonly ctrlKey: boolean;
  readonly altKey: boolean; readonly target: unknown }): boolean {
  if (event.key !== 'b' && event.key !== 'B') return false;
  if (event.metaKey || event.ctrlKey || event.altKey) return false;
  const target = event.target as { tagName?: string; isContentEditable?: boolean } | null;
  const tag = target?.tagName?.toUpperCase();
  return !(tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable === true);
}
