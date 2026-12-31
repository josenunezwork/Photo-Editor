/**
 * THE FRONT of the lines: every name a program can use in one, what it takes and what it gives back. `Work` in photoChain.ts has to fit it, the
 * guide (program/chainPage.ts) tells it to models, lineFront.test.ts holds each promise.
 *
 * What stands behind a call may be made better at any time. The front changes by these rules only: once `isFrozen` is true, calls and options are
 * added and never renamed, taken away or given another meaning, for saved programs go on running; a new one begins under `TRIAL` and is not told
 * to models. `version` goes up when something is added.
 */
import type { FinishOf } from './finish';
import type { LikeOptions } from './like';
import type { ColorRule } from './lineRules';
import type { Circle, Outline, Place, Share } from './linePieces';
import type { Mask } from './maskOf';
import type { Picture } from './pictures';

export const FRONT = { version: 1, isFrozen: false } as const;

/** What goes wherever a place goes: a number of a find, a mask, or a line, meant is what that line is for. */
export type Named<L> = number | Mask | L;
export type Where<L> = Place | Named<L>;
/** What stays: also a color by its name, `'#ffffff'`. */
export type Keep<L> = Where<L> | string | readonly (Where<L> | string)[];
/** What a line gives to code: a picture that goes on like `photo`. `wrong`: what was measured against it, for the writer; empty when nothing was. */
export type Given<L> = Picture & Omit<L, 'mask' | 'sure' | 'parts' | 'then'> & { readonly wrong: readonly string[] };
export type Parts = Readonly<Record<string, Picture | Mask>>;

export interface GroundHow {
  readonly width?: number; readonly height?: number;
  /** Where the shadow falls; false for none. */
  readonly on?: 'floor' | 'wall' | false;
  /** How strong the shadow is, 1 as it is by itself; or a picture of one's own. */
  readonly shadow?: number | false | Picture;
  /** How much of the picture's height or width the thing fills at most, and where the middle of its foot stands: shares from 0 to 1. */
  readonly fills?: number; readonly at?: readonly [number, number];
}
export interface WriteHow<L> {
  /** What nothing may lie on; not needed when the line is for a thing. */ readonly keep?: Keep<L>;
  readonly as?: 'badge' | 'price' | 'tag' | 'caption' | 'strip'; readonly at?: unknown; readonly was?: string;
  readonly color?: string; readonly shape?: string; readonly width?: number; readonly height?: number;
}
export interface PrintHow<L> { readonly on: 'flat' | 'cloth' | 'round'; readonly size?: 'small' | 'medium' | 'large'; readonly at?: readonly [number, number] | 'spot'; readonly keep?: Keep<L> }

/**
 * One line. A step changes nothing by itself and gives a line that is one step longer. Places are of the small picture as it was seen, and stay
 * good behind each step. When a step cannot stand behind what it made, the line is not saved, and its error says what is wrong and names a next step.
 */
export interface Line<L> extends PromiseLike<Given<L>> {
  // Where
  /** A box: cut out by the model, whole. An outline: taken as it is, its rim laid on the edge near by. A list: one thing in several pieces. */
  find(what: string, place: Place | readonly Place[]): L;
  find(what: Named<L>): L;
  part(color: string, place?: Place): L;
  only(place: Where<L> | readonly Where<L>[] | Share, how?: { /** Pixels over which it fades out. */ readonly soft?: number }): L;
  join(other: Where<L> | readonly Where<L>[]): L;
  /** On its own: all but that. */
  without(other: Where<L> | readonly Where<L>[]): L;
  grow(px: number): L;
  shrink(px: number): L;
  rim(px?: number): L;
  // What
  /** What has another color, print, leather, metal, stays by itself; with `all` it takes the new one, too: an opal, a melange, a pattern. */
  color(color: string | ColorRule, how?: { readonly keep?: Keep<L>; readonly all?: boolean }): L;
  light(by: number | { /** What is white in truth. */ readonly white: Place }): L;
  ground(what: string | ColorRule | Picture | L, how?: GroundHow): L;
  away(where?: Where<L> | readonly Where<L>[] | { readonly keep?: Keep<L> }, how?: { readonly keep?: Keep<L> }): L;
  write(lines: string | readonly string[], how?: WriteHow<L>): L;
  print(logo: string | Picture | L, corners: Outline, how: PrintHow<L>): L;
  reword(place: Place, old: string, now: string): L;
  turn(degrees: number, how?: { readonly level?: boolean }): L;
  // Own code
  change(rule: (r: number, g: number, b: number, a: number, x: number, y: number) => readonly number[]): L;
  own(work: (picture: Picture, mask: Mask) => Picture | Promise<Picture>): L;
  // The end
  save(name: string): L;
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
  /** One by its name, or a picture that the program's own code made. */ readonly open: (one: string | Picture) => L;
  readonly find: Line<L>['find'];
  /** What stands in the one photo, by its number from 1 on; missing where nothing was found. */ readonly found?: readonly L[];
  /** Between two colors, 0 to 1, for a rule. */ readonly mix: (one: string | readonly number[], other: string | readonly number[], share: number) => number[];
}

/** The steps that the guide tells of, in its order. */
export const STEPS = ['find', 'part', 'only', 'join', 'without', 'grow', 'shrink', 'rim', 'color', 'light', 'ground', 'away', 'write', 'print', 'reword', 'turn', 'change', 'own', 'save', 'say'] as const satisfies readonly (keyof Line<unknown>)[];
/** Planned, with the shape that is agreed; each comes from the lane that builds it, and into `Line` and the guide when it holds on several unlike photos. */
export interface Trial<L> {
  /** Another format of the whole photo: '4:5', 'square', 'story', [1200, 628], or a list, each a file. `margin`: free ground, a share of the shorter side. `weight`: at most so many kB. (libfit) */
  fit(shape: string | readonly number[] | readonly (string | readonly number[])[], how?: { readonly keep?: Keep<L>; readonly margin?: number; readonly weight?: number }): L;
  /** Alone on a picture of a given size, as large as looks even beside the others of a set. (libfit) */
  stand(how?: { readonly size?: readonly [number, number]; readonly ground?: string; readonly margin?: number; readonly line?: number }): L;
  /** In the light and tint, and after `find` on the ground, of another photo, which leads and stays as it is; the thing keeps its colors. `parts`: the bare `ground` of that one and the `thing` in its light. (libmatch, built) */
  like(other: string | Picture | L, how?: LikeOptions): L;
  /** A slanted face, 4 corners, or a round one, 6 points, laid flat in even light, worked on, and put back; places in it are still those of the photo. (libmatch, built) */
  flat(place: Where<L>, work: (front: Given<L>, at: (place: Place) => unknown) => unknown, how?: { readonly keep?: Keep<L>; readonly light?: boolean }): L;
  /** With another surface. (libmatch, built) */
  color(color: string | ColorRule, how?: { readonly keep?: Keep<L>; readonly finish?: FinishOf }): L;
}
/** `together([one, two], {size: [1800, 1000]})`: several things as one picture. (libfit) */
export const TRIAL = ['fit', 'stand', 'together', 'like', 'flat'] as const;
export type { Circle, ColorRule, Outline, Place, Share };
