import { countNoun, countText } from '@/lib/shell/copyFormat';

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
  return `${cullPhotoIdentity(title, identity)} Photo ${countText(position)} of ${countNoun(total, 'photo')}.`;
}

export type CullTally = {
  readonly picks: number;
  readonly rejects: number;
  readonly unflagged: number;
};

/** Counts the pick/reject flags of the photos in this cull. */
export function cullTally(flags: Iterable<CullIdentity['flag']>): CullTally {
  let picks = 0;
  let rejects = 0;
  let unflagged = 0;
  for (const flag of flags) {
    if (flag === 'pick') picks += 1;
    else if (flag === 'reject') rejects += 1;
    else unflagged += 1;
  }
  return { picks, rejects, unflagged };
}

/**
 * Heading of the end-of-cull band. "Sorted" only when no photo is left
 * unflagged; otherwise a neutral end marker and the tally carries the counts.
 */
export function cullCompleteHeading(total: number, tally: CullTally): string {
  if (tally.unflagged > 0) return `End of ${countNoun(total, 'photo')}`;
  return total === 1 ? '1 photo sorted' : `All ${countNoun(total, 'photo')} sorted`;
}

/** Reads the end band out: its heading, then its counts. */
export function cullCompleteStatus(total: number, tally: CullTally): string {
  return `${cullCompleteHeading(total, tally)}. ${cullTallySummary(tally)}.`;
}

/** `'3 picks · 1 reject · 2 unflagged'`, leaving out parts that are zero. */
export function cullTallySummary(tally: CullTally): string {
  const parts: string[] = [];
  if (tally.picks > 0) parts.push(countNoun(tally.picks, 'pick'));
  if (tally.rejects > 0) parts.push(countNoun(tally.rejects, 'reject'));
  if (tally.unflagged > 0) parts.push(`${tally.unflagged.toString()} unflagged`);
  return parts.join(' · ');
}

export const CULL_DONE_LABEL = 'Done';
/** Shown at the end of Cull: the filmstrip and ← are the way back, so the band carries no button for it. */
export const CULL_COMPLETE_BACK_HINT = '← goes back to the last photo';
/** Stays in Cull, at the first photo passed by without a flag. */
export const CULL_GO_TO_UNFLAGGED_LABEL = 'Go to Unflagged';
/** Both leave Cull; the tally sentence beside them carries the counts. */
export const CULL_SHOW_REJECTS_LABEL = 'Show Rejects in Grid';
export const CULL_SHOW_PICKS_LABEL = 'Show Picks in Grid';
export const CULL_SAVING_INLINE_LABEL = 'Saving…';

export function cullUndoStatus(
  field: 'rating' | 'flag',
  undoneValue: number | 'pick' | 'reject' | null,
  title: string,
): string {
  if (field === 'rating') {
    return undoneValue === null
      ? `Undid clearing the rating on “${title}”.`
      : `Undid the ${(undoneValue as number).toString()}-star rating on “${title}”.`;
  }
  if (undoneValue === 'pick') return `Undid the pick on “${title}”.`;
  if (undoneValue === 'reject') return `Undid the reject on “${title}”.`;
  return `Undid clearing the flag on “${title}”.`;
}

/** Shift+→ found nothing to go to. */
export const CULL_NONE_UNFLAGGED_STATUS = 'Every photo is flagged.';

/** Shown under the photo when Cull reopens where it was left. */
export function cullResumedNote(position: number): string {
  return `Picked up at photo ${position.toString()} · Home goes to the first`;
}

export function cullUndoFailed(title: string): string {
  return `Could not undo the last mark on “${title}”. Its mark is unchanged; mark it again to change it.`;
}

export const CULL_LOCK_ZOOM = 'Keep 100%';
export const CULL_LOCK_ZOOM_HINT = 'Stay at 100% when you move to another photo (L)';
export const CULL_INFO = 'Photo Info';
export const CULL_INFO_HINT = 'Photo Info (I)';
export const CULL_COMPARE = 'Compare';
export const CULL_COMPARE_HINT = 'Compare two photos (C)';
/** The left photo stays put; the arrows change the one on the right. */
export const CULL_COMPARE_REFERENCE = 'Pinned';
export const CULL_COMPARE_CHALLENGER = 'Comparing';
export const CULL_COMPARE_PIN = 'Pin This One';
export const CULL_COMPARE_PIN_HINT = 'Swap the two photos (S)';
export const CULL_COMPARE_PREVIOUS = 'Previous photo on the right';
export const CULL_COMPARE_NEXT = 'Next photo on the right';
export const CULL_RATE_GROUP = 'Rate this photo';
export const CULL_FLAG_GROUP = 'Flag this photo';
export const CULL_PREVIOUS_PHOTO = 'Previous photo';
export const CULL_NEXT_PHOTO = 'Next photo';
export const CULL_CLOSE_BLOCKED = 'Retry the save or choose Continue Without Saving first';

export function cullFocusPhoto(side: 'reference' | 'challenger', title: string): string {
  return `Choose the ${side === 'reference' ? 'pinned photo' : 'photo on the right'}, “${title}”`;
}

/**
 * The header counter: "3 of 12 · 2 picks · 1 reject", with the project's size after the position when Cull was opened
 * on a smaller set (a filter was on). The marks are the running result; unflagged photos are counted at the end only.
 */
export function cullCounterLabel(position: number, count: number, projectCount: number, tally?: CullTally): string {
  if (count === 0) return '';
  const parts = [`${countText(position)} of ${countText(count)}`];
  if (count < projectCount) parts.push(`${countText(projectCount)} in project`);
  const marked = tally ? cullTallySummary({ ...tally, unflagged: 0 }) : '';
  if (marked) parts.push(marked);
  return parts.join(' · ');
}

export type CullShow = 'all' | 'unflagged' | 'pick' | 'reject' | 'unrated';

export const CULL_SHOW_LABEL = 'Photos to go through';
export const CULL_SHOW_HINT = 'Choose which photos to go through (F)';
/** The same words as the grid's own flag and rating filters. */
export const CULL_SHOW_OPTIONS: ReadonlyArray<{ readonly value: CullShow; readonly label: string }> = [
  { value: 'all', label: 'All Photos' },
  { value: 'unflagged', label: 'Unflagged' },
  { value: 'pick', label: 'Picks' },
  { value: 'reject', label: 'Rejects' },
  { value: 'unrated', label: 'Unrated' },
];

export function cullShows(show: CullShow, { flag, rating }: CullIdentity): boolean {
  if (show === 'all') return true;
  if (show === 'unrated') return rating === null;
  return show === 'unflagged' ? flag === null : flag === show;
}
