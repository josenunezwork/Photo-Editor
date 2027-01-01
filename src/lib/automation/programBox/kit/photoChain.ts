/**
 * A wish in one line: `photo.find('the jar', [120, 80, 340, 300]).color('#2f6b46')` is a whole program. The photo is open already, places are
 * pixels of the small picture as they were seen, the steps run in their order when the program has ended, what came out is saved, and what each
 * step says becomes the sentence to the person. Every step is a command of the kit as a program calls it.
 *
 * A step changes nothing by itself: it gives a new line that is one step longer. So `photo` stays the photo, lines may stand in loops, and
 * `await line` gives its picture to the program's own code, which may go on with it as it does with `photo`.
 */
import { nameOfShape, type Fitted, type Shape } from './fit';
import { enlargeWithDetail } from './enlarge';
import { MOST_ENLARGED, PLAIN_ENLARGED, tallestAsked } from './setting';
import { asCover, asPicture, isCoverGrid, isPictureGrid } from './grids';
import { besideOne, Found, foundIn, type ToldAs } from './found';
import { arrived, atOnce, COLOR_FIRST, isOnItsWay, isThere, ownOf, soon, type Slot } from './lineLater';
import type { FinishOf } from './finish';
import type { FlatHow } from './flat';
import { leavesAt, type Moved, type MoveHow } from './moved';
import { isLogo } from './clearGround';
import { edgeShare } from './inBox';
import type { LikeOptions, Likeness } from './like';
import { type Corner, HANDED, MORE_4, TAKES as TAKEN, TAKES_4, type AddHow, type Facts, type FitHow, type Given, type GroundHow, type Line, type Names, type Parts, type PrintHow, type More4, type Noted4, type ShadowHow, type Size, type Steps4, type Trial, type TrialNames, type WriteHow } from './lineFront';
import { copyOfKept, lineOf, plainName } from './keep';
import { nameKey } from '@/lib/automation/programBox/fileNames';
import { resultOfPhoto, savedName } from '@/lib/automation/programBox/keptNames';
import { keyAfter, keyOf, picturePrint, stateKey, type LineMemory } from './lineKept';
import { laidAt, laidOnTop, type OnTop } from './lineAdd';
import { factsOf } from './lineFacts';
import { checkGiven, isHow, pixelsOf } from './lineGiven';
import { asRead, filledPart, flatOutline, hasClear, innerBox, isPlace, laidOver, mirrored, newName, pastedIn, seenForLines, sentence, sharedOut, shortly, type Many, type Outline, type Place, type Share, type Thing } from './linePieces';
import { Mask, maskOf, withSides } from './maskOf';
import { levelAngle, turnTo } from './levelTurn';
import { follow } from './ownWay';
import { awayChecked, colorChecked, printChecked } from './lineChecks';
import { answering, inWordsOf, noStep, SECOND, SECOND_4, spelledFirst, spoken, stepNamed, stepWord, strangeIn, TAKEN_FOR } from './lineNames';
import { coloredBy, drawnBy, mix, type ColorRule } from './lineRules';
import { liesAround, wornBy, wornOn, wornThing, type Worn } from './lineWorn';
import { back, coverBy, HERE, isHere, mirroredBy, placeBy, pointBy, shiftedBy, thenBy, turnedBy, type Way } from './lineWays';
import { isOutline, numbers } from './places';
import { blankPicture, inHex, inkBox, inRange, type Box, type Picture } from './pictures';
import type { StandSetOptions } from './standSet';
import type { Group, TogetherOptions } from './together';
import type { Told } from './told';
import type { PixelKit } from '@/lib/automation/programBox/pixelKit/pixelKit';
import type { BoxStart, Front } from '@/lib/automation/programBox/programBox';
import { THE_THING } from '@/lib/automation/programBox/seenWords';
import { toldPlace, unitOf, type CountedAs } from '@/lib/automation/programBox/seenUnit';
import { isBoxAt, isPixels, sharesOf, spotIn, wordIn } from './lineAt';
import { besideOf, noRoomFor } from './lineBeside';
import { mainThing } from './lineMain';
import { NoRoomBehind } from './lettering/behind';
import { handedOver, strictly } from './lineSeen';
import { besideLine, calmCorner, castBy, dropped, effectIn, laidBelow, lineColor, mirrorBelow, rimToward, shadowIn, sliderIn, SLIDERS, slid, spotOn, withEnds, type Slider, type Subject } from './lineEffects';
import { PhotoSet } from './photoSet';
import { alongEdge } from './rimPath';
import { setHere, type SetTools } from './setHere';
import { MOST_AT_ONCE, type SetPlan } from './setPlan';
import { ownShadow } from './ownShadow';
import { seeThrough } from './seeThrough';
import { isSetAnew, setAnew } from './setAnew';
import { markStood } from './standing';
import { carryAnew } from './whole';
import { diesOut } from './shadowDiesOut';
import { oneTone } from './standsBehind';
import { liesInPhoto } from './withoutHaze';
import { isBuiltOn, rimSaid, SURE } from './unsure';

export type { Circle, Place } from './linePieces';
type Call<T> = (...given: never[]) => T;
/** The commands that a line calls, by the names a program has for them. */
export interface ChainCommands {
  /** Where one program follows the other: what stays for the next one. `leavesRefused`: a line that refuses leaves what it had before. */
  readonly shelf?: { readonly keep: (name: string, value: unknown, line?: string, savedAs?: string) => void; readonly kept: (name: string) => Promise<unknown>; readonly keptHere: (name: string) => unknown; readonly memory: LineMemory; readonly leavesRefused: boolean };
  /** At the desk (askDesk/desk.ts): what stands in a box or at a spot. */
  readonly desk?: { readonly findAt: (photo: Picture, place: readonly number[], color: string | null, told?: ToldAs) => Promise<Mask> };
  readonly files: { readonly photos: readonly string[] };
  /** What stands out in a picture that is made all the same: the photo is one to look at (seenWords.ts, `CAREFUL`). */
  readonly doubt?: (words: string) => void;
  /** What `work` has to say of itself at once names this photo. */
  readonly about?: <T>(name: string, work: () => T) => T;
  /** For whoever wrote the program alone, and nothing is wrong. */
  readonly note?: (words: string) => void;
  /** In a recipe: the photo that a shape like '4:5' is counted on, whatever photo it runs on, so that a folder comes out in one size. */
  readonly usual?: { readonly width: number; readonly height: number };
  /** What the wish left open for a plain new ground. */ readonly leftOpen?: BoxStart['leftOpen'];
  readonly readPicture: Call<Promise<Picture>>; readonly savePicture: Call<void>;
  readonly seen: Call<Place>; readonly cutOut: Call<Promise<Thing>>; readonly traced: Call<Thing>; readonly partOf: Call<Thing>;
  readonly recolor: Call<Picture>; readonly fixLight: Call<Picture>; readonly newGround: Call<Picture>; readonly clear: Call<Picture | Promise<Picture>>;
  readonly printOn: Call<Picture>; readonly write: Call<Picture>; readonly reword: Call<Picture>; readonly turn: Call<Picture>; readonly change: Call<Picture>;
  readonly like: Call<Picture & Likeness>; readonly laidFlat: Call<Promise<Picture>>; readonly blur: Call<Picture & { readonly misfits: readonly string[] }>; readonly moved: Call<Promise<Picture & Moved>>;
  readonly fit: Call<Fitted>; readonly together: Call<Group>;
  readonly newFile: Call<{ add: (picture: Picture, how: { name: string }) => unknown; draw: () => Picture }>;
  /** What was found before the first question (askDesk/found.ts). */ readonly found?: readonly Found[]; /** The photo they stand in, where a logo lies beside it. */ readonly foundIn?: () => Promise<string | null>;
  /** The deep floor, where this box has it (pixelKit.ts); and names, words and lines on a photo. */ readonly px: PixelKit; readonly words: Call<Picture>; readonly point: Call<Picture>;
  /** What a set of photos asks of whoever made these commands; under front 4 `photos` is one. */ readonly set?: Pick<SetTools, 'read' | 'recipe' | 'sheet' | 'table'>;
  readonly fill: Call<Picture>; readonly stand: Call<Thing>; readonly shadow: Call<Picture>; readonly tallest: Call<number>; readonly cut: Call<Picture>; readonly resize: Call<Picture>;
}
/** What was found by its number, a mask or a line, a thing that was cut out, or a grid that the program's own code made. */
type Ready = Found | Mask | Work | number | Picture | { readonly width: number; readonly height: number; readonly data: ArrayLike<number> };
type Stays = Ready | Place | string;
type On = Thing | Mask | readonly number[] | Outline;
/** The given photo by its size, and where its pixels lie now. */
interface From { readonly given: Picture; readonly way: Way }
/** All that a line knows. It goes along from step to step, and to the next program (lineKept.ts). */
export interface State extends From { /** It was worked out before, and its parts were not left. */ readonly isBack?: true; readonly photo: Picture; readonly parts: Parts; readonly wrong: readonly string[]; /** Of a line with something wrong: the last that it had without. */ readonly had?: State; /** Of what `together` made: the things in it, each where it stands there. */ readonly placed?: ReadonlyMap<unknown, Picture>; /** What is wrong with the cut the line is for: it counts from the step on that builds on it, and is gone when it was mended. */ readonly doubt?: string | null; /** A photo that a set names and does not make: nothing of it is saved. */ readonly isLeft?: true; /** Of `wrong`, what is so on the old ground alone: a new one ends it. */ readonly onGround?: readonly string[]; /** What was written or placed by the last step, by itself; only that step knows how. */ readonly laid?: () => Subject; /** What a step set around the thing, a rim or a glow, together with it. */ readonly worn?: Worn | undefined; /** Something was written or placed on the ground around the thing: a new ground covers it. */ readonly hasLaid?: boolean; /** Several formats of it, each with what its name ends on. */ readonly formats?: readonly { readonly photo: Picture; readonly name: string }[]; /** The words for it, once something was named. */ readonly called: string | null; /** Places are in the photo's own pixels. */ readonly on: On | null; /** The photo was changed since the thing was cut out of it. */ readonly isOld?: boolean; /** The place says for each pixel how much of the next steps it takes. */ readonly isShare?: boolean; /** Nothing outside of it changes, whatever the next step gives. */ readonly isOnly?: boolean; /** Code of one's own gave a picture of which nobody knows where the photo lies in it: a place of the photo is refused, and with `thing` also a step for what the line was for. */ readonly lost?: 'places' | 'thing'; /** Only what has one color, by `part`. */ readonly isColored?: boolean; /** What `join` put together, as long as `of` is what the line is for: whole things, and places that were added to one. */ readonly joined?: { readonly of: Mask; readonly all: readonly { readonly mask: Mask; readonly isThing: boolean }[] } | undefined; /** What `without` took out of it: no second way brings that back. */ readonly off?: Mask | null; readonly soft: number; readonly said: readonly string[] }
export interface Made { readonly photo: Picture; readonly parts: Parts; readonly wrong?: readonly string[] }
/** `hasWords`: words are written on it somewhere in the line, so a new ground of another size leaves them room above the thing. */
type Step = (state: State, line: { readonly hasWords: boolean }) => Promise<State> | State;
interface Note { /** It lays something on the photo. */ readonly isLaid?: true; /** What the step is made of: its name and all that it was given. A step without it is worked out each time. */ readonly made?: readonly unknown[]; readonly isChange?: true; /** It says where, and changes nothing. */ readonly isWhere?: true; /** Whatever the line was for before. */ readonly isAnew?: true; readonly isWords?: true; /** It is only there to be taken up: `found[2]`. */ readonly isOffered?: true; /** Saved here, under these names; without one under the name it gets by itself. */ readonly names?: readonly string[]; readonly words?: string; /** A thing by its name, not cut out yet. */ readonly named?: readonly [what: string, place: Many<Place | Ready>] }
interface Source { /** The program opened a picture of its own. */ readonly isOpened?: true; readonly name: () => string; readonly open: () => Promise<Picture>; /** By what it is known again, where that is not its name. */ readonly key?: () => Promise<string | null>; /** Of a line that was kept: all that it knew. */ readonly state?: () => Promise<State>; /** What was kept, as it is: also a mask or a number. */ readonly plain?: () => Promise<unknown>; /** A picture that the program's own code made. */ readonly isMade?: true; /** What was found wrong in the line that made it. */ readonly wrong?: readonly string[] }
/** What the lines of one program have in common. `printed`: files that some line prints on a photo, a logo mostly. They are no photos of the wish. */
/** The line with its steps, in a box of its own: a line that a promise gives back is worked out at once. Or why the photo is left as it is. */
type Later = { readonly line: Work } | { readonly left: string };
interface Shop { /** The front that the program is written in. */ readonly front: Front; /** The photo in which the found things stand, where that is known, and the box around the thing of a photo of a set, as a place on its line. */ readonly knows: { numbered: string | null; boxOf: (name: string) => readonly number[] | null; /** What one thing is known by, however often a program names it: its number, or its own line. */ keyOf: (one: unknown) => unknown }; /** What a place and a length on a line count in. */ readonly unit: CountedAs; /** Lines that are worked out by themselves at the end. */ counted: ReadonlySet<Work>; /** Whatever is a picture, and what is wrong with it. */ readonly pictured: (value: unknown) => Promise<Made>; /** Names that the program calls and no step has. */ strange: readonly string[]; /** Under front 4: the words behind a dot in the program that are not the first ones of their steps, and those of them that a line has done. */ readonly spelled: { written: ReadonlySet<string>; readonly done: Set<string> }; /** What was worked out before. */ readonly memory: LineMemory | null; readonly kit: ChainCommands; readonly all: Work[]; readonly printed: Set<string>; /** What a line had before it refused stays for the next program; gives back the refusal with that said. */ readonly leaveRefused: (had: State | undefined, words: string) => string; /** Whether the program has kept something. */ readonly hasKept: () => boolean }

/** Behind a step of one's own that gave another picture. */
const LOST = "own gave a picture of another size, or a layer is bent, and nobody knows where the places, finds and masks of the photo lie in it. With the kit's cut, resize, turn and change in it they go along: photo.own((p) => cut(p, {left, top, right, bottom})). Else begin a new line with that picture, where places are its own, as it is seen with its longer side 640: open(await photo.own(…)).find('the mug', [left, top, right, bottom]).";
const isReady = (value: unknown): value is Ready => value instanceof Found || value instanceof Mask || value instanceof Work || typeof value === 'number' || isCoverGrid(value) || isPicture(value);
const isThing = (value: State['on']): value is Thing => value !== null && 'data' in value && !(value instanceof Mask);
const isCut = (value: State['on']): value is Thing | Mask => value !== null && 'data' in value;
/** Pictures and masks that lines gave to the program's own code, and how the given photo lies in them. */
const froms = new WeakMap<Picture | Mask, From>();
/** All that the line knew that made a picture; `isRead`: code may have written into it since. */
const states = new WeakMap<object, { readonly state: State; readonly key: string | null; readonly isRead: () => boolean }>();
/** The line that a picture came from, as long as the program has not looked into its pixels: then it may have changed them. */
const cameFrom = new WeakMap<object, () => Work | null>();
const isPicture = (value: unknown): value is Picture => !(value instanceof Mask) && isPictureGrid(value);
/** Slower than handing its picture on to the next program: that takes a fifth of a second for four megapixels, a color or a new ground hardly more. */
const SLOW: ReadonlySet<string> = new Set<keyof typeof TAKEN>(['away', 'scale', 'move']);
/** The steps that say where, and change nothing. */
const WHERE: ReadonlySet<string> = new Set<keyof typeof TAKEN>(['find', 'part', 'only', 'join', 'without', 'grow', 'shrink', 'rim', 'soften', 'smooth', 'fillHoles', 'biggest', 'withoutThin', 'letters']);
/** The typical color along the edges of a photo; null where they are clear. */
const groundOf = (px: PixelKit, photo: Picture): string | null => { try { return (px.borderColor as unknown as (picture: Picture) => { readonly color: string })(photo).color; } catch { return null; } };
const begun = (photo: Picture, wrong: readonly string[] = []): State => ({ photo, given: photo, way: HERE, ...froms.get(photo), called: null, on: null, soft: 0, said: [], parts: {}, wrong });
/** A file of this kind has no clear pixels; and a program that speaks of the one photo. */
const IS_SOLID = /\.jpe?g$/iu, NAMES_ONE = /(?<![.\w'"])photo\b/u;
const IS_NAME = /\.(?:png|jpe?g|webp|tiff?|heic)$/iu;
const FILLS = 0.78, FILLS_BELOW_WORDS = 0.66, FOOT_BELOW_WORDS = 0.93, HOW_SOFT = 200, /** Counted as the front counts, and the same share of a photo under both. */ RIM = { 3: 1, 4: 1.5 } as const, /** As a front 4 line softens a rim where nobody says how much. */ FEATHER = 4, /** Free around a thing that stands in a corner, of the shorter side. */ CORNER = 0.06, ROOM = 60, WIDER = { 3: 3, 4: 5 } as const, /** Less of what `fills` asked for is told. */ NEARLY = 0.97, /** On this a photo of 600 pixels still gives a sharp thing. */ USUAL = { width: 1000, height: 1000 } as const;
/** The name of the picture in `laidFlat`, and what followed in `like` as a person says it. */
const LIES_FLAT = '\u0000flat', TAKES = { light: 'light', color: 'tint', ground: 'ground', shadow: 'shadow' } as const, FINISHES = { matte: 'matte', satin: 'satin', gloss: 'glossy' } as const;
const call = <T>(command: Call<T>, ...given: unknown[]): T => (command as unknown as (...all: unknown[]) => T)(...given);

/** A plain color, a rule for each place, or a picture that is cut to the size. */
export type GroundOf = string | ColorRule | Picture | Work;
/** What the kit's own commands would do next, and what a line does. */
const KITS_WAYS = /(?:What it found is not lost|Go the free ways first|Its outline is paid for)/u, LINES_WAY = 'In a line: an outline of your own in place of the box, 8 to 60 points close round it, a corner each; a ring or a handle is the outer outline and then .without(the inner one); several pieces are a list of outlines.';
/** What the desk's `find` says next where a spot found nothing, and what a line does. */
const SPOTS_WAYS = /(?:Give a box|Begin at a smoother spot)/u, LINES_SPOT = "In a line: photo.find('the jar with its lid', [left, top, right, bottom]) finds a thing by its words and a box around all of it; photo.find([x, y], {apart: 12}) takes the even place at a spot by itself, the ground too.";
/** What was built on a cut that did not come out right (unsure.ts) is not saved by itself; the line names its own ways on. */
function doubtIn(thing: Thing, called: string | null, told: ToldAs): string | null {
  if (thing.sure === undefined || isBuiltOn(thing)) return null;
  const places = (thing.wrong ?? []).slice(0, 3).map(({ say, ...place }) => ` At ${told(place)} ${say}.`).join('');
  return `“${called ?? 'the thing'}” ${thing.unmeasured ? `cannot be built on: ${rimSaid(thing)}.` : `did not come out right: only ${rimSaid(thing)}, ${(SURE * 100).toString()} are needed.`}${places} ${thing.unmeasured === 'unseen' ? 'Find it once more with a box close around all of it, or mend' : 'Mend'} it in the line: .find(…).join(place) for what is missing, .without(place) for what does not belong to it, .rim() for a rim that is a little off; or give an outline of your own in place of the box, 8 to 60 points close round it.`;
}
/** For the kit's commands, which stop at an unsure cut by themselves: the line has written it down already. */
const taken = (thing: Thing): Thing => { if (thing.sure === undefined || isBuiltOn(thing)) return thing; const { sure, unmeasured, wrong, ...rest } = thing; void sure; void unmeasured; void wrong; return rest; };
/** Pixels of the photo as it was seen, in pixels of the picture as it is now. */
const inPixels = ({ given, way: [a, b, , d, e] }: From, px: number, counted: CountedAs): number => px * unitOf(given, counted) * Math.sqrt(Math.abs(a * e - b * d));
/** A thing that was set down in the picture as it was given, as it lies there now. */
const standsNow = ({ given, photo, way }: Pick<State, 'given' | 'photo' | 'way'>, stands: Picture): Mask => { const now = maskOf(given, stands); return isHere(way) ? maskOf(photo, now) : new Mask(photo, coverBy(way, now, photo)); };
/** What a line is for, as it lies after a step that set the photo elsewhere. */
function movedOn(on: On | null, by: Way, was: Picture, now: Picture): On | null {
  if (on === null || (isHere(by) && was.width === now.width && was.height === now.height)) return on;
  return isCut(on) ? new Mask(now, coverBy(by, maskOf(was, on), now)) : placeBy(by, on);
}
/** `find([x, y], {apart})`: the flood of a mask, at every door. */
export const hasApart = (value: unknown): value is { readonly apart?: number } => isHow(value) && 'apart' in value;
/** Less than this is no turn, in degrees; how far a color may lie from what it was, and how much of a place, for it to count as left. */
const LEAST_TURN = 0.05, AS_IT_WAS = 6, MOST_LEFT = 0.8;
/** Said behind a refusal, where the next program can go on from what the line had. */
const REFUSED_KEPT = "What it had before that is kept as `refused`: go on from kept('refused') and write only what is new. A fault of the cut is mended at the cut, kept('refused').rim(2), and not painted over.";
/** Under front 4 the reason comes first: whoever shortens a refusal keeps that. */
const notGood = (front: Front, wrong: readonly string[]): string => (front === 4 ? `${wrong.join(' ')} So nothing of this line was saved.` : `What this line made was measured, and it is not good enough to be saved: ${wrong.join(' ')}`);
const thinner = (picture: Picture, share: number): Picture => { const data = new Uint8ClampedArray(picture.data); for (let at = 3; at < data.length; at += 4) data[at] = data[at]! * share; return { ...picture, data }; };
export class Work implements Line<Work>, Steps4<Work>, Pick<Trial<Work>, 'add' | 'alone' | 'biggest' | 'facts' | 'fillHoles' | 'find' | 'flip' | 'laidFlat' | 'letters' | 'like' | 'move' | 'reword' | 'scale' | 'smooth' | 'soften' | 'stand' | 'withoutThin'> {
  hasMore = false;
  /** The program's own code has it: it is not saved by itself any more. */
  private isTaken = false;
  /** It was waited for and could not be done: the program has heard it, and may have gone another way. */
  private hasFailed = false;
  /** And it has read the pixels, or gone on from them. */
  private isUsed = (): boolean => false;
  private kept: Promise<State> | null = null;
  private known: Promise<string | null> | null = null;
  /** Closed to programs: it holds every command, also those that a front does not have. */
  readonly #shop: Shop;
  constructor(shop: Shop, readonly source: Source, private readonly before: Work | null = null, readonly step: Step | null = null, private note: Note = {}) { this.#shop = shop; shop.all.push(this); if (before) before.hasMore = true; }

  /** The call that made it, for the memory of steps; the first one counts, and a step that is made of others is known by none of them. */
  madeBy(made: readonly unknown[], from: Work): Work { if (this.step && !this.note.made && this.before === from) this.note = { ...this.note, made }; return this; }
  next(step: Step | null, note: Note = {}): Work { return new Work(this.#shop, this.source, this, step, note); }
  private async run(state: State, line: { readonly hasWords: boolean }): Promise<State> {
    const { note: { isAnew }, step } = this;
    try {
      if (state.lost === 'thing' && !isAnew) throw new Error(LOST);
      const now = await (step ? spoken(this.#shop.front, () => step(isAnew && state.lost ? { ...state, lost: 'places' } : state, line)) : state);
      carryAnew(state.photo, now.photo);
      // What was laid is known as long as nothing else changes the photo or what the line is for.
      const { laid, ...rest } = now, kept = laid && (laid !== state.laid || (now.photo === state.photo && now.on === state.on)) ? now : rest;
      const own: State = { ...kept, worn: now.worn === state.worn ? wornOn(state, now) : now.worn, hasLaid: this.note.isLaid ? state.hasLaid === true || liesAround(state, now.photo) : now.hasLaid === true };
      return own.wrong.length && !state.wrong.length ? { ...own, had: state } : own;
    } catch (error) { if (error instanceof Error) error.message = this.#shop.leaveRefused(state, error.message); throw error; }
  }
  /** The file that the photo of this line is, under front 4; front 3 has no such word. */
  get name(): string { return (this.#shop.front === 3 ? undefined : this.source.name()) as string; }
  /** The front of a line; 3 for whatever is none. */
  static frontOf(one: unknown): Front { return one instanceof Work ? one.front : 3; }
  /** The kit calls some steps by such a word itself: only what stands in the program counts. */
  static spell(one: unknown, word: string): void { if (one instanceof Work && #shop in one && one.#shop.spelled.written.has(word)) one.#shop.spelled.done.add(word); }
  /** Whether the deep library has a function by this name. */
  static isInLibrary(one: unknown, name: string): boolean { return one instanceof Work && #shop in one && one.front === 4 && name in one.#shop.kit.px; }
  get front(): Front { return this.#shop.front; }
  /** A command that can say something of what it made: of several photos it says of which one. */
  private about<T>(work: () => T): T { const { about, files: { photos } } = this.#shop.kit, name = this.source.name(); return about && photos.length > 1 && photos.includes(name) ? about(name, work) : work(); }
  /** The one door of all changes: what they cannot stand behind goes into `wrong`, and so does an unsure cut that they were built on. */
  private checked(says: string | ((called: string, state: State) => string), work: (state: State) => Promise<Made> | Made, { note = {}, takesThing = false }: { readonly note?: Note; readonly takesThing?: boolean } = {}): Work {
    return this.next(async (state) => {
      const { parts, photo, wrong = [] } = await work(state);
      return { ...this.told(state, takesThing, wrong), photo, parts, isOld: true, said: [...state.said, sentence(typeof says === 'string' ? says : says(state.called ?? 'it', state))] };
    }, { ...note, isChange: true });
  }
  private told(state: State, takesThing: boolean, wrong: readonly string[] = []): State { const doubt = takesThing ? state.doubt ?? null : null; return { ...state, doubt: doubt ? null : state.doubt ?? null, wrong: [...state.wrong, ...(doubt ? [doubt] : []), ...wrong] }; }
  private makes(says: string | ((called: string) => string), work: (state: State) => Promise<Picture> | Picture, note: Note = {}): Work { return this.checked(says, async (state) => ({ photo: await work(state), parts: {} }), { note }); }
  private inPixels(from: From, px: number): number { return inPixels(from, px, this.#shop.unit); }
  /** A place in the picture as it is now, in the words of the front: as a number on a line would name it, where the photo still lies as it was given. */
  private toldIn({ given, way }: From, place: Box | readonly number[]): string { return this.#shop.front === 4 && isHere(way) ? toldPlace(place, given, this.#shop.unit) : `${toldPlace(place, null, 'own')} of the photo's own pixels`; }
  private inPhoto({ given, lost, way }: From & Pick<State, 'lost'>, place: Place, called: string): readonly number[] | Outline {
    if (lost) throw new Error(LOST);
    if (!isPlace(place)) throw new Error(`${called} takes a place as you see it on the small picture: [left, top, right, bottom], an outline [[x, y], [x, y], [x, y]] or a circle {cx, cy, r}.`);
    const at = call(this.#shop.kit.seen, given, flatOutline(place)) as readonly number[] | Outline;
    return isHere(way) ? at : placeBy(way, at);
  }
  /** The box around a find, a mask or a line; a place as it is. */
  private async around(state: State, place: Place | Ready, called: string): Promise<readonly number[] | Outline> {
    if (!isReady(place) && (isPlace(place) || !Array.isArray(place))) return this.inPhoto(state, place, called);
    const { bottom, left, right, top } = (await this.masked(state, place as Many<Ready | Place>)).box;
    return [left, top, right, bottom];
  }
  /** What the cut refuses, with the ways that a line has. */
  private async cutBy(cut: () => Promise<Thing>): Promise<Thing> { try { return await cut(); } catch (error) { throw error instanceof Error ? new Error(`${error.message.split(KITS_WAYS)[0]!.trim()} ${LINES_WAY}`, { cause: error }) : error; } }
  /** By the model for a box, as it was drawn for an outline; several outlines are one thing. */
  private async thing(state: State, what: string, place: Many<Place | Ready>): Promise<Thing> {
    const { photo } = state, { cutOut, traced } = this.#shop.kit, all = place === undefined ? [place as unknown as Place] : this.list<Place | Ready>(place);
    const one = async (single: Place | Ready): Promise<Thing> => {
      const at = await this.around(state, single, `find('${what}', place)`);
      return isOutline(at) ? call(traced, photo, what, at) : this.cutBy(() => call(cutOut, photo, what, at));
    };
    if (!all.length) throw new Error(`find('${what}', place) takes a place as you see it on the small picture, or a list of them.`);
    const things = await Promise.all(all.map(one));
    return things.length === 1 ? things[0]! : maskOf(photo, things).cut(what);
  }
  /** What is there already, as a mask of the photo as it is now. */
  private async ready({ given, lost, photo, placed, way }: State, one: Ready): Promise<Mask> {
    const { found } = this.#shop.kit, stands = placed?.get(this.#shop.knows.keyOf(one));
    // In a picture that was set together a thing is where it stands now, and no longer where its photo had it.
    if (stands && !lost) return standsNow({ given, photo, way }, stands);
    if (typeof one === 'number' && !found?.length) throw new Error(`Nothing is numbered here, so ${one.toString()} names nothing: find('the jar with its lid', [left, top, right, bottom]) does.`);
    const plain = one instanceof Mask || one instanceof Found || one instanceof Work || typeof one === 'number' ? null : asCover(one), thing = plain || one instanceof Mask || one instanceof Found || one instanceof Work || typeof one === 'number' ? null : asPicture(one);
    const mask = one instanceof Mask ? one : plain ? new Mask({ ...plain, left: 0, top: 0, data: new Uint8ClampedArray(0) }, plain.data) : thing ? maskOf(photo, thing) : await (typeof one === 'number' ? found![one]! : one as Found | Work).mask, from = froms.get(mask), isOwn = mask.width === photo.width && mask.height === photo.height;
    if (lost && (from ? from.given !== given : typeof one === 'number' || one instanceof Found)) throw new Error(LOST);
    // As large as both: code that has the picture as it is now made it of that one, else it can only be of the photo.
    const isOfGiven = !this.source.isMade && mask.width === given.width && mask.height === given.height;
    // Made in this very picture, or known to lie in the given photo, or both are one.
    const its = from ? thenBy(back(from.way), way) : isOwn && (isHere(way) || ((one instanceof Mask || plain || thing) && !isOfGiven)) ? HERE : way;
    if (!(from ? from.given.width === given.width && from.given.height === given.height : isOwn || (mask.width === given.width && mask.height === given.height))) throw new Error(`This mask is ${mask.width.toString()} × ${mask.height.toString()} and no part of this picture, which is ${photo.width.toString()} × ${photo.height.toString()}.`);
    return isHere(its) && isOwn ? maskOf(photo, mask) : new Mask(photo, coverBy(its, mask, photo));
  }
  /** `[2, 4]` are two numbers and no place. */
  private list<T>(given: T | readonly T[]): readonly T[] { const many = this.#shop.kit.found?.length ?? 0, all = given as readonly unknown[]; return Array.isArray(given) && (!isPlace(given) || (!isOutline(given) && many > 0 && all.every((one) => Number.isInteger(one) && (one as number) > 0 && (one as number) <= many))) ? given as readonly T[] : [given as T]; }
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
  private cutThing({ called, isOld, on, photo, worn }: State, step: string): Thing { if (isCut(on) && worn && step !== 'part') return wornThing(worn, photo, maskOf(photo, on).cut(called ?? 'the thing')); if (isCut(on)) return isThing(on) && !isOld ? taken(on) : maskOf(photo, on).cut(called ?? 'the thing'); if (step === 'together' && this.#shop.front === 4) throw new Error("together takes things, and one of these is a whole photo: together([found[1], open('b.jpg').find('the jar with its lid', [left, top, right, bottom])])."); throw new Error(`${step} needs a thing: photo.find('the jar with its lid', [left, top, right, bottom]).${step}(…).`); }
  /** Under front 4 a step that needs a thing takes the one thing of its photo, where the line names none: what was found there, what the set knows of it, or what stands alone on an even ground. */
  private async withThing(state: State, step: string): Promise<State> {
    if (this.#shop.front === 3 || state.on || state.formats) return state;
    const { photo } = state, { boxOf } = this.#shop.knows, there = await this.foundHere(state), box = there.length === 1 || this.source.isMade || state.lost ? null : boxOf(this.source.name()), main = box ? { place: box } : mainThing(photo, there, (one) => this.toldIn(state, one));
    if (!main) return state;
    if ('several' in main) {
      const word = stepWord(4, step);
      if (step === 'find') throw new Error(`Which one is meant? ${main.several.length.toString()} things stand here: ${main.several.slice(0, 8).join(', ')}. ${there.length ? `Take it by its number, found[${there[0]!.n.toString()}], or give` : 'Give'} a box around all of it, too: photo.find('the jar with its lid', [left, top, right, bottom]).`);
      throw new Error(`${word} needs one thing, and ${main.several.length.toString()} stand here: ${main.several.slice(0, 8).join(', ')}. ${there.length ? `Name it: found[${there[0]!.n.toString()}].${word}(…); all of them as one: ${there.slice(0, 3).map(({ n }, at) => (at ? `.join(found[${n.toString()}])` : `found[${n.toString()}]`)).join('')}.${word}(…).` : `Name it: photo.find('the jar with its lid', ${main.several[0]!}).${word}(…).`}`);
    }
    if ('mask' in main) return { ...state, ...NOWHERE, isOld: true, on: main.mask };
    const at = 'place' in main ? this.inPhoto(state, main.place as Place, step) as readonly number[] : [main.box.left, main.box.top, main.box.right, main.box.bottom], { cutOut } = this.#shop.kit;
    const on = typeof cutOut === 'function' ? await this.cutBy(() => call(cutOut, photo, THE_THING, at)) : await foundIn(photo, at, null, () => undefined);
    return { ...state, ...NOWHERE, doubt: isThing(on) ? doubtIn(on, 'the thing', (place) => this.toldIn(state, place)) : null, isOld: false, on };
  }
  /** What has a number and lies in this very picture. A picture that was kept or made is held against the rims of what was found: of another photo they lie on nothing. */
  private async foundHere(state: State): Promise<readonly { readonly n: number; readonly mask: Mask }[]> {
    const { kit: { files: { photos }, found }, knows: { numbered } } = this.#shop, { given, lost, photo } = state, { isMade = false } = this.source;
    if (!found?.length || lost || (isMade ? photos.length !== 1 : numbered !== null && this.source.name() !== numbered)) return [];
    const all = (await Promise.all(Array.from({ length: found.length }, async (_, at) => { const own = await found[at + 1]!.mask; return own.width === given.width && own.height === given.height ? { n: at + 1, mask: await this.ready(state, at + 1) } : null; }).map((one) => one.catch(() => null)))).flatMap((one) => (one?.mask.box.right ? [one] : []));
    return isMade && !all.every(({ mask }) => edgeShare(photo, mask.data, mask.box) >= SURE) ? [] : all;
  }
  private cover(state: State): Uint8Array { const { on, photo, soft } = state, mask = maskOf(photo, on ?? [0, 0, photo.width, photo.height]); return (soft ? mask.soften(Math.min(HOW_SOFT, this.inPixels(state, soft))) : mask).data; }
  /** What the line is for, made larger, smaller or finer. */
  private shaped(change: (mask: Mask, state: State) => Promise<Mask> | Mask, more: Pick<State, 'isShare'> = {}, step?: string): Work { return this.next(async (was) => { const state = step === undefined ? was : await this.withThing(was, step); if (!state.on) throw new Error('This step needs something to work on: found[2], or .find(…) before it.'); return { ...state, isOld: true, doubt: null, ...more, on: await change(maskOf(state.photo, state.on), state) }; }, { isWhere: true }); }
  private async masked(state: State, given: Many<Ready | Place>): Promise<Mask> { const all = this.list<Ready | Place>(given); if (all.length !== 1) return maskOf(state.photo, await Promise.all(all.map((each) => this.masked(state, each)))); const [one] = all as [Ready | Place]; return isReady(one) ? this.ready(state, one) : maskOf(state.photo, this.inPhoto(state, one, 'a place')); }

  /** The thing that the next steps are for: by its words and a box, by its number, or a mask. An outline of one's own instead of a box is taken as it is. */
  find(what: string | Ready | readonly number[], place?: Many<Place | Ready> | string | { readonly apart?: number }): Work {
    used(what, place);
    if (hasApart(place) && !numbers(what, 2)) throw new Error('`apart` goes with a spot: photo.find([x, y], {apart: 20}) is what hangs together with it, as far as its color may lie off.');
    // Under front 4 an outline is one without its words, and so is a box where no desk looks into it.
    if (Array.isArray(what) && place === undefined && this.#shop.front === 4 && (isOutline(what) || (numbers(what, 4) && !this.#shop.kit.desk))) return this.next(async (state) => { const on = await this.thing(state, THE_THING, what as unknown as Place); return { ...state, ...NOWHERE, doubt: doubtIn(on, THE_THING, (one) => this.toldIn(state, one)), isOld: false, on }; }, { isWhere: true, isAnew: true });
    // At the desk a box or a spot is enough, with the color it has where that helps.
    if (Array.isArray(what)) return this.next(async (state) => { const { desk } = this.#shop.kit, at = what as readonly number[]; if (numbers(at, 2) && (!desk || hasApart(place))) return { ...state, ...NOWHERE, isOld: true, on: await this.atSpot(state, at, place) }; if (!desk || ![2, 4].includes(at.length)) throw new Error("find('the jar with its lid', [left, top, right, bottom]) needs to know what is there, too."); return { ...state, ...NOWHERE, isOld: true, on: await this.atDesk(state, at, typeof place === 'string' ? place : null) }; }, { isWhere: true, isAnew: true });
    if (typeof what !== 'string') return this.next(async (state) => ({ ...state, soft: 0, isShare: false, isOnly: false, isColored: false, off: null, doubt: null, called: null, isOld: true, on: await this.ready(state, what as Ready) }), { isWhere: true, isAnew: true });
    const called = shortly(what);
    // Under front 4 the one thing of a photo needs no box.
    if (place === undefined && this.#shop.front === 4) return this.next(async (state) => { const main = await this.withThing({ ...state, ...NOWHERE }, 'find'); if (!main.on) throw new Error(`find('${what}', place) needs to know where: a box around all of it as you see it on the small picture, photo.find('${what}', [left, top, right, bottom]).`); return { ...main, called }; }, { isWhere: true, isAnew: true });
    return this.next(async (state) => { const on = await this.thing(state, what, place as Many<Place | Ready>); return { ...state, soft: 0, isShare: false, isOnly: false, isColored: false, off: null, doubt: doubtIn(on, called, (place) => this.toldIn(state, place)), called, isOld: false, on }; }, { isWhere: true, isAnew: true, ...(this.before ? {} : { named: [what, place as Many<Place | Ready>] as const }) });
  }
  /** Under front 3 a place at the desk is one in the photo's own pixels; under front 4 it counts as everywhere, and so does what is told of the thing. */
  private atDesk(state: State, place: readonly number[], color: string | null): Promise<Mask> {
    const { given, lost, photo, way } = state, { desk, seen } = this.#shop.kit, isUnit = this.#shop.front === 4;
    if (lost && isUnit) throw new Error(LOST);
    const at = isUnit ? call(seen, given, place) as readonly number[] : place, own = isHere(way) ? at : at.length === 2 ? pointBy(way, at) : placeBy(way, at) as number[];
    return isUnit ? desk!.findAt(photo, own, color, (one) => this.toldIn(state, one)) : desk!.findAt(photo, own, color);
  }
  /** What hangs together with a spot: with `apart` as a mask floods from it, else what the desk's `find` takes for the thing there. */
  private async atSpot(state: State, spot: readonly number[], given: unknown): Promise<Mask> {
    const { lost, photo, way } = state, many = this.#shop.kit.found?.length ?? 0;
    if (lost) throw new Error(LOST);
    if (many && spot.every((one) => Number.isInteger(one) && one > 0 && one <= many)) throw new Error(`find([${spot.join(', ')}]): two numbers are a spot, [x, y], and this one lies in the very corner of the photo. What was found, by its numbers: photo.find(${spot[0]!.toString()}).join(${spot[1]!.toString()}).`);
    const read = call(this.#shop.kit.seen, state.given, spot) as readonly number[], [x, y] = (isHere(way) ? read : pointBy(way, read)).map((one, n) => Math.min((n ? photo.height : photo.width) - 1, Math.max(0, Math.round(one)))) as [number, number];
    if (hasApart(given)) return maskOf(photo).flood([x, y], given);
    // What the desk prints of a find counts the photo's own pixels, and the road counts the photo as it was seen: here it is not told.
    try { return await foundIn(photo, [x, y], typeof given === 'string' ? given : null, () => undefined, this.#shop.front === 4 ? (one) => this.toldIn(state, one) : undefined); } catch (error) { throw error instanceof Error ? new Error(`${error.message.split(SPOTS_WAYS)[0]!.trim()} ${LINES_SPOT}`, { cause: error }) : error; }
  }
  /** What has this color: in a place, else in what the line is for already, else everywhere. */
  part(color: string, place?: Many<Place | Ready>): Work {
    used(place);
    return this.next(async (state) => {
      const { photo } = state, where = place === undefined ? isCut(state.on) ? this.cutThing(state, 'part') : state.on : isPlace(place) && this.list<Place | Ready>(place).length === 1 ? this.inPhoto(state, place, 'part') : (await this.masked(state, place)).cut('the place');
      try { const on = call(this.#shop.kit.partOf, photo, where, color); return { ...state, soft: 0, isShare: false, isOnly: false, isColored: true, off: null, doubt: state.doubt ?? null, isOld: false, called: `what was ${color}`, on: this.#shop.front === 4 ? withSides(photo, on) : on }; } catch (error) { throw isThing(where) ? error : new Error(`${(error as Error).message} In a line: .find('the shoe', [left, top, right, bottom]).part('${color}') looks only on that thing.`, { cause: error }); }
    }, { isWhere: true });
  }
  /** The next steps change nothing outside of this place; by a rule of one's own only so much as it says. What is there already is narrowed by it. */
  only(place: Many<Place | Ready> | Share, { soft = 0 }: { readonly soft?: number } = {}): Work {
    used(place);
    return this.next(async (state) => {
      const { on, photo } = state, isRule = typeof place === 'function', given = isRule ? sharedOut(photo, place) : isPlace(place) ? this.inPhoto(state, place, 'only') : await this.masked(state, place);
      if (on === null) return { ...state, soft, isColored: false, off: null, isShare: isRule || !isPlace(place), isOnly: true, called: null, isOld: true, on: given };
      const was = maskOf(photo, on), by = maskOf(photo, given), now = new Mask(photo, was.data.map((much, p) => Math.round(much * by.data[p]! / 255)));
      if (!now.box.right) throw new Error(`Nothing of ${state.called ? `“${state.called}”` : 'what the line is for'} lies in that place, and \`only\` narrows what is there. For the place by itself begin anew: photo.only(place).`);
      const off = new Mask(photo, was.data.map((much, p) => much - now.data[p]!));
      return { ...state, soft: Math.max(soft, state.soft), isShare: isRule || state.isShare === true, isOnly: true, off: state.off ? maskOf(photo, state.off).join(off) : off, isOld: true, on: now };
    }, { isWhere: true });
  }
  join(other: Many<Ready | Place>): Work {
    used(other);
    if (this.#shop.front === 3) return this.shaped(async (mask, state) => mask.join(await this.masked(state, other)));
    return this.next(async (state) => {
      if (!state.on) throw new Error('This step needs something to work on: found[2], or .find(…) before it.');
      const { photo } = state, own = maskOf(photo, state.on), all = await Promise.all(this.list<Ready | Place>(other).map(async (one) => ({ mask: await this.masked(state, one), isThing: isReady(one) }))), mask = all.reduce((sum, one) => sum.join(one.mask), own);
      return { ...state, isOld: true, doubt: null, on: mask, joined: { of: mask, all: [...(state.joined?.of === state.on ? state.joined.all : [{ mask: own, isThing: true }]), ...all] } };
    }, { isWhere: true });
  }
  /** On its own: all but that. */
  without(other: Many<Ready | Place>): Work { used(other); return this.next(async (state) => { const { on, photo } = state, off = await this.masked(state, other); return { ...state, isOld: true, off: state.off ? maskOf(photo, state.off).join(off) : off, doubt: null, on: maskOf(photo, on ?? [0, 0, photo.width, photo.height]).without(off) }; }, { isWhere: true }); }
  grow(px: number): Work { return this.shaped((mask, state) => mask.grow(this.inPixels(state, px)), {}, 'grow'); }
  shrink(px: number): Work { return this.shaped((mask, state) => mask.shrink(this.inPixels(state, px)), {}, 'shrink'); }
  /** Its rim laid anew along the edge in the photo, at most so many pixels off. */
  rim(px: number = RIM[this.#shop.front]): Work { return this.shaped((mask, state) => { const { photo } = state; return new Mask(photo, alongEdge(photo, mask.data, photo, this.inPixels(state, px), { left: 0, top: 0, right: photo.width, bottom: photo.height }, 1)); }, {}, 'rim'); }
  /** Its rim fades out over so much: the next steps take there as much as the place says. */
  soften(px?: number): Work { return this.shaped((mask, state) => mask.soften(px === undefined && this.#shop.front === 4 ? Math.max(1, this.inPixels(state, FEATHER)) : this.inPixels(state, px!)), { isShare: true }, 'soften'); }
  smooth(px: number): Work { return this.shaped((mask, state) => mask.smooth(this.inPixels(state, px)), {}, 'smooth'); }
  fillHoles(): Work { return this.shaped((mask) => mask.fillHoles(), {}, 'fillHoles'); }
  biggest(many = 1): Work { return this.shaped((mask) => mask.biggest(many), {}, 'biggest'); }
  withoutThin(px: number): Work { return this.shaped((mask, state) => mask.withoutThin(this.inPixels(state, px)), {}, 'withoutThin'); }
  letters(px?: number): Work { return this.shaped((mask, state) => mask.letters(px === undefined ? undefined : this.inPixels(state, px))); }

  /** `color`: one color, or a rule: `x` and `y` go from 0 to 1 over the thing. `finish`: the surface it has then. */
  color(color: string | ColorRule, how: { readonly keep?: Many<Stays>; readonly all?: boolean; readonly finish?: FinishOf } = {}): Work {
    const { all = false, finish, keep } = how, isRule = typeof color === 'function', surface = typeof finish === 'string' ? `, ${FINISHES[finish]}` : finish ? ', with another surface' : '';
    used(keep);
    const colored = async (state: State): Promise<Made> => {
      const { isColored = false, on, soft } = state, given = state.photo;
      if (!on) throw new Error("color needs to know of what: photo.find('the jar', [left, top, right, bottom]).color('#2f6b46'), or part or only.");
      const stays = { ...await this.stays(state, keep, 'color'), ...(finish === undefined ? {} : { finish }) }, { cut, recolor } = this.#shop.kit, things = (stays.keep ?? []).filter((one) => typeof one !== 'string'), kept = things.length ? maskOf(given, things) : null;
      const photo = all ? oneTone(given, (kept ? maskOf(given, on).without(kept) : maskOf(given, on)).data) : given;
      let made: Picture;
      const { isShare = false } = state, whole = on instanceof Mask ? (isShare ? new Mask(photo, on.data.map((value) => (value ? 255 : 0))) : maskOf(photo, on)).cut(state.called ?? 'the thing') : isThing(on) ? taken(on) : on;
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
    };
    return this.checked((called) => `${called} ${isRule ? 'has its new colors' : `is ${color}`} now${surface}`, async (was) => {
      const state = await this.withThing(was, 'color'), { joined, on, photo } = state, pieces = !isRule && joined && joined.of === on ? joined.all : [], things = pieces.filter(({ isThing: isOne }) => isOne), places = pieces.flatMap(({ isThing: isOne, mask }) => (isOne ? [] : [mask]));
      if (things.length < 2) { const made = await colored(state); this.tellLeft(state, made.photo, places, String(color)); return made; }
      // Whole things have a color each: one after the other, or only that of the largest would change. What was added as a place belongs to the first.
      const wrong: string[] = [];
      let now = photo, before: Mask | null = null;
      for (const { mask } of things) {
        const whole: Mask = before ? mask : places.reduce((all, one) => all.join(one), mask), own: Mask = before ? whole.without(before) : whole;
        before = before ? before.join(whole) : whole;
        if (!own.size) continue;
        const made = await colored({ ...state, photo: now, on: own, joined: undefined });
        now = made.photo; wrong.push(...made.wrong ?? []);
      }
      this.tellLeft(state, now, places, String(color));
      return { photo: now, parts: { mask: on as Mask }, wrong };
    }, { takesThing: true });
  }
  /** A place that was joined to a thing and has a color of its own stays as it is when the thing gets another one: said, for it was meant to go along. */
  private tellLeft({ photo }: State, made: Picture, places: readonly Mask[], color: string): void {
    for (const { box, data } of places) {
      let all = 0, same = 0;
      for (let p = 0; p < data.length; p += 1) if (data[p]! > 127) { all += 1; if ([0, 1, 2].every((c) => Math.abs(photo.data[p * 4 + c]! - made.data[p * 4 + c]!) <= AS_IT_WAS)) same += 1; }
      if (all && same > all * MOST_LEFT) this.about(() => this.#shop.kit.doubt?.(`recolor: what was joined at ${toldPlace(box, photo, this.#shop.unit)} has a color of its own and stayed as it was. By itself: photo.only(${toldPlace(box, photo, this.#shop.unit)}).recolor('${color}').`));
    }
  }
  light(by: number | { readonly white: Place | Ready } | { readonly warmer: number }): Work {
    const isWarmth = typeof by === 'object' && 'warmer' in by, white = typeof by === 'object' && 'white' in by ? by.white : undefined;
    if (isWarmth && white !== undefined) throw new Error('light takes {white} or {warmer} and not both: first .light({white: place}), then .light({warmer: 0.3}).');
    used(white);
    if (this.#shop.front === 4 && typeof by !== 'number' && !isWarmth && white === undefined) throw new Error('light takes a number from -1 to 1, photo.light(0.4), or {white: place}, a place that is white in truth.');
    return this.makes(this.#shop.front === 4 && by === 0 ? 'its light is as it was' : typeof by === 'number' ? (by > 0 ? 'it is lighter now' : 'it is darker now') : isWarmth ? (by.warmer > 0 ? 'its light is warmer now' : 'its light is cooler now') : 'the tint is gone', async (state) => {
      const { kit } = this.#shop, { on, photo } = state, how = typeof by === 'number' ? { by } : isWarmth ? by : { white: isPlace(white) || !(isReady(white) || Array.isArray(white)) ? this.inPhoto(state, white!, 'light({white: place})') : innerBox(await this.masked(state, white as Many<Ready | Place>)) };
      if (!on) return this.about(() => call(kit.fixLight, photo, how));
      if (typeof by !== 'number') return laidOver(photo, this.about(() => call(kit.fixLight, photo, how)), this.cover(state));
      // Of the place alone, or the light of all the rest would decide how much.
      const { box } = maskOf(photo, on), part = this.about(() => call(kit.fixLight, call(kit.cut, photo, box), how));
      return laidOver(photo, pastedIn(photo, part, box), this.cover(state));
    });
  }
  /** On a new ground, in its place and size; with `size` in the middle of a picture of that size. */
  ground(what: GroundOf, how: Omit<GroundHow, 'at' | 'shadow'> & More4<Work>['ground'] & { readonly clear?: Many<Place | Ready> } = {}): Work {
    this.takes(what); used(how.clear);
    const isPlain = typeof what === 'string' && !IS_NAME.test(what);
    const { at: stands, clear, fills, on, reflection = 0, shadow: shade, size: asked, open: isOpen } = how, isFour = this.#shop.front === 4;
    // Said as `shadow` takes it: how dark, how soft, from where.
    const cast = isFour && isHow(shade) ? shadowIn(shade, 'background: shadow') : null;
    if (isFour && typeof shade === 'string') throw new Error("background: shadow takes true, false, how strong it is from 0 to 1, or {strength: 0.6, soft: 0.5, from: 'left'}.");
    if (cast && (cast.right !== undefined || cast.down !== undefined)) throw new Error("background: its shadow lies on the ground, so it takes {strength, soft, from}, and no right or down: {shadow: {strength: 0.6, from: 'left'}}. A drop shadow is a step of its own behind it: .shadow({right: 10, down: 10}).");
    if (isOpen && !isSetAnew(this.#shop.kit.leftOpen, isOpen)) this.#shop.kit.note?.('{open} changes nothing here, and that is right: the thing stays where and as large as it was. It counts only for a wish over one photo that asks for a plain new ground and nothing else, with the thing named as in the wish.');
    effectIn('background: reflection', reflection, 'It is how strong the mirror image below the thing is: 0.35 is a polished table, 1 a mirror.');
    return this.next(async (was, { hasWords }) => {
      const main = await this.withThing(was, 'ground'), state: State = main.onGround ? { ...main, wrong: main.wrong.filter((one) => !main.onGround!.includes(one)) } : main;
      if (isFour) {
        if (fills !== undefined) inRange(fills, 0.01, 1, 'background: fills', 'It is how much of the height of the picture the thing takes: 0.8.');
        if (typeof shade === 'number') inRange(shade, 0, 1, 'background: shadow', 'It is how strong the shadow is: 0.5 is half of it, false none.');
      }
      const { called, photo, way } = state, { kit } = this.#shop, thing = this.cutThing(state, 'ground'), isClear = what === 'transparent', said = [...state.said, sentence(isClear ? `${called ?? 'it'} has no ground any more` : isPlain ? `${called ?? 'it'} is on a plain ground now, ${what}` : `${called ?? 'it'} is on a new ground now`)];
      const isSet = asked !== undefined || fills !== undefined || stands !== undefined, anew = isSetAnew(kit.leftOpen, isOpen) && isPlain && !isClear && !isSet && !hasWords && clear === undefined ? setAnew({ ...photo, left: 0, top: 0 }, [{ ...thing, left: thing.left - (photo.left || 0), top: thing.top - (photo.top || 0) }]) : null, size = asked === undefined ? { width: photo.width, height: photo.height } : pixelsOf('ground', asked, this.sizedBy(photo)), where = isFour ? spotIn('background', stands, size, this.#shop.unit, { is: 'at is where the middle of its foot stands', isExact: Array.isArray(asked) }) : stands as readonly [number, number] | undefined, at = anew ? anew[0] as Thing : isSet ? this.stood(thing, size, hasWords, { fills, at: where }) : thing, isRecipe = this.#shop.unit === 'recipe 4';
      // What the photo ends at the bottom has its foot outside: it lies there, with a soft edge of shade all around.
      const hasNoFoot = thing.cutOff?.includes('bottom') === true && on !== 'wall', under = shade === false || on === false ? false : hasNoFoot ? this.#shop.front === 3 && isSet && on === undefined && 'wall' : on ?? 'floor', layers: { ground?: Picture; shadow?: Picture; thing?: Picture } = {};
      const below = isPlain || typeof what === 'function' ? null : await this.#shop.pictured(what), dark = typeof shade === 'object' && !cast ? await this.#shop.pictured(shade) : null;
      if (!isClear) layers.ground = below ? call(kit.resize, below.photo, { ...size, fit: 'cover' }) : typeof what === 'function' ? drawnBy(size.width, size.height, what) : call(kit.fill, size.width, size.height, what as string);
      if (dark) layers.shadow = dark.photo; else if (!isClear && under) { const own = !cast && on === undefined && at === thing && !hasNoFoot && liesInPhoto(photo, thing, 2) ? ownShadow({ ...photo, left: 0, top: 0 }, [{ ...thing, left: thing.left - (photo.left || 0), top: thing.top - (photo.top || 0) }]) : null, drawn = own && 'shadow' in own ? own.shadow : call(kit.shadow, at, { on: under, ...(cast ? castBy(cast, at, unitOf(size, this.#shop.unit)) : {}) }); if (own) said.push(sentence('shadow' in own ? 'its shadow is the photo’s own' : `its shadow is a new one: ${own.why}`)); layers.shadow = diesOut(typeof shade === 'number' ? thinner(drawn, Math.min(1, Math.max(0, shade))) : cast?.strength !== undefined ? thinner(drawn, cast.strength) : drawn, at, size, under); }
      const ink = inkBox(thing)!, scale = at === thing ? 1 : at.width / (ink.right - ink.left), now = inkBox(at)!, much = Math.max((now.right - now.left) / size.width, (now.bottom - now.top) / size.height);
      const open = clear === undefined ? null : seeThrough(photo, thing, await this.masked(state, clear));
      // Its size and its shadow are those of the whole thing, or a clear rim would set it down elsewhere.
      layers.thing = !open?.share ? at : at === thing ? open.thing : markStood({ ...at, data: call(kit.resize, call(kit.cut, { ...open.thing, left: 0, top: 0 }, { left: ink.left - thing.left, top: ink.top - thing.top, right: ink.right - thing.left, bottom: ink.bottom - thing.top }), { width: at.width, height: at.height, fit: 'stretch' }).data });
      const doc = call(kit.newFile, size);
      for (const [name, layer] of Object.entries(layers)) { if (name === 'thing' && reflection) { const mirror = mirrorBelow(kit.px, at, reflection); (layers as Record<string, Picture>)['reflection'] = mirror; doc.add(mirror, { name: 'reflection' }); } doc.add(layer, { name }); }
      // Asked for in so many words: smaller is not what they said. In a recipe the other photos of the folder say how large, so it is made as large as it can be, and told.
      const wanted = fills ?? (isRecipe && isSet ? (hasWords ? FILLS_BELOW_WORDS : FILLS) : 0), small = much < wanted * NEARLY ? `${called ?? 'The thing'} fills only ${Math.round(much * 100).toString()} % of the picture and not ${Math.round(wanted * 100).toString()} %: the photo has no more pixels of it, larger it would get soft.` : null, wrong: string[] = [];
      if (small) this.about(() => kit.doubt?.(small));
      // One pixel is only the rounding of its size and its place, where it goes from edge to edge.
      const past = (by: number): number => (by > 1 ? by : 0), out = this.#shop.front === 4 && stands ? leavesAt({ left: past(-now.left), top: past(-now.top), right: past(now.right - size.width), bottom: past(now.bottom - size.height) }, { ...at, width: now.right - now.left, height: now.bottom - now.top }, thing.cutOff ?? []) : null;
      if (out) wrong.push(`${out}, and is cut off there: another place in {at}, or a smaller {fills}.`);
      if (open && !open.share) wrong.push('Nothing could be made clear at the place of `clear`, so the old ground is still seen in it: the ground around it is not even, or what lies there is solid. Put the place around the clear part alone, or leave `clear` out.');
      if (state.hasLaid) wrong.push('What was written or placed on the photo before lies under the new ground and is gone. A new ground comes first in a line, and the words behind it: found[1].background(…).text(…).');
      wrong.push(...below?.wrong ?? [], ...dark?.wrong ?? []);
      return { ...this.told(state, true, wrong), said, on: at, onGround: undefined, worn: undefined, hasLaid: false, isOld: false, isShare: false, isOnly: false, photo: doc.draw(), parts: layers, way: at === thing ? way : thenBy(way, shiftedBy(at.left - ink.left * scale, at.top - ink.top * scale, scale)) };
    }, { isChange: true });
  }
  /** Large in the middle. A side where the photo ended it lies on that edge of the picture, or one would see the cut. */
  private stood(thing: Thing, { height, width }: { readonly width: number; readonly height: number }, hasWords: boolean, { at: where, fills: most }: { readonly fills?: number | undefined; readonly at?: Corner | readonly [number, number] | undefined }): Thing {
    const { kit } = this.#shop, ends = (side: string): boolean => thing.cutOff?.includes(side) === true, shape = thing.width / thing.height, fills = most ?? (hasWords ? FILLS_BELOW_WORDS : FILLS), isFour = this.#shop.front === 4;
    const tall = Math.round(ends('top') && ends('bottom') ? height : ends('left') && ends('right') ? width / shape : Math.min(fills * height, most !== undefined && this.#shop.unit !== 'recipe 4' ? tallestAsked(thing) : call(kit.tallest, thing), (most ?? FILLS) * width / shape)), wide = tall * shape, room = Math.min(width, height) * CORNER;
    // In a corner it stands a little off the edges.
    const at = typeof where !== 'string' ? where : [where.includes('left') ? (room + wide / 2) / width : where.includes('right') ? 1 - (room + wide / 2) / width : undefined, where.includes('top') ? (room + tall) / height : where.includes('bottom') ? 1 - room / height : undefined] as const;
    // Under front 4 the edge where the photo cut it counts before `at`: a person who ends at the hips stands on the lower edge, never above it.
    const across = isFour && (ends('left') || ends('right')) ? undefined : at?.[0], down = isFour && (ends('bottom') || ends('top')) ? undefined : at?.[1], sharpest = this.#shop.unit === 'recipe 4' ? call(kit.tallest, thing) : Infinity;
    let whole: Thing = thing;
    // From one edge to the other it can be no smaller, or one would see where the photo ended.
    if (tall > sharpest) { this.about(() => kit.doubt?.(`${thing.name ?? 'The thing'} goes from one edge of the photo to the other, so it is enlarged ${(tall / sharpest * MOST_ENLARGED).toFixed(1)} times and soft.`)); whole = { ...thing, ...enlargeWithDetail(thing, { width: Math.round(thing.width * tall / thing.height), height: tall }) }; }
    return this.about(() => call(kit.stand, whole, { centerX: Math.round(across !== undefined ? across * width : ends('left') ? wide / 2 : ends('right') ? width - wide / 2 : width / 2), foot: down !== undefined ? Math.round(down * height) : ends('bottom') ? height : ends('top') ? tall : Math.round(hasWords ? Math.max(tall, FOOT_BELOW_WORDS * height) : (height + tall) / 2), height: tall }));
  }
  /** The photo that a shape is counted on: in a recipe of front 4 the same one for all. */
  private sizedBy(photo: Picture): { readonly width: number; readonly height: number } { return this.#shop.unit === 'recipe 4' ? this.#shop.kit.usual ?? USUAL : photo; }
  /** What was found beside it. */
  private async beside({ photo, way }: State, mask: Mask): Promise<readonly Mask[]> {
    const { found = [] } = this.#shop.kit;
    return found.length && isHere(way) && !this.source.isMade ? besideOne(photo, mask, (await Promise.all(Array.from({ length: found.length }, (_, n) => found[n + 1]!.mask))).filter(({ height, width }) => width === photo.width && height === photo.height)) : [];
  }
  /** Out of focus: all but `keep`, or only the place or the thing that the line is for. */
  blur(much: number, { keep, ...how }: { readonly keep?: Many<Stays>; readonly depth?: boolean | number } = {}): Work {
    used(keep);
    return this.checked((called, { isOnly = false, off, on }) => (keep !== undefined ? 'what is around it is out of focus now' : isCut(on) && !isOnly && !off ? `${called} itself is out of focus now, and all around it is as it was` : 'it is out of focus now'), async (state) => {
      const { off, on, photo } = state;
      const all = [...(await this.stays(state, keep, 'print')).keep ?? [], ...(off ? [off.cut('what stays')] : [])], cover = on === null ? null : this.cover(state);
      // All but the thing, as `without` has it, is no place of its own: the rim is the one of the thing.
      const isRest = cover !== null && !state.soft && off?.data.length === cover.length && cover.every((one, p) => one + off.data[p]! > 250);
      const { misfits, ...made } = this.about(() => call(this.#shop.kit.blur, photo, much, { ...how, ...(all.length ? { keep: all } : {}), ...(cover && !isRest ? { on: new Mask(photo, cover) } : {}) }));
      return { photo: made, parts: {}, wrong: misfits.map(sentence) };
    });
  }
  /** The thing in its own photo, set anew with its shadow. */
  private set(step: string, says: string, how: (state: State) => MoveHow): Work {
    return this.next(async (was) => {
      const state = await this.withThing(was, step), { called, photo, said } = state, thing = this.cutThing(state, step), beside = await this.beside(state, maskOf(photo, thing)), made = await this.about(() => call(this.#shop.kit.moved, photo, thing, { ...how(state), ...(beside.length ? { keep: beside } : {}) })), { data, height, misfits, parts, width } = made;
      return { ...this.told(state, true, misfits.map(sentence)), photo: { ...photo, data, height, width }, parts, on: parts.thing, off: null, isOld: false, isShare: false, isOnly: false, said: [...said, sentence(`${called ?? 'it'} ${says}`)] };
    }, { isChange: true });
  }
  scale(times: number): Work { return this.set('scale', times > 1 ? 'is larger now' : 'is smaller now', () => ({ scale: times })); }
  move(right: number, down = 0): Work { return this.set('move', 'stands elsewhere now', (state) => ({ by: [this.inPixels(state, right), this.inPixels(state, down)] })); }
  /** `where`: what goes, a place, a number, a mask, or a list of them; without one, what the line is for. */
  away(given?: Many<Place | Ready> | { readonly keep?: Many<Stays> }, how: { readonly keep?: Many<Stays> } = {}): Work {
    if (given && !Array.isArray(given) && !isPlace(given) && !isReady(given)) return this.away(undefined, given as typeof how);
    const where = given as Many<Place | Ready> | undefined;
    used(where, how.keep);
    const { keep } = how, places = where === undefined ? null : this.list<Place | Ready>(where);
    return this.checked('it is gone, and the ground goes on there', async (state) => {
      const { on, photo } = state, { clear } = this.#shop.kit;
      const goes: On | readonly On[] | null = places ? await Promise.all(places.map((one) => (isReady(one) ? this.ready(state, one) : this.inPhoto(state, one, 'away(place)')))) : on;
      if (!goes) throw new Error('away needs to know what goes: photo.away([[x, y], [x, y], …]), an outline close around it and its shadow, or a list of places.');
      // What was found by its number is known to the pixel. What was found beside it stays, asked for or not.
      if (goes instanceof Mask || (places && (goes as readonly On[]).some((one) => one instanceof Mask))) {
        const all = (some: readonly unknown[]): Mask => some.map((one) => maskOf(photo, one)).reduce((sum, one) => sum.join(one)), mask = all(places ? goes as readonly On[] : [goes]);
        const stays = [...(await this.stays(state, keep)).keep ?? [], ...await this.beside(state, mask)];
        const kept = stays.length ? all(stays) : null;
        return { ...await awayChecked(photo, mask, { kept, wider: this.inPixels(state, WIDER[this.#shop.front]) }, (now) => call(clear, photo, now, kept ? { keep: kept } : {})), parts: { mask } };
      }
      const mask = maskOf(photo, goes), stays = await this.stays(state, keep), kept = stays.keep?.length ? maskOf(photo, stays.keep) : null;
      return { ...await awayChecked(photo, mask, { kept, wider: this.inPixels(state, WIDER[this.#shop.front]) }, (now) => call(clear, photo, now !== mask ? now : isThing(goes as On) ? taken(goes as Thing) : goes, stays)), parts: { mask } };
    }, { takesThing: places === null });
  }
  /** `logo`: a file, or a picture that the program's own code or a line made. */
  print(logo: string | Picture | Work, corners: Outline, how: PrintHow<Work> = {} as PrintHow<Work>): Work {
    this.takes(logo); used(how.keep);
    return this.checked('it is printed on now', async (state) => {
      const face = this.inPhoto(state, corners, 'print') as Outline, { photo: print, wrong = [] } = await this.#shop.pictured(logo), stays = await this.stays(state, how.keep, 'print'), made = this.about(() => call(this.#shop.kit.printOn, state.photo, print, face, { ...how, ...stays }));
      const checked = printChecked(state.photo, made, face, Array.isArray(how.at) ? how.at as readonly [number, number] : null);
      return { ...checked, wrong: [...checked.wrong, ...wrong], parts: {} };
    });
  }
  write(lines: string | readonly string[], how: Omit<WriteHow<Work>, 'at'> & Omit<More4<Work>['write'], 'at'> & { readonly at?: WriteHow<Work>['at'] | More4<Work>['write']['at'] } = {}): Work {
    used(how.keep);
    const words = `“${[lines].flat(2).join(' ')}”`;
    if (this.#shop.front === 4) return this.writes(lines, how, words);
    return this.makes(`${words} is on it now`, async (state) => {
      const { on, photo } = state;
      // The thing the line is for stays free by itself, also where it stands now on a ground of another size.
      if (how.keep === undefined && !isCut(on)) throw new Error("write needs `keep`, what the words may not lie on, as you see it: photo.write('Sale', {keep: [left, top, right, bottom]}), a list of places, or [] when the photo is only ground.");
      const { size, ...rest } = how;
      if (size !== undefined && how.as !== 'strip') throw new Error("size belongs to {as: 'strip'}: there it is the size of the whole picture with its strip. For another size of the photo: .fit([1200, 1200]) before the words.");
      return call(this.#shop.kit.write, photo, lines, { ...rest, ...(size === undefined ? {} : pixelsOf('write', size, photo)), ...(how.keep === undefined ? { keep: [on instanceof Mask ? on.cut('the thing') : isThing(on) ? taken(on) : on] } : await this.stays(state, how.keep)) });
    }, { isWords: true });
  }
  /** Under front 4: also by a thing, bold, and known by itself for the step behind it. */
  private writes(lines: string | readonly string[], how: Parameters<Work['write']>[1] & object, words: string): Work {
    const { at, bold, keep, size, ...rest } = how, by = besideOf<Work>(at, 'text');
    if (Array.isArray(at)) throw new Error("text: at is 'top', 'top right', 'middle' and so on, or a side of a place, and no spot: {at: {under: found[1]}}, and {at: {on: [left, top, right, bottom]}} for a box of your own.");
    if (by && by.where !== true) used(by.where);
    if (size !== undefined && how.as !== 'strip') throw new Error("size belongs to {as: 'strip'}: there it is the size of the whole picture with its strip. For another size of the photo: .fit([1200, 1200]) before the words.");
    if (by && how.as === 'strip') throw new Error("A strip lies under the whole photo, so it takes no place by a thing. Words by a thing: photo.text('Sale', {at: {under: found[1]}}).");
    if (by?.side === 'behind' && !['title', undefined].includes(how.as)) throw new Error("Words behind a thing are a title, large: photo.text('SALE', {at: {behind: found[1]}}).");
    if (bold !== undefined && (typeof bold !== 'boolean' || !['title', 'caption', undefined].includes(how.as))) throw new Error('bold is true or false, and for a title or a caption: a badge, a price and a tag have their own weight.');
    return this.next(async (state) => {
      const { on, photo, said } = state, set = by && await this.placeBeside(by.where === true ? await this.withThing(state, 'write') : state, by.where, 'text'), behind = by?.side === 'behind' ? set : null, near = by && by.side !== 'behind' ? { side: by.side, box: set!.box } : null;
      const known = keep === undefined && !near && !behind && !isCut(on) ? await this.standing(state) : null;
      if (known && !known.length) throw new Error("write needs `keep`, what the words may not lie on, as you see it: photo.write('Sale', {keep: [left, top, right, bottom]}), a list of places, or [] when the photo is only ground.");
      const stays = known ? { keep: known } : keep === undefined ? { keep: behind ? [] : near ? (near.side === 'on' ? [] : [near.box, ...await this.besides(state, near.box)]) : [on instanceof Mask ? on.cut('the thing') : isThing(on) ? taken(on) : on] } : await this.stays(state, keep);
      const options = { ...rest, ...(bold ? { bold } : {}), ...(typeof at === 'string' ? { at } : {}), ...(near ? { near } : {}), ...(behind ? { behind, others: (await this.foundHere(state)).map(({ mask }) => mask).filter(({ box, data }) => edgeShare(photo, data, box) >= SURE) } : {}), ...(size === undefined ? {} : pixelsOf('write', size, photo)), ...stays };
      const write = (more: object = {}): Picture => { try { return call(this.#shop.kit.write, photo, lines, { ...options, ...more }); } catch (error) { throw error instanceof NoRoomBehind ? new Error(`There is no room for ${words} behind ${this.calledBeside(state, by?.where)}: large words would be hidden by it, or stand free above it. Give it more ground first, photo.fit('story') or another shape, or set it smaller, .background(color, {fills: 0.55, at: 'bottom'}); or shorten the words.`, { cause: error }) : noRoomFor(error, words, this.calledBeside(state, by?.where), this.inPixels(state, 1)); } };
      const written = write() as Picture & { readonly misfits?: readonly string[] };
      return { ...this.told(state, false, (written.misfits ?? []).map(sentence)), photo: written, parts: {}, isOld: true, said: [...said, sentence(`${words} is on it now`)], ...(how.as === 'strip' ? {} : { laid: () => { let two: Subject | null = null; write({ apart: (made: Subject) => { two = made; } }); return two!; } }) };
    }, { isWords: true, isLaid: true, isChange: true });
  }
  /** What words or a picture are set against. */
  private async placeBeside(state: State, where: Many<Ready | Place> | true, called: string): Promise<Mask> {
    const { on, photo } = state;
    if (where === true && !on) throw new Error(`${called}: {under: true} is what the line is for, and it is for the whole photo. Name the thing: {at: {under: found[1]}}, or found[1].${called}(…).`);
    const mask = where === true ? maskOf(photo, on) : await this.masked(state, where);
    if (!mask.box.right) throw new Error(`${called}: nothing lies in the place that \`at\` names.`);
    return mask;
  }
  /** What is known to stand in this picture: what was set down in it, what was found, or what a set was told of its photo. */
  private async standing(state: State): Promise<readonly (Picture | readonly number[])[]> {
    const { given, lost, photo, placed, way } = state;
    if (lost) return [];
    if (placed) return [...placed.values()].map((one) => standsNow({ given, photo, way }, one).cut('what stays'));
    const there = await this.foundHere(state), box = there.length || this.source.isMade ? null : this.#shop.knows.boxOf(this.source.name());
    return box ? [this.inPhoto(state, box as Place, 'text') as readonly number[]] : there.map(({ mask }) => mask.cut('what stays'));
  }
  private calledBeside(state: State, where: unknown): string { return where === true ? state.called ?? 'it' : 'it'; }
  /** What else was found, as boxes, but nothing that holds most of the photo or most of this place. */
  private async besides(state: State, by: Box): Promise<readonly Box[]> { const { height, width } = state.photo, area = ({ bottom, left, right, top }: Box): number => Math.max(0, right - left) * Math.max(0, bottom - top); return (await this.numbered(state)).map(({ box }) => box).filter((box) => box.right && area(box) < width * height / 2 && area({ left: Math.max(box.left, by.left), top: Math.max(box.top, by.top), right: Math.min(box.right, by.right), bottom: Math.min(box.bottom, by.bottom) }) < area(by) / 2); }
  reword(place: Place | Ready | string, old: string, now?: string): Work {
    if (typeof place !== 'string' || now !== undefined) return this.reworded(place as Place | Ready, old, now!);
    return this.makes(old ? `“${place}” is “${old}” now` : `“${place}” is gone`, (state) => {
      const { on, photo } = state;
      if (!on) throw new Error("reword needs to know where the old words stand: photo.only([left, top, right, bottom]).reword('Amber Vanilla', 'Honey Oat'), the box close around that one line.");
      const box = isCut(on) ? maskOf(photo, on).box : null;
      return this.about(() => call(this.#shop.kit.reword, photo, box ? [box.left, box.top, box.right, box.bottom] : on, place, old));
    });
  }
  private reworded(place: Place | Ready, old: string, now: string): Work { used(place); return this.makes(now ? `“${old}” is “${now}” now` : `“${old}” is gone`, async (state) => { const at = await this.around(state, place, 'reword'); return this.about(() => call(this.#shop.kit.reword, state.photo, at, old, now)); }); }
  /** The whole photo. Behind a thing it is refused, for there it could as well mean the thing alone. */
  turn(degrees: number, { level = false }: { readonly level?: boolean } = {}): Work {
    if (this.note.isWhere && this.#shop.front === 4) {
      if (level) throw new Error('rotate with {level: true} is for the whole photo, and this line is for one thing in it: photo.rotate(0, {level: true}), and .find(…) behind it. The thing alone turns on its foot: found[1].rotate(16).');
      return this.turnedOnFoot(degrees);
    }
    if (this.note.isWhere) throw new Error("turn turns the whole photo, and this line is for one thing in it. The photo: photo.turn(-3, {level: true}), and .find(…) behind it. The thing alone, in code: const thing = (await found[2].mask).cut('the jar'), then turn(thing, 10) and a ground under it.");
    return this.next((state) => {
      const { photo, said, way } = state, { kit } = this.#shop, angle = level ? levelAngle(photo, degrees) : degrees, turned = call(kit.turn, photo, angle), part = hasClear(photo) || angle % 90 === 0 ? null : filledPart(turned, photo), now = { ...(part ? call(kit.cut, turned, part) : turned), left: 0, top: 0 };
      if (level && this.#shop.front === 4 && Math.abs(angle) < LEAST_TURN) return { ...state, said: [...said, sentence('nothing in it stands askew, so it is as it was')] };
      const own = turnedBy(angle, photo, turned), moved = part ? thenBy(own, shiftedBy(-part.left, -part.top)) : own;
      return { ...state, photo: now, parts: {}, way: thenBy(way, moved), isOld: true, on: movedOn(state.on, moved, photo, now), off: null, said: [...said, sentence(`it is turned${level && this.#shop.front === 4 ? ` by ${(Math.round(angle * 10) / 10).toString()} degrees, so that it is level` : ''}${part ? ', and its edges are trimmed so that no corner is empty' : ''}`)] };
    }, { isChange: true });
  }
  /** The one thing that the line is for, turned on the spot where it stands, with a new shadow; the ground behind it is filled as when it is moved. */
  private turnedOnFoot(degrees: number): Work {
    inRange(degrees, -360, 360, 'rotate(degrees)', 'It is clockwise, in degrees: found[1].rotate(16).');
    return this.next(async (state) => {
      const { called, on, photo, said } = state, { kit } = this.#shop;
      if (!isCut(on)) throw new Error('rotate turns the whole photo, or one thing on its foot, and this line is for a place: photo.rotate(-3), found[1].rotate(16).');
      const thing = this.cutThing(state, 'turn'), ink = inkBox(thing)!, foot = ink.bottom - (thing.top), sides = (thing.cutOff ?? []).join(' and the ');
      if (sides) throw new Error(`The photo cuts ${called ?? 'it'} off at the ${sides}, and turned that cut would come into the picture. The whole photo turns: photo.rotate(${degrees.toString()}).`);
      const own = { width: thing.width, height: thing.height, data: thing.data, left: 0, top: 0 }, turned = { ...turnTo(own, degrees), left: 0, top: 0 }, inkNow = inkBox(turned)!, [x] = pointBy(turnedBy(degrees, own, turned), [(ink.left + ink.right) / 2 - thing.left, foot]);
      // Its lowest point stands where its foot stood.
      const now: Thing = { ...turned, left: Math.round((ink.left + ink.right) / 2 - x), top: Math.round(thing.top + foot - inkNow.bottom), foot: thing.top + foot, name: thing.name ?? 'the thing', cutOff: [] };
      const beside = await this.beside(state, maskOf(photo, thing)), bare = await (async () => { try { return { ground: (await call(kit.moved, photo, thing, { by: [1, 0], isQuiet: true, ...(beside.length ? { keep: beside } : {}) })).parts.ground as Picture, wrong: [] }; } catch (error) { return { ground: photo, wrong: [`${(error as Error).message.split(' Larger works on the spot')[0]!} It is turned, and its old place is still seen: a new ground behind this step ends that, .background('#f2f2f0').`] }; } })();
      const shadow = call(kit.shadow, now, { on: 'floor' }), { height, width } = photo, out = leavesAt({ left: -(now.left + inkNow.left), top: -(now.top + inkNow.top), right: now.left + inkNow.right - width, bottom: 0 }, now, []);
      const wrong = [...bare.wrong, ...(out ? [`${out}, and is cut off there: turn it less, or make it smaller first, .scale(0.8).`] : [])];
      return { ...this.told(state, true, wrong), photo: laidAt(laidAt({ width, height, left: photo.left, top: photo.top, data: bare.ground.data }, shadow), now), parts: { ground: bare.ground, shadow, thing: now }, ...(wrong.length ? { onGround: wrong } : {}), on: now, off: null, worn: undefined, isOld: false, isShare: false, isOnly: false, said: [...said, sentence(`${called ?? 'it'} is turned on its foot`)] };
    }, { isChange: true });
  }
  /** The whole photo mirrored. Behind a thing it is refused, as `turn` is. */
  flip(way: 'across' | 'down' = 'across'): Work {
    if (this.note.isWhere) throw new Error('flip mirrors the whole photo, and this line is for one thing in it. The photo: photo.flip(), and .find(…) behind it. The thing alone is code of your own on (await found[2].alone), with a ground under it.');
    if (way !== 'across' && way !== 'down') throw new Error(`flip takes 'across', left and right change places, or 'down', top and bottom, and not ${String(way)}: photo.flip('down').`);
    return this.next((state) => {
      const { off = null, on, photo, said } = state, now = mirrored(photo, way), by = mirroredBy(way, photo);
      return { ...state, photo: now, parts: {}, way: thenBy(state.way, by), isOld: true, on: movedOn(on, by, photo, now), off: movedOn(off, by, photo, now) as Mask | null, said: [...said, sentence(way === 'down' ? 'it is mirrored, top and bottom have changed places' : 'it is mirrored, left and right have changed places')] };
    }, { isChange: true });
  }
  /** A picture laid flat on top: in the corner where the least is going on, unless `at` says where. `keep`: what nothing may lie on. */
  add(picture: string | Picture | Work | PromiseLike<Picture>, how: Omit<AddHow<Work>, 'at'> & Omit<More4<Work>['add'], 'at'> & { readonly at?: AddHow<Work>['at'] | More4<Work>['add']['at'] } = {}): Work {
    const { at, keep, shadow: shade, ...rest } = how, by = this.#shop.front === 4 ? besideOf<Work>(at, 'place') : null, cast = shadowIn(shade, 'place: shadow'), isPlaced = this.#shop.front === 4 && (isPixels(at) || isBoxAt(at)), word = this.#shop.front === 4 ? wordIn(at) : null, where = { ...rest, ...(at === undefined || by || isPlaced ? {} : { at: word ?? at as Exclude<AddHow<Work>['at'], undefined> }) };
    this.takes(picture); used(keep);
    if (by && by.where !== true) used(by.where);
    return this.next(async (state) => {
      const { on, photo, said } = state, { photo: own, wrong = [] } = await this.#shop.pictured(picture), stays = (await this.stays(state, keep)).keep ?? [];
      if (stays.some((one) => typeof one === 'string')) throw new Error('add: `keep` is what nothing may lie on, a number, a find, a place or a mask. A color names none of these.');
      const { kit } = this.#shop, free = { keep: stays.length ? maskOf(photo, stays) : null, found: [...(isCut(on) ? [maskOf(photo, on)] : []), ...await this.numbered(state)] };
      if (this.#shop.front === 3) { const { mask, photo: now, where: lies, wrong: faults } = laidOnTop(photo, own, where, free); return { ...this.told(state, false, [...faults, ...wrong]), photo: now, parts: { mask }, isOld: true, said: [...said, sentence(`${typeof picture === 'string' ? `“${picture}”` : 'the picture'} lies ${lies} now`)] }; }
      const near = by ? { side: by.side, box: (await this.placeBeside(state, by.where, 'place')).box } : undefined;
      // A spot in pixels, or a box, is a place of the photo like any other.
      const spot = isPlaced ? await this.onPhoto(state, at as unknown as readonly number[]) : {};
      let made: OnTop;
      try { made = laidOnTop(photo, own, { ...where, ...spot, ...(near ? { near } : {}), calmest: (size, masks) => calmCorner(kit.px, photo, size, masks) }, free); } catch (error) { throw noRoomFor(error, 'the picture', this.calledBeside(state, by?.where), this.inPixels(state, 1)); }
      const { height, left, top, width } = made.own, out = leavesAt({ left: -left, top: -top, right: left + width - photo.width, bottom: top + height - photo.height }, made.own, []);
      const over = thinner(made.own, how.opacity ?? 1), below = cast && dropped(kit.px, over, cast, this.inPixels(state, 1));
      return { ...this.told(state, false, [...made.wrong, ...(out ? [`${out}, and is cut off there: another place in {at}, or a smaller {fills}.`] : []), ...wrong]), photo: below ? laidBelow({ over, under: photo }, below, photo, false).photo : made.photo, laid: () => ({ over: below ? laidBelow({ over, under: null }, below, photo, false).photo : over, under: photo }), parts: { mask: made.mask }, isOld: true, said: [...said, sentence(`${typeof picture === 'string' ? `“${picture}”` : 'the picture'} lies ${made.where} now`)] };
    }, { isChange: true, ...(this.#shop.front === 4 ? { isLaid: true as const } : {}) });
  }
  /** For `add`: the middle of the picture as shares, or the box it lies in. */
  private async onPhoto(state: State, at: readonly number[]): Promise<{ readonly at: readonly [number, number] } | { readonly within: Box }> {
    if (at.length === 4) return { within: (await this.masked(state, at as unknown as Place)).box };
    const { point: [x, y] } = await this.spot(state, at as readonly [number, number], 'place'), { height, width } = state.photo;
    return { at: [Math.min(1, Math.max(0, x / width)), Math.min(1, Math.max(0, y / height))] };
  }
  /** All that has a number, as it lies in the picture now; none where nobody knows that. */
  private async numbered(state: State): Promise<readonly Mask[]> {
    const many = this.#shop.kit.found?.length ?? 0;
    if (!many || state.lost || this.source.isMade) return [];
    return (await Promise.all(Array.from({ length: many }, (_, n) => this.ready(state, n + 1).catch(() => null)))).flatMap((one) => (one ? [one] : []));
  }
  /** Another format or size: `fit('4:5')`, `fit(1600, 1600)`, or a list of them, each a file of its own. What the line is for stays whole. */
  fit(first: Size | number | readonly Size[], ...rest: readonly (FitHow<Work> | number | undefined)[]): Work {
    const second = typeof rest[0] === 'number' ? rest[0] : undefined, { keep, ...more } = (typeof rest[0] === 'number' ? rest[1] : rest[0]) as FitHow<Work> | undefined ?? {}, size = typeof first === 'number' ? [first, second ?? first] as const : first, isList = Array.isArray(size) && !(size.length === 2 && size.every((one) => typeof one === 'number')), all = (isList ? size : [size]) as readonly Shape[];
    used(keep);
    if (!all.length) throw new Error("fit takes a size or a list of them: photo.fit(['4:5', 'square', 'story']).");
    return this.next(async (state) => {
      const { on, photo, said, way } = state, stays = keep === undefined ? on === null ? undefined : [isCut(on) ? maskOf(photo, on).box : on] : (await this.stays(state, keep)).keep;
      const stands = (shape: Shape): object => (this.#shop.front === 3 || more.at === undefined ? {} : { at: sharesOf(spotIn('fit', more.at, pixelsOf('fit', shape as Size, this.sizedBy(photo)), this.#shop.unit, { is: 'at is where the middle of its foot stands', isExact: Array.isArray(shape) })) });
      const made = all.map((one) => ({ name: nameOfShape(one), photo: this.inOneSize(one, photo, (shape) => this.about(() => call(this.#shop.kit.fit, photo, shape, { ...more, ...stands(one), ...(stays ? { keep: stays } : {}) })), more.weight !== undefined) })), [{ photo: now }] = made as [typeof made[number]], { by, left, top } = now.came, moved = shiftedBy(-left * by, -top * by, by), stops = [...new Set(made.flatMap(({ photo: { stops } }) => stops))];
      const look = [...new Set(made.flatMap(({ photo: { wrong } }) => wrong))].filter((one) => !stops.includes(one));
      return { ...this.told(state, on !== null, stops), photo: now, parts: {}, way: thenBy(way, moved), on: movedOn(on, moved, photo, now), off: null, isOld: true, isShare: false, isOnly: false, said: [...said, ...(isList ? [`There are ${all.length.toString()} formats of it now: ${made.map(({ name }) => name).join(', ')}.`] : [now.said]), ...look], ...(isList ? { formats: made } : {}) };
    }, { isChange: true });
  }
  /** In a recipe of front 4 a shape comes out in the same pixels on every photo; a small one is enlarged to that, and told. */
  private inOneSize(shape: Shape, photo: Picture, fitted: (shape: Shape) => Fitted, isLight: boolean): Fitted {
    if (this.#shop.unit !== 'recipe 4') return fitted(shape);
    const { height, width } = pixelsOf('fit', shape as Size, this.sizedBy(photo)), told = `${width.toString()} by ${height.toString()}`;
    if (isLight) return fitted([width, height]);
    const made = fitted(typeof shape === 'string' && !/^\s*\d{3}/u.test(shape) ? shape : `${width.toString()}:${height.toString()}`), by = width / made.width, size = { width, height };
    if (by > MOST_ENLARGED) this.about(() => this.#shop.kit.doubt?.(`The photo is too small for ${told} pixels, so it is enlarged ${by.toFixed(1)} times and soft.`));
    return { ...made, ...(by > PLAIN_ENLARGED ? enlargeWithDetail(made, size) : call(this.#shop.kit.resize, made, { ...size, fit: 'stretch' })), said: made.said.replace(`${width.toString()}:${height.toString()}`, told), came: { ...made.came, by: made.came.by * by } };
  }
  /** Alone on a picture of a given size, as large as looks even beside the others of a set, and on the line they all stand on. */
  stand(how: StandSetOptions = {}): Work {
    return this.next(async (was) => {
      const state = await this.withThing(was, 'stand'), { called, said } = state, made = this.about(() => call(this.#shop.kit.stand, this.cutThing(state, 'stand'), { size: [1600, 1600], ...how })) as unknown as Picture & Told;
      return { ...this.told(state, true), photo: made, parts: {}, given: made, way: HERE, on: null, off: null, worn: undefined, hasLaid: false, isOld: true, isShare: false, isOnly: false, said: [...said, `Alone on a picture of ${made.width.toString()} by ${made.height.toString()} now: ${called ?? 'the thing'}.`, ...made.wrong] };
    }, { isChange: true });
  }
  /** The thing the line is for, for a picture of several, and what is wrong with it. */
  async thingItself(): Promise<{ readonly thing: Thing; readonly wrong: readonly string[] }> { this.isTaken = true; const state = await this.withThing(await this.now(), 'together'); return { thing: this.cutThing(state, 'together'), wrong: [...state.wrong, ...(state.doubt ? [state.doubt] : [])] }; }
  /** The light, the tint and, after `find`, the ground of another photo; the thing keeps its colors. That other photo leads and stays as it is. */
  like(other: string | Picture | Work, how: LikeOptions = {}): Work {
    this.takes(other);
    return this.next(async (state) => {
      const { isShare = false, on, photo, said } = state, { kit } = this.#shop, name = typeof other === 'string' ? other : 'the other photo', { photo: lead } = await this.#shop.pictured(other);
      const isNamed = isCut(on) && !isShare, made = isNamed ? this.about(() => call(kit.like, photo, this.cutThing(state, 'like'), lead, how)) : this.about(() => call(kit.like, photo, lead, how)), took = made.took.map((one) => TAKES[one]);
      return { ...this.told(state, isNamed), photo: on && !isNamed ? laidOver(photo, made, this.cover(state)) : made, isOld: true, parts: made.parts, said: [...said, sentence(took.length ? `it has the ${took.length > 1 ? `${took.slice(0, -1).join(', ')} and ${took.at(-1)!}` : took[0]!} of ${name} now` : `it had the light of ${name} already`), ...made.misfits.map(sentence)] };
    }, { isChange: true });
  }
  /** The place laid flat and in even light, for steps or code of one's own: `(p) => p.reword(place, 'old', 'new')`. Places in it are still those of the photo as it was seen. What came out goes back into the photo. */
  laidFlat(place: Place | Ready, work: (front: Given<Work>, at: (place: Place) => unknown) => unknown, how: Omit<FlatHow, 'keep'> & { readonly keep?: Many<Stays> } = {}): Work {
    used(place, how.keep);
    if (typeof work !== 'function') throw new Error('laidFlat needs what to do there: photo.laidFlat(corners, (front) => front.away(place)). In code of your own: const f = await laidFlat(await photo, corners), then f.picture, f.at(place) and f.back(edited).');
    return this.next(async (state) => {
      const { photo } = state, where = isReady(place) ? await this.ready(state, place) : this.inPhoto(state, place, 'laidFlat'), told: string[] = [], wrong: string[] = [];
      const made = await call(this.#shop.kit.laidFlat, photo, where, async (front: Picture, to: (place: unknown) => unknown) => {
        const at = (one: Place): unknown => to(this.inPhoto(state, one, 'a step in laidFlat')), { kit } = this.#shop, shop: Shop = { ...this.#shop, all: [], kit: { ...kit, seen: ((_: Picture, one: Place) => at(one)) as Call<Place> } }, own = new Work(shop, { name: () => LIES_FLAT, open: () => Promise.resolve({ ...front }), isMade: true });
        // On a line of this piece a place is one of the photo again: what `at` made of it for code is known there as the place that was read.
        const known = seenForLines((_, one) => at(one as Place)), asked = this.#shop.front === 4 ? (one: Place): unknown => known(null, one) : at;
        // A line is a promise as well: waited for, it would be a mere picture and what it says would be lost.
        const given = work(await own.opened() as Given<Work>, asked), waited = given instanceof Work ? given : await given, ends = shop.all.filter((one) => one.before && !one.hasMore && !one.isTaken), did = waited ?? (ends.length === 1 ? ends[0] : undefined), end = did instanceof Work ? await did.now() : null;
        told.push(...(end?.said ?? ['It is changed there.']));
        wrong.push(...(end ?? did as { readonly wrong?: readonly string[] } | undefined)?.wrong ?? []);
        return end?.photo ?? did;
      }, { ...how, ...await this.stays(state, how.keep, 'print') });
      return { ...state, photo: made, isOld: true, parts: {}, said: [...state.said, ...told], wrong: [...state.wrong, ...wrong] };
    }, { isChange: true });
  }
  // ── Front 4 alone (`Steps4`) ──
  /** A change of the whole picture, or only of what the line is for. */
  private over(says: string, work: (photo: Picture, unit: number) => Picture): Work { return this.makes(says, (state) => { const made = work(state.photo, this.inPixels(state, 1)); return state.on ? laidOver(state.photo, made, this.cover(state)) : made; }); }
  private slid(name: Slider, given: number): Work { const by = sliderIn(name, given), [, more, less] = SLIDERS[name]; return this.over(by ? (by < 0 ? less : more) : 'it is as it was', (photo, unit) => slid(this.#shop.kit.px, photo, name, by, unit)); }
  contrast(by: number): Work { return this.slid('contrast', by); }
  saturation(by: number): Work { return this.slid('saturation', by); }
  warmth(by: number): Work { return this.slid('warmth', by); }
  sharpen(by: number): Work { return this.slid('sharpen', by); }
  shadows(by: number): Work { return this.slid('shadows', by); }
  highlights(by: number): Work { return this.slid('highlights', by); }
  grayscale(by = 1): Work { const much = effectIn('grayscale(by)', by, 'It is how much of the color goes: 1 is black and white, and so is no number at all.'); return this.over(much === 1 ? 'it is black and white now' : 'its colors are paler now', (photo) => slid(this.#shop.kit.px, photo, 'saturation', -much, 1)); }
  grain(by = 0.3): Work { const much = effectIn('grain(by)', by, '0.1 is fine grain, 0.3 clear, 1 rough.'); return this.over('it has grain now', (photo) => call(this.#shop.kit.px.grain as unknown as Call<Picture>, photo, much)); }
  vignette(by = 0.4): Work { const much = effectIn('vignette(by)', by, '0.4 is clearly seen, 1 leaves only black at the very corner.'); return this.over('it is darker toward its corners now', (photo) => call(this.#shop.kit.px.vignette as unknown as Call<Picture>, photo, much)); }
  /** What was written or placed just before, by itself. Known again from an earlier program, the state does not hold it: the step is done once more. */
  private async laidBefore(state: State): Promise<Subject | null> { const { before, step } = this; return (state.laid ?? (state.isBack && before && step ? (await this.run(await before.now(), { hasWords: false })).laid : undefined))?.() ?? null; }
  /** What lies below a thing, words or a picture: its rim, its glow, its shadow. */
  private below(step: 'glow' | 'outline' | 'shadow', says: (called: string) => string, make: (over: Picture, state: State, isLaid: boolean) => Picture, bare: ((state: State) => Promise<Picture | null>) | null = null): Work {
    return this.next(async (was) => {
      // Told on a new ground, it takes the place of the shadow that the ground has given its thing.
      const under = bare && await bare(was), begins = under ? { ...was, photo: under } : was, state = step === 'outline' || hasClear(was.photo) || await this.laidBefore(was) ? begins : await this.withThing(begins, step);
      const { called, on, photo, said, way } = state, laid = await this.laidBefore(state), isClear = !laid && hasClear(photo);
      if (!laid && !on && !isClear && step !== 'outline') throw new Error(`${step} needs a thing, words or a picture that was placed: found[1].${step}(…), photo.text('Sale', {keep: found[1]}).${step}(…).`);
      const over = laid?.over ?? (on ? this.itself(state) : photo), subject = { over, under: laid ? laid.under : on ? photo : null }, below = make(over, state, laid !== null), made = laidBelow(subject, below, photo, !laid && (isClear || !on)), moved = shiftedBy(made.left, made.top), isMoved = made.photo.width !== photo.width || made.photo.height !== photo.height;
      return { ...this.told(state, on !== null && !laid), photo: made.photo, parts: {}, isOld: true, ...(isMoved ? { way: thenBy(way, moved), on: movedOn(on, moved, photo, made.photo), off: null } : {}), ...(laid || !isCut(on) || isMoved || step === 'shadow' ? {} : { worn: wornBy(laidBelow({ over, under: null }, below, photo, false).photo, made.photo) }), ...(laid ? { laid: () => ({ ...laid, over: laidBelow({ over, under: null }, make(over, state, true), photo, false).photo }) } : {}), said: [...said, sentence(says(laid ? 'what was laid on it' : called ?? 'it'))] };
    }, { isChange: true });
  }
  /** The new ground that the step before has laid, with its thing and without the shadow it drew; null behind any other step. */
  private async bareOf(state: State): Promise<Picture | null> {
    const { before, note: { made }, step } = this;
    // What a find of the desk goes on with is written down as the find's own step.
    if (state.laid || !['background', 'ground', 'move', 'rotate', 'scale'].includes(String(made?.[0] === 'found' ? made[1] : made?.[0]))) return null;
    const { ground, reflection, shadow, thing } = (state.isBack && before && step ? (await this.run(await before.now(), { hasWords: false })).parts : state.parts) as Readonly<Record<string, Picture | undefined>>;
    return shadow && thing ? [reflection, thing].reduce<Picture>((under, over) => (over ? laidAt(under, over) : under), ground ?? blankPicture(state.photo.width, state.photo.height)) : null;
  }
  outline(color: string | { readonly color?: string; readonly width?: number } = '#ffffff', width = 8): Work {
    const how = typeof color === 'string' || Array.isArray(color) ? { color: String(color), width } : { color: '#ffffff', width, ...color };
    return this.below('outline', (called) => `${called} has a rim now, ${how.color}`, (over, state) => call(this.#shop.kit.px.outline as unknown as Call<Picture>, over, { color: how.color, width: this.inPixels(state, how.width) }));
  }
  glow(color: string | { readonly color?: string; readonly size?: number } = '#ffffff', size = 24): Work {
    const how = typeof color === 'string' || Array.isArray(color) ? { color: String(color), size } : { color: '#ffffff', size, ...color };
    return this.below('glow', (called) => `${called} glows now, ${how.color}`, (over, state) => call(this.#shop.kit.px.glow as unknown as Call<Picture>, over, { color: how.color, size: this.inPixels(state, how.size) }));
  }
  shadow(given: ShadowHow | number = {}): Work {
    const how = shadowIn(given, 'shadow') ?? {}, isDrop = how.right !== undefined || how.down !== undefined;
    if (isDrop && how.from !== undefined) throw new Error("shadow: from belongs to a shadow on the ground, and right and down to a drop shadow, which lies on none: {strength: 0.6, from: 'left'}, or {right: 10, down: 10}.");
    // Where the photo cuts it off its foot is outside, and so is the shadow of it.
    let isOutside = false;
    return this.below('shadow', (called) => (isOutside ? `the photo cuts ${called} off at the bottom, so no shadow of it on the ground is seen` : `${called} has a shadow now`), (over, state, isLaid) => { isOutside = !isLaid && !isDrop && isThing(over) && over.cutOff?.includes('bottom') === true; return isLaid || isDrop ? dropped(this.#shop.kit.px, over, how, this.inPixels(state, 1)) : thinner(call(this.#shop.kit.shadow, over, { on: 'floor', ...castBy(how, over, this.inPixels(state, 1)) }), isOutside ? 0 : how.strength ?? 1); }, isDrop ? null : (state) => this.bareOf(state));
  }
  private thinned(step: 'fade' | 'opacity', share: number): Work {
    return this.next(async (state) => {
      const { on, photo, said } = state, laid = await this.laidBefore(state);
      if (!laid && on) throw new Error(`${step} is for what was written or placed just before, photo.place('logo.png').${step}(${step === 'fade' ? '0.3' : '0.7'}), or for a whole picture, and this line is for a thing in it. A thing goes with .erase(), and paler colors are .saturation(-0.5).`);
      const over = laid && thinner(laid.over, share);
      return { ...this.told(state, false), photo: laid ? laidAt(laid.under!, over!) : call(this.#shop.kit.px.opacity as unknown as Call<Picture>, photo, share), parts: {}, isOld: true, ...(laid ? { laid: () => ({ ...laid, over: over! }) } : {}), said: [...said, sentence(laid ? 'what was laid on it is clearer now' : 'it is clearer now')] };
    }, { isChange: true });
  }
  fade(by: number): Work { return this.thinned('fade', 1 - effectIn('fade(by)', by, 'It is what goes: 0.3 leaves seven tenths.')); }
  opacity(share: number): Work { return this.thinned('opacity', effectIn('opacity(share)', share, 'It is what stays: 0.7 leaves seven tenths, 1 all of it.')); }
  /** A spot as it is, or of a thing the middle of it. */
  private async spot(state: State, at: Noted4<Work>['at'], called: string): Promise<{ readonly point: readonly [number, number]; readonly mask: Mask | null }> {
    if (at === undefined || at === null) throw new Error(`${called} needs a place: a spot [x, y], a number of what was found, a line or a mask.`);
    if (numbers(at, 2)) { if (state.lost) throw new Error(LOST); const read = call(this.#shop.kit.seen, state.given, at) as readonly number[]; return { point: (isHere(state.way) ? read : pointBy(state.way, read)) as unknown as readonly [number, number], mask: null }; }
    const mask = await this.masked(state, at as Ready | Place);
    if (!mask.box.right) throw new Error(`${called}: nothing lies in that place.`);
    return { point: spotOn(mask), mask };
  }
  label(parts: readonly Noted4<Work>[], how: { readonly as?: 'names' | 'numbers' | 'sizes'; readonly keep?: Many<Stays>; readonly color?: string } = {}): Work {
    const { as = 'names', color, keep } = how, list = (Array.isArray(parts) ? parts : [parts]) as readonly Noted4<Work>[], like = "photo.label([{at: [210, 180], say: 'Handle'}], {keep: found[1]}), with {as: 'numbers'} for 1, 2, 3, and for sizes photo.label([{at: found[1], height: '28 cm', width: '12 cm'}], {as: 'sizes'})";
    if (!['names', 'numbers', 'sizes'].includes(as)) throw new Error(`label: as is 'names', 'numbers' or 'sizes', not '${String(as)}'.`);
    if (!list.length || list.some((one) => !isHow(one) || one.at === undefined || Object.keys(one).some((name) => !['at', 'say', 'height', 'width'].includes(name)) || (as === 'sizes' ? one.height === undefined && one.width === undefined : one.height !== undefined || one.width !== undefined || (as === 'names' && !String(one.say ?? '').trim())))) throw new Error(`label takes a list, each with its place and its words: ${like}.`);
    used(keep, ...list.map(({ at }) => at));
    return this.checked(as === 'sizes' ? 'its sizes stand beside it now' : 'its parts have their names now', async (state) => {
      const { on, photo } = state, masks = keep === undefined ? isCut(on) ? [maskOf(photo, on)] : as === 'names' ? await this.numbered(state) : [] : [], stays = keep === undefined ? masks.map(({ box }) => box) : (await this.stays(state, keep)).keep ?? [];
      const all = await Promise.all(list.map(async (one, n) => { const { mask, point } = await this.spot(state, one.at, 'label'); if (as !== 'sizes') return { to: point, say: String(as === 'numbers' ? one.say ?? n + 1 : one.say) }; if (!mask) throw new Error(`label: a size is of a thing or a place with two sides, and [${(one.at as readonly number[]).join(', ')}] is a spot. ${like}.`); const { bottom, left, right, top } = mask.box; return { to: [left, top, right, bottom], ...(one.height === undefined ? {} : { height: one.height }), ...(one.width === undefined ? {} : { width: one.width }) }; }));
      const things = as !== 'names' ? [] : keep === undefined ? masks : stays.flatMap((one) => (isCut(one as State['on']) || isPlace(one) ? [maskOf(photo, one as never)] : [])), [thing] = things.filter(({ box }) => all.every(({ to: [x, y] }) => x! >= box.left && x! <= box.right && y! >= box.top && y! <= box.bottom)).sort((a, b) => a.size - b.size);
      try { return { photo: call(this.#shop.kit.point, photo, all, { as, keep: stays, ...(thing ? { thing: { box: thing.box, at: (x: number, y: number) => x >= 0 && x < photo.width && y >= 0 && (thing.data[y * photo.width + x] ?? 0) > 127 } } : {}), ...(color === undefined ? {} : { color }) }), parts: {} }; } catch (error) {
        const why = error instanceof Error ? /there is (?:no room beside the thing for its \w+|not enough free ground beside the thing for these names)/u.exec(error.message)?.[0] : undefined;
        throw why ? new Error(`label: ${why}. Give the photo more ground first, photo.fit('wide') or another shape, and the labels behind it, or shorten them.`, { cause: error }) : error;
      }
    }, { note: { isLaid: true } });
  }
  /** The two ends of a line in pixels; at a thing it ends a little before its rim. */
  private async ends(state: State, from: Noted4<Work>['at'], to: Noted4<Work>['at'], gap: number, called: string): Promise<{ readonly one: readonly [number, number]; readonly other: readonly [number, number]; readonly masks: readonly Mask[] }> {
    const [a, b] = [await this.spot(state, from, called), await this.spot(state, to, called)], one = a.mask ? rimToward(a.mask, b.point, gap) : a.point, other = b.mask ? rimToward(b.mask, a.point, gap) : b.point;
    if (Math.hypot(one[0] - other[0], one[1] - other[1]) < gap * 2 + 4) throw new Error(`${called}: its two ends lie on the same place. Give two that are apart: ${TAKES_4[called as 'arrow' | 'measure'].like}.`);
    return { one, other, masks: [a, b].flatMap(({ mask }) => (mask ? [mask] : [])) };
  }
  arrow(from: Noted4<Work>['at'], to: Noted4<Work>['at'], { color, width = 6 }: { readonly color?: string; readonly width?: number } = {}): Work {
    used(from, to);
    return this.checked('an arrow points to it now', async (state) => {
      const { one, other } = await this.ends(state, from, to, this.inPixels(state, 9), 'arrow'), { photo } = state;
      return { photo: call(this.#shop.kit.px.arrow as unknown as Call<Picture>, photo, one, other, { color: color ?? lineColor(photo, one, other), width: this.inPixels(state, inRange(width, 0.5, 100, 'arrow: width', 'It counts the pixels of a line.')) }), parts: {} };
    }, { note: { isLaid: true } });
  }
  measure(from: Noted4<Work>['at'], to: Noted4<Work>['at'], words: string, { color, width = 3 }: { readonly color?: string; readonly width?: number } = {}): Work {
    used(from, to);
    if ((typeof words !== 'string' && typeof words !== 'number') || !String(words).trim()) throw new Error(`measure needs the words of the line, too: ${TAKES_4.measure.like}.`);
    return this.checked(`“${words}” is measured on it now`, async (state) => {
      const { on, photo } = state, { kit } = this.#shop, [a, b] = [await this.spot(state, from, 'measure'), await this.spot(state, to, 'measure')], unit = this.inPixels(state, 1), one = a.point, other = b.point;
      if (Math.hypot(one[0] - other[0], one[1] - other[1]) < 4 * unit) throw new Error(`measure: its two ends lie on the same place. Give two that are apart: ${TAKES_4.measure.like}.`);
      const wide = unit * inRange(width, 0.5, 100, 'measure: width', 'It counts the pixels of a line.'), ink = color ?? lineColor(photo, one, other), set = (font: string): Picture => call(kit.words, String(words).trim(), { size: Math.max(12, Math.round(Math.sqrt(photo.width * photo.height) * 0.036)), color: ink, bold: true, font }), text = ((): Picture => { try { return set('Avenir Next'); } catch { return set('Helvetica'); } })(), written = call(kit.cut, { ...text, left: 0, top: 0 });
      // Over what the line runs across by itself its words may stand, and over nothing else that is known.
      const keep = [...(isCut(on) ? [maskOf(photo, on)] : []), ...await this.numbered(state)].filter((mask) => ![one, other].some(([x, y]) => x > mask.box.left && x < mask.box.right && y > mask.box.top && y < mask.box.bottom)), box = besideLine(photo, one, other, written, wide + Math.max(4, written.height * 0.35), keep);
      if (!box) throw new Error(`measure: beside this line there is no free place for “${words}”. Move the line a little off the thing, shorten the words, or give the photo more ground first: photo.fit('wide').`);
      return { photo: laidAt(withEnds(kit.px, photo, one, other, ink, wide), { ...written, left: Math.round(box.left), top: Math.round(box.top) }), parts: {} };
    }, { note: { isLaid: true } });
  }
  /** Each pixel by a rule of one's own, only where the line is; `x` and `y` go from 0 to 1 over that. */
  change(rule: (r: number, g: number, b: number, a: number, x: number, y: number) => readonly number[]): Work {
    return this.makes('it is changed now', (state) => {
      const { on, photo } = state, { bottom, left, right, top } = on ? maskOf(photo, on).box : { left: 0, top: 0, right: photo.width, bottom: photo.height }, wide = Math.max(1, right - left), high = Math.max(1, bottom - top);
      const made = call(this.#shop.kit.change, photo, (r: number, g: number, b: number, a: number, x: number, y: number) => rule(r, g, b, a, (x + 0.5 - left) / wide, (y + 0.5 - top) / high));
      return on ? laidOver(photo, made, this.cover(state)) : made;
    });
  }
  /** A step of one's own: it gets the picture as it is now and the mask of what the line is for, and gives back a picture. */
  own(work: (picture: Picture, mask: Mask) => string | Picture | Work | Promise<Picture>): Work {
    return this.next(async (state) => {
      const { given, isOnly = false, off = null, on, photo, said, way } = state, { made, way: own, wrong } = await follow(photo, async () => { const came: unknown = work(photo, maskOf(photo, on ?? [0, 0, photo.width, photo.height])); if (came instanceof Work && this.#shop.counted.has(came)) throw new Error('This line stands by itself in the program, so it would count for the whole photo as well. Wait for it first, and it is only a picture: const dark = await photo.light(-0.6); photo.only(place).own(() => dark).'); used(came); const { photo: now, wrong: faults } = await this.#shop.pictured(came).catch((error: unknown) => { throw came instanceof Work || came instanceof Promise ? error : new Error('own((picture, mask) => …) has to give a picture back.', { cause: error }); }); return { made: now, wrong: faults }; });
      const { height, left, top, width } = made, isSame = width === photo.width && height === photo.height, next = { ...this.told(state, false, wrong), parts: {}, isOld: true, said: [...said, 'It is changed now.'] };
      if (isOnly && !isSame) throw new Error(`Behind \`only\`, what own gives back is laid over the picture there, so it has to be of its size, ${photo.width.toString()} × ${photo.height.toString()}, and it is ${width.toString()} × ${height.toString()}.`);
      if (isOnly) return { ...next, photo: laidOver(photo, made, this.cover(state)) };
      // By a line in there, by the kit's own commands, or where it was.
      const from = froms.get(made), by = from?.given === given ? thenBy(back(way), from.way) : from?.given === photo ? from.way : own ?? (isSame ? HERE : null), now = left || top ? { ...made, left: 0, top: 0 } : made;
      return by ? { ...next, photo: now, way: thenBy(way, by), on: movedOn(on, by, photo, now), off: movedOn(off, by, photo, now) as Mask | null } : { ...next, photo: now, given: now, way: HERE, on: null, off: null, lost: on || state.lost === 'thing' ? 'thing' : 'places' };
    }, { isChange: true });
  }

  /** What a set does with this photo, told only when the line runs: the steps that `make` says behind it, or why it is left as it is. `isAlone`: then the program has nothing else to give, and stops. */
  later(make: (line: Work, state: State) => Later | Promise<Later>, isAlone = false): Work {
    return this.next(async (state) => {
      const line = new Work(this.#shop, { name: this.source.name, open: () => Promise.resolve(state.photo), isMade: true, state: () => Promise.resolve(state) }), made = await make(line, state);
      if ('line' in made) { made.line.taken(); return made.line.now(true); }
      if (isAlone) throw new Error(made.left);
      return { ...state, isLeft: true, said: [...state.said, made.left] };
    }, { isChange: true });
  }
  save(...names: readonly string[]): Work {
    if (names.some((name) => typeof name !== 'string' || !name)) throw new Error("save takes names: photo.light(0.4).save('mug.jpg', 'mug.png').");
    return this.next(null, { names });
  }
  say(words: string): Work { return this.next(null, { words }); }
  /** Written by habit at the end of a line: it says the same. */
  answer({ say }: { readonly say?: string } = {}): Work { return say ? this.say(say) : this; }

  /** By what it is known again: its photo, and each step with all that it was given. Null when a rule of the program's own is among them. */
  madeOf(): Promise<string | null> {
    const { before, note: { made }, source, step } = this;
    this.known ??= before ? before.madeOf().then((key) => (step ? keyAfter(key, this.#shop.kit.leftOpen && made ? [...made, 'open'] : made) : key)) : source.key?.() ?? (source.isMade ? source.open().then(picturePrint) : Promise.resolve(keyOf(`photo ${source.name()}`)));
    return this.known;
  }
  private get isSlow(): boolean { const [name, own] = this.note.made ?? []; return SLOW.has(stepNamed((name === 'found' ? own : name) as string)); }
  /** What an earlier program made of the very same steps. */
  private async remembered(): Promise<State | null> { const { memory } = this.#shop, key = memory && this.note.isChange ? await this.madeOf() : null; return key === null ? null : memory!.get(key); }
  private async leftIfSlow(state: State): Promise<void> { const { memory } = this.#shop, key = memory && this.isSlow ? await this.madeOf() : null; if (key !== null) memory!.leave(key, state); }
  /** Only what holds no picture of its own is remembered here, or many tries would fill the box. */
  private now(isWanted = false): Promise<State> {
    if (this.kept) return this.kept;
    const { before, source } = this, made = (async (): Promise<State> => {
      const there = await this.remembered();
      if (there) return there;
      const was = before ? await before.now() : source.state ? await source.state() : begun(await source.open(), source.wrong), state = await this.run(was, { hasWords: false });
      await this.leftIfSlow(state);
      return state;
    })();
    if (isWanted || !this.note.isChange) this.kept = made;
    made.catch(() => { this.hasFailed = true; });
    return made;
  }
  /** `await line`: the picture, for the program's own code. It may go on with it like with `photo`. */
  then<A = Given<Work>, B = never>(done?: ((made: Given<Work>) => A | PromiseLike<A>) | null, failed?: ((why: unknown) => B | PromiseLike<B>) | null): Promise<A | B> {
    this.isTaken = true;
    const { before, source: { plain } } = this;
    // Of what was kept: that itself, also a mask or a number.
    return (plain && !before ? plain().then((one) => (isPicture(one) ? this.given() : one as Given<Work>)) : this.given()).then(done, failed);
  }
  catch<B>(failed: (why: unknown) => B | PromiseLike<B>): Promise<Given<Work> | B> { return this.then(null, failed); }
  private given(): Promise<Given<Work>> {
    return this.now(true).then(async (state) => {
      // It would not be saved at the end either: here the program can still go another way.
      if (this.note.names && state.wrong.length) { this.hasFailed = true; throw new Error(this.#shop.leaveRefused(state.had, inWordsOf(this.#shop.front, notGood(this.#shop.front, state.wrong)))); }
      const { given, photo, way, wrong } = state, key = this.#shop.memory ? await this.madeOf() : null;
      const more = new Work(this.#shop, { name: this.source.name, open: () => Promise.resolve(photo), isMade: true, wrong }), made = withSteps(photo, more, wrong, this.#shop.strange), { data } = photo;
      let isRead = false;
      froms.set(photo, { given, way });
      if (this.#shop.memory) states.set(photo, { state, key, isRead: () => isRead });
      // Read once, it is a plain value again, for commands read it for each pixel.
      Object.defineProperty(made, 'data', { configurable: true, enumerable: true, get: () => { isRead = true; Object.defineProperty(made, 'data', { configurable: true, enumerable: true, writable: true, value: data }); return data; } });
      this.isUsed = () => isRead || more.hasMore;
      cameFrom.set(made, () => (isRead ? null : this));
      return made;
    });
  }
  /** Another picture that goes into this line; a file by its name is no photo of the wish then. */
  private takes(value: unknown): void { used(value); if (typeof value === 'string' && IS_NAME.test(value)) this.#shop.printed.add(value); }
  /** One more line that goes on from here. */
  goOn(): Work { return this.next(null); }
  /** For a command that takes a picture or a thing: the thing, as long as nothing was changed, else the picture. */
  async handed(): Promise<unknown> {
    const { before, source: { plain } } = this, own = plain && !before ? await plain() : null;
    if (own !== null && !isPicture(own)) return own;
    const state = await this.now(true);
    return state.on && !this.path.some(({ note }) => note.isChange) && !plain ? this.cutThing(state, 'cut') : this;
  }
  /** For a command of the program's own code: the thing or the picture, as above; where a mask is wanted what the line is for, else what is painted in its picture. */
  async forCode(slot: Slot): Promise<unknown> {
    this.isTaken = true;
    if (slot === 'picture') return this.handed();
    const { before, source: { plain } } = this, own = plain && !before ? await plain() : null;
    if (own !== null && !isPicture(own)) return own;
    const { on, photo } = await this.now(true);
    return on ? this.mask : photo;
  }
  /** A step that was given something which is still being made: it is written down now and done when that is there. */
  whenThere(step: string, given: readonly unknown[]): Work {
    return this.next(async (state, line) => {
      const now: unknown[] = [], { name, isMade } = this.source;
      for (const one of given) now.push(isOnItsWay(one) ? await arrived(one) : one);
      const from = new Work(this.#shop, { name, ...(isMade ? { isMade } : {}), open: () => Promise.resolve(state.photo), state: () => Promise.resolve(state) }), made = (from as unknown as Record<string, (...now: unknown[]) => Work>)[step]!(...now);
      made.taken();
      return made.before === from ? made.run(state, line) : made.now(true);
    }, WHERE.has(step) ? { isWhere: true, ...(step === 'find' ? { isAnew: true as const } : {}) } : { isChange: true, ...(step === 'write' ? { isWords: true as const } : {}) });
  }
  /** It alone, for all other commands. */
  async cut(name?: string): Promise<Thing> { this.isTaken = true; const state = await this.now(), thing = this.cutThing(state, 'cut'); return name === undefined ? thing : maskOf(state.photo, state.on).cut(name); }
  /** Kept under a name, with all that it knows. */
  async leave(keep: (state: State, key: string | null) => void): Promise<void> { this.isTaken = true; const state = await this.now(true); keep(state, await this.madeOf()); }
  /** What the line is for, as a mask of the photo. */
  get mask(): Promise<Mask> { this.isTaken = true; return this.toRead(this.now().then(({ given, on, photo, way }) => { const mask = maskOf(photo, on ?? [0, 0, photo.width, photo.height]); froms.set(mask, { given, way }); return mask; }), '(await found[1].mask).box'); }
  /** Under front 4 it says how it is waited for, where code asks it for something at once. */
  private toRead<T>(work: Promise<T>, write: string): Promise<T> { return this.#shop.front === 4 ? soon(work, write) : work; }
  /** What the line is for by itself: its thing, else what lies in its place, else all of the photo. `own`: for code, which may write into it. */
  private itself(state: State, own = false): Thing {
    const { called, on, photo } = state;
    if (isCut(on)) return this.cutThing(state, 'alone');
    if (on || hasClear(photo)) return maskOf(photo, on ?? [0, 0, photo.width, photo.height]).cut(called ?? (on ? 'the place' : 'the photo'));
    return { width: photo.width, height: photo.height, left: 0, top: 0, data: own ? photo.data.slice() : photo.data, name: 'the photo', foot: photo.height, cutOff: ['left', 'top', 'right', 'bottom'] };
  }
  /** What was measured of what the line is for; `box` and `foot` as a place on this line counts. */
  get facts(): Promise<Facts> { this.isTaken = true; const { front, kit, unit } = this.#shop; return this.toRead(this.now().then((state) => ({ ...factsOf(this.itself(state), state.way, inPixels({ given: state.given, way: HERE }, 1, unit), front === 4 ? kit.px : null, state.given), ...(front === 4 ? { ground: groundOf(kit.px, state.photo) } : {}) })), '(await found[1].facts).color'); }
  /** The thing by itself, cut close, with where it lay. An unsure cut stays as it was found; what is wrong with the line goes along for `open(…)`. */
  get alone(): Promise<Thing> {
    this.isTaken = true;
    return this.toRead(this.now().then(async (was) => {
      // A photo in which nobody can tell one thing is given whole.
      const state = await this.withThing(was, 'alone').catch(() => was), { doubt, isOld, on, wrong } = state;
      if (isThing(on) && !isOld) return on;
      const thing = this.itself(state, true), all = [...wrong, ...(doubt ? [doubt] : [])].map((one) => inWordsOf(this.#shop.front, one));
      if (all.length) Object.defineProperty(thing, 'wrong', { value: all, configurable: true });
      return thing;
    }), '(await found[1].cutout).width');
  }
  /** What the last step was made of: `ground`, `shadow` and `thing` of a new ground, the `mask` of what changed. */
  get parts(): Promise<Parts> { this.isTaken = true; const { before, step } = this; return this.toRead(this.now(true).then(async (state) => (state.isBack && before && step ? (await this.run(await before.now(), { hasWords: false })).parts : state.parts)), '(await found[1].recolor(…).parts).mask'); }
  /** How much of its rim lies on an edge of the photo, 0 to 1: below 0.55 it is a guess. */
  get sure(): Promise<number> { return this.toRead(this.mask.then((mask) => this.now().then(({ photo }) => edgeShare(photo, mask.data, mask.box))), 'await found[1].sure'); }
  /** The photo itself with these steps on it, for a program that hands `photo` to the commands. */
  opened(): Promise<Picture> { return this.now().then(({ photo }) => withSteps(photo, this, [], this.#shop.strange)); }

  private get path(): Work[] { return [...(this.before ? [...this.before.path, this] : [])]; }
  /** The line belongs to another one, or to the program's own code. */
  taken(): void { this.isTaken = true; }
  /** For a layer of a layered file: the picture, and what is wrong with it. */
  async pictured(isTaking = true): Promise<Made> {
    this.isTaken ||= isTaking;
    const state = await this.now(true), { doubt, on, photo, wrong } = state,
      isAlone = this.before !== null && isCut(on) && !this.path.some(({ note }) => note.isChange),
      // On nothing it is still cut off where its photo ended: a layer that takes it then gets no shadow on the floor there.
      ends = this.#shop.front === 4 && isThing(on) && on.cutOff?.length && hasClear(photo) ? { ...photo, cutOff: on.cutOff } : photo;
    return { photo: isAlone ? this.cutThing(state, 'set') : ends, parts: {}, wrong: [...wrong, ...(isAlone && doubt ? [doubt] : [])] };
  }
  /** The line up to where it saves under this name. */
  saves(name: string): boolean { return this.note.names?.includes(name) === true; }
  /** Whether anything on this line changes the picture. */
  changes(): boolean { return this.path.some(({ note }) => note.isChange); }
  /** A picture of its own that the program opened, and did nothing else with it or besides: it is what the program was for. */
  static keepOpened({ all }: Shop): void {
    const opened = all.filter((one) => !one.before && one.source.isOpened && !one.hasMore && !one.isTaken);
    if (opened.length === 1 && !all.some((one) => one.before && !one.hasMore && !one.isTaken)) opened[0]!.save();
  }
  /** Runs all that no code of the program's own has taken. `isIdle`: `await` stands before lines whose picture nobody uses; `isReturned`: a line is handed back, which counts when nothing else was made. `returned`: that line, where it is known: it is a wish of its own beside the others, unless one of them saves the same picture. */
  static async end(shop: Shop, say: (sentence: string, isOwn: boolean) => void, saveAs: string | null, { isIdle, isReturned, returned = null }: { readonly isIdle: boolean; readonly isReturned: boolean; readonly returned?: Work | null }): Promise<void> {
    const { all, kit, printed } = shop, makes = (one: Work): boolean => one.path.some(({ note }) => note.isChange);
    const ends = all.filter((one) => one.before && !one.hasMore && !one.note.isOffered), free = ends.filter((one) => !one.hasFailed && (!one.isTaken || (isIdle && makes(one) && !one.isUsed() && one !== returned))), last = free.length || !isReturned ? free : ends.filter(makes), photos = new Map<unknown, Work[]>();
    // Taken up by code or not, what a line saves under a name is saved, as far as that; each by itself, for the code goes its own way from there.
    const asked = new Set(ends.flatMap((one) => (last.includes(one) || one.hasFailed || one === returned ? [] : one.path.filter(({ hasFailed, note }) => note.names && !hasFailed).at(-1) ?? [])));
    for (const one of last) { const { source } = one, of = source.isMade ? source : source.name(); photos.set(of, [...photos.get(of) ?? [], one]); }
    shop.counted = new Set(last.filter(({ isTaken }) => !isTaken));
    for (const one of asked) if (!last.some(({ path }) => path.includes(one))) photos.set(one, [one]);
    if (returned && ![...last, ...asked].some(({ path }) => path.includes(returned) && !path.slice(path.indexOf(returned) + 1).some(({ note }) => note.isChange))) photos.set(returned, [returned]);
    let results = 0;
    /** At the desk: of several photos each result is called as its photo, or nobody could tell which is which. */
    const touched = new Set([...photos.values()].flatMap(([one]) => (one && !one.source.isMade && !printed.has(one.source.name()) ? [one.source.name()] : []))), called = new Set<string>();
    const resultName = (source: Source): string => {
      if (shop.front === 3 || source.isMade || touched.size < 2) return `${saveAs!}${results ? ` ${(results + 1).toString()}` : ''}`;
      const own = resultOfPhoto(source.name());
      let name = own;
      for (let n = 2; called.has(nameKey(name)); n += 1) name = `${own} ${n.toString()}`;
      called.add(nameKey(name));
      return name;
    };
    const written = new Set<Work>(), save = (state: State, names: readonly (string | null)[], source: Source, key: string | null = null): void => {
      const { formats, had, isLeft, photo, wrong } = state;
      if (isLeft) return;
      if (wrong.length) throw new Error(shop.leaveRefused(had, inWordsOf(shop.front, notGood(shop.front, wrong))));
      const own = (at: Picture): string => (saveAs ? resultName(source) : newName(source.name(), hasClear(at)));
      // As many names as formats are one for each; else each name gets what tells the format.
      if (formats) for (const [n, one] of formats.entries()) for (const name of names.length === formats.length && names.length > 1 ? [names[n]!] : names.map((given) => formatted(given ?? source.name(), one))) call(kit.savePicture, one.photo, name);
      else {
        // For the next program at the desk it still knows its thing, returned or not.
        if (kit.desk && shop.front === 4) states.set(photo, { state, key, isRead: states.get(photo)?.isRead ?? ((): boolean => false) });
        for (const name of names) call(kit.savePicture, photo, name ?? own(photo));
      }
      if (shop.front === 3 || names.includes(null)) results += 1;
    };
    for (const [of, lines] of photos) {
      if (typeof of === 'string' && printed.has(of)) continue;
      // Several lines for one photo are several changes of it, one behind the other, unless each is saved under a name of its own: then what stands before them is in all of them.
      const nameOf = (one: Work): string | undefined => one.path.flatMap(({ note }) => note.names ?? []).at(-1), names = new Set(lines.flatMap((one) => nameOf(one) ?? [])), firstNamed = lines.findIndex((one) => nameOf(one) !== undefined);
      const each: (readonly Work[])[] = names.size > 1 ? [...names].map((name) => { const own = lines.filter((one) => nameOf(one) === name), first = lines.indexOf(own[0]!); return [...lines.filter((one, n) => !nameOf(one) && n < first), ...own]; }) : [lines];
      if (names.size > 1 && lines.some((one, n) => n > firstNamed && !nameOf(one))) each.push(lines.filter((one) => !nameOf(one)));
      for (const some of each) {
        const paths = some.map((one) => one.path), steps = paths.flat(), [{ source }] = some as [Work], line = { hasWords: steps.some(({ note }) => note.isWords) }, keyOfStep = (one: Work): Promise<string | null> => (some.length === 1 && !line.hasWords ? one.madeOf() : Promise.resolve(null)), done = new Set<Work>(), places = new Map<Work, State>(), begins = new Set(paths.map((_, n) => paths.slice(0, n).flat().length)), lastSave = steps.filter(({ note }) => note.names).at(-1);
        // Of one line the last state that an earlier program made is taken, and it goes on from there. Words above a new ground change where the thing stands.
        let from = -1, was: State | null = null;
        if (some.length === 1 && !line.hasWords) for (let n = steps.length - 1; n >= 0 && !was; n -= 1) if (!steps.slice(0, n + 1).some(({ note }) => note.names)) { was = await steps[n]!.remembered(); from = was ? n : -1; }
        let state: State = was ?? (source.state ? await source.state() : begun(await source.open(), source.wrong)), isSaved = false;
        // One line behind the other, for a line is for its own thing to its end, however the program goes back and forth between them.
        for (const [n, one] of steps.entries()) {
          const { note, step } = one, known = places.get(one);
          if (n <= from) { done.add(one); continue; }
          if (begins.has(n) && !source.state) state = { ...state, ...NOWHERE, ...(state.lost ? { lost: 'places' } : {}) };
          if (done.has(one) && !note.isWhere && !note.isOffered) continue;
          done.add(one);
          if (step) {
            if (state.formats) throw new Error('A list of sizes comes last in a line: put .fit([…]) behind the other steps.');
            const now = known ? movedTo(state, known) : await one.run(state, line);
            if (some.length === 1 && !line.hasWords) await one.leftIfSlow(now);
            if (!known && (note.isWhere || note.isOffered) && paths.filter((path) => path.includes(one)).length > 1) places.set(one, now);
            state = now;
          }
          if (note.isChange) isSaved = false;
          // Of several lines under one name the last one says when it is done.
          if (note.names && !written.has(one) && !(names.size === 1 && some.length > 1 && one === lastSave)) { written.add(one); save(state, note.names.length ? note.names : [null], source, shop.memory && shop.front === 4 ? await keyOfStep(one) : null); isSaved = true; }
        }
        const { on, said } = state, own = steps.map(({ note }) => note.words).filter(Boolean).at(-1), cutOff = isThing(on) ? on.cutOff ?? [] : [];
        // A file saved under another name, or as another kind of file, is a wish of its own.
        if (!said.length && !source.isMade && !(names.size && steps.every(({ note }) => !note.isWhere && !note.isOffered))) {
          // A place that was named and not used is no fault of a program that did something else.
          if (shop.front === 4 && !names.size && (shop.hasKept() || last.some((one) => !some.includes(one) && makes(one)))) continue;
          throw new Error(inWordsOf(shop.front, "This line looks for something and does nothing with it. Go on with .color('#2f6b46'), .ground('#f2f2f0'), .away(), .light(0.4) or another step."));
        }
        if (!isSaved) save(state, names.size === 1 && some.length > 1 && lastSave?.note.names?.length ? lastSave.note.names : [null], source, shop.memory && shop.front === 4 ? await keyOfStep(steps.at(-1)!) : null);
        const words = own ?? [...said, ...(cutOff.length ? [`The photo cuts it off at the ${cutOff.join(' and the ')}, so it stays at that edge.`] : [])].join(' ');
        if (words) say(words, own !== undefined);
      }
    }
  }
}
/** What a step was given: a place that was read already as it was read, and under front 4 a box that code has measured as the place it is. */
const asPlace = (box: Box, of: Picture | Mask): Mask => { const mask = maskOf(of instanceof Mask ? of.picture : of, [box.left, box.top, box.right, box.bottom]), from = froms.get(of); if (from) froms.set(mask, from); return mask; };
const asGiven = (front: Front, step: string, all: readonly unknown[]): unknown[] => (front === 3 ? all.map(asRead) : all.map((one, n) => handedOver(asRead(atOnce(n === 0 && COLOR_FIRST.has(step) ? inHex(one) : one)), asPlace)));
/** Under front 4: whether something that a step was given is still being made. What `add` lays on a photo and what `own` gives back they wait for themselves. */
const mustWait = (step: string, given: readonly unknown[]): boolean => step !== 'save' && step !== 'say' && given.some((one, n) => (n || step !== 'add') && isOnItsWay(one));
for (const [step, takes] of Object.entries(TAKEN)) {
  const own = Work.prototype as unknown as Record<string, (...given: unknown[]) => Work>, made = own[step]!;
  own[step] = function checked(this: Work, ...all: unknown[]): Work { const front = Work.frontOf(this), given = asGiven(front, step, all); const { trial = [], ...told } = takes, more = front === 4 ? MORE_4[step as keyof typeof MORE_4] ?? [] : []; return spoken(front, () => { checkGiven(step, { ...told, trial: [...trial, ...more] }, given); return front === 4 && mustWait(step, given) ? this.whenThere(step, given) : made.apply(this, given).madeBy([stepWord(front, step), ...given], this); }); };
}
// What front 3 has no step for it answers as before, also with a step of front 4 on this very line.
for (const [step, takes] of Object.entries(TAKES_4)) {
  const own = Work.prototype as unknown as Record<string, (...given: unknown[]) => Work>, made = own[step]!, checked = function checked(this: Work, ...all: unknown[]): Work { const given = asGiven(4, step, all); return spoken(4, () => { checkGiven(step, takes, given); return mustWait(step, given) ? this.whenThere(step, given) : made.apply(this, given).madeBy([step, ...given], this); }); };
  Object.defineProperty(Work.prototype, step, { configurable: true, get(this: Work) { if (Work.frontOf(this) === 3) throw noStep(step, 3); return checked; } });
}
for (const [second, first] of Object.entries(SECOND_4)) Object.defineProperty(Work.prototype, second, { configurable: true, get(this: Work) { if (Work.frontOf(this) === 3) throw noStep(second, 3); return (this as unknown as Record<string, unknown>)[first]; } });
// A second word is its first one: the same step, checked and written down as that.
for (const [second, first] of Object.entries(SECOND)) Object.defineProperty(Work.prototype, second, Object.getOwnPropertyDescriptor(Work.prototype, first)!);
for (const word of TAKEN_FOR) {
  const { get, value } = Object.getOwnPropertyDescriptor(Work.prototype, word) as { readonly get?: () => unknown; readonly value?: (...given: unknown[]) => unknown };
  Object.defineProperty(Work.prototype, word, { configurable: true, get(this: Work) {
    if (get || Work.frontOf(this) === 3) { const own = get ? get.call(this) : value; Work.spell(this, word); return own; }
    return (...given: unknown[]): unknown => { Work.spell(this, word); return value!.apply(this, given); };
  } });
}
answering(Work.prototype, (name, whom) => noStep(name, Work.frontOf(whom), Work.isInLibrary(whom, name)));
// Said of a set, a step is done to each photo of it. Its own verbs and those of a list stay what they are.
for (const step of [...Object.keys(TAKEN), ...Object.keys(TAKES_4), ...Object.keys(SECOND), ...Object.keys(SECOND_4)]) if (!(step in PhotoSet.prototype) && !(HANDED as readonly string[]).includes(stepNamed(step))) Object.defineProperty(PhotoSet.prototype, step, { configurable: true, value(this: PhotoSet<Work>, ...given: unknown[]) { return this.eachIn(step, (one) => (one as unknown as Record<string, (...given: unknown[]) => unknown>)[step]!(...given)); } });
/** Where a line was, looked up again after other lines changed the photo. */
const NOWHERE = { called: null, doubt: null, isColored: false, isShare: false, isOnly: false, off: null, on: null, soft: 0, worn: undefined } as const;
function movedTo(now: State, { called, doubt = null, isColored = false, isShare = false, isOnly = false, off = null, on, photo, soft, way }: State): State {
  if (now.lost && on) throw new Error(LOST);
  const by = way.every((one, n) => one === now.way[n]) ? HERE : isHere(way) ? now.way : thenBy(back(way), now.way);
  return { ...now, called, doubt, isColored, isShare, isOnly, soft, worn: undefined, isOld: true, on: movedOn(on, by, photo, now.photo), off: movedOn(off, by, photo, now.photo) as Mask | null };
}
/** Whether all of them are things of one given photo: their sizes beside each other are known then. */
const oneSource = (things: readonly unknown[]): boolean => { const names = new Set(things.map((one) => (one instanceof Work && !one.source.isMade && !one.changes() ? one.source.name() : one))); return names.size === 1 && typeof [...names][0] === 'string'; };
const formatted = (name: string, { name: format, photo }: { readonly name: string; readonly photo: Picture }): string => name.replace(/(?:\.[^./]+)?$/u, `-${format}${hasClear(photo) ? '.png' : (/\.(?:png|jpe?g|webp|tiff?)$/iu.exec(name)?.[0] ?? '.jpg')}`);
/** Said when a line is written into another one: it is no change of its own then. */
function used(...given: readonly unknown[]): void { for (const one of given.flat()) if (one instanceof Work) one.taken(); }
const STEPS_4 = [...Object.keys(TAKES_4), ...Object.keys(SECOND_4)];
/** What a line hands back, by both of its words, and what a picture from `await` can do like `photo`: every step, by both of its words. */
const GIVES: readonly string[] = [...HANDED, ...Object.entries(SECOND).flatMap(([second, first]) => ((HANDED as readonly string[]).includes(first) ? [second] : []))], STEPS = [...Object.keys(TAKEN), 'answer', ...Object.keys(SECOND).filter((second) => !GIVES.includes(second))];
function withSteps(picture: Picture, line: Work, wrong: readonly string[], strange: readonly string[]): Given<Work> {
  const front = Work.frontOf(line);
  Object.defineProperty(picture, 'wrong', { value: front === 3 ? wrong : wrong.map((one) => inWordsOf(front, one)), configurable: true });
  for (const step of front === 3 ? STEPS : [...STEPS, ...STEPS_4]) Object.defineProperty(picture, step, { value: (line as unknown as Record<string, (...given: unknown[]) => unknown>)[step]!.bind(line), configurable: true });
  // Only these: `sure` and `parts` are words of a cut thing and of what the kit's own commands make.
  if (front === 4) for (const name of ['mask', 'facts', 'cutout', 'alone']) Object.defineProperty(picture, name, { get: () => (line as unknown as Record<string, unknown>)[name], configurable: true });
  for (const name of strange) if (!(name in picture)) Object.defineProperty(picture, name, { value: () => { throw noStep(name, front, Work.isInLibrary(line, name)); }, configurable: true });
  return picture as Given<Work>;
}

/** `found[1]` to the last one; as a list for code it holds the same ones, each a line that has not begun. */
function numberedLines(count: number, one: (n: number) => Work, front: Front): readonly Work[] {
  const all = (): Work[] => Array.from({ length: count }, (_, n) => one(n + 1));
  return new Proxy([] as Work[], { get: (own, key) => {
    if (typeof key === 'string' && /^\d+$/u.test(key)) { if (front === 4 && Number(key) > count) throw new Error(`found[${key}] is not there: they go from 1 to ${count.toString()}. Something else is found by its words and a box around all of it: photo.find('the jar with its lid', [left, top, right, bottom]).`); return one(Number(key)); }
    if (key === 'length') return count;
    if (key === 'at') return (n: number) => one(n < 0 ? count + 1 + n : n);
    const known = Reflect.get(own, key) as unknown;
    return typeof known === 'function' ? (...given: unknown[]): unknown => (known as (...given: unknown[]) => unknown).apply(all(), given) : known;
  } });
}

/** A program that takes `photo` for the picture itself and has not read one under that name. */
const TAKES_PHOTO = new RegExp(`\\bphoto\\b(?!\\s*\\.\\s*(?:${[...STEPS, ...GIVES, 'wrong'].join('|')})\\b)`, 'u'), NAMES_PHOTO = /\b(?:const|let|var)\s+photo\b/u;
/** What a program of front 4 asks to have at once: names of kept things that no step and no `await` stands beside, and numbers whose mask it hands to code. */
const KEPT_IN = new RegExp(String.raw`(?<!\bawait\s+)\bkept\(\s*(['"\x60])([^'"\x60$\\]+)\1\s*\)(?!\s*\.\s*(?:${[...STEPS, ...STEPS_4, ...GIVES, 'then', 'catch'].join('|')})\b)`, 'gu');
const keptIn = (program: string): readonly string[] => [...new Set([...program.matchAll(KEPT_IN)].map(([, , name]) => name!))];
const marksIn = (program: string): readonly number[] => (/\bpx\b|\.mask\b/u.test(program) ? [...new Set([...program.matchAll(/\bfound\[\s*(\d+)\s*\](?=\s*(?:[,)\]};]|\.\s*mask\b))/gu)].map(([, n]) => Number(n)))] : []);
/** `await photo.light(0.4);` alone: whoever writes so means the line itself. */
const A_LINE = String.raw`(?:photo|open\([^()]*\)|photos\[\d+\]|found\[\d+\]|find)\s*[.(]`, IS_IDLE = new RegExp(String.raw`(?<![[(,=:?&|+.]\s*)(?<!\w[ \t]*)await\s+${A_LINE}`, 'u'), IS_RETURNED = new RegExp(String.raw`\breturn\s+(?:await\s+)?${A_LINE}`, 'u');
/** An old layer as it is handed to a program: where it lies in its file, and how large that is. */
export interface OldPicture { readonly picture: Picture; readonly name: string; readonly file: { readonly width: number; readonly height: number }; /** From places of the file to its pixels; null where it is bent. */ readonly way: Way | null }
/** Lines in a layered file (layerSet.ts). */
export interface ForLayers { /** From here on it belongs to the layered file and is not saved by itself. */ readonly take: (value: unknown) => void; /** A line, a find, or a picture of the program's own; null for words, colors and names. */ readonly pictureOf: (value: unknown) => Promise<Made> | null; /** What a line of this program saves under this name. */ readonly savedAs: (name: string) => Promise<Made> | null; /** An old layer as a line; places in it are those of the whole file, as it was seen. */ readonly lineOf: (old: OldPicture) => Work }
export interface Chains { readonly forLayers: ForLayers; /** At the desk: what stays, and how a find goes on as a line. */ readonly desk: { readonly keep: (name: string, value: unknown, /** The file it is saved as, for the owner. */ savedAs?: string) => Promise<void> | undefined; readonly kept: (name: string) => Work; /** Whether the program has put this very one under a name. */ readonly hasName: (made: unknown) => boolean; readonly lineFrom: (found: Found) => Work; readonly goesOn: (found: Found, step: readonly unknown[], says: string, work: () => Promise<Picture>) => Work }; /** What else this program is given: `photo` read already, where it hands it to a command. */ readonly before: (program: string) => Promise<{ readonly photo?: Picture }>; readonly names: Omit<Names<Work>, 'layers'> & Pick<TrialNames<Work>, 'together'>; /** What a set verb leaves to the host, asked when the program has ended. */ readonly noted: () => Promise<SetPlan | null>; /** Runs what was written; what it did is told as one sentence for each photo. `hasSaved`: the program's own code saved something. `back`: what the program returned, where that counts; true: it was a line, and is dealt with. */ readonly end: (hasSaved: () => boolean, back?: unknown) => Promise<boolean> }
/** What the steps of a find know themselves, besides `keep` (found.ts). */
const OWN_OPTIONS: Readonly<Record<string, readonly string[]>> = { color: ['finish'], away: [], ground: ['on'] };
/** A list or an object of lines and finds: none of them can be kept in it. */
const holdsThings = (value: unknown): boolean => typeof value === 'object' && value !== null && !(value instanceof Work) && (Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype) && Object.values(value).some((one) => one instanceof Work || one instanceof Found);
/** What is kept has to be read first: whoever takes a line for its picture hears that. */
const toWaitFor = (line: Work, called: string, there?: () => object, isNowhere?: unknown): Work => new Proxy(line, { ...(there ? { ownKeys: () => Reflect.ownKeys(there()), getOwnPropertyDescriptor: (_: Work, name: PropertyKey) => { const one = Object.getOwnPropertyDescriptor(there(), name); return one && { ...one, configurable: true }; } } : {}), get(target, name) { if (there && !(name in target) && name in there()) return ownOf(there(), name); const own = Reflect.get(target, name, target) as unknown; if (own === undefined && typeof name === 'string' && !(name in target) && name !== 'toJSON') throw isNowhere ?? new Error(`Reading takes a moment: write “await ${called}”.`); return typeof own === 'function' ? (own as (...given: unknown[]) => unknown).bind(target) : own; } });
/** `saveAs`: the name of what came out when the line gives none, where it is not the photo's own with “-new”. */
export function photoChains(given: ChainCommands, say: (sentence: string, isOwn: boolean) => void, saveAs: string | null = null, front: Front = 3, unit: CountedAs = front === 4 ? 4 : given.desk ? 'own' : 3): Chains {
  // Under front 3 `seen` still guesses that a number far outside is one of the photo's own pixels; a recipe runs on many photos, and there no guess holds.
  const kit: ChainCommands = front === 4 || unit === 'recipe 3' ? { ...given, seen: strictly(unit) as unknown as ChainCommands['seen'] } : given, { desk, shelf } = kit, memory = shelf?.memory ?? null, shop: Shop = { kit, front, unit, knows: { numbered: null, boxOf: () => null, keyOf: (one) => (one instanceof Work ? asNumber.get(one) ?? one : one) }, leaveRefused: (had, words) => (shelf?.leavesRefused && had && (had.on || had.said.length) && !words.includes(REFUSED_KEPT) ? (put('refused', had, null), `${words} ${REFUSED_KEPT}`) : words), counted: new Set(), strange: [], spelled: { written: new Set(), done: new Set() }, hasKept: () => isKept, pictured: async (value) => { const own = typeof value === 'string' ? byName(value) : pictureOf(value); if (own) return own; const plain: unknown = await value, came = typeof plain === 'string' && plain !== value ? byName(plain) : pictureOf(plain); if (!came) throw new Error(`Here a picture is wanted: a line, what \`await\` gives of one, the name of a file, or pixels of your own, {width, height, data} with four bytes a pixel; and it is ${typeof plain === 'object' ? 'something else' : String(plain)}.`); return came; }, all: [], printed: new Set(), memory }, { photos } = kit.files, files = new Map<string, Promise<Picture>>();
  const hasFile = (name: string): boolean => photos.includes(name) || (Array.isArray(kit.files) && (kit.files as readonly unknown[]).includes(name));
  const read = (name: string): Promise<Picture> => { const known = files.get(name) ?? call(kit.readPicture, name); files.set(name, known); return known; };
  const savedAs = (name: string, before = shop.all.length): Promise<Made> | null => shop.all.slice(0, before).filter((one) => one.saves(name)).at(-1)?.pictured(false) ?? null;
  /** A given file, else what the program has saved under this name, else what one of its lines saves: that runs only when the program has ended. */
  const byName = (name: string, before?: number): Promise<Made> => (hasFile(name) ? read(name).then(made) : savedAs(name, before) ?? call(kit.readPicture, name).then(made));
  const made = (one: Picture): Made => ({ photo: one, parts: {}, wrong: (one as { readonly wrong?: unknown }).wrong instanceof Array ? (one as unknown as { readonly wrong: readonly string[] }).wrong.filter((say) => typeof say === 'string') : [] });
  const pictureOf = (value: unknown): Promise<Made> | null => {
    if (value instanceof Work) return value.pictured();
    if (value instanceof Found || value instanceof Mask) return Promise.resolve(value.cut()).then(made);
    if (isPicture(value)) return Promise.resolve(made(froms.has(value) || states.has(value) ? value : asPicture(value)!));
    if (typeof value !== 'object' || value === null || !('names' in value) || !Array.isArray(value.names)) return null;
    // A layered file that was saved: its finished picture.
    const name = (value.names as readonly string[]).find((one) => IS_NAME.test(one));
    if (!name) throw new Error("This layered file was saved without a finished picture: .save('a.psd', 'a.jpg') makes one, and it goes on wherever a picture goes.");
    return call(kit.readPicture, name).then(made);
  };
  const begin = (name: () => string): Work => new Work(shop, { name, open: () => read(name()) });
  let numbered: string | null = null;
  /** The one photo among several files, where the others are logos or things that were cut out. */
  let lone: string | null = null;
  const findLone = async (): Promise<string | null> => { const clear = new Set<string>(); for (const name of photos) if (!IS_SOLID.test(name) && await read(name).then(isLogo, () => false)) clear.add(name); return photos.length - clear.size === 1 ? photos.find((name) => !clear.has(name))! : null; };
  const only = (): string => {
    const left = photos.length > 1 ? photos.filter((name) => !shop.printed.has(name)) : photos;
    if (left.length === 1) return left[0]!;
    if (numbered && left.includes(numbered)) return numbered;
    if (lone && left.includes(lone)) return lone;
    if (front === 4 && left.length) throw new Error(`There are ${left.length.toString()} photos, and \`photo\` is none of them: name one, open('${left[0]!}'), or take \`photos\`, all of them.`);
    throw new Error(left.length ? `There are ${left.length.toString()} photos: open('${left[0]!}') is one of them, and photos are all.` : 'There is no photo here. Layered files open with await openFile(name).');
  };
  const photo = begin(only), { found } = kit, all = photos.map((name) => begin(() => name));
  const set = front === 4 && kit.set ? setHere({
    ...kit.set, say: (words) => { say(words, true); }, doubt: kit.doubt, names: photos, counted: unit, lighter: (picture, by) => call(kit.fixLight, picture, { by }),
    lineOf: (name, value) => (value instanceof Work ? value : new Work(shop, { name: () => name, open: async () => (await shop.pictured(value)).photo, isMade: true }).goOn()),
  }) : null;
  let isIdle = false, isReturned = false, isKept = false, tail: Promise<void> = Promise.resolve();
  /** Lines that were kept in this program, and what is still being worked out for it. */
  const lines = new Map<string, Work>(), leaving: Promise<void>[] = [];
  /** What was kept before and is named in this program of front 4: it is read ahead, so that code has it at once. `on`: what its line is for. */
  const ahead = new Map<string, { readonly value: unknown; readonly on: Mask | null }>(), marks = new Map<number, Mask>(), nowhere = new Map<string, unknown>();
  const readAhead = async (program: string): Promise<void> => {
    for (const name of shelf ? keptIn(program) : []) try {
      const value = await shelf!.kept(name), key = isPicture(value) ? lineOf.get(value) : undefined, on = key === undefined ? null : (await memory!.get(key, value as Picture))?.on;
      ahead.set(plainName(name), { value, on: on && isPicture(value) ? maskOf(value, on) : null });
    } catch (error) { try { nowhere.set(plainName(name), error); /* Said when the program asks for it, for by then it may have kept something there. */ } catch { /* No name at all, as in a comment or a text: kept says so where it is called. */ } }
    if (found?.length) for (const n of marksIn(program)) try { if (n <= found.length) marks.set(n, await offered(n).mask); } catch { /* Said there, too. */ }
  };
  const named = new WeakSet<object>(), hasName = (made: unknown): boolean => typeof made === 'object' && made !== null && named.has(made);
  /** With the key by which the next program finds it; where nobody can say how it came about, by what it holds. */
  const put = (name: string, state: State, key: string | null, savedAs?: string): void => { const own = key ?? stateKey(state); shelf!.keep(name, state.photo, own, savedAs); memory!.beside(own, state); };
  const keep = (name: string, value: unknown, savedAs?: string): Promise<void> | undefined => {
    isKept = true;
    if (typeof value === 'object' && value !== null) named.add(value);
    if (value instanceof String) return keep(name, value.valueOf(), savedAs);
    if (front === 4 && savedAs === undefined && plainName(name).toLowerCase() === 'refused') throw new Error("keep: “refused” is the kit's own name, for what a line had before it was refused. Take another one: keep('result', …).");
    if (front === 4 && holdsThings(value)) throw new Error(`keep: “${name}” holds several things, and each is kept under a name of its own: for (const [name, one] of Object.entries(all)) keep(name, one). A number, a text, or a list or an object of these is kept as one.`);
    const plain = savedAs === undefined ? plainName(name) : savedName(savedAs), line = value instanceof Work ? value : value instanceof Found ? lineFrom(value) : null, was = typeof value === 'object' && value !== null ? states.get(value) : undefined;
    ahead.delete(plain); nowhere.delete(plain);
    const after = (work: () => Promise<void>): Promise<void> => { tail = tail.catch(() => undefined).then(work); tail.catch(() => undefined); leaving.push(tail); return tail; };
    if (!line) {
      lines.delete(plain);
      // Not waited for yet, `keep('a', recolor(photo, found[1], …))`: it is kept when it is there.
      if (value instanceof Promise || (front === 4 && isOnItsWay(value))) return after(async () => { const one = value instanceof Promise ? await (value as Promise<unknown>) : await arrived(value); const more = lines.has(plain) ? undefined : keep(plain, one, savedAs); if (more) leaving.push(more); });
      if (was) { const isAsMade = !was.isRead(); put(plain, isAsMade ? was.state : { ...was.state, photo: value as Picture }, isAsMade ? was.key : null, savedAs); } else shelf!.keep(plain, value, undefined, savedAs);
      // The program's own code has it at once from here on, as the next program does.
      if (front === 4 && value !== null && value !== undefined) { const on = was && !was.isRead() ? was.state.on : null; ahead.set(plain, { get value() { return shelf!.keptHere(plain); }, on: on && isPicture(value) ? maskOf(value, on) : null }); }
      return undefined;
    }
    line.taken(); lines.set(plain, line);
    return after(() => line.leave((state, key) => { put(plain, state, key, savedAs); }));
  };
  const kept = (name: string): Work => {
    const own = lines.get(plainName(name)), first = ahead.get(plainName(name));
    if (own) return own.goOn();
    // A number, a text or a list is there as it is.
    if (first && !isCoverGrid(first.value) && !isPicture(first.value)) return copyOfKept(first.value) as Work;
    let value: Promise<unknown> | null = null, mine: object | null = null, isRead = false;
    /** A copy for this one alone, for code may write into it. */
    const here = (): object => (mine ??= copyOfKept(first!.value) as object);
    const plain = (): Promise<unknown> => { value ??= first ? Promise.resolve(here()) : shelf!.kept(name); return value; };
    const state = async (): Promise<State> => {
      const one = await plain();
      if (one instanceof Mask) return { ...begun(one.picture), isOld: true, on: one };
      if (isPicture(one)) { const key = lineOf.get(one); return (key === undefined ? null : await memory!.get(key, one)) ?? begun(one); }
      const given = typeof one === 'object' && one !== null && 'data' in one && 'width' in one ? await read(only()) : null;
      if (!given) throw new Error(`“${name}” is kept as a value and is no picture that a step can go on from: await kept('${name}') gives it.`);
      return { ...begun(given), isOld: true, on: maskOf(given, one) };
    };
    const key = async (): Promise<string | null> => { const one = await plain(); return isPicture(one) ? (isRead ? undefined : lineOf.get(one)) ?? picturePrint(one) : null; };
    const line = new Work(shop, { name: only, isMade: true, open: async () => (await state()).photo, state, plain, key });
    if (!first) return toWaitFor(line, `kept('${name}')`, undefined, nowhere.get(plainName(name)));
    // Whoever has read the pixels may have changed them: what follows is worked out anew.
    const there = (): object => { const one = here(); if (!isRead && isPicture(one)) { const { data } = one; Object.defineProperty(one, 'data', { configurable: true, enumerable: true, get: () => { isRead = true; Object.defineProperty(one, 'data', { configurable: true, enumerable: true, writable: true, value: data }); return data; } }); } return one; };
    return isThere(toWaitFor(line, `kept('${name}')`, there), { picture: () => mine ?? first.value, cover: () => (first.on && !isRead ? first.on : mine ?? first.value) });
  };
  const lineFrom = (found: Found): Work => { const of = found.made?.[0] === 'find' ? found.made[1] : null; return new Work(shop, { name: typeof of === 'string' ? () => of : only, open: () => found.mask.then((mask) => mask.picture), ...(typeof of === 'object' && of !== null ? { isMade: true as const } : {}) }).find(found); };
  /** Whether a find's own step does all that was asked for; else the line does it, and nothing is left out in silence. */
  const isOwn = (name: string, what: unknown, how: unknown): boolean => {
    const { keep: stays, ...rest } = (name === 'away' ? what : how) as { readonly keep?: unknown } | undefined ?? {};
    return (name === 'away' || typeof what === 'string') && ![stays].flat().some((one) => one instanceof Work) && Object.keys(rest).every((option) => OWN_OPTIONS[name]?.includes(option));
  };
  /** The first step of a find is its own; behind another change, or with more than it knows, it is the line's. */
  const goesOn: Chains['desk']['goesOn'] = (found, [name, ...given], says, work) => {
    const own = isOwn(name as string, given[0], given[1]) && !(name === 'ground' && kit.leftOpen), line = lineFrom(found) as Work, usual = name === 'color' ? line.color(given[0] as string, given[1] as object) : name === 'away' ? line.away(given[0] as object) : line.ground(given[0] as string, given[1] as GroundHow);
    shop.all.splice(shop.all.indexOf(usual), 1); line.hasMore = false;
    const made = new Work(shop, line.source, line, async (state, all) => { if (!own || state.said.length || state.photo !== state.given) return usual.step!(state, all); const mask = maskOf(state.photo, state.on), photo = await work(); return { ...state, photo, isOld: true, parts: { mask }, said: [sentence(says)] }; }, { made: ['found', name, ...given], isChange: true });
    // Under front 4 nobody asks for the last step of a find: a line that nobody took is kept by the end of the lines.
    if (front === 3) made.taken();
    return made;
  };
  /** `found[n]`. At the desk its first color, clearing or plain ground is still the find's own code, which settles by the colors where what stays begins: the road's differs there. */
  const asNumber = new WeakMap<Work, number>(), offered = (n: number): Work => {
    const line = new Work(shop, { name: only, open: () => read(only()) }, photo, async (state) => ({ ...state, on: maskOf(state.photo, await found![n]!.mask), isOld: true }), { isOffered: true, isWhere: true });
    const mark = marks.get(n);
    if (mark) { isThere(line, { cover: () => mark, picture: () => mark.cut('the thing') }); Object.defineProperty(line, 'mask', { configurable: true, get: () => soon(Promise.resolve(mark), '(await found[1].mask).box', mark) }); }
    asNumber.set(line, n);
    if (!desk) return line;
    const asFound = (one: unknown): unknown => (one instanceof Work && asNumber.has(one) ? found![asNumber.get(one)!] : Array.isArray(one) ? one.map(asFound) : isHow(one) && 'keep' in one ? { ...one, keep: asFound(one.keep) } : one);
    for (const [step, takes] of [['color', (what: unknown) => typeof what === 'string'], ['ground', (what: unknown) => typeof what === 'string'], ['away', (what: unknown) => what === undefined || isHow(what)]] as const) {
      const usual = (line as unknown as Record<string, (...given: unknown[]) => unknown>)[step]!, own = (...given: unknown[]): unknown => (takes(given[0]) && !given.some(isOnItsWay) ? spoken(4, () => (found![n] as unknown as Record<string, (...given: unknown[]) => unknown>)[step]!(...asGiven(4, step, given).map(asFound))) : usual.apply(line, given));
      for (const word of [step, ...Object.entries(SECOND).flatMap(([second, first]) => (first === step ? [second] : []))]) Object.defineProperty(line, word, { value: (...given: unknown[]): unknown => { Work.spell(line, word); return own(...given); } });
    }
    return line;
  };
  const forLayers: ForLayers = {
    take: (value) => { used(value); }, pictureOf,
    savedAs,
    lineOf: ({ file, name, picture, way }) => {
      // What is clear in it is no part of the thing.
      const own = { ...picture, left: 0, top: 0 }, given = way ? { ...file, left: 0, top: 0, data: new Uint8ClampedArray(0) } : own;
      return new Work(shop, { name: () => name, open: () => Promise.resolve(own), isMade: true, state: () => Promise.resolve({ ...begun(own), given, way: way ?? HERE, called: name, on: hasClear(own) ? maskOf(own, own) : null, isOld: true, ...(way ? {} : { lost: 'places' as const }) }) });
    },
  };
  return {
    forLayers,
    desk: { keep, kept, hasName, lineFrom, goesOn },
    names: {
      readPicture: async (name) => new Work(shop, { name: () => name, open: async () => call(kit.readPicture, name) }).opened() as Promise<Given<Work>>,
      photo, mix, photos: set ? new PhotoSet(all, set.kit) : all, find: (what: string | Ready, place?: Many<Place | Ready>) => photo.find(what, place),
      open: (one) => {
        used(one);
        const before = shop.all.length, isGiven = typeof one === 'string' && (hasFile(one) || !IS_NAME.test(one) || !shop.all.some((line) => line.saves(one)));
        if (isGiven) return begin(() => one);
        let known: Promise<State> | null = null;
        // What is wrong in the line that it came from goes along.
        const state = (): Promise<State> => known ??= (async () => { const { photo: own, wrong = [] } = await (typeof one === 'string' ? byName(one, before) : shop.pictured(one)), plain = own.left || own.top ? { ...own, left: 0, top: 0 } : own; return { ...begun(plain, wrong), ...froms.get(own) }; })();
        // Put together from several photos it is named for none of them.
        return new Work(shop, { name: typeof one === 'string' ? () => one : () => (photos.length === 1 ? photos[0]! : 'picture.jpg'), open: async () => (await state()).photo, isMade: true, isOpened: true, state });
      },
      // Its parts may be lines, finds, masks or cut things; what comes back is a line, too.
      together: (given, asked: TogetherOptions = {}) => {
        const how = front === 4 ? atOnce(asked) as TogetherOptions : asked;
        const things = front === 4 && found?.length && Array.isArray(given) ? given.map((one) => (typeof one === 'number' ? offered(one) : one)) : given;
        if (!Array.isArray(things) || !things.length) throw new Error("together takes a list of things: together([open('a.jpg').find('the mug', [left, top, right, bottom]), open('b.jpg').find('the jar', [left, top, right, bottom])]).");
        used(...things as unknown[]);
        let made: Promise<Group & { readonly doubts: readonly string[] }> | null = null;
        const make = (): NonNullable<typeof made> => made ??= Promise.all((things as readonly unknown[]).map(async (given) => { const one: unknown = front === 4 && isOnItsWay(given) ? await arrived(given) : front === 4 ? atOnce(given) : given; return one instanceof Work ? one.thingItself() : { thing: one instanceof Found ? await one.cut() : one instanceof Mask ? one.cut() : one, wrong: [] }; })).then((all) => { const isOne = front === 4 && how.tall === undefined && all.length > 1 && oneSource(things), tall = isOne ? all.map(({ thing }) => { const ink = inkBox(thing as Picture)!; return ink.bottom - ink.top; }) : null, given = front === 4 ? { ...how, ...(typeof how.gap === 'number' && how.gap >= 1 ? { gap: { seen: how.gap } } : {}) } : how, group = spoken(front, () => call(kit.together, all.map(({ thing }) => thing), tall ? { ...given, tall } : given)); return Object.assign(group, { doubts: [...all.flatMap(({ wrong }) => wrong), ...(group.asks ? [group.asks] : [])] }); });
        return new Work(shop, { name: () => 'together.jpg', open: make, isMade: true }).next(async (state) => { const { asks, doubts, parts: { things: set }, said, wrong } = await make(); return { ...state, ...(front === 4 ? { placed: new Map((things as readonly unknown[]).map((one, n) => [shop.knows.keyOf(one), set[n]!])) } : {}), wrong: [...state.wrong, ...doubts], said: [said, ...wrong.filter((one) => one !== asks)] }; }, { isChange: true });
      },
      ...(found && (!saveAs || front === 4) ? { found: numberedLines(found.length, offered, front) } : {}),
    },
    before: async (program) => { shop.strange = strangeIn(program, front); if (front === 4) shop.spelled.written = new Set(TAKEN_FOR.filter((word) => new RegExp(String.raw`\.\s*${word}\b`, 'u').test(program))); isIdle = IS_IDLE.test(program); isReturned = IS_RETURNED.test(program); numbered = await kit.foundIn?.() ?? null; shop.knows.numbered = numbered; if (front === 4 && !numbered && photos.length > 1 && photos.length <= MOST_AT_ONCE && NAMES_ONE.test(program)) lone = await findLone(); await set?.begin(); if (set) shop.knows.boxOf = set.boxOf; if (front === 4) await readAhead(program); if (!TAKES_PHOTO.test(program) || NAMES_PHOTO.test(program)) return {}; try { return { photo: await photo.opened() }; } catch { return {}; } },
    noted: async () => await set?.noted() ?? null,
    end: async (hasSaved, back) => {
      for (let n = 0; n < leaving.length; n += 1) await leaving[n];
      if (!hasSaved()) Work.keepOpened(shop);
      const line = typeof back === 'object' && back !== null ? cameFrom.get(back)?.() ?? null : null, returned = line?.changes() ? line : null;
      await Work.end(shop, say, saveAs, { isIdle: isIdle && !(desk && hasSaved()), isReturned: isReturned && back === undefined && !hasSaved(), returned });
      const first = hasSaved() ? spelledFirst(shop.spelled.done) : null;
      if (first) kit.note?.(first);
      return returned !== null;
    },
  };
}
