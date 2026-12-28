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
  /** Who draws the scratches, hairs and dust: 1 as in the first rounds, 2 curved, broken, soft and dark ones too. */
  readonly hand: 1 | 2;
}

const FACE: Readonly<Record<string, OldBox>> = {
  'portrait-curls': [0.53, 0.28, 0.67, 0.56], 'skin/woman-dark-skin': [0.33, 0.27, 0.62, 0.58], 'skin/man-dark-skin': [0.31, 0.22, 0.69, 0.58],
  'skin/freckles-fair-skin': [0.29, 0.24, 0.7, 0.62], 'seaside-1960s': [0.5, 0.24, 0.6, 0.6], 'alpine-lake': [0.28, 0.4, 0.75, 0.62], 'beach-dog': [0.45, 0.2, 0.75, 0.5],
};
const MIDDLE: OldBox = [0.35, 0.3, 0.65, 0.7];
const LARGE = 6000;

interface Round { readonly half: OldHalf; readonly damaged: Readonly<Partial<Record<OldKind, string>>>; readonly good: string }

/**
 * Kind, then the photos: `+` is a scan of 24 megapixels, `*` a black and white print. Of the good ones, with hair, fur, weave,
 * reflections, a plant, railings, spokes, a cable and a net, nothing is damage. `~` is damage drawn by the second hand. A round is
 * counted until its pictures were looked at. No kind of damage meets a photo twice, but a photo may come back with another kind.
 */
const ROUNDS: readonly Round[] = [{
  half: 'work', good: 'portrait-curls+ city-rain candle-fur cat-basket* green-sofa/caption', damaged: {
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
}, {
  half: 'work', good: 'seaside-1960s+ watch-desk skin/freckles-fair-skin* desk-lamp3 beach-dog/wire', damaged: {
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
}, {
  half: 'work', good: 'skin/woman-dark-skin+ alpine-lake green-mug* brunch bath-bottle/wire', damaged: {
    'fine scratches': 'skin/freckles-fair-skin+ candle-amber* cat-sneaker ribbed-vase city-rain+',
    'deep scratches': 'skin/woman-dark-skin brunch+ cat-sneaker*+ ribbed-vase mug-spoon',
    fold: 'beach-dog* alpine-lake desk-lamp3+ cat-sneaker candle-amber',
    'water stain': 'portrait-day+ skin/freckles-fair-skin green-mug* watch-desk',
    faded: 'portrait-day* alpine-lake+ cat-cushion brunch',
    torn: 'portrait-day+ city-rain ribbed-vase*',
    'album page': 'seaside-1960s* portrait-day+ cat-sneaker',
    grain: 'beach-dog+ cream-headphones*',
    mixed: 'portrait-day+ brunch*+ green-sofa cat-vase*',
  },
}, {
  half: 'count', good: '', damaged: {
    'fine scratches': 'cat-basket+ cat-candle cat-lamp* coral-shoe dark-headphones floor-backpack+ linen-lamp watch-desk*',
    'deep scratches': 'portrait-day+ candle-fur cat-bowl* cat-vase green-mug+ watch-desk knit-sneaker* navy-backpack',
    mixed: 'city-rain+ cat-sneaker cat-bowl* sneaker steel-bottle+ candle-amber* desk-lamp3 mug-spoon',
  },
}, {
  half: 'count', good: 'portrait-day+ blue-candle knit-sneaker* cat-lamp cream-headphones/wire', damaged: {
    'fine scratches': 'portrait-day+ green-sofa* knit-sneaker blue-candle~ desk-lamp2+~',
    'deep scratches': 'city-rain cat-cushion+ clay-mug* cat-basket~ linen-lamp+~',
    fold: 'portrait-day* green-mug cat-basket+ floor-backpack new-sneaker',
    'water stain': 'skin/man-dark-skin+ city-rain cat-candle* linen-lamp',
    faded: 'cat-basket* city-rain+ floor-backpack knit-sneaker',
    torn: 'beach-dog+ green-sofa clay-mug*',
    'album page': 'skin/man-dark-skin* city-rain+ new-sneaker',
    grain: 'alpine-lake+ blue-candle*~',
    mixed: 'cat-lamp+ dark-headphones* linen-lamp~ navy-backpack*~',
  },
}, {
  half: 'count', good: '', damaged: {
    'deep scratches': 'cat-candle+ blue-candle dark-headphones* floor-backpack cat-mug~ desk-lamp3+~',
    'fine scratches': 'candle-fur+ cat-bowl green-mug* mug-spoon cat-vase~ desk-lamp+~',
    fold: 'brunch+ cat-cushion green-sofa* cat-lamp linen-lamp watch-desk*+',
    mixed: 'cat-cushion+ floor-backpack knit-sneaker* watch-desk blue-candle~ ribbed-vase*~',
  },
}];

export function oldCases(): OldCase[] {
  const cases: OldCase[] = [];
  for (const { half, damaged, good } of ROUNDS) for (const [kind, photos] of [...Object.entries(damaged), ['nothing wrong', good]] as [OldKind, string][]) for (const word of photos.split(' ').filter(Boolean)) {
    const own = /\/(caption|wire)/u.exec(word)?.[1] as 'caption' | 'wire' | undefined, photo = word.replace(/\/(?:caption|wire)|[+*~]/gu, ''), index = cases.length;
    cases.push({
      key: `${String(index).padStart(2, '0')}-${kind.replace(' ', '-')}-${photo.split('/').at(-1)!}`, half, photo, kind,
      long: word.includes('+') ? LARGE : null, mono: word.includes('*'), hand: word.includes('~') ? 2 : 1, own: own ?? null, through: FACE[photo] ?? MIDDLE, seed: 101 + index * 7919,
    });
  }
  return cases;
}
