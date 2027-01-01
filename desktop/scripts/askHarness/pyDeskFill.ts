/**
 * What cg.clear reaches in the app. Even ground goes on by the kit's own way. On any other the app's chain is asked (lib/automation/askRoad/clearAway.ts): soft
 * shadows get their light back, lines go on, the ground is copied from beside the place or drawn by the large fill model, and the better filling is kept.
 * One that shows is given all the same, with what speaks against it.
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

import type { NamedTool } from '../pydesk/deskToolsPort';
import type { DeskLargeFill } from './deskLargeFill';
import { fillWith } from './fillHere';
import { areaOf, asPicture, bytesOf, isMaskOf, maskIn } from './pyDeskPictures';

/** Goes into the print of each call: raise it when the chain or the fill behind it gives something else, or old answers are given out for new ones. */
const MADE = 1;

const AROUND = 'The ground there is not even: it goes on out of what lies around the place.', GUESSED = 'What lay behind is only guessed.';
const LOOK = 'Look there: a mask closer to the thing, or a patch of the ground laid over it by hand, may do better.';
const SOFT = `The ground there is not even, and nothing of it could go on: the place is only filled softly, which shows. ${LOOK}`;
const SHADOW_STAYS = 'The shadow of the thing lies outside of the mask and stays, so its place is filled out of that shadow and shows. shadow=True takes both away.';
/** For the person: nothing is fetched from here. */
const LACKS = 'With the larger fill of the app such ground often comes out better: `npm run desk:models` brings it to this Mac.', STUCK = 'The larger fill of the app is on this Mac but did not run: `npm run desk:models` looks after it.';

type Fill = ReturnType<typeof fillWith>;
interface Filled { readonly made: Pixels; /** What speaks against it. */ readonly against: string }
const placed = (why: string, { bottom, left, right, top }: Box): string => `The filling shows: ${why} at (${[left, top, right, bottom].map(Math.round).join(', ')}).`;

/** No finder is asked: the mask says what goes. */
const noFinder = (): Promise<never> => Promise.reject(new NoAnswer('No finder is asked here.'));
async function withShadow(photo: Pixels, places: readonly (readonly number[])[], keep: readonly (readonly number[])[], fill: Fill, signal: AbortSignal): Promise<Filled | null> {
  const got = await clearAway({ photo, places, things: [], keep, isShown: true }, { cutout: noFinder, fill, ask: noFinder }, signal);
  if (got.ok) return { made: got.made, against: got.doubt ? GUESSED : '' };
  return got.almost ? { made: got.almost.made, against: placed(got.almost.why, got.almost.at) } : null;
}

/** Beside letters a photo holds the ringing of its JPEG and a sharpened rim: so many pixels more go along, and nothing farther changes. */
const MORE = 4, GOES = 40;
/** As the app's chain has it: fillings are judged on a copy of so many pixels at the long side, and past this share of the photo there is too little left to go on from. */
const PLAN = 1400, MOST = 0.4;
/** On a ground with less pattern than that its light is enough, as the kit has it in its own look at a filled place. */
const CALM = 0.002;
async function asMarked(photo: Pixels, { data: cover }: Mask, fill: Fill, signal: AbortSignal): Promise<Filled | null> {
  const { height, width } = photo, goes = new Uint8Array(cover.length), none = new Uint8Array(cover.length), small = scaled(photo, PLAN), stays = new Uint8Array(small.width * small.height), place = new Uint8Array(stays.length);
  for (let p = 0; p < cover.length; p += 1) if (cover[p]! >= GOES) { const x = p % width, y = (p - x) / width; for (let v = Math.max(0, y - MORE), last = Math.min(height - 1, y + MORE); v <= last; v += 1) goes.fill(1, v * width + Math.max(0, x - MORE), v * width + Math.min(width, x + MORE + 1)); }
  for (let y = 0, p = 0; y < small.height; y += 1) for (let x = 0; x < small.width; x += 1, p += 1) place[p] = goes[Math.floor((y + 0.5) * height / small.height) * width + Math.floor((x + 0.5) * width / small.width)]!;
  if (goes.reduce((sum, is) => sum + is, 0) > MOST * goes.length) return null;
  let least: (Filled & { readonly rough: number }) | null = null;
  for (const isApart of [true, false]) {
    const done = await filledIn(photo, photo, goes, none, { isLit: false, isApart, isExact: true, way: 'foot' }, fill, signal, none);
    if (!done || done === 'same') continue;
    const view = scaled(done.picture, PLAN), { faults: [fault], rough } = judged(small, [{ view, place }], stays)[0]!;
    if (!fault) return { made: done.picture, against: isGuess(view, place, stays) ? GUESSED : '' };
    if (!least || rough < least.rough) { const by = width / small.width, [left, top, right, bottom] = fault.at; least = { made: done.picture, rough, against: placed(SAYS[fault.what], { left: left * by, top: top * by, right: right * by, bottom: bottom * by }) }; }
    if (!done.isParted) break;
  }
  return least;
}

export const clearTool = (large: DeskLargeFill): NamedTool => ({ shadow: isShadowToo }, [photo, mask, ...more]) => {
  if (!photo || !isMaskOf(mask, photo) || more.length || typeof isShadowToo !== 'boolean') return null;
  const isLarge = large.isHere();
  return {
    args: { made: MADE, shadow: isShadowToo, large: isLarge },
    make: async ([own, cover], signal) => {
      const of = asPicture(own!), what = maskIn(of, cover!);
      let isStuck = false, filled: Filled | null = null, isUneven = false;
      // One that did not run is not waited for again.
      const fill = fillWith(isLarge ? async (view) => { if (isStuck) return null; try { return await large.draw(view); } catch { isStuck = true; return null; } } : null);
      const told = (made: Picture, ok: boolean, why: string) => ({ value: { ok, why }, blocks: [bytesOf(made)], isPassing: isStuck });
      const tellAround = (made: Picture, { against }: Filled) => told(made, !against, [AROUND, ...(against ? [against, LOOK] : []), ...(isStuck ? [STUCK] : isLarge ? [] : [LACKS])].join(' '));
      if (isShadowToo) {
        const kit = photoTools(async ({ keepPlaces, places }, data) => {
          isUneven = true;
          const next = await withShadow({ width: of.width, height: of.height, data: data as Pixels['data'] }, places ?? [], keepPlaces ?? [], fill, signal);
          // Many places come in turns, each on what the turn before it left.
          filled = next && { made: next.made, against: filled?.against || next.against };
          return filled ? { header: {}, payload: filled.made.data } : { header: { refused: SOFT }, payload: new Uint8ClampedArray() };
        }, (work) => work) as { readonly clear: (photo: Picture, what: Mask) => Picture | Promise<Picture> };
        const made = await kit.clear(of, what);
        signal.throwIfAborted();
        // Letters and marks of many pieces get only the light of the ground there, and nobody was asked.
        if (!filled && !isUneven && standingSignsOf(made).length) { isUneven = true; filled = await asMarked(of as Pixels, what, fill, signal); if (filled) return tellAround({ ...of, data: (filled as Filled).made.data }, filled); }
        return filled ? tellAround(made, filled) : told(made, !isUneven, isUneven ? SOFT : '');
      }
      const soft = clearCover(of, what.data, what.box, null, false), isSoft = standingSignsOf(soft).length > 0, look = placeLook(of, soft, what.data, what.box);
      if (outlinesOf(what) && 'shadow' in ownShadow(of, [what.cut('it', true)])) return told(soft, false, SHADOW_STAYS);
      if (!isSoft && look && look.ground <= CALM) return told(soft, true, '');
      filled = await asMarked(of as Pixels, what, fill, signal);
      if (!filled || (filled.against && !isSoft)) return told(soft, !isSoft, isSoft ? SOFT : '');
      return tellAround({ ...of, data: filled.made.data }, filled);
    },
    sizes: () => [areaOf(photo)],
  };
};
