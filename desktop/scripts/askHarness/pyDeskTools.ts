/** What cg reaches in the app. cg.find and cg.cutout: the trained cut-out tools of this Mac, joined as the command line joins them; the others: pyDeskToolsMore.ts. Nothing is fetched and nothing is sent. */
import { boxOf, scaled } from '@/lib/automation/askChain/picture';
import { NoAnswer, type Box, type Pixels } from '@/lib/automation/askChain/types';
import { coverAt } from '@/lib/automation/askSet/coverAt';
import { bringsItsCut } from '@/lib/automation/askSet/photoFacts';
import { cutProduct } from '@/lib/automation/askSet/productCut';
import { cutOut, type Cut } from '@/lib/automation/cutTool/cutOut';
import { withColors } from '@/lib/automation/askDesk/found';
import { findNamedThing, MOST_PLACES, readThingName, type NamedThing, type WordOutline } from '@/lib/segmentation/findNamedThing';

import { macTools } from '../ask/askBox';
import { findKeepable } from '../ask/askKeepable';
import { ToldFailure, type DeskAnswer, type DeskTools, type Place } from '../pydesk/deskToolsPort';
import { openBox } from './boxPort';
import { deskBoxes } from './pyDeskBoxes';
import { DRAWING_TOOLS } from './pyDeskDrawings';
import { layeredTools } from './pyDeskLayered';
import { lettersInBox } from './pyDeskLetters';
import { PRINTING_TOOLS } from './pyDeskPrinting';
import { inRounds } from './pyDeskRounds';
import { setHands, setTools } from './pyDeskSets';
import { moreTools } from './pyDeskToolsMore';
import { deskToolsName } from './pyDeskToolsName';
import { wordTools } from './pyDeskWords';
import type { FinderByWords } from './shellModels';

/** What SAM sees at most, and half of a mask. */
const SEES = 1008, HALF = 128;
/** A cut that shares less than this with what the words found is a cut of something else: of the mug, where its handle was asked for. */
const SAME = 0.8;
/** The finder's sureness from which one of many of a kind is one of them. */
const IS_ONE = 0.65;
const placeOf = ({ bottom, left, right, top }: Box): Place => [left, top, right, bottom];
const INSTEAD = 'What works without it: cg.find(img) and cg.cutout(img) take what stands out, whatever it is; cg.cutout(img, box=(x0, y0, x1, y1)) takes the thing in that place; cg.cutout(img, mask=mask) takes a mask of yours.';
const isOn = (value: number | undefined): boolean => value !== undefined && value >= HALF;

function shared(one: Uint8Array, other: Uint8Array): { readonly same: number; readonly inside: number } {
  let both = 0, either = 0, own = 0;
  for (let p = 0; p < one.length; p += 1) { const a = isOn(one[p]), b = isOn(other[p]); both += Number(a && b); either += Number(a || b); own += Number(a); }
  return { same: either ? both / either : 0, inside: own ? both / own : 0 };
}
/** "The mugs" comes as one outline of all: here each is one again, the likeliest first. */
function eachOf(all: Uint8Array, seen: readonly WordOutline[]): WordOutline[] {
  const each: WordOutline[] = [];
  for (const one of [...seen].sort((a, b) => b.score - a.score)) if (one.score >= HALF / 255 && shared(one.alpha, all).inside >= SAME && !each.some(({ alpha }) => Math.max(shared(one.alpha, alpha).inside, shared(alpha, one.alpha).inside) >= SAME)) each.push(one);
  return each.slice(0, MOST_PLACES);
}

/** `masks`: where the finder's own masks stay, by print. `byWords`: the finder by words, where this Mac has it (shellModels.ts). `open`: opens the closed box that words and layered files need. */
export function deskTools(masks: string, byWords: FinderByWords | null = null, open = openBox): DeskTools {
  const sam = byWords?.sam ?? null, mac = macTools(masks), letters = lettersInBox(open), boxes = deskBoxes(undefined, open), sets = setHands(masks, sam), rounds = inRounds(), cover = async (photo: Pixels, signal: AbortSignal): Promise<Uint8Array> => {
    try { return await mac.cutout(photo, signal); } catch (error) { throw error instanceof NoAnswer ? new ToldFailure(error.message) : error; }
  };
  /** Never something else in the place of what was named: cg raises an error of its own kind for it. */
  const noFinder = (why: string): DeskAnswer => ({ value: { noFinder: `${why} ${INSTEAD}` }, masks: [], isPassing: true });
  const named = async (photo: Pixels, words: string, signal: AbortSignal): Promise<{ readonly thing: NamedThing; readonly seen: readonly WordOutline[]; readonly small: Pixels } | { readonly none: DeskAnswer }> => {
    if (!sam) return { none: noFinder(`This Mac has no finder that goes by words, so “${words}” was not looked for.`) };
    if (!readThingName(words)) throw new ToldFailure(`“${words}” names no thing. Say it in a few words, such as "the mug" or "the box on the left".`);
    const small = scaled(photo, SEES), seen: WordOutline[] = [];
    const thing = await findNamedThing(words, async (said) => { const finds = await sam.byName(small, said, signal); seen.push(...finds?.outlines ?? []); return finds; }, { width: small.width, height: small.height, signal });
    return thing ? { thing, seen, small } : { none: noFinder(`The finder that goes by words gave no answer this time, so nobody knows where “${words}” is.`) };
  };
  return {
    name: [deskToolsName(), ...(sam ? ['SAM 3.1'] : [])].join(', '),
    more: { ...moreTools(letters), ...PRINTING_TOOLS, ...wordTools(letters.run), ...setTools(sets, rounds), ...layeredTools(boxes, rounds), ...DRAWING_TOOLS },
    close: () => { mac.close(); letters.close(); rounds.close(); boxes.close(); sets.close(); byWords?.close(); },
    find: async (photo, { words }, signal) => {
      if (words !== null) {
        const said = await named(photo, words, signal);
        if ('none' in said) return said.none;
        const { seen, small, thing: { found, places } } = said, isMany = readThingName(words)?.isMany === true, many = isMany && places[0] ? eachOf(places[0].alpha, seen) : [];
        const outlines = many.length > 1 ? many : places.map(({ alpha, sure }) => ({ alpha, score: sure }));
        const things = outlines.flatMap(({ alpha, score }) => { const one = coverAt({ width: small.width, height: small.height, alpha }, photo), box = boxOf(one, photo.width, HALF); return box ? [{ cover: one, box, score }] : []; });
        const colors = withColors(things.map((one) => ({ cover: one.cover, box: one.box, partOf: null, isThin: false, color: '' })), photo);
        return {
          value: { things: things.map(({ box, score }, n) => {
            const why = score < IS_ONE ? `It may be “${words}”, but that is not certain (${score.toFixed(2)}).` : found === 'one' || many.length > 1 ? '' : `${things.length} things can be “${words}”.`;
            return { box: placeOf(box), color: colors[n]!.color, partOf: null, sure: !why, why };
          }) },
          masks: things.map((one) => one.cover),
        };
      }
      const things = await findKeepable(photo, mac.cutout, signal), why = mac.lacksCutter() ? 'The cut-out model is not on this Mac: this goes by edges and colors alone.' : '';
      return { value: { things: things.map(({ box, color, partOf }) => ({ box: placeOf(box), color, partOf: partOf === null ? null : partOf - 1, sure: !why, why })) }, masks: things.map((one) => one.cover), isPassing: mac.lacksCutter() };
    },
    cutout: async (photo, { box, words }, signal) => {
      let place: Uint8Array | null = null, doubted = '';
      if (words !== null && !box) {
        const said = await named(photo, words, signal);
        if ('none' in said) return said.none;
        const { small, thing: { places } } = said, covers = places.map(({ alpha }) => coverAt({ width: small.width, height: small.height, alpha }, photo));
        if (places.length !== 1) return { value: { box: null, sure: false, why: places.length ? `${places.length} things can be “${words}”: ${covers.flatMap((one) => { const at = boxOf(one, photo.width, HALF); return at ? [`(${placeOf(at).join(', ')})`] : []; }).join(', ')}. Give the box of the one that is meant.` : `Nothing in the picture was found as “${words}”. If you see it there, call it by a plainer word or give its box.` }, masks: [] };
        place = covers[0]!;
        if (places[0]!.sure < IS_ONE) doubted = `It may be “${words}”, but that is not certain (${places[0]!.sure.toFixed(2)}).`;
      }
      if (bringsItsCut(photo)) {
        const whole = Uint8Array.from({ length: photo.width * photo.height }, (_, p) => photo.data[p * 4 + 3]!), isPart = place !== null && shared(place, whole).same < SAME, own = isPart ? whole.map((value, p) => Math.min(value, place![p]!)) : whole, at = boxOf(own, photo.width, HALF);
        if (at) return { value: { box: placeOf(at), sure: !doubted, why: ['The picture came cut out: this is its own see-through part.', doubted].filter(Boolean).join(' ') }, masks: [own] };
      }
      const asked: Box | undefined = box ? { left: box[0], top: box[1], right: box[2], bottom: box[3] } : (place && boxOf(place, photo.width, HALF)) ?? undefined;
      let last: Cut | null = null;
      const { cover: found, doubt, isRefused } = await cutProduct(photo, '', asked, { cover: (part, _print, stop) => cover(part, stop), cut: async (how, stop) => { last = await cutOut(place ? { ...how, thing: words! } : how, stop); return last; }, /* Also where nobody named a thing: without it a white sole on a pale ground is lost. */ sam }, signal), made = last as Cut | null;
      const isOther = place !== null && shared(found, place).same < SAME, mask = isOther ? place! : found, at = boxOf(mask, photo.width, HALF);
      if (!at) return { value: { box: null, sure: false, why: 'Nothing that stands out was found there.' }, masks: [] };
      const why = [doubted, isOther ? 'Its edge is only as fine as the finder by words draws it.' : doubt, isRefused && !doubt && !isOther ? 'No clean cut was found.' : ''].filter(Boolean).join(' ');
      return { value: { box: placeOf(at), sure: made?.ok === true && made.use === 'yes' && !isOther && !doubted, why }, masks: [mask] };
    },
  };
}
