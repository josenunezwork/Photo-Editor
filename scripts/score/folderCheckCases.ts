/**
 * The cases of `folderCheck.ts`: which good photo is spoiled, how and how much, and the word that `photos:check` must find.
 * The answer is known beforehand, because the fault is put into a good photo by arithmetic. The list `count` was written and
 * sealed before the command had a line of code; `work` is on other photos, in other strengths.
 */
export type Half = 'work' | 'count';
export type Word = 'good' | 'blurred' | 'crooked' | 'too dark' | 'too bright' | 'tinted' | 'cut off' | 'too small' | 'twice' | 'not a photo';
export interface Fault {
  /** Radius of a lens out of focus, as a share of the long side; or the length of a shake, at 20 degrees. */
  readonly disk?: number; readonly shake?: number;
  /** Degrees, positive clockwise; what would be empty is cropped away. */
  readonly turn?: number;
  /** What the light is multiplied by: red, green, blue, in linear light. */
  readonly gain?: readonly [number, number, number];
  /** What is left of the photo: left, top, right, bottom as shares. */
  readonly keep?: readonly [number, number, number, number];
  /** Long side in pixels. */
  readonly long?: number;
  /** The same bytes again, or saved again at this long side. */
  readonly again?: 'bytes' | number;
  /** A page with prices, or a window with a table, instead of a photo. */
  readonly page?: 'prices' | 'window';
}
export interface Case { readonly half: Half; readonly photo: string; readonly word: Word; readonly fault: Fault; /** The strongest of its kind: never to be called good. */ readonly full: boolean }

const even = (light: number): Fault => ({ gain: [light, light, light] });
const YELLOW = [[1.3, 1, 0.5], [1.2, 1, 0.65]] as const, BLUE = [[0.72, 0.98, 1.4], [0.82, 1, 1.25]] as const, GREEN = [[0.82, 1.1, 0.76], [0.9, 1.08, 0.86]] as const;

type Row = readonly [photo: string, word: Word, fault: Fault, full?: 'full'];
const GOOD: Readonly<Record<Half, readonly string[]>> = {
  // Leaning on purpose, a soft background, a dark mood, a warm evening, plain product photos, a room, people, a landscape.
  count: ['coral-shoe', 'cat-cushion', 'watch-desk', 'green-mug', 'skin/freckles-fair-skin', 'dark-headphones', 'city-rain', 'desk-lamp2', 'beach-dog', 'alpine-lake',
    'brunch', 'candle-fur', 'cat-bowl', 'cat-sneaker', 'cream-headphones', 'blue-candle', 'navy-backpack', 'portrait-curls', 'ribbed-vase', 'green-sofa'],
  work: ['B01-01', 'B01-02', 'B03-05', 'B03-06', 'B03-11', 'B03-12', 'B13-01', 'B13-03', 'B13-05', 'B13-06', 'B15-01', 'B15-07', 'B15-12', 'B17-01', 'B17-03', 'B17-08', 'B17-10', 'B19-03', 'B19-06', 'B19-11', 'B21-08',
    'B07-02', 'B07-04', 'B09-06', 'B09-07', 'B15-02', 'B15-08', 'B17-05', 'B19-09', 'B21-06', 'B25-04', 'B25-12', 'B05-10'],
};
const SPOILED: Readonly<Record<Half, readonly Row[]>> = {
  count: [
    ['bath-bottle', 'blurred', { disk: 0.0015 }], ['knit-sneaker', 'blurred', { disk: 0.0015 }], ['cat-mug', 'blurred', { disk: 0.0015 }], ['cat-basket', 'blurred', { disk: 0.003 }],
    ['linen-lamp', 'blurred', { disk: 0.003 }], ['mug-spoon', 'blurred', { shake: 0.006 }], ['seaside-1960s', 'blurred', { disk: 0.006 }, 'full'], ['candle-amber', 'blurred', { disk: 0.006 }, 'full'],
    ['cat-vase', 'crooked', { turn: 0.7 }], ['skin/woman-dark-skin', 'crooked', { turn: -1.2 }], ['desk-lamp3', 'crooked', { turn: 2 }], ['green-sofa', 'crooked', { turn: -2.8 }],
    ['sneaker', 'crooked', { turn: 3.5 }], ['seaside-1960s', 'crooked', { turn: -4.5 }], ['cat-candle', 'crooked', { turn: 5.2 }, 'full'], ['clay-mug', 'crooked', { turn: -6 }, 'full'],
    ['clay-mug', 'too dark', even(0.25), 'full'], ['floor-backpack', 'too dark', even(0.3)], ['steel-bottle', 'too dark', even(0.4)],
    ['cat-lamp', 'too bright', even(1.7)], ['bath-bottle', 'too bright', even(2)], ['box-sneakers', 'too bright', even(2.4), 'full'],
    ['linen-lamp', 'tinted', { gain: YELLOW[0] }, 'full'], ['cat-basket', 'tinted', { gain: YELLOW[1] }], ['knit-sneaker', 'tinted', { gain: BLUE[0] }, 'full'],
    ['cat-bowl', 'tinted', { gain: BLUE[1] }], ['mug-spoon', 'tinted', { gain: GREEN[0] }, 'full'], ['steel-bottle', 'tinted', { gain: GREEN[1] }],
    ['clay-mug', 'cut off', { keep: [0, 0, 0.7, 1] }, 'full'], ['navy-backpack', 'cut off', { keep: [0, 0, 1, 0.8] }, 'full'], ['coral-shoe', 'cut off', { keep: [0.38, 0, 1, 1] }, 'full'], ['cat-basket', 'cut off', { keep: [0, 0, 1, 0.68] }],
    ['new-sneaker', 'too small', { long: 800 }], ['cat-lamp', 'too small', { long: 640 }], ['desk-lamp', 'too small', { long: 480 }], ['skin/man-dark-skin', 'too small', { long: 300 }, 'full'],
    ['cat-sneaker', 'twice', { again: 1200 }], ['brunch', 'twice', { again: 'bytes' }, 'full'], ['prices', 'not a photo', { page: 'prices' }, 'full'], ['window', 'not a photo', { page: 'window' }, 'full'],
  ],
  work: [
    ['B01-01', 'blurred', { disk: 0.0015 }], ['B03-11', 'blurred', { disk: 0.002 }], ['B13-05', 'blurred', { disk: 0.0035 }], ['B17-01', 'blurred', { shake: 0.005 }], ['B21-08', 'blurred', { disk: 0.005 }], ['B15-07', 'blurred', { disk: 0.0025 }], ['B03-06', 'blurred', { shake: 0.008 }], ['B17-08', 'blurred', { disk: 0.0015 }],
    ['B13-05', 'crooked', { turn: 1.5 }], ['B21-08', 'crooked', { turn: -2.2 }], ['B15-07', 'crooked', { turn: 3 }], ['B17-01', 'crooked', { turn: -4 }], ['B01-02', 'crooked', { turn: 5 }], ['B19-11', 'crooked', { turn: 1 }], ['B03-05', 'crooked', { turn: -2.6 }],
    ['B01-02', 'too dark', even(0.28)], ['B13-05', 'too dark', even(0.36)], ['B19-11', 'too dark', even(0.3)], ['B15-07', 'too dark', even(0.42)], ['B03-06', 'too bright', even(1.8)], ['B15-07', 'too bright', even(2.2)], ['B03-12', 'too bright', even(2)],
    ['B03-06', 'tinted', { gain: YELLOW[0] }], ['B13-05', 'tinted', { gain: YELLOW[1] }], ['B15-07', 'tinted', { gain: BLUE[0] }], ['B17-08', 'tinted', { gain: BLUE[1] }], ['B21-08', 'tinted', { gain: GREEN[0] }], ['B19-11', 'tinted', { gain: GREEN[1] }],
    ['B03-05', 'cut off', { keep: [0, 0, 1, 0.75] }], ['B19-11', 'cut off', { keep: [0, 0, 0.7, 1] }], ['B15-12', 'cut off', { keep: [0.4, 0, 1, 1] }],
    ['B13-04', 'too small', { long: 700 }], ['B01-11', 'too small', { long: 420 }], ['B03-12', 'twice', { again: 1300 }], ['B17-01', 'twice', { again: 'bytes' }],
    ['prices', 'not a photo', { page: 'prices' }], ['window', 'not a photo', { page: 'window' }], ['B17-11', 'not a photo', {}], ['B13-12', 'not a photo', {}], ['B25-11', 'not a photo', {}],
    ['B15-09', 'crooked', { turn: 3 }], ['B21-06', 'crooked', { turn: -2 }], ['B25-12', 'crooked', { turn: 4 }], ['B19-09', 'crooked', { turn: -5.5 }], ['B17-05', 'crooked', { turn: 6 }], ['B15-08', 'crooked', { turn: -3.5 }],
    ['B25-12', 'cut off', { keep: [0, 0, 1, 0.75] }], ['B19-09', 'cut off', { keep: [0, 0, 0.7, 1] }], ['B09-07', 'cut off', { keep: [0.45, 0, 1, 1] }], ['B15-08', 'cut off', { keep: [0, 0, 1, 0.7] }],
    ['B25-12', 'blurred', { disk: 0.002 }], ['B19-09', 'blurred', { disk: 0.003 }], ['B07-02', 'blurred', { shake: 0.006 }], ['B15-08', 'blurred', { disk: 0.0045 }], ['B09-06', 'blurred', { disk: 0.0035 }],
    ['B25-12', 'too dark', even(0.35)], ['B15-08', 'too dark', even(0.3)], ['B09-07', 'too bright', even(2)], ['B25-12', 'too bright', even(1.9)], ['B19-09', 'tinted', { gain: YELLOW[0] }], ['B25-04', 'tinted', { gain: BLUE[1] }], ['B15-02', 'tinted', { gain: GREEN[0] }],
  ],
};
/** Nearly the same picture: never in one folder, or they would rightly be called twice. */
const TWINS: Readonly<Record<string, string>> = { 'new-sneaker': 'sneaker', 'desk-lamp2': 'desk-lamp', 'desk-lamp3': 'desk-lamp', 'candle-fur': 'candle-amber', 'mug-spoon': 'green-mug' };

export function folderCheckCases(half: Half): Case[] {
  return [...GOOD[half].map((photo): Case => ({ half, photo, word: 'good', fault: {}, full: false })),
    ...SPOILED[half].map(([photo, word, fault, full]): Case => ({ half, photo, word, fault, full: full !== undefined }))];
}

/** Dealt into folders as a person has them: no photo twice in one, but the ones that are meant to be. */
export function dealIntoFolders(cases: readonly Case[]): Case[][] {
  const folders: { cases: Case[]; photos: Set<string> }[] = [];
  for (const one of cases) {
    const photo = TWINS[one.photo] ?? one.photo, twice = one.fault.again !== undefined;
    let folder = twice ? folders.find(({ cases: dealt }) => dealt.some((other) => other.photo === one.photo && other.word === 'good')) : folders.find(({ photos }) => !photos.has(photo));
    if (!folder) { folder = { cases: [], photos: new Set() }; folders.push(folder); }
    folder.cases.push(one); folder.photos.add(photo);
  }
  return folders.map(({ cases: dealt }) => dealt);
}
