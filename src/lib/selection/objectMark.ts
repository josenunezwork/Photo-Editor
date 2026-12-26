import { enlargeMask, ensureFeatheredAreaMask } from './areaMaskFeather';
import { fitObjectEdgeToPhoto, type ObjectEdgePhoto } from './objectEdgeFit';

/**
 * The object finder's small answer as a mark the size of the photo. On a photo of 24 megapixels this is more than half a
 * second of arithmetic, so it runs in `areaMask.worker.ts`; the page does it only where no worker starts.
 */

/** Above this many document pixels the mask is feathered at work size before it is enlarged (as the quick pick does). */
const DIRECT_FEATHER_MAX_PIXELS = 4_000_000;
/** Below this overlap with the mark on the photo the outline read up close is another thing, and the mark stays. */
const SAME_MARK = 0.85;

/** The finder's answer on its own grid, 0 to 255 per pixel. */
export interface ObjectOutline { readonly alpha: Uint8Array; readonly width: number; readonly height: number }

export interface ObjectMarkJob {
  /** Hard: its pixels are in or out. */
  readonly outline: ObjectOutline;
  readonly docWidth: number;
  readonly docHeight: number;
  readonly featherRadiusPx: number;
  /** The photo at its own size, to fit the edge to; null leaves the edge evenly soft. */
  readonly photo: ObjectEdgePhoto | null;
}

export interface CloserMarkJob {
  /** The same thing's outline read again up close, soft where the photo's own edge is. */
  readonly outline: ObjectOutline;
  readonly docWidth: number;
  readonly docHeight: number;
  /** The mark on the photo now: document-sized, 0..1. */
  readonly mark: Float32Array;
}

/**
 * The mark: soft at the edge, and that edge fitted to the photo. The outline is coarse and its feather is centred on it,
 * so without the fit a recolour would leave the object's own outer band half in the old colour and stain the backdrop.
 */
export function objectMark({ docHeight, docWidth, featherRadiusPx, outline, photo }: ObjectMarkJob): Float32Array {
  const { alpha, height, width } = outline;
  const feather = (mask: Float32Array, w: number, h: number, radius: number) => ensureFeatheredAreaMask(mask, w, h, { featherRadiusPx: radius });
  const binary = Float32Array.from(alpha, (value) => (value >= 128 ? 1 : 0));
  const mask = docWidth * docHeight > DIRECT_FEATHER_MAX_PIXELS
    ? enlargeMask(feather(binary, width, height, Math.max(2, Math.round((featherRadiusPx * width) / docWidth))), width, height, docWidth, docHeight)
    : feather(enlargeMask(binary, width, height, docWidth, docHeight), docWidth, docHeight, featherRadiusPx);
  if (!photo) return mask;
  try {
    return fitObjectEdgeToPhoto(mask, photo, featherRadiusPx);
  } catch {
    return mask;
  }
}

/** The outline read up close as the mark, or null when it is not the thing that is marked. */
export function closerMark({ docHeight, docWidth, mark, outline }: CloserMarkJob): Float32Array | null {
  const closer = enlargeMask(Float32Array.from(outline.alpha, (value) => value / 255), outline.width, outline.height, docWidth, docHeight);
  let both = 0, either = 0;
  for (let i = 0; i < mark.length; i += 1) {
    const a = mark[i]! >= 0.5, b = closer[i]! >= 0.5;
    if (a && b) both += 1;
    if (a || b) either += 1;
  }
  return either > 0 && both / either >= SAME_MARK ? closer : null;
}
