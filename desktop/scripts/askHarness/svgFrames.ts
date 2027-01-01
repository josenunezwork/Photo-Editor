/** What is said between whoever wants an SVG drawn (svgDrawing.ts) and the window that draws it (svgInElectron.ts). */
export interface SvgAsked { readonly text: string; /** Null: as is best for a drawing of which no size was asked. */ readonly width: number | null; /** After how long it is ended; 15 seconds where nothing is said. */ readonly mostMs?: number; /** The pictures inside of it were drawn anew already. */ readonly isClean?: boolean }
export interface SvgPicture {
  readonly width: number;
  readonly height: number;
  /** RGBA, see-through where nothing is drawn. */
  readonly data: Uint8Array;
  /** For the person: what of the file is not in the picture, and what may look otherwise. */
  readonly notes: readonly string[];
  /** The same drawing without what programs and people noted in the file: comments, titles, names of folders, scripts. */
  readonly clean: string;
}
export type SvgDrawn = SvgPicture | { readonly why: string };
/** In pixels: the longer side, all of them, and the longer side where no width was asked. */
export const MOST_SVG_SIDE = 10_000, MOST_SVG_PIXELS = 25_000_000, PLAIN_SVG_SIDE = 1024;
/** Letters: of a file that somebody gives, and of the same once the pictures inside of it are drawn anew, which can make them larger. */
export const MOST_SVG_LETTERS = 2_000_000, MOST_CLEAN_LETTERS = 32_000_000;
export const SVG_FAILS = {
  time: 'It took too long to draw, so it was stopped: it is made of too many parts or effects.',
  memory: 'It took too much memory to draw, so it was stopped: it is made of too many parts or effects.',
  ended: 'The window that draws it closed before it was done.',
} as const;
