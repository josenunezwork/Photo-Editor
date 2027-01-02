/**
 * Ask as one place: what a person says, sees and answers, and what the work behind it (the road) owes them. The view
 * (src/ui/canvas/ask-face-lazy) knows no program, no box and no model; it calls an `AskRoad` and shows its events.
 */
import { nextAskLive, NOTHING_LIVE, type AskLiveBox, type AskLiveDoubt, type AskLiveEvent, type AskLiveNow, type AskLivePicture, type AskLivePlace } from '@/lib/automation/askLive/askLiveEvents';

/** `files`: null for the open photo. `pictures`: false when the person keeps the small pictures back. */
export interface AskWish { readonly words: string; readonly files: readonly File[] | null; readonly pictures: boolean; /** An image they added beside the open photo. */ readonly added?: File | null }

/** What leaves with the first press, said before it. */
export interface AskSends {
  /** One short sentence: who gets what. */
  readonly short: (pictures: boolean) => string;
  /** All a person has to know before the press, in one line that stands there unasked: what leaves, to whom, and the most it can cost. Where it is missing, `short` and `pays` stand there. */
  readonly line?: (pictures: boolean) => string;
  /** Advice to say which of several things is meant, where nothing finds it by its name. */
  readonly whichOne?: string;
  /** Whether it goes by the person's plan or is paid by their key, and what it then costs. */
  readonly pays?: string;
  /** All of it, in words. */
  readonly full: (pictures: boolean) => string;
  readonly pictures: readonly Uint8Array<ArrayBuffer>[];
  /** Without the small pictures this cannot be done, so they are not kept back. */
  readonly needsPictures?: boolean;
  /** The very text. */
  readonly text: (wish: AskWish) => string;
}

/** Somebody is there to ask, but not about this: why, and what helps, for the person. */
export interface AskCannot { readonly cannot: string }

/** What is about to be done, shown before it is paid for, or before the rest of many files follows the first three. */
export interface AskPlan {
  /** One line, as a person says it. */
  readonly words: string;
  /** Both 0 when it costs nothing. `mostUsd`: never more than that; what costs more comes back as a new plan. */
  readonly aboutUsd: number;
  readonly mostUsd: number;
  /** Who gets what for it. */
  readonly gets: string;
  /** The words that go with each picture, as long as they are: apart from `gets`, which has to stay in sight. */
  readonly withWords?: readonly string[];
  /** The things it is about, each with its name: a person can leave one out before paying. */
  readonly places?: readonly AskLivePlace[];
  /** The price in words of its own, where it is not one of pictures. */
  readonly price?: string;
  /** How many files are still to come. */
  readonly files?: number;
  /** What is in doubt in those that are done already. */
  readonly doubts?: readonly AskFaceDoubt[];
  /** Something this Mac lacks for the work, to be had with one press. The words on its two buttons; no goes on without it. */
  readonly offer?: { readonly yes: string; readonly no: string };
}

/** `box`: where it is on the open photo. `before`: the same place as it was; `picture` is then the place now, alone. `mendUsd`: what fixing it is about to cost; 0 or none: nothing. */
export interface AskFaceDoubt extends AskLiveDoubt { /** Who found it and how sure that is, in a few words. `why` says none of it. */ readonly from?: string; readonly box?: AskLiveBox; readonly before?: AskLivePicture; readonly mendUsd?: number; /** Of one of many files: where it is on the new picture, and how large that picture is. */ readonly on?: { readonly box: AskLiveBox; readonly width: number; readonly height: number } }

export type AskFaceEvent =
  | AskLiveEvent
  /** Nothing was done, for what the card said before Send is no longer so: it is looked at again and stands there with the person's words, and with why. */
  | { readonly kind: 'card anew'; readonly why: string }
  /** The road waits for `agree`. Also again, when it would cost more than was agreed. */
  | { readonly kind: 'plans'; readonly plan: AskPlan }
  /** What the work has in hand, and no result, in the place of the one before. The photo itself stays as it is. `isWhole`: the whole picture, so it may stand where the photo stands; a close piece never may. */
  | { readonly kind: 'on the way'; readonly picture: AskLivePicture; readonly isWhole?: boolean }
  /** Stands quietly under the line for as long as it works. `since`: when it began, in milliseconds since 1970; a clock runs from there. What is left out stays as it was. */
  | { readonly kind: 'so far'; readonly since?: number; readonly words?: string }
  /** All that was paid for this wish so far. `guessUsd`: what may have been paid besides, where no answer said it. */
  | { readonly kind: 'spent'; readonly usd: number; readonly guessUsd?: number }
  /**
   * Right before `done`: what was done, one short sentence each, and what the person should look at. `keeps`: what Keep would keep, one entry for each
   * new file or layer: the chosen file it was made from, null when it comes from none or from several. Empty: there was only something to say.
   */
  /** What lies there is not kept yet, and is another thing now: its photo is in front again, was changed or is closed. Heard only once the work is done. */
  | { readonly kind: 'did anew'; readonly lines: readonly string[]; readonly short?: readonly string[]; readonly keeps: readonly (string | null)[] }
  /** Right before a `done` that brings nothing: whole paragraphs behind a press, such as what it was made with. */
  | { readonly kind: 'more'; readonly more: readonly string[] }
  /** After `done`: something was made that the card does not show, such as a result that could not be brought. `bring` of the run brings it, and costs nothing. */
  | { readonly kind: 'waits' }
  | { readonly kind: 'did'; readonly lines: readonly string[]; /** What changed, first, and what a person must know before Keep. Then `lines` stand behind Details. */ readonly short?: readonly string[]; /** What it cost, where nobody can say it in dollars. */ readonly paid?: string; /** Whole paragraphs, behind a press. */ readonly more?: readonly string[]; readonly doubts?: readonly AskFaceDoubt[]; readonly keeps?: readonly (string | null)[]; /** It broke off before it was finished, and nobody has looked at it: the first thing to do is to go on. */ readonly isUnfinished?: true; /** It lies there already while the work goes on, and somebody still looks at it: no `done` follows. Without lines it is taken away again. */ readonly isEarly?: true; /** It ended early: so many files it had not come to. `agree` does them, too. */ readonly others?: number; /** New files that stand in the place of no chosen one: made from several, from none, or one more from the same. */ readonly fresh?: readonly AskFaceNew[] };
export interface AskFaceNew { readonly name: string; readonly picture?: AskLivePicture }

export interface AskRoad {
  /** Reads what would be sent; sends nothing. Null when nobody is there to ask. */
  sends(files: readonly File[] | null, signal: AbortSignal, added?: File | null): Promise<AskSends | AskCannot | null>;
  /** In the click itself. Nothing that is paid for leaves before `agree`. */
  begin(wish: AskWish, send: (event: AskFaceEvent) => void): AskRoadRun;
}

/** Work that began with the press in the Ask panel's box, which had said beforehand who gets what. The bar takes it over as it is. */
export interface AskBegun { readonly words: string; readonly files: readonly File[] | null; readonly run: AskRoadRun; /** As in `AskSends`. */ readonly pays?: string; /** Everything the work has said so far, then all that follows. */ readonly hears: (send: (event: AskFaceEvent) => void) => void }

export interface AskLook { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }
export interface AskRoadRun {
  /** In the click under a plan. */
  agree(mostUsd: number, click?: { readonly type: string }): void;
  /** In the click on the no of an offer. */
  goWithout(): void;
  /** In the click on Stop, or on Back while something is in hand: what was finished, was there before, or was paid for stays. */
  stop(): void;
  /** Whether something would be lost with the run: then nobody drops it without a question. */
  holds(): boolean;
  /** “Still wrong?”, the answer to a question, a thing to be left out: goes on from here and begins with `started`. `agreedUsd`: the price that stood on the pressed button, 0 under plain words. What costs more comes back as a plan first. */
  still(words: string, agreedUsd: number): void;
  /** In the click on “Fix It” at one of many files: that one alone is made again, and the others stay as they are. Begins with `started`. */
  mend?(doubt: AskFaceDoubt): void;
  /** What that click sends, to whom, and the most it can cost, said before it. Null: this one cannot be made again alone. */
  mendGoes?(doubt: AskFaceDoubt): string | null;
  /** Who gets what `still` sends, by name, and whether pictures go along. */
  readonly stillGoes: { readonly to: string; readonly hasPictures: boolean };
  /** Whether the no to the plan that stands sends something to them, too, because the work goes on without it. */
  readonly sendsAtNo: boolean;
  /** What a press that says something more can cost at most with the person's key, in words; missing where it is not paid so. */
  readonly nextPays?: string;
  /** In the click: brings what `waits`, beginning with `started`. Until then nobody throws it away but the person. */
  bring?(): void;
  /** While `shows` the photo is seen as it was. */
  before(shows: boolean): void;
  /** What lies on the photo and is not kept yet, small: no longer than `edge`. Null where nothing does, or nobody can read it. */
  look?(edge: number): AskLook | null;
  /** Null: kept, as one step of Undo, or saved. `went`: the same, and where each went. Otherwise a sentence why not. `leaveOut`: files the person does not want. `undecided`: files they have not decided about: those are neither kept nor thrown away, and `waits` says how many are still there; a `did anew` tells what is left to keep. */
  keep(leaveOut: readonly string[], onStep: (words: string) => void, undecided?: readonly string[]): Promise<string | null | { readonly went: string; readonly waits?: number; readonly kept?: readonly { readonly id: string; readonly tile: string }[] }>;
  /** What was made goes back into the project its photos are from. */
  readonly intoProject?: boolean;
  /** Thrown away on purpose: nothing of it stays. */
  drop(): void;
  /** The bar went away and nobody was asked: files that lie nowhere else are offered by the next one. */
  leave(): void;
}

export interface AskFaceNow {
  readonly phase: 'say' | 'works' | 'plans' | 'asks' | 'done' | 'ended';
  readonly live: AskLiveNow;
  readonly plan: AskPlan | null;
  readonly spentUsd: number;
  readonly guessUsd: number;
  readonly did: readonly string[];
  /** Null: the road gave none, and `did` is all there is. */
  readonly short: readonly string[] | null;
  readonly paid: string;
  readonly more: readonly string[];
  readonly doubts: readonly AskFaceDoubt[];
  /** Null: the road did not say. */
  readonly keeps: readonly (string | null)[] | null;
  /** Files it had not come to when it ended early. */
  readonly others: number;
  readonly isUnfinished: boolean;
  /** The result can be seen and kept, and is still being checked. */
  readonly isEarly: boolean;
  readonly fresh: readonly AskFaceNew[];
  /** Something was made that is not shown, and can be fetched at no cost. */
  readonly waits: boolean;
  readonly onTheWay: AskLivePicture | null;
  readonly isWholeOnTheWay: boolean;
  readonly soFar: { readonly since: number | null; readonly words: string };
}

export const NOTHING_ASKED: AskFaceNow = { phase: 'say', live: NOTHING_LIVE, plan: null, spentUsd: 0, guessUsd: 0, did: [], short: null, paid: '', more: [], doubts: [], keeps: null, others: 0, isUnfinished: false, isEarly: false, fresh: [], waits: false, onTheWay: null, isWholeOnTheWay: false, soFar: { since: null, words: '' } };

/** One event more. `agreed` is the person's own press. After an end only a new start moves anything. */
export function nextAskFace(now: AskFaceNow, event: AskFaceEvent | { readonly kind: 'agreed' }): AskFaceNow {
  // Money that is gone is gone, also when its answer comes after Stop.
  if (event.kind === 'spent') return { ...now, spentUsd: Math.max(now.spentUsd, event.usd), guessUsd: event.guessUsd ?? 0 };
  if (event.kind === 'did anew') return now.phase === 'done' ? { ...now, did: event.lines, short: event.short ?? null, keeps: event.keeps } : now;
  if (event.kind === 'waits') return { ...now, waits: true };
  if (event.kind !== 'started' && now.live.end !== null) return now;
  switch (event.kind) {
    case 'agreed': return now.phase === 'plans' ? { ...now, phase: 'works' } : now;
    case 'card anew': return { ...NOTHING_ASKED, spentUsd: now.spentUsd, guessUsd: now.guessUsd };
    case 'more': return { ...now, more: event.more };
    case 'so far': return { ...now, soFar: { since: event.since ?? now.soFar.since, words: event.words ?? now.soFar.words } };
    case 'on the way': return { ...now, onTheWay: event.picture, isWholeOnTheWay: event.isWhole === true };
    case 'plans': return { ...now, phase: 'plans', plan: event.plan };
    // What was said last was about the work before this result.
    case 'did': return { ...now, ...(event.isEarly ? { live: { ...now.live, line: '' } } : {}), did: event.lines, short: event.short ?? null, paid: event.paid ?? '', more: event.more ?? [], doubts: event.doubts ?? [], keeps: event.keeps ?? null, others: event.others ?? 0, isUnfinished: event.isUnfinished === true, isEarly: event.isEarly === true, fresh: event.fresh ?? [] };
    case 'started': return { ...NOTHING_ASKED, phase: 'works', live: nextAskLive(now.live, event), spentUsd: now.spentUsd, guessUsd: now.guessUsd };
    default: {
      const live = nextAskLive(now.live, event);
      if (live.end === null) return { ...now, live };
      if (live.end === 'finished') return { ...now, live, phase: 'done', doubts: now.doubts.length > 0 ? now.doubts : live.doubts };
      return { ...now, live, phase: live.end === 'asks' ? 'asks' : 'ended' };
    }
  }
}
