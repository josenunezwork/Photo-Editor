/** The close look that a single photo's cut gets (cutTool/cutEye.ts), at the cut a set works with, whichever way it was found. */
import { boxOf, cut, cutCover, scaled, wider, within } from '@/lib/automation/askChain/picture';
import { lookAtPlaces, lookAtWhole, placesOf, type CutEye, type Place } from '@/lib/automation/cutTool/cutEye';
import { mendCut } from '@/lib/automation/cutTool/mendCut';
import { grown } from '@/lib/automation/cutTool/grown';
import { spotsOf } from '@/lib/automation/cutTool/spots';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

import type { Pixels, Rgb } from './types';

/** The long side of the copy that is looked at, and the room round the product in it, as a share of its size. */
const COPY = 1000, ROOM = 0.2;
/** What differs by so much from an even ground is none, in the channel that differs most; a soft shadow differs less. Nearer to the cut than this, as a share of the copy, it is its rim. */
const OTHER = 70, RIM = 0.008, STEPS = 4;
/** The least piece that is asked about, as a share of the product. */
const LEAST = 0.001;
/** So many places are asked about. Only a hole whose rim has a step of at least this, in Lab, is one, as in one photo's cut (cutTool/settleCut.ts): below it the eye takes a gloss, or black on black, for the ground. */
const MOST = 8, HOLE = 22;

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

/** `wrong`: what is plainly wrong with the cut, in a few words; null when nothing is, or nobody could say. `opened`: the cover without the old ground that still showed in its openings, when there was some. */
export interface CutLook { readonly wrong: string | null; readonly opened: Uint8Array | null }
/** `ground`: the color around the product, when it is one color. */
export async function lookAtCut(photo: Pixels, cover: Uint8Array, ground: Rgb | null, thing: string, eye: CutEye, signal: AbortSignal): Promise<CutLook> {
  const box = boxOf(cover, photo.width);
  if (!box) return { wrong: null, opened: null };
  const area = within(wider(box, Math.max(box.right - box.left, box.bottom - box.top) * ROOM), photo), part = cut(photo, area), full = cutCover(cover, photo.width, area), small = scaled(part, COPY), shrunk = (from: Uint8Array): Uint8Array => {
    const gray: Pixels = { width: part.width, height: part.height, data: new Uint8ClampedArray(part.data.length) };
    from.forEach((value, p) => { gray.data[p * 4 + 3] = value; });
    const { data } = scaled(gray, COPY);
    return Uint8Array.from({ length: small.width * small.height }, (_, p) => data[p * 4 + 3]!);
  };
  /** Those of which it says so twice, near and with more around: once is often a gloss, a pale print or a shadow. */
  const twice = async (on: Uint8Array, places: readonly Place[], isGround: boolean): Promise<readonly Place[]> => {
    let left = places.slice(0, MOST);
    for (const isAgain of [false, true]) if (left.length) { const said = await lookAtPlaces(small, on, thing, left, eye, signal, isAgain); left = left.filter((_, n) => said[n] === isGround); }
    return left;
  };
  const before = shrunk(full), open = await twice(before, placesOf(spotsOf(small, before)).filter(({ step }) => step >= HOLE), true), mended = open.length ? mendCut(part, full, small, { fill: [], open: open.map(({ cells }) => cells) }) : full, on = open.length ? shrunk(mended) : before;
  let opened: Uint8Array | null = null;
  if (open.length) { opened = cover.slice(); for (let y = 0; y < part.height; y += 1) opened.set(mended.subarray(y * part.width, (y + 1) * part.width), (y + area.top) * photo.width + area.left); }
  const wrong = await lookAtWhole(small, on, thing, eye, signal);
  // It misses what is small in the whole, or far from the cut: where the colors show such pieces, they are asked about by themselves.
  return { opened, wrong: wrong ?? (ground && (await twice(on, leftOut(small, on, ground), false)).length ? 'a part of it is missing' : null) };
}
