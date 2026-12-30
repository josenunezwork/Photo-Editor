/**
 * A sketch, called by nothing yet: a wish in one line. `photo.find('the jar', [120, 80, 340, 300]).color('#2f6b46')` is a whole program: the photo is
 * open already, places are pixels of the small picture as they were seen, the steps run in their order when the program has ended, what came out
 * is saved, and what each step says becomes the sentence to the person. `save` and `say` are for a name or a sentence of one's own.
 */
import { DOUBTFUL, type Found, type To } from './frontDoors';
import type { Picture } from './pictures';

export type Place = readonly number[] | readonly (readonly number[])[];
/** What does the work: the commands of the kit, each as a program calls it today. */
export interface ChainTools {
  readonly files: readonly string[];
  readonly readPicture: (name: string) => Promise<Picture>;
  readonly savePicture: (picture: Picture, name: string) => void;
  readonly answer: (what: { say: string }) => void;
  readonly seen: (photo: Picture, place: Place) => Place;
  readonly find: (photo: Picture, what: string, place: Place) => Promise<Found>;
  readonly partOf: (photo: Picture, place: Place | null, color: string) => Picture;
  readonly changeTo: (photo: Picture, thing: Picture | Place | null, to: To) => Picture & { readonly said: string };
  readonly newGround: (photo: Picture, things: readonly Picture[], color: string, how?: object) => Picture;
  readonly takeAway: (photo: Picture, thing: Picture | Place, how?: object) => Promise<Picture & { readonly said: string }>;
  readonly printOn: (photo: Picture, logo: Picture, corners: Place, how?: object) => Picture;
  readonly write: (photo: Picture, words: unknown, how?: object) => Picture;
  readonly reword: (photo: Picture, place: Place, old: string, now: string) => Picture;
  readonly turn: (photo: Picture, degrees: number, how?: object) => Picture;
  readonly together: (things: readonly Picture[], how: object) => Picture;
}
interface State { readonly photo: Picture; readonly thing: Picture | Place | null; readonly said: readonly string[] }
type Step = (state: State) => Promise<State> | State;
type Stays = Work | Place | string;

const isChain = (value: unknown): value is Work => value instanceof Work;
const nameOf = (name: string): string => name.replace(/(\.[^.]+)$/u, '-new$1');

export class Work {
  private readonly steps: Step[] = [];
  private isUsed = false;
  private name: string;
  private words: string | null = null;
  constructor(private readonly tools: ChainTools, private readonly start: () => Promise<Picture>, name: string) { this.name = nameOf(name); }

  private then_(step: Step): this { this.steps.push(step); return this; }
  private changes(what: string, work: (state: State) => Promise<Picture> | Picture): this { return this.then_(async (state) => { return { photo: await work(state), thing: state.thing, said: [...state.said, what] }; }); }
  private async stays(photo: Picture, keep: Stays | readonly Stays[] | undefined): Promise<unknown[] | undefined> {
    if (keep === undefined) return undefined;
    const isList = Array.isArray(keep) && !(keep as unknown[]).every((one) => typeof one === 'number' || (Array.isArray(one) && one.length === 2 && typeof one[0] === 'number'));
    return Promise.all((isList ? keep as readonly Stays[] : [keep as Stays]).map(async (one) => (isChain(one) ? one.thing() : typeof one === 'string' ? one : this.tools.seen(photo, one))));
  }

  /** The thing the next steps are for. `place`: a box around all of it, with a little ground on every side. */
  find(what: string, place: Place): this { return this.then_(async (state) => { const thing = await this.tools.find(state.photo, what, this.tools.seen(state.photo, place)); if (thing.sure < DOUBTFUL) throw new Error(`find: ${thing.said}`); return { ...state, thing }; }); }
  /** What has this color, also a pattern, letters or a stripe; everywhere, or in one place. */
  part(color: string, place?: Place): this { return this.then_((state) => ({ ...state, thing: this.tools.partOf(state.photo, place ? this.tools.seen(state.photo, place) : null, color) })); }
  /** The next steps change nothing outside of this place. */
  only(place: Place): this { return this.then_((state) => ({ ...state, thing: this.tools.seen(state.photo, place) })); }

  color(color: string, { keep }: { readonly keep?: Stays | readonly Stays[] } = {}): this {
    return this.changes(`The color is ${color} now.`, async ({ photo, thing }) => { const stays = await this.stays(photo, keep); return this.tools.changeTo(photo, thing, { color, ...(stays ? { keep: stays as never } : {}) }); });
  }
  light(by: number): this { return this.changes(by > 0 ? 'It is lighter now.' : 'It is darker now.', ({ photo, thing }) => this.tools.changeTo(photo, thing, { light: by })); }
  ground(color: string, how?: object): this { return this.changes(`It stands on a new ground, ${color}.`, ({ photo, thing }) => this.tools.newGround(photo, [this.found(thing, 'ground')], color, how)); }
  away({ instead, keep }: { readonly instead?: string; readonly keep?: Stays | readonly Stays[] } = {}): this {
    return this.changes('It is gone.', async ({ photo, thing }) => { if (!thing) throw new Error("away: say what goes, find('the cable', [left, top, right, bottom]).away()."); const stays = await this.stays(photo, keep); return this.tools.takeAway(photo, thing, { ...(instead ? { instead } : {}), ...(stays ? { keep: stays } : {}) }); });
  }
  print(logo: string, corners: Place, how?: object): this { return this.changes('The logo is on it.', async ({ photo }) => this.tools.printOn(photo, await this.tools.readPicture(logo), this.tools.seen(photo, corners), how)); }
  write(words: unknown, { keep, ...how }: { readonly keep?: Stays | readonly Stays[]; readonly [name: string]: unknown } = {}): this { return this.changes('The words are on it.', async ({ photo }) => { const stays = await this.stays(photo, keep); return this.tools.write(photo, words, { ...how, ...(stays ? { keep: stays } : {}) }); }); }
  reword(place: Place, old: string, now: string): this { return this.changes(`“${old}” is “${now}” now.`, ({ photo }) => this.tools.reword(photo, this.tools.seen(photo, place), old, now)); }
  turn(degrees: number, how?: object): this { return this.changes('It is turned.', ({ photo }) => this.tools.turn(photo, degrees, how)); }
  save(name: string): this { this.name = name; return this; }
  say(words: string): this { this.words = words; return this; }

  private found(thing: State['thing'], step: string): Picture { if (thing && 'data' in thing) return thing; throw new Error(`${step}: first say which thing it is, find('the jar', [left, top, right, bottom]).${step}(…).`); }
  private async run(): Promise<State> { this.isUsed = true; let state: State = { photo: await this.start(), thing: null, said: [] }; for (const step of this.steps) state = await step(state); return state; }
  /** Saved also without a step. */
  always(): this { return this.then_((state) => state); }
  /** For another line: the thing by itself, or the picture where none was named. */
  async thing(): Promise<Picture> { const { photo, thing } = await this.run(); return thing && 'data' in thing ? thing : photo; }
  /** Null when another line took it, or nothing was to be done with it. */
  async end(): Promise<string | null> {
    if (this.isUsed || !this.steps.length) return null;
    const { photo, said } = await this.run();
    this.tools.savePicture(photo, this.name);
    return this.words ?? said.join(' ');
  }
}

/** The names a program finds, and `end`, which runs what it wrote. */
export function photoChains(tools: ChainTools): { readonly names: { readonly photo: Work; readonly photos: readonly Work[]; readonly open: (name: string) => Work; readonly together: (things: readonly (Work | string)[], how?: object) => Work }; readonly end: () => Promise<void> } {
  const all: Work[] = [], begin = (start: () => Promise<Picture>, name: string): Work => { const work = new Work(tools, start, name); all.push(work); return work; };
  const open = (name: string): Work => begin(() => tools.readPicture(name), name), photos = tools.files.map(open);
  const together = (things: readonly (Work | string)[], how: object = {}): Work => begin(async () => tools.together(await Promise.all(things.map((one) => (isChain(one) ? one.thing() : tools.readPicture(one)))), how), 'together.jpg').say(`${things.length} in one picture.`).always();
  return { names: { photo: photos[0]!, photos, open, together }, end: async () => {
    const said: string[] = [];
    for (let n = all.length - 1; n >= 0; n -= 1) { const one = await all[n]!.end(); if (one) said.unshift(one); }
    if (said.length) tools.answer({ say: [...new Set(said)].join(' ') });
  } };
}

interface LayerLike { hidden: boolean; readonly kind: string; setText: (text: string) => unknown; setColor: (color: string) => unknown; setPicture: (picture: Picture) => unknown; readonly width: number; readonly height: number }
/** `{Title: 'Tomato soup', Photo: 'soup.jpg', Ground: '#f2f2f0', Badge: null}` on layers by their names: words, another picture in the old place, a color, or hidden. */
export async function setLayers(doc: { one: (name: string) => LayerLike }, values: Readonly<Record<string, string | null>>, { readPicture, resize }: { readonly readPicture: ChainTools['readPicture']; readonly resize: (picture: Picture, to: { width: number; height: number; fit: 'cover' }) => Picture }): Promise<string> {
  for (const [name, value] of Object.entries(values)) {
    const layer = doc.one(name);
    if (value === null) layer.hidden = true;
    else if (/\.(?:png|jpe?g|webp|tiff?)$/iu.test(value)) layer.setPicture(resize(await readPicture(value), { width: layer.width, height: layer.height, fit: 'cover' }));
    else if (/^#[0-9a-f]{6}$/iu.test(value) && layer.kind !== 'text') layer.setColor(value);
    else layer.setText(value);
  }
  return `Changed: ${Object.keys(values).join(', ')}.`;
}
