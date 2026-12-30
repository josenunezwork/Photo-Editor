/**
 * The two photo tools a program may call (docs/adr/2208-one-wish-one-program-and-the-program-calls-the-photo-tools.md): pixels in, pixels and facts out. They hold no state and
 * know no card; `passes.ts` decides when one is called, and remembers what it gave.
 */
import type { ChainPorts, Box, ModelAsk, Pixels } from '@/lib/automation/askChain/types';
import type { Side } from '@/lib/automation/askChain/wholeness';
import type { CutAsk, cutOut } from '@/lib/automation/cutTool/cutOut';

import type { BoughtOutlines } from './boughtOutlines';

export interface ToolPorts {
  /** Soft cover of what stands out in a photo; free, on this Mac. */
  readonly cutout: ChainPorts['cutout'];
  /** Another finder, free too: asked only where the cut of the first one is refused, before an image model is paid or an edge is traced by hand. */
  readonly cutoutElse?: ChainPorts['cutout'];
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
  /** Asks the small model to look at close pictures. */
  readonly ask: ChainPorts['ask'];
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
export interface CutOutAsk { readonly photo: Pixels; /** The thing, and what belongs to it. */ readonly words: string; readonly box: Box }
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
/** `said`: one line for the writer. A refusal says which step would mend it. */
export type Tooled<T> =
  | { readonly ok: true; readonly made: T; readonly said: string; readonly usd: number; /** For the person, whoever looked: what our own code knows to be uncertain. */ readonly doubt?: string }
  | { readonly ok: false; readonly say: string; readonly usd: number };
export type CutOut = (ask: CutOutAsk, ports: ToolPorts, signal: AbortSignal) => Promise<Tooled<Thing>>;
/** What it makes is as large as the photo; what nobody asked to change is the photo's own. */
export type Imagine = (ask: ImagineAsk, ports: ToolPorts, signal: AbortSignal) => Promise<Tooled<Pixels>>;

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
