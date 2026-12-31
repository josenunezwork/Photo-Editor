/**
 * A wish in one line: `photo.find('the jar', [120, 80, 340, 300]).color('#2f6b46')` is a whole program. The photo is open already, places are
 * pixels of the small picture as they were seen, the steps run in their order when the program has ended, what came out is saved, and what each
 * step says becomes the sentence to the person. Every step is a command of the kit as a program calls it.
 *
 * A step changes nothing by itself: it gives a new line that is one step longer. So `photo` stays the photo, lines may stand in loops, and
 * `await line` gives its picture to the program's own code, which may go on with it as it does with `photo`.
 */
import { carriedOver, nameOfShape, type Fitted, type Shape } from './fit';
import { Found } from './found';
import { edgeShare } from './inBox';
import { filledPart, flatOutline, hasClear, isPlace, laidOver, newName, sentence, sharedOut, shortly, type Many, type Outline, type Place, type Share, type Thing } from './linePieces';
import { Mask, maskOf } from './maskOf';
import { isOutline } from './places';
import type { Picture } from './pictures';
import type { StandSetOptions } from './standSet';
import type { Group, TogetherOptions } from './together';
import type { Told } from './told';
import { alongEdge } from './rimPath';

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
  /** What was found before the first question (askDesk/found.ts). */ readonly found?: readonly Found[];
  readonly fill: Call<Picture>; readonly stand: Call<Thing>; readonly shadow: Call<Picture>; readonly tallest: Call<number>; readonly cut: Call<Picture>;
  readonly fit: Call<Fitted>; readonly together: Call<Group>;
}
/** What was found by its number, or a mask or a line of the program's own. */
type Ready = Found | Mask | Work | number;
type Stays = Ready | Place | string;
type On = Thing | Mask | readonly number[] | Outline;
interface State { readonly photo: Picture; /** Several formats of it, each with what its name ends on. */ readonly formats?: readonly { readonly photo: Picture; readonly name: string }[]; /** Why it is not saved by itself; the program's own code may go on with it. */ readonly doubt?: string; /** The words for it, once something was named. */ readonly called: string | null; /** Places are in the photo's own pixels. */ readonly on: On | null; /** The photo was changed since the thing was cut out of it. */ readonly isOld?: boolean; /** The place says for each pixel how much of the next steps it takes. */ readonly isShare?: boolean; readonly soft: number; readonly said: readonly string[] }
/** `hasWords`: words are written on it somewhere in the line, so a new ground of another size leaves them room above the thing. */
type Step = (state: State, line: { readonly hasWords: boolean }) => Promise<State> | State;
interface Note { readonly isChange?: true; readonly isWords?: true; /** It is only there to be taken up: `found[2]`. */ readonly isOffered?: true; readonly name?: string; readonly words?: string; /** A thing by its name, not cut out yet. */ readonly named?: readonly [what: string, place: Place] }
interface Source { readonly name: () => string; readonly open: () => Promise<Picture>; /** A picture that the program's own code made. */ readonly isMade?: true }
/** What the lines of one program have in common. `printed`: files that some line prints on a photo, a logo mostly. They are no photos of the wish. */
interface Shop { readonly kit: ChainCommands; readonly all: Work[]; readonly printed: Set<string> }

const isReady = (value: unknown): value is Ready => value instanceof Found || value instanceof Mask || value instanceof Work || typeof value === 'number';
const isThing = (value: State['on']): value is Thing => value !== null && 'data' in value && !(value instanceof Mask);
const isCut = (value: State['on']): value is Thing | Mask => value !== null && 'data' in value;
const FILLS = 0.78, FILLS_BELOW_WORDS = 0.66, FOOT_BELOW_WORDS = 0.93, HOW_SOFT = 200, SOFT_RIM = 2, RIM = 3;
const call = <T>(command: Call<T>, ...given: unknown[]): T => (command as unknown as (...all: unknown[]) => T)(...given);

export interface GroundHow { readonly on?: 'floor' | 'wall' | false; readonly width?: number; readonly height?: number }
export class Work implements PromiseLike<Picture> {
  private hasMore = false;
  /** The program's own code has it: it is not saved by itself any more. */
  private isTaken = false;
  private kept: Promise<State> | null = null;
  constructor(private readonly shop: Shop, private readonly source: Source, private readonly before: Work | null = null, private readonly step: Step | null = null, private readonly note: Note = {}) { shop.all.push(this); if (before) before.hasMore = true; }

  next(step: Step | null, note: Note = {}): Work { return new Work(this.shop, this.source, this, step, note); }
  private makes(says: string | ((called: string) => string), work: (state: State) => Promise<Picture> | Picture, note: Note = {}): Work { return this.next(async (state) => ({ ...state, photo: await work(state), isOld: true, said: [...state.said, sentence(typeof says === 'string' ? says : says(state.called ?? 'it'))] }), { ...note, isChange: true }); }
  private inPhoto(photo: Picture, place: Place, called: string): readonly number[] | Outline {
    if (!isPlace(place)) throw new Error(`${called} takes a place as you see it on the small picture: [left, top, right, bottom], an outline [[x, y], [x, y], [x, y]] or a circle {cx, cy, r}.`);
    return call(this.shop.kit.seen, photo, flatOutline(place)) as readonly number[] | Outline;
  }
  /** By the model for a box, as it was drawn for an outline. */
  private thing(photo: Picture, what: string, place: Place): Promise<Thing> | Thing { const at = this.inPhoto(photo, place, `find('${what}', place)`), { cutOut, traced } = this.shop.kit; return isOutline(at) ? call(traced, photo, what, at) : call(cutOut, photo, what, at); }
  /** What is there already, as a mask of the photo as it is now. */
  private async ready(photo: Picture, one: Ready): Promise<Mask> {
    const { found } = this.shop.kit;
    if (typeof one === 'number' && !found?.length) throw new Error(`Nothing is numbered here, so ${one.toString()} names nothing: find('the jar with its lid', [left, top, right, bottom]) does.`);
    const mask = one instanceof Mask ? one : await (typeof one === 'number' ? found![one]! : one).mask;
    if (mask.width !== photo.width || mask.height !== photo.height) throw new Error('What was found, and a mask, lie where they were in the given photo: name them before `turn`, and before a ground of another size.');
    return maskOf(photo, mask);
  }
  /** `[2, 4]` are two numbers and no place. */
  private list<T>(given: T | readonly T[]): readonly T[] { const many = this.shop.kit.found?.length ?? 0, all = given as readonly unknown[]; return Array.isArray(given) && (!isPlace(given) || (!isOutline(given) && many > 0 && all.every((one) => Number.isInteger(one) && (one as number) > 0 && (one as number) <= many))) ? given as readonly T[] : [given as T]; }
  /** What stays, as the commands take it: colors by their names, places in the photo's pixels, or with `cuts` things cut out. */
  private async stays(photo: Picture, keep: Many<Stays> | undefined, cuts?: 'color' | 'print'): Promise<{ keep?: unknown[] }> {
    if (keep === undefined) return {};
    return { keep: await Promise.all(this.list<Stays>(keep).map(async (one) => {
      if (typeof one === 'string') return one;
      const named = one instanceof Work ? one.note.named : undefined;
      if (named) return cuts ? this.thing(photo, ...named) : this.inPhoto(photo, named[1], `find('${named[0]}', place)`);
      if (isReady(one)) return (await this.ready(photo, one)).cut('what stays');
      const place = this.inPhoto(photo, one, '`keep`');
      if (cuts === 'color' && !isOutline(place)) throw new Error(`keep: that box holds some of what changes, too, and it would stay as it was around the thing. Name what stays: {keep: find('the label', [${(one as readonly number[]).join(', ')}])}, or give its outline, close round it.`);
      return cuts ? maskOf(photo, place).cut('what stays') : place;
    })) };
  }
  /** As it is now: a color it was given since goes along. */
  private cutThing({ called, isOld, on, photo }: State, step: string): Thing { if (isCut(on)) return isThing(on) && !isOld ? on : maskOf(photo, on).cut(called ?? 'the thing'); throw new Error(`${step} needs a thing: photo.find('the jar with its lid', [left, top, right, bottom]).${step}(…).`); }
  private cover({ on, photo, soft }: State): Uint8Array { const mask = maskOf(photo, on ?? [0, 0, photo.width, photo.height]); return (soft ? mask.soften(Math.min(HOW_SOFT, soft * Math.max(1, photo.width / 640))) : mask).data; }
  /** What the line is for, made larger, smaller or finer. */
  private shaped(change: (mask: Mask, photo: Picture) => Promise<Mask> | Mask): Work { return this.next(async (state) => { if (!state.on) throw new Error('This step needs something to work on: found[2], or .find(…) before it.'); return { ...state, isOld: true, on: await change(maskOf(state.photo, state.on), state.photo) }; }); }
  private async masked(photo: Picture, one: Ready | Place): Promise<Mask> { return isReady(one) ? this.ready(photo, one) : maskOf(photo, this.inPhoto(photo, one, 'a place')); }

  /** The thing that the next steps are for: by its words and a box, by its number, or a mask. An outline of one's own instead of a box is taken as it is. */
  find(what: string | Ready, place?: Place): Work {
    used(what);
    if (typeof what !== 'string') return this.next(async (state) => ({ ...state, soft: 0, isShare: false, called: null, isOld: true, on: await this.ready(state.photo, what) }));
    return this.next(async (state) => ({ ...state, soft: 0, isShare: false, called: shortly(what), isOld: false, on: await this.thing(state.photo, what, place!) }), this.before ? {} : { named: [what, place!] });
  }
  /** What has this color: in a place, else in what the line is for already, else everywhere. */
  part(color: string, place?: Place): Work {
    return this.next((state) => {
      const { photo } = state, where = place === undefined ? isCut(state.on) ? this.cutThing(state, 'part') : state.on : this.inPhoto(photo, place, 'part');
      try { return { ...state, soft: 0, isShare: false, isOld: false, called: `what was ${color}`, on: call(this.shop.kit.partOf, photo, where, color) }; } catch (error) { throw isThing(where) ? error : new Error(`${(error as Error).message} In a line: .find('the shoe', [left, top, right, bottom]).part('${color}') looks only on that thing.`, { cause: error }); }
    });
  }
  /** The next steps change nothing outside of this place; by a rule of one's own only so much as it says. */
  only(place: Place | Ready | Share, { soft = 0 }: { readonly soft?: number } = {}): Work { used(place); return this.next(async (state) => ({ ...state, soft, isShare: typeof place === 'function' || isReady(place), called: null, isOld: true, on: typeof place === 'function' ? sharedOut(state.photo, place) : isReady(place) ? await this.ready(state.photo, place) : this.inPhoto(state.photo, place, 'only') })); }
  join(other: Ready | Place): Work { used(other); return this.shaped(async (mask, photo) => mask.join(await this.masked(photo, other))); }
  without(other: Ready | Place): Work { used(other); return this.shaped(async (mask, photo) => mask.without(await this.masked(photo, other))); }
  grow(px: number): Work { return this.shaped((mask) => mask.grow(px)); }
  shrink(px: number): Work { return this.shaped((mask) => mask.shrink(px)); }
  /** Its rim laid anew along the edge in the photo, at most so many pixels off. */
  rim(px = RIM): Work { return this.shaped((mask, photo) => new Mask(photo, alongEdge(photo, mask.data, photo, px, { left: 0, top: 0, right: photo.width, bottom: photo.height }, 1))); }

  color(color: string, how: { readonly keep?: Many<Stays> } = {}): Work {
    const { keep } = how;
    used(keep);
    return this.makes((called) => `${called} is ${color} now`, async (state) => {
      const { on, photo, soft } = state;
      if (!on) throw new Error("color needs to know of what: photo.find('the jar', [left, top, right, bottom]).color('#2f6b46'), or part or only.");
      const stays = await this.stays(photo, keep, 'color');
      let made: Picture;
      const { isShare = false } = state, whole = on instanceof Mask ? (isShare ? new Mask(photo, on.data.map((value) => (value ? 255 : 0))) : maskOf(photo, on)).cut(state.called ?? 'the thing') : on;
      try { made = call(this.shop.kit.recolor, photo, whole, color, stays); } catch (error) {
        if (isCut(on)) throw error;
        throw new Error(`${(error as Error).message} In a line: .part('#2b2b2e', place).color('${color}') for all that has this color there, or .find('the door', outline).color('${color}').`, { cause: error });
      }
      return soft || isShare ? laidOver(photo, made, this.cover(state)) : made;
    });
  }
  light(by: number | { readonly white: Place }): Work {
    return this.makes(typeof by === 'number' ? (by > 0 ? 'it is lighter now' : 'it is darker now') : 'the tint is gone', (state) => {
      const { kit } = this.shop, { on, photo } = state, how = typeof by === 'number' ? { by } : { white: this.inPhoto(photo, by.white, 'light({white: place})') };
      if (!on) return call(kit.fixLight, photo, how);
      if (typeof by !== 'number') return laidOver(photo, call(kit.fixLight, photo, how), this.cover(state));
      // Of the place alone, or the light of all the rest would decide how much.
      const { box } = maskOf(photo, on), part = call(kit.fixLight, call(kit.cut, photo, box), how), data = new Uint8ClampedArray(photo.data);
      for (let y = 0; y < part.height; y += 1) data.set(part.data.subarray(y * part.width * 4, (y + 1) * part.width * 4), ((y + box.top) * photo.width + box.left) * 4);
      return laidOver(photo, { ...photo, data }, this.cover(state));
    });
  }
  /** On a new even ground, in its place and size; with `width` and `height` in the middle of a picture of that size. */
  ground(color: string, { height, on, width }: GroundHow = {}): Work {
    return this.next((state, { hasWords }) => {
      const { called, photo, said } = state, { kit } = this.shop, thing = this.cutThing(state, 'ground'), now = [...said, sentence(color === 'transparent' ? `${called ?? 'it'} has no ground any more` : `${called ?? 'it'} is on a plain ground now, ${color}`)];
      if (color !== 'transparent' && width === undefined && height === undefined) return { ...state, said: now, on: thing, isOld: false, isShare: false, photo: call(kit.newGround, photo, thing, color, on === undefined ? {} : { on }) };
      const isSized = width !== undefined || height !== undefined, size = { width: width ?? height ?? photo.width, height: height ?? width ?? photo.height }, at = isSized ? this.stood(thing, size, hasWords) : thing, doc = call(kit.newFile, size);
      // What the photo ends at the bottom has its foot outside: it lies there, with a soft edge of shade all around.
      const under = on ?? (thing.cutOff?.includes('bottom') ? 'wall' : 'floor');
      if (color !== 'transparent') { doc.add(call(kit.fill, size.width, size.height, color), { name: 'Ground' }); if (under) doc.add(call(kit.shadow, at, { on: under }), { name: 'Shadow' }); }
      doc.add(at, { name: 'Thing' });
      return { ...state, said: now, on: at, isOld: false, isShare: false, photo: doc.draw() };
    }, { isChange: true });
  }
  /** Large in the middle. A side where the photo ended it lies on that edge of the picture, or one would see the cut. */
  private stood(thing: Thing, { height, width }: { readonly width: number; readonly height: number }, hasWords: boolean): Thing {
    const { kit } = this.shop, ends = (side: string): boolean => thing.cutOff?.includes(side) === true, shape = thing.width / thing.height, fills = hasWords ? FILLS_BELOW_WORDS : FILLS;
    const tall = Math.round(ends('top') && ends('bottom') ? height : ends('left') && ends('right') ? width / shape : Math.min(fills * height, call(kit.tallest, thing), FILLS * width / shape)), wide = tall * shape;
    return call(kit.stand, thing, { centerX: Math.round(ends('left') ? wide / 2 : ends('right') ? width - wide / 2 : width / 2), foot: ends('bottom') ? height : ends('top') ? tall : Math.round(hasWords ? Math.max(tall, FOOT_BELOW_WORDS * height) : (height + tall) / 2), height: tall });
  }
  /** `where`: what goes, a place, a number, a mask, or a list of them; without one, what the line is for. */
  away(where?: Many<Place | Ready>, how: { readonly keep?: Many<Stays> } = {}): Work {
    if (where && !Array.isArray(where) && !isPlace(where) && !isReady(where)) return this.away(undefined, where as typeof how);
    used(where, how.keep);
    const { keep } = how, places = where === undefined ? null : this.list<Place | Ready>(where);
    return this.makes('it is gone, and the ground goes on there', async ({ on, photo }) => {
      const goes: On | readonly On[] | null = places ? await Promise.all(places.map((one) => (isReady(one) ? this.ready(photo, one) : this.inPhoto(photo, one, 'away(place)')))) : on;
      if (!goes) throw new Error('away needs to know what goes: photo.away([[x, y], [x, y], …]), an outline close around it and its shadow, or a list of places.');
      // What was found by its number is known to the pixel; it takes its soft rim along.
      if (goes instanceof Mask || (places && (goes as readonly On[]).some((one) => one instanceof Mask))) { const all = (some: readonly unknown[]): Mask => some.map((one) => maskOf(photo, one)).reduce((sum, one) => sum.join(one)), { keep: stays } = await this.stays(photo, keep); return call(this.shop.kit.clear, photo, all(places ? goes as readonly On[] : [goes]).grow(SOFT_RIM), stays?.length ? { keep: all(stays) } : {}); }
      return call(this.shop.kit.clear, photo, goes, await this.stays(photo, keep));
    });
  }
  print(logo: string | Picture, corners: Outline, how: { readonly keep?: Many<Stays>; readonly [name: string]: unknown } = {}): Work {
    used(how.keep);
    if (typeof logo === 'string') this.shop.printed.add(logo);
    return this.makes('it is printed on now', async ({ photo }) => call(this.shop.kit.printOn, photo, typeof logo === 'string' ? await call(this.shop.kit.readPicture, logo) : logo, this.inPhoto(photo, corners, 'print'), { ...how, ...await this.stays(photo, how.keep, 'print') }));
  }
  write(lines: unknown, how: { readonly keep?: Many<Stays>; readonly [name: string]: unknown } = {}): Work {
    used(how.keep);
    return this.makes(`“${[lines].flat(2).join(' ')}” is on it now`, async ({ on, photo }) => {
      // The thing the line is for stays free by itself, also where it stands now on a ground of another size.
      if (how.keep === undefined && !isCut(on)) throw new Error("write needs `keep`, what the words may not lie on, as you see it: photo.write('Sale', {keep: [left, top, right, bottom]}), a list of places, or [] when the photo is only ground.");
      return call(this.shop.kit.write, photo, lines, { ...how, ...(how.keep === undefined ? { keep: [on instanceof Mask ? on.cut('the thing') : on] } : await this.stays(photo, how.keep)) });
    }, { isWords: true });
  }
  reword(place: Place, old: string, now: string): Work { return this.makes(now ? `“${old}” is “${now}” now` : `“${old}” is gone`, ({ photo }) => call(this.shop.kit.reword, photo, this.inPhoto(photo, place, 'reword'), old, now)); }
  /** Another format or size: `fit('4:5')`, `fit(1600, 1600)`, or a list of them, each a file of its own. What the line is for stays whole. */
  fit(shape: Shape | number | readonly Shape[], ...rest: readonly unknown[]): Work {
    const [second, how = {}] = typeof rest[0] === 'number' ? rest : [undefined, rest[0]], { keep, ...more } = how as { readonly keep?: Many<Stays> }, sized = typeof shape === 'number' ? [shape, typeof second === 'number' ? second : shape] : shape, isList = Array.isArray(sized) && !sized.every((one) => typeof one === 'number'), all = (isList ? sized : [sized]) as readonly Shape[];
    used(keep);
    if (!all.length) throw new Error("fit takes a shape or a list of them: photo.fit(['4:5', 'square', 'story']).");
    return this.next(async (state) => {
      const { on, photo, said } = state, stays = keep === undefined ? on === null ? undefined : [isCut(on) ? maskOf(photo, on).box : on] : (await this.stays(photo, keep)).keep, made = all.map((one) => ({ name: nameOfShape(one), photo: call(this.shop.kit.fit, photo, one, { ...more, ...(stays ? { keep: stays } : {}) }) })), [first] = made as [typeof made[number]], doubt = made.map(({ photo: { asks } }) => asks).find(Boolean);
      return { ...state, photo: first.photo, on: on === null ? null : carriedOver(maskOf(photo, on), first.photo, photo), isOld: true, isShare: false, said: [...said, ...(isList ? [`There are ${all.length.toString()} formats of it now: ${made.map(({ name }) => name).join(', ')}.`] : [first.photo.said]), ...new Set(made.flatMap(({ photo: { wrong } }) => wrong))], ...(isList ? { formats: made } : {}), ...(doubt ? { doubt } : {}) };
    }, { isChange: true });
  }
  /** Alone on a picture of a given size, as large as looks even beside the others of a set, and on the line they all stand on. */
  stand(how: StandSetOptions = {}): Work {
    return this.next((state) => {
      const { called, said } = state, made = call(this.shop.kit.stand, this.cutThing(state, 'stand'), { size: [1600, 1600], ...how }) as unknown as Picture & Told;
      return { ...state, photo: made, on: null, isOld: true, isShare: false, said: [...said, `Alone on a picture of ${made.width.toString()} by ${made.height.toString()} now: ${called ?? 'the thing'}.`, ...made.wrong] };
    }, { isChange: true });
  }
  /** The thing the line is for, for a picture of several. */
  async thingItself(): Promise<Thing> { this.isTaken = true; return this.cutThing(await this.now(), 'together'); }
  turn(degrees: number, how: { readonly level?: boolean } = {}): Work { return this.makes('it is turned, and its edges are trimmed so that no corner is empty', ({ photo }) => { const { kit } = this.shop, turned = call(kit.turn, photo, degrees, how); return hasClear(photo) ? turned : call(kit.cut, turned, filledPart(turned, photo)); }); }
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
    const { before, source, step } = this, made = (async (): Promise<State> => { const state = before ? await before.now() : { photo: await source.open(), called: null, on: null, soft: 0, said: [] }; return step ? step(state, { hasWords: false }) : state; })();
    if (isWanted || !this.note.isChange) this.kept = made;
    return made;
  }
  /** `await line`: the picture, for the program's own code. It may go on with it like with `photo`. */
  then<A = Picture, B = never>(done?: ((made: Picture) => A | PromiseLike<A>) | null, failed?: ((why: unknown) => B | PromiseLike<B>) | null): Promise<A | B> {
    this.isTaken = true;
    return this.now(true).then(({ photo }) => withSteps(photo, new Work(this.shop, { name: this.source.name, open: () => Promise.resolve(photo), isMade: true }))).then(done, failed);
  }
  /** What the line is for, as a mask of the photo. */
  get mask(): Promise<Mask> { this.isTaken = true; return this.now().then(({ on, photo }) => maskOf(photo, on ?? [0, 0, photo.width, photo.height])); }
  /** How much of its rim lies on an edge of the photo, 0 to 1: below 0.55 it is a guess. */
  get sure(): Promise<number> { return this.mask.then((mask) => this.now().then(({ photo }) => edgeShare(photo, mask.data, mask.box))); }
  /** The photo itself with these steps on it, for a program that hands `photo` to the commands. */
  opened(): Promise<Picture> { return this.now().then(({ photo }) => withSteps(photo, this)); }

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
        let state: State = { photo: await source.open(), called: null, on: null, soft: 0, said: [] };
        for (const { step } of steps) if (step) { if (state.formats) throw new Error('A list of formats comes last in a line: put .fit([…]) behind the other steps.'); state = await step(state, line); }
        const { on, photo, said } = state, own = steps.map(({ note }) => note.words).filter(Boolean).at(-1), cutOff = isThing(on) ? on.cutOff ?? [] : [];
        if (!said.length && !source.isMade) throw new Error("This line looks for something and does nothing with it. Go on with .color('#2f6b46'), .ground('#f2f2f0'), .away(), .light(0.4) or another step.");
        const { doubt, formats } = state;
        if (doubt) throw new Error(doubt);
        if (formats) for (const one of formats) { const from = name ?? source.name(); call(kit.savePicture, one.photo, from.replace(/(?:\.[^./]+)?$/u, `-${one.name}${hasClear(one.photo) ? '.png' : (/\.(?:png|jpe?g|webp|tiff?)$/iu.exec(from)?.[0] ?? '.jpg')}`)); }
        else call(kit.savePicture, photo, name ?? (saveAs ? `${saveAs}${results ? ` ${(results + 1).toString()}` : ''}` : newName(source.name(), hasClear(photo))));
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
const STEPS = ['find', 'part', 'only', 'join', 'without', 'grow', 'shrink', 'rim', 'color', 'light', 'ground', 'away', 'print', 'write', 'reword', 'turn', 'fit', 'stand', 'change', 'own', 'save', 'say'] as const;
function withSteps(picture: Picture, line: Work): Picture {
  for (const step of STEPS) Object.defineProperty(picture, step, { value: (line[step] as (...given: unknown[]) => unknown).bind(line), configurable: true });
  return picture;
}

/** A program that takes `photo` for the picture itself and has not read one under that name. */
const TAKES_PHOTO = new RegExp(`\\bphoto\\b(?!\\s*\\.\\s*(?:${[...STEPS, 'mask', 'sure'].join('|')})\\b)`, 'u'), NAMES_PHOTO = /\b(?:const|let|var)\s+photo\b/u;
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
      photo, photos: photos.map((name) => begin(() => name)), find: (what, place) => photo.find(what, place),
      open: (one) => (typeof one === 'string' ? begin(() => one) : new Work(shop, { name: only, open: () => Promise.resolve(one), isMade: true })),
      // Its parts may be lines, finds, masks or cut things; what comes back is a line, too.
      together: (things: readonly unknown[], how: TogetherOptions = {}) => {
        if (!Array.isArray(things) || !things.length) throw new Error("together takes a list of things: together([open('a.jpg').find('the mug', [left, top, right, bottom]), open('b.jpg').find('the jar', [left, top, right, bottom])]).");
        used(...things as unknown[]);
        let made: Promise<Group> | null = null;
        const make = (): Promise<Group> => made ??= Promise.all((things as readonly unknown[]).map(async (one) => (one instanceof Work ? one.thingItself() : one instanceof Found ? one.cut() : one instanceof Mask ? one.cut() : one))).then((all) => call(kit.together, all, how));
        return new Work(shop, { name: () => 'together.jpg', open: make, isMade: true }).next(async (state) => { const { asks, said, wrong } = await make(); return { ...state, said: [said, ...wrong], ...(asks ? { doubt: asks } : {}) }; }, { isChange: true });
      },
      ...(found && !saveAs ? { found: new Proxy([] as Work[], { get: (own, key) => (typeof key === 'string' && /^\d+$/u.test(key) ? new Work(shop, { name: only, open: () => read(only()) }, photo, async (state) => ({ ...state, on: maskOf(state.photo, await found[Number(key)]!.mask), isOld: true }), { isOffered: true }) : key === 'length' ? found.length : Reflect.get(own, key) as unknown) }) } : {}),
    },
    before: async (program) => { isIdle = IS_IDLE.test(program); isReturned = IS_RETURNED.test(program); if (!TAKES_PHOTO.test(program) || NAMES_PHOTO.test(program)) return {}; try { return { photo: await photo.opened() }; } catch { return {}; } },
    end: (hasSaved) => Work.end(shop, say, saveAs, { isIdle, isReturned: isReturned && !hasSaved() }),
  };
}
