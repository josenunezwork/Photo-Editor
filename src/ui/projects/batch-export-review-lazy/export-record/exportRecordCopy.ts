import { countNoun } from '@/lib/shell/copyFormat';
import { exactTimeTitle } from '@/lib/shell/timeFormat';

import type { ExportGapWhy } from './exportGap';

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

  /** The exact date and time, or nothing for a time that cannot be read, so the title stands alone. */
  when: (at: number) => exactTimeTitle(at) ?? '',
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
