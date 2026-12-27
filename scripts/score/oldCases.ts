/**
 * The cases of `old.ts`: which good photo gets which damage of an old print. The answer is known beforehand, because the
 * damage is put on by program (`oldDamage.ts`). Photos are named, never kept in git.
 */
export type OldKind = 'fine scratches' | 'deep scratches' | 'fold' | 'water stain' | 'faded' | 'torn' | 'album page' | 'grain' | 'mixed' | 'nothing wrong';
export type OldHalf = 'work' | 'count';
/** Left, top, right, bottom as shares of the photo. */
export type OldBox = readonly [number, number, number, number];
export interface OldCase {
  readonly key: string;
  readonly half: OldHalf;
  readonly photo: string;
  readonly kind: OldKind;
  /** Long edge in pixels, for a scan at 24 megapixels. */
  readonly long: number | null;
  /** A black and white print. */
  readonly mono: boolean;
  /** Thin light things that belong to the photo: a caption in white ink, a wire across the picture. */
  readonly own: 'caption' | 'wire' | null;
  /** Where a deep scratch goes through: a face, a hand, the horizon. */
  readonly through: OldBox;
  readonly seed: number;
}

const FACE: Readonly<Record<string, OldBox>> = {
  'portrait-curls': [0.53, 0.28, 0.67, 0.56], 'skin/woman-dark-skin': [0.33, 0.27, 0.62, 0.58], 'skin/man-dark-skin': [0.31, 0.22, 0.69, 0.58],
  'skin/freckles-fair-skin': [0.29, 0.24, 0.7, 0.62], 'seaside-1960s': [0.5, 0.24, 0.6, 0.6], 'alpine-lake': [0.28, 0.4, 0.75, 0.62], 'beach-dog': [0.45, 0.2, 0.75, 0.5],
};
const MIDDLE: OldBox = [0.35, 0.3, 0.65, 0.7];
const LARGE = 6000;

/** Kind, then the photos: `+` is a scan of 24 megapixels, `*` a black and white print. Both halves show other photos. */
const PLAN: Readonly<Record<OldHalf, Readonly<Partial<Record<OldKind, string>>>>> = {
  work: {
    'fine scratches': 'portrait-curls+ skin/man-dark-skin* alpine-lake cat-cushion brunch+',
    'deep scratches': 'portrait-curls* skin/man-dark-skin+ alpine-lake+ green-sofa desk-lamp',
    fold: 'skin/man-dark-skin portrait-curls+ city-rain* bath-bottle mug-spoon',
    'water stain': 'alpine-lake* portrait-curls cat-basket+ floor-backpack',
    faded: 'skin/man-dark-skin green-sofa+ portrait-curls* mug-spoon',
    torn: 'alpine-lake candle-fur+ skin/man-dark-skin*',
    'album page': 'portrait-curls alpine-lake*+ green-sofa',
    grain: 'skin/man-dark-skin* city-rain+',
    mixed: 'portrait-curls*+ alpine-lake skin/man-dark-skin+ cat-basket*',
  },
  count: {
    'fine scratches': 'skin/woman-dark-skin+ seaside-1960s* beach-dog navy-backpack box-sneakers+',
    'deep scratches': 'skin/freckles-fair-skin seaside-1960s+ beach-dog*+ cat-lamp coral-shoe',
    fold: 'skin/woman-dark-skin* seaside-1960s skin/freckles-fair-skin+ steel-bottle sneaker',
    'water stain': 'beach-dog+ skin/woman-dark-skin seaside-1960s* cat-mug',
    faded: 'skin/freckles-fair-skin* seaside-1960s+ beach-dog skin/woman-dark-skin',
    torn: 'seaside-1960s+ skin/freckles-fair-skin cat-bowl*',
    'album page': 'skin/woman-dark-skin* beach-dog+ coral-shoe',
    grain: 'skin/freckles-fair-skin+ sneaker*',
    mixed: 'seaside-1960s+ skin/woman-dark-skin*+ beach-dog skin/freckles-fair-skin*',
  },
};
/** Hair, fur, weave, reflections, a plant; railings, spokes, a cable, a net: nothing here is damage. */
const GOOD: Readonly<Record<OldHalf, string>> = {
  work: 'portrait-curls+ city-rain candle-fur cat-basket* green-sofa/caption',
  count: 'seaside-1960s+ watch-desk skin/freckles-fair-skin* desk-lamp3 beach-dog/wire',
};

export function oldCases(): OldCase[] {
  const cases: OldCase[] = [];
  for (const half of ['work', 'count'] as const) for (const [kind, photos] of [...Object.entries(PLAN[half]), ['nothing wrong', GOOD[half]]] as [OldKind, string][]) for (const word of photos.split(' ')) {
    const own = /\/(caption|wire)/u.exec(word)?.[1] as 'caption' | 'wire' | undefined, photo = word.replace(/\/(?:caption|wire)|[+*]/gu, ''), index = cases.length;
    cases.push({
      key: `${String(index).padStart(2, '0')}-${kind.replace(' ', '-')}-${photo.split('/').at(-1)!}`, half, photo, kind,
      long: word.includes('+') ? LARGE : null, mono: word.includes('*'), own: own ?? null, through: FACE[photo] ?? MIDDLE, seed: 101 + index * 7919,
    });
  }
  return cases;
}
