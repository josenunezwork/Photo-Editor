/**
 * The commands that work outside of the box: `cutOut`, `imagine`, and `clear` where the ground is not even. A program asks, the app does it and remembers it
 * (askRoad/passes.ts). In a first pass the app may answer with a stand-in; a program cannot tell, and need not.
 */
import { fromSeen, toSeen } from '@/lib/automation/programBox/seenUnit';
import { clear as clearEven, clearDrawn, NO_WAY } from './clear';
import { clearBeside, mayBeEven } from './clearBeside';
import { hasClear, offClear } from './clearGround';
import { stayingIn, staysLaid } from './clearStays';
import { clearCover } from './clearMask';
import { patchesTold } from './clearTold';
import { laidIn, Mask, maskOf, type WrongPlace } from './maskOf';
import { withFibers } from './fiberRim';
import { partsBack } from './keptParts';
import { outlinesOf } from './maskLines';
import { MOST_OUTLINE } from './outline';
import { checkedPicture, type Box, type Picture } from './pictures';
import { boxIn, isOutline, lineOf, numbers } from './places';
import { rememberKept } from './standing';
import { warned, type Unsure } from './unsure';
import { withoutHaze } from './withoutHaze';
import { isKeptName } from '@/lib/automation/programBox/keptNames';

/** Where a picture came from, as the app knows it. A stand-in is never real. */
export type PictureRef = { readonly file: string } | { readonly step: string } | { readonly standIn: true };
export type PhotoTool = 'cutOut' | 'imagine' | 'clear';
/** One question: `own` goes along only when the program changed the picture or made it. */
export interface ToolQuestion {
  readonly tool: PhotoTool;
  readonly words: string;
  readonly of: PictureRef | { readonly own: { readonly width: number; readonly height: number } };
  readonly box: Box | null;
  readonly see: readonly PictureRef[];
  readonly keep: readonly PictureRef[];
  /** For `clear`: boxes as left, top, right, bottom, and outlines as x, y, x, y. */
  readonly places?: readonly (readonly number[])[];
  /** For `clear`: what stays close by, in the same way; what cutOut gave of it is in `see`. */
  readonly keepPlaces?: readonly (readonly number[])[];
  /** For `cutOut`: what was found, also when it is no good cut, to be mended. */
  readonly rough?: true;
}
export interface ToolGiven { readonly header: Readonly<Record<string, unknown>>; readonly payload: Uint8ClampedArray<ArrayBuffer> }
export type AskTool = (question: ToolQuestion, own: Uint8ClampedArray<ArrayBuffer> | null) => Promise<ToolGiven>;
/** A picture of a thing, cut out along its own edge. */
export interface CutThing extends Picture { readonly name: string; readonly foot: number; readonly cutOff: readonly string[]; /** Only of one that did not come out right (unsure.ts). */ readonly sure?: number; readonly unmeasured?: Unsure['unmeasured']; readonly wrong?: readonly WrongPlace[] }

const MOST_WORDS = 1500, MOST_SEE = 4, MOST_BOXES = 60;
export const MOST_KEEP = 12;
/** `clear` needs a little room; `areas` also finds specks. */
const LEAST_ROOM = 10;
/** What is still there with so many pixels off its rim is a thing, and no letter. */
const WHOLE = 6;
const roomy = ([left, top, right, bottom]: readonly number[]): number[] => { const wide = right! > left! ? Math.max(0, LEAST_ROOM - right! + left!) / 2 : 0, high = bottom! > top! ? Math.max(0, LEAST_ROOM - bottom! + top!) / 2 : 0; return [left! - wide, top! - high, right! + wide, bottom! + high]; };

const handed = new WeakMap<object, { readonly ref: PictureRef; readonly print: number }>();
/** Quick, and only to see whether a program wrote into the pixels it was handed. */
function printOf({ data }: Picture): number {
  const all = new Uint32Array(data.buffer, data.byteOffset, data.byteLength >> 2);
  // Four prints side by side: each waits for its own last step only.
  let one = 0x811c9dc5, two = 0x9e3779b1, three = 0x85ebca6b, four = 0xc2b2ae35;
  const end = all.length & ~3;
  for (let at = 0; at < end; at += 4) {
    one = Math.imul(one ^ all[at]!, 0x01000193) ^ (one >>> 15); two = Math.imul(two ^ all[at + 1]!, 0x01000193) ^ (two >>> 15);
    three = Math.imul(three ^ all[at + 2]!, 0x01000193) ^ (three >>> 15); four = Math.imul(four ^ all[at + 3]!, 0x01000193) ^ (four >>> 15);
  }
  for (let at = end; at < all.length; at += 1) one = Math.imul(one ^ all[at]!, 0x01000193) ^ (one >>> 15);
  for (const other of [two, three, four]) one = Math.imul(one ^ other, 0x01000193) ^ (one >>> 15);
  return one >>> 0;
}
/** Remembers what a picture is, so that it goes back by its name and not by its pixels. */
export function known<T extends Picture>(picture: T, ref: PictureRef): T { handed.set(picture, { ref, print: printOf(picture) }); return picture; }
export const refOf = (picture: Picture): PictureRef | null => { const one = handed.get(picture); return one && one.print === printOf(picture) ? one.ref : null; };

/** The file it still is, when nobody wrote into it. */
export const fileOf = (picture: Picture): string | null => { const ref = refOf(picture); return ref && 'file' in ref ? ref.file : null; };
/** The step it still is, when nobody wrote into it. */
export const stepOf = (picture: Picture): string | null => { const ref = refOf(picture); return ref && 'step' in ref ? ref.step : null; };

function boxFrom(value: unknown, called: string): Box {
  const [left, top, right, bottom] = boxIn(value) ?? [];
  if (left === undefined || right! <= left || bottom! <= top!) throw new Error(`${called} needs a place: seen(photo, [left, top, right, bottom]), read off the small picture.`);
  return { left, top: top!, right: right!, bottom: bottom! };
}
function wordsFrom(value: unknown, called: string): string {
  if (typeof value !== 'string' || value.trim().length < 3) throw new Error(`${called} needs words that say what it is about.`);
  if (value.length > MOST_WORDS) throw new Error(`${called} takes at most ${MOST_WORDS.toString()} letters.`);
  return value.trim();
}

/** In all recorded programs places on the small picture reached at most 8 % past its edge, and real pixels at least 19 %. */
const PAST = 1.12;
/** A place, a point or an outline read off the small picture of a photo, in the photo's own pixels. */
export function seen(photo: Picture, at: readonly number[] | readonly (readonly number[])[]): number[] | number[][] {
  if (isOutline(at)) { const all = seenAt(photo, at.flat()); return at.map((_, n) => all.slice(n * 2, n * 2 + 2)); }
  if (!numbers(at, 4) && !numbers(at, 2)) throw new Error('seen(photo, [left, top, right, bottom]), seen(photo, [x, y]) or an outline, seen(photo, [[x, y], [x, y], [x, y]]): numbers read off the small picture.');
  const place = seenAt(photo, at), [left, top, right, bottom] = place;
  // Programs write `box.left` as well; of a bare list that is nothing, every comparison with it is false, and they changed no pixel without a word.
  return at.length === 4 ? Object.defineProperties(place, { left: { value: left }, top: { value: top }, right: { value: right }, bottom: { value: bottom } }) : place;
}
/** Where every picture is shown with a ruler in its own pixels there is nothing to reckon. */
export const seenAsIs = (_photo: Picture, at: unknown): unknown => (numbers(at, 4) ? Object.assign([...at], { left: at[0], top: at[1], right: at[2], bottom: at[3] }) : at);
function seenAt(photo: Picture, at: readonly number[]): number[] {
  // Of a layered file only its size is known where a layer is taken out of it (photoChain.ts, `lineOf`).
  const size = photo?.data?.length === 0 ? photo : checkedPicture(photo), [wide, high] = toSeen([size.width, size.height], size, 3) as [number, number];
  // What lies far outside of the small picture can only be real pixels already. A little past its edge is where a thing goes on that the photo cut off.
  const isReal = at.some((one, n) => one > (n % 2 ? high : wide) * PAST);
  return fromSeen(at, size, isReal ? 'own' : 3);
}

/** It was cut out of a picture of that size and place: its pixels have a spot there. */
const liesOn = (one: unknown, { height, left = 0, top = 0, width }: Picture): boolean => typeof one === 'object' && one !== null && 'data' in one && ((its: Picture) => its.left >= left && its.top >= top && its.left + its.width <= left + width && its.top + its.height <= top + height && (its.width < width || its.height < height || hasClear(its)))(one as Picture);

/** Nobody listens, so what would be told is not even worked out. */
const silent = (): void => undefined;
/** `awaited` tells who forgot to wait; `tell` prints a line that the program did not ask for. */
export function photoTools(ask: AskTool, awaited: <T>(work: Promise<T>, call: string) => Promise<T>, tell: (line: string) => void = silent, /** Under front 4: what the app never saw, a find or a mask, stays in a drawn picture all the same. */ laysBack = false): Record<string, unknown> {
  const failed = ({ refused }: ToolGiven['header']): void => { if (typeof refused === 'string') throw new Error(refused); };
  async function cutOut(photo: Picture, words: string, box: unknown, how: { rough: true }): Promise<Mask>;
  async function cutOut(photo: Picture, words: string, box: unknown, how?: { rough?: boolean }): Promise<CutThing | Mask>;
  async function cutOut(photo: Picture, words: string, box: unknown, { rough = false }: { rough?: boolean } = {}): Promise<CutThing | Mask> {
    const of = checkedPicture(photo), ref = refOf(of), said = wordsFrom(words, 'cutOut(photo, words, box)');
    const { header, payload } = await ask({ tool: 'cutOut', words: said, of: ref ?? { own: { width: of.width, height: of.height } }, box: boxFrom(box, 'cutOut(photo, words, box)'), see: [], keep: [], ...(rough ? { rough } : {}) }, ref ? null : of.data);
    failed(header);
    const { cutOff = [], foot, height, left, step, top, width } = header as { cutOff?: string[]; foot: number; height: number; left: number; step?: string; top: number; width: number };
    if (rough) return new Mask(of, laidIn(of, (p) => payload[p * 4 + 3]!, { left, top, width, height }), (header.wrong as WrongPlace[] | undefined) ?? []);
    const unsure: Unsure = typeof header.sure === 'number' ? { sure: header.sure, ...(header.unmeasured === 'unseen' || header.unmeasured === 'other' ? { unmeasured: header.unmeasured } : {}), wrong: (header.wrong as WrongPlace[] | undefined) ?? [] } : {};
    if (unsure.sure !== undefined) tell(warned(said, unsure));
    const thing = withoutHaze(of, { width, height, left: left + (of.left || 0), top: top + (of.top || 0), data: payload, name: said.slice(0, 60), foot: foot + (of.top || 0), cutOff, ...unsure });
    return known(withFibers(of, thing, maskOf(of, thing).data), step === undefined ? { standIn: true } : { step });
  }
  const listOf = (value: unknown, called: string, most: number): PictureRef[] => {
    const all = value === undefined ? [] : Array.isArray(value) ? value as Picture[] : [value as Picture];
    if (all.length > most) throw new Error(`\`${called}\` holds at most ${most.toString()}.`);
    return all.map((one) => { const ref = refOf(checkedPicture(one)); /* A thing made by hand lies on the desk once it was kept: the app knows it from there. */ if (!ref || (called === 'keep' && 'file' in ref && !isKeptName(ref.file))) throw new Error(called === 'keep' ? '`keep` and `clear` take what cutOut gave, as it gave it: not moved into another picture, resized or recolored. A thing you made yourself they take once it was kept: keep(name, thing), and kept(name) in the next program.' : '`see` takes given photos and what cutOut or imagine gave, as they are.'); return ref; });
  };
  const imagine = async (photo: Picture, words: string, { at, keep, see }: { at?: unknown; keep?: unknown; see?: unknown } = {}): Promise<Picture> => {
    const of = checkedPicture(photo), ref = refOf(of), all = keep === undefined || keep === null ? [] : [keep].flat() as CutThing[], stays = laysBack ? all.map((one: CutThing | Mask) => (one instanceof Mask && one.width === of.width && one.height === of.height ? one.cut('what stays') : one as CutThing)) : all, drawn = stays.filter((one) => !refOf(one) && (lineOf(one, of) || (laysBack && liesOn(one, of))));
    const { header, payload } = await ask({ tool: 'imagine', words: wordsFrom(words, 'imagine(photo, words)'), of: ref ?? { own: { width: of.width, height: of.height } }, box: at === undefined || at === null ? null : boxFrom(at, '`at`'), see: listOf(see, 'see', MOST_SEE), keep: listOf(stays.filter((one) => !drawn.includes(one)), 'keep', MOST_KEEP) }, ref ? null : of.data);
    failed(header);
    // A drawing that is not made yet stands as the picture it is of.
    const data = header.same === true ? of.data.slice() : payload;
    const came = { width: of.width, height: of.height, left: of.left || 0, top: of.top || 0, data };
    // The app never saw what `traced` drew: those pixels are laid back in here.
    const made = drawn.length ? partsBack(came, of, drawn) : came;
    return known(rememberKept(of, made, stays), typeof header.step === 'string' ? { step: header.step } : { standIn: true });
  };
  /** Boxes, outlines and cut things, one of them or a list. What `traced` drew is known to the app by its line. */
  const marksOf = (photo: Picture, value: unknown, called: string): { readonly boxes: number[][]; readonly outlines: number[][]; readonly things: unknown[] } => {
    const all = boxIn(value) || isOutline(value) || !Array.isArray(value) ? [value] : value as unknown[], most = called === '`keep`' ? MOST_KEEP : MOST_BOXES, boxes: number[][] = [], outlines: number[][] = [], things: unknown[] = [];
    for (const one of all) { const box = boxIn(one), line = isOutline(one) ? one : lineOf(one, photo); if (box) boxes.push(roomy(box)); else if (line) outlines.push(line.flat()); else if (typeof one === 'object' && one !== null && 'data' in one) things.push(one); }
    if (boxes.length + outlines.length + things.length < all.length || all.length > most || things.length > MOST_KEEP) throw new Error(`clear(photo, what, {keep}): ${called} is a box, seen(photo, [left, top, right, bottom]), an outline, seen(photo, [[x, y], [x, y], [x, y]]), what cutOut or traced gave of this photo, or a list of at most ${MOST_KEEP.toString()} of these.`);
    const long = outlines.find((one) => one.length > MOST_OUTLINE * 2);
    if (long) throw new Error(`clear(photo, what, {keep}): an outline of ${(long.length / 2).toString()} points. Give at most ${MOST_OUTLINE.toString()}: every second or third one does.`);
    return { boxes, outlines, things };
  };
  /** A mask says itself to the pixel what goes. Of letters, lines and small marks nothing is left but the light of the ground; a whole thing needs the ground's own boards and threads, so it goes as if it were drawn. */
  const clearMasked = (photo: Picture, given: Mask, keep: unknown): Picture | Promise<Picture> => {
    // Through the handle of a mug one sees the ground, and that is made anew with the rest of the place.
    const lines = outlinesOf(given), what = lines && !outlinesOf(given, true) ? given.fillHoles(Infinity) : given, { box, data } = what;
    if (!box.right) throw new Error('clear(photo, mask): that mask is empty.');
    if (what.width !== photo.width || what.height !== photo.height) throw new Error('clear(photo, mask): that mask is of a photo of another size.');
    const covered = (): Picture => clearCover(checkedPicture(photo), data, box, keep === undefined || keep === null ? null : maskOf(photo, keep).data), stays = keep instanceof Mask ? outlinesOf(keep) ?? outlinesOf(keep.fillHoles(Infinity)) : keep;
    // Right beside something that stays, or many at once: on an even ground each shadow is told by whose it is, and mask and neighbor are known to the pixel.
    if ((lines || what.shrink(WHOLE).size) && !hasClear(photo) && mayBeEven(photo, data, keep === undefined || keep === null ? null : maskOf(photo, keep).data)) { const beside = clearBeside(checkedPicture(photo), [what.cut('what goes')], keep === undefined || keep === null ? [] : [maskOf(photo, keep).cut('what stays')], !lines); if (beside) return beside; }
    if (!lines || stays === null && keep instanceof Mask) return covered();
    try { /* That way was tried with the mask itself, which says more than its outline. */ const made = clear(photo, lines, { keep: stays }, true); return made instanceof Promise ? made.catch(covered) : made; } catch { return covered(); }
  };
  /** On an even ground the ground's own light goes on, in here. Elsewhere the app fills it from what lies around. */
  const clear = (photo: Picture, what: unknown, { keep }: { keep?: unknown } = {}, isTried = false): Picture | Promise<Picture> => {
    if (what instanceof Mask) return clearMasked(photo, what, keep);
    const of = checkedPicture(photo), goes = marksOf(of, what, 'what goes'), stays = marksOf(of, keep ?? [], '`keep`'), left: number[][] = [];
    if (!goes.boxes.length && !goes.outlines.length && !goes.things.length) throw new Error('clear(photo, what): the list of what goes is empty. If that comes from a search, it found nothing: search in another way, or leave this step out.');
    const held = [...stays.boxes.map(([l, t, r, b]) => [l!, t!, r!, t!, r!, b!, l!, b!]), ...stays.outlines, ...stays.things as Picture[]];
    const lifted = offClear(of, goes.things as Picture[], held);
    let now = lifted.picture;
    for (const box of goes.boxes) { try { now = clearEven(now, box, [], held, clearBeside); } catch (error) { if (!(error as Error).message.includes(NO_WAY)) throw error; left.push(box); } }
    let outlines = goes.outlines;
    // Drawn, on an even ground: all of it in one go, for a shadow is often drawn by itself. Where the ground's own light does not do, the app tries.
    if (outlines.length) { try { now = clearDrawn(now, outlines, held, isTried ? undefined : clearBeside); outlines = []; } catch { /* The app says why, if it cannot either. */ } }
    const places = [...left, ...outlines];
    if (!places.length && !lifted.left.length) return now;
    // The app takes twelve at a time: many small ones go in turns, each on what the turn before it left.
    const keptBoxes = Promise.all(stays.boxes.map((box) => stayingIn(of, box)));
    const fill = async (from: number): Promise<Picture> => {
      const ref = refOf(now), { header, payload } = await ask({ tool: 'clear', words: 'clear', of: ref ?? { own: { width: now.width, height: now.height } }, box: null, see: listOf(stays.things, 'keep', MOST_KEEP), keep: from ? [] : listOf(lifted.left, 'keep', MOST_KEEP), places: places.slice(from, from + MOST_KEEP), keepPlaces: [...(await keptBoxes).map(({ place }) => place), ...stays.outlines] }, ref ? null : now.data);
      failed(header);
      if (typeof header.doubt === 'string') { isDoubted = true; tell(`${header.doubt} Next: \`imagine\` with \`at\` around that place, about 6 cents, or say in the answer that it is not clean.`); }
      now = known({ width: of.width, height: of.height, left: of.left || 0, top: of.top || 0, data: header.same === true ? now.data.slice() : payload }, typeof header.step === 'string' ? { step: header.step } : { standIn: true });
      // Where that changes something it is no longer the step the app knows, and goes by its own pixels from here on.
      return from + MOST_KEEP < places.length ? fill(from + MOST_KEEP) : staysLaid(of, now, await keptBoxes);
    };
    return awaited(fill(0), 'clear');
  };
  let isDoubted = false;
  /** With a word on what an eye still sees of the place: on the small picture nobody notices a faint patch. */
  const clearTelling = (photo: Picture, what: unknown, how?: { keep?: unknown }): Picture | Promise<Picture> => {
    isDoubted = false;
    // Where only a drawn picture helps, another try with a wider mark is no advice.
    const telling = (made: Picture): Picture => { if (!isDoubted && tell !== silent) for (const line of patchesTold(photo, made)) tell(`clear: ${line}. Look there at full size; marked once more in the photo as it was, wider and with its whole shadow, it comes out cleaner.`); return made; }, made = clear(photo, what, how);
    return made instanceof Promise ? awaited(made.then(telling), 'clear') : telling(made);
  };
  return { seen, clear: clearTelling, cutOut: (photo: Picture, words: string, box: unknown, how?: { rough?: boolean }) => awaited(cutOut(photo, words, box, how), 'cutOut'), imagine: (photo: Picture, words: string, how?: { at?: unknown; keep?: unknown; see?: unknown }) => awaited(imagine(photo, words, how), 'imagine') };
}
