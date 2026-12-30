import { countNoun, countText } from '@/lib/shell/copyFormat';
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
/** A reason, the rare reasons together, or the good drafts the person took out of Keep themselves. */
export type AskSetDoubtKind = NeedYouReasonKind | 'others' | 'set-aside';

/** With more reasons than this the rare ones share one chip, so the row stays one line. */
const MOST_REASONS = 4;

export interface AskSetDoubtGroup { readonly kind: AskSetDoubtKind; readonly label: string; readonly refIds: readonly string[] }

/** The photos to look at by reason, the largest group first, and last those the person took out. A ticked photo is settled. */
export function askSetDoubtGroups(results: Iterable<Doubted>): readonly AskSetDoubtGroup[] {
  const groups = new Map<NeedYouReasonKind, string[]>(), out: string[] = [];
  for (const { refId, doubt, included, setAside } of results) {
    if (setAside) out.push(refId);
    else if (doubt && !included) groups.set(doubt, [...groups.get(doubt) ?? [], refId]);
  }
  const sorted: AskSetDoubtGroup[] = [...groups].map(([kind, refIds]) => ({ kind, label: askSetDoubtWord(kind), refIds })).sort((a, b) => b.refIds.length - a.refIds.length);
  if (sorted.length > MOST_REASONS) sorted.push({ kind: 'others', label: ASK_SET_DOUBT_COPY.others, refIds: sorted.splice(MOST_REASONS - 1).flatMap(({ refIds }) => refIds) });
  return out.length ? [...sorted, { kind: 'set-aside', label: NEED_YOU_COPY.setAsideLabel, refIds: out }] : sorted;
}

/** What the grid shows of a set: everything, or the photos with one reason. */
export type AskSetShow = 'all' | AskSetDoubtKind;

/**
 * The set's order with only the photos a chip shows. A photo ticked while its reason is shown stays in view until another
 * chip is pressed: only its count changes.
 */
export function askSetOnly<T>(order: ResultGridOrder<T>, idOf: (photo: T) => string, results: Pick<AskSetGridResults, 'byRef'>, show: AskSetShow): ResultGridOrder<T> {
  if (show === 'all') return order;
  const named = show === 'others' ? new Set(askSetDoubtGroups(results.byRef.values()).map(({ kind }) => kind)) : null;
  const shown = (photo: T) => {
    const result = results.byRef.get(idOf(photo));
    return show === 'set-aside' ? result?.setAside === true : named ? Boolean(result?.doubt) && !named.has(result!.doubt!) : result?.doubt === show;
  };
  const ready = order.ready.filter(shown);
  return { pinned: [], ready, rest: [], order: ready };
}

/** The photos the next sentence is about: those of the chip that is shown, or all that are not going to be kept. */
export function askSetSays(groups: readonly AskSetDoubtGroup[], show: AskSetShow): readonly string[] {
  return groups.filter(({ kind }) => show === 'all' || kind === show).flatMap(({ refIds }) => refIds);
}

export const ASK_SET_DOUBT_COPY = {
  row: 'Photos to check',
  others: 'Other reasons',
  showOnly: 'Shows only these photos',
  showAll: 'Shows all photos again',
  reason: (label: string, count: number) => `${label} ${countText(count)}`,
  /** The button that hands the shown doubtful photos to Ask's words. */
  say: (count: number) => count === 1 ? 'Change This One…' : `Change These ${countText(count)}…`,
  sayMeaning: 'Your next sentence in Ask changes only these photos',
  review: 'One by One',
  reviewMeaning: 'Shows this set in Ask, one photo under the other',
  onGrid: 'On the Grid',
  onGridMeaning: 'Shows this set on the project’s grid again',
  aimed: (count: number) => `Only ${countNoun(count, 'photo')}`,
  aimedOff: 'Say it about all photos again',
  placeholder: (count: number) => count === 1 ? 'What should happen with this photo? “Just crop it square”' : `What should happen with these ${countText(count)}? “Just crop them square”`,
} as const;
