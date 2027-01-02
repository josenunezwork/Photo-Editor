/**
 * What goes from one part to another when an app part asks a model or an image model: straight sRGB RGBA of 8 bit, upright; places
 * in whole pixels of the picture's frame, right and bottom not included; masks of one byte, 255 for the thing.
 */
export interface Size { readonly width: number; readonly height: number }
export interface Box { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }
export interface Pixels extends Size { readonly data: Uint8ClampedArray<ArrayBuffer> }

/** What a program can say about a mask. Nothing here is a guess: what could not be measured is `unknown`. */
export interface MaskReport {
  readonly box: Box;
  /** Of the whole picture, 0 to 1. */
  readonly share: number;
  /** Sides at which the thing runs into the edge of where it was looked for. */
  readonly touches: readonly ('left' | 'top' | 'right' | 'bottom')[];
  readonly pieces: number;
  /** Share of the thing that is half there although it lies deeper than its edge: a ghost, or glass. */
  readonly unsureInside: number;
}

/** What a question is about. The engine takes these and no others (chainService.ts). */
export const ASKED_FOR = ['steer', 'mask', 'changes', 'result', 'hunt', 'desk'] as const;
export type AskFor = (typeof ASKED_FOR)[number];
/** The sheet of close pairs in a `changes` question, and a view with its ruler in a `desk` question, is this large at most; every other picture stays under `MOST_EDGE` of `shown`. The engine holds to both. */
export const CHANGES_EDGE = 1480;
/** A question of the desk holds the whole conversation so far; any other one is one look, with twelve pictures and 60,000 letters at most (chainService.ts). */
export const MOST_DESK_PICTURES = 36, MOST_DESK_WORDS = 120_000;
/** Of two questions only the page is the same, never the pictures. The `claude` command keeps all of both for the next one, at a quarter more; with a page of fewer characters than this nothing of it is ever read again. */
export const PAGE_WORTH_KEEPING = 4000;
export interface ModelAsk { readonly for: AskFor; /** At the desk: one look at what was made, no step of whoever leads. It is asked to think as little as every other look. */ readonly isLook?: true; /** `lead`: whoever works at the desk (askDesk/takeDesk.ts), and on the command line the writer of a hard wish; nothing else is asked of it, and nothing with a key. */ readonly model: 'small' | 'large' | 'lead'; readonly page: string; readonly words: string; readonly pictures: readonly Pixels[] }
export interface AnswerTokens { readonly in: number; readonly out: number; readonly cached?: number; readonly thoughts?: number }
export interface ModelAnswer { readonly text: string; readonly usd: number; readonly ms: number; /** Who gave it, where whoever asked needs to know. */ readonly by?: ModelAsk['model']; /** What its maker calls it. */ readonly model?: string; readonly tokens?: AnswerTokens }

/** No answer can come for now: the credit is used up, the key is refused, the net is gone. What was done is kept. */
export class NoAnswer extends Error {}
/** The one asked was busy, and nothing left this Mac: the very same question may be asked again after a while. */
export class NotSent extends NoAnswer { constructor(message: string, readonly afterMs = 4000) { super(message); } }

/** What goes to an image model: a part of a picture, never all of a large one; what of it may change (1 in `hole`); words. A new `attempt` is a new, paid question. */
export interface PaintAsk { readonly part: Pixels; readonly hole: Uint8Array; /** 1 where nothing may change, whatever the model drew there. It ends a little inside of what stays: the edge of a mask is off by some pixels, and light from what goes lies on it. */ readonly keep?: Uint8Array; readonly words: string; readonly attempt: number; /** Width to height of `part`, as the model names it. */ readonly shape: string; /** All of `part` was sent with a wish and not with a place: what the model really changed is the hole. */ readonly whole?: boolean; /** Other photos the model must see. */ readonly others?: readonly Pixels[]; /** The picture is wanted as the model drew it, in its own size, and is not laid over `part`. It is no other question: a paid reply serves both. */ readonly asDrawn?: boolean; /** What the person said yes to: their own Antigravity, or, without it, Google by the engine's key. Never the one in place of the other; a picture that is kept serves both. */ readonly by?: 'agy' }
/** Its answer, laid over `part`: of the same size, clear outside of the hole, except where the model's change goes on from it (the finger the outline forgot), and never in `keep`. `placed`: whether enough points told how it lies. */
export interface Painted { readonly patch: Pixels; readonly placed: 'known' | 'unknown' | /** Nothing of the part is as it was: another picture, and all of it. */ 'other'; readonly shift: number; readonly usd: number; /** No answer said what it cost; `usd` is what it can have been. */ readonly isGuess?: boolean; readonly isNew: boolean }

/** What a photo tool may call. A part takes values and gives values; none knows another. */
export interface ChainPorts {
  ask(ask: ModelAsk, signal: AbortSignal): Promise<ModelAnswer>;
  /** Of the whole of what it is given; soft, of the same size. */
  cutout(photo: Pixels, signal: AbortSignal): Promise<Uint8Array>;
  /** Paid, and never twice for the same question: the reply is on disk before anybody uses it. Absent where there is no image model. */
  paint?(ask: PaintAsk, signal: AbortSignal): Promise<Painted>;
}
