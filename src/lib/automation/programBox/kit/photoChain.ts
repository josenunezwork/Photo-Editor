/**
 * A wish in one line: `photo.find('the jar', [120, 80, 340, 300]).color('#2f6b46')` is a whole program. The photo is open already, places are
 * pixels of the small picture as they were seen, the steps run in their order when the program has ended, what came out is saved, and what each
 * step says becomes the sentence to the person. Every step is a command of the kit as a program calls it; nothing here works on pixels by itself.
 */
import { Found } from './found';
import type { Finish } from './finish';
import type { FlatHow } from './flat';
import type { LikeOptions, Likeness } from './like';
import { type Mask, maskOf } from './maskOf';
import { isOutline, numbers } from './places';
import type { Picture } from './pictures';

type Outline = readonly (readonly number[])[];
export interface Circle { readonly cx: number; readonly cy: number; readonly r: number }
export type Place = readonly number[] | Outline | Circle;
type Thing = Picture & { readonly cutOff?: readonly string[]; readonly foot?: number };
type Call<T> = (...given: never[]) => T;
/** The commands that a chain calls, by the names a program has for them. */
export interface ChainCommands {
  readonly files: { readonly photos: readonly string[] };
  readonly readPicture: Call<Promise<Picture>>; readonly savePicture: Call<void>;
  readonly seen: Call<Place>; readonly cutOut: Call<Promise<Thing>>; readonly traced: Call<Thing>; readonly partOf: Call<Thing>;
  readonly recolor: Call<Picture>; readonly fixLight: Call<Picture>; readonly newGround: Call<Picture>; readonly clear: Call<Picture | Promise<Picture>>;
  readonly printOn: Call<Picture>; readonly write: Call<Picture>; readonly reword: Call<Picture>; readonly turn: Call<Picture>;
  readonly like: Call<Picture & Likeness>; readonly flat: Call<Promise<Picture>>;
  readonly newFile: Call<{ add: (picture: Picture, how: { name: string }) => unknown; draw: () => Picture }>;
  /** What was found before the first question, where there is a desk (found.ts). */ readonly found?: readonly Found[];
  readonly fill: Call<Picture>; readonly stand: Call<Thing>; readonly shadow: Call<Picture>; readonly tallest: Call<number>; readonly cut: Call<Picture>;
}
interface State { readonly photo: Picture; /** The words for it, once something was named. */ readonly called: string | null; /** A thing that was cut out, or a place in the photo's own pixels. */ readonly on: Thing | readonly number[] | Outline | null; /** The photo was changed since the thing was cut out of it. */ readonly isOld?: boolean; readonly soft: number; readonly said: readonly string[] }
/** `find('the soap', box)`: a thing that something is said of, like that it stays. */
class Named { constructor(readonly what: string, readonly place: Place) {} }
/** A thing that is found already, or its number. */
type Numbered = Found | number;
type Stays = Named | Numbered | Place | string;
type Many<T> = T | readonly T[];

const isCircle = (value: unknown): value is Circle => typeof value === 'object' && value !== null && 'cx' in value && 'cy' in value && 'r' in value;
const isPlace = (value: unknown): value is Place => numbers(value, 4) || isOutline(value) || isCircle(value);
const isNumbered = (value: unknown): value is Numbered => value instanceof Found || typeof value === 'number';
const isThing = (value: State['on']): value is Thing => value !== null && 'data' in value;
/** The name of the picture in `flat`, and what followed in `like` as a person says it. */
const LIES_FLAT = '\u0000flat', TAKES = { light: 'light', color: 'tint', ground: 'ground', shadow: 'shadow' } as const;
/** Points of a circle: enough that no corner shows. */
const ROUND = 48, FILLS = 0.78, FILLS_BELOW_WORDS = 0.66, FOOT_BELOW_WORDS = 0.93, HOW_SOFT = 200, SOFT_RIM = 2;
const flatOutline = (place: Place): readonly number[] | Outline => (isCircle(place) ? Array.from({ length: ROUND }, (_, n) => [place.cx + place.r * Math.cos(n / ROUND * 2 * Math.PI), place.cy + place.r * Math.sin(n / ROUND * 2 * Math.PI)]) : place);
const newName = (name: string, isClear: boolean): string => { const [, stem = name, ending = '.jpg'] = /^(.*?)(\.[^./]+)?$/u.exec(name) ?? []; return `${stem}-new${isClear ? '.png' : /^\.(?:png|jpe?g|webp|tiff?)$/iu.test(ending) ? ending : '.jpg'}`; };
const hasClear = ({ data }: Picture): boolean => { for (let at = 3; at < data.length; at += 4) if (data[at]! < 255) return true; return false; };
/** 'the jar' of 'the jar with its lid': the rest says where to cut, and need not have changed. */
const shortly = (what: string): string => what.replace(/\s*(?:,|\bwith\b|\bincluding\b|\band (?:its|their)\b).*$/u, '') || what;
const sentence = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}.`;
const call = <T>(command: Call<T>, ...given: unknown[]): T => (command as unknown as (...all: unknown[]) => T)(...given);

/** The largest place of the photo's own shape in the middle of the turned one that holds no empty corner. */
function filledPart({ data, height, width }: Picture, was: Picture): { left: number; top: number; right: number; bottom: number } {
  const place = (share: number): { left: number; top: number; right: number; bottom: number } => { const w = Math.floor(was.width * share), h = Math.floor(was.height * share), left = Math.floor((width - w) / 2), top = Math.floor((height - h) / 2); return { left, top, right: left + w, bottom: top + h }; };
  const isFull = ({ bottom, left, right, top }: ReturnType<typeof place>): boolean => left >= 0 && top >= 0 && [[left, top], [right - 1, top], [right - 1, bottom - 1], [left, bottom - 1]].every(([x, y]) => data[(y! * width + x!) * 4 + 3] === 255);
  let share = 1;
  while (share > 0.3 && !isFull(place(share))) share -= 0.002;
  return place(share);
}
/** `made` where the cover is, the photo elsewhere. */
function laidOver(photo: Picture, made: Picture, cover: Uint8Array): Picture {
  if (made.width !== photo.width || made.height !== photo.height) throw new Error('only: this step makes another size, so it cannot be for one place alone.');
  const data = new Uint8ClampedArray(photo.data);
  for (let p = 0; p < cover.length; p += 1) if (cover[p]) for (let c = 0; c < 4; c += 1) data[p * 4 + c] = photo.data[p * 4 + c]! + (made.data[p * 4 + c]! - photo.data[p * 4 + c]!) * cover[p]! / 255;
  return { ...photo, data };
}

export interface GroundHow { readonly on?: 'floor' | 'wall' | false; readonly width?: number; readonly height?: number }
export class Work {
  private readonly steps: ((state: State) => Promise<State> | State)[] = [];
  private name: string | null = null;
  private words: string | null = null;
  /** Words are written on it somewhere in the line: a new ground of another size leaves them room above the thing. */
  private hasWords = false;
  /** `printed`: files that some line prints on a photo, a logo mostly. They are no photos of the wish. */
  constructor(private readonly kit: ChainCommands, private readonly from: () => string, private readonly printed: Set<string>, private readonly saveAs: string | null) {}

  private next(step: (state: State) => Promise<State> | State): this { this.steps.push(step); return this; }
  private makes(says: string | ((called: string) => string), work: (state: State) => Promise<Picture> | Picture): this { return this.next(async (state) => ({ ...state, photo: await work(state), isOld: true, said: [...state.said, sentence(typeof says === 'string' ? says : says(state.called ?? 'it'))] })); }
  private inPhoto(photo: Picture, place: Place, called: string): readonly number[] | Outline {
    if (!isPlace(place)) throw new Error(`${called} takes a place as you see it on the small picture: [left, top, right, bottom], an outline [[x, y], [x, y], [x, y]] or a circle {cx, cy, r}.`);
    return call(this.kit.seen, photo, flatOutline(place)) as readonly number[] | Outline;
  }
  /** By the model for a box, as it was drawn for an outline. */
  private thing(photo: Picture, what: string, place: Place): Promise<Thing> | Thing { const at = this.inPhoto(photo, place, `find('${what}', place)`); return isOutline(at) ? call(this.kit.traced, photo, what, at) : call(this.kit.cutOut, photo, what, at); }
  /** A found thing as it lies in the photo that was given. */
  private async numbered(photo: Picture, one: Numbered): Promise<Thing> {
    if (typeof one === 'number' && !this.kit.found?.length) throw new Error(`Nothing is numbered here, so ${one.toString()} names nothing: find('the jar with its lid', [left, top, right, bottom]) does.`);
    const thing = typeof one === 'number' ? this.kit.found![one]! : one;
    if ((await thing.mask).data.length !== photo.width * photo.height) throw new Error('What was found lies where it was in the given photo: name it before `turn`, and before a ground of another size.');
    return thing.cut();
  }
  /** `[2, 4]` are two numbers and no place. */
  private list<T>(given: T | readonly T[]): readonly T[] { const many = this.kit.found?.length ?? 0, all = given as readonly unknown[]; return Array.isArray(given) && (!isPlace(given) || (!isOutline(given) && many > 0 && all.every((one) => Number.isInteger(one) && (one as number) > 0 && (one as number) <= many))) ? given as readonly T[] : [given as T]; }
  /** What stays, as the commands take it: colors by their names, places in the photo's pixels, or with `cuts` things cut out. */
  private async stays(photo: Picture, keep: Many<Stays> | undefined, cuts?: 'color' | 'print'): Promise<{ keep?: unknown[] }> {
    if (keep === undefined) return {};
    return { keep: await Promise.all(this.list<Stays>(keep).map(async (one) => {
      if (typeof one === 'string') return one;
      if (isNumbered(one)) return this.numbered(photo, one);
      if (one instanceof Named) return cuts ? this.thing(photo, one.what, one.place) : this.inPhoto(photo, one.place, `find('${one.what}', place)`);
      const place = this.inPhoto(photo, one, '`keep`');
      if (cuts === 'color' && !isOutline(place)) throw new Error(`keep: that box holds some of what changes, too, and it would stay as it was around the thing. Name what stays: {keep: find('the label', [${(one as readonly number[]).join(', ')}])}, or give its outline, close round it.`);
      return cuts ? maskOf(photo, place).cut('what stays') : place;
    })) };
  }
  /** As it is now: a color it was given since goes along. */
  private cutThing({ called, isOld, on, photo }: State, step: string): Thing { if (isThing(on)) return isOld ? maskOf(photo, on).cut(called ?? 'the thing') : on; throw new Error(`${step} needs a thing: photo.find('the jar with its lid', [left, top, right, bottom]).${step}(…).`); }
  private cover({ on, photo, soft }: State): Uint8Array { const mask = maskOf(photo, on ?? [0, 0, photo.width, photo.height]); return (soft ? mask.soften(Math.min(HOW_SOFT, soft * Math.max(1, photo.width / 640))) : mask).data; }

  /** The thing that the next steps are for. An outline of one's own instead of a box is taken as it is. */
  find(what: string | Numbered, place?: Place): this {
    return this.next(async (state) => (isNumbered(what) ? { ...state, soft: 0, called: null, isOld: true, on: await this.numbered(state.photo, what) } : { ...state, soft: 0, called: shortly(what), isOld: false, on: await this.thing(state.photo, what, place!) }));
  }
  /** What has this color: in a place, else in what the line is for already, else everywhere. */
  part(color: string, place?: Place): this {
    return this.next((state) => {
      const { photo } = state, where = place === undefined ? isThing(state.on) ? this.cutThing(state, 'part') : state.on : this.inPhoto(photo, place, 'part');
      try { return { ...state, soft: 0, isOld: false, called: `what was ${color}`, on: call(this.kit.partOf, photo, where, color) }; } catch (error) { throw isThing(where) ? error : new Error(`${(error as Error).message} In a line: .find('the shoe', [left, top, right, bottom]).part('${color}') looks only on that thing.`, { cause: error }); }
    });
  }
  /** The next steps change nothing outside of this place. */
  only(place: Place | Numbered, { soft = 0 }: { readonly soft?: number } = {}): this { return this.next(async (state) => ({ ...state, soft, called: null, isOld: true, on: isNumbered(place) ? await this.numbered(state.photo, place) : this.inPhoto(state.photo, place, 'only') })); }

  color(color: string, how: { readonly keep?: Many<Stays>; readonly finish?: Finish } = {}): this {
    const { finish, keep } = how;
    return this.makes((called) => `${called} is ${color} now${finish ? `, ${finish === 'gloss' ? 'glossy' : finish}` : ''}`, async (state) => {
      const { on, photo, soft } = state;
      if (!on) throw new Error("color needs to know of what: photo.find('the jar', [left, top, right, bottom]).color('#2f6b46'), or part or only.");
      const stays = { ...await this.stays(photo, keep, 'color'), ...(finish ? { finish } : {}) };
      let made: Picture;
      try { made = call(this.kit.recolor, photo, on, color, stays); } catch (error) {
        if (isThing(on)) throw error;
        throw new Error(`${(error as Error).message} In a line: .part('#2b2b2e', place).color('${color}') for all that has this color there, or .find('the door', outline).color('${color}').`, { cause: error });
      }
      return soft ? laidOver(photo, made, this.cover(state)) : made;
    });
  }
  light(by: number | { readonly white: Place }): this {
    return this.makes(typeof by === 'number' ? (by > 0 ? 'it is lighter now' : 'it is darker now') : 'the tint is gone', (state) => {
      const { on, photo } = state, how = typeof by === 'number' ? { by } : { white: this.inPhoto(photo, by.white, 'light({white: place})') };
      if (!on) return call(this.kit.fixLight, photo, how);
      if (typeof by !== 'number') return laidOver(photo, call(this.kit.fixLight, photo, how), this.cover(state));
      // Of the place alone, or the light of all the rest would decide how much.
      const { box } = maskOf(photo, on), part = call(this.kit.fixLight, call(this.kit.cut, photo, box), how), data = new Uint8ClampedArray(photo.data);
      for (let y = 0; y < part.height; y += 1) data.set(part.data.subarray(y * part.width * 4, (y + 1) * part.width * 4), ((y + box.top) * photo.width + box.left) * 4);
      return laidOver(photo, { ...photo, data }, this.cover(state));
    });
  }
  /** On a new even ground, in its place and size; with `width` and `height` in the middle of a picture of that size. */
  ground(color: string, { height, on, width }: GroundHow = {}): this {
    return this.next((state) => {
      const { called, photo, said } = state, { kit } = this, thing = this.cutThing(state, 'ground'), now = [...said, sentence(color === 'transparent' ? `${called ?? 'it'} has no ground any more` : `${called ?? 'it'} is on a plain ground now, ${color}`)];
      if (color !== 'transparent' && width === undefined && height === undefined) return { ...state, said: now, on: thing, isOld: false, photo: call(kit.newGround, photo, thing, color, on === undefined ? {} : { on }) };
      const isSized = width !== undefined || height !== undefined, size = { width: width ?? height ?? photo.width, height: height ?? width ?? photo.height }, at = isSized ? this.stood(thing, size) : thing, doc = call(kit.newFile, size);
      // What the photo ends at the bottom has its foot outside: it lies there, with a soft edge of shade all around.
      const under = on ?? (thing.cutOff?.includes('bottom') ? 'wall' : 'floor');
      if (color !== 'transparent') { doc.add(call(kit.fill, size.width, size.height, color), { name: 'Ground' }); if (under) doc.add(call(kit.shadow, at, { on: under }), { name: 'Shadow' }); }
      doc.add(at, { name: 'Thing' });
      return { ...state, said: now, on: at, isOld: false, photo: doc.draw() };
    });
  }
  /** Large in the middle. A side where the photo ended it lies on that edge of the picture, or one would see the cut. */
  private stood(thing: Thing, { height, width }: { readonly width: number; readonly height: number }): Thing {
    const ends = (side: string): boolean => thing.cutOff?.includes(side) === true, shape = thing.width / thing.height, fills = this.hasWords ? FILLS_BELOW_WORDS : FILLS;
    const tall = Math.round(ends('top') && ends('bottom') ? height : ends('left') && ends('right') ? width / shape : Math.min(fills * height, call(this.kit.tallest, thing), FILLS * width / shape)), wide = tall * shape;
    return call(this.kit.stand, thing, { centerX: Math.round(ends('left') ? wide / 2 : ends('right') ? width - wide / 2 : width / 2), foot: ends('bottom') ? height : ends('top') ? tall : Math.round(this.hasWords ? Math.max(tall, FOOT_BELOW_WORDS * height) : (height + tall) / 2), height: tall });
  }
  /** `where`: a place or a list of places; without one, what the line is for. */
  away(where?: Many<Place | Numbered>, how: { readonly keep?: Many<Stays> } = {}): this {
    if (where && !Array.isArray(where) && !isPlace(where) && !isNumbered(where)) return this.away(undefined, where as typeof how);
    const { keep } = how, places = where === undefined ? null : this.list<Place | Numbered>(where);
    return this.makes('it is gone, and the ground goes on there', async ({ isOld, on, photo }) => {
      const goes = places ? await Promise.all(places.map((one) => (isNumbered(one) ? this.numbered(photo, one) : this.inPhoto(photo, one, 'away(place)')))) : on;
      // What was found by its number is known to the pixel; it takes its soft rim along.
      if (goes && (places ? places.some(isNumbered) : isOld && isThing(on))) { const all = (some: readonly unknown[]): Mask => some.map((one) => maskOf(photo, one)).reduce((sum, one) => sum.join(one)), { keep: stays } = await this.stays(photo, keep); return call(this.kit.clear, photo, all(places ? goes as unknown[] : [goes]).grow(SOFT_RIM), stays?.length ? { keep: all(stays) } : {}); }
      if (!goes) throw new Error('away needs to know what goes: photo.away([[x, y], [x, y], …]), an outline close around it and its shadow, or a list of places.');
      return call(this.kit.clear, photo, goes, await this.stays(photo, keep));
    });
  }
  print(logo: string, corners: Outline, how: { readonly keep?: Many<Stays>; readonly [name: string]: unknown } = {}): this {
    this.printed.add(logo);
    return this.makes('it is printed on now', async ({ photo }) => call(this.kit.printOn, photo, await call(this.kit.readPicture, logo), this.inPhoto(photo, corners, 'print'), { ...how, ...await this.stays(photo, how.keep, 'print') }));
  }
  write(lines: unknown, how: { readonly keep?: Many<Stays>; readonly [name: string]: unknown } = {}): this {
    this.hasWords = true;
    return this.makes(`“${[lines].flat(2).join(' ')}” is on it now`, async ({ on, photo }) => {
      // The thing the line is for stays free by itself, also where it stands now on a ground of another size.
      if (how.keep === undefined && !isThing(on)) throw new Error("write needs `keep`, what the words may not lie on, as you see it: photo.write('Sale', {keep: [left, top, right, bottom]}), a list of places, or [] when the photo is only ground.");
      return call(this.kit.write, photo, lines, { ...how, ...(how.keep === undefined ? { keep: [on] } : await this.stays(photo, how.keep)) });
    });
  }
  reword(place: Place, old: string, now: string): this { return this.makes(now ? `“${old}” is “${now}” now` : `“${old}” is gone`, ({ photo }) => call(this.kit.reword, photo, this.inPhoto(photo, place, 'reword'), old, now)); }
  /** The light, the tint and, after `find`, the ground of another photo; the thing keeps its colors. That other photo leads and stays as it is. */
  like(other: string, how: LikeOptions = {}): this {
    this.printed.add(other);
    return this.next(async (state) => {
      const { on, photo, said } = state, lead = await call(this.kit.readPicture, other), made = isThing(on) ? call(this.kit.like, photo, this.cutThing(state, 'like'), lead, how) : call(this.kit.like, photo, lead, how), took = made.took.map((one) => TAKES[one]);
      return { ...state, photo: made, isOld: true, said: [...said, sentence(took.length ? `it has the ${took.length > 1 ? `${took.slice(0, -1).join(', ')} and ${took.at(-1)!}` : took[0]!} of ${other} now` : `it had the light of ${other} already`), ...made.wrong.map(sentence)] };
    });
  }
  /** The place laid flat and in even light, for steps or code of one's own: `(p) => p.reword(place, 'old', 'new')`. Places in it are still those of the photo as it was seen. What came out goes back into the photo. */
  flat(place: Place | Numbered, work: (front: Picture & Work, at: (place: Place) => unknown) => unknown, how: Omit<FlatHow, 'keep'> & { readonly keep?: Many<Stays> } = {}): this {
    return this.next(async (state) => {
      const { photo } = state, where = isNumbered(place) ? await this.numbered(photo, place) : this.inPhoto(photo, place, 'flat'), told: string[] = [];
      const made = await call(this.kit.flat, photo, where, async (front: Picture, to: (place: unknown) => unknown) => {
        const at = (one: Place): unknown => to(this.inPhoto(photo, one, 'a step in flat')), own = new Work({ ...this.kit, seen: ((_: Picture, one: Place) => at(one)) as Call<Place>, readPicture: ((name: string) => (name === LIES_FLAT ? Promise.resolve({ ...front }) : call(this.kit.readPicture, name))) as Call<Promise<Picture>> }, () => LIES_FLAT, this.printed, null);
        const did = await work(await own.opened() as Picture & Work, at), end = did instanceof Work ? await did.run() : null;
        told.push(...(end?.said ?? ['It is changed there.']));
        return end?.photo ?? did;
      }, { ...how, ...await this.stays(photo, how.keep, 'print') });
      return { ...state, photo: made, isOld: true, said: [...state.said, ...told] };
    });
  }
  turn(degrees: number, how: { readonly level?: boolean } = {}): this { return this.makes('it is turned, and its edges are trimmed so that no corner is empty', ({ photo }) => { const turned = call(this.kit.turn, photo, degrees, how); return hasClear(photo) ? turned : call(this.kit.cut, turned, filledPart(turned, photo)); }); }

  /** The photo itself with these steps on it, for a program that hands `photo` to the commands. */
  async opened(): Promise<Picture> {
    const picture = await call(this.kit.readPicture, this.from());
    for (const step of STEPS) Object.defineProperty(picture, step, { value: (this[step] as (...given: unknown[]) => unknown).bind(this), configurable: true });
    return picture;
  }
  save(name: string): this { this.name = name; return this; }
  say(words: string): this { this.words = words; return this; }

  private async run(): Promise<State> { let state: State = { photo: await call(this.kit.readPicture, this.from()), called: null, on: null, soft: 0, said: [] }; for (const step of this.steps) state = await step(state); return state; }
  /** What it says, once it is saved. Null when nothing was to be done. */
  async end(): Promise<string | null> {
    if (!this.steps.length) return null;
    const from = this.from();
    if (this.printed.has(from)) return null;
    const { on, photo, said } = await this.run();
    if (!said.length) throw new Error("This line looks for something and does nothing with it. Go on with .color('#2f6b46'), .ground('#f2f2f0'), .away(), .light(0.4) or another step.");
    call(this.kit.savePicture, photo, this.name ?? this.saveAs ?? newName(from, hasClear(photo)));
    const cutOff = isThing(on) ? on.cutOff ?? [] : [];
    return this.words ?? [...said, ...(cutOff.length ? [`The photo cuts it off at the ${cutOff.join(' and the ')}, so it stays at that edge.`] : [])].join(' ');
  }
}

const STEPS = ['find', 'part', 'only', 'color', 'light', 'ground', 'away', 'print', 'write', 'reword', 'like', 'flat', 'turn', 'save', 'say'] as const;
/** A program that takes `photo` for the picture itself and has not read one under that name. */
const TAKES_PHOTO = new RegExp(`\\bphoto\\b(?!\\s*\\.\\s*(?:${STEPS.join('|')})\\()`, 'u'), NAMES_PHOTO = /\b(?:const|let|var)\s+photo\b/u;
export interface Chains { /** What else this program is given: `photo` read already, where it hands it to a command. */ readonly before: (program: string) => Promise<{ readonly photo?: Picture }>; readonly names: { readonly photo: Work; readonly photos: readonly Work[]; readonly open: (name: string) => Work; readonly find: (what: string, place: Place) => Named }; /** Runs what was written; what it did is told as one sentence for each photo. */ readonly end: () => Promise<void> }
/** `saveAs`: the name of what came out when the line gives none, where it is not the photo's own with “-new”. */
export function photoChains(kit: ChainCommands, say: (sentence: string) => void, saveAs: string | null = null): Chains {
  const all: Work[] = [], printed = new Set<string>(), begin = (from: () => string): Work => { const work = new Work(kit, from, printed, saveAs); all.push(work); return work; }, { photos } = kit.files;
  const only = (): string => {
    const left = photos.length > 1 ? photos.filter((name) => !printed.has(name)) : photos;
    if (left.length === 1) return left[0]!;
    throw new Error(left.length ? `There are ${left.length.toString()} photos: open('${left[0]!}') is one of them, and photos are all.` : 'There is no photo here. Layered files open with await openFile(name).');
  };
  const one = begin(only);
  return { names: { photo: one, photos: photos.map((name) => begin(() => name)), open: (name) => begin(() => name), find: (what, place) => new Named(what, place) }, before: async (program) => { if (!TAKES_PHOTO.test(program) || NAMES_PHOTO.test(program)) return {}; try { return { photo: await one.opened() }; } catch { return {}; } }, end: async () => { for (const work of all) { const words = await work.end(); if (words) say(words); } } };
}
