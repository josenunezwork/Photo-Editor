import type { HandNatural } from '@/lib/hand/contract';
import type { OldBox, OldKind } from './oldCases';

export type ColorOldHalf = 'work' | 'count';
export type ColorOldThingKind = 'skin' | 'hair' | 'dress' | 'sky' | 'plant' | 'wood' | 'wall' | 'cup' | 'animal';
export type ColorOldDamage = 'gray' | 'brown' | 'faded' | 'scratched' | 'deep-scratched' | 'mixed';

export interface ColorOldCase {
  readonly key: string;
  readonly half: ColorOldHalf;
  readonly photo: string;
  readonly outline: string;
  readonly kind: ColorOldThingKind;
  readonly at: readonly [number, number];
  readonly damage: ColorOldDamage;
  readonly long: number | null;
  readonly through: OldBox;
  readonly seed: number;
}

export const ALLOWED_MATERIALS: Readonly<Record<ColorOldThingKind, readonly HandNatural[]>> = {
  skin: ['skin'],
  hair: ['hair'],
  dress: ['wool', 'denim'],
  sky: ['sky'],
  plant: ['leaves', 'grass'],
  wood: ['wood'],
  wall: ['wall'],
  cup: ['brick', 'wall', 'wool', 'stone', 'paper', 'wood', 'metal', 'water'],
  animal: ['hair', 'wood', 'wool'],
};

export const OLD_KIND_FOR: Readonly<Record<ColorOldDamage, OldKind>> = {
  gray: 'nothing wrong',
  brown: 'nothing wrong',
  faded: 'faded',
  scratched: 'fine scratches',
  'deep-scratched': 'deep scratches',
  mixed: 'mixed',
};

const LARGE = 6000;

interface Spec {
  readonly photo: string;
  readonly outline: string;
  readonly kind: ColorOldThingKind;
  readonly at: readonly [number, number];
  readonly damage: ColorOldDamage;
  readonly large?: boolean;
  readonly through?: OldBox;
}

const WORK_SPECS: readonly Spec[] = [
  { photo: 'portrait-curls', outline: 'portrait-curls-skin', kind: 'skin', at: [0.58, 0.42], damage: 'faded', large: true, through: [0.53, 0.28, 0.67, 0.56] },
  { photo: 'portrait-curls', outline: 'portrait-curls-hair', kind: 'hair', at: [0.48, 0.34], damage: 'deep-scratched', through: [0.44, 0.20, 0.78, 0.65] },
  { photo: 'portrait-curls', outline: 'portrait-curls-dress', kind: 'dress', at: [0.56, 0.85], damage: 'gray' },
  { photo: 'portrait-curls', outline: 'portrait-curls-wall', kind: 'wall', at: [0.22, 0.35], damage: 'mixed', large: true, through: [0.15, 0.20, 0.85, 0.70] },
  { photo: 'skin/man-dark-skin', outline: 'man-dark-skin-skin', kind: 'skin', at: [0.50, 0.47], damage: 'mixed', large: true, through: [0.31, 0.22, 0.69, 0.58] },
  { photo: 'skin/man-dark-skin', outline: 'man-dark-skin-hair', kind: 'hair', at: [0.45, 0.13], damage: 'gray' },
  { photo: 'skin/man-dark-skin', outline: 'man-dark-skin-dress', kind: 'dress', at: [0.45, 0.86], damage: 'faded' },
  { photo: 'skin/man-dark-skin', outline: 'man-dark-skin-plant', kind: 'plant', at: [0.14, 0.28], damage: 'brown' },
  { photo: 'skin/freckles-fair-skin', outline: 'freckles-skin', kind: 'skin', at: [0.45, 0.50], damage: 'brown', large: true, through: [0.29, 0.24, 0.70, 0.62] },
  { photo: 'skin/freckles-fair-skin', outline: 'freckles-hair', kind: 'hair', at: [0.62, 0.19], damage: 'scratched' },
  { photo: 'blue-candle', outline: 'blue-candle-wall', kind: 'wall', at: [0.18, 0.35], damage: 'deep-scratched', through: [0.12, 0.20, 0.85, 0.80] },
  { photo: 'alpine-lake', outline: 'alpine-sky', kind: 'sky', at: [0.45, 0.14], damage: 'faded', large: true },
  { photo: 'alpine-lake', outline: 'alpine-plant', kind: 'plant', at: [0.91, 0.46], damage: 'scratched' },
  { photo: 'brunch', outline: 'brunch-wood', kind: 'wood', at: [0.22, 0.50], damage: 'mixed', large: true },
  { photo: 'brunch', outline: 'brunch-cup', kind: 'cup', at: [0.86, 0.24], damage: 'gray' },
  { photo: 'mug-spoon', outline: 'mug-spoon-cup', kind: 'cup', at: [0.50, 0.55], damage: 'brown', large: true },
  { photo: 'mug-spoon', outline: 'mug-spoon-wood', kind: 'wood', at: [0.26, 0.64], damage: 'faded' },
  { photo: 'clay-mug', outline: 'clay-mug-cup', kind: 'cup', at: [0.48, 0.55], damage: 'deep-scratched', through: [0.35, 0.35, 0.65, 0.72] },
  { photo: 'desk-lamp', outline: 'desk-lamp-wood', kind: 'wood', at: [0.50, 0.86], damage: 'gray' },
  { photo: 'desk-lamp', outline: 'desk-lamp-wall', kind: 'wall', at: [0.72, 0.38], damage: 'faded', large: true },
];

const COUNT_SPECS: readonly Spec[] = [
  { photo: 'seaside-1960s', outline: 'seaside-dress', kind: 'dress', at: [0.55, 0.60], damage: 'mixed', large: true, through: [0.48, 0.36, 0.62, 0.72] },
  { photo: 'seaside-1960s', outline: 'seaside-skin', kind: 'skin', at: [0.545, 0.305], damage: 'faded' },
  { photo: 'seaside-1960s', outline: 'seaside-hair', kind: 'hair', at: [0.57, 0.255], damage: 'scratched' },
  { photo: 'seaside-1960s', outline: 'seaside-sky', kind: 'sky', at: [0.30, 0.14], damage: 'brown', large: true },
  { photo: 'skin/woman-dark-skin', outline: 'woman-dark-skin-skin', kind: 'skin', at: [0.46, 0.49], damage: 'gray', large: true, through: [0.33, 0.27, 0.62, 0.58] },
  { photo: 'skin/woman-dark-skin', outline: 'woman-dark-skin-hair', kind: 'hair', at: [0.56, 0.16], damage: 'faded' },
  { photo: 'skin/woman-dark-skin', outline: 'woman-dark-skin-dress', kind: 'dress', at: [0.55, 0.88], damage: 'deep-scratched', through: [0.25, 0.72, 0.78, 0.95] },
  { photo: 'beach-dog', outline: 'beach-dog-animal', kind: 'animal', at: [0.63, 0.47], damage: 'scratched', large: true, through: [0.45, 0.25, 0.75, 0.65] },
  { photo: 'beach-dog', outline: 'beach-dog-sky', kind: 'sky', at: [0.40, 0.14], damage: 'mixed' },
  { photo: 'green-sofa', outline: 'green-sofa-plant', kind: 'plant', at: [0.86, 0.45], damage: 'faded', large: true },
  { photo: 'green-sofa', outline: 'green-sofa-wood', kind: 'wood', at: [0.52, 0.77], damage: 'brown' },
  { photo: 'green-sofa', outline: 'green-sofa-wall', kind: 'wall', at: [0.28, 0.26], damage: 'scratched' },
  { photo: 'green-mug', outline: 'green-mug-cup', kind: 'cup', at: [0.48, 0.56], damage: 'mixed', large: true },
  { photo: 'green-mug', outline: 'green-mug-wood', kind: 'wood', at: [0.76, 0.56], damage: 'deep-scratched', through: [0.55, 0.35, 0.90, 0.80] },
  { photo: 'cat-mug', outline: 'cat-mug-cup', kind: 'cup', at: [0.48, 0.55], damage: 'faded' },
  { photo: 'cat-mug', outline: 'cat-mug-wall', kind: 'wall', at: [0.15, 0.30], damage: 'gray', large: true },
  { photo: 'watch-desk', outline: 'watch-desk-wood', kind: 'wood', at: [0.18, 0.45], damage: 'brown' },
  { photo: 'cat-basket', outline: 'cat-basket-wood', kind: 'wood', at: [0.20, 0.80], damage: 'gray', large: true },
  { photo: 'cat-lamp', outline: 'cat-lamp-wall', kind: 'wall', at: [0.20, 0.35], damage: 'mixed' },
  { photo: 'coral-shoe', outline: 'coral-shoe-wall', kind: 'wall', at: [0.20, 0.30], damage: 'brown' },
];

const MIDDLE: OldBox = [0.30, 0.25, 0.70, 0.75];

export function colorOldCases(): ColorOldCase[] {
  const out: ColorOldCase[] = [];
  for (const [half, specs] of [['work', WORK_SPECS], ['count', COUNT_SPECS]] as const) {
    for (const spec of specs) {
      const idx = out.length;
      out.push({
        key: `${String(idx).padStart(2, '0')}-${spec.outline}-${spec.damage}`,
        half,
        photo: spec.photo,
        outline: spec.outline,
        kind: spec.kind,
        at: spec.at,
        damage: spec.damage,
        long: spec.large ? LARGE : null,
        through: spec.through ?? MIDDLE,
        seed: 211 + idx * 7919,
      });
    }
  }
  return out;
}
