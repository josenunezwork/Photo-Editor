import { countNoun, countText } from '@/lib/shell/copyFormat';
import { exactTimeTitle } from '@/lib/shell/timeFormat';

import { EXPORT_GAP_ORDER, type ExportGapPhoto, type ExportGapWhy } from './exportGap';

/**
 * Words for what an export leaves behind (on the export sheet) and for the list of what the last export sent out.
 * The states are named as the project screens name them, and nothing here says why a photo is in its state.
 */
export const EXPORT_RECORD_COPY = Object.freeze({
  show: 'Show',
  hide: 'Hide',

  /**
   * The export in one line, before it starts and on its receipt: how many go out (and as what, when `split` tells
   * originals from results), how many stay behind and why.
   */
  exportSummary: (count: number, leftOut: string | null, split?: string | null) =>
    `${countNoun(count, 'photo')}${split ? `: ${split}` : ''} · ${leftOut ?? 'every photo in this project'}`,
  leftOut: (count: number, reasons: string) => `${countText(count)} left out${reasons ? `: ${reasons}` : ''}`,
  leftOutReasons: {
    'need-you': count => count === 1 ? 'still needs you' : 'still need you',
    'ready-not-kept': () => 'ready but not kept',
    'no-look': () => 'no look',
    'left-out': () => 'by your choice',
    rejected: () => 'rejected',
    'on-another-device': () => 'on another device',
    unchanged: () => 'unchanged since the last export',
    'not-chosen': () => 'not chosen',
  } satisfies Record<ExportGapWhy, (count: number) => string>,
  groups: {
    'need-you': 'Need you',
    'ready-not-kept': 'Ready, not kept',
    'no-look': 'No look',
    'left-out': 'Left out by you',
    rejected: 'Rejected',
    'on-another-device': 'On another device',
    unchanged: 'Unchanged since the last export',
    'not-chosen': 'Not chosen',
  } satisfies Record<ExportGapWhy, string>,
  groupHeading: (group: string, count: number) => `${group} · ${count.toString()}`,
  unfinished: (count: number) => count === 1
    ? '1 photo in this export is not finished. It goes out as it is now.'
    : `${countNoun(count, 'photo')} in this export are not finished. They go out as they are now.`,
  /** The newer look may have made a result nobody kept, or held the photo for a check: the words are true of both. */
  earlierLook: (count: number) => count === 1
    ? '1 photo still has its earlier look. The newer one waits for you in Looks… ▸ Review Results.'
    : `${countNoun(count, 'photo')} still have their earlier look. The newer one waits for you in Looks… ▸ Review Results.`,
  leaveOut: (count: number) => count === 1 ? 'Leave It Out' : `Leave Those ${count.toString()} Out`,

  /** The exact date and time, or nothing for a time that cannot be read, so the title stands alone. */
  when: (at: number) => exactTimeTitle(at) ?? '',
  title: (when: string) => when ? `Last export · ${when}` : 'Last export',
  destinations: { downloads: 'Downloads', folder: 'Folder', zip: 'ZIP' },
  summary: (files: number, destination: string) => `${countNoun(files, 'file')} · ${destination}`,
  stopped: (writtenPhotos: number, askedPhotos: number) => `Stopped after ${countText(writtenPhotos)} of ${countNoun(askedPhotos, 'photo')}.`,
  unconfirmed: 'The app could not confirm this export. These files were sent before it lost track.',
  unhashed: (count: number) => `${countNoun(count, 'file')} could not be listed.`,
  /** The whole body of a finished export that sent no file. */
  noFiles: 'No files were sent in this export.',
  find: 'Find',
  noMatch: 'No file or photo name matches.',
  listLabel: 'Files in the last export',
  columns: { file: 'File', photo: 'Photo' },
  gone: 'No longer in the project',
  /** In place of a file name the record kept only as a digest. */
  nameNotKept: '(name not kept)',
  more: (count: number) => `and ${count.toString()} more`,
  notInIt: (count: number) => count === 1 ? '1 photo was not in it.' : `${countNoun(count, 'photo')} were not in it.`,
  deviceOnly: 'This list is kept on this device only.',
  close: 'Close',
});

/** "4 left out: still need you", or "6 left out: 4 still need you, 2 rejected"; null when nothing is left out. */
export function exportLeftOutText(photos: readonly ExportGapPhoto[]): string | null {
  if (photos.length === 0) return null;
  const groups = EXPORT_GAP_ORDER.map(why => ({ why, count: photos.filter(photo => photo.why === why).length }))
    .filter(({ count }) => count > 0);
  // Photos the person simply did not pick need no reason of their own.
  const reasons = groups.length > 1
    ? groups.map(({ why, count }) => `${count.toString()} ${EXPORT_RECORD_COPY.leftOutReasons[why](count)}`).join(', ')
    : groups[0]!.why === 'not-chosen' ? '' : EXPORT_RECORD_COPY.leftOutReasons[groups[0]!.why](photos.length);
  return EXPORT_RECORD_COPY.leftOut(photos.length, reasons);
}
