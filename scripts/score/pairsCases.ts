/**
 * The cases of `pairs.ts`: which photo, by which known steps it is edited, how the after is cropped, and what in it is
 * another thing. The steps are drawn by a counter from fixed ranges, never picked by hand, so nobody can choose easy ones.
 */
import { createNewAdjustmentNode, defaultCurveMap, defaultLevelsMap } from '@/engine/ops/registry';
import type { AdjustmentOpType, AdjustmentParamValue } from '@/model/AdjustmentNode';

export type Half = 'work' | 'count' | 'pale' | 'fresh';
export interface TrueStep { readonly type: AdjustmentOpType; readonly params: Record<string, AdjustmentParamValue> }
export interface Case {
  readonly photo: string; readonly half: Half; readonly large: boolean;
  readonly steps: readonly TrueStep[];
  /** Shares cut off on each side, and degrees turned. */
  readonly crop: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number; readonly turn: number } | null;
  /** By its name in `pickOutlines.json`: the thing is taken away, or everything round it is replaced by a color or another photo. */
  readonly replaced: { readonly thing: string; readonly how: 'gone' | 'ground'; readonly by: string } | null;
}

/** Near twins stay in one half. */
const PHOTOS: Readonly<Record<'work' | 'count', readonly string[]>> = {
  work: ['alpine-lake', 'coral-shoe', 'watch-desk', 'portrait-curls', 'mug-spoon', 'cat-cushion', 'navy-backpack', 'candle-fur', 'desk-lamp', 'brunch',
    'cat-vase', 'cream-headphones', 'beach-dog', 'clay-mug', 'blue-candle', 'sneaker', 'desk-lamp3', 'cat-basket', 'bath-bottle', 'desk-lamp2'],
  count: ['seaside-1960s', 'green-sofa', 'cat-bowl', 'portrait-day', 'floor-backpack', 'city-rain', 'cat-lamp', 'ribbed-vase', 'candle-amber', 'cat-mug',
    'knit-sneaker', 'steel-bottle', 'green-mug', 'cat-sneaker', 'linen-lamp', 'box-sneakers', 'cat-candle', 'dark-headphones', 'new-sneaker', 'old-print'],
};
const REPLACED: Readonly<Record<string, Case['replaced']>> = {
  'mug-spoon': { thing: 'spoon', how: 'gone', by: '' }, 'watch-desk': { thing: 'cable', how: 'gone', by: '' },
  'coral-shoe': { thing: 'coral-shoe', how: 'ground', by: '#f4f4f2' }, 'cat-vase': { thing: 'cat-vase', how: 'ground', by: 'green-sofa' }, 'navy-backpack': { thing: 'navy-backpack', how: 'ground', by: '#c9d3cf' },
  'green-mug': { thing: 'green-spoon', how: 'gone', by: '' }, 'cat-bowl': { thing: 'cat-bowl', how: 'gone', by: '' },
  'knit-sneaker': { thing: 'knit-sneaker', how: 'ground', by: '#ffffff' }, 'cat-lamp': { thing: 'cat-lamp', how: 'ground', by: 'alpine-lake' }, 'steel-bottle': { thing: 'steel-bottle', how: 'ground', by: '#d8cfc4' },
};
/** Pale things on replaced light grounds, drawn with their own seed to test the white-on-white bend. */
const PALE: readonly (readonly [photo: string, thing: string, by: string])[] = [
  ['cream-headphones', 'cream-headphones', '#ffffff'],
  ['ribbed-vase', 'ribbed-vase', '#ffffff'],
  ['linen-lamp', 'linen-lamp', '#ffffff'],
  ['sneaker', 'sneaker', '#ffffff'],
  ['new-sneaker', 'new-sneaker', '#f6f6f4'],
  ['box-sneakers', 'box-sneakers', '#ffffff'],
  ['bath-bottle', 'bath-bottle', '#f8f8f8'],
  ['desk-lamp2', 'lamp2', '#eceae6'],
];
/** Fresh closed half drawn from the closed photos alone (keeping near twins out of `work`) with a new seed after `count` had been inspected. */
const FRESH_REPLACED: Readonly<Record<string, Case['replaced']>> = {
  'ribbed-vase': { thing: 'ribbed-vase', how: 'ground', by: '#ffffff' },
  'linen-lamp': { thing: 'linen-lamp', how: 'ground', by: '#f7f7f5' },
  'new-sneaker': { thing: 'new-sneaker', how: 'ground', by: '#ffffff' },
  'cat-lamp': { thing: 'cat-lamp', how: 'ground', by: 'green-sofa' },
  'steel-bottle': { thing: 'steel-bottle', how: 'ground', by: '#e4ddd4' },
  'green-mug': { thing: 'green-spoon', how: 'gone', by: '' },
  'green-sofa': { thing: 'sofa-vase', how: 'gone', by: '' },
};
/** By place in the half. */
const CROPPED = new Set([1, 6, 11, 16]);
const FRESH_CROPPED = new Set([3, 8, 13, 18]);

function counter(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Draw = (next: () => number) => Record<string, AdjustmentParamValue>;
const between = (next: () => number, low: number, high: number) => Math.round((low + next() * (high - low)) * 100) / 100;
const either = (next: () => number, low: number, high: number) => (next() < 0.5 ? -1 : 1) * between(next, low, high);
/** Every range runs from just visible to as strong as a person goes. */
const KINDS: readonly (readonly [AdjustmentOpType, /** how often */ number, Draw])[] = [
  ['exposure', 3, next => ({ exposure: either(next, 0.25, 1.1) })],
  ['color-temperature', 3, next => ({ temperature: either(next, 0.1, 0.45), tint: next() < 0.5 ? 0 : either(next, 0.05, 0.25) })],
  ['curves', 3, (next) => {
    const curves = defaultCurveMap(), deep = either(next, 0.03, 0.1), high = either(next, 0.03, 0.1), black = next() < 0.3 ? between(next, 0.03, 0.12) : 0;
    curves.value = [{ x: 0, y: black }, { x: 0.25, y: 0.25 + deep }, { x: 0.75, y: 0.75 + high }, { x: 1, y: 1 }];
    return { curves };
  }],
  ['vibrance', 3, next => ({ vibrance: either(next, 0.15, 0.6), saturation: next() < 0.4 ? 0 : next() < 0.12 ? -1 : either(next, 0.1, 0.4) })],
  ['hue-saturation', 3, (next) => {
    const hue = [0, 0, 0, 0, 0, 0, 0], saturation = [...hue], lightness = [...hue];
    for (let i = Math.ceil(next() * 3); i > 0; i -= 1) {
      const range = 1 + Math.floor(next() * 6);
      hue[range] = next() < 0.5 ? 0 : either(next, 0.06, 0.2); saturation[range] = either(next, 0.15, 0.5); lightness[range] = next() < 0.5 ? 0 : either(next, 0.05, 0.25);
    }
    return { hue, saturation, lightness };
  }],
  ['vignette', 3, next => ({ amount: -between(next, 0.2, 0.7), midpoint: between(next, 0.25, 0.6), feather: between(next, 0.4, 0.8) })],
  // Tools the search does not try by name, as another person or program would use them.
  ['brightness-contrast', 1, next => ({ brightness: either(next, 0.05, 0.25), contrast: either(next, 0.08, 0.3) })],
  ['levels', 1, (next) => {
    const levels = defaultLevelsMap();
    levels.value = { ...levels.value, lowInput: between(next, 0, 0.1), highInput: between(next, 0.84, 1), gamma: between(next, 0.75, 1.35) };
    return { levels };
  }],
  ['shadows-highlights', 1, next => ({ shadows: between(next, 0.1, 0.5), highlights: -between(next, 0, 0.4) })],
  ['split-toning', 1, next => ({ amount: between(next, 0.12, 0.4) })],
];

function drawSteps(next: () => number, count: number): TrueStep[] {
  const left = [...KINDS], drawn: { readonly order: number; readonly step: TrueStep }[] = [];
  while (drawn.length < count) {
    let at = next() * left.reduce((sum, [, often]) => sum + often, 0);
    const index = left.findIndex(([, often]) => (at -= often) < 0), [type, , draw] = left.splice(index, 1)[0]!;
    drawn.push({ order: KINDS.findIndex(([kind]) => kind === type), step: { type, params: { ...createNewAdjustmentNode(type).params, ...draw(next) } } });
  }
  // One in three is edited in another order than the app would.
  return (next() < 0.33 ? drawn : drawn.sort((a, b) => a.order - b.order)).map(({ step }) => step);
}

export const pairCases = (): Case[] => [
  ...(['work', 'count'] as const).flatMap((half, h) => PHOTOS[half].map((photo, index): Case => {
    const next = counter(2026 + h * 1000 + index * 17);
    const cut = () => between(next, 0, 0.06);
    return {
      photo, half, large: index % 3 === 0, steps: drawSteps(next, 1 + index % 5), replaced: REPLACED[photo] ?? null,
      crop: CROPPED.has(index) ? { left: cut(), top: cut(), right: cut(), bottom: cut(), turn: next() < 0.4 ? 0 : either(next, 0.5, 2.5) } : null,
    };
  })),
  ...PALE.map(([photo, thing, by], index): Case => {
    const next = counter(4026 + index * 17);
    const cut = () => between(next, 0, 0.06);
    return {
      photo, half: 'pale', large: index % 3 === 0, steps: drawSteps(next, 1 + index % 3),
      replaced: { thing, how: 'ground', by },
      crop: index === 2 || index === 6 ? { left: cut(), top: cut(), right: cut(), bottom: cut(), turn: next() < 0.4 ? 0 : either(next, 0.5, 2.5) } : null,
    };
  }),
  ...PHOTOS.count.map((photo, index): Case => {
    const next = counter(6026 + index * 29);
    const cut = () => between(next, 0, 0.06);
    return {
      photo, half: 'fresh', large: index % 3 === 1, steps: drawSteps(next, 1 + (index + 3) % 5),
      replaced: FRESH_REPLACED[photo] ?? null,
      crop: FRESH_CROPPED.has(index) ? { left: cut(), top: cut(), right: cut(), bottom: cut(), turn: next() < 0.4 ? 0 : either(next, 0.5, 2.5) } : null,
    };
  }),
];
