import { countNoun } from '@/lib/shell/copyFormat';

import { EXPORT_GAP_ORDER, type ExportGapPhoto, type ExportGapWhy } from './exportGap';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const twoDigits = (value: number) => value.toString().padStart(2, '0');

/**
 * Words for what an export leaves behind (on the export sheet) and for the list of what the last export sent out.
 * The states are named as the project screens name them, and nothing here says why a photo is in its state.
 */
export const EXPORT_RECORD_COPY = Object.freeze({
  show: 'Show',
  hide: 'Hide',

  /** The export in one line, before it starts and on its receipt: how many go out, how many stay behind and why. */
  exportSummary: (count: number, leftOut: string | null) =>
    `${countNoun(count, 'photo')} · ${leftOut ?? 'every photo in this project'}`,
  leftOut: (count: number, reasons: string) => `${count.toString()} left out${reasons ? `: ${reasons}` : ''}`,
  leftOutReasons: {
    'need-you': count => count === 1 ? 'still needs you' : 'still need you',
    'ready-not-kept': () => 'ready but not kept',
    'no-look': () => 'no look',
    rejected: () => 'rejected',
    'on-another-device': () => 'on another device',
    unchanged: () => 'unchanged since the last export',
    'not-chosen': () => 'not chosen',
  } satisfies Record<ExportGapWhy, (count: number) => string>,
  groups: {
    'need-you': 'Need you',
    'ready-not-kept': 'Ready, not kept',
    'no-look': 'No look',
    rejected: 'Rejected',
    'on-another-device': 'On another device',
    unchanged: 'Unchanged since the last export',
    'not-chosen': 'Not chosen',
  } satisfies Record<ExportGapWhy, string>,
  groupHeading: (group: string, count: number) => `${group} · ${count.toString()}`,
  unfinished: (count: number) => count === 1
    ? '1 photo in this export is not finished. It goes out as it is now.'
    : `${countNoun(count, 'photo')} in this export are not finished. They go out as they are now.`,
  /** The sheet's own primary button while the unfinished line is drawn. */
  exportAnyway: 'Export Anyway',
  leaveOut: (count: number) => count === 1 ? 'Leave It Out' : `Leave Those ${count.toString()} Out`,

  /** "17 Dec, 14:05" in the device's own time; the year is added once it is not this year. */
  when: (at: number, now: number = Date.now()) => {
    const date = new Date(at);
    if (Number.isNaN(date.getTime())) return '';
    const year = date.getFullYear() === new Date(now).getFullYear() ? '' : ` ${date.getFullYear().toString()}`;
    return `${date.getDate().toString()} ${MONTHS[date.getMonth()]!}${year}, ${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;
  },
  title: (when: string) => when ? `Last export · ${when}` : 'Last export',
  destinations: { downloads: 'Downloads', folder: 'Folder', zip: 'ZIP' },
  summary: (files: number, destination: string) => `${countNoun(files, 'file')} · ${destination}`,
  stopped: (writtenPhotos: number, askedPhotos: number) => `Stopped after ${writtenPhotos.toString()} of ${countNoun(askedPhotos, 'photo')}.`,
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
  done: 'Done',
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
