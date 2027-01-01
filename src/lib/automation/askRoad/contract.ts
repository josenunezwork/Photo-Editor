/**
 * The photo tools a program may call (docs/adr/2208-one-wish-one-program-and-the-program-calls-the-photo-tools.md): pixels in, pixels and facts out. They hold no state and
 * know no card; `passes.ts` decides when one is called, and remembers what it gave.
 */
import type { ChainPorts, Box, ModelAsk, Pixels } from '@/lib/automation/askChain/types';
import type { Side } from '@/lib/automation/askChain/wholeness';
import type { CutAsk, cutOut } from '@/lib/automation/cutTool/cutOut';
import type { HasSmallFind } from '@/lib/automation/cutTool/smallFind';
import type { WrongPlace } from '@/lib/automation/programBox/kit/maskOf';
import type { HasGroundSteps } from '@/lib/fill/groundStep';
import type { CountedAs } from '@/lib/automation/programBox/seenUnit';

import type { BoughtOutlines } from './boughtOutlines';

/** Any engine takes so many questions at once. */
export const FEWEST_ASKS = 4;

export interface ToolPorts {
  /** Soft cover of what stands out in a photo; free, on this Mac. */
  readonly cutout: ChainPorts['cutout'] & HasSmallFind;
  /** Another finder, free too: asked only where the cut of the first one is refused, before an image model is paid or an edge is traced by hand. */
  readonly cutoutElse?: ChainPorts['cutout'];
  /** `cutout` tells a thing from its neighbor when it looks close: the stronger model does. It is asked at each cut: the finder can be fetched in the middle of a wish. */
  readonly isSharp?: () => Promise<boolean>;
  /** SAM, where this Mac has it: asked first. */
  readonly sam?: CutAsk['sam'];
  /** The same cutting tool away from the window, where there is a window to keep free. */
  readonly cut?: typeof cutOut;
  /** Asks the image model: paid, and never twice for one question. Absent without a key. */
  readonly paint?: ChainPorts['paint'];
  /** Those pictures use the person's own Antigravity plan: no money, but a yes all the same. */
  readonly by?: 'agy';
  /** Outlines of this photo that are paid for already in this wish. */
  readonly bought?: BoughtOutlines;
  /** The app's own fill: what is a hole in `roles` (lib/fill/fillRoles.ts) drawn from the ground around it, free, on this Mac. Null when there is too little of that. Its `steps` part a hole where two grounds meet and fill a smooth one; whoever wraps the fill hands them on, for without them each hole is filled as one ground. */
  readonly fill?: ((part: Pixels, roles: Uint8Array<ArrayBuffer>, signal: AbortSignal) => Promise<Uint8ClampedArray | null>) & HasGroundSteps;
  /** How whoever writes reads places, and so how they are told: 'own' off a ruler in the photo's own pixels. Without a word as front 3 does, off the small picture. */
  readonly counted?: CountedAs;
  /** Asks the small model to look at close pictures. */
  readonly ask: ChainPorts['ask'];
  /** Questions under way at once, where whoever asks knows what this Mac takes. */
  readonly asks?: number;
}

/** A thing alone. `box` says where it lay in its photo. */
export interface Thing {
  readonly box: Box;
  /** As large as the box, clear around the thing, and nothing of its old ground in the rim. */
  readonly pixels: Pixels;
  /** The y on which it stands. */
  readonly foot: number;
  /** Sides at which the photo itself ends it. */
  readonly cutOff: readonly Side[];
  /** Its edge was found by the image model. */
  readonly exact: boolean;
}
export interface CutOutAsk { readonly photo: Pixels; /** The thing, and what belongs to it. */ readonly words: string; readonly box: Box; /** What the person asked for: a flaw that this does not show is none. */ readonly wish?: string; /** The cut may come before it was looked at (`sure`). */ readonly isEarly?: boolean }
export interface ImagineAsk {
  readonly photo: Pixels;
  readonly words: string;
  /** Other photos the model must see. */
  readonly see: readonly Pixels[];
  /** Things that stay to the pixel, though the change goes right up to them. */
  readonly keep: readonly Thing[];
  /** Only this place is sent and changed. */
  readonly at: Box | null;
}
export interface ClearAsk {
  readonly photo: Pixels;
  /** Boxes as left, top, right, bottom, and outlines as x, y, x, y, drawn around what goes. */
  readonly places: readonly (readonly number[])[];
  /** Things of this very photo that go. */
  readonly things: readonly Thing[];
  /** What stands close by and stays: nothing is copied from it, and what goes does not take of it along. */
  readonly keep: readonly (Thing | readonly number[])[];
  /** Whoever asks looks for himself: where no filling is sound, the refusal brings the one with the least against it (`almost`). */
  readonly isShown?: true;
}
/** `said`: one line for the writer. A refusal says which step would mend it. */
export type Tooled<T> =
  | { readonly ok: true; readonly made: T; readonly said: string; readonly usd: number; /** For the person, whoever looked: what our own code knows to be uncertain. */ readonly doubt?: string; /** It was measured, and is still being looked at: this is what it comes to in the end. */ readonly sure?: Promise<Tooled<T>>; /** Nothing that was measured speaks against it: what is made with it may be looked at already. */ readonly isClean?: true; /** The place that it filled. */ readonly at?: Box; /** And where these are several, each by itself. */ readonly places?: readonly Box[] }
  | { readonly ok: false; readonly say: string; readonly usd: number; /** It came to nothing because nothing was left to do, as far as can be told. */ readonly isSame?: true; /** The finders were asked, and none of what they found was it. */ readonly isRefused?: true; /** What a cutter found all the same, and why it was not given. */ readonly nearly?: Nearly; /** What was made all the same, and what speaks against it. */ readonly almost?: { readonly made: T; readonly why: string; readonly at: Box } };
/** A cut that was refused: `is` says whether it holds the thing that was asked for (`it`, with a flaw; `more` or `part` of it) or another one. Null when nobody could say. */
export interface Nearly { readonly thing: Thing; readonly is: 'it' | 'more' | 'part' | 'other' | null; readonly why: string; /** Where, as far as it could be measured. */ readonly wrong?: readonly WrongPlace[]; /** The share of its rim that lies on an edge of the photo, 0 to 1; 0 where nobody could say that it is the thing. */ readonly sure?: number }
export type CutOut = (ask: CutOutAsk, ports: ToolPorts, signal: AbortSignal) => Promise<Tooled<Thing>>;
/** What it makes is as large as the photo; what nobody asked to change is the photo's own. */
export type Imagine = (ask: ImagineAsk, ports: ToolPorts, signal: AbortSignal) => Promise<Tooled<Pixels>>;
/** The photo without what was named, and without its shadow. */
export type ClearAway = (ask: ClearAsk, ports: ToolPorts, signal: AbortSignal) => Promise<Tooled<Pixels>>;

/** One question, and once more when nobody can read the answer. */
export async function askTwice<T>(ports: ToolPorts, one: ModelAsk, read: (answer: string) => T | null, signal: AbortSignal): Promise<{ readonly read: T | null; readonly usd: number }> {
  let usd = 0;
  for (const words of [one.words, `${one.words}\n\nAnswer with the one JSON object and nothing else.`]) {
    signal.throwIfAborted();
    const { text, usd: cost } = await ports.ask({ ...one, words }, signal), got = read(text);
    usd += cost;
    if (got !== null) return { read: got, usd };
  }
  return { read: null, usd };
}

/** Without any finder: an even thing has the edge of the photo itself, which no eye draws as well. */
export const BY_ITS_COLORS = 'where the thing is even in itself, by its own colors: `maskOf(photo).flood(seen(photo, [x, y]))` from a light, even place of it, `.join(maskOf(photo, seen(photo, points)).toEdge(4))` with a short outline of just the part that is still missing, a dark side or a corner, and `.cut(\'the jar\')`';
