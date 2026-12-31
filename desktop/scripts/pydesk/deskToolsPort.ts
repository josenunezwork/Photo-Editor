/** What the desk asks of the app's tools. The desk itself knows none of them: whoever opens it brings them. */

export interface DeskPicture { readonly width: number; readonly height: number; /** RGBA. */ readonly data: Uint8ClampedArray<ArrayBuffer> }
export interface DeskAnswer { /** Plain values, as JSON has them. */ readonly value: Readonly<Record<string, unknown>>; /** One byte a pixel, each as large as the picture. */ readonly masks: readonly Uint8Array[]; /** Made without a tool that this Mac may have tomorrow: it is not kept. */ readonly isPassing?: boolean }
/** x0, y0, x1, y1 in the picture's own pixels, as cg says places. */
export type Place = readonly [number, number, number, number];
export interface DeskTools {
  /** Goes into the print of each call: tools that would answer otherwise have another name. */
  readonly name: string;
  readonly find: (photo: DeskPicture, asked: { readonly words: string | null }, signal: AbortSignal) => Promise<DeskAnswer>;
  readonly cutout: (photo: DeskPicture, asked: { readonly words: string | null; readonly box: Place | null }, signal: AbortSignal) => Promise<DeskAnswer>;
  readonly close: () => void;
}
/** Its words are meant for the cell. What any other error says stays with the app. */
export class ToldFailure extends Error {}
