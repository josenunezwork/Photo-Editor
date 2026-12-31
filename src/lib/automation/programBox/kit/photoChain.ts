/**
 * A wish in one line: `photo.find('the jar', [120, 80, 340, 300]).color('#2f6b46')` is a whole program. The photo is open already, places are
 * pixels of the small picture as they were seen, the steps run in their order when the program has ended, what came out is saved, and what each
 * step says becomes the sentence to the person. Every step is a command of the kit as a program calls it.
 *
 * A step changes nothing by itself: it gives a new line that is one step longer. So `photo` stays the photo, lines may stand in loops, and
 * `await line` gives its picture to the program's own code, which may go on with it as it does with `photo`.
 */
import { besideOne, Found } from './found';
import { edgeShare } from './inBox';
import { lineOf, plainName } from './keep';
import { keyAfter, keyOf, picturePrint, stateKey, type LineMemory } from './lineKept';
import { STEPS as TOLD, type Given, type GroundHow, type Line, type Names, type Parts, type PrintHow, type WriteHow } from './lineFront';
import { filledPart, flatOutline, hasClear, isPlace, laidOver, newName, pastedIn, sentence, sharedOut, shortly, type Many, type Outline, type Place, type Share, type Thing } from './linePieces';
import { Mask, maskOf } from './maskOf';
import { levelAngle } from './levelTurn';
import { colorChecked } from './lineChecks';
import { coloredBy, drawnBy, mix, type ColorRule } from './lineRules';
import { back, coverBy, HERE, isHere, placeBy, pointBy, shiftedBy, thenBy, turnedBy, type Way } from './lineWays';
import { isOutline } from './places';
import { inkBox, type Picture } from './pictures';
import { alongEdge } from './rimPath';
import { oneTone } from './standsBehind';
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
  readonly newFile: Call<{ add: (picture: Picture, how: { name: string }) => unknown; draw: () => Picture }>;
  /** What was found before the first question (askDesk/found.ts). */ readonly found?: readonly Found[]; /** The photo they stand in, where a logo lies beside it. */ readonly foundIn?: () => Promise<string | null>;
  /** At the desk (askDesk/desk.ts): what stays for the next program, and what stands in a box or at a spot. */
  readonly desk?: { readonly keep: (name: string, value: unknown, line?: string) => void; readonly kept: (name: string) => Promise<unknown>; readonly memory: LineMemory; readonly findAt: (photo: Picture, place: readonly number[], color: string | null) => Promise<Mask> };
  readonly fill: Call<Picture>; readonly stand: Call<Thing>; readonly shadow: Call<Picture>; readonly tallest: Call<number>; readonly cut: Call<Picture>; readonly resize: Call<Picture>;
}
/** What was found by its number, or a mask or a line of the program's own. */
type Ready = Found | Mask | Work | number;
type Stays = Ready | Place | string;
type On = Thing | Mask | readonly number[] | Outline;
/** The given photo by its size, and where its pixels lie now. */
interface From { readonly given: Picture; readonly way: Way }
/** All that a line knows. It goes along from step to step, and to the next program (lineKept.ts). */
export interface State extends From { /** It was worked out before, and its parts were not left. */ readonly isBack?: true; readonly photo: Picture; readonly parts: Parts; readonly wrong: readonly string[]; /** The words for it, once something was named. */ readonly called: string | null; /** Places are in the photo's own pixels. */ readonly on: On | null; /** The photo was changed since the thing was cut out of it. */ readonly isOld?: boolean; /** The place says for each pixel how much of the next steps it takes. */ readonly isShare?: boolean; /** Only what has one color, by `part`. */ readonly isColored?: boolean; /** What `without` took out of it: no second way brings that back. */ readonly off?: Mask | null; readonly soft: number; readonly said: readonly string[] }
interface Made { readonly photo: Picture; readonly parts: Parts; readonly wrong?: readonly string[] }
/** `hasWords`: words are written on it somewhere in the line, so a new ground of another size leaves them room above the thing. */
type Step = (state: State, line: { readonly hasWords: boolean }) => Promise<State> | State;
interface Note { /** What the step is made of: its name and all that it was given. A step without it is worked out each time. */ readonly made?: readonly unknown[]; readonly isChange?: true; readonly isWords?: true; /** It is only there to be taken up: `found[2]`. */ readonly isOffered?: true; readonly name?: string; readonly words?: string; /** A thing by its name, not cut out yet. */ readonly named?: readonly [what: string, place: Many<Place>] }
interface Source { readonly name: () => string; readonly open: () => Promise<Picture>; /** By what it is known again, where that is not its name. */ readonly key?: () => Promise<string | null>; /** Of a line that was kept: all that it knew. */ readonly state?: () => Promise<State>; /** What was kept, as it is: also a mask or a number. */ readonly plain?: () => Promise<unknown>; /** A picture that the program's own code made. */ readonly isMade?: true; /** What was found wrong in the line that made it. */ readonly wrong?: readonly string[] }
/** What the lines of one program have in common. `printed`: files that some line prints on a photo, a logo mostly. They are no photos of the wish. */
interface Shop { readonly kit: ChainCommands; /** What was worked out before. */ readonly memory: LineMemory | null; /** Hands a state to `keep`, with the key by which the next program finds it. */ readonly keeps: (state: State, key: string | null, keep: (picture: Picture, key: string) => void) => void; readonly all: Work[]; readonly printed: Set<string> }

const isReady = (value: unknown): value is Ready => value instanceof Found || value instanceof Mask || value instanceof Work || typeof value === 'number';
const isThing = (value: State['on']): value is Thing => value !== null && 'data' in value && !(value instanceof Mask);
const isCut = (value: State['on']): value is Thing | Mask => value !== null && 'data' in value;
/** Pictures and masks that lines gave to the program's own code, and how the given photo lies in them. */
const froms = new WeakMap<Picture | Mask, From>();
/** All that the line knew that made a picture. */
const states = new WeakMap<object, State>();
const isPicture = (value: unknown): value is Picture => typeof value === 'object' && value !== null && !(value instanceof Mask) && 'data' in value && 'width' in value && 'height' in value && (value as Picture).data.length === (value as Picture).width * (value as Picture).height * 4;
const begun = (photo: Picture, wrong: readonly string[] = []): State => ({ photo, given: photo, way: HERE, ...froms.get(photo), called: null, on: null, soft: 0, said: [], parts: {}, wrong });
const FILLS = 0.78, FILLS_BELOW_WORDS = 0.66, FOOT_BELOW_WORDS = 0.93, HOW_SOFT = 200, RIM = 3, ROOM = 60;
const call = <T>(command: Call<T>, ...given: unknown[]): T => (command as unknown as (...all: unknown[]) => T)(...given);

/** A plain color, a rule for each place, or a picture that is cut to the size. */
export type GroundOf = string | ColorRule | Picture | Work;
/** What the kit's own commands would do next, and what a line does. */
const KITS_WAYS = /(?:What it found is not lost|Go the free ways first|Its outline is paid for)/u, LINES_WAY = 'In a line: an outline of your own in place of the box, 8 to 60 points close round it, a corner each; a ring or a handle is the outer outline and then .without(the inner one); several pieces are a list of outlines.';
/** Nothing is built on a cut that did not come out right (unsure.ts); the line names its own ways on. */
function isSure(thing: Thing, called: string | null): void {
  if (thing.sure === undefined || isBuiltOn(thing)) return;
  const places = (thing.wrong ?? []).slice(0, 3).map(({ bottom, left, right, say, top }) => ` At [${[left, top, right, bottom].join(', ')}] of the photo's own pixels ${say}.`).join('');
  throw new Error(`“${called ?? 'the thing'}” did not come out right: only ${Math.round(thing.sure * 100).toString()} % of its rim lies on an edge of the photo, ${(SURE * 100).toString()} are needed.${places} Mend it in the line: .find(…).join(place) for what is missing, .without(place) for what does not belong to it, .rim(3) for a rim that is a little off; or give an outline of your own in place of the box, 8 to 60 points close round it.`);
}
const thinner = (picture: Picture, share: number): Picture => { const data = new Uint8ClampedArray(picture.data); for (let at = 3; at < data.length; at += 4) data[at] = data[at]! * share; return { ...picture, data }; };
export class Work implements Line<Work> {
  hasMore = false;
  /** The program's own code has it: it is not saved by itself any more. */
  private isTaken = false;
  private kept: Promise<State> | null = null;
  private known: Promise<string | null> | null = null;
  constructor(private readonly shop: Shop, readonly source: Source, private readonly before: Work | null = null, readonly step: Step | null = null, private readonly note: Note = {}) { shop.all.push(this); if (before) before.hasMore = true; }

  private next(step: Step | null, note: Note = {}): Work { return new Work(this.shop, this.source, this, step, note); }
  private makes(made: readonly unknown[], says: string | ((called: string) => string), work: (state: State) => Promise<Picture> | Picture, note: Note = {}): Work { return this.next(async (state) => ({ ...state, photo: await work(state), isOld: true, parts: {}, said: [...state.said, sentence(typeof says === 'string' ? says : says(state.called ?? 'it'))] }), { ...note, made, isChange: true }); }
  /** A change that is measured afterwards (lineChecks.ts). */
  private checked(made: readonly unknown[], says: string | ((called: string) => string), work: (state: State) => Promise<Made> | Made): Work {
    return this.next(async (state) => {
      const { parts, photo, wrong = [] } = await work(state);
      return { ...state, photo, parts, wrong: [...state.wrong, ...wrong], isOld: true, said: [...state.said, sentence(typeof says === 'string' ? says : says(state.called ?? 'it'))] };
    }, { made, isChange: true });
  }
  private inPhoto({ given, way }: From, place: Place, called: string): readonly number[] | Outline {
    if (!isPlace(place)) throw new Error(`${called} takes a place as you see it on the small picture: [left, top, right, bottom], an outline [[x, y], [x, y], [x, y]] or a circle {cx, cy, r}.`);
    const at = call(this.shop.kit.seen, given, flatOutline(place)) as readonly number[] | Outline;
    return isHere(way) ? at : placeBy(way, at);
  }
  /** By the model for a box, as it was drawn for an outline; several outlines are one thing. */
  private async thing(state: State, what: string, place: Many<Place>): Promise<Thing> {
    const { photo } = state, { cutOut, traced } = this.shop.kit, all = isPlace(place) || !Array.isArray(place) ? [place as Place] : (place as readonly Place[]);
    const one = async (single: Place): Promise<Thing> => {
      const at = this.inPhoto(state, single, `find('${what}', place)`);
      try { return isOutline(at) ? call(traced, photo, what, at) : await call(cutOut, photo, what, at); } catch (error) { throw isOutline(at) || !(error instanceof Error) ? error : new Error(`${error.message.split(KITS_WAYS)[0]!.trim()} ${LINES_WAY}`, { cause: error }); }
    };
    if (!all.length) throw new Error(`find('${what}', place) takes a place as you see it on the small picture, or a list of them.`);
    const things = await Promise.all(all.map(one));
    return things.length === 1 ? things[0]! : maskOf(photo, things).cut(what);
  }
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
      if (named) return cuts ? this.thing(state, ...named) : isPlace(named[1]) ? this.inPhoto(state, named[1], `find('${named[0]}', place)`) : (await this.masked(state, named[1])).cut('what stays');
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
  private shaped(made: readonly unknown[], change: (mask: Mask, state: State) => Promise<Mask> | Mask): Work { return this.next(async (state) => { if (!state.on) throw new Error('This step needs something to work on: found[2], or .find(…) before it.'); return { ...state, isOld: true, on: await change(maskOf(state.photo, state.on), state) }; }, { made }); }
  private async masked(state: State, given: Many<Ready | Place>): Promise<Mask> { const all = this.list<Ready | Place>(given); if (all.length !== 1) return maskOf(state.photo, await Promise.all(all.map((each) => this.masked(state, each)))); const [one] = all as [Ready | Place]; return isReady(one) ? this.ready(state, one) : maskOf(state.photo, this.inPhoto(state, one, 'a place')); }

  /** The thing that the next steps are for: by its words and a box, by its number, or a mask. An outline of one's own instead of a box is taken as it is. */
  find(what: string | Ready | readonly number[], place?: Many<Place> | string): Work {
    used(what);
    // At the desk a box or a spot is enough, with the color it has where that helps.
    if (Array.isArray(what)) return this.next(async (state) => { const { desk } = this.shop.kit, at = what as readonly number[]; if (!desk || ![2, 4].includes(at.length)) throw new Error("find('the jar with its lid', [left, top, right, bottom]) needs to know what is there, too."); return { ...state, soft: 0, isShare: false, isColored: false, off: null, called: null, isOld: true, on: await desk.findAt(state.photo, isHere(state.way) ? at : at.length === 2 ? pointBy(state.way, at) : placeBy(state.way, at) as number[], typeof place === 'string' ? place : null) }; }, { made: ['find at', what, place] });
    if (typeof what !== 'string') return this.next(async (state) => ({ ...state, soft: 0, isShare: false, isColored: false, off: null, called: null, isOld: true, on: await this.ready(state, what as Ready) }), { made: ['find', what] });
    return this.next(async (state) => ({ ...state, soft: 0, isShare: false, isColored: false, off: null, called: shortly(what), isOld: false, on: await this.thing(state, what, place as Many<Place>) }), { made: ['find', what, place], ...(this.before ? {} : { named: [what, place as Many<Place>] as const }) });
  }
  /** What has this color: in a place, else in what the line is for already, else everywhere. */
  part(color: string, place?: Place): Work {
    return this.next((state) => {
      const { photo } = state, where = place === undefined ? isCut(state.on) ? this.cutThing(state, 'part') : state.on : this.inPhoto(state, place, 'part');
      try { return { ...state, soft: 0, isShare: false, isColored: true, off: null, isOld: false, called: `what was ${color}`, on: call(this.shop.kit.partOf, photo, where, color) }; } catch (error) { throw isThing(where) ? error : new Error(`${(error as Error).message} In a line: .find('the shoe', [left, top, right, bottom]).part('${color}') looks only on that thing.`, { cause: error }); }
    }, { made: ['part', color, place] });
  }
  /** The next steps change nothing outside of this place; by a rule of one's own only so much as it says. */
  only(place: Many<Place | Ready> | Share, { soft = 0 }: { readonly soft?: number } = {}): Work { used(place); return this.next(async (state) => ({ ...state, soft, isColored: false, off: null, isShare: typeof place === 'function' || !isPlace(place), called: null, isOld: true, on: typeof place === 'function' ? sharedOut(state.photo, place) : isPlace(place) ? this.inPhoto(state, place, 'only') : await this.masked(state, place) }), { made: ['only', place, soft] }); }
  join(other: Many<Ready | Place>): Work { used(other); return this.shaped(['join', other], async (mask, state) => mask.join(await this.masked(state, other))); }
  /** On its own: all but that. */
  without(other: Many<Ready | Place>): Work { used(other); return this.next(async (state) => { const { on, photo } = state, off = await this.masked(state, other); return { ...state, isOld: true, off: state.off ? maskOf(photo, state.off).join(off) : off, on: maskOf(photo, on ?? [0, 0, photo.width, photo.height]).without(off) }; }, { made: ['without', other] }); }
  grow(px: number): Work { return this.shaped(['grow', px], (mask) => mask.grow(px)); }
  shrink(px: number): Work { return this.shaped(['shrink', px], (mask) => mask.shrink(px)); }
  /** Its rim laid anew along the edge in the photo, at most so many pixels off. */
  rim(px = RIM): Work { return this.shaped(['rim', px], (mask, { photo }) => new Mask(photo, alongEdge(photo, mask.data, photo, px, { left: 0, top: 0, right: photo.width, bottom: photo.height }, 1))); }

  /** `color`: one color, or a rule: `x` and `y` go from 0 to 1 over the thing. */
  color(color: string | ColorRule, how: { readonly keep?: Many<Stays>; readonly all?: boolean } = {}): Work {
    const { all = false, keep } = how, isRule = typeof color === 'function';
    used(keep);
    return this.checked(['color', color, keep, all], (called) => (isRule ? `${called} has its new colors now` : `${called} is ${color} now`), async (state) => {
      const { isColored = false, on, soft } = state, given = state.photo;
      if (!on) throw new Error("color needs to know of what: photo.find('the jar', [left, top, right, bottom]).color('#2f6b46'), or part or only.");
      if (isThing(on)) isSure(on, state.called);
      const stays = await this.stays(state, keep, 'color'), { cut, recolor } = this.shop.kit, things = (stays.keep ?? []).filter((one) => typeof one !== 'string'), kept = things.length ? maskOf(given, things) : null;
      const photo = all ? oneTone(given, (kept ? maskOf(given, on).without(kept) : maskOf(given, on)).data) : given;
      let made: Picture;
      const { isShare = false } = state, whole = on instanceof Mask ? (isShare ? new Mask(photo, on.data.map((value) => (value ? 255 : 0))) : maskOf(photo, on)).cut(state.called ?? 'the thing') : on;
      try {
        if (isRule) {
          const { box } = maskOf(photo, whole), room = { left: Math.max(0, box.left - ROOM), top: Math.max(0, box.top - ROOM), right: Math.min(photo.width, box.right + ROOM), bottom: Math.min(photo.height, box.bottom + ROOM) }, part = call(cut, photo, room), here = { left: box.left - room.left, top: box.top - room.top, right: box.right - room.left, bottom: box.bottom - room.top };
          made = pastedIn(photo, coloredBy(part, here, color, (one) => call(recolor, part, whole, one, stays)), room);
        } else made = call(recolor, photo, all && isThing(whole) ? maskOf(photo, whole).cut(whole.name) : whole, color, stays);
      } catch (error) {
        if (isCut(on)) throw error;
        throw new Error(`${(error as Error).message} In a line: .part('#2b2b2e', place).color('${String(color)}') for all that has this color there, or .find('the door', outline).color('${String(color)}').`, { cause: error });
      }
      const mask = maskOf(photo, on), parts = { mask };
      if (soft || isShare) return { photo: laidOver(given, made, this.cover(state)), parts };
      // Of a part of its color, of a bare box and of a rule nothing is known that could be held against it.
      if (isRule || !isCut(on) || isColored) return { photo: made, parts };
      const off = state.off?.width === given.width && state.off.height === given.height ? state.off : null, stay = off && kept ? kept.join(off) : off ?? kept;
      return { ...colorChecked(given, mask, { color, kept: stay, isNamed: this.list<Stays>(keep ?? []).every((one) => typeof one === 'string' || isReady(one)), hasColors: things.length < (stays.keep ?? []).length }, made, (from, thing) => call(recolor, from, thing, color, stays)), parts };
    });
  }
  light(by: number | { readonly white: Place }): Work {
    return this.makes(['light', by], typeof by === 'number' ? (by > 0 ? 'it is lighter now' : 'it is darker now') : 'the tint is gone', (state) => {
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
    }, { made: ['ground', what, how], isChange: true });
  }
  /** Large in the middle. A side where the photo ended it lies on that edge of the picture, or one would see the cut. */
  private stood(thing: Thing, { height, width }: { readonly width: number; readonly height: number }, hasWords: boolean, { at, fills: most }: GroundHow): Thing {
    const { kit } = this.shop, ends = (side: string): boolean => thing.cutOff?.includes(side) === true, shape = thing.width / thing.height, fills = most ?? (hasWords ? FILLS_BELOW_WORDS : FILLS);
    const tall = Math.round(ends('top') && ends('bottom') ? height : ends('left') && ends('right') ? width / shape : Math.min(fills * height, call(kit.tallest, thing), (most ?? FILLS) * width / shape)), wide = tall * shape;
    return call(kit.stand, thing, { centerX: Math.round(at ? at[0] * width : ends('left') ? wide / 2 : ends('right') ? width - wide / 2 : width / 2), foot: at ? Math.round(at[1] * height) : ends('bottom') ? height : ends('top') ? tall : Math.round(hasWords ? Math.max(tall, FOOT_BELOW_WORDS * height) : (height + tall) / 2), height: tall });
  }
  /** `where`: what goes, a place, a number, a mask, or a list of them; without one, what the line is for. */
  away(given?: Many<Place | Ready> | { readonly keep?: Many<Stays> }, how: { readonly keep?: Many<Stays> } = {}): Work {
    if (given && !Array.isArray(given) && !isPlace(given) && !isReady(given)) return this.away(undefined, given as typeof how);
    const where = given as Many<Place | Ready> | undefined;
    used(where, how.keep);
    const { keep } = how, places = where === undefined ? null : this.list<Place | Ready>(where);
    return this.checked(['away', where, keep], 'it is gone, and the ground goes on there', async (state) => {
      const { on, photo } = state, { clear } = this.shop.kit;
      const goes: On | readonly On[] | null = places ? await Promise.all(places.map((one) => (isReady(one) ? this.ready(state, one) : this.inPhoto(state, one, 'away(place)')))) : on;
      if (!goes) throw new Error('away needs to know what goes: photo.away([[x, y], [x, y], …]), an outline close around it and its shadow, or a list of places.');
      // What was found by its number is known to the pixel. What was found beside it stays, asked for or not.
      if (goes instanceof Mask || (places && (goes as readonly On[]).some((one) => one instanceof Mask))) {
        const all = (some: readonly unknown[]): Mask => some.map((one) => maskOf(photo, one)).reduce((sum, one) => sum.join(one)), mask = all(places ? goes as readonly On[] : [goes]), { found = [] } = this.shop.kit;
        const beside = found.length && isHere(state.way) && !this.source.isMade ? besideOne(mask, (await Promise.all(Array.from({ length: found.length }, (_, n) => found[n + 1]!.mask))).filter(({ height, width }) => width === photo.width && height === photo.height)) : [], stays = [...(await this.stays(state, keep)).keep ?? [], ...beside];
        return { photo: await call(clear, photo, mask, stays.length ? { keep: all(stays) } : {}), parts: { mask } };
      }
      return { photo: await call(clear, photo, goes, await this.stays(state, keep)), parts: { mask: maskOf(photo, goes) } };
    });
  }
  /** `logo`: a file, or a picture that the program's own code or a line made. */
  print(logo: string | Picture | Work, corners: Outline, how: PrintHow<Work> = {} as PrintHow<Work>): Work {
    used(logo, how.keep);
    if (typeof logo === 'string') this.shop.printed.add(logo);
    return this.checked(['print', logo, corners, how], 'it is printed on now', async (state) => ({ photo: call(this.shop.kit.printOn, state.photo, typeof logo === 'string' ? await call(this.shop.kit.readPicture, logo) : await logo, this.inPhoto(state, corners, 'print'), { ...how, ...await this.stays(state, how.keep, 'print') }), parts: {} }));
  }
  write(lines: string | readonly string[], how: WriteHow<Work> = {}): Work {
    used(how.keep);
    return this.makes(['write', lines, how], `“${[lines].flat(2).join(' ')}” is on it now`, async (state) => {
      const { on, photo } = state;
      // The thing the line is for stays free by itself, also where it stands now on a ground of another size.
      if (how.keep === undefined && !isCut(on)) throw new Error("write needs `keep`, what the words may not lie on, as you see it: photo.write('Sale', {keep: [left, top, right, bottom]}), a list of places, or [] when the photo is only ground.");
      return call(this.shop.kit.write, photo, lines, { ...how, ...(how.keep === undefined ? { keep: [on instanceof Mask ? on.cut('the thing') : on] } : await this.stays(state, how.keep)) });
    }, { isWords: true });
  }
  reword(place: Place, old: string, now: string): Work { return this.makes(['reword', place, old, now], now ? `“${old}” is “${now}” now` : `“${old}” is gone`, (state) => call(this.shop.kit.reword, state.photo, this.inPhoto(state, place, 'reword'), old, now)); }
  turn(degrees: number, { level = false }: { readonly level?: boolean } = {}): Work {
    return this.next((state) => {
      const { photo, said, way } = state, { kit } = this.shop, angle = level ? levelAngle(photo, degrees) : degrees, turned = call(kit.turn, photo, angle), part = hasClear(photo) ? null : filledPart(turned, photo), now = part ? call(kit.cut, turned, part) : turned;
      const own = turnedBy(angle, photo, turned), moved = part ? thenBy(own, shiftedBy(-part.left, -part.top)) : own;
      return { ...state, photo: { ...now, left: 0, top: 0 }, parts: {}, way: thenBy(way, moved), isOld: true, on: state.on && new Mask(now, coverBy(moved, maskOf(photo, state.on), now)), said: [...said, sentence(part ? 'it is turned, and its edges are trimmed so that no corner is empty' : 'it is turned')] };
    }, { made: ['turn', degrees, level], isChange: true });
  }
  /** Each pixel by a rule of one's own, as `change` has it; only where the line is. */
  change(rule: (r: number, g: number, b: number, a: number, x: number, y: number) => readonly number[]): Work { return this.makes(['change', rule], 'it is changed now', (state) => { const made = call(this.shop.kit.change, state.photo, rule); return state.on ? laidOver(state.photo, made, this.cover(state)) : made; }); }
  /** A step of one's own: it gets the picture as it is now and the mask of what the line is for, and gives back a picture. */
  own(work: (picture: Picture, mask: Mask) => Picture | Promise<Picture>): Work {
    return this.makes(['own', work], 'it is changed now', async (state) => {
      const made: unknown = await work(state.photo, maskOf(state.photo, state.on ?? [0, 0, state.photo.width, state.photo.height]));
      if (typeof made !== 'object' || made === null || !('data' in made) || !('width' in made) || made instanceof Mask) throw new Error('own((picture, mask) => …) has to give a picture back.');
      return made as Picture;
    });
  }

  save(name: string): Work { return this.next(null, { name }); }
  say(words: string): Work { return this.next(null, { words }); }
  /** Written by habit at the end of a line: it says the same. */
  answer({ say }: { readonly say?: string } = {}): Work { return say ? this.say(say) : this; }

  /** By what it is known again: its photo, and each step with all that it was given. Null when a rule of the program's own is among them. */
  madeOf(): Promise<string | null> {
    const { before, note: { made }, source, step } = this;
    this.known ??= before ? before.madeOf().then((key) => (step ? keyAfter(key, made) : key)) : source.key?.() ?? (source.isMade ? source.open().then(picturePrint) : Promise.resolve(keyOf(`photo ${source.name()}`)));
    return this.known;
  }
  /** Only what holds no picture of its own is remembered here, or many tries would fill the box; what was worked out once is left for the next program (lineKept.ts). */
  private now(isWanted = false): Promise<State> {
    if (this.kept) return this.kept;
    const { before, note: { isChange }, shop: { memory }, source, step } = this, made = (async (): Promise<State> => {
      const key = memory && isChange ? await this.madeOf() : null, there = key === null ? null : await memory!.get(key);
      if (there) return there;
      const was = before ? await before.now() : source.state ? await source.state() : begun(await source.open(), source.wrong), state = step ? await step(was, { hasWords: false }) : was;
      if (key !== null) memory!.leave(key, state);
      return state;
    })();
    if (isWanted || !isChange) this.kept = made;
    return made;
  }
  /** `await line`: the picture, for the program's own code. It may go on with it like with `photo`. Of what was kept: that itself, also a mask or a number. */
  then<A = Given<Work>, B = never>(done?: ((made: Given<Work>) => A | PromiseLike<A>) | null, failed?: ((why: unknown) => B | PromiseLike<B>) | null): Promise<A | B> {
    this.isTaken = true;
    const { before, source: { plain } } = this;
    return (plain && !before ? plain().then((one) => (isPicture(one) ? this.given() : one as Given<Work>)) : this.given()).then(done, failed);
  }
  catch<B>(failed: (why: unknown) => B | PromiseLike<B>): Promise<Given<Work> | B> { return this.then(null, failed); }
  /** One more line that goes on from here. */
  goOn(): Work { return this.next(null); }
  private given(): Promise<Given<Work>> { return this.now(true).then((state) => { const { given, photo, way, wrong } = state; froms.set(photo, { given, way }); states.set(photo, state); return withSteps(photo, new Work(this.shop, { name: this.source.name, open: () => Promise.resolve(photo), isMade: true, wrong }), wrong); }); }
  /** For a command that takes a picture or a thing: the thing, as long as nothing was changed, else the picture. */
  async handed(): Promise<unknown> {
    const { before, source: { plain } } = this, own = plain && !before ? await plain() : null;
    if (own !== null && !isPicture(own)) return own;
    const state = await this.now(true);
    return state.on && !this.path.some(({ note }) => note.isChange) && !plain ? this.cutThing(state, 'cut') : this;
  }
  /** It alone, for all other commands. */
  async cut(name?: string): Promise<Thing> { this.isTaken = true; const state = await this.now(), thing = this.cutThing(state, 'cut'); return name === undefined ? thing : maskOf(state.photo, state.on).cut(name); }
  /** Kept under a name, with all that it knows. */
  async leave(keep: (picture: Picture, key: string) => void): Promise<void> { this.isTaken = true; const state = await this.now(true); this.shop.keeps(state, await this.madeOf(), keep); }
  /** What the line is for, as a mask of the photo. */
  get mask(): Promise<Mask> { this.isTaken = true; return this.now().then(({ given, on, photo, way }) => { const mask = maskOf(photo, on ?? [0, 0, photo.width, photo.height]); froms.set(mask, { given, way }); return mask; }); }
  /** What the last step was made of: `ground`, `shadow` and `thing` of a new ground, the `mask` of what changed. */
  get parts(): Promise<Parts> { this.isTaken = true; const { before, step } = this; return this.now(true).then(async (state) => (state.isBack && before && step ? (await step(await before.now(), { hasWords: false })).parts : state.parts)); }
  /** How much of its rim lies on an edge of the photo, 0 to 1: below 0.55 it is a guess. */
  get sure(): Promise<number> { return this.mask.then((mask) => this.now().then(({ photo }) => edgeShare(photo, mask.data, mask.box))); }
  /** The photo itself with these steps on it, for a program that hands `photo` to the commands. */
  opened(): Promise<Picture> { return this.now().then(({ photo }) => withSteps(photo, this, [])); }

  private get path(): Work[] { return [...(this.before ? [...this.before.path, this] : [])]; }
  /** The key of the photo that it began with. */
  first(): Promise<string | null> { return this.before ? this.before.first() : this.madeOf(); }
  /** The line belongs to another one, or to the program's own code. */
  taken(): void { this.isTaken = true; }
  /** Runs all that no code of the program's own has taken. `isIdle`: `await` stands before lines whose picture nobody uses; `isReturned`: a line is handed back, which counts when nothing else was made. */
  static async end({ all, kit, memory, printed }: Shop, say: (sentence: string) => void, saveAs: string | null, { isIdle, isReturned }: { readonly isIdle: boolean; readonly isReturned: boolean }): Promise<void> {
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
        // What was worked out before is taken from there: the last state that is known, and on from it.
        const keys: (string | null)[] = [], its = new Map(steps.map(({ note, step }, n) => [n, step ? (note.made?.[0] === 'ground' ? [...note.made, line.hasWords] : note.made) : null]));
        for (const [n, made] of its) { const before = n ? keys[n - 1]! : await some[0]!.path[0]!.first(); keys.push(made === null ? before : await keyAfter(before, made)); }
        let from = steps.length, state: State | null = null;
        while (memory && !state && from > 0) { from -= 1; const key = steps[from]!.note.isChange ? keys[from]! : null; state = key === null ? null : await memory.get(key); if (state) from += 1; }
        if (!state) { from = 0; state = source.state ? await source.state() : begun(await source.open(), source.wrong); }
        for (const [n, { note, step }] of steps.entries()) if (step && n >= from) { state = await step(state, line); if (note.isChange && keys[n] !== null) memory?.leave(keys[n]!, state); }
        const { on, photo, said, wrong } = state, own = steps.map(({ note }) => note.words).filter(Boolean).at(-1), cutOff = isThing(on) ? on.cutOff ?? [] : [];
        if (!said.length && !source.isMade) throw new Error("This line looks for something and does nothing with it. Go on with .color('#2f6b46'), .ground('#f2f2f0'), .away(), .light(0.4) or another step.");
        if (wrong.length) throw new Error(`What this line made was measured, and it is not good enough to be saved: ${wrong.join(' ')}`);
        states.set(photo, state);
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
const STEPS = [...TOLD, 'answer'] as const;
function withSteps(picture: Picture, line: Work, wrong: readonly string[]): Given<Work> {
  Object.defineProperty(picture, 'wrong', { value: wrong, configurable: true });
  for (const step of STEPS) Object.defineProperty(picture, step, { value: (line[step] as (...given: unknown[]) => unknown).bind(line), configurable: true });
  return picture as Given<Work>;
}

/** A program that takes `photo` for the picture itself and has not read one under that name. */
const TAKES_PHOTO = new RegExp(`\\bphoto\\b(?!\\s*\\.\\s*(?:${[...STEPS, 'mask', 'sure', 'parts', 'wrong'].join('|')})\\b)`, 'u'), NAMES_PHOTO = /\b(?:const|let|var)\s+photo\b/u;
/** `await photo.light(0.4);` alone: whoever writes so means the line itself. */
const A_LINE = String.raw`(?:photo|open\([^()]*\)|photos\[\d+\]|found\[\d+\]|find)\s*[.(]`, IS_IDLE = new RegExp(String.raw`(?<![[(,=:?&|+.]\s*)(?<!\w[ \t]*)await\s+${A_LINE}`, 'u'), IS_RETURNED = new RegExp(String.raw`\breturn\s+(?:await\s+)?${A_LINE}`, 'u');
export interface Chains { /** At the desk: what stays, and how a find goes on as a line. */ readonly desk: { readonly keep: (name: string, value: unknown) => Promise<void> | undefined; readonly kept: (name: string) => Work; readonly lineFrom: (found: Found) => Work; readonly goesOn: (found: Found, step: readonly unknown[], says: string, work: () => Promise<Picture>) => Work }; /** What else this program is given: `photo` read already, where it hands it to a command. */ readonly before: (program: string) => Promise<{ readonly photo?: Picture }>; readonly names: Names<Work>; /** Runs what was written; what it did is told as one sentence for each photo. `hasSaved`: the program's own code saved something. */ readonly end: (hasSaved: () => boolean) => Promise<void> }
/** What is kept has to be read first: whoever takes a line for its picture hears that. */
const toWaitFor = (line: Work, called: string): Work => new Proxy(line, { get(target, name) { const own = Reflect.get(target, name, target) as unknown; if (own === undefined && typeof name === 'string' && !(name in target) && name !== 'toJSON') throw new Error(`Reading takes a moment: write “await ${called}”.`); return typeof own === 'function' ? (own as (...given: unknown[]) => unknown).bind(target) : own; } });
/** `saveAs`: the name of what came out when the line gives none, where it is not the photo's own with “-new”. */
export function photoChains(kit: ChainCommands, say: (sentence: string) => void, saveAs: string | null = null): Chains {
  const { desk } = kit, memory = desk?.memory ?? null, shop: Shop = { kit, all: [], printed: new Set(), memory, keeps: (state, key, keep) => { const own = key ?? stateKey(state); keep(state.photo, own); memory?.beside(own, state); } }, { photos } = kit.files, files = new Map<string, Promise<Picture>>();
  const read = (name: string): Promise<Picture> => { const known = files.get(name) ?? call(kit.readPicture, name); files.set(name, known); return known; };
  const begin = (name: () => string): Work => new Work(shop, { name, open: () => read(name()) });
  let numbered: string | null = null;
  const only = (): string => {
    const left = photos.length > 1 ? photos.filter((name) => !shop.printed.has(name)) : photos;
    if (left.length === 1) return left[0]!;
    if (numbered && left.includes(numbered)) return numbered;
    throw new Error(left.length ? `There are ${left.length.toString()} photos: open('${left[0]!}') is one of them, and photos are all.` : 'There is no photo here. Layered files open with await openFile(name).');
  };
  const photo = begin(only), { found } = kit;
  let isIdle = false, isReturned = false, tail: Promise<void> = Promise.resolve();
  /** Lines that were kept in this program, and what is still being worked out for it. */
  const lines = new Map<string, Work>(), leaving: Promise<void>[] = [];
  const keep = (name: string, value: unknown): Promise<void> | undefined => {
    const plain = plainName(name), line = value instanceof Work ? value : value instanceof Found ? lineFrom(value) : null, state = isPicture(value) ? states.get(value) : undefined, put = (picture: Picture, key: string): void => { desk!.keep(plain, picture, key); };
    const after = (work: () => Promise<void>): Promise<void> => { tail = tail.catch(() => undefined).then(work); tail.catch(() => undefined); leaving.push(tail); return tail; };
    if (!line) {
      lines.delete(plain);
      // Not waited for yet, `keep('a', recolor(photo, found[1], …))`: it is kept when it is there.
      if (value instanceof Promise) return after(async () => { const one = await (value as Promise<unknown>); const more = lines.has(plain) ? undefined : keep(plain, one); if (more) leaving.push(more); });
      if (state && state.photo.width === (value as Picture).width && state.photo.height === (value as Picture).height) shop.keeps({ ...state, photo: value as Picture }, null, put); else desk!.keep(name, value);
      return undefined;
    }
    line.taken(); lines.set(plain, line);
    return after(() => line.leave(put));
  };
  const kept = (name: string): Work => {
    const own = lines.get(plainName(name));
    if (own) return own.goOn();
    let value: Promise<unknown> | null = null;
    const plain = (): Promise<unknown> => { value ??= desk!.kept(name); return value; };
    const state = async (): Promise<State> => {
      const one = await plain();
      if (one instanceof Mask) return { ...begun((one as unknown as { photo: Picture }).photo), isOld: true, on: one };
      if (isPicture(one)) { const key = lineOf.get(one); return (key === undefined ? null : await memory!.get(key, one)) ?? begun(one); }
      const given = typeof one === 'object' && one !== null && 'data' in one && 'width' in one ? await read(only()) : null;
      if (!given) throw new Error(`“${name}” is kept as a value and is no picture that a step can go on from: await kept('${name}') gives it.`);
      return { ...begun(given), isOld: true, on: maskOf(given, one) };
    };
    const key = async (): Promise<string | null> => { const one = await plain(); return isPicture(one) ? lineOf.get(one) ?? picturePrint(one) : null; };
    return toWaitFor(new Work(shop, { name: only, isMade: true, open: async () => (await state()).photo, state, plain, key }), `kept('${name}')`);
  };
  const lineFrom = (found: Found): Work => { const of = found.made?.[0] === 'find' ? found.made[1] : null; return new Work(shop, { name: typeof of === 'string' ? () => of : only, open: () => found.mask.then((mask) => (mask as unknown as { photo: Picture }).photo), ...(typeof of === 'object' && of !== null ? { isMade: true as const } : {}) }).find(found); };
  /** The first step of a find is its own; behind another change it is the line's. */
  const goesOn: Chains['desk']['goesOn'] = (found, [name, ...given], says, work) => {
    const line = lineFrom(found), usual = name === 'color' ? line.color(given[0] as string, { keep: given[1] as Many<Stays> }) : name === 'away' ? line.away({ keep: given[0] as Many<Stays> }) : line.ground(given[0] as string, given[1] as GroundHow);
    shop.all.splice(shop.all.indexOf(usual), 1); line.hasMore = false;
    const made = new Work(shop, line.source, line, async (state, all) => { if (state.said.length) return usual.step!(state, all); const mask = maskOf(state.photo, state.on), photo = await work(); return { ...state, photo, isOld: true, parts: { mask }, said: [sentence(says)] }; }, { made: ['found', name, ...given], isChange: true });
    made.taken();
    return made;
  };
  return {
    desk: { keep, kept, lineFrom, goesOn },
    names: {
      photo, mix, photos: photos.map((name) => begin(() => name)), find: (what: string | Ready, place?: Many<Place>) => photo.find(what, place),
      open: (one) => (typeof one === 'string' ? begin(() => one) : new Work(shop, { name: only, open: () => Promise.resolve(one), isMade: true })),
      ...(found && !saveAs ? { found: new Proxy([] as Work[], { get: (own, key) => (typeof key === 'string' && /^\d+$/u.test(key) ? new Work(shop, { name: only, open: () => read(only()) }, photo, async (state) => ({ ...state, on: maskOf(state.photo, await found[Number(key)]!.mask), isOld: true }), { isOffered: true }) : key === 'length' ? found.length : Reflect.get(own, key) as unknown) }) } : {}),
    },
    before: async (program) => { isIdle = IS_IDLE.test(program); isReturned = IS_RETURNED.test(program); numbered = await kit.foundIn?.() ?? null; if (!TAKES_PHOTO.test(program) || NAMES_PHOTO.test(program)) return {}; try { return { photo: await photo.opened() }; } catch { return {}; } },
    end: async (hasSaved) => { for (let n = 0; n < leaving.length; n += 1) await leaving[n]; return Work.end(shop, say, saveAs, { isIdle: isIdle && !(desk && hasSaved()), isReturned: isReturned && !hasSaved() }); },
  };
}
