/**
 * The cases of `light.ts`: which photo gets which fault of light or color, and what a person says about it. The answer is
 * known beforehand, because the fault is put into a good photo by arithmetic. Photos are named, never kept in git.
 */
export type Point = readonly [number, number];
/** Left, top, right, bottom as fractions of the photo. */
export type Box = readonly [number, number, number, number];

/** What happens to the light before the camera rounds it to 8 bits: each channel becomes `light ** power * gain + veil`. */
export interface Damage {
  readonly gain?: readonly [number, number, number];
  readonly power?: readonly [number, number, number];
  readonly veil?: readonly [number, number, number];
  /** One side of the photo, the left one unless `edge` says otherwise, lies in shade: this share of its light is left. */
  readonly shade?: number;
  /** Where the shade ends at the top and at the bottom, and how soft it is, all in widths. */
  readonly edge?: Readonly<{ side: 'left' | 'right'; top: number; bottom: number; soft: number }>;
  /** The thing inside this outline stands against the light: this share of its light is left. */
  readonly backlit?: Readonly<{ outline: readonly Point[]; share: number }>;
}
export type Kind = 'dark 1 stop' | 'dark 2 stops' | 'too bright' | 'yellow lamp' | 'blue shade' | 'green tubes' | 'foggy' | 'half in shade' | 'faded print' | 'backlit' | 'two faults' | 'tint' | 'tint and haze' | 'tint and dark' | 'still too bright' | 'nothing wrong';
export type Half = 'work' | 'count' | 'new' | 'auto' | 'auto work' | 'side' | 'tints';
export interface Case { readonly photo: string; readonly half: Half; readonly kind: Kind; readonly damage: Damage; readonly large: boolean; readonly say?: string; /** Said once the first answer was kept. */ readonly then?: string; readonly subject?: Subject; readonly face?: Box }

interface Subject { readonly name: string; readonly at: Point; readonly outline: readonly Point[] }
/** Outlines drawn by hand, in hundredths. */
const outline = (...hundredths: number[]): Point[] => Array.from({ length: hundredths.length / 2 }, (_, i) => [hundredths[i * 2]! / 100, hundredths[i * 2 + 1]! / 100]);
const SUBJECTS: Readonly<Record<string, Subject>> = {
  'portrait-curls': { name: 'her face', at: [0.6, 0.45], outline: outline(57, 13, 62, 11, 68, 14, 74, 19, 78, 26, 80, 36, 84, 46, 85, 58, 85, 68, 88, 75, 91, 87, 92, 110, 35, 110, 37, 86, 40, 72, 43, 69, 41, 62, 43, 54, 41, 47, 44, 40, 44, 32, 48, 22, 52, 16) },
  'woman-dark-skin': { name: 'her face', at: [0.45, 0.45], outline: outline(40, 10, 47, 6, 55, 6, 65, 8, 74, 12, 80, 18, 83, 26, 83, 35, 82, 43, 77, 48, 74, 52, 71, 53, 71, 58, 75, 60, 86, 67, 98, 73, 110, 80, 110, 110, 3, 110, 7, 88, 11, 80, 24, 72, 38, 66, 41, 62, 33, 57, 28, 48, 27, 39, 24, 33, 25, 25, 28, 18, 33, 12) },
  'clay-mug': { name: 'the mug', at: [0.45, 0.55], outline: outline(30, 28, 36, 26, 50, 25, 64, 26, 70, 29, 71, 35, 78, 35, 85, 40, 87, 48, 84, 55, 77, 61, 70, 66, 68, 74, 62, 78, 50, 79, 40, 78, 34, 75, 32, 66, 30, 40) },
  'mug-spoon': { name: 'the mug', at: [0.5, 0.55], outline: outline(36, 34, 42, 30, 50, 29, 58, 30, 63, 34, 64, 39, 70, 39, 74, 45, 73, 54, 68, 61, 63, 64, 61, 72, 54, 77, 46, 77, 40, 73, 38, 66, 37, 50) },
  'man-dark-skin': { name: 'his face', at: [0.5, 0.47], outline: outline(37, 10, 50, 8, 63, 10, 71, 15, 77, 24, 78, 34, 77, 44, 74, 50, 70, 60, 63, 69, 74, 71, 85, 75, 92, 83, 97, 95, 98, 110, -10, 110, -10, 72, 10, 67, 22, 63, 26, 58, 25, 50, 21, 45, 20, 36, 23, 33, 22, 24, 27, 15) },
  'freckles-fair-skin': { name: 'her face', at: [0.45, 0.52], outline: outline(33, 11, 42, 7, 55, 5, 68, 9, 77, 16, 84, 26, 86, 38, 87, 50, 91, 60, 92, 70, 88, 74, 100, 80, 110, 84, 110, 110, 3, 110, 9, 90, 18, 80, 30, 75, 40, 72, 42, 69, 34, 62, 26, 50, 22, 40, 16, 33, 18, 22, 25, 15) },
  'navy-backpack': { name: 'the backpack', at: [0.5, 0.6], outline: outline(48, 20, 50, 13, 54, 9, 58, 12, 58, 19, 63, 22, 66, 40, 68, 60, 69, 78, 66, 82, 63, 91, 57, 92, 46, 90, 33, 86, 32, 75, 31, 60, 32, 52, 34, 45, 34, 31, 39, 22) },
  'beach-dog': { name: 'the dog', at: [0.63, 0.48], outline: outline(46, 32, 52, 35, 57, 38, 62, 35, 64, 28, 70, 27, 77, 28, 77, 34, 74, 40, 73, 50, 74, 60, 73, 69, 69, 70, 66, 64, 64, 71, 59, 71, 56, 63, 54, 52, 52, 46, 48, 40) },
};
/** Skin a person looks at first. */
const FACES: Readonly<Record<string, Box>> = {
  'portrait-curls': [0.53, 0.28, 0.67, 0.56], 'portrait-day': [0.53, 0.28, 0.67, 0.56], 'woman-dark-skin': [0.33, 0.27, 0.62, 0.58],
  'man-dark-skin': [0.31, 0.22, 0.69, 0.58], 'freckles-fair-skin': [0.29, 0.24, 0.7, 0.62], 'seaside-1960s': [0.53, 0.26, 0.58, 0.36],
};

/** Both halves show other things: near twins (two mugs on one table, two lamps on one desk) stay in the same half. */
const DAMAGED: Readonly<Record<'work' | 'count', readonly string[]>> = {
  work: ['alpine-lake', 'bath-bottle', 'brunch', 'cat-bowl', 'cat-cushion', 'clay-mug', 'coral-shoe', 'green-sofa', 'cat-sneaker', 'desk-lamp', 'portrait-curls', 'mug-spoon', 'linen-lamp', 'ribbed-vase', 'woman-dark-skin'],
  count: ['beach-dog', 'box-sneakers', 'candle-fur', 'cat-basket', 'cat-candle', 'cat-lamp', 'cat-mug', 'city-rain', 'floor-backpack', 'freckles-fair-skin', 'knit-sneaker', 'man-dark-skin', 'navy-backpack', 'seaside-1960s', 'steel-bottle'],
};
const GOOD: Readonly<Record<'work' | 'count', readonly string[]>> = {
  work: ['cat-vase', 'desk-lamp2', 'green-mug', 'portrait-day', 'dark-headphones'],
  count: ['candle-amber', 'sneaker', 'watch-desk', 'cream-headphones', 'blue-candle'],
};

/** Every fault in two strengths, taken in turn. */
const FAULTS: Readonly<Record<Exclude<Kind, 'backlit' | 'two faults' | 'tint' | 'tint and haze' | 'tint and dark' | 'still too bright' | 'nothing wrong'>, readonly [Damage, Damage]>> = {
  'dark 1 stop': [{ gain: [0.5, 0.5, 0.5] }, { gain: [0.42, 0.42, 0.42] }],
  'yellow lamp': [{ gain: [1.3, 1, 0.5] }, { gain: [1.2, 1, 0.65] }],
  foggy: [{ gain: [0.5, 0.5, 0.5], veil: [0.2, 0.205, 0.215] }, { gain: [0.62, 0.62, 0.62], veil: [0.13, 0.132, 0.137] }],
  'dark 2 stops': [{ gain: [0.25, 0.25, 0.25] }, { gain: [0.3, 0.3, 0.3] }],
  'blue shade': [{ gain: [0.72, 0.98, 1.4] }, { gain: [0.82, 1, 1.25] }],
  'half in shade': [{ shade: 0.25 }, { shade: 0.35 }],
  'too bright': [{ gain: [2, 2, 2] }, { gain: [1.6, 1.6, 1.6] }],
  'green tubes': [{ gain: [0.82, 1.1, 0.76] }, { gain: [0.9, 1.08, 0.86] }],
  'faded print': [{ power: [0.55, 0.72, 0.68], gain: [0.9, 0.82, 0.62], veil: [0.04, 0.025, 0.02] }, { power: [0.68, 0.8, 0.8], gain: [0.93, 0.87, 0.72], veil: [0.03, 0.02, 0.015] }],
};

export function lightCases(): Case[] {
  const cases: Case[] = [];
  for (const half of ['work', 'count'] as const) {
    const turn = Object.keys(FAULTS) as (keyof typeof FAULTS)[];
    let next = half === 'work' ? 0 : 4;
    const used = new Map<string, number>();
    const add = (photo: string, kind: Kind, damage: Damage) => {
      const subject = SUBJECTS[photo], face = FACES[photo];
      cases.push({ photo, half, kind, damage, large: cases.length % 3 === 0, ...(kind === 'backlit' ? { subject } : {}), ...(face ? { face } : {}) });
    };
    for (const photo of DAMAGED[half]) {
      const subject = SUBJECTS[photo];
      if (subject) add(photo, 'backlit', { backlit: { outline: subject.outline, share: 0.25 } });
      for (let i = subject ? 1 : 0; i < 3; i += 1) {
        const kind = turn[next % turn.length]!, times = used.get(kind) ?? 0;
        next += 1; used.set(kind, times + 1);
        add(photo, kind, FAULTS[kind][times % 2 as 0 | 1]);
      }
    }
    for (const photo of GOOD[half]) add(photo, 'nothing wrong', {});
  }
  return cases;
}

/** A way a person takes: words to Ask (with a click on the thing if Ask wants one, or the named button of its answer), or a menu command. */
export type Road = Readonly<{ say: string; then?: string; press?: string }> | Readonly<{ command: string }>;
/** The first thing a person says to Ask about each fault. */
export const FIRST_ROAD: Readonly<Record<Kind, (one: Case) => Road>> = {
  'dark 1 stop': () => ({ say: 'it’s too dark' }),
  'dark 2 stops': () => ({ say: 'it’s too dark' }),
  'too bright': () => ({ say: 'it’s too bright' }),
  'yellow lamp': () => ({ say: 'it looks yellow' }),
  'blue shade': () => ({ say: 'it looks blue' }),
  'green tubes': () => ({ say: 'it looks green' }),
  foggy: () => ({ say: 'it looks washed out' }),
  'half in shade': () => ({ say: 'one side is too dark' }),
  'faded print': () => ({ say: 'bring back the color' }),
  backlit: (one) => ({ say: `${one.subject!.name} is too dark` }),
  'two faults': (one) => ({ say: one.say! }), tint: (one) => ({ say: one.say! }), 'tint and haze': (one) => ({ say: one.say! }), 'tint and dark': (one) => ({ say: one.say! }), 'still too bright': (one) => ({ say: one.say! }),
  'nothing wrong': () => ({ say: 'enhance' }),
};
