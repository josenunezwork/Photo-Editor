import { countText } from '@/lib/shell/copyFormat';
import { resolveNeedYouReason } from './catalogue-flow/needYouGroups';
import { NEED_YOU_COPY, NEED_YOU_REASON_COPY, type NeedYouReasonKind } from './catalogue-flow/needYouCopy';
import type { AskSetGridResult, AskSetGridResults } from './askSetGridBridge';
import type { ResultGridOrder } from './catalogue-flow/resultGridOrder';

/**
 * The photos of a set on the grid that the person should look at, each with why in a few words. Pure: the grid puts them
 * first, the bar counts them once, and a chip shows only those with one reason. A photo the person ticks is their own yes.
 */

/** What the cutout check calls a doubt, where the shared list of reasons has no word of its own for it. */
const CHECKED: Readonly<Record<string, NeedYouReasonKind>> = {
  'person-or-pet': 'person-or-animal', 'busy-scene': 'busy-background', 'cluttered-surroundings': 'busy-background',
  'incomplete-subject': 'ragged-edge', failed: 'source-unreadable',
};

export function askSetDoubtKind(reason: string): NeedYouReasonKind {
  return CHECKED[reason] ?? resolveNeedYouReason(reason);
}

export const askSetDoubtWord = (kind: NeedYouReasonKind): string => NEED_YOU_REASON_COPY[kind].label;

type Doubted = Pick<AskSetGridResult, 'refId' | 'doubt' | 'included' | 'setAside'>;
/** A reason, or the good drafts the person took out of Keep themselves. */
export type AskSetDoubtKind = NeedYouReasonKind | 'set-aside';

export interface AskSetDoubtGroup { readonly kind: AskSetDoubtKind; readonly label: string; readonly refIds: readonly string[] }

/** The photos to look at by reason, the largest group first, and last those the person took out. A ticked photo is settled. */
export function askSetDoubtGroups(results: Iterable<Doubted>): readonly AskSetDoubtGroup[] {
  const groups = new Map<NeedYouReasonKind, string[]>(), out: string[] = [];
  for (const { refId, doubt, included, setAside } of results) {
    if (setAside) out.push(refId);
    else if (doubt && !included) groups.set(doubt, [...groups.get(doubt) ?? [], refId]);
  }
  const sorted: AskSetDoubtGroup[] = [...groups].map(([kind, refIds]) => ({ kind, label: askSetDoubtWord(kind), refIds })).sort((a, b) => b.refIds.length - a.refIds.length);
  return out.length ? [...sorted, { kind: 'set-aside', label: NEED_YOU_COPY.setAsideLabel, refIds: out }] : sorted;
}

/** What the grid shows of a set: everything, all doubtful photos, or those with one reason. */
export type AskSetShow = 'all' | 'check' | AskSetDoubtKind;

/** A photo ticked while its reason is shown stays in view until another chip is pressed: only its count changes. */
export function askSetShows(show: AskSetShow, result: Pick<AskSetGridResult, 'doubt' | 'setAside'> | undefined): boolean {
  if (show === 'all') return true;
  return show === 'check' ? Boolean(result?.doubt) : show === 'set-aside' ? result?.setAside === true : result?.doubt === show;
}

/** The set's order with only the photos a chip shows. */
export function askSetOnly<T>(order: ResultGridOrder<T>, idOf: (photo: T) => string, results: Pick<AskSetGridResults, 'byRef'>, show: AskSetShow): ResultGridOrder<T> {
  if (show === 'all') return order;
  const shown = (photo: T) => askSetShows(show, results.byRef.get(idOf(photo)));
  const ready = order.ready.filter(shown);
  return { pinned: [], ready, rest: [], order: ready };
}

/** The photos the next sentence is about: those of the chip that is shown, or all that are not going to be kept. */
export function askSetSays(groups: readonly AskSetDoubtGroup[], show: AskSetShow): readonly string[] {
  return groups.filter(({ kind }) => show === 'all' || (show === 'check' ? kind !== 'set-aside' : kind === show)).flatMap(({ refIds }) => refIds);
}

export const ASK_SET_DOUBT_COPY = {
  row: 'Photos to check',
  all: (count: number) => `All ${countText(count)}`,
  check: (count: number) => `To check ${countText(count)}`,
  reason: (label: string, count: number) => `${label} ${countText(count)}`,
  /** The button that hands the shown doubtful photos to Ask's words. */
  say: (count: number) => count === 1 ? 'Say What to Do with It…' : `Say What to Do with These ${countText(count)}…`,
  sayMeaning: 'Your next sentence in Ask changes only these photos',
  review: 'One by One',
  reviewMeaning: 'Shows this set in Ask, one photo under the other',
  onGrid: 'On the Grid',
  onGridMeaning: 'Shows this set on the project’s grid again',
  aimed: (count: number) => count === 1 ? 'Only 1 photo' : `Only ${countText(count)} photos`,
  aimedOff: 'Say it about all photos again',
  placeholder: (count: number) => count === 1 ? 'What should happen with this photo? “Just crop it square”' : `What should happen with these ${countText(count)}? “Just crop them square”`,
} as const;
