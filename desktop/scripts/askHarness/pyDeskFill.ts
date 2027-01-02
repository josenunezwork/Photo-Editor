/**
 * The ways to fill a place that cg.clear reaches in the app; which one is right, cg decides (python/cg/clearing.py).
 * `around` takes a soft shadow along: the kit's own way where the light of the ground runs through (`isEven`), and on any other ground the app's chain (lib/automation/askRoad/clearAway.ts),
 * which lights the ground that lay in it, too. The other two change what the mask holds and its soft rim, and not a pixel more: `light` lays only the light of
 * the ground through it, as letters on a wall need it; `exact` fills it as the chain does. Chain and `exact` go on with lines, copy the ground from beside the place or have the
 * large fill model draw it, and give a filling that shows, too, with what speaks against it.
 */
import { scaled } from '@/lib/automation/askChain/picture';
import { NoAnswer, type Box, type Pixels } from '@/lib/automation/askChain/types';
import { clearAway, filledIn, SAYS } from '@/lib/automation/askRoad/clearAway';
import { isGuess, judged } from '@/lib/automation/askRoad/fillFaults';
import { clearCover, placeLook } from '@/lib/automation/programBox/kit/clearMask';
import { outlinesOf } from '@/lib/automation/programBox/kit/maskLines';
import type { Mask } from '@/lib/automation/programBox/kit/maskOf';
import { ownShadow } from '@/lib/automation/programBox/kit/ownShadow';
import { photoTools } from '@/lib/automation/programBox/kit/photoTools';
import type { Picture } from '@/lib/automation/programBox/kit/pictures';
import { standingSignsOf } from '@/lib/automation/programBox/kit/standing';
import { stepsToValue } from '@/lib/pixelOps/stepsToValue';

import type { NamedTool } from '../pydesk/deskToolsPort';
import type { DeskLargeFill } from './deskLargeFill';
import { fillWith } from './fillHere';
import { areaOf, asPicture, bytesOf, isMaskOf, maskIn } from './pyDeskPictures';

/** Goes into the print of each call: raise it when the chain or the fill behind it gives something else, or old answers are given out for new ones. */
const MADE = 4;

type Fill = ReturnType<typeof fillWith>;
/** What speaks against a filling, how much, and where in the photo. Under 1 it is a word about it and no fault (python/cg/clearing.py); a guess has no place. */
interface Against { readonly why: string; readonly much: number; readonly at: readonly number[] | null }
interface Filled { readonly made: Pixels; readonly against: Against | null }
const GUESSED: Against = { why: 'what lay behind is only guessed', much: 0.5, at: null };
const placed = (why: string, { bottom, left, right, top }: Box): Against => ({ why, much: 1, at: [left, top, right, bottom].map(Math.round) });

/** No finder is asked: the mask says what goes. */
const noFinder = (): Promise<never> => Promise.reject(new NoAnswer('No finder is asked here.'));
async function withShadow(photo: Pixels, places: readonly (readonly number[])[], keep: readonly (readonly number[])[], fill: Fill, signal: AbortSignal): Promise<Filled | null> {
  const got = await clearAway({ photo, places, things: [], keep, isShown: true }, { cutout: noFinder, fill, ask: noFinder }, signal);
  if (got.ok) return { made: got.made, against: got.doubt ? GUESSED : null };
  return got.almost ? { made: got.almost.made, against: placed(got.almost.why, got.almost.at) } : null;
}

/** Beside letters a photo holds the ringing of its JPEG and a sharpened rim: so many pixels more go along, and nothing farther changes. */
const MORE = 4, GOES = 40;
/** As the app's chain has it: fillings are judged on a copy of so many pixels at the long side, and past this share of the photo there is too little left to go on from. */
const PLAN = 1400, MOST = 0.4;
/** What goes, in the size of a copy of the photo. Outside of its place and that much room nothing is looked at: over all of 48 megapixels that took longer than the filling. */
export function markOn({ height, width }: Pixels, { box, data: cover, height: high, width: wide }: Mask): Uint8Array {
  const own = new Uint8Array(width * height), more = Math.max(1, Math.round(MORE * width / wide));
  const across = (x: number): number => Math.min(width - 1, Math.floor((x + 0.5) * width / wide)), down = (y: number): number => Math.min(height - 1, Math.floor((y + 0.5) * height / high));
  for (let y = box.top; y < box.bottom; y += 1) for (let x = box.left, row = down(y) * width; x < box.right; x += 1) if (cover[y * wide + x]! >= GOES) own[row + across(x)] = 1;
  const steps = stepsToValue(own, 1, width, height, more + 1), from = Math.max(0, across(box.left) - more), end = Math.min(width, across(box.right) + more + 1);
  for (let y = Math.max(0, down(box.top) - more), last = Math.min(height, down(box.bottom) + more + 1); y < last; y += 1) for (let p = y * width + from; p < y * width + end; p += 1) own[p] = Number(steps[p]! <= more);
  return own;
}
/** What speaks against a picture of that photo with the place filled, by the look that the chain has at its own fillings. */
function speaksAgainst(photo: Pixels, small: Pixels, place: Uint8Array, made: Pixels): { readonly against: Against | null; readonly isFaulty: boolean; readonly rough: number } {
  const view = scaled(made, PLAN), stays = new Uint8Array(place.length), { faults: [fault], rough } = judged(small, [{ view, place }], stays)[0]!;
  if (!fault) return { against: isGuess(view, place, stays) ? GUESSED : null, isFaulty: false, rough };
  const by = photo.width / small.width, [left, top, right, bottom] = fault.at;
  return { against: placed(SAYS[fault.what], { left: left * by, top: top * by, right: right * by, bottom: bottom * by }), isFaulty: true, rough };
}
async function asMarked(photo: Pixels, what: Mask, fill: Fill, signal: AbortSignal): Promise<Filled | null> {
  const goes = markOn(photo, what), none = new Uint8Array(goes.length), small = scaled(photo, PLAN), place = small.width === photo.width ? goes : markOn(small, what);
  if (goes.reduce((sum, is) => sum + is, 0) > MOST * goes.length) return null;
  let least: (Filled & { readonly rough: number }) | null = null;
  for (const isApart of [true, false]) {
    const done = await filledIn(photo, photo, goes, none, { isLit: false, isApart, isExact: true, way: 'foot' }, fill, signal, none);
    if (!done || done === 'same') continue;
    const { against, isFaulty, rough } = speaksAgainst(photo, small, place, done.picture);
    if (!isFaulty) return { made: done.picture, against };
    if (!least || rough < least.rough) least = { made: done.picture, rough, against };
    if (!done.isParted) break;
  }
  return least;
}

/** On a ground with less pattern than that its light is enough, as the kit has it in its own look at a filled place. */
const CALM = 0.002, ONLY_LIGHT: Against = { why: 'the pattern of the ground is missing in it', much: 2.5, at: null }, STAYS: Against = { why: 'the shadow of the thing lies beside the mask and stays: take it into the mask, too', much: 1, at: null };
/** On so calm a ground anybody sees a soft shadow that was left; on any other cg looks for it itself (python/cg/shades.py). */
const isShadowLeft = (of: Picture, what: Mask, made: Picture): boolean => (placeLook(of, made, what.data, what.box)?.ground ?? Infinity) <= CALM && outlinesOf(what) !== null && 'shadow' in ownShadow(of, [what.cut('it', true)]);
function inItsLight(of: Picture, what: Mask): Filled {
  const made = clearCover(of, what.data, what.box, null, false), look = placeLook(of, made, what.data, what.box);
  return { made: made as Pixels, against: standingSignsOf(made).length || !look || look.ground > CALM ? ONLY_LIGHT : null };
}

/** What the chain's own judge says of a picture that somebody else filled there, as `against` above. */
export const judgeTool: NamedTool = (args, [photo, mask, made, ...more]) => {
  if (!photo || !isMaskOf(mask, photo) || !made || made.width !== photo.width || made.height !== photo.height || more.length || Object.keys(args).length) return null;
  return {
    args: { made: MADE },
    make: ([own, cover, filled]) => {
      const of = asPicture(own!) as Pixels, small = scaled(of, PLAN), place = markOn(small, maskIn(asPicture(own!), cover!));
      return Promise.resolve({ value: { against: speaksAgainst(of, small, place, asPicture(filled!) as Pixels).against }, blocks: [] });
    },
    sizes: () => [],
  };
};

/**
 * The kit looks once whether the ground is even, and lays its light where it is. Where it is not, it asks, and the chain fills the place in the same call.
 * Where the chain has nothing, neither has this: a kit that hears so lays the light of the ground all the same, a whole fill that nobody takes, so it is not told.
 * `broke`: the error with which the chain broke off. It refuses a place without one, so there is a fault of the app behind it, or a Mac without memory.
 */
function asTheKit(of: Picture, what: Mask, chain: (photo: Pixels, places: readonly (readonly number[])[], keep: readonly (readonly number[])[]) => Promise<Filled | null>): Promise<{ readonly one: Filled | null; readonly isEven: boolean; readonly broke?: unknown }> {
  return new Promise((done, fail) => {
    let filled: Filled | null = null, isEven = true;
    const kit = photoTools(async ({ keepPlaces, places }, data) => {
      isEven = false;
      const next = await chain({ width: of.width, height: of.height, data: data as Pixels['data'] }, places ?? [], keepPlaces ?? []).catch((broke: unknown) => (broke instanceof NoAnswer ? null : { broke: broke === undefined ? new Error('The chain broke off.') : broke }));
      if (!next || 'broke' in next) { done({ one: null, isEven, ...next }); return new Promise<never>(() => undefined); }
      // Many places come in turns, each on what the turn before it left.
      filled = { made: next.made, against: filled?.against ?? next.against };
      return { header: {}, payload: next.made.data };
    }, (work) => work) as { readonly clear: (photo: Picture, what: Mask) => Picture | Promise<Picture> };
    Promise.resolve().then(() => kit.clear(of, what)).then((made) => {
      // Letters and marks of many pieces get only the light of the ground there, and nobody is asked: that is none where it shows.
      done({ one: isEven && standingSignsOf(made).length ? null : { made: made as Pixels, against: filled?.against ?? null }, isEven });
    }).catch(fail);
  });
}

const WAYS = ['around', 'light', 'exact'] as const;
export const clearTool = (large: DeskLargeFill): NamedTool => ({ way }, [photo, mask, ...more]) => {
  if (!photo || !isMaskOf(mask, photo) || more.length || !WAYS.includes(way as typeof WAYS[number])) return null;
  const isHere = large.isHere(), larger = isHere ? 'here' : large.canBring === false ? 'none' : 'lacking';
  return {
    args: { made: MADE, way, large: larger },
    make: async ([own, cover], signal) => {
      const of = asPicture(own!), what = maskIn(of, cover!);
      let isStuck = false;
      // One that did not run is not waited for again.
      const fill = fillWith(isHere ? async (view) => { if (isStuck) return null; try { return await large.draw(view, signal); } catch { signal.throwIfAborted(); isStuck = true; return null; } } : null);
      /** `larger`: whether the large model is here, is not on this Mac, never is where this runs, or is here and did not run. */
      const told = (one: Filled | null, isEven = false) => ({ value: { isFilled: one !== null, isEven, against: one?.against ?? null, larger: isStuck ? 'stuck' : larger }, blocks: one ? [bytesOf(one.made)] : [], isPassing: isStuck });
      if (way === 'around') {
        const { isEven, one, ...rest } = await asTheKit(of, what, (from, places, keep) => withShadow(from, places, keep, fill, signal));
        signal.throwIfAborted();
        return { ...told(one, isEven), ...rest };
      }
      const one = way === 'light' ? inItsLight(of, what) : await asMarked(of as Pixels, what, fill, signal);
      return told(one && isShadowLeft(of, what, { ...of, data: one.made.data }) ? { ...one, against: STAYS } : one);
    },
    sizes: ({ isFilled }) => (isFilled === true ? [areaOf(photo)] : []),
  };
};
