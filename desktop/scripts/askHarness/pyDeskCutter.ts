/**
 * What cg.cutout and cg.find cut with. Where the app's stronger cut-out model is on this Mac it looks first and the usual one behind it, for each loses parts that the other has
 * (pyDeskPieces.ts). SAM knows what belongs to a thing, but takes up to 5 GB and some seconds to come: where nobody named one it is asked only about what those two leave in doubt.
 * The same photo and the same question give the same cut. Where one of them is here and does not answer, the cut of the others says so, is not sure, and is not kept.
 */
import { NoAnswer, type Box, type Pixels } from '@/lib/automation/askChain/types';
import { printOf } from '@/lib/automation/askRoad/passes';
import { cutProduct, type ProductCut } from '@/lib/automation/askSet/productCut';
import { cutOut, type Cut } from '@/lib/automation/cutTool/cutOut';
import type { SamFinder } from '@/lib/automation/cutTool/samLooks';
import type { WordFinds } from '@/lib/segmentation/findNamedThing';

import { macTools } from '../ask/askBox';
import { ToldFailure } from '../pydesk/deskToolsPort';
import { strongMask, usualMask } from './deskCutters';
import { freeMemory } from './freeMemory';
import { keptMasks } from './keptMasks';
import { restModels } from './largeModels';
import { settledPieces, shared } from './pyDeskPieces';
import { isStrongCutterHere } from './strongCutterFiles';

/** So many bytes have to be free for SAM where nobody named a thing. */
const ROOM_FOR_SAM = 12 * 2 ** 30;
/** Two cuts that share less than this are not of one mind. */
const ALIKE = 0.95;
/** From this share of the thing on somebody should look at what only one of the two saw; and so many places are told. */
const LARGE = 0.03, TOLD = 4;
/** From so many pixels on a photo itself takes gigabytes, here and in Python: the models give theirs back before the program goes on. They come again in a second or two. */
const LARGE_PHOTO = 24_000_000;
const SMALLER = 'It was made with the smaller cut-out model, for the stronger one did not answer this time.', ALONE = 'It was made without the finder that goes by words, for that one did not answer this time: a part of it may be missing.';
const NOBODY_LOOKED = 'Nobody looked for a part that may be missing: that takes 12 GB of free memory.', BETTER = 'With the stronger cut-out model of the app such a cut often comes out better: `npm run desk:models` brings it to this Mac.';

type Find = (photo: Pixels, signal: AbortSignal) => Promise<Uint8Array>;
export interface CutAsked {
  readonly box: Box | undefined;
  /** In the words that found the box. */
  readonly thing: string | null;
  /** Somebody said what it is. */
  readonly isNamed: boolean;
}
export interface DeskCut {
  readonly cover: Uint8Array;
  /** The cut that it goes back to, with its report. */
  readonly made: Cut | null;
  /** Whole sentences: what was done to it, and what speaks against it. */
  readonly doubt: string;
  readonly isRefused: boolean;
  /** Nobody has to look at it. */
  readonly isSure: boolean;
  /** Made without something that this Mac has or may have another time. */
  readonly isPassing: boolean;
}
export interface DeskCutter {
  /** A soft mask of what stands out. It throws `NoAnswer` where no model is here. */
  readonly cover: Find;
  readonly cut: (photo: Pixels, asked: CutAsked, signal: AbortSignal) => Promise<DeskCut>;
  /** No cut-out model is here: then things are found by edges and colors alone. */
  readonly lacks: () => boolean;
  /** The stronger one is here and did not run: what was found without it is not to be kept. */
  readonly isBroken: () => boolean;
  readonly close: () => void;
}
interface One extends ProductCut { readonly cut: Cut | null; readonly isSure: boolean; readonly isUsual: boolean; /** SAM was asked and gave no answer. */ readonly isAlone: boolean }

/** The largest first. */
const places = (boxes: readonly Box[]): string => [...boxes].sort((one, other) => (other.right - other.left) * (other.bottom - other.top) - (one.right - one.left) * (one.bottom - one.top)).slice(0, TOLD).map(({ bottom, left, right, top }) => `(${[left, top, right, bottom].join(', ')})`).join(', ');

export function deskCutter(masks: string, sam: SamFinder | null): DeskCutter {
  const mac = macTools(masks, usualMask);
  let kept: ReturnType<typeof keptMasks> | null = null, isBroken = false;
  const strongly: Find = async (photo, signal) => {
    signal.throwIfAborted();
    // One that does not run here is not asked again.
    try { return await (kept ??= keptMasks(masks, strongMask))(photo, `strong-${await printOf(photo)}`, signal); } catch (error) { isBroken ||= !signal.aborted; throw error; }
  };
  /** One whole cut by one of the two. */
  const by = async (find: Find, photo: Pixels, { box, thing }: CutAsked, finder: SamFinder | null, signal: AbortSignal): Promise<One> => {
    let last: Cut | null = null, isAlone = false;
    const heard = (said: WordFinds | null): WordFinds | null => { isAlone ||= !said; return said; };
    const listened: SamFinder | null = finder && { byName: async (...given) => heard(await finder.byName(...given)), inBox: async (...given) => heard(await finder.inBox(...given)) };
    const made = await cutProduct(photo, '', box, { cover: (part, _print, stop) => find(part, stop), cut: async (how, stop) => { last = await cutOut(thing ? { ...how, thing } : how, stop); return last; }, sam: listened }, signal), cut = last as Cut | null;
    // One that saw nothing has no cut, and the other one may have.
    return { ...made, cut, isRefused: made.isRefused || !cut, isSure: cut?.ok === true && cut.use === 'yes', isUsual: find === mac.cutout, isAlone };
  };
  /** Null where the stronger one is not here or does not run. */
  const byStrong = async (photo: Pixels, asked: CutAsked, finder: SamFinder | null, signal: AbortSignal): Promise<One | null> => {
    if (isBroken || !isStrongCutterHere()) return null;
    try { return await by(strongly, photo, asked, finder, signal); } catch (error) { if (signal.aborted || !isBroken) throw error; return null; }
  };
  /** Null where it is not on this Mac, and another cut is there. */
  const byUsual = async (photo: Pixels, asked: CutAsked, finder: SamFinder | null, signal: AbortSignal): Promise<One | null> => {
    try { return await by(mac.cutout, photo, asked, finder, signal); } catch (error) { if (error instanceof NoAnswer) return null; throw error; }
  };
  const done = ({ cover, cut, doubt, isAlone, isRefused, isSure, isUsual }: One, more: readonly string[] = []): DeskCut => {
    const isSmaller = isBroken && isUsual;
    return { cover, made: cut, doubt: [isSmaller ? SMALLER : '', isAlone ? ALONE : '', doubt, ...more, !isSure && !isBroken && !isStrongCutterHere() ? BETTER : ''].filter(Boolean).join(' '), isRefused, isSure: isSure && !isSmaller && !isAlone, isPassing: isBroken || isAlone };
  };
  const only = (one: One | null): One => { if (!one) throw new ToldFailure('The cut-out model is not on this Mac.'); return one; };
  /** What our own page holds counts as free: it goes before SAM comes. */
  const hasRoom = async (): Promise<boolean> => { if (freeMemory() >= ROOM_FOR_SAM) return true; await restModels(); return freeMemory() >= ROOM_FOR_SAM; };

  async function named(photo: Pixels, asked: CutAsked, signal: AbortSignal): Promise<DeskCut> {
    const first = await byStrong(photo, asked, sam, signal);
    if (first && !first.isRefused) return done(first);
    // SAM has said all that it knows of it.
    const second = await byUsual(photo, asked, first ? null : sam, signal);
    return done(only(first && (!second || second.isRefused) ? first : second));
  }
  async function unnamed(photo: Pixels, asked: CutAsked, signal: AbortSignal): Promise<DeskCut> {
    // The usual one takes twice the memory of the stronger one: it comes first, while the least has been made of the photo, and whoever asks next finds the stronger one here.
    const second = !isBroken && isStrongCutterHere() ? await byUsual(photo, asked, null, signal) : null, first = await byStrong(photo, asked, null, signal);
    if (!first) {
      // The usual model alone loses a white sole on a pale ground without a sign.
      const isLooked = sam !== null && await hasRoom(), one = done(only(await byUsual(photo, asked, isLooked ? sam : null, signal)), sam && !isLooked ? [NOBODY_LOOKED] : []);
      return sam && !isLooked ? { ...one, isSure: false, isPassing: true } : one;
    }
    const isSwapped = first.isRefused && second?.isRefused === false, [own, other] = isSwapped ? [second, first] : [first, second];
    const { beside, cover, print, taken } = other ? settledPieces(photo, own.cover, other.cover) : { cover: own.cover, taken: [], print: null, beside: [] };
    const isInDoubt = !print && !own.isSure && (!second || first.isRefused || second.isRefused || shared(cover, second.cover).same < ALIKE), isLooked = sam !== null && isInDoubt && await hasRoom();
    const seen = !isLooked ? null : isSwapped ? await byUsual(photo, asked, sam, signal) : await byStrong(photo, asked, sam, signal);
    if (seen && !seen.isAlone && (!seen.isRefused || own.isRefused)) return done(seen);
    const isUnasked = sam !== null && isInDoubt && !isLooked;
    const made = done({ ...own, cover, isAlone: isLooked && seen?.isAlone !== false, isSure: own.isSure && !print && !beside.length && shared(own.cover, cover).same > 1 - LARGE }, [
      print ? `At first only what lies on it was seen, at ${places([print])}: the cut goes on to the outline around that.` : '',
      taken.length ? `Only one of the two cut-out models saw the parts at ${places(taken)}: by their edges and colors they belong to it, and they are in the cut.` : '',
      beside.length ? `At ${places(beside)} something with an outline of its own was left out. If it belongs to the thing, give a box round both.` : '',
      isUnasked ? NOBODY_LOOKED : '',
    ]);
    return { ...made, isPassing: made.isPassing || isUnasked };
  }
  return {
    cover: async (photo, signal) => { if (!isBroken && isStrongCutterHere()) try { return await strongly(photo, signal); } catch (error) { if (signal.aborted) throw error; } return mac.cutout(photo, signal); },
    cut: async (photo, asked, signal) => {
      try { return await (asked.isNamed ? named : unnamed)(photo, asked, signal); } finally { if (photo.width * photo.height >= LARGE_PHOTO) await restModels(); }
    },
    lacks: mac.lacksCutter,
    isBroken: () => isBroken,
    close: () => { mac.close(); },
  };
}
