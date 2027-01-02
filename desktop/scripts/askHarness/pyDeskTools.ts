/** What cg reaches in the app. cg.find and cg.cutout: the trained cut-out tools of this Mac (pyDeskCutter.ts), and the finder by words; the others: pyDeskToolsMore.ts. Nothing is fetched and nothing is sent. */
import { boxOf, scaled } from '@/lib/automation/askChain/picture';
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { coverAt } from '@/lib/automation/askSet/coverAt';
import { bringsItsCut } from '@/lib/automation/askSet/photoFacts';
import { withColors } from '@/lib/automation/askDesk/found';
import { findNamedThing, MOST_PLACES, readThingName, type NamedThing, type WordOutline } from '@/lib/segmentation/findNamedThing';

import { findKeepable } from '../ask/askKeepable';
import { ToldFailure, type DeskAnswer, type DeskTools, type Place } from '../pydesk/deskToolsPort';
import { openBox } from './boxPort';
import { completePartsTool, type PictureRoad } from './pyDeskCompleteParts';
import { deskBoxes } from './pyDeskBoxes';
import { deskCutter, type DeskCut } from './pyDeskCutter';
import { DRAWING_TOOLS } from './pyDeskDrawings';
import { edgeTool } from './pyDeskEdge';
import { layeredTools } from './pyDeskLayered';
import { lettersInBox } from './pyDeskLetters';
import { shared } from './pyDeskPieces';
import { PRINTING_TOOLS } from './pyDeskPrinting';
import { inRounds } from './pyDeskRounds';
import { setHands, setTools } from './pyDeskSets';
import { moreTools } from './pyDeskToolsMore';
import { deskToolsName } from './pyDeskToolsName';
import { wordTools } from './pyDeskWords';
import type { FinderByWords } from './shellModels';
import { onlySmallerCutter } from './strongCutterFiles';

/** What SAM sees at most, and half of a mask. */
const SEES = 1008, HALF = 128;
/** A cut that shares less than this with what the words found is a cut of something else: of the mug, where its handle was asked for. */
const SAME = 0.8;
/** The finder's sureness from which one of many of a kind is one of them. */
const IS_ONE = 0.65;
const placeOf = ({ bottom, left, right, top }: Box): Place => [left, top, right, bottom];
const INSTEAD = 'What works without it: cg.find(img) and cg.cutout(img) take what stands out, whatever it is; cg.cutout(img, box=(x0, y0, x1, y1)) takes the thing in that place; cg.cutout(img, mask=mask) takes a mask of yours.';

/** "The mugs" comes as one outline of all: here each is one again, the likeliest first. */
function eachOf(all: Uint8Array, seen: readonly WordOutline[]): WordOutline[] {
  const each: WordOutline[] = [];
  for (const one of [...seen].sort((a, b) => b.score - a.score)) if (one.score >= HALF / 255 && shared(one.alpha, all).inside >= SAME && !each.some(({ alpha }) => Math.max(shared(one.alpha, alpha).inside, shared(alpha, one.alpha).inside) >= SAME)) each.push(one);
  return each.slice(0, MOST_PLACES);
}

/** `masks`: where the finder's own masks stay, by print. `byWords`: the finder by words, where this Mac has it (shellModels.ts). `open`: opens the closed box that words and layered files need. `complete`: optional Ask road for made pictures (consent + cap). */
export function deskTools(masks: string, byWords: FinderByWords | null = null, open = openBox, edge = edgeTool(), complete?: PictureRoad): DeskTools {
  const sam = byWords?.sam ?? null, cutter = deskCutter(masks, sam), letters = lettersInBox(open), boxes = deskBoxes(undefined, open), sets = setHands(masks, sam), rounds = inRounds();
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
    more: { ...moreTools(letters), ...PRINTING_TOOLS, ...wordTools(letters.run), ...setTools(sets, rounds), ...layeredTools(boxes, rounds), ...DRAWING_TOOLS, complete_parts: completePartsTool(complete, complete?.state), edge: rounds.of(edge) },
    close: () => { cutter.close(); letters.close(); rounds.close(); boxes.close(); sets.close(); byWords?.close(); void complete?.close?.(); },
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
      const things = await findKeepable(photo, cutter.cover, signal), why = cutter.lacks() ? 'The cut-out model is not on this Mac: this goes by edges and colors alone.' : things.lacksFinder ? 'The cut-out model gave no answer this time: this goes by edges and colors alone.' : cutter.isBroken() ? 'This goes by the smaller cut-out model, for the stronger one did not answer this time.' : '';
      return { value: { why, things: things.map(({ box, color, partOf }) => ({ box: placeOf(box), color, partOf: partOf === null ? null : partOf - 1, sure: !why, why })) }, masks: things.map((one) => one.cover), isPassing: cutter.lacks() || things.lacksFinder === true || cutter.isBroken() };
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
      const cut = await cutter.cut(photo, { box: asked, thing: place && words, isNamed: words !== null }, signal);
      const isOther = place !== null && shared(cut.cover, place).same < SAME, mask = isOther ? place! : cut.cover, at = boxOf(mask, photo.width, HALF), lacks = onlySmallerCutter();
      if (!at) return { value: { box: null, sure: false, why: 'Nothing that stands out was found there.', lacks }, masks: [] };
      const said = ({ doubt, isSure }: Pick<DeskCut, 'doubt' | 'isSure'>, edge: string): { readonly sure: boolean; readonly why: string } => ({ sure: isOther ? !edge && !doubted : isSure && !doubted, why: [doubted, isOther ? edge : doubt, cut.isRefused && !doubt && !isOther ? 'No clean cut was found.' : ''].filter(Boolean).join(' ') });
      return { value: { box: placeOf(at), ...said(cut, 'Its edge is only as fine as the finder by words draws it.'), anew: { redrawn: said(cut.anew.redrawn, ''), seenAlike: said(cut.anew.seenAlike, ''), isSettled: cut.anew.isSettled && !isOther }, lacks }, masks: [mask], isPassing: cut.isPassing };
    },
  };
}

/** The same for a trial of the real thing, which must not wait for room in a set: with 0 left the networks stay out at once while another large model is in memory or free memory is short, and `isPassing` says so. */
export const trialTools = (masks: string, byWords: FinderByWords | null = null): DeskTools => deskTools(masks, byWords, openBox, edgeTool(undefined, { left: 0 }));
