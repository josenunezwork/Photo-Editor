/** The cases of `pick.ts`: what a person points at, and how. The true lines stand in `pickLines.json`, with a sentence on what belongs to the thing. */

/** `work` and `count` are the first cases; `work 2` and `count 2` were made later, from things nobody had tuned on, for clicks, rings and things with a hole; `count 3` later still, from photos of shops. */
export type Half = 'work' | 'count' | 'work 2' | 'count 2' | 'count 3';
/** Select > Subject; Select > Sky; one click with Quick Selection; a ring with the Lasso's Circle; one click with the Magic Wand; words to Ask. */
export type Kind = 'subject' | 'sky' | 'click' | 'ring' | 'color' | 'words';
export interface Case {
  /** Its name in `pickLines.json`. */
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
  sofa: [0.42, 0.62], 'bath-bottle': [0.39, 0.6], 'fur-jar': [0.3, 0.65], 'dark-headphones': [0.4, 0.66], soap: [0.24, 0.4], 'wall-picture': [0.5, 0.35], 'lamp-mug': [0.82, 0.73], lamp3: [0.44, 0.27], 'new-sneaker': [0.5, 0.65],
  'cat-lamp (cord)': [0.5, 0.4], 'ribbed-vase': [0.5, 0.55], 'knit-sneaker': [0.5, 0.6], 'linen-lamp': [0.5, 0.35], 'shoe-box': [0.5, 0.7], 'candle-amber': [0.6, 0.6], lamp2: [0.42, 0.28], 'cat-sneaker': [0.5, 0.55],
  'new bowl': [0.5, 0.6], 'new lamp': [0.5, 0.4], 'new wallet': [0.3, 0.5], 'new book': [0.6, 0.7], 'new oil': [0.5, 0.6], 'new knife': [0.4, 0.52], 'new honey': [0.53, 0.42], 'new espresso': [0.525, 0.475],
  'new tooth': [0.48, 0.475], 'new mug': [0.47, 0.55], 'new bangle': [0.16, 0.45], 'new bracelet': [0.351, 0.643],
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
  'work 2': [
    ...['sofa', 'bath-bottle', 'fur-jar', 'dark-headphones', 'soap', 'wall-picture'].map(thing => ['click', thing] as const),
    ...['sofa-vase', 'lamp3', 'new-sneaker'].map(thing => ['ring', thing] as const),
    ...['lamp-mug', 'lamp3', 'new-sneaker'].map(thing => ['click', thing] as const),
  ],
  'count 2': [
    ...['ribbed-vase', 'knit-sneaker', 'linen-lamp', 'cat-lamp (cord)', 'shoe-box', 'candle-amber'].map(thing => ['click', thing] as const),
    ...['candle-dish', 'cat-bowl', 'raspberry'].map(thing => ['ring', thing] as const),
    ['click', 'lamp2'], ['ring', 'cat-mug'], ['click', 'cat-sneaker'],
  ],
  'count 3': [
    ...['new bowl', 'new lamp', 'new vase', 'new wallet', 'new soap', 'new glass', 'new book', 'new oil', 'new knife', 'new case', 'new yarn', 'new honey', 'new espresso', 'new tooth'].map(thing => ['click', thing] as const),
    ...['new soap2', 'new gold', 'new animal', 'new hexagon', 'new sign', 'new pouch'].map(thing => ['ring', thing] as const),
    ['click', 'new mug'], ['click', 'new bangle'], ['ring', 'new band'], ['click', 'new bracelet'],
  ],
};

export const pickCases = (): Case[] => (['work', 'count', 'work 2', 'count 2', 'count 3'] as const).flatMap(half => ROWS[half].map(([kind, thing, say, but], index) => ({
  thing, half, kind, large: index % 3 === 0, at: AT[thing] ?? [0.5, 0.5], ...(say ? { say } : {}), ...(but ? { but } : {}),
})));
