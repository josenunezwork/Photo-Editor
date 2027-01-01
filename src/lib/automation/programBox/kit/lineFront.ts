/**
 * THE FRONT of the lines: every name a program can use in one, what it takes and what it gives back. `Work` in photoChain.ts has to fit it, the
 * guide (program/chainPage.ts) tells it to models, lineFront.test.ts holds each promise, askDesk/linesLeft.test.ts those of `keep` and `kept`.
 *
 * What stands behind a call may be made better at any time. The front is frozen: calls and options are added
 * and never renamed, taken away or given another meaning, for saved programs go on running; a new one begins under `TRIAL` and is not told to
 * models. `version` goes up when something is added to what models are told. The names `project`, `brand` and `recipe` are kept for later doors.
 */
import type { PixelKit } from '@/lib/automation/programBox/pixelKit/pixelKit';

import type { FinishOf } from './finish';
import type { ListRow } from './filledPattern';
import type { Doc } from './kit';
import type { LayerPicture } from './layerList';
import type { RowValues } from './layerSet';
import type { ColorRule } from './lineRules';
import type { SECOND } from './lineNames';
import type { Circle, Outline, Place, Share } from './linePieces';
import type { Mask } from './maskOf';
import type { areas, change, cut, measure } from './ownPlaces';
import type { PhotoOfSet, PhotoSet } from './photoSet';
import type { fill, Picture, resize } from './pictures';
import type { RecipeNames } from './recipeNames';
import type { RowName } from './rowNames';

export const FRONT = { version: 3, isFrozen: true } as const;

/** What goes wherever a place goes: a number of a find, a mask, or a line, meant is what that line is for. */
export type Named<L> = number | Mask | L;
export type Where<L> = Place | Named<L>;
/** What stays: also a color by its name, `'#ffffff'`. */
export type Keep<L> = Where<L> | string | readonly (Where<L> | string)[];
/** What a line gives to code: a picture that goes on like `photo`. `wrong`: what was measured against it, for the writer; empty when nothing was. */
export type Given<L> = Picture & Omit<L, (typeof HANDED)[number] | 'then'> & { readonly wrong: readonly string[] };
/** What the last step was made of; what it has none of is missing. */
export interface Parts { readonly ground?: Picture; readonly shadow?: Picture; readonly thing?: Picture; readonly mask?: Mask }
/** What was measured of what a line is for. `box` and `foot` count as a place on that line does, so they go back into one as they are. */
export interface Facts {
  /** Around all of it: [left, top, right, bottom], and by these names. */ readonly box: readonly number[] & Readonly<Record<Side, number>>;
  /** The y on which it stands, and the sides where the photo cuts it off. */ readonly foot: number; readonly cutOff: readonly Side[];
  /** Its share of the box, 0 to 1. */ readonly filled: number;
  /** The mean of it, and that color in a word. */ readonly color: string; readonly name: string;
  /** Largest first, each clearly unlike the others; `share` of all of it. */ readonly colors: readonly { readonly color: string; readonly name: string; readonly share: number }[];
  /** 0 black to 1 white. A twentieth of it is darker than `dark`, half of it than `middle`, a twentieth lighter than `bright`. */ readonly brightness: number; readonly light: { readonly dark: number; readonly middle: number; readonly bright: number };
  /** Under front 4. The typical color along the edges of its photo, null where they are clear. */ readonly ground?: string | null;
  /** Under front 4. How crisp its edges are, 0.2 soft and 0.6 crisp, null where it is too thin to tell; the degrees clockwise by which its long lines lean; how much is going on in it, 0 even to 1 busy. */ readonly sharpness?: number | null; readonly tilt?: number; readonly detail?: number;
}
export type Side = 'left' | 'top' | 'right' | 'bottom';
/** The size of a picture, spelled one way in every call: '4:5', 'square', 'portrait', 'landscape', 'story', 'wide', 'banner', or [width, height] in its own pixels. */
export type Size = string | readonly [number, number];

/**
 * One unit: places and `soft`, `grow`, `shrink`, `rim` count the pixels of the photo as it was seen, its longer side 640 under front 3 and 1000 under front 4
 * (`seenEdge`, seenUnit.ts), however large the file is; a smaller photo counts its own. Rules count from 0 to 1. Only `size` counts the pixels of the file.
 */
export interface GroundHow {
  /** Another size than the photo's; the thing stands large in its middle then. A shape alone holds all of the photo. */
  readonly size?: Size;
  /** Where the shadow falls; false for none. */
  readonly on?: 'floor' | 'wall' | false;
  /** How strong the shadow is, 1 as it is by itself; or a picture of one's own. */
  readonly shadow?: number | false | Picture;
  /** How much of the picture's height or width the thing fills, and where the middle of its foot stands: shares from 0 to 1. When the photo has no pixels for that, `wrong` says so. */
  readonly fills?: number; readonly at?: readonly [number, number];
  /** The wish leaves size and place open: of one photo, and where it asks for nothing but this ground, the thing is set large in the middle. It is the name of the thing in the wish, true where it has none there. */
  readonly open?: string | boolean;
}
export interface WriteHow<L> {
  /** What nothing may lie on; not needed when the line is for a thing. */ readonly keep?: Keep<L>;
  readonly as?: 'title' | 'badge' | 'price' | 'tag' | 'caption' | 'strip'; readonly at?: Corner; readonly was?: string;
  readonly color?: string; readonly shape?: 'round' | 'label'; /** A small badge, the same size on all photos of a set. */ readonly small?: boolean; /** Of the whole picture with its strip. */ readonly size?: Size;
}
export type Corner = 'top left' | 'top' | 'top right' | 'left' | 'middle' | 'right' | 'bottom left' | 'bottom' | 'bottom right';
export interface FitHow<L> {
  /** What stays whole; not needed when the line is for a thing. */ readonly keep?: Keep<L>;
  /** Where the middle of its foot stands, in shares of the new picture, as in `ground`. */ readonly at?: readonly [number, number];
  /** Free ground around it, a share of the shorter side. */ readonly margin?: number; /** The file is no heavier than so many kB. */ readonly weight?: number;
}
export interface PrintHow<L> { readonly on: 'flat' | 'cloth' | 'round'; readonly size?: 'small' | 'medium' | 'large'; readonly at?: readonly [number, number] | 'spot'; readonly keep?: Keep<L> }
export interface AddHow<L> {
  /** A corner word, or shares of the photo for its middle. Without it: the corner where the least is going on and that touches neither `keep` nor a found thing. */ readonly at?: Corner | readonly [number, number];
  /** Its longer side as a share of the photo's shorter one; 0.15 by itself. */ readonly fills?: number; /** 0 to 1. */ readonly opacity?: number;
  /** What nothing may lie on. */ readonly keep?: Where<L> | readonly Where<L>[];
}

/**
 * One line. A step changes nothing by itself and gives a line that is one step longer. Places are of the small picture as it was seen, and stay
 * good behind each step. What a step cannot stand behind it adds to `wrong`: `await` gives the picture all the same, and only a line that is saved by
 * itself refuses, with what is wrong and a next step. An option or a value that a call does not know is refused, never left out in silence.
 */
export interface Line<L> extends PromiseLike<Given<L>> {
  // Where
  /** A box: cut out by the model, whole. An outline: taken as it is, its rim laid on the edge near by. A find, a mask or a line: looked for in the box around that. A list: one thing in several pieces. */
  find(what: string, place: Where<L> | readonly Where<L>[]): L;
  find(what: Named<L>): L;
  part(color: string, place?: Where<L> | readonly Where<L>[]): L;
  /** Narrows what is there: after a thing it stays inside of it. */
  only(place: Where<L> | readonly Where<L>[] | Share, how?: { /** Over so much it fades out. */ readonly soft?: number }): L;
  join(other: Where<L> | readonly Where<L>[]): L;
  /** On its own: all but that. */
  without(other: Where<L> | readonly Where<L>[]): L;
  grow(px: number): L;
  shrink(px: number): L;
  rim(px?: number): L;
  // What
  /** What has another color, print, leather, metal, stays by itself; with `all` it takes the new one, too: an opal, a melange, a pattern. */
  color(color: string | ColorRule, how?: { readonly keep?: Keep<L>; readonly all?: boolean }): L;
  /** -1 to 1. `warmer`, too, below 0 cooler: white, skin and strong colors are kept from it. */
  light(by: number | { /** What is white in truth. */ readonly white: Where<L> } | { readonly warmer: number }): L;
  /** Out of focus, 0 to 1: `keep` stays sharp, and the ground is sharp at its foot and softer farther off; the same everywhere with `depth: false`. Behind `only` that place alone. */
  blur(much: number, how?: { readonly keep?: Keep<L>; readonly depth?: boolean | number }): L;
  ground(what: string | ColorRule | Picture | L, how?: GroundHow): L;
  away(where?: Where<L> | readonly Where<L>[] | { readonly keep?: Keep<L> }, how?: { readonly keep?: Keep<L> }): L;
  write(lines: string | readonly string[], how?: WriteHow<L>): L;
  print(logo: string | Picture | L, corners: Outline, how: PrintHow<L>): L;
  reword(place: Where<L>, old: string, now: string): L;
  /** The whole photo, clockwise; refused right behind a thing. No empty corner is left, and a quarter turn loses nothing. */
  turn(degrees: number, how?: { readonly level?: boolean }): L;
  /** The same photo in another format or size: even ground goes on, else it is cropped, words are not cut. A list gives a file for each and comes last. */
  fit(size: Size | readonly Size[], how?: FitHow<L>): L;
  fit(width: number, height: number, how?: FitHow<L>): L;
  // Own code
  /** `x` and `y` go from 0 to 1 over what the line is for, as in `color`. */
  change(rule: (r: number, g: number, b: number, a: number, x: number, y: number) => readonly number[]): L;
  /** Behind `only` what comes back is laid over the picture there and nowhere else, so a picture of the same size put in so shows only there. */
  own(work: (picture: Picture, mask: Mask) => Picture | L | Promise<Picture>): L;
  // The end
  /** The picture as it is at this point, under each of these names; a line may save several times. */
  save(...names: readonly string[]): L;
  say(words: string): L;
  // Handed back
  readonly mask: Promise<Mask>;
  /** How much of its rim lies on an edge of the photo, 0 to 1. */
  readonly sure: Promise<number>;
  /** `ground`, `shadow` and `thing` of a new ground; the `mask` of what else changed. */
  readonly parts: Promise<Parts>;
}
/** The names beside a line. */
export interface Names<L> {
  /** The one photo; it stays the photo, whatever is made of it. */ readonly photo: L;
  /** All of them. */ readonly photos: readonly L[];
  /** One by its name, a picture that the program's own code made, or what `await layers(…)` gives: its finished picture. */ readonly open: (one: string | Picture | LayersMade | PromiseLike<Picture | LayersMade>) => L;
  readonly find: Line<L>['find'];
  /** What stands in the one photo, by its number from 1 on, and a list for code: `for (const one of found)`, `found.map(…)`. Missing where nothing was found. */ readonly found?: readonly L[];
  /** What it reads goes on like `photo`, too. */ readonly readPicture: (name: string) => Promise<Given<L>>;
  /** At the desk, where one program follows the other: a line, a picture, a mask, a number or a list stays under a name. */ readonly keep?: (name: string, what: unknown) => Promise<void> | undefined;
  /** What was kept, as a line that goes on: `kept('a').light(0.3)` writes only what is new, for the same thing, with its newest outline. `await kept('a')` is what was kept: a line's picture, or the mask, the number, the list. */ readonly kept?: (name: string) => L;
  /** Between two colors, 0 to 1, for a rule. */ readonly mix: (one: string | readonly number[], other: string | readonly number[], share: number) => number[];
  /** One layered file, in lines of its own. */ readonly layers: (file: string) => Layers;
}

/**
 * Words, the name of a picture, a color, null for hidden, true for shown; for a photo also a picture or a line. For several layers a list, too, or a
 * function of what was there: the old words, or of a photo its old picture as a line, which goes back where it lay. Places in that line are those of the whole file as it was seen.
 */
export type LayerValue = LayerOne | readonly LayerOne[] | ((was: string & OldLayer, number: number) => LayerOne | Promise<LayerOne>);
type LayerOne = string | number | boolean | null | Picture | PromiseLike<Picture>;
export type OldLayer = Line<OldLayer>;
/** A line for a layered file: each step gives a new one here, too. It is saved beside the given file, layered and as a picture. */
export interface Layers extends PromiseLike<LayersMade> {
  /** `{Title: 'Tomato soup', Photo: 'soup.jpg', Plate: '#2f6b46', Badge: null, 'Price *': (was) => …}` */
  set(values: Readonly<Record<string, LayerValue>>): Layers;
  /** The same design in these formats as well. */
  sizes(...all: readonly (Size | readonly string[])[]): Layers;
  /** What the file has to keep to; alone it only looks and saves nothing. */
  check(how?: { readonly colors?: readonly string[]; readonly fonts?: readonly string[]; readonly smallest?: number; readonly contrast?: number }): Layers;
  /** Each layer as a picture of its own, top first, with its name, kind, box, words, fonts and colors. */
  readonly all: Promise<readonly LayerPicture[]>;
  /** A file for each row of a list, `'products.csv'` or the rows; with a function of the row it is a `set` for that row. */
  each(list: string | readonly ListRow[], values?: RowValues): Layers;
  save(...names: readonly (RowName | readonly string[])[]): Layers;
  say(words: string): Layers;
}
/** `wrong`: what to look at, one sentence each. A layered file is saved with it, for all of it can be changed there, and the person is told. */
export interface LayersMade { readonly ok: boolean; readonly names: readonly string[]; readonly wrong: readonly string[]; readonly said: string }


/** The steps that the guide tells of, in its order. */
export const STEPS = ['find', 'part', 'only', 'join', 'without', 'grow', 'shrink', 'rim', 'color', 'light', 'blur', 'ground', 'away', 'write', 'print', 'reword', 'turn', 'fit', 'change', 'own', 'save', 'say'] as const satisfies readonly (keyof Line<unknown>)[];
/** Planned and built, with the shape that is agreed; into `Line` and the guide when they hold on several unlike photos. Until then no model is told of them. */
export interface Trial<L> {
  /** Alone on a picture of a given size, as large as looks even beside the others of a set, and on the line that all stand on. `margin` and `line`: shares. (libfit) */
  stand(how?: { readonly size?: Size; readonly ground?: string; readonly margin?: number; readonly on?: 'floor' | 'wall'; readonly line?: number }): L;
  /** In the light and tint, and after `find` on the ground, of another photo, which leads and stays as it is; the thing keeps its colors. (libmatch) */
  like(other: string | Picture | L, how?: { readonly light?: boolean | number; readonly color?: boolean | number; readonly ground?: boolean; readonly shadow?: boolean | number }): L;
  /** A slanted face, 4 corners, or a round one, 6 points, laid flat in even light, worked on, and put back; places in it are still those of the photo. (libmatch) */
  laidFlat(place: Where<L>, work: (front: Given<L>, at: (place: Place) => unknown) => unknown, how?: { readonly keep?: Keep<L>; readonly light?: boolean }): L;
  /** The thing the line is for, so many times as large, on the spot where it stands; its shadow goes along and the ground behind it is filled. Larger than 1.6 it is not sharp, and `wrong` says so. Smaller is refused before more than one kind of ground. (libmatch) */
  scale(times: number): L;
  /** The thing elsewhere in its photo, in pixels as seen: to the right and down, below 0 to the left and up; refused before more than one kind of ground. (libmatch) */
  move(right: number, down?: number): L;
  /** Glass or clear plastic: `clear` is the place around that part alone, and the new ground shows through it. (rims) */
  ground(what: string | ColorRule | Picture | L, how?: GroundHow & { readonly clear?: Where<L> | readonly Where<L>[] }): L;
  /** With another surface. (libmatch) */
  color(color: string | ColorRule, how?: { readonly keep?: Keep<L>; readonly finish?: FinishOf }): L;
  /** The where-words of a mask, counted as the line counts: its rim fades out over so much; it is evened over so much; holes that are flaws are closed; only its largest piece, or so many; without what is thinner than that; only the letters and fine lines in it, none wider than that. */
  soften(by: number): L; smooth(by: number): L; fillHoles(): L; biggest(many?: number): L; withoutThin(under: number): L; letters(widest?: number): L;
  /** What hangs together with a spot. With `apart`, how far its color may lie off, it is a mask's `flood`; without it, what the desk's `find([x, y])` takes for the thing there. */
  find(spot: readonly [number, number], how?: { readonly apart?: number }): L;
  /** Behind `only(box)` or a find: the printed line there. */
  reword(old: string, now: string): L;
  /** A picture laid flat on top: a badge, a sticker, a second photo. The line says where it was laid, and `parts.mask` is that place. */
  add(picture: string | Picture | L | PromiseLike<Picture>, how?: AddHow<L>): L;
  /** The whole photo mirrored: 'across', left and right change places, or 'down'. Refused right behind a thing, as `turn` is. */
  flip(way?: 'across' | 'down'): L;
  readonly facts: Promise<Facts>;
  /** The thing by itself as `cutOut` gives one, clear around it and cut close. `left` and `top`: where it lay, so `doc.add` lays it there and `open(…)` goes on with it. */
  readonly alone: Promise<Picture>;
}
/** A side of a place: words and pictures are centered to it, in the free room next to it, and on it only with `on`. `true` is what the line is for. */
export type BesidePlace<L> = Where<L> | readonly Where<L>[] | true;
export type Beside<L> = { /** Of words alone: large, with the thing before their lower part. */ readonly behind: BesidePlace<L> } | { readonly under: BesidePlace<L> } | { readonly above: BesidePlace<L> } | { readonly beside: BesidePlace<L> } | { readonly on: BesidePlace<L> };
/** A side that light comes from. */
export type LightFrom = 'left' | 'right' | 'top' | 'top left' | 'top right';
/** A soft shadow: how dark, 0 to 1; how soft, in the pixels of a line or as a share, where 0.5 is as soft as it is by itself; and the side the light comes from, so that it falls to the other one. With `right` or `down`, in the pixels of a line, it is a drop shadow and lies on no ground. */
export interface ShadowHow { readonly strength?: number; readonly soft?: number; readonly right?: number; readonly down?: number; readonly from?: LightFrom }
/** A part of a photo and its words: a name, a number, or for 'sizes' the height and the width that are written beside it. */
export interface Noted4<L> { readonly at: Where<L> | readonly [number, number]; readonly say?: string | number; readonly height?: string; readonly width?: string }
/**
 * Steps of front 4 alone, built and callable, told in no guide yet. Under front 3 a line has none of them. The sliders go from -1 to 1 and 0 changes nothing,
 * as `light` does; each effect counts from 0 to 1; all work on the photo, or behind a where only there.
 */
export interface Steps4<L> {
  contrast(by: number): L; saturation(by: number): L; /** Below 0 cooler; `light({warmer})` does the same. */ warmth(by: number): L; /** Below 0 softer. */ sharpen(by: number): L; /** The dark tones, and the light ones. */ shadows(by: number): L; highlights(by: number): L;
  /** Black and white, or as much of the way there as `by` says, 0 to 1. */ grayscale(by?: number): L;
  grain(by?: number): L; /** Darker toward the corners. */ vignette(by?: number): L;
  /** A rim around what the line is for, around what was written or placed just before, or around a picture; '#ffffff' and 8 by themselves. */ outline(color?: string, width?: number): L; outline(how: { readonly color?: string; readonly width?: number }): L;
  /** Soft light around the same; '#ffffff' and 24. */ glow(color?: string, size?: number): L; glow(how: { readonly color?: string; readonly size?: number }): L;
  /** A thing gets the shadow of its shape on the ground it stands on; with `right` or `down`, and for words and a placed picture, a drop shadow. */ shadow(how?: ShadowHow): L;
  /** What was written or placed just before, or a whole picture, clearer by so much, or left at this share. */ fade(by: number): L; opacity(share: number): L;
  /** Names, numbers or sizes of parts, each with its line, where nothing is covered. */ label(parts: readonly Noted4<L>[], how?: { readonly as?: 'names' | 'numbers' | 'sizes'; readonly keep?: Keep<L>; readonly color?: string }): L;
  /** From one spot or thing to another; what is pointed at stays free. */ arrow(from: Noted4<L>['at'], to: Noted4<L>['at'], how?: { readonly color?: string; readonly width?: number }): L;
  /** A line with ends and its words beside it. */ measure(from: Noted4<L>['at'], to: Noted4<L>['at'], words: string, how?: { readonly color?: string; readonly width?: number }): L;
}
/** What steps of front 3 take besides, under front 4 alone. */
export interface More4<L> { readonly write: { readonly bold?: boolean; readonly at?: Beside<L> }; readonly add: { /** `true`, or as `shadow` takes it. */ readonly shadow?: boolean | number | ShadowHow; readonly at?: Beside<L> }; readonly ground: { /** The mirror image of the thing below it, 0 to 1. */ readonly reflection?: number; /** Also a corner word, or a spot as the new picture is seen. */ readonly at?: Corner | readonly [number, number]; /** `true`, or as `shadow` takes it. */ readonly shadow?: boolean | number | Picture | ShadowHow } }
/** The second words of lineNames.ts: each takes what its first one takes. */
export type Second<L> = { readonly [K in keyof typeof SECOND]: (Line<L> & Trial<L>)[(typeof SECOND)[K]] };
export interface TrialNames<L> {
  /** Several things as one picture, a line like others. `gap`: a share of the shorter side. (libfit) */
  readonly together: (things: readonly (Named<L> | Picture)[], how?: { readonly size?: Size; readonly ground?: string; /** Under front 4 a gap above 1 is one of pixels as the picture is seen. */ readonly gap?: number; readonly tall?: readonly (number | string | null)[] | 'alike'; readonly labels?: readonly (string | number)[]; readonly on?: 'floor' | 'wall' }) => L;
  /** Words to the person without a line: each does what `answer({say, did})` does, for 'done', 'ask' and 'refuse'. */
  readonly say: (words: string) => void; readonly ask: (words: string) => void; readonly refuse: (words: string) => void;
}
export const TRIAL = ['stand', 'together', 'like', 'laidFlat', 'finish', 'scale', 'move', 'soften', 'smooth', 'fillHoles', 'biggest', 'withoutThin', 'letters', 'apart', 'flip', 'facts', 'alone', 'ask', 'refuse'] as const;
/** What a line hands back to code, and no picture has. */
export const HANDED = ['mask', 'sure', 'parts', 'facts', 'alone'] as const;

/** What own code works with under front 4 beside the lines: the files, pictures as data, and a page of layers. */
export interface DataNames {
  readonly files: readonly string[] & { readonly photos: readonly string[] }; readonly readText: (name: string) => Promise<string>; readonly console: Readonly<Record<'log' | 'info' | 'warn' | 'error' | 'debug', (...values: readonly unknown[]) => void>>;
  readonly newFile: (size: { readonly width: number; readonly height: number }) => Doc; readonly fill: typeof fill; readonly words: (text: string, how?: { readonly size?: number; readonly color?: string; readonly font?: string; readonly bold?: boolean }) => Picture; readonly resize: typeof resize; readonly cut: typeof cut;
  readonly measure: typeof measure; readonly areas: typeof areas; readonly change: typeof change;
  /** The deep floor: plain functions on pictures and masks, each counting the pixels of what it is given. */ readonly px: PixelKit;
  /** Paints what the words say, for money; only where the app's tools stand behind the box. */ readonly imagine?: (photo: Picture, words: string, how?: { readonly at?: unknown; readonly keep?: unknown; readonly see?: unknown }) => Promise<Picture>;
}
/** What outlives a program under front 4: a line that is noted under a name, what a person kept of such lines, and what the project and its brand say, where whoever runs the box handed them in. */
export interface LastingNames { readonly recipe: RecipeNames['recipe']; readonly recipes: RecipeNames['recipes']; readonly project?: RecipeNames['project']; readonly brand?: RecipeNames['brand'] }
/** All that a program of front 4 finds in scope. An older name is not among it: it only says how it is spelled now (lineNames.ts). */
export type Scope4<L> = Omit<Names<L>, 'photos' | 'readPicture'> & { /** All of them, as a list and as one set (photoSet.ts). */ readonly photos: PhotoSet<L & PhotoOfSet> } & TrialNames<L> & DataNames & LastingNames;
/** A list of every name of `T`: the compiler refuses one that `T` has not, and says in `lacks` which one is missing. */
const everyName = <T>() => <const N extends readonly (keyof T)[]>(names: N & ([Exclude<keyof T, N[number]>] extends [never] ? unknown : { readonly lacks: Exclude<keyof T, N[number]> })): N => names;
/** The one list of what is bound under front 4. */
export const SCOPE_4 = everyName<Scope4<unknown>>()(['photo', 'photos', 'open', 'find', 'found', 'keep', 'kept', 'mix', 'layers', 'together', 'say', 'ask', 'refuse', 'files', 'readText', 'console', 'newFile', 'fill', 'words', 'resize', 'cut', 'measure', 'areas', 'change', 'px', 'imagine', 'recipe', 'recipes', 'project', 'brand']);

type Step = keyof Omit<Line<unknown> & Trial<unknown>, (typeof HANDED)[number] | 'then'>;
/** Of each call: how many values it takes, its options, and how it is written. All others are refused (lineGiven.ts). */
export interface Takes { readonly most: number; readonly how?: readonly string[]; /** Taken, and not named to anybody. */ readonly trial?: readonly string[]; readonly like: string }
const options = <T>() => (...all: readonly (keyof T & string)[]): readonly string[] => all;
type Keeps = { readonly keep: unknown };
export const TAKES: Readonly<Record<Step, Takes>> = {
  find: { most: 2, trial: ['apart'], like: "photo.find('the jar with its lid', [130, 90, 480, 420])" }, part: { most: 2, like: "photo.part('#e2702a', [130, 90, 480, 420])" },
  only: { most: 2, how: ['soft'], like: 'photo.only([130, 90, 480, 420], {soft: 20})' }, join: { most: 1, like: 'found[2].join([130, 90, 480, 420])' }, without: { most: 1, like: 'photo.without(found[2])' },
  grow: { most: 1, like: 'found[2].grow(1)' }, shrink: { most: 1, like: 'found[2].shrink(1)' }, rim: { most: 1, like: 'found[2].rim()' },
  color: { most: 2, how: options<Keeps & { all: unknown }>()('keep', 'all'), trial: ['finish'], like: "found[2].color('#2f6b46', {keep: found[1]})" },
  light: { most: 1, how: ['white', 'warmer'], like: 'photo.light(0.4), photo.light({white: place}) or photo.light({warmer: 0.3}); what stays as it is: photo.without(found[2]).light(0.4)' },
  ground: { most: 2, how: options<GroundHow>()('size', 'on', 'shadow', 'fills', 'at', 'open'), trial: ['clear'], like: "found[2].ground('#ffffff', {size: [1200, 1200]})" },
  away: { most: 2, how: options<Keeps>()('keep'), like: 'photo.away([[120, 402], [240, 380], [246, 392]], {keep: found[1]})' },
  write: { most: 2, how: options<WriteHow<unknown>>()('keep', 'as', 'at', 'was', 'color', 'shape', 'small', 'size'), like: "photo.write(['Spring Sale', 'Until Sunday'], {keep: found[1], at: 'top right'})" },
  print: { most: 3, how: options<PrintHow<unknown>>()('on', 'size', 'at', 'keep'), like: "photo.print('logo.png', corners, {on: 'cloth', size: 'small'})" },
  reword: { most: 3, like: "photo.reword([190, 220, 420, 260], 'Amber Vanilla', 'Honey Oat')" }, turn: { most: 2, how: ['level'], like: 'photo.turn(-3, {level: true})' },
  fit: { most: 3, how: options<FitHow<unknown>>()('keep', 'at', 'margin', 'weight'), like: "photo.fit('4:5', {keep: [130, 90, 480, 420]})" },
  change: { most: 1, like: 'photo.change((r, g, b, a, x, y) => [r, g, b, a])' }, own: { most: 1, like: 'photo.own((picture, mask) => picture)' },
  save: { most: Infinity, like: "photo.light(0.4).save('mug.jpg')" }, say: { most: 1, like: "photo.light(0.4).say('Das Foto ist jetzt heller.')" },
  stand: { most: 1, how: ['size', 'ground', 'margin', 'on', 'line'], like: "found[2].stand({size: [1600, 1600], ground: '#ffffff'})" }, like: { most: 2, how: ['light', 'color', 'ground', 'shadow'], like: "found[2].like('other.jpg', {shadow: 0.5})" },
  blur: { most: 2, how: ['keep', 'depth'], like: 'photo.blur(0.4, {keep: found[1]})' }, scale: { most: 1, like: 'found[1].scale(1.2)' }, move: { most: 2, like: 'found[1].move(-40, 0)' },
  laidFlat: { most: 3, how: ['keep', 'light'], like: 'photo.laidFlat(corners, (front) => front.away(place))' },
  soften: { most: 1, like: 'found[2].soften(4)' }, smooth: { most: 1, like: 'found[2].smooth(4)' }, fillHoles: { most: 0, like: 'found[2].fillHoles()' }, biggest: { most: 1, like: 'found[2].biggest()' },
  withoutThin: { most: 1, like: 'found[2].withoutThin(6)' }, letters: { most: 1, like: 'photo.only([190, 220, 420, 260]).letters()' },
  add: { most: 2, how: options<AddHow<unknown>>()('at', 'fills', 'opacity', 'keep'), like: "photo.add('badge.png', {at: 'top right', fills: 0.15})" }, flip: { most: 1, like: "photo.flip('down')" },
};
/** Of the steps of front 4 alone. */
export const TAKES_4: Readonly<Record<keyof Steps4<unknown>, Takes>> = {
  contrast: { most: 1, like: 'photo.contrast(0.3)' }, saturation: { most: 1, like: 'photo.saturation(0.3)' }, warmth: { most: 1, like: 'photo.warmth(0.3)' }, sharpen: { most: 1, like: 'photo.sharpen(0.5)' }, shadows: { most: 1, like: 'photo.shadows(0.4)' }, highlights: { most: 1, like: 'photo.highlights(-0.4)' },
  grayscale: { most: 1, like: 'photo.grayscale()' }, grain: { most: 1, like: 'photo.grain(0.2)' }, vignette: { most: 1, like: 'photo.vignette(0.4)' },
  outline: { most: 2, how: ['color', 'width'], like: "found[1].outline('#ffffff', 8)" }, glow: { most: 2, how: ['color', 'size'], like: "found[1].glow('#ffffff', 24)" }, shadow: { most: 1, how: options<ShadowHow>()('strength', 'soft', 'right', 'down', 'from'), like: 'found[1].shadow({strength: 0.6})' },
  fade: { most: 1, like: "photo.place('logo.png').fade(0.3)" }, opacity: { most: 1, like: "photo.place('logo.png').opacity(0.7)" },
  label: { most: 2, how: ['as', 'keep', 'color'], like: "photo.label([{at: [210, 180], say: 'Handle'}], {keep: found[1]})" }, arrow: { most: 3, how: ['color', 'width'], like: "photo.arrow([80, 90], found[1], {color: '#d23c28'})" }, measure: { most: 4, how: ['color', 'width'], like: "photo.measure([80, 400], [420, 400], '32 cm')" },
};
export const MORE_4: { readonly [K in keyof More4<unknown>]: readonly string[] } = { write: ['bold'], add: ['shadow'], ground: ['reflection'] };
export type { Circle, ColorRule, Outline, Place, Share };
