/** What the desk asks of the app's tools. The desk itself knows none of them: whoever opens it brings them. */

export interface DeskPicture { readonly width: number; readonly height: number; /** RGBA. */ readonly data: Uint8ClampedArray<ArrayBuffer> }
interface Unkept { /** Made without a tool that this Mac may have tomorrow, or that may answer then: it is not kept, and the stage that asked for it is not done. */ readonly isPassing?: boolean; /** Not the answer yet: the same call asks for it again. */ readonly isOpen?: boolean; /** The error that broke off a part of the tool: the answer came without that part. It is not kept either. */ readonly broke?: unknown }
export interface DeskAnswer extends Unkept { /** Plain values, as JSON has them. */ readonly value: Readonly<Record<string, unknown>>; /** One byte a pixel, each as large as the picture. */ readonly masks: readonly Uint8Array[] }
/** x0, y0, x1, y1 in the picture's own pixels, as cg says places. */
export type Place = readonly [number, number, number, number];
export interface NamedAnswer extends Unkept { readonly value: Readonly<Record<string, unknown>>; /** Raw bytes; `NamedCall.sizes` says how many each has. */ readonly blocks: readonly Uint8Array[] }
/** One call whose values were read and found good. */
export interface NamedCall {
  /** Goes into the print of the call: all that the answer hangs on beside the pixels. */
  readonly args: object;
  readonly make: (pictures: readonly DeskPicture[], signal: AbortSignal) => Promise<NamedAnswer>;
  /** How many bytes each block of that answer has. Any other answer is refused. */
  readonly sizes: (value: NamedAnswer['value']) => readonly number[];
}
/** Null where the values or the number of pictures are not those of the tool. */
export type NamedTool = (args: Readonly<Record<string, unknown>>, pictures: readonly { readonly width: number; readonly height: number }[]) => NamedCall | null;
export type MoreTools = Readonly<Record<string, NamedTool>>;
export interface DeskTools {
  /** Goes into the print of each call: tools that would answer otherwise have another name, or old answers are given out for new ones. */
  readonly name: string;
  readonly find: (photo: DeskPicture, asked: { readonly words: string | null }, signal: AbortSignal) => Promise<DeskAnswer>;
  readonly cutout: (photo: DeskPicture, asked: { readonly words: string | null; readonly box: Place | null }, signal: AbortSignal) => Promise<DeskAnswer>;
  /** Tools beside those two, each called by its own key; or how they are loaded. */
  readonly more?: MoreTools | (() => Promise<MoreTools>);
  readonly close: () => void | Promise<void>;
}
/** Tools that take long to load, loaded for the first call that no kept answer is there for. */
export function lateTools(name: string, load: () => Promise<DeskTools>): DeskTools {
  let loading: Promise<DeskTools> | null = null;
  const loaded = (): Promise<DeskTools> => loading ??= load();
  return {
    name,
    find: async (...asked) => (await loaded()).find(...asked),
    cutout: async (...asked) => (await loaded()).cutout(...asked),
    more: async () => { const { more = {} } = await loaded(); return typeof more === 'function' ? more() : more; },
    close: () => loading?.then((tools) => tools.close(), () => undefined),
  };
}
/** Its words are meant for the cell. What any other error says stays with the app. */
export class ToldFailure extends Error {}
