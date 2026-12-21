import { countNoun } from '@/lib/shell/copyFormat';

import type { ExportGapWhy } from './exportGap';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const twoDigits = (value: number) => value.toString().padStart(2, '0');

/**
 * Words for what an export leaves behind (on the export sheet) and for the list of what the last export sent out.
 * The states are named as the project screens name them, and nothing here says why a photo is in its state.
 */
export const EXPORT_RECORD_COPY = Object.freeze({
  show: 'Show',
  hide: 'Hide',

  notInExport: (count: number) => count === 1
    ? '1 photo is not in this export.'
    : `${countNoun(count, 'photo')} are not in this export.`,
  groups: {
    'need-you': 'Need you',
    'ready-not-kept': 'Ready, not kept',
    'no-look': 'No look',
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
  unconfirmed: 'The app could not confirm this export. These files were handed over before it lost track.',
  unhashed: (count: number) => `${countNoun(count, 'file')} could not be listed.`,
  /** The whole body of a finished export that handed over no file. */
  noFiles: 'No files were handed over in this export.',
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
