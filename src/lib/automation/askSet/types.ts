/** One sentence for a whole set of photos: one program, written once, run for each photo by itself (docs/adr/2210-one-sentence-for-a-whole-set-of-photos.md). */
import type { Side } from '@/lib/automation/askChain/wholeness';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';

import type { SideBySide } from './sideBySide';

export type { Box, Pixels, Side, Size };
export type Rgb = readonly [number, number, number];

/** What makes a set, read from one picture and the place of its product in it. Places are shares of the picture, 0 to 1. */
export interface SetFacts {
  readonly box: Box;
  /** The lowest edge of the product, and how far its middle is from the left. */
  readonly foot: number;
  readonly middle: number;
  /** The place of the product that is filled: 1 when it reaches its sides or its top. */
  readonly size: number;
  /** The usual color around the product; `isEven` when nearly all around it is that color. */
  readonly ground: Rgb;
  readonly isEven: boolean;
  /** How much darker than the ground it gets beside the product, 0 to 1, and on which side: -1 left to 1 right. */
  readonly shadow: { readonly strength: number; readonly side: number };
  /** The tint of the light on the product: of a ground that is close to gray, in a result of what its photo's ground leaves over. Null when the photo does not show it. */
  readonly tint: { readonly warm: number; readonly green: number } | null;
}

/** Why a photo has no place in the set as it is. `cut`: the photo itself ends in the middle of the product. */
export type NotForSet = 'nothing' | 'cut' | 'person' | 'fills' | 'text' | 'unsure' | 'small' | 'unread' | 'busy' | 'look' | 'unasked';

/** One photo, looked at on the device before anything is asked. */
export interface PhotoFacts extends Size {
  readonly name: string;
  /** Tells its bytes apart from those of any other photo. */
  readonly print: string;
  readonly facts: SetFacts | null;
  /** Of the product alone. */
  readonly product: (Size & { readonly brightness: number; readonly stands: number; readonly pieces: number }) | null;
  readonly not: NotForSet | null;
  /** What the cut says against itself, for whoever looks at the result. */
  readonly doubt?: string;
  /** The cut was mended after a look at it: what was made with the one before does not count. */
  readonly isMended?: true;
  /** By measure the cut has less than half of what stands on the plain ground there. */
  readonly isMostLost?: true;
  readonly sides: readonly Side[];
}

/** The small change one photo may have of its own; the program and all its numbers stay those of the set. */
export interface Own {
  /** Where the product is, in pixels of the photo: it is looked for only there. */
  readonly box?: Box;
  /** Other things touch it: the box is taken as it is, with hardly any room around it. */
  readonly near?: true;
  /** Cut out along the one even color of its ground. */
  readonly even?: true;
  /** Nothing inside its outline is open or see-through. */
  readonly solid?: true;
  /** So many times as large as the others, 0.7 to 1.3. */
  readonly size?: number;
  /** So much lower (or higher, below 0), as a share of the picture. */
  readonly lower?: number;
  /** Turned clockwise, in degrees, -15 to 15. */
  readonly turn?: number;
}

export interface MadePicture { readonly name: string; readonly facts: SetFacts | null; /** Where it is kept already: a finished file is written at once. */ readonly kept: string }
export type RunOne = { readonly made: MadePicture; readonly say: string } | { readonly made: null; readonly why: string; /** It is the program's fault, not the photo's. */ readonly isProgram: boolean; /** Neither's: this Mac did not get it done, and may the next time. */ readonly isMac?: true };

/** `good`: in the set. `check`: made, and somebody should look at it. `alone`: nothing was made of it, the photo is as it was. */
export type RowState = 'good' | 'check' | 'alone';
export interface SetRow { readonly name: string; readonly state: RowState; /** In a few words, for the person; empty when it is good. */ readonly why: string; readonly kept: string | null; readonly before: SetFacts | null; readonly after: SetFacts | null; readonly own: Own | null }

/** What is kept of a run, so that after a stop nothing is done or asked twice. `key`: the print of photo, program, helpers and own change. */
export interface SetRecord {
  readonly get: (key: string) => Promise<RunOne | null>;
  readonly put: (key: string, one: RunOne) => Promise<void>;
}

export interface SetAsk { readonly for: 'sort' | 'cut' | 'program' | 'look' | 'own'; readonly page: string; readonly words: string; readonly pictures: readonly Pixels[] }
/** What somebody who sees the photos says of one. `lies`: seen from above. */
export interface Sorted { /** `amid`: one product, with other things around it that are not sold. */ readonly is: 'product' | 'amid' | 'person' | 'print' | 'part' | 'scene'; readonly what: string; readonly lies: boolean; readonly box: Box | null }
/** This photo cannot be read any more: it was moved, deleted or saved anew. It costs itself alone. */
export class PhotoGone extends Error { constructor(readonly photo: string, options?: ErrorOptions) { super(`The photo ${photo} cannot be read.`, options); this.name = 'PhotoGone'; } }
/** This question got no answer, asked twice; another one may get one. It costs what it was about, not the set. */
export class Unanswered extends Error { constructor(message: string, options?: ErrorOptions) { super(message, options); this.name = 'Unanswered'; } }
export interface SetPorts {
  /** Each of these throws `PhotoGone` for a photo that cannot be read; `know` says it in its answer. */
  /** Free, on the device: the product cut out and measured. */
  readonly know: (name: string, how: Pick<Own, 'box' | 'near' | 'even' | 'solid'>, signal: AbortSignal) => Promise<PhotoFacts>;
  /** A small picture of the photo, of what was kept of it (`kept`), or of the product alone as it went into that, clear around it (`aloneIn`). */
  readonly small: (from: { readonly name: string } | { readonly kept: string } | { readonly aloneIn: string }, edge: number) => Promise<Pixels>;
  readonly ask: (ask: SetAsk, signal: AbortSignal) => Promise<string>;
  /** A close look at the cuts that `run` works with, as a single photo gets it, a few in one question. `wrong`: what is plainly wrong with one, in a few words. `isMended`: old ground in its openings was taken out, and `run` works with that from now on. `thing`: the product in words. `isAgain`: one cut that passed one look, and this is the second; `fault`: what was wrong with the cut before it. */
  readonly look: (all: readonly { readonly name: string; readonly own: Own | null; readonly thing: string; readonly fault?: string }[], signal: AbortSignal, isAgain?: boolean) => Promise<readonly { readonly wrong: string | null; readonly isMended: boolean }[]>;
  readonly run: (program: string, name: string, how: { readonly own: Own | null; readonly lies: boolean }, signal: AbortSignal) => Promise<RunOne>;
  readonly record: SetRecord;
  readonly atOnce?: SideBySide;
}
export type SetEvent = { readonly kind: 'cut'; readonly done: number; readonly of: number } | { readonly kind: 'sorted'; readonly fit: number; readonly alone: number } | { readonly kind: 'wrote'; readonly three: readonly string[] } | { readonly kind: 'made'; readonly name: string; readonly done: number; readonly of: number } | { readonly kind: 'again'; readonly name: string; readonly why: string };
export interface SetJob { readonly words: string; readonly files: readonly string[]; readonly lists: readonly string[] }
