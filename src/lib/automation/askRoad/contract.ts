/**
 * The two photo tools a program may call (docs/adr/draft-askroad.md): pixels in, pixels and facts out. They hold no state and
 * know no card; `passes.ts` decides when one is called, and remembers what it gave.
 */
import type { ChainPorts, Box, ModelAsk, Pixels } from '@/lib/automation/askChain/types';
import type { Side } from '@/lib/automation/askChain/wholeness';

export interface ToolPorts {
  /** Soft cover of what stands out in a photo; free, on this Mac. */
  readonly cutout: ChainPorts['cutout'];
  /** Asks the image model: paid, and never twice for one question. Absent without a key. */
  readonly paint?: ChainPorts['paint'];
  /** Asks the small model to look at close pictures. */
  readonly ask: ChainPorts['ask'];
}

/** A thing alone: `cover` is as large as its photo. */
export interface Thing {
  readonly box: Box;
  readonly cover: Uint8Array;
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
  /** What the person said: only whoever looks at the changes reads it, the image model does not. */
  readonly wish: string;
  /** Other photos the model must see. */
  readonly see: readonly Pixels[];
  /** Things that stay to the pixel, though the change goes right up to them. */
  readonly keep: readonly Thing[];
  /** Only this place is sent and changed. */
  readonly at: Box | null;
  /** A higher one is a new, paid question. */
  readonly attempt: number;
}
/** `said`: one line for the writer. A refusal says which step would mend it. */
export type Tooled<T> =
  | { readonly ok: true; readonly made: T; readonly said: string; readonly usd: number }
  | { readonly ok: false; readonly say: string; readonly usd: number };
export type CutOut = (ask: CutOutAsk, ports: ToolPorts, signal: AbortSignal) => Promise<Tooled<Thing>>;
/** What it makes is as large as the photo; every pixel outside of the wanted places is the photo's own. */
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
