/** What cg reaches in the app. cg.find and cg.cutout: the trained cut-out tools of this Mac, joined as the command line joins them; the others: pyDeskToolsMore.ts. Nothing is fetched and nothing is sent. */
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
import { ToldFailure, type DeskTools, type Place } from '../pydesk/deskToolsPort';
import { deskBoxes } from './pyDeskBoxes';
import { layeredTools } from './pyDeskLayered';
import { lettersInBox } from './pyDeskLetters';
import { setHands, setTools } from './pyDeskSets';
import { moreTools } from './pyDeskToolsMore';

/** What SAM sees at most, and half of a mask. */
const SEES = 1008, HALF = 128;
const placeOf = ({ bottom, left, right, top }: Box): Place => [left, top, right, bottom];
const NO_WORDS = 'This Mac has no finder that goes by words: this is what stands out, whatever it is called.';

/** `masks`: where the finder's own masks stay, by print. `sam`: the finder by words, where the Mac has it. */
export function deskTools(masks: string, sam: SamFinder | null = null): DeskTools {
  const mac = macTools(masks), letters = lettersInBox(), boxes = deskBoxes(), sets = setHands(masks, sam), cover = async (photo: Pixels, signal: AbortSignal): Promise<Uint8Array> => {
    try { return await mac.cutout(photo, signal); } catch (error) { throw error instanceof NoAnswer ? new ToldFailure(error.message) : error; }
  };
  const named = async (photo: Pixels, words: string, signal: AbortSignal): ReturnType<typeof findNamedThing> => {
    if (!sam) return null;
    const small = scaled(photo, SEES);
    return findNamedThing(words, (said) => sam.byName(small, said, signal), { width: small.width, height: small.height, signal });
  };
  const inPhoto = ({ bottom, left, right, top }: Box, { height, width }: Pixels): Box => ({ left: Math.floor(left * width), top: Math.floor(top * height), right: Math.ceil(right * width), bottom: Math.ceil(bottom * height) });
  return {
    name: sam ? 'cut-out tools 1, SAM 3.1' : 'cut-out tools 1',
    more: { ...moreTools(letters), ...setTools(sets), ...layeredTools(boxes) },
    close: () => { mac.close(); letters.close(); boxes.close(); sets.close(); },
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
      return { value: { things: things.map(({ box, color, partOf }) => ({ box: placeOf(box), color, partOf: partOf === null ? null : partOf - 1, sure: !why, why })) }, masks: things.map(({ cover }) => cover), isPassing: mac.lacksCutter() };
    },
    cutout: async (photo, { box, words }, signal) => {
      if (bringsItsCut(photo)) {
        const own = Uint8Array.from({ length: photo.width * photo.height }, (_, p) => photo.data[p * 4 + 3]!), at = boxOf(own, photo.width, HALF);
        if (at) return { value: { box: placeOf(at), sure: true, why: 'The picture came cut out: this is its own see-through part.' }, masks: [own] };
      }
      const byName = words === null || box ? null : await named(photo, words, signal), places = byName?.places ?? [];
      if (byName && byName.found !== 'one') return { value: { box: null, sure: false, why: places.length ? `${places.length} things can be “${words!}”: ${places.map((one) => `(${placeOf(inPhoto(one.box, photo)).join(', ')})`).join(', ')}. Give the box of the one that is meant.` : `Nothing in the picture is “${words!}”.` }, masks: [] };
      const asked: Box | undefined = box ? { left: box[0], top: box[1], right: box[2], bottom: box[3] } : places[0] && inPhoto(places[0].box, photo);
      let last: Cut | null = null;
      const { cover: found, doubt, isRefused } = await cutProduct(photo, '', asked, { cover: (part, _print, stop) => cover(part, stop), cut: async (how, stop) => { last = await cutOut(how, stop); return last; }, sam }, signal), made = last as Cut | null, at = boxOf(found, photo.width, HALF);
      if (!at) return { value: { box: null, sure: false, why: 'Nothing that stands out was found there.' }, masks: [] };
      const isByWords = words === null || box !== null || byName !== null;
      return { value: { box: placeOf(at), sure: made?.ok === true && made.use === 'yes' && isByWords, why: [isByWords ? '' : NO_WORDS, doubt, isRefused && !doubt ? 'No clean cut was found.' : ''].filter(Boolean).join(' ') }, masks: [found] };
    },
  };
}
