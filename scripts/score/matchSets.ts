/**
 * The sets of `match.ts`: which six photos, what each was harmed by. The first photo of a set is never harmed, so it can
 * be named as the pattern. Photos are named, never kept in git.
 */
import type { Harm, Rgb, Scene, Shot } from './matchScene';

/**
 * `pale`: more sets for work, of products as pale as their paper. `count` was counted four times and is work since; `new` is
 * to be counted, not looked at: other products, other light, other papers, and a hard shadow to one side in half of them.
 */
export type Half = 'work' | 'count' | 'pale' | 'new';
export const KINDS = ['light', 'tint', 'contrast and color', 'size and place', 'backdrop', 'a bit of all', 'a stranger'] as const;
export type Kind = (typeof KINDS)[number];
export interface Case { readonly half: Half; readonly kind: Kind; readonly scene: Scene; readonly mixed: boolean }

type Look = Pick<Shot, 'photo' | 'hue' | 'glaze' | 'mirrored'>;
/** One product six times, as the sides of one thing would be: some of them the other way round. */
const same = (photo: string): Look[] => [{ photo }, { photo, mirrored: true }, { photo }, { photo, mirrored: true }, { photo }, { photo, mirrored: true }];

/** Both halves show other products. */
const SAME: Readonly<Record<'work' | 'count', readonly string[]>> = { work: ['coral-shoe', 'navy-backpack', 'clay-mug'], count: ['cat-mug', 'ribbed-vase', 'knit-sneaker'] };
const MIXED: Readonly<Record<'work' | 'count', readonly (readonly Look[])[]>> = {
  work: [
    [{ photo: 'clay-mug' }, { photo: 'clay-mug', hue: 100 }, { photo: 'coral-shoe' }, { photo: 'navy-backpack' }, { photo: 'clay-mug', hue: 200 }, { photo: 'coral-shoe', hue: 210 }],
    [{ photo: 'navy-backpack' }, { photo: 'coral-shoe', hue: 60 }, { photo: 'clay-mug' }, { photo: 'navy-backpack', hue: 120 }, { photo: 'coral-shoe' }, { photo: 'clay-mug', hue: 280 }],
  ],
  count: [
    [{ photo: 'cat-mug' }, { photo: 'ribbed-vase', glaze: [214, 92, 74] }, { photo: 'knit-sneaker' }, { photo: 'cat-mug', glaze: [96, 140, 104] }, { photo: 'ribbed-vase' }, { photo: 'cat-mug', glaze: [70, 90, 150] }],
    [{ photo: 'ribbed-vase', glaze: [70, 110, 120] }, { photo: 'cat-mug', glaze: [225, 150, 60] }, { photo: 'ribbed-vase' }, { photo: 'knit-sneaker', glaze: [150, 190, 220] }, { photo: 'cat-mug', glaze: [200, 70, 70] }, { photo: 'cat-mug' }],
  ],
};
const STRANGERS: Readonly<Record<'work' | 'count', readonly string[]>> = { work: ['green-sofa', 'brunch', 'cat-cushion'], count: ['city-rain', 'watch-desk', 'cat-basket'] };

const warm = (by: number): Rgb => [1 + 0.16 * by, 1, 1 - 0.2 * by];
const green = (by: number): Rgb => [1 - 0.06 * by, 1 + 0.05 * by, 1 - 0.06 * by];
/** Five harms, one for every photo but the first; about as much one way as the other. */
const HARMS: Readonly<Record<Kind, readonly (readonly Harm[])[]>> = {
  light: [
    [{ stops: -0.7 }, { stops: 0.15 }, { stops: -1.3 }, { stops: -0.35 }, { stops: 0.25 }],
    [{ stops: -0.45 }, { stops: -1 }, { stops: 0.2 }, { stops: 0.1 }, { stops: -0.6 }],
    [{ stops: 0.3 }, { stops: -0.8 }, { stops: -0.25 }, { stops: -1.2 }, { stops: 0.1 }],
  ],
  tint: [
    [{ tint: warm(1) }, { tint: warm(-1) }, { tint: green(1) }, { tint: warm(0.5) }, { tint: green(-1) }],
    [{ tint: warm(-0.7) }, { tint: warm(1.2) }, { tint: warm(0.4) }, { tint: green(1.2) }, { tint: warm(-0.4) }],
    [{ tint: green(-1) }, { tint: warm(0.8) }, { tint: warm(-1.1) }, { tint: warm(-0.3) }, { tint: green(0.7) }],
  ],
  'contrast and color': [
    [{ contrast: 0.78 }, { contrast: 1.25 }, { color: 0.6 }, { color: 1.35 }, { contrast: 0.88, color: 0.8 }],
    [{ color: 1.3 }, { contrast: 0.8 }, { contrast: 1.2, color: 0.8 }, { color: 0.65 }, { contrast: 1.15 }],
  ],
  'size and place': [
    [{ size: 0.72, down: 0.06 }, { size: 1.15 }, { right: 0.09 }, { down: -0.08, turn: 2 }, { size: 0.85, right: -0.06 }],
    [{ size: 1.18, turn: -2 }, { size: 0.78 }, { down: 0.09 }, { right: -0.1, size: 0.9 }, { size: 0.68, down: -0.05 }],
    [{ right: 0.1 }, { size: 0.8, down: 0.08 }, { size: 1.12, turn: 3 }, { size: 0.7 }, { down: -0.07, right: 0.05 }],
  ],
  backdrop: [
    [{ paper: [208, 208, 208] }, { paper: [222, 231, 243] }, { slope: 0.4 }, { paper: [226, 226, 226] }, { paper: [240, 232, 216] }],
    [{ slope: 0.3 }, { paper: [214, 214, 216] }, { paper: [242, 234, 222] }, { paper: [226, 233, 242] }, { slope: 0.45 }],
    [{ paper: [224, 224, 222] }, { slope: 0.35 }, { paper: [205, 206, 208] }, { paper: [219, 229, 241] }, { paper: [232, 232, 232] }],
  ],
  'a bit of all': [
    [{ stops: -0.7, size: 0.8 }, { tint: warm(0.9), right: 0.08 }, { paper: [214, 216, 220] }, { stops: -0.35, tint: warm(-0.7), size: 1.12 }, { contrast: 0.85, down: 0.07 }],
    [{ tint: warm(-0.9), size: 0.75 }, { stops: -1, turn: 2 }, { tint: warm(0.6), stops: 0.1 }, { slope: 0.35, down: -0.07 }, { stops: -0.4, tint: green(0.8), right: -0.08 }],
    [{ stops: -0.9, tint: warm(0.7) }, { size: 1.15, tint: warm(-0.5) }, { stops: -0.4, down: 0.08 }, { size: 0.72 }, { paper: [226, 232, 241], right: 0.06 }],
  ],
  'a stranger': [
    [{ stops: -0.6 }, { tint: warm(0.8) }, {}, { size: 0.8 }, { tint: warm(-0.7), stops: -0.3 }],
    [{ tint: warm(-0.8) }, { stops: -0.9 }, {}, { size: 1.14, stops: 0.1 }, { right: 0.09 }],
    [{ size: 0.78, down: 0.05 }, { stops: -0.5, tint: warm(0.5) }, {}, { tint: green(0.9) }, { stops: -0.8 }],
  ],
};
const BACKDROPS: readonly Rgb[] = [[240, 240, 239], [248, 248, 248], [226, 226, 228], [236, 230, 220]];
const FRAMES: readonly (readonly [number, number])[] = [[1500, 1500], [1500, 1125], [1200, 1500]];

const PALE_MIX: readonly (readonly Look[])[] = [
  [{ photo: 'linen-lamp' }, { photo: 'cat-candle' }, { photo: 'bath-bottle' }, { photo: 'cream-headphones' }, { photo: 'blue-candle' }, { photo: 'cat-lamp' }],
  [{ photo: 'cat-candle' }, { photo: 'blue-candle', glaze: [214, 150, 130] }, { photo: 'cream-headphones' }, { photo: 'linen-lamp' }, { photo: 'cat-candle', glaze: [150, 170, 200] }, { photo: 'bath-bottle' }],
];
/** Kind, which of its harms, one product or a mix of them, and on which paper. */
const PALE: readonly (readonly [Kind, number, string | number, Rgb])[] = [
  ['light', 0, 'linen-lamp', [240, 240, 239]], ['light', 1, 0, [248, 248, 248]], ['tint', 2, 'cat-candle', [236, 230, 220]], ['tint', 1, 1, [240, 240, 239]],
  ['contrast and color', 1, 'blue-candle', [248, 248, 248]], ['size and place', 0, 'bath-bottle', [226, 226, 228]], ['backdrop', 1, 'cream-headphones', [240, 240, 239]], ['backdrop', 0, 0, [236, 230, 220]],
  ['a bit of all', 0, 'cat-lamp', [248, 248, 248]], ['a bit of all', 1, 1, [240, 240, 239]],
];

/** The new sets: every second one shows pale products. */
const NEW_SAME = ['cat-vase', 'cat-bowl', 'cat-sneaker', 'green-mug', 'steel-bottle', 'cat-cushion', 'new-sneaker'];
const NEW_MIXED: readonly (readonly Look[])[] = [
  [{ photo: 'cat-sneaker' }, { photo: 'cat-vase' }, { photo: 'new-sneaker' }, { photo: 'steel-bottle' }, { photo: 'cat-vase', glaze: [226, 214, 190] }, { photo: 'cat-sneaker', mirrored: true }],
  [{ photo: 'green-mug' }, { photo: 'cat-bowl' }, { photo: 'cat-cushion' }, { photo: 'cat-vase', glaze: [60, 96, 130] }, { photo: 'green-mug', hue: 150 }, { photo: 'cat-bowl', hue: 220 }],
];
const NEW_STRANGERS = ['alpine-lake', 'desk-lamp2', 'candle-fur'];
const NEW_HARMS: Readonly<Record<Kind, readonly (readonly Harm[])[]>> = {
  light: [
    [{ stops: 0.2 }, { stops: -1.1 }, { stops: -0.5 }, { stops: 0.12 }, { stops: -0.8 }],
    [{ stops: -0.3 }, { stops: -0.65 }, { stops: -1.25 }, { stops: 0.18 }, { stops: -0.9 }],
    [{ stops: -1.15 }, { stops: 0.25 }, { stops: -0.4 }, { stops: -0.75 }, { stops: 0.15 }],
  ],
  tint: [
    [{ tint: warm(0.9) }, { tint: green(0.9) }, { tint: warm(-0.8) }, { tint: warm(-0.35) }, { tint: warm(0.45) }],
    [{ tint: green(-0.8) }, { tint: warm(-1) }, { tint: warm(0.7) }, { tint: green(1.1) }, { tint: warm(0.35) }],
    [{ tint: warm(1.1) }, { tint: warm(-0.6) }, { tint: green(0.8) }, { tint: warm(0.5) }, { tint: green(-0.9) }],
  ],
  'contrast and color': [
    [{ color: 0.7 }, { contrast: 0.82 }, { color: 1.3 }, { contrast: 1.2 }, { contrast: 0.9, color: 0.75 }],
    [{ contrast: 1.18 }, { color: 1.35 }, { contrast: 0.8, color: 1.15 }, { color: 0.6 }, { contrast: 0.87 }],
  ],
  'size and place': [
    [{ right: -0.09 }, { size: 0.76, right: 0.05 }, { size: 1.14, down: -0.03 }, { down: 0.08 }, { size: 0.88, turn: 2.5 }],
    [{ size: 0.7, down: 0.07 }, { right: 0.08, down: -0.05 }, { size: 1.16 }, { size: 0.84, right: -0.08 }, { turn: -3 }],
    [{ size: 1.12, right: 0.04 }, { size: 0.74 }, { down: -0.09 }, { right: -0.08, turn: 2 }, { size: 0.82, down: 0.06 }],
  ],
  backdrop: [
    [{ paper: [218, 226, 236] }, { slope: 0.32 }, { paper: [238, 228, 214] }, { paper: [212, 213, 211] }, { slope: 0.42 }],
    [{ paper: [230, 230, 230] }, { paper: [210, 210, 214] }, { slope: 0.38 }, { paper: [224, 234, 240] }, { paper: [243, 236, 226] }],
    [{ slope: 0.36 }, { paper: [222, 230, 224] }, { paper: [206, 208, 210] }, { slope: 0.28 }, { paper: [236, 226, 218] }],
  ],
  'a bit of all': [
    [{ tint: warm(-0.8), down: 0.06 }, { stops: -0.85, size: 0.82 }, { paper: [216, 222, 230], right: -0.05 }, { tint: warm(0.75), size: 1.1 }, { contrast: 0.86, stops: -0.2 }],
    [{ stops: -0.5, right: 0.07 }, { tint: green(0.9), size: 0.78 }, { slope: 0.3, down: 0.05 }, { stops: -1, tint: warm(0.4) }, { size: 1.13, tint: warm(-0.6) }],
    [{ size: 0.74, stops: 0.1 }, { paper: [234, 226, 214], down: -0.06 }, { stops: -0.75, tint: warm(-0.6) }, { tint: warm(0.85), right: -0.07 }, { turn: 2.5, stops: -0.3 }],
  ],
  'a stranger': [
    [{ tint: warm(0.7) }, { size: 0.76 }, {}, { stops: -0.7 }, { right: -0.08, tint: green(0.7) }],
    [{ stops: -1 }, { size: 1.12, down: 0.04 }, {}, { tint: warm(-0.9) }, { stops: 0.15, right: 0.06 }],
    [{ tint: green(-0.8), size: 0.85 }, { stops: -0.45 }, {}, { down: -0.08 }, { tint: warm(0.6), stops: -0.5 }],
  ],
};
const NEW_BACKDROPS: readonly Rgb[] = [[232, 236, 239], [244, 239, 232], [250, 250, 249], [219, 220, 217], [234, 229, 231]];
const NEW_FRAMES: readonly (readonly [number, number])[] = [[1400, 1750], [1600, 1600], [1650, 1100], [6000, 4000], [1500, 1200]];

function newCases(): Case[] {
  let next = 0, sames = 0, mixes = 0;
  return KINDS.flatMap(kind => NEW_HARMS[kind].map((harms): Case => {
    const mixed = next % 3 === 1, looks = mixed ? NEW_MIXED[mixes++ % NEW_MIXED.length]! : same(NEW_SAME[sames++ % NEW_SAME.length]!), [width, height] = NEW_FRAMES[next % 5 === 3 && next % 10 !== 3 ? 1 : next % 5]!;
    const shots = looks.map((look, i): Shot => kind === 'a stranger' && i === 3
      ? { photo: NEW_STRANGERS[next % 3]!, name: 'Photo 4', harm: {}, stranger: true } : { ...look, name: `Photo ${(i + 1).toString()}`, harm: i ? harms[i - 1]! : {} });
    const scene: Scene = { backdrop: NEW_BACKDROPS[(next * 2 + 1) % 5]!, width, height, fill: [0.7, 0.62, 0.78][next % 3]!, shots, ...(next % 2 ? { cast: { dark: next % 4 === 1 ? 0.72 : 0.5, reach: next % 4 === 1 ? 2.2 : 3 } } : {}) };
    next += 1;
    return { half: 'new', kind, mixed, scene };
  }));
}

export function matchCases(): Case[] {
  const cases: Case[] = [];
  for (const half of ['work', 'count'] as const) {
    let next = half === 'work' ? 0 : 1, sameNext = 0, mixedNext = 0;
    for (const kind of KINDS) for (const harms of HARMS[kind]) {
      const mixed = next % 3 === 1;
      const looks = mixed ? MIXED[half][mixedNext++ % MIXED[half].length]! : same(SAME[half][sameNext++ % SAME[half].length]!);
      // The other half gets the same amounts in another order.
      const order = half === 'work' || kind === 'a stranger' ? harms : [...harms.slice(2), ...harms.slice(0, 2)];
      const [width, height] = next % 10 === 4 ? [6000, 4000] : FRAMES[next % FRAMES.length]!;
      const shots = looks.map((look, i): Shot => kind === 'a stranger' && i === 3
        ? { photo: STRANGERS[half][next % 3]!, name: 'Photo 4', harm: {}, stranger: true } : { ...look, name: `Photo ${(i + 1).toString()}`, harm: i ? order[i - 1]! : {} });
      cases.push({ half, kind, mixed, scene: { backdrop: BACKDROPS[next % BACKDROPS.length]!, width, height, fill: next % 3 === 0 ? 0.8 : 0.66, shots } });
      next += 1;
    }
  }
  PALE.forEach(([kind, harm, what, backdrop], next) => {
    const looks = typeof what === 'string' ? same(what) : PALE_MIX[what]!, [width, height] = next === 5 ? [6000, 4000] : FRAMES[next % FRAMES.length]!;
    cases.push({ half: 'pale', kind, mixed: typeof what === 'number', scene: { backdrop, width, height, fill: next % 3 === 0 ? 0.8 : 0.66, shots: looks.map((look, i): Shot => ({ ...look, name: `Photo ${(i + 1).toString()}`, harm: i ? HARMS[kind][harm]![i - 1]! : {} })) } });
  });
  return [...cases, ...newCases()];
}
