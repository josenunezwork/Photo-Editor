/**
 * The 40 cases of `colorOld.ts`: 20 for work and 20 counted only at the end, on 19 completely distinct color photos
 * damaged into gray, brown, faded, scratched, and mixed old prints (`oldDamage.ts`). At least a third (16 of 40) run at
 * 24 megapixels (`long: 6000`). Photos are named, never kept in git.
 */
import type { HandNatural } from '@/lib/hand/contract';
import type { OldBox, OldKind } from './oldCases';

export type ColorOldHalf = 'work' | 'count';
export type ColorOldThingKind = 'skin' | 'hair' | 'dress' | 'sky' | 'plant' | 'wood' | 'wall' | 'cup' | 'animal';
export type ColorOldDamage = 'gray' | 'brown' | 'faded' | 'scratched' | 'deep-scratched' | 'mixed';

export interface ColorOldCase {
  readonly key: string;
  readonly half: ColorOldHalf;
  readonly photo: string;
  /** Key in `colorOldOutlines.json`. */
  readonly outline: string;
  readonly kind: ColorOldThingKind;
  /** Click point in normalized photo coordinates (0..1). */
  readonly at: readonly [number, number];
  /** How the original color photo is aged into an old print. */
  readonly damage: ColorOldDamage;
  /** Long edge in pixels when testing a 24 MP scan (`6000`), or null for native size. */
  readonly long: number | null;
  /** Region for `deep scratches` to cut across. */
  readonly through: OldBox;
  /** Deterministic seed for `oldDamage.ts`. */
  readonly seed: number;
}

/** Materials in `MATERIAL_CATALOG` whose swatches fit each kind of thing. */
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

/** Maps `ColorOldDamage` onto `oldDamage.ts`'s `OldKind` (`brown` adds a clean sepia print cast on top of gray). */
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
  // 1. portrait-curls (smiling woman: eyes + teeth + curly hair + shirt + terracotta wall)
  { photo: 'portrait-curls', outline: 'portrait-curls-skin', kind: 'skin', at: [0.58, 0.42], damage: 'faded', large: true, through: [0.53, 0.28, 0.67, 0.56] },
  { photo: 'portrait-curls', outline: 'portrait-curls-hair', kind: 'hair', at: [0.48, 0.34], damage: 'deep-scratched', through: [0.44, 0.20, 0.78, 0.65] },
  { photo: 'portrait-curls', outline: 'portrait-curls-dress', kind: 'dress', at: [0.56, 0.85], damage: 'gray' },
  { photo: 'portrait-curls', outline: 'portrait-curls-wall', kind: 'wall', at: [0.22, 0.35], damage: 'mixed', large: true, through: [0.15, 0.20, 0.85, 0.70] },
  // 2. skin/man-dark-skin (dark skin + eyes + short hair + navy sweater + foliage)
  { photo: 'skin/man-dark-skin', outline: 'man-dark-skin-skin', kind: 'skin', at: [0.50, 0.47], damage: 'mixed', large: true, through: [0.31, 0.22, 0.69, 0.58] },
  { photo: 'skin/man-dark-skin', outline: 'man-dark-skin-hair', kind: 'hair', at: [0.45, 0.13], damage: 'gray' },
  { photo: 'skin/man-dark-skin', outline: 'man-dark-skin-dress', kind: 'dress', at: [0.45, 0.86], damage: 'faded' },
  { photo: 'skin/man-dark-skin', outline: 'man-dark-skin-plant', kind: 'plant', at: [0.14, 0.28], damage: 'brown' },
  // 3. skin/freckles-fair-skin (fair skin + eyes + auburn hair)
  { photo: 'skin/freckles-fair-skin', outline: 'freckles-skin', kind: 'skin', at: [0.45, 0.50], damage: 'brown', large: true, through: [0.29, 0.24, 0.70, 0.62] },
  { photo: 'skin/freckles-fair-skin', outline: 'freckles-hair', kind: 'hair', at: [0.62, 0.19], damage: 'scratched' },
  // 4. blue-candle (deep slate blue studio wall)
  { photo: 'blue-candle', outline: 'blue-candle-wall', kind: 'wall', at: [0.18, 0.35], damage: 'deep-scratched', through: [0.12, 0.20, 0.85, 0.80] },
  // 5. alpine-lake (clear blue sky + pine forest)
  { photo: 'alpine-lake', outline: 'alpine-sky', kind: 'sky', at: [0.45, 0.14], damage: 'faded', large: true },
  { photo: 'alpine-lake', outline: 'alpine-plant', kind: 'plant', at: [0.91, 0.46], damage: 'scratched' },
  // 6. brunch (oak wood table + latte cup)
  { photo: 'brunch', outline: 'brunch-wood', kind: 'wood', at: [0.22, 0.50], damage: 'mixed', large: true },
  { photo: 'brunch', outline: 'brunch-cup', kind: 'cup', at: [0.86, 0.24], damage: 'gray' },
  // 7. mug-spoon (sage green coffee cup + wood table)
  { photo: 'mug-spoon', outline: 'mug-spoon-cup', kind: 'cup', at: [0.50, 0.55], damage: 'brown', large: true },
  { photo: 'mug-spoon', outline: 'mug-spoon-wood', kind: 'wood', at: [0.26, 0.64], damage: 'faded' },
  // 8. clay-mug (terracotta mug)
  { photo: 'clay-mug', outline: 'clay-mug-cup', kind: 'cup', at: [0.48, 0.55], damage: 'deep-scratched', through: [0.35, 0.35, 0.65, 0.72] },
  // 9. desk-lamp (brown wood desk + beige lit wall)
  { photo: 'desk-lamp', outline: 'desk-lamp-wood', kind: 'wood', at: [0.50, 0.86], damage: 'gray' },
  { photo: 'desk-lamp', outline: 'desk-lamp-wall', kind: 'wall', at: [0.72, 0.38], damage: 'faded', large: true },
];

const COUNT_SPECS: readonly Spec[] = [
  // 10. seaside-1960s (red polka-dot dress + full-body skin + bob hair + pale coastal sky)
  { photo: 'seaside-1960s', outline: 'seaside-dress', kind: 'dress', at: [0.55, 0.60], damage: 'mixed', large: true, through: [0.48, 0.36, 0.62, 0.72] },
  { photo: 'seaside-1960s', outline: 'seaside-skin', kind: 'skin', at: [0.545, 0.305], damage: 'faded' },
  { photo: 'seaside-1960s', outline: 'seaside-hair', kind: 'hair', at: [0.57, 0.255], damage: 'scratched' },
  { photo: 'seaside-1960s', outline: 'seaside-sky', kind: 'sky', at: [0.30, 0.14], damage: 'brown', large: true },
  // 11. skin/woman-dark-skin (dark skin + eyes + curly afro + rust blouse)
  { photo: 'skin/woman-dark-skin', outline: 'woman-dark-skin-skin', kind: 'skin', at: [0.46, 0.49], damage: 'gray', large: true, through: [0.33, 0.27, 0.62, 0.58] },
  { photo: 'skin/woman-dark-skin', outline: 'woman-dark-skin-hair', kind: 'hair', at: [0.56, 0.16], damage: 'faded' },
  { photo: 'skin/woman-dark-skin', outline: 'woman-dark-skin-dress', kind: 'dress', at: [0.55, 0.88], damage: 'deep-scratched', through: [0.25, 0.72, 0.78, 0.95] },
  // 12. beach-dog (golden retriever animal + warm coastal sky)
  { photo: 'beach-dog', outline: 'beach-dog-animal', kind: 'animal', at: [0.63, 0.47], damage: 'scratched', large: true, through: [0.45, 0.25, 0.75, 0.65] },
  { photo: 'beach-dog', outline: 'beach-dog-sky', kind: 'sky', at: [0.40, 0.14], damage: 'mixed' },
  // 13. green-sofa (potted fig plant + honey wood coffee table + room wall)
  { photo: 'green-sofa', outline: 'green-sofa-plant', kind: 'plant', at: [0.86, 0.45], damage: 'faded', large: true },
  { photo: 'green-sofa', outline: 'green-sofa-wood', kind: 'wood', at: [0.52, 0.77], damage: 'brown' },
  { photo: 'green-sofa', outline: 'green-sofa-wall', kind: 'wall', at: [0.28, 0.26], damage: 'scratched' },
  // 14. green-mug (olive mug + weathered wood table)
  { photo: 'green-mug', outline: 'green-mug-cup', kind: 'cup', at: [0.48, 0.56], damage: 'mixed', large: true },
  { photo: 'green-mug', outline: 'green-mug-wood', kind: 'wood', at: [0.76, 0.56], damage: 'deep-scratched', through: [0.55, 0.35, 0.90, 0.80] },
  // 15. cat-mug (speckled ceramic mug + dusty blue wall)
  { photo: 'cat-mug', outline: 'cat-mug-cup', kind: 'cup', at: [0.48, 0.55], damage: 'faded' },
  { photo: 'cat-mug', outline: 'cat-mug-wall', kind: 'wall', at: [0.15, 0.30], damage: 'gray', large: true },
  // 16. watch-desk (dark walnut wood desk)
  { photo: 'watch-desk', outline: 'watch-desk-wood', kind: 'wood', at: [0.18, 0.45], damage: 'brown' },
  // 17. cat-basket (oak wood floor)
  { photo: 'cat-basket', outline: 'cat-basket-wood', kind: 'wood', at: [0.20, 0.80], damage: 'gray', large: true },
  // 18 & 19. cat-lamp & coral-shoe (studio walls)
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
