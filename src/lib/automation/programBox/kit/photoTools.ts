/**
 * The commands that work outside of the box: `cutOut`, `imagine`, and `clear` where the ground is not even. A program asks, the app does it and remembers it
 * (askRoad/passes.ts). In a first pass the app may answer with a stand-in; a program cannot tell, and need not.
 */
import { clear as clearEven, clearDrawn, NO_WAY } from './clear';
import { laidIn, Mask, type WrongPlace } from './maskOf';
import { checkedPicture, type Box, type Picture } from './pictures';
import { rememberKept } from './standing';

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
export interface CutThing extends Picture { readonly name: string; readonly foot: number; readonly cutOff: readonly string[] }

/** The longest side of a photo as its writer sees it. */
export const SEEN_EDGE = 640;
const MOST_WORDS = 1500, MOST_SEE = 4, MOST_KEEP = 12;

const handed = new WeakMap<object, { readonly ref: PictureRef; readonly print: number }>();
/** Quick, and only to see whether a program wrote into the pixels it was handed. */
function printOf({ data }: Picture): number {
  const all = new Uint32Array(data.buffer, data.byteOffset, data.byteLength >> 2);
  let print = 0x811c9dc5;
  for (const value of all) print = Math.imul(print ^ value, 0x01000193) ^ (print >>> 15);
  return print >>> 0;
}
/** Remembers what a picture is, so that it goes back by its name and not by its pixels. */
export function known<T extends Picture>(picture: T, ref: PictureRef): T { handed.set(picture, { ref, print: printOf(picture) }); return picture; }
const refOf = (picture: Picture): PictureRef | null => { const one = handed.get(picture); return one && one.print === printOf(picture) ? one.ref : null; };

/** The file it still is, when nobody wrote into it. */
export const fileOf = (picture: Picture): string | null => { const ref = refOf(picture); return ref && 'file' in ref ? ref.file : null; };
/** The step it still is, when nobody wrote into it. */
export const stepOf = (picture: Picture): string | null => { const ref = refOf(picture); return ref && 'step' in ref ? ref.step : null; };

const numbers = (values: unknown, count: number): values is number[] => Array.isArray(values) && values.length === count && values.every((one) => typeof one === 'number' && Number.isFinite(one));
function boxFrom(value: unknown, called: string): Box {
  const [left, top, right, bottom] = numbers(value, 4) ? value : typeof value === 'object' && value !== null ? ['left', 'top', 'right', 'bottom'].map((name) => (value as Record<string, unknown>)[name]) : [];
  if (![left, top, right, bottom].every((one) => typeof one === 'number' && Number.isFinite(one)) || (right as number) <= (left as number) || (bottom as number) <= (top as number)) throw new Error(`${called} needs a place: seen(photo, [left, top, right, bottom]), read off the small picture.`);
  return { left: left as number, top: top as number, right: right as number, bottom: bottom as number };
}
function wordsFrom(value: unknown, called: string): string {
  if (typeof value !== 'string' || value.trim().length < 3) throw new Error(`${called} needs words that say what it is about.`);
  if (value.length > MOST_WORDS) throw new Error(`${called} takes at most ${MOST_WORDS.toString()} letters.`);
  return value.trim();
}

/** In all recorded programs places on the small picture reached at most 8 % past its edge, and real pixels at least 19 %. */
const PAST = 1.12;
const isOutline = (value: unknown): value is number[][] => Array.isArray(value) && value.length >= 3 && value.every((one) => numbers(one, 2));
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
  const { height, width } = checkedPicture(photo), by = Math.max(1, Math.max(width, height) / SEEN_EDGE);
  // What lies far outside of the small picture can only be real pixels already. A little past its edge is where a thing goes on that the photo cut off.
  const isReal = at.some((one, n) => one > (n % 2 ? height : width) / by * PAST);
  return at.map((one, n) => Math.round(Math.min(n % 2 ? height : width, Math.max(0, one * (isReal ? 1 : by)))));
}

/** `awaited` tells who forgot to wait. */
export function photoTools(ask: AskTool, awaited: <T>(work: Promise<T>, call: string) => Promise<T>): Record<string, unknown> {
  const failed = ({ refused }: ToolGiven['header']): void => { if (typeof refused === 'string') throw new Error(refused); };
  async function cutOut(photo: Picture, words: string, box: unknown, how: { rough: true }): Promise<Mask>;
  async function cutOut(photo: Picture, words: string, box: unknown, how?: { rough?: boolean }): Promise<CutThing | Mask>;
  async function cutOut(photo: Picture, words: string, box: unknown, { rough = false }: { rough?: boolean } = {}): Promise<CutThing | Mask> {
    const of = checkedPicture(photo), ref = refOf(of), said = wordsFrom(words, 'cutOut(photo, words, box)');
    const { header, payload } = await ask({ tool: 'cutOut', words: said, of: ref ?? { own: { width: of.width, height: of.height } }, box: boxFrom(box, 'cutOut(photo, words, box)'), see: [], keep: [], ...(rough ? { rough } : {}) }, ref ? null : of.data);
    failed(header);
    const { cutOff = [], foot, height, left, step, top, width } = header as { cutOff?: string[]; foot: number; height: number; left: number; step?: string; top: number; width: number };
    if (rough) return new Mask(of, laidIn(of, (p) => payload[p * 4 + 3]!, { left, top, width, height }), (header.wrong as WrongPlace[] | undefined) ?? []);
    return known({ width, height, left: left + (of.left || 0), top: top + (of.top || 0), data: payload, name: said.slice(0, 60), foot: foot + (of.top || 0), cutOff }, step === undefined ? { standIn: true } : { step });
  }
  const listOf = (value: unknown, called: string, most: number): PictureRef[] => {
    const all = value === undefined ? [] : Array.isArray(value) ? value as Picture[] : [value as Picture];
    if (all.length > most) throw new Error(`\`${called}\` holds at most ${most.toString()}.`);
    return all.map((one) => { const ref = refOf(checkedPicture(one)); if (!ref || (called === 'keep' && 'file' in ref)) throw new Error(called === 'keep' ? '`keep` and `clear` take what cutOut gave, as it gave it: not moved into another picture, resized or recolored.' : '`see` takes given photos and what cutOut or imagine gave, as they are.'); return ref; });
  };
  const imagine = async (photo: Picture, words: string, { at, keep, see }: { at?: unknown; keep?: unknown; see?: unknown } = {}): Promise<Picture> => {
    const of = checkedPicture(photo), ref = refOf(of);
    const { header, payload } = await ask({ tool: 'imagine', words: wordsFrom(words, 'imagine(photo, words)'), of: ref ?? { own: { width: of.width, height: of.height } }, box: at === undefined || at === null ? null : boxFrom(at, '`at`'), see: listOf(see, 'see', MOST_SEE), keep: listOf(keep, 'keep', MOST_KEEP) }, ref ? null : of.data);
    failed(header);
    // A drawing that is not made yet stands as the picture it is of.
    const data = header.same === true ? of.data.slice() : payload;
    const made = { width: of.width, height: of.height, left: of.left || 0, top: of.top || 0, data };
    return known(rememberKept(of, made, keep === undefined ? [] : [keep].flat() as CutThing[]), typeof header.step === 'string' ? { step: header.step } : { standIn: true });
  };
  /** Boxes, outlines and cut things, one of them or a list. */
  const marksOf = (value: unknown, called: string): { readonly boxes: number[][]; readonly outlines: number[][]; readonly things: unknown[] } => {
    const all = numbers(value, 4) || isOutline(value) || !Array.isArray(value) ? [value] : value as unknown[], boxes = all.filter((one): one is number[] => numbers(one, 4)), outlines = all.filter(isOutline).map((one) => one.flat()), things = all.filter((one) => typeof one === 'object' && one !== null && 'data' in one);
    if (!all.length || all.length > MOST_KEEP || boxes.length + outlines.length + things.length < all.length) throw new Error(`clear(photo, what, {keep}): ${called} is a box, seen(photo, [left, top, right, bottom]), an outline, seen(photo, [[x, y], [x, y], [x, y]]), what cutOut gave of this photo, or a list of at most ${MOST_KEEP.toString()} of these.`);
    return { boxes, outlines, things };
  };
  /** On an even ground the ground's own light goes on, in here. Elsewhere the app fills it from what lies around. */
  const clear = (photo: Picture, what: unknown, { keep }: { keep?: unknown } = {}): Picture | Promise<Picture> => {
    const of = checkedPicture(photo), goes = marksOf(what, 'what goes'), stays = keep === undefined || keep === null ? { boxes: [], outlines: [], things: [] } : marksOf(keep, '`keep`'), left: number[][] = [];
    let now = of;
    for (const box of goes.boxes) { try { now = clearEven(now, box); } catch (error) { if (!(error as Error).message.includes(NO_WAY)) throw error; left.push(box); } }
    let outlines = goes.outlines;
    // Drawn, on an even ground: all of it in one go, for a shadow is often drawn by itself. Where the ground's own light does not do, the app tries.
    if (outlines.length && !stays.things.length) { try { now = clearDrawn(now, outlines, [...stays.boxes.map(([l, t, r, b]) => [l!, t!, r!, t!, r!, b!, l!, b!]), ...stays.outlines]); outlines = []; } catch { /* The app says why, if it cannot either. */ } }
    const places = [...left, ...outlines];
    if (!places.length && !goes.things.length) return now;
    const ref = refOf(now), filled = ask({ tool: 'clear', words: 'clear', of: ref ?? { own: { width: now.width, height: now.height } }, box: null, see: listOf(stays.things, 'keep', MOST_KEEP), keep: listOf(goes.things, 'keep', MOST_KEEP), places, keepPlaces: [...stays.boxes, ...stays.outlines] }, ref ? null : now.data);
    return awaited(filled.then(({ header, payload }): Picture => {
      failed(header);
      return known({ width: of.width, height: of.height, left: of.left || 0, top: of.top || 0, data: header.same === true ? now.data.slice() : payload }, typeof header.step === 'string' ? { step: header.step } : { standIn: true });
    }), 'clear');
  };
  return { seen, clear, cutOut: (photo: Picture, words: string, box: unknown, how?: { rough?: boolean }) => awaited(cutOut(photo, words, box, how), 'cutOut'), imagine: (photo: Picture, words: string, how?: { at?: unknown; keep?: unknown; see?: unknown }) => awaited(imagine(photo, words, how), 'imagine') };
}
