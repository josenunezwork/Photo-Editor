import { METHOD_CLIPPED_CONTACT } from '@/lib/automation/generalImage/methodLocalFraming';
import type { BusySubjectSceneEvidence } from '@/lib/marketplace/busySceneCutout';

export const LIFESTYLE_SOURCE_HOLD = 'room-scene:lifestyle-source';
export const LIFESTYLE_SOURCE_TITLE = 'Lifestyle photos';
export const LIFESTYLE_SOURCE_ACTION = 'Not a product shot. Keep the original as a secondary or lifestyle image, or source a studio photo.';

export function hasLifestyleSceneEvidence(
  busyScene: BusySubjectSceneEvidence | null | undefined,
  hasPerson: boolean,
  measuredFrameContact: number | null,
): boolean {
  if (busyScene?.studioBorder) return false;
  return hasPerson || busyScene?.variedBackdrop === true
    || Math.max(measuredFrameContact ?? 0, busyScene?.contrastFrameContact ?? 0) > METHOD_CLIPPED_CONTACT;
}

export function lifestyleSourceGroup(photos: readonly string[]) {
  return { reason: LIFESTYLE_SOURCE_HOLD, count: photos.length, photos, recommendedNextStep: LIFESTYLE_SOURCE_ACTION };
}
