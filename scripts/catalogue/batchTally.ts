import { reasonCodeOf, type RunReasonCode } from '@/lib/run/contract';
import type { RunProgress } from '../run/live';

export interface BatchTally {
  done: number;
  needReview: number;
  held?: number;
  retriedAndDone: string[];
  failed: { photo: string; reason: string }[];
  alreadyDone: number;
  alreadyDoneNeedReview: number;
  alreadyDoneHeld?: number;
}
export type NeedsPerson = boolean | 'held';

export const emptyTally = (): BatchTally => ({ done: 0, needReview: 0, retriedAndDone: [], failed: [], alreadyDone: 0, alreadyDoneNeedReview: 0 });
export const emptyTallyWithHeld = (): BatchTally => ({ ...emptyTally(), held: 0, alreadyDoneHeld: 0 });

export function tallyFinished(tally: BatchTally, photo: string, retries: number, needs: NeedsPerson): void {
  if (retries) tally.retriedAndDone.push(photo);
  else tally.done++;
  if (needs === 'held') tally.held = (tally.held ?? 0) + 1;
  else if (needs) tally.needReview++;
}

export function tallyAlreadyDone(tally: BatchTally, needs: NeedsPerson): void {
  tally.alreadyDone++;
  if (needs === 'held') tally.alreadyDoneHeld = (tally.alreadyDoneHeld ?? 0) + 1;
  else if (needs) tally.alreadyDoneNeedReview++;
}

const oneLine = (text: string): string => {
  const line = text.replace(/\s+/gu, ' ').trim();
  return line.length > 300 ? line.slice(0, 299) + '…' : line;
};

export function tallyFailed(tally: BatchTally, photo: string, reason: string | null): void {
  tally.failed.push({ photo: oneLine(photo), reason: oneLine(reason ?? '') || 'No output was made' });
}

const REPEAT_IS_NO_HELP: ReadonlySet<RunReasonCode | null> = new Set<RunReasonCode>(['file-unreadable', 'file-not-supported', 'file-too-large', 'file-unsafe',
  'color-unknown', 'tool-part-missing', 'recipe-invalid', 'outcome-unknown']);
export const repeatMayHelp = (reason: string): boolean => !REPEAT_IS_NO_HELP.has(reasonCodeOf(reason.replace(/^(?:Error: )+/u, '')));

export function tallyText(tally: BatchTally, rest?: Pick<RunProgress, 'doneEarlier' | 'left'>): string {
  const { done, needReview, held = 0, retriedAndDone, failed, alreadyDone, alreadyDoneNeedReview, alreadyDoneHeld = 0 } = tally;
  const retry = failed.filter(({ reason }) => repeatMayHelp(reason)).length;
  const are = (count: number) => `${count} ${count === 1 ? 'is' : 'are'}`;
  return [
    'This run:',
    `  Done: ${done}`,
    `  Retried and done: ${retriedAndDone.length}`,
    ...retriedAndDone.map(photo => '    ' + oneLine(photo)),
    `  Failed: ${failed.length}`,
    ...failed.map(({ photo, reason }) => `    ${photo}: ${reason}`),
    `  Already done, skipped: ${alreadyDone}`,
    ...(rest?.doneEarlier ? [`  Done by an earlier run, not checked in this one: ${rest.doneEarlier}`] : []),
    ...(rest?.left ? [`  Left for the next run: ${rest.left}`] : []),
    ...(needReview ? [`  Of the photos done in this run, ${needReview} need${needReview === 1 ? 's' : ''} your review.`] : []),
    ...(held ? [`  Of the photos done in this run, ${are(held)} held: do not use ${held === 1 ? 'it' : 'them'}.`] : []),
    ...(alreadyDoneNeedReview ? [`  Of the photos already done, ${alreadyDoneNeedReview} still need${alreadyDoneNeedReview === 1 ? 's' : ''} your review.`] : []),
    ...(alreadyDoneHeld ? [`  Of the photos already done, ${are(alreadyDoneHeld)} held.`] : []),
    ...(retry ? [`Run the same command again to retry ${retry === failed.length ? 'the' : `${retry} of the`} failed photos.`] : []),
    ...(retry < failed.length ? [`Running it again does not help ${retry ? 'the others' : 'the failed photos'}: see what each one says above.`] : []),
  ].join('\n');
}
