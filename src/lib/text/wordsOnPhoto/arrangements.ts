import type { TypefaceKind } from './typefaces';

export type WordsWeight = 'light' | 'strong';
export type WordsPart = 'title' | 'second' | 'small';

export interface Lettering {
  readonly typeface: TypefaceKind;
  readonly weight: Readonly<Record<WordsWeight, number>>;
  readonly italic?: true;
  readonly caps?: true;
  /** Room between the letters, in letter sizes. */
  readonly tracking: number;
  readonly lineHeight: number;
}

/** A strip of the photo, from and to, as shares of its width: at its left or right edge, or in its middle. */
export type PhotoStrip = readonly [from: number, to: number];

export interface WordsArrangement {
  readonly id: string;
  readonly name: string;
  readonly lettering: Readonly<Record<WordsPart, Lettering>>;
  /** Letter sizes in thousandths of the photo's short side. The title's is the largest it takes, for a word or two. */
  readonly size: Readonly<Record<WordsPart, number>>;
  /** How fast the title gets smaller with its length: 0 not at all, 1 half the size for twice the letters. */
  readonly fade: number;
  readonly maxLines: number;
  /** What each further line of the title costs, as a share of its size: 0 stacks it, much keeps it on one line. */
  readonly lineCost: number;
  /**
   * `stack`: one part under the other. `cover`: the second and the small line share a row under the title, one at each
   * end. `line`: all three along one line, the small line at its right end.
   */
  readonly shape: 'stack' | 'cover' | 'line';
  readonly align: 'left' | 'center';
  /** The small line stands over the title instead of last. */
  readonly smallFirst?: true;
  /** Where the words may stand, the best first: strips of the photo, and heights as shares of the room left over. */
  readonly strips: readonly PhotoStrip[];
  readonly heights: readonly number[];
  /** What it costs to go one strip down that list. */
  readonly stripCost: number;
}

const plain = (light: number, strong: number, typeface: TypefaceKind = 'grotesque'): Lettering => ({ typeface, weight: { light, strong }, tracking: 0, lineHeight: 1.36 });
const spacedCaps = (light: number, strong: number, typeface: TypefaceKind = 'grotesque', tracking = 0.13): Lettering => ({ typeface, weight: { light, strong }, caps: true, tracking, lineHeight: 1.5 });
const LEFT: readonly PhotoStrip[] = [[0, 0.62], [0, 0.48], [0, 0.38], [0, 0.3]];
const RIGHT: readonly PhotoStrip[] = [[0.38, 1], [0.52, 1], [0.62, 1], [0.7, 1]];
const MIDDLE: readonly PhotoStrip[] = [[0, 1], [0.3, 0.7], [0, 0.56], [0.44, 1], [0, 0.46], [0.54, 1], [0, 0.38], [0.62, 1]];

/** More than this no arrangement can hold. */
export const LONGEST_WORDS: Readonly<Record<WordsPart, number>> = { title: 120, second: 160, small: 80 };
/** In percent of the arrangement's own size. */
export const WORDS_SIZE = { max: 180, min: 50 };

export const WORDS_ARRANGEMENTS: readonly WordsArrangement[] = [
  {
    id: 'cover', name: 'Cover', shape: 'cover', align: 'left',
    lettering: { title: { typeface: 'didone', weight: { light: 400, strong: 700 }, caps: true, tracking: -0.012, lineHeight: 0.94 }, second: plain(400, 500), small: spacedCaps(500, 600) },
    size: { title: 350, second: 31, small: 19 }, fade: 0.62, maxLines: 2, lineCost: 0.1,
    strips: [[0, 1], [0, 0.68], [0.32, 1], [0, 0.48], [0.52, 1], [0, 0.38], [0.62, 1]], heights: [0, 1], stripCost: 0.012,
  },
  {
    id: 'headline', name: 'Headline', shape: 'stack', align: 'left', smallFirst: true,
    lettering: { title: { typeface: 'grotesque', weight: { light: 400, strong: 700 }, tracking: -0.022, lineHeight: 1 }, second: plain(400, 500), small: spacedCaps(500, 600) },
    size: { title: 176, second: 31, small: 19 }, fade: 0.55, maxLines: 4, lineCost: 0.05,
    strips: [...LEFT, ...RIGHT], heights: [1, 0, 0.5], stripCost: 0.015,
  },
  {
    id: 'story', name: 'Story', shape: 'stack', align: 'left', smallFirst: true,
    lettering: {
      title: { typeface: 'book', weight: { light: 400, strong: 600 }, tracking: -0.018, lineHeight: 1.04 },
      second: { typeface: 'book', weight: { light: 400, strong: 600 }, italic: true, tracking: 0, lineHeight: 1.24 }, small: spacedCaps(500, 600),
    },
    size: { title: 164, second: 37, small: 18 }, fade: 0.55, maxLines: 4, lineCost: 0.05,
    strips: [...RIGHT, ...LEFT], heights: [0.5, 0.3, 0.7, 0, 1], stripCost: 0.015,
  },
  {
    id: 'film', name: 'Film', shape: 'stack', align: 'center',
    lettering: { title: spacedCaps(500, 700, 'geometric', 0.3), second: plain(400, 500, 'geometric'), small: spacedCaps(500, 600, 'geometric') },
    size: { title: 74, second: 26, small: 17 }, fade: 0.4, maxLines: 2, lineCost: 0.3,
    strips: MIDDLE, heights: [0.9, 0.5, 0.1, 1, 0.7, 0.3, 0], stripCost: 0.06,
  },
  {
    id: 'quote', name: 'Quote', shape: 'stack', align: 'center',
    lettering: { title: { typeface: 'book', weight: { light: 400, strong: 600 }, italic: true, tracking: -0.012, lineHeight: 1.08 }, second: plain(400, 500), small: spacedCaps(500, 600) },
    size: { title: 140, second: 26, small: 17 }, fade: 0.52, maxLines: 5, lineCost: 0.08,
    strips: MIDDLE, heights: [0.5, 0.3, 0.7, 0.1, 0.9, 0], stripCost: 0.06,
  },
  {
    id: 'poster', name: 'Poster', shape: 'stack', align: 'left',
    lettering: { title: { typeface: 'condensed', weight: { light: 600, strong: 800 }, caps: true, tracking: 0.014, lineHeight: 0.88 }, second: plain(500, 600), small: spacedCaps(500, 700) },
    size: { title: 350, second: 31, small: 19 }, fade: 0.6, maxLines: 4, lineCost: 0,
    strips: [[0, 1], ...LEFT, ...RIGHT], heights: [1, 0, 0.5], stripCost: 0.015,
  },
  {
    id: 'shop', name: 'Shop', shape: 'line', align: 'left',
    lettering: { title: plain(500, 700), second: plain(400, 500), small: plain(400, 500) },
    size: { title: 44, second: 24, small: 24 }, fade: 0.25, maxLines: 2, lineCost: 0.2,
    strips: [[0, 1]], heights: [1, 0], stripCost: 0,
  },
  {
    id: 'caption', name: 'Caption', shape: 'stack', align: 'left',
    lettering: { title: plain(600, 700), second: plain(400, 500), small: plain(400, 500) },
    size: { title: 25, second: 25, small: 25 }, fade: 0.05, maxLines: 3, lineCost: 0.2,
    strips: [[0, 0.42], [0.58, 1]], heights: [1, 0], stripCost: 0.02,
  },
];
