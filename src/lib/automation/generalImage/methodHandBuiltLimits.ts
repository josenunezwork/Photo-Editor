import { MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES } from '@/lib/library/projectSnapshotLimits';
import type { Size } from '@/lib/marketplace/types';

export const HAND_BUILT_MIN_MARGIN = 0.05;
export const HAND_BUILT_MAX_MARGIN = 0.45;
export const HAND_BUILT_MAX_EDGE = 16384; // The method recipe protocol caps each edge independently.

/** Minimum number of held-out photos (and minimum distinct non-look-alike held-out photos) required for a proof. */
export const CAPABILITY_MIN_HELD_OUT_PHOTOS = 3;

/** Edge size (px) of the deterministic grayscale thumbnail used for near-duplicate screening and family clustering. */
export const CAPABILITY_NEAR_DUPLICATE_THUMB_EDGE = 96;

/** Grayscale Pearson correlation cutoff (`>= 0.90` on 96 x 96 thumbnails) marking a held-out photo as a look-alike. */
export const CAPABILITY_NEAR_DUPLICATE_CORRELATION = 0.90;

export function validHandBuiltEdge(edge: number): boolean {
  return Number.isSafeInteger(edge) && edge >= 1 && edge <= HAND_BUILT_MAX_EDGE;
}

export function handBuiltSizeIssue({ width, height }: Size): 'edge' | 'area' | null {
  if (!validHandBuiltEdge(width) || !validHandBuiltEdge(height)) return 'edge';
  // The RGBA background and composite alone need eight bytes per output pixel.
  return width * height * 8 >= MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES ? 'area' : null;
}

export function validHandBuiltBackground(background: string): boolean {
  return /^#[a-f0-9]{6}$/i.test(background);
}
