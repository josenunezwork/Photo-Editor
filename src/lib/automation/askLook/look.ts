/**
 * Somebody who did not make it looks at a finished picture before it reaches the person. Two questions side by side: a walk over
 * the whole of it in a fixed order, and close pairs of what was laid and changed. Measured on 57 results that two pairs of eyes had
 * judged (docs/adr/2208-one-wish-one-program-and-the-program-calls-the-photo-tools.md): asked in one, half as many faults are seen, and the given picture is taken for the finished one.
 */
import { blank } from '@/lib/automation/askChain/picture';
import { boxAt, MOST_EDGE, view } from '@/lib/automation/askChain/shown';
import type { Box, ModelAsk, Pixels } from '@/lib/automation/askChain/types';
import type { ProgramBoxLaid } from '@/lib/automation/programBox/programBox';
import { quoted } from '@/lib/automation/programBox/seenWords';
import { isRecord } from '@/lib/guards';
import { dimensionText } from '@/lib/shell/copyFormat';

import { beside, closePlaces, placeAt, type Close, type Place } from './pairs';
import type { PartOf } from './partOf';

export const WALK_PAGE = `You check a finished picture for a person who runs a small shop, before it reaches them. A program made it from what they gave; you did not. They want to use it today, in their shop or in print. You see what they gave, and last the finished picture: it is the one with the red frame, and the frame is not part of it. All of them may be scaled for you: never judge size, sharpness or framing by that.

Go through the finished picture in this order. Write what you see there, not what you expect to see.
"asked": every single thing the person asked for, one by one. Is it done, wholly? What should be gone is gone with its shadow, its mirror image and every piece of it that lay over something else. What should have another color has it everywhere, and nothing else took that color. Words and labels are there, spelled as asked, whole, and easy to read. Then look what lies under each word, label and panel that was added: no part of the thing for sale, not even a corner, and no part of another thing in the picture, unless they asked for that.
"stands": every thing that stands, lies or hangs in the finished picture. Follow its foot from its left end to its right end: does all of it touch the ground, or does a side hang in the air? Is it upright, and level with what it stands on, or tipped? Does its shadow begin at its foot? What leans on something in what they gave leans rightly here too, as long as that is still there.
"whole": every thing that was cut out, moved or uncovered. Is all of it there, or is a part sliced off, missing or covered? Does something stick to it that does not belong to it?
"first": somebody sees this picture for the first time and does not know that it was made. What looks wrong to them first? When nothing does, say so.

"ok" is false when the person would send the picture back for it. Then "at" is the place, [left, top, right, bottom] in pixels of the picture with the red frame, just as you see it.
Fine is what they gave already shows in the same way, other things of the room that were in it all along, single specks that one has to search for, and what you cannot tell.

Answer with one JSON object and nothing else:
{"asked": [{"what": "…", "see": "…", "ok": true or false, "at": […]}], "stands": [{"thing": "…", "see": "…", "ok": true or false, "at": […]}], "whole": [{"thing": "…", "see": "…", "ok": true or false, "at": […]}], "first": {"see": "…", "ok": true or false, "at": […]}}
Each "see" is one short plain sentence for the person.`;

export const PAIRS_PAGE = `A program changed a photo for a person who runs a small shop, and nobody has checked it yet. You see close-ups of places in the finished picture, each a pair: on the left the place as it was in what they gave, on the right, in a red frame, the same place now. The frame is not part of the picture. A single picture in a red frame shows only how it is now.

For each close-up follow the edges of what changed, inside the red frame, once around. Then decide: would the person send the picture back for this place?
Send back:
- a rest of what should be gone: a piece of it, its shadow, or a faint outline or ring where it was
- a piece of something else that sticks to a thing, or a fringe in another color along its edge
- a thing that lost a part: a bite, a hole, a side sliced off
- a patch, a smear, a doubled line or a seam that does not go on as the ground around it does
- a shadow that ends in a hard line, or a thing that floats or is tipped where it should stand
Fine:
- everything they asked for, and what comes with it: other things around, another ground, other words and colors
- what the edge of the close-up cuts through. It is a piece out of a larger picture: another thing, a word or a shadow that ends at the red frame goes on outside of it, and is no rest
- what the left half already shows in the same way
- grain, single specks, and differences that one has to search for

Answer with one JSON object and nothing else:
{"close": [{"see": "what is there, one short plain sentence for the person", "ok": true or false}, … one for each close-up, in order]}
"ok" is false when they would send it back.`;

/** One result of an Ask, with what it is compared with. */
export interface Finished {
  readonly name: string;
  readonly now: Pixels;
  /** The given picture it comes from; null when it comes from several, or none. */
  readonly before: Pixels | null;
  /** Where the photo's things were set elsewhere, made larger or smaller, or turned: the photo as it lies in the picture (lies.ts), and as large. It is only looked at, for its pixels are no more the photo's own; `before` is null then, and all that measures leaves it alone. */
  readonly carried?: Pixels;
  /** All given pictures, small, on one sheet; the one photo, where it was `carried`; null when `before` is the only one. */
  readonly given: Pixels | null;
  /** What our program read of the file, which a picture does not show or shows wrongly. */
  readonly known: string;
  /** What else was made for the same wish, in words (askRoad/finishedIn.ts). */
  readonly besides?: string;
  /** It is a given photo that was turned or mirrored (turned.ts), in words. */
  readonly turned?: string;
  /** It is cropped from the only photo, and `before` is that part as it was given. */
  readonly part?: PartOf;
  /** It is a crop: the shares of its photo that are gone at each side. */
  readonly lost?: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number };
  /** Where things and words were laid on it. */
  readonly laid?: readonly ProgramBoxLaid[];
}
/** What is wrong at an edge, by the tool that can mend it. */
export type FaultKind = 'rim' | 'torn' | 'rest' | 'color' | 'shadow';
export interface Doubt { readonly place: Place | null; /** Only of a fault at an edge, that a tool may mend there (mended.ts). */ readonly kind?: FaultKind; /** What is wrong, in a sentence for the person. */ readonly why: string; /** It is not what they asked for. */ readonly isMissed?: true; /** Of cut-outs on a plain ground: the person can live with it, so it is told, and begins nothing anew (cutsOnly.ts). */ readonly isSlight?: true; /** Surely there and hard to see: it is told with the result, and it neither begins anything nor holds the result back. Always `isSlight`, too. */ readonly isFaint?: true; /** For whoever writes the program, and not for the person: how it is mended. */ readonly hint?: string }
/** A remark that somebody else looked at again, closer, and took back: only with what is there in its place. */
export interface Answered { readonly why: string; readonly instead: string }
export interface Looked { /** What was said against it and is not, for the record: no remark goes without a word. */ readonly answered?: readonly Answered[]; readonly name: string; /** Null when nobody looked: the one asked gave no clear answer. */ readonly doubts: readonly Doubt[] | null; readonly close: Close }
type Question = Omit<ModelAsk, 'model'>;

const RED = [230, 0, 40, 255], FRAME = 8;
/** In a red frame, so that nobody takes it for the one beside it. */
function framed({ data, height, width }: Pixels): Pixels {
  const out = blank(width + FRAME * 2, height + FRAME * 2);
  for (let at = 0; at < out.data.length; at += 4) out.data.set(RED, at);
  for (let y = 0; y < height; y += 1) out.data.set(data.subarray(y * width * 4, (y + 1) * width * 4), ((y + FRAME) * out.width + FRAME) * 4);
  return out;
}

/** What a picture cannot show, or shows wrongly. */
const KNOWN = 'A program also read this of the files, and it is certain. Of a Photoshop file these are the layers that differ, before (-) and now (+); where words were changed the picture can still show the old ones until Photoshop opens it: then go by this.';
const answered = (answer: string): Record<string, unknown> | null => { try { const raw: unknown = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)); return isRecord(raw) ? raw : null; } catch { return null; } };
interface Said { readonly ok: boolean; readonly see: string; readonly at: unknown }
/** Null when one of them does not say whether it is right. */
function saidIn(of: unknown): Said[] | null {
  const all = (Array.isArray(of) ? of : [of]) as unknown[];
  return all.every((one) => isRecord(one) && typeof one.ok === 'boolean') ? (all as Record<string, unknown>[]).map(({ at, ok, see }) => ({ ok: ok === true, see: typeof see === 'string' && see.trim() ? see.trim().slice(0, 240) : 'Something looks wrong here.', at })) : null;
}
/** So much of a side, and it is the picture as a whole that is meant. */
const ALL = 0.8;

const both = (one: Box, other: Box): Box => ({ left: Math.max(one.left, other.left), top: Math.max(one.top, other.top), right: Math.min(one.right, other.right), bottom: Math.min(one.bottom, other.bottom) });
const size = ({ bottom, left, right, top }: Box): number => Math.max(0, right - left) * Math.max(0, bottom - top);
/** Where something laid on later reaches over an edge of what was laid before it: a label over the corner of a thing. What lies wholly on it, or beside it, is none. */
function reachesOver(laid: readonly Box[]): Box[] {
  return laid.flatMap((over, n) => laid.slice(0, n).flatMap((under) => { const part = both(over, under), share = size(part) / size(over); return size(over) < size(under) && share > 0.02 && share < 0.98 ? [part] : []; }));
}

function walkOver(wish: string, { before, carried, given, known, laid = [], name, now, part, turned }: Finished): { readonly question: Question; readonly read: (answer: string) => Doubt[] | null } {
  const shown = view(now, '', undefined, MOST_EDGE - FRAME * 2), seen = [...(given ? [{ pixels: given, words: carried ? 'what they gave' : 'the given pictures, small, on one sheet' }] : []), ...(before ? [{ pixels: before, words: part ? 'the part of it that the finished picture shows, as it was given' : 'the one this comes from, as it was given' }] : [])];
  const placeOf = (at: unknown): Place | null => {
    if (!Array.isArray(at) || at.length !== 4 || !at.every((one) => typeof one === 'number' && Number.isFinite(one))) return null;
    const [left, top, right, bottom] = (at as number[]).map((one) => one - FRAME) as [number, number, number, number], box = right > left && bottom > top ? boxAt(shown, { left, top, right, bottom }) : null;
    return !box || (box.right - box.left > now.width * ALL && box.bottom - box.top > now.height * ALL) ? null : placeAt(before ?? carried ?? null, now, box);
  };
  const by = shown.pixels.width / now.width, over = reachesOver(laid).slice(0, 4).map(({ bottom, left, right, top }) => `At [${[left, top, right, bottom].map((one) => Math.round(one * by) + FRAME).join(', ')}] of the picture with the red frame something that was added reaches over the edge of a thing laid there before. A program knows only their boxes. Look there and answer it in "asked", as a line of its own: is any of the thing for sale hidden under it? Then "ok" is false, however small the hidden part and whatever is on it, unless the person asked for it to lie over the thing.`).join('\n');
  return {
    question: {
      for: 'result', page: WALK_PAGE, pictures: [...seen.map(({ pixels }) => view(pixels, '', undefined, MOST_EDGE).pixels), framed(shown.pixels)],
      words: [`The person said: ${quoted(wish)}`, `The finished picture is “${name}”, ${dimensionText(now.width, now.height)}. ${[...seen.map(({ words }) => words), 'the finished one, in the red frame'].map((words, n) => `Picture ${(n + 1).toString()}: ${words}.`).join(' ')}`, over, turned, known && `${KNOWN}\n${known}`].filter(Boolean).join('\n\n'),
    },
    read: (answer) => {
      const raw = answered(answer), [asked, stands, whole, first] = ['asked', 'stands', 'whole', 'first'].map((part) => (raw ? saidIn(raw[part]) : null));
      if (!asked || !stands || !whole || !first) return null;
      const doubtsOf = (some: readonly Said[]): Doubt[] => some.flatMap(({ at, ok, see }) => (ok ? [] : [{ place: placeOf(at), why: see }]));
      const wrong = [...doubtsOf(asked).map((one): Doubt => ({ ...one, isMissed: true })), ...doubtsOf(stands), ...doubtsOf(whole)];
      // What strikes first is mostly one of those again, and then it is said once: at the same place, or without one of its own.
      return [...wrong, ...doubtsOf(first).filter(({ place }) => !wrong.some((one) => !place || !one.place || size(both(place.box, one.place.box)) > 0))];
    },
  };
}

function pairsOf(wish: string, places: readonly Place[], { ground, isPair }: Close): { readonly question: Question; readonly read: (answer: string) => Doubt[] | null } {
  const lines = places.map(({ signs }, n) => `Close-up ${(n + 1).toString()}${signs.length ? `. A program measured here: ${[...new Set(signs.map(({ words }) => words))].join('; ')}. It cannot tell whether this was asked for; look at it.${signs.some(({ kind }) => kind === 'strip') ? ' The black band is not part of the picture: it shows where the picture ends.' : ''}` : ''}`);
  return {
    question: {
      for: 'result', page: PAIRS_PAGE, pictures: places.map(({ before, now }) => (before ? beside(before, framed(now)) : framed(now))),
      words: [`The person said: ${quoted(wish)}`, `${places.length.toString()} ${places.length === 1 ? 'close-up' : 'close-ups'}${isPair ? ', before on the left, now on the right' : ', each only as it is now'}:\n${lines.join('\n')}`, ground ? `The picture is see-through where nothing is. Here it lies on a ${ground} ground, only so that its edge can be seen.` : ''].filter(Boolean).join('\n\n'),
    },
    read: (answer) => {
      const said = saidIn(answered(answer)?.close);
      return said?.length === places.length ? said.flatMap(({ ok, see }, n) => (ok ? [] : [{ place: places[n]!, why: see }])) : null;
    },
  };
}

/** Close pictures in one question: among more nobody finds the bad one. Fewer answer sooner, side by side: six took ten seconds. */
const AT_ONCE = 6;
export const SOONER = 3;

/** `walk`: who is asked about the picture as a whole, where the close parts are for another. `ask` answers null when there was no answer: that question may have been paid, and is not asked again. An answer that cannot be read is. */
export async function lookAt(wish: string, finished: Finished, ask: (question: Question) => Promise<string | null>, atOnce = AT_ONCE, walk = ask): Promise<Looked> {
  const asked = async ({ question, read }: ReturnType<typeof walkOver>, who = ask): Promise<Doubt[] | null> => {
    const first = await who(question), said = first === null ? null : read(first);
    if (first === null || said) return said;
    const second = await who({ ...question, words: `${question.words}\n\nAnswer with the one JSON object and nothing else.` });
    return second === null ? null : read(second);
  };
  // The picture as a whole takes longest to answer, and nothing has to be measured for it: it is asked about first.
  const whole = asked(walkOver(wish, finished), walk);
  whole.catch(() => undefined);
  const close = closePlaces(finished.before, finished.now, finished.laid, undefined, finished.carried), parts = Array.from({ length: Math.ceil(close.places.length / atOnce) }, (_, n) => close.places.slice(n * atOnce, (n + 1) * atOnce));
  const all = await Promise.all([whole, ...parts.map((places) => asked(pairsOf(wish, places, close)))]), found = all.flatMap((one) => one ?? []);
  return { name: finished.name, doubts: found.length || !all.includes(null) ? found : null, close };
}
