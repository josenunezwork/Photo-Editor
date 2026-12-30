/**
 * The contract of a job in steps (docs/adr/draft-askchain.md). One place decides (conductor.ts), one place holds the
 * states (the store), and everything that goes from one part to another has one of the forms below: straight sRGB RGBA
 * of 8 bit, upright; places in whole pixels of the picture's frame, right and bottom not included; masks of one byte,
 * 255 for the thing.
 */
export interface Size { readonly width: number; readonly height: number }
export interface Box { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }
export interface Pixels extends Size { readonly data: Uint8ClampedArray<ArrayBuffer> }

/** Something that was taken away, and where it was. */
export interface Gone { readonly what: string; readonly box: Box }
/** Where the pixels of a piece come from: copied from their place, real ones at another place, from the surroundings, by an image model, by code. */
export type Origin = 'photo' | 'moved' | 'filled' | 'painted' | 'drawn';
export interface Piece {
  readonly name: string;
  readonly origin: Origin;
  readonly pixels: Pixels;
  readonly left: number;
  readonly top: number;
  /** The one step from a photo to here: what lies in `box` there, `scale` times as large. Null for what no photo holds. */
  readonly source: { readonly picture: string; readonly box: Box; readonly scale: number } | null;
  /** What went where this piece lies, in words: whoever does the place over must take it away again. */
  readonly gone?: readonly Gone[];
}
/** A frame and what lies in it, the lowest first. */
export interface Picture extends Size { readonly name: string; readonly stack: readonly Piece[] }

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
  readonly shadow: 'found' | 'none' | 'unknown' | 'longer';
}
export interface Mask extends Size {
  readonly name: string;
  /** What it is of, in the words of who asked for it. */
  readonly of: string;
  readonly picture: string;
  readonly cover: Uint8Array;
  /** The shadow that belongs to the thing, where one is known. */
  readonly shadow: Uint8Array | null;
  readonly report: MaskReport;
  /** What a fresh look at its outline said. Only `right` may be used. */
  readonly seen: 'not yet' | 'right' | 'wrong';
  /** A print of the pixels under it, when it was made. */
  readonly under: string;
}

export interface State {
  readonly number: number;
  readonly parent: number | null;
  readonly did: string;
  readonly note: string;
  readonly pictures: ReadonlyMap<string, Picture>;
  readonly masks: ReadonlyMap<string, Mask>;
  readonly texts: ReadonlyMap<string, string>;
  /** Masks of what was once named as staying: from then on nothing touches it. */
  readonly kept: readonly string[];
  readonly facts: readonly string[];
  /** The picture this step made or changed, if any. */
  readonly shows: string | null;
  /** The picture this step worked on: what a model wants to see next. */
  readonly near: string | null;
  readonly usd: number;
  readonly ms: number;
}

export interface GoalLine { readonly kind: 'gone' | 'there' | 'unchanged' | 'text' | 'size' | 'look'; readonly words: string }

/** Closed lines, each a list of [x, y] in pixels of the frame. */
export type Outlines = readonly (readonly (readonly [number, number])[])[];

/** What a step may be. Names are of the state it starts from. */
export type Step =
  | { readonly do: 'cutout'; readonly of: string; readonly box: Box | null; readonly thing: string; readonly as: string }
  | { readonly do: 'mask'; readonly of: string; readonly thing: string; readonly as: string; readonly outlines: Outlines; readonly plus: readonly string[]; readonly minus: readonly string[] }
  | { readonly do: 'fill'; readonly of: string; readonly masks: readonly string[]; readonly outlines: Outlines; /** Areas in which small things lie about: they go, their ground stays. */ readonly bits: Outlines; readonly keep: readonly string[]; readonly as: string }
  /** `words`: what an image model is to do there. */
  | { readonly do: 'paint'; readonly of: string; readonly masks: readonly string[]; readonly outlines: Outlines; readonly keep: readonly string[]; readonly words: string; readonly as: string }
  /** The whole photo goes to an image model with the wish; of what comes back only what was wanted is laid over the photo. `see`: other pictures it must see. */
  | { readonly do: 'draw'; readonly of: string; readonly see: readonly string[]; readonly keep: readonly string[]; readonly words: string; readonly as: string }
  /** `of`: the picture it goes on from; empty when it makes a new one. */
  | { readonly do: 'program'; readonly of: string; readonly program: string; readonly as: string };
export type StepKind = Step['do'];

/** What crosses a joint, or why it does not, with the step that would mend it. */
export interface Refused { readonly ok: false; readonly joint: string; readonly say: string; /** The picture it was about. */ readonly of?: string }
export type Crossed<T> = { readonly ok: true; readonly value: T; readonly say?: string } | Refused;
export const refused = (joint: string, say: string): Refused => ({ ok: false, joint, say });
export const crossed = <T>(value: T, say?: string): Crossed<T> => ({ ok: true, value, ...(say ? { say } : {}) });

/** What a question is about. The engine takes these and no others (chainService.ts). */
export const ASKED_FOR = ['steer', 'mask', 'changes', 'result', 'hunt'] as const;
export type AskFor = (typeof ASKED_FOR)[number];
export interface ModelAsk { readonly for: AskFor; readonly model: 'small' | 'large'; readonly page: string; readonly words: string; readonly pictures: readonly Pixels[] }
export interface ModelAnswer { readonly text: string; readonly usd: number; readonly ms: number }

/** No answer can come for now: the credit is used up, the key is refused, the net is gone. What was done is kept. */
export class NoAnswer extends Error {}
/** The one asked was busy, and nothing left this Mac: the very same question may be asked again after a while. */
export class NotSent extends NoAnswer { constructor(message: string, readonly afterMs = 4000) { super(message); } }

/** What goes to an image model: a part of a picture, never all of a large one; what of it may change (1 in `hole`); words. A new `attempt` is a new, paid question. */
export interface PaintAsk { readonly part: Pixels; readonly hole: Uint8Array; /** 1 where nothing may change, whatever the model drew there. It ends a little inside of what stays: the edge of a mask is off by some pixels, and light from what goes lies on it. */ readonly keep?: Uint8Array; readonly words: string; readonly attempt: number; /** Width to height of `part`, as the model names it. */ readonly shape: string; /** All of `part` was sent with a wish and not with a place: what the model really changed is the hole. */ readonly whole?: boolean; /** Other photos the model must see. */ readonly others?: readonly Pixels[]; /** The picture is wanted as the model drew it, in its own size, and is not laid over `part`. It is no other question: a paid reply serves both. */ readonly asDrawn?: boolean }
/** Its answer, laid over `part`: of the same size, clear outside of the hole, except where the model's change goes on from it (the finger the outline forgot), and never in `keep`. `placed`: whether enough points told how it lies. */
export interface Painted { readonly patch: Pixels; readonly placed: 'known' | 'unknown' | /** Nothing of the part is as it was: another picture, and all of it. */ 'other'; readonly shift: number; readonly usd: number; readonly isNew: boolean }

/** A thing that was cut out before, for a program: what `cover` holds of a picture. */
export interface ProgramThing { readonly name: string; readonly box: Box; readonly cover: Uint8Array; readonly from: () => Pixels }
/** All that a program may ask for, by name. */
export interface ProgramAsk { readonly program: string; readonly pictures: ReadonlyMap<string, () => Pixels>; readonly things: readonly ProgramThing[]; readonly texts: ReadonlyMap<string, string> }
export interface ProgramLayer { readonly name: string; readonly left: number; readonly top: number; readonly pixels: Pixels }
export interface ProgramMade { readonly made: (Size & { /** From the bottom up. */ readonly layers: readonly ProgramLayer[] }) | null; /** What it printed, or why it made nothing. */ readonly say: string; /** It only looked, and nothing went wrong. */ readonly isLook: boolean; /** The names of what it read. */ readonly read: readonly string[] }

/** What happens in a job, told when it does. Whoever shows it says it in words for a person. */
export type ChainEvent =
  | { readonly kind: 'thinks' }
  /** A step was admitted and begins. `at`: the place it names in the picture `of`, when it names one. */
  | { readonly kind: 'step'; readonly step: Step; readonly at: Box | null; readonly frame: Size | null }
  | { readonly kind: 'looks'; readonly for: Exclude<AskFor, 'steer'> }
  | { readonly kind: 'made'; readonly state: State }
  /** A step was begun and came to nothing. */
  | { readonly kind: 'failed'; readonly step: Step }
  /** Somebody looked at a picture that was to be the end, and it is not right. */
  | { readonly kind: 'not right'; readonly wrong: readonly string[] };

/** What the conductor may call. A part takes values and gives values; none knows another, and none sees a state. */
export interface ChainPorts {
  ask(ask: ModelAsk, signal: AbortSignal): Promise<ModelAnswer>;
  /** Of the whole of what it is given; soft, of the same size. */
  cutout(photo: Pixels, signal: AbortSignal): Promise<Uint8Array>;
  /** Pixels where `roles` is 1, made from what lies around and is not 2; null when there is too little. */
  fill(photo: Pixels, roles: Uint8Array, signal: AbortSignal): Promise<Pixels | null>;
  /** Paid, and never twice for the same question: the reply is on disk before anybody uses it. Absent where there is no image model. */
  paint?(ask: PaintAsk, signal: AbortSignal): Promise<Painted>;
  /** Code a model wrote, in the program box and nowhere else. Absent where there is no box. */
  program?(ask: ProgramAsk, signal: AbortSignal): Promise<ProgramMade>;
}
/** Holds the states of one job. What was saved is there after a crash. */
export interface ChainStore {
  save(state: State): Promise<void>;
  /** A line of the job's diary, in the order it happened. */
  note(line: Readonly<Record<string, unknown>>): Promise<void>;
}
