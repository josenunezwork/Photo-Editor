/** What was handed in to be finished, what speaks against each, and which of them goes out. */
import type { Doubt, Looked } from '@/lib/automation/askLook/look';
import type { RoadEnd } from '@/lib/automation/askRoad/road';
import { besideOthers, type Bare } from '@/lib/automation/askRoad/whatStands';
import type { ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';

export interface Tried {
  readonly outcome: ProgramBoxOutcome;
  /** Of each picture that was looked at, a clean one too; null where nobody could. */
  readonly looks: readonly Looked[];
  /** What a script found of no single picture. */
  readonly told: readonly string[];
  /** What whoever made it says is not right. It weighs nothing: who says it honestly would lose against who says nothing. */
  readonly open: string;
  /** What code measured of pictures that no look spoke of, for the person. It weighs nothing, either. */
  readonly measures?: readonly string[];
  /** Held against the one that stood before it, and not called better: it takes nobody's place. */
  readonly isWorse?: true;
}
/** What is not what they asked for, or fills no place, weighs more than a bad place in it. */
const WHOLE = 2;
const weightOfOne = ({ isMissed, place }: Doubt): number => (place && !isMissed ? 1 : WHOLE);
const isUnlooked = (looks: readonly Looked[]): boolean => looks.some(({ doubts }) => doubts === null);
export const weightOf = ({ looks, told }: Pick<Tried, 'looks' | 'told'>): number => told.length * WHOLE + looks.reduce((sum, { doubts }) => sum + (doubts === null ? WHOLE : doubts.reduce((all, one) => all + weightOfOne(one), 0)), 0);
export const hasOnlySmall = ({ looks, told }: Pick<Tried, 'looks' | 'told'>): boolean => !told.length && !isUnlooked(looks) && looks.every(({ doubts }) => doubts!.every((one) => weightOfOne(one) < WHOLE));
/** The later one goes out when both weigh the same; but one that nobody looked at never before one with only small faults. */
const isBetter = (one: Tried, than: Tried): boolean => (isUnlooked(one.looks) && hasOnlySmall(than) ? false : isUnlooked(than.looks) && hasOnlySmall(one) ? true : weightOf(one) <= weightOf(than));
export const bestOf = (all: readonly Tried[]): Tried | undefined => all.reduce<Tried | undefined>((best, one) => (!best || (one.isWorse !== true && isBetter(one, best)) ? one : best), undefined);
/** Whether the later one would take the place of the other by its weight alone, and by no more than a small fault: whoever did what was asked, or cured what a script found, needs no second look. */
export const isClose = (later: Tried, standing: Tried): boolean => isBetter(later, standing) && weightOf(standing) - weightOf(later) < WHOLE;

/** `against`: its weight. `isUnseen`: nobody checked this state, it only stood there when the work was ended. */
export interface Weighed extends RoadEnd { readonly against?: number; readonly isUnseen?: true; /** Handed in as done, and being looked at just now. */ readonly isHandedIn?: true }
/** What the desk hands in, with the good pictures of the short way whose photos it made nothing of. */
export function besideFirst<T extends Omit<Weighed, 'memory'>>(made: T, first: Bare | null, files: readonly string[]): T {
  const all = made.outcome.results.length ? besideOthers(made, first, files) : made;
  return all === made ? made : { ...all, against: againstOf(made) + weightOf({ looks: all.looks.slice(made.looks.length), told: [] }) };
}
export const againstOf = ({ against, doubts, looks }: Pick<Weighed, 'against' | 'doubts' | 'looks'>): number => against ?? weightOf({ looks, told: doubts });
