/** Somebody who did not make it looks at a finished picture before it reaches the person: small and whole, then close where it changed. */
import { view } from '@/lib/automation/askChain/shown';
import type { Box, ModelAsk, Pixels } from '@/lib/automation/askChain/types';
import { quoted } from '@/lib/automation/programBox/seenWords';
import { isRecord } from '@/lib/guards';
import { dimensionText } from '@/lib/shell/copyFormat';

import { closePlaces, type Close, type Place } from './pairs';

export const LOOK_PAGE = `You check a finished picture for a person who runs a small shop, before it reaches them. A program made it from their files; you did not. They want to use it today, in their shop or in print.
You see the whole of it, small, and then close-ups. In a pair the left half shows the place before, the right half the same place now. Judge the right half.

For each close-up, first say what you see in it along the edges of what changed. Then decide: would the person send the picture back for this place?
Send back:
- a rest of what should be gone: a stroke, a letter, a shadow, or a faint outline or ring where it was
- a shadow that was soft and is cut off now, or ends in a hard line, a corner or a box
- a thing that was damaged: nicks, holes, bites, missing parts, stray dots
- a cut-out with a light or dark fringe, or steps like a staircase along its edge
- a thin line or strip of another color along a side of the picture, left over from cutting
- a patch, smear or seam that does not belong to the ground around it
Fine:
- everything they asked for, with the new edges, margins, words and colors that come with it
- what the left half, or the given picture, already shows in the same way
- grain, and tiny differences of color that one has to search for
- what you cannot tell from what you are shown

Of a Photoshop file you are also told what a program read in it: the layers that differ, before (-) and now (+). That is certain. Where words were changed, the picture can still show the old ones until Photoshop opens the file: then go by the list, and never send it back because the picture shows the old words.

Answer with one JSON object and nothing else:
{"places": [{"see": "what is there, in a few words", "back": true or false, "why": "when true: what is wrong, one short plain sentence for the person"}, … one for each close-up, in order], "whole": {"see": "…", "back": true or false, "why": "…"}}
"whole" is about the picture as a whole: is what they asked for done to this one, and nothing else spoiled? Other files are looked at by themselves.`;

/** One result of an Ask, with what it is compared with. */
export interface Finished {
  readonly name: string;
  readonly now: Pixels;
  /** The given picture it comes from; null when it comes from several, or none. */
  readonly before: Pixels | null;
  /** All given pictures, small, on one sheet; null when `before` is the only one. */
  readonly given: Pixels | null;
  /** What our program read of the file, which a picture does not show or shows wrongly. */
  readonly known: string;
  /** Where things and words were laid on it. */
  readonly laid?: readonly Box[];
}
export interface Doubt { readonly place: Place | null; /** What is wrong, in a sentence for the person. */ readonly why: string }
export interface Looked { readonly name: string; /** Null when nobody looked: the one asked gave no clear answer. */ readonly doubts: readonly Doubt[] | null; readonly close: Close }

/** What is sent for one look. */
export function questionFor(wish: string, { before, given, known, name, now }: Finished, close: Close, also: readonly string[] = []): Omit<ModelAsk, 'model'> {
  const lines = close.places.map(({ signs }, n) => `Close-up ${(n + 1).toString()}${signs.length ? `. A program measured here: ${[...new Set(signs.map(({ words }) => words))].join('; ')}. It cannot tell whether this was asked for; look at it.${signs.some(({ kind }) => kind === 'strip') ? ' The black band is not part of the picture: it shows where the picture ends.' : ''}` : ', a place that changed.'}`);
  const seen = [...(given ? [{ pixels: given, words: 'the given pictures, small, on one sheet' }] : []), ...(before ? [{ pixels: before, words: 'the one this comes from, as it was given' }] : []), { pixels: now, words: 'the finished one' }];
  return {
    for: 'result', page: LOOK_PAGE.replace('\nFine:', () => [...also.map((line) => `\n${line}`), '\nFine:'].join('')),
    words: [`The person said: ${quoted(wish)}`, `The finished picture is “${name}”, ${dimensionText(now.width, now.height)}. ${seen.map(({ words }, n) => `Picture ${(n + 1).toString()}: ${words}.`).join(' ')}`, known, close.ground ? `It is see-through where nothing is. In the close-ups it lies on a ${close.ground} ground, only so that its edge can be seen.` : '', lines.length ? `Then ${lines.length.toString()} ${lines.length === 1 ? 'close-up' : 'close-ups'}${close.isPair ? ', before on the left, now on the right' : ''}:\n${lines.join('\n')}` : 'There are no close-ups: answer with an empty list for "places".'].filter(Boolean).join('\n\n'),
    pictures: [...seen.map(({ pixels }) => view(pixels, '').pixels), ...close.places.map(({ picture }) => picture)],
  };
}

/** Null when the answer is not one: then nobody has looked, and that is said. */
export function readLook(answer: string, places: readonly Place[]): Doubt[] | null {
  let raw: unknown;
  try { raw = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)); } catch { return null; }
  if (!isRecord(raw) || !Array.isArray(raw.places) || raw.places.length !== places.length || !isRecord(raw.whole)) return null;
  const said = [...(raw.places as unknown[]).map((one, n) => ({ one, place: places[n]! as Place | null })), { one: raw.whole as unknown, place: null }];
  if (said.some(({ one }) => !isRecord(one) || typeof one.back !== 'boolean')) return null;
  return said.flatMap(({ one, place }) => {
    const { back, see, why } = one as Record<string, unknown>, words = [why, see].find((text): text is string => typeof text === 'string' && text.trim() !== '');
    return back === true ? [{ place, why: (words ?? 'Something looks wrong here.').trim().slice(0, 240) }] : [];
  });
}

/** Close pictures in one question. */
const AT_ONCE = 6;
/** Of the picture as a whole every question says something: once is enough. */
const onceWhole = (doubts: readonly Doubt[]): Doubt[] => { const first = doubts.find(({ place }) => !place); return doubts.filter((one) => one.place !== null || one === first); };

/** `also`: more that is sent back, one line for each. */
export async function lookAt(wish: string, finished: Finished, ask: (question: Omit<ModelAsk, 'model'>) => Promise<string>, also: readonly string[] = []): Promise<Looked> {
  const close = closePlaces(finished.before, finished.now, finished.laid), parts = close.places.length ? Array.from({ length: Math.ceil(close.places.length / AT_ONCE) }, (_, n) => close.places.slice(n * AT_ONCE, (n + 1) * AT_ONCE)) : [[]];
  // Among too many close pictures nobody finds the bad one: they go in several questions, side by side.
  const all = await Promise.all(parts.map(async (places) => {
    const question = questionFor(wish, finished, { ...close, places }, also);
    return readLook(await ask(question), places) ?? readLook(await ask({ ...question, words: `${question.words}\n\nAnswer with the JSON object only, ${places.length.toString()} in “places”.` }), places);
  }));
  return { name: finished.name, doubts: all.includes(null) ? null : onceWhole(all.flatMap((one) => one!)), close };
}
