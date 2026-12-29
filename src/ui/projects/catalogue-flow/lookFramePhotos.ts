import { representativeProjectMethodSize, sameProjectMethodSize } from '@/ui/projects/project-methods-lazy/projectMethodSizing';

interface Size { readonly width: number; readonly height: number }

/** A size this share of the photos have is the set's own size, and the look takes it. */
const CLEAR_SHARE = 0.25;
/** Without one, this share may be smaller than the look's frame. */
const MAY_BE_SMALLER = 0.25;

/**
 * The photos a suggested look takes its frame from. Usually all of them. In a mixed set where no size is common, two
 * equal large photos among hundreds would set the frame, and every smaller photo would be held as too small; so there
 * the answer is one stand-in size: the usual shape, as large as three of four photos reach on their long side.
 */
export function lookFramePhotos(photos: readonly Size[]): readonly Size[] {
  const usual = representativeProjectMethodSize(photos);
  if (!usual || photos.length < 8) return photos;
  if (photos.filter(photo => sameProjectMethodSize(photo, usual)).length >= photos.length * CLEAR_SHARE) return photos;
  const longSides = photos.map(photo => Math.max(photo.width, photo.height)).sort((a, b) => a - b);
  const scale = Math.min(1, longSides[Math.floor(longSides.length * MAY_BE_SMALLER)]! / Math.max(usual.width, usual.height));
  return [{ width: Math.max(1, Math.round(usual.width * scale)), height: Math.max(1, Math.round(usual.height * scale)) }];
}
