/**
 * The cases of `level.ts`: which photo is turned, tipped, bent or laid at an angle, by how much, and where a person looks
 * for help first. The answer is known beforehand, because the fault is put into a straight photo by arithmetic.
 */
export type Half = 'work' | 'count';
/** The first two lists are work material since 27 December; the third is only counted at the end. */
type List = 'first' | 'second' | 'sealed';
export type Kind = 'turned' | 'leave it' | 'falling lines' | 'bent' | 'page';
/** `auto` is the button in the Crop bar, `page` the window Clean Up a Page; anything else is said to Ask. */
export type Road = 'auto' | 'page' | Readonly<{ say: string }>;
export interface PageCase {
  /** What is printed on it: lines of text, or this photo with a white rim. */
  readonly print: 'text' | string;
  /** Width over height. */
  readonly shape: number;
  /** The camera in degrees: from below or above, from the side, and turned. */
  readonly pitch: number; readonly yaw: number; readonly turn: number;
  /** How far away it lies, in its own long sides. */
  readonly far: number;
}
/** All angles in degrees, positive clockwise. */
export interface Fault { readonly turn?: number; readonly pitch?: number; readonly yaw?: number; readonly bend?: number; readonly page?: PageCase }
export interface Case { readonly photo: string; readonly half: Half; readonly kind: Kind; readonly road: Road; readonly fault: Fault; readonly large: boolean; readonly own: number }

/** How far each photo leans by itself, measured along its horizon, table edge, window or the axis of a vessel. */
const OWN: Readonly<Record<string, number>> = {
  'beach-dog': 0.36, 'seaside-1960s': 0.3, 'cat-sneaker': 0.15, 'desk-lamp3': -0.13, 'steel-bottle': -0.25, 'ribbed-vase': -0.1, 'cat-mug': 0.08,
  'clay-mug': 0.08, 'cat-vase': 0.54, sneaker: -0.2, 'new-sneaker': -0.2, 'city-rain': -0.3, 'woman-dark-skin': -0.55,
  'old-print': 0.3,
};
const say = (words: string): Road => ({ say: words });

/** Near twins (the desk lamps, the two boxes, the mugs) stay in one half. */
const TURNED: Readonly<Record<List, readonly (readonly [string, number, Road])[]>> = {
  first: [
    ['beach-dog', 2.4, 'auto'], ['desk-lamp', -3.5, say('straighten it')], ['desk-lamp2', 1.3, 'auto'], ['desk-lamp3', 6.5, 'auto'], ['linen-lamp', -1.8, 'auto'],
    ['cat-vase', 4, say('straighten the photo')], ['ribbed-vase', -2.6, 'auto'], ['woman-dark-skin', 3, 'auto'], ['woman-dark-skin', -5.5, say('straighten it')],
    ['sneaker', -1, 'auto'], ['new-sneaker', 5, say('make it level')], ['alpine-lake', -4.5, 'auto'],
  ],
  second: [
    ['seaside-1960s', -2.2, 'auto'], ['seaside-1960s', 7, say('straighten the horizon')], ['green-sofa', 1.6, 'auto'], ['green-sofa', -4, say('straighten it')],
    ['cat-candle', 0.7, 'auto'], ['cat-candle', -9, 'auto'], ['cat-sneaker', 3.2, 'auto'], ['cat-mug', 3.5, 'auto'], ['clay-mug', -5, say('straighten it')],
    ['steel-bottle', 2, 'auto'], ['cat-lamp', -3, 'auto'], ['city-rain', 3, say('the photo is crooked')],
  ],
  sealed: [
    ['old-print', 2.7, 'auto'], ['old-print', -6, say('straighten it')], ['old-print', 1.1, 'auto'], ['freckles-fair-skin', 3.4, 'auto'],
    ['freckles-fair-skin', -7, say('level the horizon')], ['w10-two-bottles', 4, 'auto'], ['w05-bottle', -3, 'auto'], ['cream-headphones', 5, 'auto'],
  ],
};
const LEAVE: Readonly<Record<List, readonly string[]>> = {
  first: ['brunch', 'dark-headphones', 'coral-shoe', 'candle-fur', 'box-sneakers'],
  second: ['watch-desk', 'cat-cushion', 'man-dark-skin', 'portrait-curls', 'green-mug'],
  sealed: ['bath-bottle', 'blue-candle', 'candle-amber', 'cat-basket', 'cream-headphones', 'cat-bowl', 'knit-sneaker', 'navy-backpack', 'portrait-day', 'mug-spoon'],
};
/** Pitch, yaw, road, and for some a turn on top. */
const FALLING: Readonly<Record<List, readonly (readonly [string, number, number, Road, number?])[]>> = {
  first: [
    ['woman-dark-skin', 14, 0, 'auto'], ['woman-dark-skin', -9, 0, say('make the vertical lines straight')], ['sneaker', -12, 0, say('fix the perspective')],
    ['desk-lamp3', 10, 0, say('straighten the walls')], ['new-sneaker', 0, 14, say('fix the perspective')],
  ],
  second: [
    ['green-sofa', 12, 0, 'auto'], ['green-sofa', -8, 0, say('fix the perspective')], ['city-rain', 14, 0, say('the building leans')],
    ['city-rain', 8, 0, say('straighten the buildings')], ['green-sofa', 0, 12, say('fix the perspective')],
  ],
  // Few of the other photos have uprights: two rooms known from above come again with a turn and a tip together.
  sealed: [['old-print', 11, 0, 'auto'], ['green-sofa', 10, 0, 'auto', 3], ['city-rain', 11, 0, say('the building leans'), -2.5], ['green-sofa', -9, 0, 'auto', -2]],
};
const BENT: Readonly<Record<List, readonly (readonly [string, number, Road])[]>> = {
  first: [['desk-lamp2', 0.1, say('fix the lens distortion')], ['woman-dark-skin', 0.06, say('the lines are bent')], ['desk-lamp3', 0.08, 'auto']],
  second: [['green-sofa', 0.1, say('fix the lens distortion')], ['seaside-1960s', 0.06, say('straighten the horizon')], ['city-rain', 0.08, say('the lines are bent')]],
  sealed: [['old-print', 0.08, 'auto'], ['floor-backpack', 0.09, say('fix the lens distortion')], ['bath-bottle', 0.08, 'auto']],
};
const A4 = 210 / 297, LETTER = 8.5 / 11;
const PAGES: Readonly<Record<List, readonly (readonly [string, PageCase, Road])[]>> = {
  first: [
    ['brunch', { print: 'text', shape: A4, pitch: -28, yaw: 6, turn: 8, far: 1.5 }, 'page'],
    ['dark-headphones', { print: 'text', shape: LETTER, pitch: -15, yaw: -14, turn: -12, far: 1.6 }, say('make the page flat')],
    ['candle-fur', { print: 'alpine-lake', shape: 1.5, pitch: -22, yaw: 12, turn: 4, far: 1.7 }, 'page'],
    ['woman-dark-skin', { print: 'brunch', shape: 1.5, pitch: 4, yaw: 24, turn: 0, far: 2 }, say('make the poster straight')],
    ['box-sneakers', { print: 'text', shape: A4, pitch: -35, yaw: 0, turn: 3, far: 1.45 }, 'auto'],
  ],
  second: [
    ['watch-desk', { print: 'text', shape: LETTER, pitch: -24, yaw: -8, turn: 6, far: 1.55 }, 'page'],
    ['floor-backpack', { print: 'text', shape: A4, pitch: -32, yaw: 10, turn: -7, far: 1.5 }, say('make the page flat')],
    ['cat-cushion', { print: 'seaside-1960s', shape: 1.5, pitch: -16, yaw: -10, turn: 5, far: 1.9 }, 'page'],
    ['portrait-curls', { print: 'beach-dog', shape: 16 / 9, pitch: 5, yaw: -26, turn: 1, far: 1.5 }, say('straighten the screen')],
    ['green-mug', { print: 'text', shape: A4, pitch: -20, yaw: 15, turn: -4, far: 1.6 }, 'auto'],
  ],
  sealed: [
    ['blue-candle', { print: 'text', shape: A4, pitch: -26, yaw: -9, turn: 10, far: 1.55 }, 'page'],
    ['cat-bowl', { print: 'text', shape: LETTER, pitch: -18, yaw: 11, turn: -6, far: 1.6 }, say('make the page flat')],
    ['navy-backpack', { print: 'mug-spoon', shape: 1.5, pitch: 3, yaw: 22, turn: 2, far: 1.8 }, 'page'],
    ['knit-sneaker', { print: 'text', shape: A4, pitch: -30, yaw: 4, turn: -5, far: 1.5 }, 'auto'],
    ['cat-basket', { print: 'old-print', shape: 1.5, pitch: -14, yaw: -13, turn: 7, far: 1.8 }, 'page'],
  ],
};

export function levelCases(): Case[] {
  const cases: Case[] = [];
  for (const list of ['first', 'second', 'sealed'] as const) {
    const half: Half = list === 'sealed' ? 'count' : 'work';
    const add = (photo: string, kind: Kind, road: Road, fault: Fault) => {
      cases.push({ photo, half, kind, road, fault, large: cases.length % 3 === 0, own: OWN[photo] ?? 0 });
    };
    for (const [photo, turn, road] of TURNED[list]) add(photo, 'turned', road, { turn });
    LEAVE[list].forEach((photo, index) => add(photo, 'leave it', index % 2 ? say('straighten it') : 'auto', {}));
    for (const [photo, pitch, yaw, road, turn] of FALLING[list]) add(photo, 'falling lines', road, { pitch, yaw, ...(turn && { turn }) });
    for (const [photo, bend, road] of BENT[list]) add(photo, 'bent', road, { bend });
    for (const [photo, page, road] of PAGES[list]) add(photo, 'page', road, { page });
  }
  return cases;
}
