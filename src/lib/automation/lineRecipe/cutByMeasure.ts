/**
 * A thing cut out by this Mac alone and taken by the cutter's own measure. Where a model is at hand every free cut is looked at
 * (askRoad/cutOut.ts), and with nobody to ask that tool refuses them all. Here nobody looks: what the measure calls good is used, what it would
 * have somebody look at is used with that said, for the person, and what it calls no good is refused.
 */
import { within } from '@/lib/automation/askChain/picture';
import type { CutOut, Thing } from '@/lib/automation/askRoad/contract';
import { cutOut as cutFree, SAM_HINTS } from '@/lib/automation/cutTool/cutOut';
import { mayBeAPart } from '@/lib/automation/cutTool/cutReport';
import { sureCut } from '@/lib/automation/cutTool/sureCut';

type Sides = { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number };
const isNear = (one: Sides, other: Sides): boolean => (['left', 'top', 'right', 'bottom'] as const).every((side) => Math.abs(one[side] - other[side]) <= SAME_BOX);
/** Two boxes are one box that was rounded on its way through the program. */
const SAME_BOX = 4;
export const cutByMeasure: CutOut = (...given) => cutMeasured(null)(...given);
/** `own`: the box that the photo brought itself, and the thing in it as it was measured. That box has room around the thing, which is no missing part of it. */
export const cutMeasured = (own: { readonly box: Sides; readonly thing: Sides } | null): CutOut => async ({ box, photo, words }, { cut = cutFree, cutout, sam }, signal) => {
  const asked = within(box, photo), one = await cut({ photo, thing: words, box: asked, ...(own && isNear(asked, own.box) ? { measured: own.thing } : {}), eye: null, find: cutout, sam: sam ?? null }, signal), told = one.ok ? one.say.filter((hint) => !SAM_HINTS.has(hint)).join(' ') : one.say;
  if (!one.ok || one.use === 'no' || mayBeAPart(one.report)) return { ok: false, usd: 0, isRefused: true, say: `cutOut “${words}”: ${told} Nobody is asked in this run, so no look and no other words can mend it.` };
  const { height, width } = one.pixels, made: Thing = { box: { left: one.left, top: one.top, right: one.left + width, bottom: one.top + height }, pixels: one.pixels, foot: one.report.foot?.y ?? one.report.box.bottom, cutOff: one.report.cutOff, exact: false };
  const doubt = [one.use === 'look' ? told : '', sureCut({ photo, one })].filter(Boolean).join('; ');
  return { ok: true, usd: 0, made, said: `cutOut “${words}”: ${width.toString()} × ${height.toString()} at [${one.left.toString()}, ${one.top.toString()}], by measure alone`, ...(doubt ? { doubt: `Nobody looked at how “${words}” was cut out, and its measure says: ${doubt}` } : {}) };
};
