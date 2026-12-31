/**
 * A wish in one line: `photo.find('the jar', [120, 80, 340, 300]).color('#2f6b46')` is a whole program. The photo is open already, places are
 * pixels of the small picture as they were seen, the steps run in their order when the program has ended, what came out is saved, and what each
 * step says becomes the sentence to the person. Every step is a command of the kit as a program calls it.
 *
 * A step changes nothing by itself: it gives a new line that is one step longer. So `photo` stays the photo, lines may stand in loops, and
 * `await line` gives its picture to the program's own code, which may go on with it as it does with `photo`.
 */
import { Found } from './found';
import type { FinishOf } from './finish';
import type { FlatHow } from './flat';
import { edgeShare } from './inBox';
import type { LikeOptions, Likeness } from './like';
import { filledPart, flatOutline, hasClear, isPlace, laidOver, newName, pastedIn, sentence, sharedOut, shortly, type Many, type Outline, type Place, type Share, type Thing } from './linePieces';
import { Mask, maskOf } from './maskOf';
import { levelAngle } from './levelTurn';
import { colorChecked } from './lineChecks';
import { coloredBy, drawnBy, mix, type ColorRule } from './lineRules';
import { back, coverBy, HERE, isHere, placeBy, shiftedBy, thenBy, turnedBy, type Way } from './lineWays';
import { isOutline } from './places';
import { inkBox, type Picture } from './pictures';
import { alongEdge } from './rimPath';
import { isBuiltOn, SURE } from './unsure';

export type { Circle, Place } from './linePieces';
type Call<T> = (...given: never[]) => T;
/** The commands that a line calls, by the names a program has for them. */
export interface ChainCommands {
  readonly files: { readonly photos: readonly string[] };
  readonly readPicture: Call<Promise<Picture>>; readonly savePicture: Call<void>;
  readonly seen: Call<Place>; readonly cutOut: Call<Promise<Thing>>; readonly traced: Call<Thing>; readonly partOf: Call<Thing>;
  readonly recolor: Call<Picture>; readonly fixLight: Call<Picture>; readonly newGround: Call<Picture>; readonly clear: Call<Picture | Promise<Picture>>;
  readonly printOn: Call<Picture>; readonly write: Call<Picture>; readonly reword: Call<Picture>; readonly turn: Call<Picture>; readonly change: Call<Picture>;
  readonly like: Call<Picture & Likeness>; readonly flat: Call<Promise<Picture>>;
  readonly newFile: Call<{ add: (picture: Picture, how: { name: string }) => unknown; draw: () => Picture }>;
  /** What was found before the first question (askDesk/found.ts). */ readonly found?: readonly Found[];
  readonly fill: Call<Picture>; readonly stand: Call<Thing>; readonly shadow: Call<Picture>; readonly tallest: Call<number>; readonly cut: Call<Picture>; readonly resize: Call<Picture>;
}
/** What was found by its number, or a mask or a line of the program's own. */
type Ready = Found | Mask | Work | number;
type Stays = Ready | Place | string;
type On = Thing | Mask | readonly number[] | Outline;
/** What a step was made of, or how sure it is: for code that goes on with a part of it. */
export type Parts = Readonly<Record<string, Picture | Mask>>;
/** The given photo by its size, and where its pixels lie now. */
interface From { readonly given: Picture; readonly way: Way }
interface State extends From { readonly photo: Picture; readonly parts: Parts; readonly wrong: readonly string[]; /** The words for it, once something was named. */ readonly called: string | null; /** Places are in the photo's own pixels. */ readonly on: On | null; /** The photo was changed since the thing was cut out of it. */ readonly isOld?: boolean; /** The place says for each pixel how much of the next steps it takes. */ readonly isShare?: boolean; /** Only what has one color, by `part`. */ readonly isColored?: boolean; readonly soft: number; readonly said: readonly string[] }
interface Made { readonly photo: Picture; readonly parts: Parts; readonly wrong?: readonly string[] }
/** `hasWords`: words are written on it somewhere in the line, so a new ground of another size leaves them room above the thing. */
type Step = (state: State, line: { readonly hasWords: boolean }) => Promise<State> | State;
interface Note { readonly isChange?: true; readonly isWords?: true; /** It is only there to be taken up: `found[2]`. */ readonly isOffered?: true; readonly name?: string; readonly words?: string; /** A thing by its name, not cut out yet. */ readonly named?: readonly [what: string, place: Place] }
interface Source { readonly name: () => string; readonly open: () => Promise<Picture>; /** A picture that the program's own code made. */ readonly isMade?: true; /** What was found wrong in the line that made it. */ readonly wrong?: readonly string[] }
/** What the lines of one program have in common. `printed`: files that some line prints on a photo, a logo mostly. They are no photos of the wish. */
interface Shop { readonly kit: ChainCommands; readonly all: Work[]; readonly printed: Set<string> }

const isReady = (value: unknown): value is Ready => value instanceof Found || value instanceof Mask || value instanceof Work || typeof value === 'number';
const isThing = (value: State['on']): value is Thing => value !== null && 'data' in value && !(value instanceof Mask);
const isCut = (value: State['on']): value is Thing | Mask => value !== null && 'data' in value;
/** Pictures and masks that lines gave to the program's own code, and how the given photo lies in them. */
const froms = new WeakMap<Picture | Mask, From>();
const begun = (photo: Picture, wrong: readonly string[] = []): State => ({ photo, given: photo, way: HERE, ...froms.get(photo), called: null, on: null, soft: 0, said: [], parts: {}, wrong });
const FILLS = 0.78, FILLS_BELOW_WORDS = 0.66, FOOT_BELOW_WORDS = 0.93, HOW_SOFT = 200, SOFT_RIM = 2, RIM = 3, ROOM = 60;
/** The name of the picture in `flat`, and what followed in `like` as a person says it. */
const LIES_FLAT = '\u0000flat', TAKES = { light: 'light', color: 'tint', ground: 'ground', shadow: 'shadow' } as const, FINISHES = { matte: 'matte', satin: 'satin', gloss: 'glossy' } as const;
const call = <T>(command: Call<T>, ...given: unknown[]): T => (command as unknown as (...all: unknown[]) => T)(...given);

export interface GroundHow {
  readonly width?: number; readonly height?: number;
  /** Where the shadow falls; false for none. */
  readonly on?: 'floor' | 'wall' | false;
  /** How strong the shadow is, 1 as it is by itself; or a picture of one's own. */
  readonly shadow?: number | false | Picture;
  /** How much of the picture's height or width the thing fills at most, and where the middle of its foot stands: shares from 0 to 1. */
  readonly fills?: number; readonly at?: readonly [number, number];
}
/** A plain color, a rule for each place, or a picture that is cut to the size. */
export type GroundOf = string | ColorRule | Picture | Work;
/** Nothing is built on a cut that did not come out right (unsure.ts); the line names its own ways on. */
function isSure(thing: Thing, called: string | null): void {
  if (thing.sure === undefined || isBuiltOn(thing)) return;
  const places = (thing.wrong ?? []).slice(0, 3).map(({ bottom, left, right, say, top }) => ` At [${[left, top, right, bottom].join(', ')}] of the photo's own pixels ${say}.`).join('');
  throw new Error(`“${called ?? 'the thing'}” did not come out right: only ${Math.round(thing.sure * 100).toString()} % of its rim lies on an edge of the photo, ${(SURE * 100).toString()} are needed.${places} Mend it in the line: .find(…).join(place) for what is missing, .without(place) for what does not belong to it, .rim(3) for a rim that is a little off; or give an outline of your own in place of the box, 8 to 60 points close round it.`);
}
const thinner = (picture: Picture, share: number): Picture => { const data = new Uint8ClampedArray(picture.data); for (let at = 3; at < data.length; at += 4) data[at] = data[at]! * share; return { ...picture, data }; };
export class Work implements PromiseLike<Picture> {
  private hasMore = false;
  /** The program's own code has it: it is not saved by itself any more. */
  private isTaken = false;
  private kept: Promise<State> | null = null;
  constructor(private readonly shop: Shop, private readonly source: Source, private readonly before: Work | null = null, private readonly step: Step | null = null, private readonly note: Note = {}) { shop.all.push(this); if (before) before.hasMore = true; }

  private next(step: Step | null, note: Note = {}): Work { return new Work(this.shop, this.source, this, step, note); }
  private makes(says: string | ((called: string) => string), work: (state: State) => Promise<Picture> | Picture, note: Note = {}): Work { return this.next(async (state) => ({ ...state, photo: await work(state), isOld: true, parts: {}, said: [...state.said, sentence(typeof says === 'string' ? says : says(state.called ?? 'it'))] }), { ...note, isChange: true }); }
  /** A change that is measured afterwards (lineChecks.ts). */
  private checked(says: string | ((called: string) => string), work: (state: State) => Promise<Made> | Made): Work {
    return this.next(async (state) => {
      const { parts, photo, wrong = [] } = await work(state);
      return { ...state, photo, parts, wrong: [...state.wrong, ...wrong], isOld: true, said: [...state.said, sentence(typeof says === 'string' ? says : says(state.called ?? 'it'))] };
    }, { isChange: true });
  }
  private inPhoto({ given, way }: From, place: Place, called: string): readonly number[] | Outline {
    if (!isPlace(place)) throw new Error(`${called} takes a place as you see it on the small picture: [left, top, right, bottom], an outline [[x, y], [x, y], [x, y]] or a circle {cx, cy, r}.`);
    const at = call(this.shop.kit.seen, given, flatOutline(place)) as readonly number[] | Outline;
    return isHere(way) ? at : placeBy(way, at);
  }
  /** By the model for a box, as it was drawn for an outline. */
  private thing(state: State, what: string, place: Place): Promise<Thing> | Thing { const { photo } = state, at = this.inPhoto(state, place, `find('${what}', place)`), { cutOut, traced } = this.shop.kit; return isOutline(at) ? call(traced, photo, what, at) : call(cutOut, photo, what, at); }
  /** What is there already, as a mask of the photo as it is now. */
  private async ready({ given, photo, way }: State, one: Ready): Promise<Mask> {
    const { found } = this.shop.kit;
    if (typeof one === 'number' && !found?.length) throw new Error(`Nothing is numbered here, so ${one.toString()} names nothing: find('the jar with its lid', [left, top, right, bottom]) does.`);
    const mask = one instanceof Mask ? one : await (typeof one === 'number' ? found![one]! : one).mask, from = froms.get(mask), isOwn = mask.width === photo.width && mask.height === photo.height;
    // Made in this very picture, or known to lie in the given photo, or both are one.
    const its = from ? thenBy(back(from.way), way) : isOwn && (one instanceof Mask || isHere(way)) ? HERE : way;
    if (!(from ? from.given.width === given.width && from.given.height === given.height : isOwn || (mask.width === given.width && mask.height === given.height))) throw new Error(`This mask is ${mask.width.toString()} × ${mask.height.toString()} and no part of this picture, which is ${photo.width.toString()} × ${photo.height.toString()}.`);
    return isHere(its) && isOwn ? maskOf(photo, mask) : new Mask(photo, coverBy(its, mask, photo));
  }
  /** `[2, 4]` are two numbers and no place. */
  private list<T>(given: T | readonly T[]): readonly T[] { const many = this.shop.kit.found?.length ?? 0, all = given as readonly unknown[]; return Array.isArray(given) && (!isPlace(given) || (!isOutline(given) && many > 0 && all.every((one) => Number.isInteger(one) && (one as number) > 0 && (one as number) <= many))) ? given as readonly T[] : [given as T]; }
  /** What stays, as the commands take it: colors by their names, places in the photo's pixels, or with `cuts` things cut out. */
  private async stays(state: State, keep: Many<Stays> | undefined, cuts?: 'color' | 'print'): Promise<{ keep?: unknown[] }> {
    const { photo } = state;
    if (keep === undefined) return {};
    return { keep: await Promise.all(this.list<Stays>(keep).map(async (one) => {
      if (typeof one === 'string') return one;
      const named = one instanceof Work ? one.note.named : undefined;
      if (named) return cuts ? this.thing(state, ...named) : this.inPhoto(state, named[1], `find('${named[0]}', place)`);
      if (isReady(one)) return (await this.ready(state, one)).cut('what stays');
      const place = this.inPhoto(state, one, '`keep`');
      if (cuts === 'color' && !isOutline(place)) throw new Error(`keep: that box holds some of what changes, too, and it would stay as it was around the thing. Name what stays: {keep: find('the label', [${(one as readonly number[]).join(', ')}])}, or give its outline, close round it.`);
      return cuts ? maskOf(photo, place).cut('what stays') : place;
    })) };
  }
  /** As it is now: a color it was given since goes along. */
  private cutThing({ called, isOld, on, photo }: State, step: string): Thing { if (isThing(on)) isSure(on, called); if (isCut(on)) return isThing(on) && !isOld ? on : maskOf(photo, on).cut(called ?? 'the thing'); throw new Error(`${step} needs a thing: photo.find('the jar with its lid', [left, top, right, bottom]).${step}(…).`); }
  private cover({ on, photo, soft }: State): Uint8Array { const mask = maskOf(photo, on ?? [0, 0, photo.width, photo.height]); return (soft ? mask.soften(Math.min(HOW_SOFT, soft * Math.max(1, photo.width / 640))) : mask).data; }
  /** What the line is for, made larger, smaller or finer. */
  private shaped(change: (mask: Mask, state: State) => Promise<Mask> | Mask): Work { return this.next(async (state) => { if (!state.on) throw new Error('This step needs something to work on: found[2], or .find(…) before it.'); return { ...state, isOld: true, on: await change(maskOf(state.photo, state.on), state) }; }); }
  private async masked(state: State, one: Ready | Place): Promise<Mask> { return isReady(one) ? this.ready(state, one) : maskOf(state.photo, this.inPhoto(state, one, 'a place')); }

  /** The thing that the next steps are for: by its words and a box, by its number, or a mask. An outline of one's own instead of a box is taken as it is. */
  find(what: string | Ready, place?: Place): Work {
    used(what);
    if (typeof what !== 'string') return this.next(async (state) => ({ ...state, soft: 0, isShare: false, isColored: false, called: null, isOld: true, on: await this.ready(state, what) }));
    return this.next(async (state) => ({ ...state, soft: 0, isShare: false, isColored: false, called: shortly(what), isOld: false, on: await this.thing(state, what, place!) }), this.before ? {} : { named: [what, place!] });
  }
  /** What has this color: in a place, else in what the line is for already, else everywhere. */
  part(color: string, place?: Place): Work {
    return this.next((state) => {
      const { photo } = state, where = place === undefined ? isCut(state.on) ? this.cutThing(state, 'part') : state.on : this.inPhoto(state, place, 'part');
      try { return { ...state, soft: 0, isShare: false, isColored: true, isOld: false, called: `what was ${color}`, on: call(this.shop.kit.partOf, photo, where, color) }; } catch (error) { throw isThing(where) ? error : new Error(`${(error as Error).message} In a line: .find('the shoe', [left, top, right, bottom]).part('${color}') looks only on that thing.`, { cause: error }); }
    });
  }
  /** The next steps change nothing outside of this place; by a rule of one's own only so much as it says. */
  only(place: Place | Ready | Share, { soft = 0 }: { readonly soft?: number } = {}): Work { used(place); return this.next(async (state) => ({ ...state, soft, isColored: false, isShare: typeof place === 'function' || isReady(place), called: null, isOld: true, on: typeof place === 'function' ? sharedOut(state.photo, place) : isReady(place) ? await this.ready(state, place) : this.inPhoto(state, place, 'only') })); }
  join(other: Ready | Place): Work { used(other); return this.shaped(async (mask, state) => mask.join(await this.masked(state, other))); }
  /** On its own: all but that. */
  without(other: Ready | Place): Work { used(other); return this.next(async (state) => { const { on, photo } = state; return { ...state, isOld: true, on: maskOf(photo, on ?? [0, 0, photo.width, photo.height]).without(await this.masked(state, other)) }; }); }
  grow(px: number): Work { return this.shaped((mask) => mask.grow(px)); }
  shrink(px: number): Work { return this.shaped((mask) => mask.shrink(px)); }
  /** Its rim laid anew along the edge in the photo, at most so many pixels off. */
  rim(px = RIM): Work { return this.shaped((mask, { photo }) => new Mask(photo, alongEdge(photo, mask.data, photo, px, { left: 0, top: 0, right: photo.width, bottom: photo.height }, 1))); }

  /** `color`: one color, or a rule: `x` and `y` go from 0 to 1 over the thing. `finish`: the surface it has then. */
  color(color: string | ColorRule, how: { readonly keep?: Many<Stays>; readonly finish?: FinishOf } = {}): Work {
    const { finish, keep } = how, isRule = typeof color === 'function', surface = typeof finish === 'string' ? `, ${FINISHES[finish]}` : finish ? ', with another surface' : '';
    used(keep);
    return this.checked((called) => `${called} ${isRule ? 'has its new colors' : `is ${color}`} now${surface}`, async (state) => {
      const { isColored = false, on, photo, soft } = state;
      if (!on) throw new Error("color needs to know of what: photo.find('the jar', [left, top, right, bottom]).color('#2f6b46'), or part or only.");
      if (isThing(on)) isSure(on, state.called);
      const stays = { ...await this.stays(state, keep, 'color'), ...(finish === undefined ? {} : { finish }) }, { cut, recolor } = this.shop.kit;
      let made: Picture;
      const { isShare = false } = state, whole = on instanceof Mask ? (isShare ? new Mask(photo, on.data.map((value) => (value ? 255 : 0))) : maskOf(photo, on)).cut(state.called ?? 'the thing') : on;
      try {
        if (isRule) {
          const { box } = maskOf(photo, whole), room = { left: Math.max(0, box.left - ROOM), top: Math.max(0, box.top - ROOM), right: Math.min(photo.width, box.right + ROOM), bottom: Math.min(photo.height, box.bottom + ROOM) }, part = call(cut, photo, room), here = { left: box.left - room.left, top: box.top - room.top, right: box.right - room.left, bottom: box.bottom - room.top };
          made = pastedIn(photo, coloredBy(part, here, color, (one) => call(recolor, part, whole, one, stays)), room);
        } else made = call(recolor, photo, whole, color, stays);
      } catch (error) {
        if (isCut(on)) throw error;
        throw new Error(`${(error as Error).message} In a line: .part('#2b2b2e', place).color('${String(color)}') for all that has this color there, or .find('the door', outline).color('${String(color)}').`, { cause: error });
      }
      const mask = maskOf(photo, on), parts = { mask };
      if (soft || isShare) return { photo: laidOver(photo, made, this.cover(state)), parts };
      // Of a part of its color, of a bare box and of a rule nothing is known that could be held against it.
      if (isRule || !isCut(on) || isColored) return { photo: made, parts };
      const things = (stays.keep ?? []).filter((one) => typeof one !== 'string');
      return { ...colorChecked(photo, mask, { color, kept: things.length ? maskOf(photo, things) : null, isNamed: this.list<Stays>(keep ?? []).every((one) => typeof one === 'string' || isReady(one)), hasColors: things.length < (stays.keep ?? []).length }, made, (from, thing) => call(recolor, from, thing, color, stays)), parts };
    });
  }
  light(by: number | { readonly white: Place }): Work {
    return this.makes(typeof by === 'number' ? (by > 0 ? 'it is lighter now' : 'it is darker now') : 'the tint is gone', (state) => {
      const { kit } = this.shop, { on, photo } = state, how = typeof by === 'number' ? { by } : { white: this.inPhoto(state, by.white, 'light({white: place})') };
      if (!on) return call(kit.fixLight, photo, how);
      if (typeof by !== 'number') return laidOver(photo, call(kit.fixLight, photo, how), this.cover(state));
      // Of the place alone, or the light of all the rest would decide how much.
      const { box } = maskOf(photo, on), part = call(kit.fixLight, call(kit.cut, photo, box), how);
      return laidOver(photo, pastedIn(photo, part, box), this.cover(state));
    });
  }
  /** On a new ground, in its place and size; with `width` and `height` in the middle of a picture of that size. */
  ground(what: GroundOf, how: GroundHow = {}): Work {
    used(what);
    const { at: stands, fills, height, on, shadow: shade, width } = how;
    return this.next(async (state, { hasWords }) => {
      const { called, photo, said, way } = state, { kit } = this.shop, thing = this.cutThing(state, 'ground'), isClear = what === 'transparent', now = [...said, sentence(isClear ? `${called ?? 'it'} has no ground any more` : typeof what === 'string' ? `${called ?? 'it'} is on a plain ground now, ${what}` : `${called ?? 'it'} is on a new ground now`)];
      const isSet = width !== undefined || height !== undefined || fills !== undefined || stands !== undefined, size = { width: width ?? height ?? photo.width, height: height ?? width ?? photo.height }, at = isSet ? this.stood(thing, size, hasWords, how) : thing;
      // What the photo ends at the bottom has its foot outside: it lies there, with a soft edge of shade all around.
      const hasNoFoot = thing.cutOff?.includes('bottom') === true && on !== 'wall', under = shade === false || on === false ? false : hasNoFoot ? isSet && on === undefined && 'wall' : on ?? 'floor', layers: Record<string, Picture> = {};
      if (!isClear) layers.ground = typeof what === 'string' ? call(kit.fill, size.width, size.height, what) : typeof what === 'function' ? drawnBy(size.width, size.height, what) : call(kit.resize, await what, { ...size, fit: 'cover' });
      if (typeof shade === 'object') layers.shadow = shade; else if (!isClear && under) { const drawn = call(kit.shadow, at, { on: under }); layers.shadow = typeof shade === 'number' ? thinner(drawn, Math.min(1, Math.max(0, shade))) : drawn; }
      layers.thing = at;
      const doc = call(kit.newFile, size);
      for (const [name, layer] of Object.entries(layers)) doc.add(layer, { name });
      const ink = inkBox(thing)!, scale = at === thing ? 1 : at.width / (ink.right - ink.left);
      return { ...state, said: now, on: at, isOld: false, isShare: false, photo: doc.draw(), parts: layers, way: at === thing ? way : thenBy(way, shiftedBy(at.left - ink.left * scale, at.top - ink.top * scale, scale)) };
    }, { isChange: true });
  }
  /** Large in the middle. A side where the photo ended it lies on that edge of the picture, or one would see the cut. */
  private stood(thing: Thing, { height, width }: { readonly width: number; readonly height: number }, hasWords: boolean, { at, fills: most }: GroundHow): Thing {
    const { kit } = this.shop, ends = (side: string): boolean => thing.cutOff?.includes(side) === true, shape = thing.width / thing.height, fills = most ?? (hasWords ? FILLS_BELOW_WORDS : FILLS);
    const tall = Math.round(ends('top') && ends('bottom') ? height : ends('left') && ends('right') ? width / shape : Math.min(fills * height, call(kit.tallest, thing), (most ?? FILLS) * width / shape)), wide = tall * shape;
    return call(kit.stand, thing, { centerX: Math.round(at ? at[0] * width : ends('left') ? wide / 2 : ends('right') ? width - wide / 2 : width / 2), foot: at ? Math.round(at[1] * height) : ends('bottom') ? height : ends('top') ? tall : Math.round(hasWords ? Math.max(tall, FOOT_BELOW_WORDS * height) : (height + tall) / 2), height: tall });
  }
  /** `where`: what goes, a place, a number, a mask, or a list of them; without one, what the line is for. */
  away(where?: Many<Place | Ready>, how: { readonly keep?: Many<Stays> } = {}): Work {
    if (where && !Array.isArray(where) && !isPlace(where) && !isReady(where)) return this.away(undefined, where as typeof how);
    used(where, how.keep);
    const { keep } = how, places = where === undefined ? null : this.list<Place | Ready>(where);
    return this.checked('it is gone, and the ground goes on there', async (state) => {
      const { on, photo } = state, { clear } = this.shop.kit;
      const goes: On | readonly On[] | null = places ? await Promise.all(places.map((one) => (isReady(one) ? this.ready(state, one) : this.inPhoto(state, one, 'away(place)')))) : on;
      if (!goes) throw new Error('away needs to know what goes: photo.away([[x, y], [x, y], …]), an outline close around it and its shadow, or a list of places.');
      // What was found by its number is known to the pixel; it takes its soft rim along.
      if (goes instanceof Mask || (places && (goes as readonly On[]).some((one) => one instanceof Mask))) { const all = (some: readonly unknown[]): Mask => some.map((one) => maskOf(photo, one)).reduce((sum, one) => sum.join(one)), { keep: stays } = await this.stays(state, keep), mask = all(places ? goes as readonly On[] : [goes]).grow(SOFT_RIM); return { photo: await call(clear, photo, mask, stays?.length ? { keep: all(stays) } : {}), parts: { mask } }; }
      return { photo: await call(clear, photo, goes, await this.stays(state, keep)), parts: { mask: maskOf(photo, goes) } };
    });
  }
  /** `logo`: a file, or a picture that the program's own code or a line made. */
  print(logo: string | Picture | Work, corners: Outline, how: { readonly keep?: Many<Stays>; readonly [name: string]: unknown } = {}): Work {
    used(logo, how.keep);
    if (typeof logo === 'string') this.shop.printed.add(logo);
    return this.checked('it is printed on now', async (state) => ({ photo: call(this.shop.kit.printOn, state.photo, typeof logo === 'string' ? await call(this.shop.kit.readPicture, logo) : await logo, this.inPhoto(state, corners, 'print'), { ...how, ...await this.stays(state, how.keep, 'print') }), parts: {} }));
  }
  write(lines: unknown, how: { readonly keep?: Many<Stays>; readonly [name: string]: unknown } = {}): Work {
    used(how.keep);
    return this.makes(`“${[lines].flat(2).join(' ')}” is on it now`, async (state) => {
      const { on, photo } = state;
      // The thing the line is for stays free by itself, also where it stands now on a ground of another size.
      if (how.keep === undefined && !isCut(on)) throw new Error("write needs `keep`, what the words may not lie on, as you see it: photo.write('Sale', {keep: [left, top, right, bottom]}), a list of places, or [] when the photo is only ground.");
      return call(this.shop.kit.write, photo, lines, { ...how, ...(how.keep === undefined ? { keep: [on instanceof Mask ? on.cut('the thing') : on] } : await this.stays(state, how.keep)) });
    }, { isWords: true });
  }
  reword(place: Place, old: string, now: string): Work { return this.makes(now ? `“${old}” is “${now}” now` : `“${old}” is gone`, (state) => call(this.shop.kit.reword, state.photo, this.inPhoto(state, place, 'reword'), old, now)); }
  turn(degrees: number, { level = false }: { readonly level?: boolean } = {}): Work {
    return this.next((state) => {
      const { photo, said, way } = state, { kit } = this.shop, angle = level ? levelAngle(photo, degrees) : degrees, turned = call(kit.turn, photo, angle), part = hasClear(photo) ? null : filledPart(turned, photo), now = part ? call(kit.cut, turned, part) : turned;
      const own = turnedBy(angle, photo, turned), moved = part ? thenBy(own, shiftedBy(-part.left, -part.top)) : own;
      return { ...state, photo: { ...now, left: 0, top: 0 }, parts: {}, way: thenBy(way, moved), isOld: true, on: state.on && new Mask(now, coverBy(moved, maskOf(photo, state.on), now)), said: [...said, sentence(part ? 'it is turned, and its edges are trimmed so that no corner is empty' : 'it is turned')] };
    }, { isChange: true });
  }
  /** The light, the tint and, after `find`, the ground of another photo; the thing keeps its colors. That other photo leads and stays as it is. */
  like(other: string | Picture | Work, how: LikeOptions = {}): Work {
    used(other);
    if (typeof other === 'string') this.shop.printed.add(other);
    return this.next(async (state) => {
      const { isShare = false, on, photo, said } = state, { kit } = this.shop, name = typeof other === 'string' ? other : 'the other photo', lead = typeof other === 'string' ? await call(kit.readPicture, other) : await other;
      const isNamed = isCut(on) && !isShare, made = isNamed ? call(kit.like, photo, this.cutThing(state, 'like'), lead, how) : call(kit.like, photo, lead, how), took = made.took.map((one) => TAKES[one]);
      return { ...state, photo: on && !isNamed ? laidOver(photo, made, this.cover(state)) : made, isOld: true, parts: made.parts, said: [...said, sentence(took.length ? `it has the ${took.length > 1 ? `${took.slice(0, -1).join(', ')} and ${took.at(-1)!}` : took[0]!} of ${name} now` : `it had the light of ${name} already`), ...made.wrong.map(sentence)] };
    }, { isChange: true });
  }
  /** The place laid flat and in even light, for steps or code of one's own: `(p) => p.reword(place, 'old', 'new')`. Places in it are still those of the photo as it was seen. What came out goes back into the photo. */
  flat(place: Place | Ready, work: (front: Picture & Work, at: (place: Place) => unknown) => unknown, how: Omit<FlatHow, 'keep'> & { readonly keep?: Many<Stays> } = {}): Work {
    used(place, how.keep);
    if (typeof work !== 'function') throw new Error("flat needs what to do there: photo.flat(corners, (p) => p.color('#2f6b46')). In code of your own: const f = await flat(await photo, corners), then f.picture, f.at(place) and f.back(edited).");
    return this.next(async (state) => {
      const { photo } = state, where = isReady(place) ? await this.ready(state, place) : this.inPhoto(state, place, 'flat'), told: string[] = [], wrong: string[] = [];
      const made = await call(this.shop.kit.flat, photo, where, async (front: Picture, to: (place: unknown) => unknown) => {
        const at = (one: Place): unknown => to(this.inPhoto(state, one, 'a step in flat')), { kit } = this.shop, shop: Shop = { ...this.shop, all: [], kit: { ...kit, seen: ((_: Picture, one: Place) => at(one)) as Call<Place> } }, own = new Work(shop, { name: () => LIES_FLAT, open: () => Promise.resolve({ ...front }), isMade: true });
        // A line is a promise as well: waited for, it would be a mere picture and what it says would be lost.
        const given = work(await own.opened() as Picture & Work, at), waited = given instanceof Work ? given : await given, ends = shop.all.filter((one) => one.before && !one.hasMore && !one.isTaken), did = waited ?? (ends.length === 1 ? ends[0] : undefined), end = did instanceof Work ? await did.now() : null;
        told.push(...(end?.said ?? ['It is changed there.']));
        wrong.push(...(end ?? did as { readonly wrong?: readonly string[] } | undefined)?.wrong ?? []);
        return end?.photo ?? did;
      }, { ...how, ...await this.stays(state, how.keep, 'print') });
      return { ...state, photo: made, isOld: true, parts: {}, said: [...state.said, ...told], wrong: [...state.wrong, ...wrong] };
    }, { isChange: true });
  }
  /** Each pixel by a rule of one's own, as `change` has it; only where the line is. */
  change(rule: (r: number, g: number, b: number, a: number, x: number, y: number) => readonly number[]): Work { return this.makes('it is changed now', (state) => { const made = call(this.shop.kit.change, state.photo, rule); return state.on ? laidOver(state.photo, made, this.cover(state)) : made; }); }
  /** A step of one's own: it gets the picture as it is now and the mask of what the line is for, and gives back a picture. */
  own(work: (picture: Picture, mask: Mask) => Picture | Promise<Picture>): Work {
    return this.makes('it is changed now', async (state) => {
      const made: unknown = await work(state.photo, maskOf(state.photo, state.on ?? [0, 0, state.photo.width, state.photo.height]));
      if (typeof made !== 'object' || made === null || !('data' in made) || !('width' in made) || made instanceof Mask) throw new Error('own((picture, mask) => …) has to give a picture back.');
      return made as Picture;
    });
  }

  save(name: string): Work { return this.next(null, { name }); }
  say(words: string): Work { return this.next(null, { words }); }

  /** Only what holds no picture of its own is remembered, or many tries would fill the box. */
  private now(isWanted = false): Promise<State> {
    if (this.kept) return this.kept;
    const { before, source, step } = this, made = (async (): Promise<State> => { const state = before ? await before.now() : begun(await source.open(), source.wrong); return step ? step(state, { hasWords: false }) : state; })();
    if (isWanted || !this.note.isChange) this.kept = made;
    return made;
  }
  /** `await line`: the picture, for the program's own code. It may go on with it like with `photo`. */
  then<A = Picture, B = never>(done?: ((made: Picture) => A | PromiseLike<A>) | null, failed?: ((why: unknown) => B | PromiseLike<B>) | null): Promise<A | B> {
    this.isTaken = true;
    return this.now(true).then(({ given, photo, way, wrong }) => { froms.set(photo, { given, way }); return withSteps(photo, new Work(this.shop, { name: this.source.name, open: () => Promise.resolve(photo), isMade: true, wrong }), wrong); }).then(done, failed);
  }
  /** What the line is for, as a mask of the photo. */
  get mask(): Promise<Mask> { this.isTaken = true; return this.now().then(({ given, on, photo, way }) => { const mask = maskOf(photo, on ?? [0, 0, photo.width, photo.height]); froms.set(mask, { given, way }); return mask; }); }
  /** What the last step was made of: `ground`, `shadow` and `thing` of a new ground, the `mask` of what changed. */
  get parts(): Promise<Parts> { this.isTaken = true; return this.now(true).then(({ parts }) => parts); }
  /** How much of its rim lies on an edge of the photo, 0 to 1: below 0.55 it is a guess. */
  get sure(): Promise<number> { return this.mask.then((mask) => this.now().then(({ photo }) => edgeShare(photo, mask.data, mask.box))); }
  /** The photo itself with these steps on it, for a program that hands `photo` to the commands. */
  opened(): Promise<Picture> { return this.now().then(({ photo }) => withSteps(photo, this, [])); }

  private get path(): Work[] { return [...(this.before ? [...this.before.path, this] : [])]; }
  /** The line belongs to another one, or to the program's own code. */
  taken(): void { this.isTaken = true; }
  /** Runs all that no code of the program's own has taken. `isIdle`: `await` stands before lines whose picture nobody uses; `isReturned`: a line is handed back, which counts when nothing else was made. */
  static async end({ all, kit, printed }: Shop, say: (sentence: string) => void, saveAs: string | null, { isIdle, isReturned }: { readonly isIdle: boolean; readonly isReturned: boolean }): Promise<void> {
    const inOrder = (some: readonly Work[]): Work[] => [...new Set(some.flatMap((one) => one.path))].sort((a, b) => all.indexOf(a) - all.indexOf(b)), makes = (one: Work): boolean => one.path.some(({ note }) => note.isChange);
    const ends = all.filter((one) => one.before && !one.hasMore && !one.note.isOffered), free = ends.filter((one) => !one.isTaken || (isIdle && makes(one))), last = free.length || !isReturned ? free : ends.filter(makes), photos = new Map<unknown, Work[]>();
    for (const one of last) { const { source } = one, of = source.isMade ? source : source.name(); photos.set(of, [...photos.get(of) ?? [], one]); }
    let results = 0;
    for (const [of, lines] of photos) {
      if (typeof of === 'string' && printed.has(of)) continue;
      const nameOf = (one: Work): string | undefined => one.path.map(({ note }) => note.name).filter(Boolean).at(-1), names = new Set(lines.flatMap((one) => nameOf(one) ?? []));
      // Several lines for one photo are several changes of it, unless each is saved under a name of its own: then what stands before them is in all of them.
      const each = names.size > 1 ? [...names].map((name): readonly [string, readonly Work[]] => { const own = lines.filter((one) => nameOf(one) === name), first = all.indexOf(own[0]!); return [name, [...lines.filter((one) => !nameOf(one) && all.indexOf(one) < first), ...own]]; }) : [[[...names][0] ?? null, lines] as const];
      for (const [name, some] of each) {
        const steps = inOrder(some), [{ source }] = some as [Work], line = { hasWords: steps.some(({ note }) => note.isWords) };
        let state: State = begun(await source.open(), source.wrong);
        for (const { step } of steps) if (step) state = await step(state, line);
        const { on, photo, said, wrong } = state, own = steps.map(({ note }) => note.words).filter(Boolean).at(-1), cutOff = isThing(on) ? on.cutOff ?? [] : [];
        if (!said.length && !source.isMade) throw new Error("This line looks for something and does nothing with it. Go on with .color('#2f6b46'), .ground('#f2f2f0'), .away(), .light(0.4) or another step.");
        if (wrong.length) throw new Error(`What this line made was measured, and it is not good enough to be saved: ${wrong.join(' ')}`);
        call(kit.savePicture, photo, name ?? (saveAs ? `${saveAs}${results ? ` ${(results + 1).toString()}` : ''}` : newName(source.name(), hasClear(photo))));
        results += 1;
        const words = own ?? [...said, ...(cutOff.length ? [`The photo cuts it off at the ${cutOff.join(' and the ')}, so it stays at that edge.`] : [])].join(' ');
        if (words) say(words);
      }
    }
  }
}
/** Said when a line is written into another one: it is no change of its own then. */
function used(...given: readonly unknown[]): void { for (const one of given.flat()) if (one instanceof Work) one.taken(); }
/** What a picture from `await` can do like `photo`. */
const STEPS = ['find', 'part', 'only', 'join', 'without', 'grow', 'shrink', 'rim', 'color', 'light', 'ground', 'away', 'print', 'write', 'reword', 'like', 'flat', 'turn', 'change', 'own', 'save', 'say'] as const;
function withSteps(picture: Picture, line: Work, wrong: readonly string[]): Picture {
  Object.defineProperty(picture, 'wrong', { value: wrong, configurable: true });
  for (const step of STEPS) Object.defineProperty(picture, step, { value: (line[step] as (...given: unknown[]) => unknown).bind(line), configurable: true });
  return picture;
}

/** A program that takes `photo` for the picture itself and has not read one under that name. */
const TAKES_PHOTO = new RegExp(`\\bphoto\\b(?!\\s*\\.\\s*(?:${[...STEPS, 'mask', 'sure', 'parts', 'wrong'].join('|')})\\b)`, 'u'), NAMES_PHOTO = /\b(?:const|let|var)\s+photo\b/u;
/** `await photo.light(0.4);` alone: whoever writes so means the line itself. */
const A_LINE = String.raw`(?:photo|open\([^()]*\)|photos\[\d+\]|found\[\d+\]|find)\s*[.(]`, IS_IDLE = new RegExp(String.raw`(?<![[(,=:?&|+.]\s*)(?<!\w[ \t]*)await\s+${A_LINE}`, 'u'), IS_RETURNED = new RegExp(String.raw`\breturn\s+(?:await\s+)?${A_LINE}`, 'u');
export interface Chains { /** What else this program is given: `photo` read already, where it hands it to a command. */ readonly before: (program: string) => Promise<{ readonly photo?: Picture }>; readonly names: Readonly<Record<string, unknown>> & { readonly photo: Work; readonly photos: readonly Work[]; readonly open: (name: string | Picture) => Work; readonly find: (what: string | Ready, place?: Place) => Work }; /** Runs what was written; what it did is told as one sentence for each photo. `hasSaved`: the program's own code saved something. */ readonly end: (hasSaved: () => boolean) => Promise<void> }
/** `saveAs`: the name of what came out when the line gives none, where it is not the photo's own with “-new”. */
export function photoChains(kit: ChainCommands, say: (sentence: string) => void, saveAs: string | null = null): Chains {
  const shop: Shop = { kit, all: [], printed: new Set() }, { photos } = kit.files, files = new Map<string, Promise<Picture>>();
  const read = (name: string): Promise<Picture> => { const known = files.get(name) ?? call(kit.readPicture, name); files.set(name, known); return known; };
  const begin = (name: () => string): Work => new Work(shop, { name, open: () => read(name()) });
  const only = (): string => {
    const left = photos.length > 1 ? photos.filter((name) => !shop.printed.has(name)) : photos;
    if (left.length === 1) return left[0]!;
    throw new Error(left.length ? `There are ${left.length.toString()} photos: open('${left[0]!}') is one of them, and photos are all.` : 'There is no photo here. Layered files open with await openFile(name).');
  };
  const photo = begin(only), { found } = kit;
  let isIdle = false, isReturned = false;
  return {
    names: {
      photo, mix, photos: photos.map((name) => begin(() => name)), find: (what, place) => photo.find(what, place),
      open: (one) => (typeof one === 'string' ? begin(() => one) : new Work(shop, { name: only, open: () => Promise.resolve(one), isMade: true })),
      ...(found && !saveAs ? { found: new Proxy([] as Work[], { get: (own, key) => (typeof key === 'string' && /^\d+$/u.test(key) ? new Work(shop, { name: only, open: () => read(only()) }, photo, async (state) => ({ ...state, on: maskOf(state.photo, await found[Number(key)]!.mask), isOld: true }), { isOffered: true }) : key === 'length' ? found.length : Reflect.get(own, key) as unknown) }) } : {}),
    },
    before: async (program) => { isIdle = IS_IDLE.test(program); isReturned = IS_RETURNED.test(program); if (!TAKES_PHOTO.test(program) || NAMES_PHOTO.test(program)) return {}; try { return { photo: await photo.opened() }; } catch { return {}; } },
    end: (hasSaved) => Work.end(shop, say, saveAs, { isIdle, isReturned: isReturned && !hasSaved() }),
  };
}
