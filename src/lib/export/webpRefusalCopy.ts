import { MAX_WEBP_DIMENSION } from './resolution';

/** Workers that write WebP hold these sentences of `EXPORT_DELIVERY_COPY` alone, never all the words of the export window. */
export const WEBP_REFUSAL_COPY = {
  webpTooLarge: `WebP can be at most ${MAX_WEBP_DIMENSION.toLocaleString('en-US')} px on each side. Choose a smaller size, or save as PNG or JPEG.`,
  webpNotLoaded: 'Saving as WebP needs a one-time download in this browser, and it did not arrive. Check your connection and try again, or save as PNG or JPEG.',
  webpFailed: 'This browser could not save the photo as WebP. Save as PNG or JPEG instead.',
} as const;
