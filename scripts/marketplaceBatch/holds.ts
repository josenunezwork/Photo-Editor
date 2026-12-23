// The plain answer marketplace:batch gives for each photo, and the two cases it holds: a photo it could not cut out
// (which used to come back whole, as a picture in a white border) and a cutout that damaged the product.
import type { MarketplaceReportImage, SegmentationRoute } from '@/lib/marketplace';

import type { DamageRaster, PhotoDamage, PhotoVerdict } from '../catalogue/photoDamage';

/** Joins the resume key, so a resumed run does not reuse a photo made before it was checked. */
export const HOLD_CHECK_REVISION = 'marketplace-holds-v2';

export interface PhotoHold { readonly reason: string; readonly damage: readonly (PhotoDamage & { readonly profileId: string })[] }
export type AnsweredImage = MarketplaceReportImage & { readonly verdict?: PhotoVerdict; readonly reason?: string | null; readonly note?: string; readonly damage?: PhotoHold['damage'] };

/** A picture with this much of its border off white, or two whole sides, shows as a frame on a white canvas. */
const FRAME_LIMITS = { borderShare: 0.5, wholeSides: 2 };

/** The product was not separated and the photo's own backdrop is not white: placing it would frame the whole picture. */
export function wouldFramePhoto(route: SegmentationRoute, { width, height, rgba }: DamageRaster): boolean {
  if (route !== 'source-retained') return false;
  const band = Math.max(1, Math.round(Math.min(width, height) * 0.01));
  let border = 0, tinted = 0;
  const side = [0, 0, 0, 0], colored = [0, 0, 0, 0];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const at = y < band ? 0 : y >= height - band ? 1 : x < band ? 2 : x >= width - band ? 3 : -1;
    if (at < 0) { x = width - band - 1; continue; }
    const p = (y * width + x) * 4, off = 255 - Math.min(rgba[p]!, rgba[p + 1]!, rgba[p + 2]!);
    border++; side[at]!++;
    if (off > 4) tinted++;
    if (off > 12) colored[at]!++;
  }
  return tinted / border >= FRAME_LIMITS.borderShare
    || colored.filter((count, at) => count > side[at]! / 2).length >= FRAME_LIMITS.wholeSides;
}

/**
 * The checker's rules decide between pass and look; only an error, a missing picture or a hold keeps the photo back. A small
 * photo made larger, within what the checker warns about, is what the caller asked for with that canvas: it is noted, and does
 * not by itself send a clean cutout to a person. `--no-upscale` keeps its size.
 */
export function answerPhoto(image: MarketplaceReportImage, hold: PhotoHold | undefined): { verdict: PhotoVerdict; reason: string | null; note?: string; damage?: PhotoHold['damage'] } {
  if (image.error !== null) return { verdict: 'held', reason: image.error };
  if (hold) return { verdict: 'held', reason: hold.reason, ...(hold.damage.length ? { damage: hold.damage } : {}) };
  if (!image.outputs.length) return { verdict: 'held', reason: 'No picture was made' };
  const open = image.outputs.flatMap(output => output.verdict.rules.filter(rule => rule.verdict !== 'pass'));
  const enlarged = open.filter(rule => rule.rule === 'enlargement');
  const note = enlarged.length ? { note: 'Made ' + Math.max(...enlarged.map(rule => rule.value ?? 1)).toFixed(1) + ' times larger to fill the canvas' } : {};
  const rules = [...new Set(open.filter(rule => rule.rule !== 'enlargement' || rule.verdict !== 'warn').map(rule => rule.rule))];
  return rules.length ? { verdict: 'look', reason: 'Not passed: ' + rules.join(', ') + (image.segmentation?.reason ? '. Cutout: ' + image.segmentation.reason : ''), ...note } : { verdict: 'pass', reason: null, ...note };
}
