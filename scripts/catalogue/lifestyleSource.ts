import { METHOD_CLIPPED_CONTACT } from '@/lib/automation/generalImage/methodLocalFraming';
import type { BusySubjectSceneEvidence } from '@/lib/marketplace/busySceneCutout';

export const LIFESTYLE_SOURCE_HOLD = 'room-scene:lifestyle-source';
export const LIFESTYLE_SOURCE_TITLE = 'Lifestyle photos';
export const LIFESTYLE_SOURCE_ACTION = 'Not a product shot. Keep the original as a secondary or lifestyle image, or source a studio photo.';

/**
 * No person in it: the ground round the product is not plain (a table and a wall are enough), or it runs into the frame.
 * It shares the `room-scene:` family, so such a photo is still never sent for a paid outline, and only its words differ.
 */
export const GROUND_NOT_PLAIN_HOLD = 'room-scene:ground-not-plain';
/** The outline has a second piece, and it is too small to be called a second product. */
export const LOOSE_PIECE_HOLD = 'loose-piece';
/** Two products side by side measured 0.98; a pen's shadow and a shop's logo 0.020 to 0.028. */
const LOOSE_PIECE_SHARE = 0.15;
export type CatalogueHoldReason = typeof LIFESTYLE_SOURCE_HOLD | typeof GROUND_NOT_PLAIN_HOLD | typeof LOOSE_PIECE_HOLD;

export const isLoosePiece = (secondPieceShare: number | undefined): boolean => secondPieceShare !== undefined && secondPieceShare > 0 && secondPieceShare < LOOSE_PIECE_SHARE;

/** Only a person or an animal makes a held photo a lifestyle photo; a ground of two colors does not. */
export function sceneHoldReason(
  busyScene: BusySubjectSceneEvidence | null | undefined,
  hasPerson: boolean,
  measuredFrameContact: number | null,
): CatalogueHoldReason | undefined {
  if (busyScene?.studioBorder) return undefined;
  if (hasPerson) return LIFESTYLE_SOURCE_HOLD;
  return busyScene?.variedBackdrop === true
    || Math.max(measuredFrameContact ?? 0, busyScene?.contrastFrameContact ?? 0) > METHOD_CLIPPED_CONTACT ? GROUND_NOT_PLAIN_HOLD : undefined;
}

export function lifestyleSourceGroup(photos: readonly string[]) {
  return { reason: LIFESTYLE_SOURCE_HOLD, count: photos.length, photos, recommendedNextStep: LIFESTYLE_SOURCE_ACTION };
}
