import { savesGoStraightToDownloads } from '@/ui/canvas/hooks/projectSaveCopy';

export const RECENTS_SECTION_COPY = {
  emptyTitle: 'No recent files yet',
  emptyDescription: 'Files you open, save or export appear here.',
  startAction: 'Open a Photo',
  activityHeading: 'Recent activity',
  /** Read per use: on desktop, drop the browser file-picker explanation. */
  get activityDescription(): string | null {
    return savesGoStraightToDownloads()
      ? null
      : 'If a file needs to be chosen again, find it in the file picker.';
  },
  reopenAction: 'Reopen file',
  /** Read per use: the desktop app saves directly rather than through browser downloads. */
  get pickAgainAction(): string {
    return savesGoStraightToDownloads() ? 'Open' : 'Choose file again';
  },
  reopenLabel: (name: string) => `Reopen ${name}`,
  pickAgainLabel: (name: string) =>
    savesGoStraightToDownloads() ? `Open ${name}` : `Choose ${name} again`,
} as const;
