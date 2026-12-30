/** The close look that a single photo's cut gets (cutTool/cutEye.ts), at the cut a set works with, whichever way it was found. */
import { boxOf, cut, cutCover, scaled, wider, within } from '@/lib/automation/askChain/picture';
import { lookAtPlaces, lookAtWhole, placesOf, WHOLE_PAGE, type CutEye, type CutEyeAsk, type Place } from '@/lib/automation/cutTool/cutEye';
import { mendCut } from '@/lib/automation/cutTool/mendCut';
import { grown } from '@/lib/automation/cutTool/grown';
import { spotsOf } from '@/lib/automation/cutTool/spots';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { countNoun } from '@/lib/shell/copyFormat';

import type { Box, Pixels, Rgb, Size } from './types';

/** The long side of the copy that is looked at, and the room round the product in it, as a share of its size. */
const COPY = 1000, ROOM = 0.2;
/** What differs by so much from an even ground is none, in the channel that differs most; a soft shadow differs less. Nearer to the cut than this, as a share of the copy, it is its rim. */
const OTHER = 70, RIM = 0.008, STEPS = 4;
/** The least piece that is asked about, as a share of the product. */
const LEAST = 0.001;
/** So many places are asked about in one question, and so many questions are asked: a basket or a drum kit has many gaps. Only a hole whose rim has a step of at least this, in Lab, is one, as in one photo's cut (cutTool/settleCut.ts): below it the eye takes a gloss, or black on black, for the ground. */
const MOST = 8, LOTS = 3, HOLE = 22;

/** Pieces beside the cut that are no ground, the largest first: a part the finder did not see, or something that does not belong to the product. */
export function leftOut({ data, height, width }: Pixels, cover: Uint8Array, ground: Rgb): readonly Place[] {
  const on = cover.map((value) => Number(value >= 128)), size = on.reduce((sum, value) => sum + value, 0), near = grown(on, width, height, Math.ceil(Math.max(width, height) * RIM));
  const off = near.map((_, p) => Math.max(...ground.map((level, c) => Math.abs(data[p * 4 + c]! - level)))), { components, labels } = labelComponents(off.map((by, p) => Number(!near[p] && by > OTHER)), width, height, 8), cells = new Map<number, number[]>(components.filter(({ pixels }) => pixels > size * LEAST).map(({ id }) => [id, []]));
  labels.forEach((id, p) => { cells.get(id)?.push(p); });
  /** Few steps beside it is the ground again: a shadow ends slowly. */
  const endsAtOnce = (mine: readonly number[]): boolean => {
    let line = 0, clear = 0;
    for (const p of mine) for (const by of [1, -1, width, -width]) if (labels[p + by] !== labels[p] && !near[p + by * STEPS]) { line += 1; if ((off[p + by * STEPS] ?? 0) < OTHER / 3) clear += 1; }
    return clear > line / 2;
  };
  return [...cells.values()].filter(endsAtOnce).map((mine) => ({ cells: mine, share: mine.length / size, step: OTHER })).sort((x, y) => y.share - x.share);
}

/** All that a look needs, small, so that nobody has to read and measure the photo again for it. */
export interface CutView { readonly area: Box; readonly small: Pixels; readonly on: Uint8Array; /** The color around the product, when it is one color. */ readonly ground: Rgb | null }
function shrunk(from: Uint8Array, { height, width }: Size, to: Size): Uint8Array {
  const gray: Pixels = { width, height, data: new Uint8ClampedArray(width * height * 4) };
  from.forEach((value, p) => { gray.data[p * 4 + 3] = value; });
  const { data } = scaled(gray, COPY);
  return Uint8Array.from({ length: to.width * to.height }, (_, p) => data[p * 4 + 3]!);
}
const sizeOf = ({ bottom, left, right, top }: Box): Size => ({ width: right - left, height: bottom - top });
export function viewOf(photo: Pixels, cover: Uint8Array, ground: Rgb | null): CutView | null {
  const box = boxOf(cover, photo.width);
  if (!box) return null;
  const area = within(wider(box, Math.max(box.right - box.left, box.bottom - box.top) * ROOM), photo), small = scaled(cut(photo, area), COPY);
  return { area, small, ground, on: shrunk(cutCover(cover, photo.width, area), sizeOf(area), small) };
}

/** `wrong`: what is plainly wrong with the cut, in a few words; null when nothing is, or nobody could say. `opened`: the cover without the old ground that still showed in its openings, when there was some. */
/** For a "no" that comes with "nothing" as its reason. */
const inWords = (wrong: string | null): string | null => wrong && wrong.replace(/^nothing(?:\W*| (?:is )?wrong\b.*)$/isu, 'a look at its cut was not sure of it');
export interface CutLook { readonly wrong: string | null; readonly opened: Uint8Array | null }
export interface CutToLookAt { readonly view: CutView; /** The product in words. */ readonly thing: string; /** The photo and its cover in their own size, asked for only when an opening is to be cleared. */ readonly inFull: () => Promise<{ readonly photo: Pixels; readonly cover: Uint8Array }> }

const TOGETHER = WHOLE_PAGE.replace('Answer with JSON alone: {', 'You are shown several things, each with its three pictures, one thing after the other. Do this for each of them by itself. Answer with JSON alone, a list with one entry for each, in their order: {');
/** Of each whole cut what is wrong with it. One question for all of them: each has its own pictures as large as alone, and three found as much as one. A sheet with all in one picture did not. */
async function lookAtWholes(all: readonly { readonly view: CutView; readonly on: Uint8Array; readonly thing: string }[], eye: CutEye, signal: AbortSignal): Promise<readonly (string | null)[]> {
  const alone = (): Promise<(string | null)[]> => Promise.all(all.map(({ on, thing, view: { small } }) => lookAtWhole(small, on, thing, eye, signal)));
  if (all.length < 2) return alone();
  const held: { readonly ask: CutEyeAsk; readonly tell: (text: string | null) => void }[] = [], said = all.map(({ on, thing, view: { small } }) => lookAtWhole(small, on, thing, (ask) => new Promise((tell) => { held.push({ ask, tell }); }), signal));
  let answers: unknown = null;
  try {
    const text = await eye({ page: TOGETHER, words: held.map(({ ask: { pictures, words } }, n) => `${(n + 1).toString()}. ${words} It has ${countNoun(pictures.length, 'picture')}.`).join('\n'), pictures: held.flatMap(({ ask: { pictures } }) => pictures) }, signal);
    answers = text === null ? null : JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1));
  } catch (error) { if (!(error instanceof SyntaxError)) throw error; }
  if (!Array.isArray(answers) || answers.length !== held.length) return alone();
  held.forEach(({ tell }, n) => { tell(JSON.stringify((answers as unknown[])[n])); });
  return Promise.all(said);
}

/** A few cuts together, each judged by itself. `isAgain`: their places were asked about before, and only the whole is looked at once more. */
export async function lookAtCuts(all: readonly CutToLookAt[], eye: CutEye, signal: AbortSignal, isAgain = false): Promise<readonly CutLook[]> {
  if (isAgain) return (await lookAtWholes(all.map(({ thing, view }) => ({ view, thing, on: view.on })), eye, signal)).map((wrong) => ({ wrong: inWords(wrong), opened: null }));
  /** Those of which it says so twice, near and with more around: once is often a gloss, a pale print or a shadow. */
  const twice = async ({ small }: CutView, on: Uint8Array, thing: string, places: readonly Place[], isGround: boolean): Promise<readonly Place[]> => {
    const lots = Array.from({ length: Math.min(LOTS, Math.ceil(places.length / MOST)) }, (_, n) => places.slice(n * MOST, (n + 1) * MOST));
    return (await Promise.all(lots.map(async (lot) => {
      let left = lot;
      for (const isAgain of [false, true]) if (left.length) { const said = await lookAtPlaces(small, on, thing, left, eye, signal, isAgain); left = left.filter((_, n) => said[n] === isGround); }
      return left;
    }))).flat();
  };
  const cuts = await Promise.all(all.map(async ({ inFull, thing, view }) => {
    const { area, on, small } = view, open = await twice(view, on, thing, placesOf(spotsOf(small, on)).filter(({ step }) => step >= HOLE), true);
    if (!open.length) return { view, thing, on, opened: null };
    const { cover, photo } = await inFull(), part = cut(photo, area), mended = mendCut(part, cutCover(cover, photo.width, area), small, { fill: [], open: open.map(({ cells }) => cells) }), opened = cover.slice();
    for (let y = 0; y < part.height; y += 1) opened.set(mended.subarray(y * part.width, (y + 1) * part.width), (y + area.top) * photo.width + area.left);
    return { view, thing, on: shrunk(mended, part, small), opened };
  }));
  const wrong = await lookAtWholes(cuts, eye, signal);
  // It misses what is small in the whole, or far from the cut: where the colors show such pieces, they are asked about by themselves.
  return Promise.all(cuts.map(async ({ on, opened, thing, view }, n) => ({ opened, wrong: inWords(wrong[n]!) ?? (view.ground && (await twice(view, on, thing, leftOut(view.small, on, view.ground), false)).length ? 'a part of it is missing' : null) })));
}
