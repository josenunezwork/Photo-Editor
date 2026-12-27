/** The cases of `pick.ts`: what a person points at, and how. The true outlines stand in `pickOutlines.json`. */
export type Half = 'work' | 'count';
/** Select > Subject; Select > Sky; one click with Quick Selection; a ring with the Lasso's Circle; one click with the Magic Wand; words to Ask. */
export type Kind = 'subject' | 'sky' | 'click' | 'ring' | 'color' | 'words';
export interface Case {
  /** Its name in `pickOutlines.json`. */
  readonly thing: string;
  readonly half: Half; readonly kind: Kind; readonly large: boolean;
  /** Where the click goes, in shares of the photo. */
  readonly at: readonly [number, number];
  readonly say?: string;
  /** Everything but the thing. */
  readonly but?: boolean;
}

const AT: Readonly<Record<string, readonly [number, number]>> = {
  'cat-cushion': [0.45, 0.6], 'clay-mug': [0.45, 0.55], 'coral-shoe': [0.48, 0.55], watch: [0.39, 0.56], 'mug (spoon)': [0.5, 0.57], spoon: [0.76, 0.69], 'beach-dog': [0.6, 0.45],
  cable: [0.587, 0.18], 'brunch-cup': [0.87, 0.2], 'green-mug': [0.47, 0.55], 'green-spoon': [0.735, 0.645], 'cat-bowl': [0.5, 0.65], 'cat-mug': [0.45, 0.55], 'steel-bottle': [0.5, 0.6],
  'cat-lamp': [0.5, 0.4], 'cat-candle': [0.5, 0.6],
};
type Row = readonly [Kind, string, string?, boolean?];
const ROWS: Readonly<Record<Half, readonly Row[]>> = {
  work: [
    ...['clay-mug', 'cat-vase', 'sneaker', 'desk-lamp', 'beach-dog', 'navy-backpack', 'cat-basket', 'coral-shoe', 'cream-headphones', 'blue-candle'].map(thing => ['subject', thing] as const),
    ...['cat-cushion', 'clay-mug', 'watch', 'mug (spoon)', 'spoon', 'beach-dog'].map(thing => ['click', thing] as const),
    ...['desk-lamp', 'spoon', 'cable', 'navy-backpack', 'mug (spoon)', 'cream-headphones'].map(thing => ['ring', thing] as const),
    ['sky', 'sky alpine'], ['sky', 'sky dog'], ['color', 'cat-cushion'], ['color', 'cable'],
    ['words', 'mug (spoon)', 'select the mug'], ['words', 'beach-dog', 'select everything but the dog', true], ['words', 'sky alpine', 'select the sky'], ['words', 'desk-lamp', 'select the lamp'],
  ],
  count: [
    ...['cat-mug', 'ribbed-vase', 'knit-sneaker', 'linen-lamp', 'cat-lamp', 'steel-bottle', 'cat-bowl', 'box-sneakers', 'candle-amber', 'floor-backpack'].map(thing => ['subject', thing] as const),
    ...['brunch-cup', 'green-mug', 'green-spoon', 'cat-bowl', 'cat-mug', 'steel-bottle'].map(thing => ['click', thing] as const),
    ...['cat-sneaker', 'green-spoon', 'brunch-plate', 'floor-backpack', 'linen-lamp', 'green-mug'].map(thing => ['ring', thing] as const),
    ['sky', 'sky seaside'], ['color', 'cat-bowl'], ['color', 'cat-lamp'], ['color', 'cat-candle'],
    ['words', 'brunch-cup', 'select the cup'], ['words', 'cat-sneaker', 'select everything but the shoe', true], ['words', 'sky seaside', 'select the sky'], ['words', 'floor-backpack', 'select the backpack'],
  ],
};

export const pickCases = (): Case[] => (['work', 'count'] as const).flatMap(half => ROWS[half].map(([kind, thing, say, but], index) => ({
  thing, half, kind, large: index % 3 === 0, at: AT[thing] ?? [0.5, 0.5], ...(say ? { say } : {}), ...(but ? { but } : {}),
})));
