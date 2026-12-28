/**
 * More cases for `light.ts`, made when the first hundred had been looked at too often. `new`: fifty on photos nobody tuned on, in
 * other strengths and with other shade edges, a third with two faults at once, as real photos have. `auto` and `auto work`: words
 * that name no fault, on twenty photos with one and twenty that are meant to be as they are (night, a lamp's light, a colored
 * wall). `side`: "fix this photo" on a side in hard or soft shade, on dark photos with haze, and on good photos that only look
 * one-sided (a window, a lamp, a dark thing on one side); written down before the code that mends them. The photos are found by name in the folder `GIMPSHOP_FILM_PHOTOS`; letters and numbers are a shop and its photo.
 */
import type { Box, Case, Damage, Half, Kind } from './lightCases';

const even = (light: number): Damage => ({ gain: [light, light, light] });
const lit = (red: number, blue: number, light = 1): Damage => ({ gain: [red * light, light, blue * light] });
const haze = (left: number, veil: number, light = 1): Damage => ({ gain: [left * light, left * light, left * light], veil: [veil * light, veil * 1.02 * light, veil * 1.05 * light] });
const shade = (side: 'left' | 'right', share: number, top: number, bottom: number, soft: number, more: Damage = {}): Damage => ({ ...more, shade: share, edge: { side, top, bottom, soft } });

const FACES: Readonly<Record<string, Box>> = {
  'B02-05': [0.46, 0.06, 0.55, 0.16], 'B02-06': [0.48, 0.07, 0.6, 0.24], 'B02-12': [0.37, 0.1, 0.55, 0.22], 'w09-person-headphones': [0.42, 0.24, 0.62, 0.6],
};
type Row = readonly [photo: string, kind: Kind, damage: Damage, say: string];
const DARK = 'it’s too dark', BRIGHT = 'it’s too bright', YELLOW = 'it looks yellow', BLUE = 'it looks blue', GREEN = 'it looks green', HAZY = 'it looks washed out', SIDE = 'one side is too dark';

const NEW: readonly Row[] = [
  ['B02-12', 'dark 1 stop', even(0.46), DARK], ['B06-10', 'dark 1 stop', even(0.55), DARK], ['B14-12', 'dark 1 stop', even(0.38), DARK],
  ['B20-03', 'dark 2 stops', even(0.22), DARK], ['w10-two-bottles', 'dark 2 stops', even(0.18), DARK], ['B24-01', 'dark 2 stops', even(0.28), DARK],
  ['B06-07', 'too bright', even(1.8), BRIGHT], ['B20-04', 'too bright', even(2.2), BRIGHT], ['B06-08', 'too bright', even(1.5), BRIGHT], ['B02-05', 'too bright', even(1.8), BRIGHT], ['w06-backpack', 'too bright', even(1.5), BRIGHT],
  ['B02-06', 'yellow lamp', lit(1.25, 0.58), YELLOW], ['B10-01', 'yellow lamp', lit(1.15, 0.72), YELLOW], ['B20-02', 'yellow lamp', lit(1.35, 0.45), YELLOW], ['w07-lamp', 'yellow lamp', lit(1.25, 0.58), YELLOW],
  ['B16-11', 'blue shade', lit(0.78, 1.32), BLUE], ['B18-10', 'blue shade', lit(0.68, 1.5), BLUE], ['B26-03', 'blue shade', lit(0.86, 1.18), BLUE],
  ['B18-07', 'green tubes', { gain: [0.86, 1.1, 0.8] }, GREEN], ['B16-07', 'green tubes', { gain: [0.78, 1.12, 0.7] }, GREEN],
  ['B02-04', 'foggy', haze(0.55, 0.16), HAZY], ['B20-10', 'foggy', haze(0.7, 0.09), HAZY], ['B24-06', 'foggy', haze(0.42, 0.26), HAZY], ['B18-02', 'foggy', haze(0.55, 0.16), HAZY], ['B26-08', 'foggy', haze(0.42, 0.26), HAZY],
  ['w09-person-headphones', 'half in shade', shade('left', 0.3, 0.55, 0.45, 0.02), SIDE], ['B02-09', 'half in shade', shade('right', 0.25, 0.4, 0.6, 0.006), SIDE], ['B20-06', 'half in shade', shade('left', 0.4, 0.35, 0.5, 0.03), SIDE],
  ['B24-07', 'half in shade', shade('right', 0.2, 0.55, 0.55, 0.012), SIDE], ['B06-03', 'half in shade', shade('left', 0.3, 0.62, 0.4, 0.006), SIDE],
  ['w05-bottle', 'backlit', { backlit: { outline: [[0.42, 0.2], [0.44, 0.11], [0.5, 0.09], [0.56, 0.11], [0.58, 0.2], [0.56, 0.31], [0.59, 0.37], [0.59, 0.89], [0.5, 0.91], [0.41, 0.89], [0.41, 0.37], [0.44, 0.31]], share: 0.3 } }, 'the bottle is too dark'],
  ['w03-sneaker', 'dark 1 stop', even(0.46), DARK], ['B08-07', 'yellow lamp', lit(1.15, 0.72), YELLOW],
  ['B16-10', 'two faults', lit(1.25, 0.58, 0.4), `${DARK} and yellow`], ['B20-01', 'two faults', lit(1.15, 0.72, 0.25), `${DARK} and yellow`], ['B02-02', 'two faults', lit(1.25, 0.58, 0.5), `${DARK} and ${YELLOW}`],
  ['B22-01', 'two faults', lit(1.35, 0.45, 0.4), `${DARK} and ${YELLOW}`], ['B24-10', 'two faults', lit(1.15, 0.72, 0.4), `${YELLOW} and it’s dark`],
  ['B18-06', 'two faults', lit(0.78, 1.32, 0.4), `${DARK} and blue`], ['B12-09', 'two faults', lit(0.86, 1.18, 0.3), `${DARK} and ${BLUE}`],
  ['B06-04', 'two faults', { gain: [0.36, 0.45, 0.32] }, `${DARK} and ${GREEN}`], ['B20-12', 'two faults', { gain: [0.26, 0.33, 0.24] }, `${DARK} and green`],
  ['B22-06', 'two faults', haze(0.55, 0.16, 0.5), 'it’s dark and washed out'], ['B26-04', 'two faults', haze(0.7, 0.09, 0.4), `${DARK} and ${HAZY}`],
  ['B02-11', 'two faults', { gain: [0.43, 0.55, 0.73], veil: [0.12, 0.16, 0.2] }, `${HAZY} and blue`], ['B16-01', 'two faults', { gain: [0.6, 0.55, 0.38], veil: [0.15, 0.13, 0.09] }, `${HAZY} and yellow`],
  ['B20-05', 'two faults', lit(1.25, 0.58, 1.5), `${BRIGHT} and yellow`], ['B06-11', 'two faults', lit(1.15, 0.72, 1.8), `${BRIGHT} and ${YELLOW}`],
  ['B18-09', 'two faults', shade('left', 0.3, 0.5, 0.5, 0.02, lit(1.15, 0.72)), `${SIDE} and ${YELLOW}`], ['B04-01', 'two faults', shade('right', 0.35, 0.45, 0.6, 0.02, lit(0.86, 1.18)), `${SIDE} and ${BLUE}`],
];

/** What people say who do not say what is wrong. */
const PLAIN = ['enhance', 'fix this photo', 'make it better', 'make it look good'] as const;
type Auto = Readonly<{ faults: readonly (readonly [photo: string, kind: Kind, damage: Damage])[]; good: readonly string[] }>;
const AUTO: Readonly<Record<'auto' | 'auto work', Auto>> = {
  auto: {
    faults: [
      ['B20-04', 'dark 1 stop', even(0.4)], ['B06-08', 'dark 1 stop', even(0.46)], ['B26-03', 'dark 1 stop', even(0.35)], ['w06-backpack', 'dark 2 stops', even(0.25)], ['B02-06', 'dark 2 stops', even(0.2)], ['B16-07', 'dark 2 stops', even(0.28)],
      ['B24-10', 'too bright', even(2.2)], ['B20-02', 'too bright', even(2)], ['B18-07', 'too bright', even(1.8)],
      ['w03-sneaker', 'yellow lamp', lit(1.25, 0.58)], ['B22-10', 'yellow lamp', lit(1.35, 0.45)], ['B20-12', 'yellow lamp', lit(1.25, 0.55)], ['B02-02', 'blue shade', lit(0.72, 1.4)], ['B10-06', 'blue shade', lit(0.78, 1.32)], ['B06-03', 'blue shade', lit(0.72, 1.4)],
      ['B20-01', 'foggy', haze(0.55, 0.16)], ['B06-10', 'foggy', haze(0.42, 0.26)], ['B14-12', 'foggy', haze(0.6, 0.14)], ['w10-two-bottles', 'two faults', lit(1.25, 0.58, 0.35)], ['B18-02', 'two faults', lit(1.2, 0.65, 0.4)],
    ],
    good: ['B04-02', 'B04-09', 'B10-05', 'B10-07', 'B16-03', 'B16-05', 'B08-02', 'B08-03', 'B24-06', 'B20-11', 'B02-11', 'B18-03', 'B16-01', 'B04-03', 'B26-04', 'B06-07', 'B02-05', 'B08-10', 'B12-09', 'w09-person-headphones'],
  },
  'auto work': {
    faults: [
      ['alpine-lake', 'dark 1 stop', even(0.42)], ['cat-bowl', 'dark 1 stop', even(0.4)], ['B17-01', 'dark 1 stop', even(0.35)], ['woman-dark-skin', 'dark 2 stops', even(0.25)], ['B21-02', 'dark 2 stops', even(0.22)], ['green-sofa', 'dark 2 stops', even(0.28)],
      ['brunch', 'too bright', even(2)], ['B23-07', 'too bright', even(1.8)], ['cat-cushion', 'too bright', even(2.2)],
      ['cat-sneaker', 'yellow lamp', lit(1.25, 0.58)], ['B13-05', 'yellow lamp', lit(1.35, 0.45)], ['portrait-curls', 'yellow lamp', lit(1.2, 0.65)], ['bath-bottle', 'blue shade', lit(0.72, 1.4)], ['B17-03', 'blue shade', lit(0.78, 1.32)], ['green-sofa', 'blue shade', lit(0.72, 1.4)],
      ['B17-06', 'foggy', haze(0.55, 0.16)], ['B19-06', 'foggy', haze(0.42, 0.26)], ['mug-spoon', 'foggy', haze(0.6, 0.14)], ['B03-11', 'two faults', lit(1.25, 0.58, 0.35)], ['ribbed-vase', 'two faults', lit(1.2, 0.65, 0.4)],
    ],
    good: ['B15-01', 'B05-05', 'B05-08', 'B13-08', 'B13-10', 'B13-06', 'B17-10', 'B25-09', 'B25-07', 'B21-08', 'B05-06', 'beach-dog', 'sample-lake', 'desk-lamp', 'watch-desk', 'sample-product-lamp', 'sample-product-shoe', 'candle-fur', 'man-dark-skin', 'B21-07'],
  },
};

/** Ten hard shades, five soft ones, five dark photos with haze, ten good photos that are lighter on one side. */
const ONE_SIDED: Auto = {
  faults: [
    ['cat-basket', 'half in shade', shade('left', 0.28, 0.48, 0.48, 0.0008)], ['brunch', 'half in shade', shade('left', 0.3, 0.52, 0.38, 0.0006)], ['cat-lamp', 'half in shade', shade('right', 0.25, 0.42, 0.62, 0.001)],
    ['coral-shoe', 'half in shade', shade('left', 0.33, 0.6, 0.42, 0.0008)], ['linen-lamp', 'half in shade', shade('right', 0.3, 0.66, 0.66, 0.0015)], ['knit-sneaker', 'half in shade', shade('left', 0.35, 0.35, 0.58, 0.001)],
    ['mug-spoon', 'half in shade', shade('right', 0.25, 0.7, 0.52, 0.0006)], ['navy-backpack', 'half in shade', shade('left', 0.3, 0.5, 0.53, 0.0012)], ['clay-mug', 'half in shade', shade('right', 0.38, 0.38, 0.55, 0.002)],
    ['cat-mug', 'half in shade', shade('left', 0.22, 0.62, 0.5, 0.0008)],
    ['cat-bowl', 'half in shade', shade('left', 0.3, 0.5, 0.42, 0.02)], ['green-sofa', 'half in shade', shade('right', 0.28, 0.5, 0.6, 0.03)], ['cat-sneaker', 'half in shade', shade('left', 0.35, 0.6, 0.45, 0.012)],
    ['ribbed-vase', 'half in shade', shade('right', 0.3, 0.45, 0.6, 0.025)], ['box-sneakers', 'half in shade', shade('left', 0.25, 0.45, 0.6, 0.015)],
    ['cat-cushion', 'two faults', haze(0.55, 0.16, 0.4)], ['candle-fur', 'two faults', haze(0.6, 0.14, 0.35)], ['seaside-1960s', 'two faults', haze(0.5, 0.2, 0.45)], ['floor-backpack', 'two faults', haze(0.7, 0.1, 0.4)], ['freckles-fair-skin', 'two faults', haze(0.5, 0.18, 0.3)],
  ],
  good: ['alpine-lake', 'bath-bottle', 'beach-dog', 'city-rain', 'desk-lamp2', 'desk-lamp3', 'green-mug', 'portrait-day', 'steel-bottle', 'woman-dark-skin'],
};

export function newLightCases(): Case[] {
  const cases: Case[] = [];
  const add = (half: Half, [photo, kind, damage, say]: Row) => {
    const face = FACES[photo] ?? (photo === 'woman-dark-skin' ? [0.33, 0.27, 0.62, 0.58] as const : photo === 'portrait-curls' ? [0.53, 0.28, 0.67, 0.56] as const : photo === 'man-dark-skin' ? [0.31, 0.22, 0.69, 0.58] as const : undefined);
    const subject = damage.backlit && { name: say.replace(/ is .*/u, ''), at: [0.5, 0.6] as const, outline: damage.backlit.outline };
    cases.push({ photo, half, kind, damage, say, large: cases.length % 3 === 0, ...(face ? { face } : {}), ...(subject ? { subject } : {}) });
  };
  for (const row of NEW) add('new', row);
  for (const half of ['auto', 'auto work'] as const) {
    AUTO[half].faults.forEach(([photo, kind, damage], i) => { add(half, [photo, kind, damage, PLAIN[i % 4]!]); });
    AUTO[half].good.forEach((photo, i) => { add(half, [photo, 'nothing wrong', {}, PLAIN[i % 4]!]); });
  }
  for (const [photo, kind, damage] of ONE_SIDED.faults) add('side', [photo, kind, damage, 'fix this photo']);
  for (const photo of ONE_SIDED.good) add('side', [photo, 'nothing wrong', {}, 'fix this photo']);
  return cases;
}
