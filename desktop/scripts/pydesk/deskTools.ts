/** What cg.find and cg.cutout reach in the app: the trained cut-out tools of this Mac, joined as the command line joins them. Nothing is fetched and nothing is sent. */
import { boxOf, scaled } from '@/lib/automation/askChain/picture';
import { NoAnswer, type Box, type Pixels } from '@/lib/automation/askChain/types';
import { coverAt } from '@/lib/automation/askSet/coverAt';
import { bringsItsCut } from '@/lib/automation/askSet/photoFacts';
import { cutProduct } from '@/lib/automation/askSet/productCut';
import { cutOut, type Cut } from '@/lib/automation/cutTool/cutOut';
import type { SamFinder } from '@/lib/automation/cutTool/samLooks';
import { findNamedThing } from '@/lib/segmentation/findNamedThing';

import { macTools } from '../ask/askBox';
import { findKeepable } from '../ask/askKeepable';
import type { DeskAnswer } from './deskStore';

/** x0, y0, x1, y1 in the picture's own pixels, as cg says places. */
export type Place = readonly [number, number, number, number];
export interface DeskTools {
  /** Goes into the print of each call: tools that would answer otherwise have another name. */
  readonly name: string;
  readonly find: (photo: Pixels, asked: { readonly words: string | null }, signal: AbortSignal) => Promise<DeskAnswer>;
  readonly cutout: (photo: Pixels, asked: { readonly words: string | null; readonly box: Place | null }, signal: AbortSignal) => Promise<DeskAnswer>;
  readonly close: () => void;
}

/** What SAM sees at most, and half of a mask. */
const SEES = 1008, HALF = 128;
const placeOf = ({ bottom, left, right, top }: Box): Place => [left, top, right, bottom];
const NO_WORDS = 'This Mac has no finder that goes by words: this is what stands out, whatever it is called.';

/** `masks`: where the finder's own masks stay, by print. `sam`: the finder by words, where the Mac has it. */
export function deskTools(masks: string, sam: SamFinder | null = null): DeskTools {
  const mac = macTools(masks);
  const named = async (photo: Pixels, words: string, signal: AbortSignal): ReturnType<typeof findNamedThing> => {
    if (!sam) return null;
    const small = scaled(photo, SEES);
    return findNamedThing(words, (said) => sam.byName(small, said, signal), { width: small.width, height: small.height, signal });
  };
  const inPhoto = ({ bottom, left, right, top }: Box, { height, width }: Pixels): Box => ({ left: Math.floor(left * width), top: Math.floor(top * height), right: Math.ceil(right * width), bottom: Math.ceil(bottom * height) });
  return {
    name: sam ? 'cut-out tools 1, SAM 3.1' : 'cut-out tools 1',
    close: () => { mac.close(); },
    find: async (photo, { words }, signal) => {
      const byName = words === null ? null : await named(photo, words, signal);
      if (byName) {
        const small = scaled(photo, SEES);
        return {
          value: { things: byName.places.map(({ box, sure }) => ({ box: placeOf(inPhoto(box, photo)), color: '', partOf: null, sure: byName.found === 'one', why: byName.found === 'one' ? '' : `Several fit “${words!}”, or it is not certain (${sure.toFixed(2)}).` })) },
          masks: byName.places.map(({ alpha }) => coverAt({ width: small.width, height: small.height, alpha }, photo)),
        };
      }
      const things = await findKeepable(photo, mac.cutout, signal), why = [words === null ? '' : NO_WORDS, mac.lacksCutter() ? 'The cut-out model is not on this Mac: this goes by edges and colors alone.' : ''].filter(Boolean).join(' ');
      return { value: { things: things.map(({ box, color, partOf }) => ({ box: placeOf(box), color, partOf: partOf === null ? null : partOf - 1, sure: !why, why })) }, masks: things.map(({ cover }) => cover) };
    },
    cutout: async (photo, { box, words }, signal) => {
      if (bringsItsCut(photo)) {
        const cover = Uint8Array.from({ length: photo.width * photo.height }, (_, p) => photo.data[p * 4 + 3]!), at = boxOf(cover, photo.width, HALF);
        if (at) return { value: { box: placeOf(at), sure: true, why: 'The picture came cut out: this is its own see-through part.' }, masks: [cover] };
      }
      const byName = words === null || box ? null : await named(photo, words, signal), places = byName?.places ?? [];
      if (byName && byName.found !== 'one') return { value: { box: null, sure: false, why: places.length ? `${places.length} things can be “${words!}”: ${places.map((one) => `(${placeOf(inPhoto(one.box, photo)).join(', ')})`).join(', ')}. Give the box of the one that is meant.` : `Nothing in the picture is “${words!}”.` }, masks: [] };
      const asked: Box | undefined = box ? { left: box[0], top: box[1], right: box[2], bottom: box[3] } : places[0] && inPhoto(places[0].box, photo);
      let last: Cut | null = null;
      const { cover, doubt, isRefused } = await cutProduct(photo, '', asked, { cover: (part, _print, stop) => mac.cutout(part, stop), cut: async (how, stop) => { last = await cutOut(how, stop); return last; }, sam }, signal), made = last as Cut | null, at = boxOf(cover, photo.width, HALF);
      if (!at) return { value: { box: null, sure: false, why: 'Nothing that stands out was found there.' }, masks: [] };
      const isByWords = words === null || box !== null || byName !== null;
      return { value: { box: placeOf(at), sure: made?.ok === true && made.use === 'yes' && isByWords, why: [isByWords ? '' : NO_WORDS, doubt, isRefused && !doubt ? 'No clean cut was found.' : ''].filter(Boolean).join(' ') }, masks: [cover] };
    },
  };
}

/** Said to a cell: only what was meant to be read; what else went wrong stays with the app. */
export const toldFailure = (error: unknown): string => (error instanceof NoAnswer ? error.message : 'The tool failed.');
