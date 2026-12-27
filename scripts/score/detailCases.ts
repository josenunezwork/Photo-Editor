/**
 * The cases of `detail.ts`: which photo is made soft, grainy, small or saved too often, and what a person says about it.
 * The answer is known beforehand, because the damage is put into a good photo by arithmetic. Photos are named, never kept in git.
 */
export type Kind = 'soft, a little' | 'soft, a lot' | 'moved, a little' | 'moved, a lot' | 'grain' | 'grain, a lot' | 'half the size'
  | 'a quarter of the size' | 'saved three times' | 'grain and soft' | 'nothing wrong, sharper' | 'nothing wrong, less noise';
export type Half = 'work' | 'count';
/** In pixels of the photo as a camera has it, and in linear light, in this order. */
export interface Damage {
  /** Radius of the disk a point becomes when the focus is off. */
  readonly disk?: number;
  /** A short straight smear of the hand. */
  readonly smear?: Readonly<{ length: number; degrees: number }>;
  /** Share of the grain of a phone at night: 1 is about twelve steps of 255 in the middle tones and twenty in the dark. */
  readonly grain?: number;
  readonly smaller?: 2 | 4;
  /** Qualities it was saved with, one after the other. */
  readonly saves?: readonly number[];
}
export interface Case { readonly photo: string; readonly half: Half; readonly kind: Kind; readonly damage: Damage; readonly large: boolean }

/** Words to Ask, or Image Size with its best way, back to the size the photo had. */
export type Road = Readonly<{ say: string }> | 'image size';
const SHARP: Road = { say: 'make it sharp' }, CLEAN: Road = { say: 'remove the noise' };
/** What a person tries first about each damage. */
export const FIRST_ROAD: Readonly<Record<Kind, Road>> = {
  'soft, a little': SHARP, 'soft, a lot': SHARP, 'moved, a little': SHARP, 'moved, a lot': SHARP, grain: CLEAN, 'grain, a lot': CLEAN,
  'half the size': 'image size', 'a quarter of the size': 'image size', 'saved three times': { say: 'remove the jpeg artifacts' },
  'grain and soft': { say: 'remove the noise and make it sharp' }, 'nothing wrong, sharper': SHARP, 'nothing wrong, less noise': CLEAN,
};

/** Both halves show other things: near twins (two mugs on one table, two lamps on one desk) stay in the same half. */
const DAMAGED: Readonly<Record<Half, readonly string[]>> = {
  work: ['alpine-lake', 'bath-bottle', 'brunch', 'cat-bowl', 'cat-cushion', 'clay-mug', 'coral-shoe', 'green-sofa', 'cat-sneaker', 'desk-lamp', 'portrait-curls', 'mug-spoon', 'linen-lamp', 'ribbed-vase', 'skin/woman-dark-skin'],
  count: ['beach-dog', 'box-sneakers', 'candle-fur', 'cat-basket', 'cat-candle', 'cat-lamp', 'cat-mug', 'city-rain', 'floor-backpack', 'skin/freckles-fair-skin', 'knit-sneaker', 'skin/man-dark-skin', 'navy-backpack', 'seaside-1960s', 'steel-bottle'],
};
const GOOD: Readonly<Record<Half, readonly string[]>> = {
  work: ['cat-vase', 'desk-lamp2', 'green-mug', 'portrait-day', 'dark-headphones'],
  count: ['candle-amber', 'sneaker', 'watch-desk', 'cream-headphones', 'blue-candle'],
};

const DAMAGES: readonly (readonly [Kind, (nth: number) => Damage])[] = [
  ['soft, a little', () => ({ disk: 1.5 })],
  ['grain', () => ({ grain: 0.45 })],
  ['half the size', () => ({ smaller: 2 })],
  ['moved, a lot', (nth) => ({ smear: { length: 10, degrees: 20 + nth * 50 } })],
  ['saved three times', (nth) => ({ saves: [[40, 30, 50], [50, 40, 35], [30, 50, 40]][nth % 3]! })],
  ['grain, a lot', () => ({ grain: 1 })],
  ['moved, a little', (nth) => ({ smear: { length: 5, degrees: 70 + nth * 50 } })],
  ['grain and soft', (nth) => ({ disk: 1.5, grain: nth % 2 ? 0.8 : 0.45 })],
  ['a quarter of the size', () => ({ smaller: 4 })],
  ['soft, a lot', () => ({ disk: 3 })],
];

export function detailCases(): Case[] {
  const cases: Case[] = [];
  for (const half of ['work', 'count'] as const) {
    let next = half === 'work' ? 0 : 5;
    for (const photo of DAMAGED[half]) {
      for (let i = 0; i < 3; i += 1, next += 1) {
        const [kind, damage] = DAMAGES[next % DAMAGES.length]!;
        cases.push({ photo, half, kind, damage: damage(Math.floor(next / DAMAGES.length)), large: cases.length % 3 === 0 });
      }
    }
    GOOD[half].forEach((photo, i) => {
      for (const kind of ['nothing wrong, sharper', 'nothing wrong, less noise'] as const) cases.push({ photo, half, kind, damage: {}, large: i % 3 === 0 });
    });
  }
  return cases;
}
