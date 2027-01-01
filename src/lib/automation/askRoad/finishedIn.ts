/** The finished pictures of a program, each beside the given photo it still is: what the one who looks at them is handed. */
import type { Pixels } from '@/lib/automation/askChain/types';
import { asItLies, liesIn, type Lies } from '@/lib/automation/askLook/lies';
import type { Finished } from '@/lib/automation/askLook/look';
import { partAsGiven, partOf, type PartOf } from '@/lib/automation/askLook/partOf';
import { turnedFrom } from '@/lib/automation/askLook/turned';
import { sheetOf, smaller } from '@/lib/automation/programBox/kit/sheet';
import type { ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import { oneLine } from '@/lib/automation/programBox/fileNames';
import { CAREFUL, signsOf } from '@/lib/automation/programBox/seenWords';
import { isHere } from '@/lib/automation/programBox/kit/lineWays';
import { dimensionText } from '@/lib/shell/copyFormat';

import { cropSaid, lostIn, lostOf, type Lost } from './cropTold';
import { lightMoved } from './lightMoved';
import { shadowThere } from './shadowThere';

/** More than these are not looked at one by one; that is told, never passed over. */
export const MOST_LOOKED_AT = 6;
const ON_SHEET = 12, EDGE = 320;
/** Of a photo that was changed, so much is still as it was, within so many of 255. */
const LEAST_LEFT = 0.15, SAME = 10, EACH = 7;
/** A crop is held against the photo when light and dark lie so far alike in both: with a price on it and a cushion in another color they still do. */
const SAME_PART = 0.88;
/** From here on one sees that a whole photo got lighter or darker. */
const MOVED = 5;

/** How much of it is as it was. */
function leftOf(was: Pixels, now: Pixels): number {
  if (was.width !== now.width || was.height !== now.height) return 0;
  let same = 0, all = 0;
  for (let at = 0; at < was.data.length; at += EACH * 4) { all += 1; if (Math.abs(was.data[at]! - now.data[at]!) <= SAME && Math.abs(was.data[at + 1]! - now.data[at + 1]!) <= SAME && Math.abs(was.data[at + 2]! - now.data[at + 2]!) <= SAME && now.data[at + 3]! > 250) same += 1; }
  return same / all;
}

/** What a program measured of the light, for whoever looks. A ground in a new color is what they asked for, or it is not: that is told apart from a picture that got darker as a whole. */
function lightSaid(name: string, was: Pixels, now: Pixels): string {
  const { against, by, isGround, isInPart } = lightMoved(was, now), much = `about ${Math.abs(by).toString()} of 255 ${by < 0 ? 'darker' : 'lighter'}`;
  if (Math.abs(by) < MOVED) return '';
  if (!isInPart && by > 0 && against) return `A program measured: ${isGround ? 'the ground' : 'the larger part'} of “${name}” is ${much} than in the photo, but ${isGround ? 'what stands on it' : 'the rest'} got about ${Math.abs(against).toString()} of 255 darker. Unless they asked for that, too, it is wrong.`;
  if (!isInPart) return `A program measured: the whole of “${name}” is ${much} than the photo, not only the place that was changed. Unless they asked for another light, that is wrong.`;
  return `A program measured: ${isGround ? 'the ground' : 'the larger part'} of “${name}” is ${much} than in the photo, and ${isGround ? 'what stands on it' : 'the rest'} has the light it had: the picture as a whole did not get ${by < 0 ? 'darker' : 'lighter'}. Where they asked for another color there, that is right; where they did not, it is wrong.`;
}

/** A plain shadow is passed over by whoever looks at the whole. Measured is only that one is there, not that it is a good one. */
function shadowSaid(name: string, was: Pixels | null, now: Pixels): string {
  const by = shadowThere(was, now);
  return by === null ? '' : `A program measured: below the foot of what stands in “${name}” the ground is now up to ${by.toString()} of 255 darker than elsewhere. So a shadow is there: do not say that it is missing. Whether it looks right is yours to see.`;
}

/** Of several pictures each is looked at alone, and the wish is about all of them: without a word one is sent back because the others are not in it. */
export function oneOfMany(all: readonly Pick<Finished, 'name' | 'now'>[], name: string, photos: number): string {
  if (all.length < 2) return '';
  if (photos !== 1) return `This is one of ${all.length.toString()} finished pictures, each made from its own photo, and the other ones are looked at by themselves. So judge only what this one owes to what they asked: that the other things or photos are not in it, or that you cannot compare it with them, is no fault.`;
  return `For this one wish ${all.length.toString()} pictures were made, and this is “${oneLine(name)}”. The others are looked at by themselves: ${all.filter((one) => one.name !== name).slice(0, 12).map(({ name: other, now }) => `“${oneLine(other)}”, ${dimensionText(now.width, now.height)}`).join('; ')}. Each may hold another part of what they asked. So what one of the others holds, as its name and size tell, is not missing here.`;
}

/** Somebody who names a size, wants it small, or wants only a part of the photo gets it. */
const NAMES_A_SIZE = /\d{3}|\b(?:small|half|quarter|shrink|reduce|resize|thumb|icon|web|e?-?mail|crop|trim|zoom)/iu;
/** A program that worked on a small copy hands back a small photo, and nobody asked for that. */
export function tooSmall({ height, width }: Pixels, given: readonly Pixels[], wish: string): string | null {
  const from = NAMES_A_SIZE.test(wish) || given.some((one) => one.width === width && one.height === height) ? undefined : given.find((one) => width < one.width * 0.7 && Math.abs(width / height - one.width / one.height) < 0.02);
  return from ? `It is only ${dimensionText(width, height)}, and the photo it is made of is ${dimensionText(from.width, from.height)}: work in the photo's own size.` : null;
}

/** What the kit said of a thing that leans or hangs in this picture (programBox/kit/standing.ts). */
export const standingIn = (printed: string, name: string): string[] => signsOf(printed).flatMap((sign) => { const start = `${CAREFUL}in ${name} `; return sign.startsWith(start) ? [sign.slice(start.length)] : []; });

type Shown = Extract<ProgramBoxOutcome['results'][number], { kind: 'picture' }>;
const stemOf = (name: string): string => name.replace(/\.[^.]*$/u, ''), /** As the kit names what it saves of a photo. */ savedStem = (name: string): string => stemOf(name).replace(/-new(?:-\d+)?$/u, '');
/** Of more photos than these each picture is only looked for in the one it is named after. */
const MOST_SOUGHT = 4;
/** Where the photo lies in it, when it was set elsewhere or made larger or smaller. `own`: the photo it is named after, or the only one. */
function carriedIn(now: Pixels, given: readonly Pixels[], own: Pixels | null): { readonly was: Pixels; readonly lies: Lies } | null {
  const found = (own ? [own] : given.length <= MOST_SOUGHT ? given : []).flatMap((was) => { const lies = liesIn(was, now); return lies ? [{ was, lies }] : []; }).sort((one, other) => other.lies.alike - one.lies.alike)[0];
  return found && !(isHere(found.lies.way) && found.was.width === now.width && found.was.height === now.height) ? found : null;
}
/** Whoever looks would take it for a change that nobody asked for. */
const SET_ANEW = 'They named no size and no place, so the app itself set the thing anew on its plain ground, as large and as near to the middle as a product photo wants it, and may have cleaned its light. They are told so. Its new size, place and light are no fault.';
const CARRIED = 'A program measured where the photo lies in the finished picture: what is in it was set elsewhere in the frame, or made larger or smaller. That is no fault in itself, unless they asked that it stays as it lies. Close-ups in pairs show the same part of the thing both times; an even gray in the left half is outside of the photo.';
/** What a finished picture is held against, for the eyes. `before`: which of the given photos it comes from. */
export interface Compared { readonly before: number | null; readonly given: Pixels | null; readonly known: string; readonly turned?: string; /** The photo as it lies in it (look.ts). */ readonly carried?: Pixels; /** Cropped from the only photo. */ readonly part?: PartOf; /** What of its photo a crop does not show. */ readonly lost?: Lost }
/** The arithmetic of it: seconds on large photos, so the app has it done away from the window (overLook.ts). */
export function compared(pictures: readonly Pick<Shown, 'bytes' | 'height' | 'laid' | 'name' | 'width'>[], given: readonly Pixels[], lists: string, /** Of the photos. */ names: readonly string[] = []): Compared[] {
  const sheet = given.length ? sheetOf(given.slice(0, ON_SHEET).map((one) => smaller({ ...one, left: 0, top: 0 }, EDGE)), EDGE) : null;
  return pictures.map(({ bytes, height, laid, name, width }) => {
    const now: Pixels = { width, height, data: new Uint8ClampedArray(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength) }, namesakes = given.filter((_, n) => names[n] !== undefined && savedStem(names[n]) === savedStem(name)), own = given.length === 1 ? given[0]! : namesakes.length === 1 ? namesakes[0]! : null;
    // Three photos on the same new ground: by what is left of it a result is most like the photo that had this ground already, and that is another woman.
    const [best] = (own ? [own] : given).map((was) => ({ was, share: leftOf(was, now) })).sort((a, b) => b.share - a.share);
    // The only photo in its own size, and nothing laid on it: it is that photo, however much its light has moved.
    const isIt = best !== undefined && given.length === 1 && best.was.width === width && best.was.height === height && !laid?.length, turn = laid?.length ? undefined : given.flatMap((was) => { const turned = turnedFrom(was, now); return turned ? [{ was, ...turned }] : []; })[0], still = best && (isIt || best.share >= LEAST_LEFT) ? best.was : null;
    // Cropped after it was changed: without the same part as it was given nobody sees what a step before the crop did there.
    const found = !turn && still === null && given.length === 1 ? partOf(given[0]!, now) : null, part = found && found.alike >= SAME_PART ? found : null, moved = turn ? { was: turn.was, lies: { way: turn.way, alike: 1 } } : part ? null : carriedIn(now, given, own), before = moved ? null : still, was = part ? partAsGiven(given[0]!, part, now) : before;
    const isAnew = laid?.some((place) => 'anew' in place) === true, drift = was && !isAnew ? lightSaid(name, was, now) : '';
    const lost = before || turn ? null : part ? lostOf(part, given[0]!, now) : given.reduce<Lost | null>((had, one) => had ?? lostIn(one, now), null);
    return { before: before && given.indexOf(before), given: before && given.length === 1 ? null : sheet, known: [lists && `Their lists:\n${lists}`, drift, isAnew ? SET_ANEW : '', moved && !turn && !isAnew ? CARRIED : '', cropSaid(name, lost), shadowSaid(name, was, now)].filter(Boolean).join('\n\n'), ...(part ? { part } : {}), ...(lost ? { lost } : {}), ...(turn ? { turned: turn.words } : {}), ...(moved ? { carried: asItLies(moved.was, moved.lies, now) } : {}) };
  });
}
export type Compare = (...all: Parameters<typeof compared>) => Promise<Compared[]>;
export async function finishedIn({ results }: ProgramBoxOutcome, files: readonly string[], photo: (name: string) => Promise<Pixels | null>, lists: string, compare: Compare = (...all) => Promise.resolve(compared(...all))): Promise<Finished[]> {
  const all = await Promise.all(files.map(photo)), given = all.filter((one) => one !== null), pictures = results.flatMap((one) => (one.kind === 'picture' && !one.packed ? [one] : [])).slice(0, MOST_LOOKED_AT);
  if (!pictures.length) return [];
  // Little may be left of a photo whose hand and ground went: of several it is then the one it is named after, in the same size.
  const namesake = ({ height, name, width }: Shown): Pixels | null => { const one = all.filter((_, n) => stemOf(files[n]!) === stemOf(name)); return given.length > 1 && one.length === 1 && one[0]?.width === width && one[0].height === height ? one[0] : null; };
  const made = (await compare(pictures, given, lists, files.filter((_, n) => all[n] !== null))).map(({ before, ...more }, n): Finished => { const { bytes, height, laid, name, width } = pictures[n]!; return { ...more, name, now: { width, height, data: new Uint8ClampedArray(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength) }, before: before !== null ? given[before]! : more.part ? partAsGiven(given[0]!, more.part, pictures[n]!) : more.carried ? null : namesake(pictures[n]!), ...(more.carried && given.length === 1 ? { given: given[0]! } : {}), ...(laid ? { laid } : {}) }; });
  return made.length < 2 ? made : made.map((one) => ({ ...one, besides: oneOfMany(made, one.name, files.length) }));
}
