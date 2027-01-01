/**
 * What cg.cutout and cg.find cut with. Where the app's stronger cut-out model is on this Mac it looks first and the usual one behind it, for each loses parts that the other has
 * (pyDeskPieces.ts). SAM knows what belongs to a thing, but takes up to 5 GB and some seconds to come: where nobody named one it is asked only about what those two leave in doubt.
 * The same photo and the same question give the same cut. Where one of them is here and does not answer, the cut of the others says so, is not sure, and is not kept.
 */
import { NoAnswer, type Box, type Pixels } from '@/lib/automation/askChain/types';
import { printOf } from '@/lib/automation/askRoad/passes';
import { cutProduct, type ProductCut } from '@/lib/automation/askSet/productCut';
import { cutOut, SAM_HINTS, type Cut, type CutThing, type Second } from '@/lib/automation/cutTool/cutOut';
import { isInPieces, isOnlyBeside } from '@/lib/automation/cutTool/cutReport';
import type { SamFinder } from '@/lib/automation/cutTool/samLooks';
import { isOfWire } from '@/lib/automation/cutTool/wire';
import type { WordFinds } from '@/lib/segmentation/findNamedThing';

import { macTools } from '../ask/askBox';
import { ToldFailure } from '../pydesk/deskToolsPort';
import { strongMask, usualMask } from './deskCutters';
import { redrawn, seenAlike } from './fineEdge/finerEdge';
import { freeMemory } from './freeMemory';
import { keptMasks } from './keptMasks';
import { restModels } from './largeModels';
import { LEAST, settledPieces, shared, withLeftBehind, type Settled } from './pyDeskPieces';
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
const NOBODY_LOOKED = 'Nobody looked for a part that may be missing: that takes 12 GB of free memory.';

type Find = (photo: Pixels, signal: AbortSignal) => Promise<Uint8Array>;
export interface CutAsked {
  readonly box: Box | undefined;
  /** In the words that found the box. */
  readonly thing: string | null;
  /** Somebody said what it is. */
  readonly isNamed: boolean;
}
interface Said {
  /** Whole sentences: what was done to it, and what speaks against it. */
  readonly doubt: string;
  /** Nobody has to look at it. */
  readonly isSure: boolean;
}
export interface DeskCut extends Said {
  readonly cover: Uint8Array;
  /** The cut that it goes back to, with its report. */
  readonly made: Cut | null;
  /** What is said of it once the networks of this Mac drew its edge (pyDeskEdge.ts): then nothing counts that was said of the old one. */
  readonly anew: {
    readonly redrawn: Said;
    /** Where the network that looks at the whole thing sees the same one, too. Of a cut that only one model made that says nothing more: both can take the ground in a ring for a part of it. */
    readonly seenAlike: Said;
    /** Somebody else had his say on where it is open: the other cut-out model, or the light in what one of them opened. */
    readonly isSettled: boolean;
  };
  readonly isRefused: boolean;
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
type Judged = Pick<CutThing & { readonly use: 'yes' | 'look' | 'no' }, 'report' | 'use'>;
/** What is said of a cut besides what its report says, and whether nobody has to look at it by what its report says. */
interface Beside { readonly more: readonly string[]; readonly isGood: (its: Judged | null) => boolean }
const PLAIN: Beside = { more: [], isGood: (its) => its?.use === 'yes' };
interface One extends ProductCut { readonly cut: Cut | null; readonly isSure: boolean; readonly isUsual: boolean; /** SAM was asked and gave no answer. */ readonly isAlone: boolean }

/** The largest first. */
const places = (boxes: readonly Box[]): string => [...boxes].sort((one, other) => (other.right - other.left) * (other.bottom - other.top) - (one.right - one.left) * (one.bottom - one.top)).slice(0, TOLD).map(({ bottom, left, right, top }) => `(${[left, top, right, bottom].join(', ')})`).join(', ');
/** What is said of what only one of two cuts has: small parts, and a larger thing that stayed out. */
const hangs = (at: readonly Box[]): string => (at.length ? `At ${places(at)} something small hangs on a hair or on nothing, and only one of the two cuts has it: see whether it belongs to the thing or is a spot of the ground. It is in the cut. If it does not belong there, take it out of the mask and cut with that mask.` : '');
const staysOut = (at: readonly Box[]): string => (at.length ? `At ${places(at)} something with an outline of its own was left out. If it belongs to the thing, give a box round both.` : '');

/** Where the outline wavers by what `its` report says: once a network drew it anew that says nothing of it, and so nothing is told here. */
const wavers = (its: Judged | null): string => (its?.report.raggedAt ? `Look at ${places([its.report.raggedAt])} for the stretch that wavers.` : '');

export function deskCutter(masks: string, sam: SamFinder | null): DeskCutter {
  const mac = macTools(masks, usualMask);
  let kept: ReturnType<typeof keptMasks> | null = null, isBroken = false;
  const strongly: Find = async (photo, signal) => {
    signal.throwIfAborted();
    // One that does not run here is not asked again.
    try { return await (kept ??= keptMasks(masks, strongMask))(photo, `strong-${await printOf(photo)}`, signal); } catch (error) { isBroken ||= !signal.aborted; throw error; }
  };
  /** One whole cut by one of the two; where there is one by the other model already, that one tells its print from holes, and a line that both drew from a doubtful one. */
  const by = async (find: Find, photo: Pixels, { box, thing }: CutAsked, finder: SamFinder | null, signal: AbortSignal, other: Second | null = null, crumb?: number): Promise<One> => {
    let last: Cut | null = null, isAlone = false;
    const heard = (said: WordFinds | null): WordFinds | null => { isAlone ||= !said; return said; };
    const listened: SamFinder | null = finder && { byName: async (...given) => heard(await finder.byName(...given)), inBox: async (...given) => heard(await finder.inBox(...given)) };
    const made = await cutProduct(photo, '', box, { cover: (part, _print, stop) => find(part, stop), cut: async (how, stop) => { last = await cutOut({ ...how, ...(thing ? { thing } : {}), other, crumb, isFirst: find === mac.cutout }, stop); return last; }, sam: listened }, signal), cut = last as Cut | null;
    // One that saw nothing has no cut, and the other one may have.
    return { ...made, cut, isRefused: made.isRefused || !cut, isSure: cut?.ok === true && cut.use === 'yes', isUsual: find === mac.cutout, isAlone };
  };
  /** Null where the stronger one is not here or does not run. Beside another cut, also one that was refused, it keeps small parts: they are held against that one. */
  const byStrong = async (photo: Pixels, asked: CutAsked, finder: SamFinder | null, signal: AbortSignal, other: One | null = null): Promise<One | null> => {
    if (isBroken || !isStrongCutterHere()) return null;
    try { return await by(strongly, photo, asked, finder, signal, other && !other.isRefused ? { area: { left: 0, top: 0, right: photo.width, bottom: photo.height }, cover: other.cover, saw: other.cut?.ok ? other.cut.saw : undefined } : null, other ? LEAST : undefined); } catch (error) { if (signal.aborted || !isBroken) throw error; return null; }
  };
  /** Null where it is not on this Mac, and another cut is there. */
  const byUsual = async (photo: Pixels, asked: CutAsked, finder: SamFinder | null, signal: AbortSignal): Promise<One | null> => {
    try { return await by(mac.cutout, photo, asked, finder, signal); } catch (error) { if (error instanceof NoAnswer) return null; throw error; }
  };
  /** `alike`: what is still said of it where a third one sees the same thing; null where not both models had their say, for then it would be only the second. */
  const done = ({ cover, cut, doubt, isAlone, isRefused, isUsual }: One, beside = PLAIN, alike: Beside | null = null): DeskCut => {
    const isSmaller = isBroken && isUsual, own = cut?.ok ? cut : null;
    const said = (its: Judged | null, words: string, { isGood, more }: Beside): Said => ({ doubt: [isSmaller ? SMALLER : '', isAlone ? ALONE : '', words, wavers(its), ...more].filter(Boolean).join(' '), isSure: isGood(its) && !isSmaller && !isAlone });
    const again = (judge: typeof redrawn, its: Beside): Said => { const anew = own && judge(own); return said(anew, anew ? anew.say.filter((one) => !SAM_HINTS.has(one)).join(' ') : doubt, its); };
    return { cover, made: cut, ...said(own, doubt, beside), anew: { redrawn: again(redrawn, beside), seenAlike: alike ? again(seenAlike, alike) : again(redrawn, beside), isSettled: alike !== null || (own?.report.refilled.length ?? 0) > 0 }, isRefused, isPassing: isBroken || isAlone };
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
    const second = !isBroken && isStrongCutterHere() ? await byUsual(photo, asked, null, signal) : null, first = await byStrong(photo, asked, null, signal, second);
    if (!first) {
      // The usual model alone loses a white sole on a pale ground without a sign.
      const isLooked = sam !== null && await hasRoom(), one = only(await byUsual(photo, asked, isLooked ? sam : null, signal));
      return sam && !isLooked ? { ...done(one, { more: [NOBODY_LOOKED], isGood: () => false }), isPassing: true } : done(one);
    }
    const lit = [first, second].flatMap((one) => (one?.cut?.ok ? one.cut.lit ?? [] : [])), settle = (one: One, other: One | null): Settled => (other ? settledPieces(photo, one.cover, other.cover, lit) : { cover: one.cover, taken: [], open: [], print: null, beside: [], loose: [] });
    // The cut of the usual one takes over where the stronger one's is refused, and where that holds only a mark on the mug: it goes by what stands out most.
    const canTakeOver = second?.isRefused === false, found = canTakeOver && first.isRefused ? null : settle(first, second), print = canTakeOver && found ? found.print : null, isSwapped = canTakeOver && (!found || print !== null);
    const [own, other] = isSwapped ? [second, first] : [first, second], { beside, cover, loose, open, taken } = found && !isSwapped ? found : settle(own, other);
    const isAlike = second !== null && !first.isRefused && !second.isRefused && shared(cover, second.cover).same >= ALIKE, isWire = isOfWire(cover, photo) && !(own.cut?.ok && isInPieces(own.cut.report)), isInDoubt = !print && !own.isSure && !isAlike && !isWire, isLooked = sam !== null && isInDoubt && await hasRoom();
    const seen = !isLooked ? null : isSwapped ? await byUsual(photo, asked, sam, signal) : await byStrong(photo, asked, sam, signal, second);
    const isSettled = second !== null && !first.isRefused && !second.isRefused;
    // Where a look of the finder's own won over SAM's, all that the two have settled between them still holds.
    if (seen?.cut?.ok && seen.cut.report.by === 'sam' && !seen.isAlone && (!seen.isRefused || own.isRefused)) {
      const { beside: out, cover: whole, loose: small } = own.isRefused ? { beside: [], cover: seen.cover, loose: [] } : withLeftBehind(photo, seen.cover, cover), its: Beside = { more: [staysOut(out), hangs(small)], isGood: (judged) => PLAIN.isGood(judged) && !small.length && !out.length };
      return done({ ...seen, cover: whole }, its, isSettled ? its : null);
    }
    const isUnasked = sam !== null && isInDoubt && !isLooked, isClean = (its: Judged | null): boolean => its !== null && (its.use === 'yes' || (isAlike && isOnlyBeside(its.report))) && !print && !beside.length && !open.length && !loose.length;
    const staysSaid = [
      print ? `At first only something smaller was seen, at ${places([print])}, as a print or a mark on it: the cut is of the whole thing that is there. If only the smaller one is meant, give a box round it.` : '',
      print ? '' : staysOut(beside),
      open.length ? `Only one of the two cut-out models saw the ground through the thing at ${places(open)}: its color is the ground's, and it is open in the cut. If a pale or a clear part of the thing is there, fill the place in its mask and cut with that mask.` : '',
      hangs(loose),
    ], isSettledThen = [
      taken.length ? `Only one of the two cut-out models saw the parts at ${places(taken)}: by their edges and colors they belong to it, and they are in the cut.` : '',
      isUnasked ? NOBODY_LOOKED : '',
    ];
    const made = done({ ...own, cover, isAlone: isLooked && seen?.isAlone !== false }, { more: [...staysSaid, ...isSettledThen], isGood: (its) => isClean(its) && shared(own.cover, cover).same > 1 - LARGE }, isSettled ? { more: staysSaid, isGood: isClean } : null);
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
