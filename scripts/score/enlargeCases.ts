/**
 * The 20 film photos for `scripts/score/enlarge.ts`: 10 for tuning (`work`) and 10 sealed (`sealed`).
 * Near-twin scenes stay in the same half. Half of each set is also saved at JPEG quality 80 after shrinking.
 */

export type EnlargeHalf = 'work' | 'sealed';
export type EnlargeScale = 2 | 3 | 4;
export type EnlargeMethod = 'detail' | 'smooth' | 'hard' | 'export' | 'ask';

export interface EnlargePhoto {
  readonly photo: string;
  readonly half: EnlargeHalf;
  readonly jpeg80: boolean;
}

export interface EnlargeCase extends EnlargePhoto {
  readonly scale: EnlargeScale;
}

/** 10 tuning photos (5 lossless, 5 JPEG 80): sky, portraits/skin, repeating knit/ribs/linen, sharp edges, products. */
const WORK_PHOTOS: readonly Readonly<{ photo: string; jpeg80: boolean }>[] = [
  { photo: 'alpine-lake', jpeg80: false },
  { photo: 'bath-bottle', jpeg80: true },
  { photo: 'brunch', jpeg80: false },
  { photo: 'coral-shoe', jpeg80: true },
  { photo: 'desk-lamp', jpeg80: false },
  { photo: 'green-sofa', jpeg80: true },
  { photo: 'linen-lamp', jpeg80: false },
  { photo: 'portrait-curls', jpeg80: true },
  { photo: 'ribbed-vase', jpeg80: false },
  { photo: 'skin/woman-dark-skin', jpeg80: true },
];

/** 10 sealed photos (5 lossless, 5 JPEG 80): never tuned on, only measured for baseline and final check. */
const SEALED_PHOTOS: readonly Readonly<{ photo: string; jpeg80: boolean }>[] = [
  { photo: 'beach-dog', jpeg80: false },
  { photo: 'box-sneakers', jpeg80: true },
  { photo: 'city-rain', jpeg80: false },
  { photo: 'knit-sneaker', jpeg80: true },
  { photo: 'navy-backpack', jpeg80: false },
  { photo: 'seaside-1960s', jpeg80: true },
  { photo: 'skin/freckles-fair-skin', jpeg80: false },
  { photo: 'skin/man-dark-skin', jpeg80: true },
  { photo: 'steel-bottle', jpeg80: false },
  { photo: 'watch-desk', jpeg80: true },
];

export const ENLARGE_SCALES: readonly EnlargeScale[] = [2, 3, 4];
export const ENLARGE_METHODS: readonly EnlargeMethod[] = ['smooth', 'hard', 'export', 'detail', 'ask'];

export function enlargePhotos(): EnlargePhoto[] {
  return [
    ...WORK_PHOTOS.map((entry) => ({ ...entry, half: 'work' as const })),
    ...SEALED_PHOTOS.map((entry) => ({ ...entry, half: 'sealed' as const })),
  ];
}

export function enlargeCases(): EnlargeCase[] {
  const cases: EnlargeCase[] = [];
  for (const entry of enlargePhotos()) {
    for (const scale of ENLARGE_SCALES) {
      cases.push({ ...entry, scale });
    }
  }
  return cases;
}
