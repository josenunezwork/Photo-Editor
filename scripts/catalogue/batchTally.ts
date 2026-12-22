/** What one run did with each selected photo; every photo is in exactly one of done, retriedAndDone, failed, alreadyDone. */
export interface BatchTally {
  done: number;
  /** Finished photos (done or retried) that a person should look at before use. */
  needReview: number;
  retriedAndDone: string[];
  failed: { photo: string; reason: string }[];
  alreadyDone: number;
  /** Photos finished by an earlier run that still wait for a person to look at them. */
  alreadyDoneNeedReview: number;
}

export const emptyTally = (): BatchTally => ({ done: 0, needReview: 0, retriedAndDone: [], failed: [], alreadyDone: 0, alreadyDoneNeedReview: 0 });

export function tallyFinished(tally: BatchTally, photo: string, retries: number, needsReview: boolean): void {
  if (retries) tally.retriedAndDone.push(photo);
  else tally.done++;
  if (needsReview) tally.needReview++;
}

export function tallyAlreadyDone(tally: BatchTally, needsReview: boolean): void {
  tally.alreadyDone++;
  if (needsReview) tally.alreadyDoneNeedReview++;
}

const oneLine = (text: string): string => {
  const line = text.replace(/\s+/gu, ' ').trim();
  return line.length > 300 ? line.slice(0, 299) + '…' : line;
};

export function tallyFailed(tally: BatchTally, photo: string, reason: string | null): void {
  tally.failed.push({ photo: oneLine(photo), reason: oneLine(reason ?? '') || 'No output was made' });
}

export function tallyText(tally: BatchTally): string {
  const { done, needReview, retriedAndDone, failed, alreadyDone, alreadyDoneNeedReview } = tally;
  return [
    'This run:',
    `  Done: ${done}`,
    `  Retried and done: ${retriedAndDone.length}`,
    ...retriedAndDone.map(photo => '    ' + oneLine(photo)),
    `  Failed: ${failed.length}`,
    ...failed.map(({ photo, reason }) => `    ${photo}: ${reason}`),
    `  Already done, skipped: ${alreadyDone}`,
    ...(needReview ? [`  Of the photos done in this run, ${needReview} need${needReview === 1 ? 's' : ''} your review.`] : []),
    ...(alreadyDoneNeedReview ? [`  Of the photos already done, ${alreadyDoneNeedReview} still need${alreadyDoneNeedReview === 1 ? 's' : ''} your review.`] : []),
    ...(failed.length ? ['Run the same command again to retry the failed photos.'] : []),
  ].join('\n');
}
