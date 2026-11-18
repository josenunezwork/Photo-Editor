import { countNoun } from '@/lib/shell/copyFormat';

type CullIdentity = {
  readonly flag: 'pick' | 'reject' | null;
  readonly rating: number | null;
};

function cullRatingLabel(rating: number | null): string {
  return rating === null ? 'Unrated' : `Rated ${countNoun(rating, 'star')}`;
}

function cullFlagLabel(flag: CullIdentity['flag']): string {
  if (flag === 'pick') {
    return 'Flagged as pick';
  }
  if (flag === 'reject') {
    return 'Flagged as reject';
  }
  return 'No flag';
}

/** Accessible identity shared by the current-photo status and filmstrip items. */
export function cullPhotoIdentity(title: string, identity: CullIdentity): string {
  return `“${title}”. ${cullRatingLabel(identity.rating)}. ${cullFlagLabel(identity.flag)}.`;
}

/** Announces a committed navigation once its destination is rendered. */
export function cullCurrentPhotoStatus(
  title: string,
  position: number,
  total: number,
  identity: CullIdentity,
): string {
  return `${cullPhotoIdentity(title, identity)} Photo ${position.toString()} of ${countNoun(total, 'photo')}.`;
}

export function cullCompleteStatus(title: string): string {
  return `Culling complete. “${title}” is the final photo.`;
}

export const CULL_COMPLETE_HEADING = 'Culling complete';
export const CULL_COMPLETE_BODY = 'You reached the final photo. Review it again before making another change.';
export const CULL_REENTER_LABEL = 'Review final photo';

export const CULL_COMPACT_KEY_LEGEND = '← → navigate · Space next · 1–5 rate & next · P pick & next · X reject & next · Z zoom · Esc close';
export const CULL_KEY_LEGEND = `${CULL_COMPACT_KEY_LEGEND} · C compare · L lock zoom`;
export const CULL_LOCK_ZOOM = 'Lock zoom';
export const CULL_LOCK_ZOOM_HINT = 'Keep the 100% view while browsing (L)';
export const CULL_COMPARE = 'Compare';
export const CULL_COMPARE_HINT = 'Compare two photos (C)';
export const CULL_COMPARE_KEY_LEGEND = '← → browse candidates · 1–5 rate · P pick · X reject · Z zoom · C exit compare · L lock zoom · Esc close';
export const CULL_COMPARE_REFERENCE = 'Reference';
export const CULL_COMPARE_CHALLENGER = 'Candidate';
export const CULL_COMPARE_PIN = 'Pin as reference';
export const CULL_COMPARE_PREVIOUS = 'Previous candidate';
export const CULL_COMPARE_NEXT = 'Next candidate';

export function cullFocusPhoto(sideLabel: string, title: string): string {
  return `Focus ${sideLabel.toLowerCase()} “${title}”`;
}
