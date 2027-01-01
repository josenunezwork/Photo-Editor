/**
 * What cg.clear reaches in the app. Even ground goes on by the kit's own way. On any other the app's chain is asked (lib/automation/askRoad/clearAway.ts): soft
 * shadows get their light back, lines go on, the ground is copied from beside the place or drawn by the large fill model, and the better filling is kept.
 * One that shows is given all the same, with what speaks against it.
 */
import { scaled } from '@/lib/automation/askChain/picture';
import { NoAnswer, type Box, type Pixels } from '@/lib/automation/askChain/types';
import { clearAway, filledIn, SAYS } from '@/lib/automation/askRoad/clearAway';
import { isGuess, judged } from '@/lib/automation/askRoad/fillFaults';
import { strangenessOf } from '@/lib/automation/askRoad/strange';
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
const MADE = 1;

const AROUND = 'The ground there is not even: it goes on out of what lies around the place.', GUESSED = 'What lay behind is only guessed.';
const SOFT = 'The ground there is not even, and nothing of it could go on: the place is only filled softly.';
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
/** What goes, in the size of a copy of the photo. */
function markOn({ height, width }: Pixels, { data: cover, height: high, width: wide }: Mask): Uint8Array {
  const own = new Uint8Array(width * height), more = Math.max(1, Math.round(MORE * width / wide));
  for (let p = 0; p < cover.length; p += 1) if (cover[p]! >= GOES) own[Math.min(height - 1, Math.floor((Math.floor(p / wide) + 0.5) * height / high)) * width + Math.min(width - 1, Math.floor((p % wide + 0.5) * width / wide))] = 1;
  return Uint8Array.from(stepsToValue(own, 1, width, height, more + 1), (steps) => Number(steps <= more));
}
async function asMarked(photo: Pixels, what: Mask, fill: Fill, signal: AbortSignal): Promise<Filled | null> {
  const goes = markOn(photo, what), none = new Uint8Array(goes.length), small = scaled(photo, PLAN), place = small.width === photo.width ? goes : markOn(small, what), stays = new Uint8Array(place.length);
  if (goes.reduce((sum, is) => sum + is, 0) > MOST * goes.length) return null;
  let least: (Filled & { readonly rough: number }) | null = null;
  for (const isApart of [true, false]) {
    const done = await filledIn(photo, photo, goes, none, { isLit: false, isApart, isExact: true, way: 'foot' }, fill, signal, none);
    if (!done || done === 'same') continue;
    const view = scaled(done.picture, PLAN), { faults: [fault], rough } = judged(small, [{ view, place }], stays)[0]!;
    if (!fault) return { made: done.picture, against: isGuess(view, place, stays) ? GUESSED : '' };
    if (!least || rough < least.rough) { const by = photo.width / small.width, [left, top, right, bottom] = fault.at; least = { made: done.picture, rough, against: placed(SAYS[fault.what], { left: left * by, top: top * by, right: right * by, bottom: bottom * by }) }; }
    if (!done.isParted) break;
  }
  return least;
}

/** Ground past the rim of the mark that only got lighter lay in the shadow of the thing: from such a share of it on there was one. */
const RIM = 5, LIT = 0.15;
/** So much less strange the filling has to be that leaves the ground around it alone; so much where that leaves a shadow standing, or shows itself; and by anything where only the other one shows. */
const LESS = 0.92, CLEARLY = 0.75, AT_ALL = 1;
/**
 * A thing far off throws no shadow, but the sea and the sand that a rough mark holds are darker than the sky, and pass for one: then the chain lights the ground
 * around it, and what it fills does not fit. So the place is filled once more as marked, and whichever of the two is the less strange is kept. Null where that is the first.
 */
async function withoutLight(photo: Pixels, what: Mask, first: Filled, fill: Fill, signal: AbortSignal): Promise<Filled | null> {
  const small = scaled(photo, PLAN), second = await asMarked(small, what, fill, signal);
  if (!second) return null;
  const place = markOn(small, what), lit = scaled(first.made, PLAN), changed = place.slice(), { data: was, height, width } = small;
  for (const { data } of [lit, second.made]) for (let p = 0, at = 0; p < changed.length; p += 1, at += 4) if (Math.abs(data[at]! - was[at]!) > 1 || Math.abs(data[at + 1]! - was[at + 1]!) > 1 || Math.abs(data[at + 2]! - was[at + 2]!) > 1) changed[p] = 1;
  const [own, other] = strangenessOf([lit, second.made], changed) as [number | null, number | null], wide = RIM + Math.sqrt(place.reduce((sum, is) => sum + is, 0)) / 4, far = stepsToValue(place, 1, width, height, Math.ceil(wide) + 1);
  let ring = 0, lighter = 0;
  for (let p = 0; p < far.length; p += 1) if (far[p]! > RIM && far[p]! <= wide) { const up = [0, 1, 2].map((c) => lit.data[p * 4 + c]! - was[p * 4 + c]!); ring += 1; lighter += Number(Math.min(...up) >= 0 && Math.max(...up) >= 2); }
  const most = lighter >= LIT * ring || (second.against && !first.against) ? CLEARLY : first.against && !second.against ? AT_ALL : LESS;
  if (own === null || other === null || other >= own * most) return null;
  return width === photo.width ? second : asMarked(photo, what, fill, signal);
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
      // `shows`: the place itself is not right, and cg says what to do then.
      const told = (made: Picture, ok: boolean, why: string, shows = !ok) => ({ value: { ok, why, shows }, blocks: [bytesOf(made)], isPassing: isStuck });
      const tellAround = (made: Picture, { against }: Filled) => told(made, !against, [AROUND, against, isStuck ? STUCK : isLarge ? '' : LACKS].filter(Boolean).join(' '));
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
        const other = filled && await withoutLight(of as Pixels, what, filled, fill, signal);
        if (other) return tellAround({ ...of, data: other.made.data }, other);
        return filled ? tellAround(made, filled) : told(made, !isUneven, isUneven ? SOFT : '');
      }
      const soft = clearCover(of, what.data, what.box, null, false), isSoft = standingSignsOf(soft).length > 0, look = placeLook(of, soft, what.data, what.box);
      if (outlinesOf(what) && 'shadow' in ownShadow(of, [what.cut('it', true)])) return told(soft, false, SHADOW_STAYS, false);
      if (!isSoft && look && look.ground <= CALM) return told(soft, true, '');
      filled = await asMarked(of as Pixels, what, fill, signal);
      if (!filled || (filled.against && !isSoft)) return told(soft, !isSoft, isSoft ? SOFT : '');
      return tellAround({ ...of, data: filled.made.data }, filled);
    },
    sizes: () => [areaOf(photo)],
  };
};
