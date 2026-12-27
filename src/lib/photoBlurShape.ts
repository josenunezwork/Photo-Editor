/** What softened a photo, as the page reads it and the worker undoes it. Kept apart from both, so that neither loads the other. */

/** Out of focus: a disk. Moved while it was taken: a straight smear, its angle turning clockwise from the right. In pixels. */
export type PhotoBlur = Readonly<{ kind: 'disk'; radius: number } | { kind: 'smear'; length: number; degrees: number }>;

/** The worker's name for undoing it (`photoDeblur.ts`). Ask's sharpening asks for it. */
export const PHOTO_DEBLUR_METHOD = 'undoPhotoBlur';

export function photoDeblurParams(blur: PhotoBlur, amount: number): Readonly<Record<string, number>> {
  return blur.kind === 'disk' ? { radius: blur.radius, amount } : { length: blur.length, degrees: blur.degrees, amount };
}

export function photoBlurOf({ radius, length, degrees }: Readonly<Record<string, boolean | number | string>>): PhotoBlur {
  return typeof length === 'number' ? { kind: 'smear', length, degrees: Number(degrees) } : { kind: 'disk', radius: Number(radius) };
}

/** Whole pixels a point was spread to each side. */
export const photoBlurReach = (blur: PhotoBlur): number => Math.ceil((blur.kind === 'disk' ? blur.radius : blur.length / 2) + 0.5);

/** Rows above and below a band that undoing the blur there depends on: from eight reaches on, nothing changes a pixel by a whole step. */
export const photoDeblurHalo = (blur: PhotoBlur): number => 8 * photoBlurReach(blur);
