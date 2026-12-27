/** What softened a photo, as the page reads it and the worker undoes it. Kept apart from both, so that neither loads the other. */

/** Out of focus: a disk. Moved while it was taken: a straight smear, its angle turning clockwise from the right. In pixels. */
export type PhotoBlur = Readonly<{ kind: 'disk'; radius: number } | { kind: 'smear'; length: number; degrees: number }>;

/** The worker's name for taking out grain and undoing a blur in one go (`mendPhoto` in `photoDeblur.ts`). Ask uses it. */
export const PHOTO_MEND_METHOD = 'mendPhoto';

/** `clean`: how much of the measured noise goes, 0 to 2. */
export function photoMendParams(clean: number, undo: Readonly<{ blur: PhotoBlur; amount: number }> | undefined): Readonly<Record<string, number>> {
  if (!undo) return { clean };
  const { blur, amount } = undo;
  return blur.kind === 'disk' ? { clean, radius: blur.radius, amount } : { clean, length: blur.length, degrees: blur.degrees, amount };
}

export function photoBlurOf({ radius, length, degrees }: Readonly<Record<string, boolean | number | string>>): PhotoBlur | null {
  if (typeof length === 'number') return { kind: 'smear', length, degrees: Number(degrees) };
  return typeof radius === 'number' ? { kind: 'disk', radius } : null;
}

/** Whole pixels a point was spread to each side. */
export const photoBlurReach = (blur: PhotoBlur): number => Math.ceil((blur.kind === 'disk' ? blur.radius : blur.length / 2) + 0.5);

/** Rows above and below a band that undoing the blur there depends on: from eight reaches on, nothing changes a pixel by a whole step. */
export const photoDeblurHalo = (blur: PhotoBlur): number => 8 * photoBlurReach(blur);
/** Both passes of `photoDenoise` with the widest window `mendPhoto` takes. */
const CLEAN_HALO = 2 * (4 + 7);
export const photoMendHalo = (params: Readonly<Record<string, boolean | number | string>>): number => {
  const blur = photoBlurOf(params);
  return (Number(params.clean) > 0 ? CLEAN_HALO : 0) + (blur ? photoDeblurHalo(blur) : 0);
};
