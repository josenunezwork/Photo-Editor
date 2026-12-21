import { savesGoStraightToDownloads } from '@/ui/canvas/hooks/projectSaveCopy';

export const RECENTS_SECTION_COPY = {
  emptyTitle: 'No recent files yet',
  emptyDescription: 'Photos and projects you open, save or export appear here.',
  startAction: 'Choose Photos…',
  activityHeading: 'Recent Files',
  /** Read per use: on desktop, drop the browser file-picker explanation. */
  get activityDescription(): string | null {
    return savesGoStraightToDownloads()
      ? null
      : 'Cards marked “Choose again to open” ask you to pick the file once more.';
  },
  reopenAction: 'Reopen file',
  /** Appended to a card's meta line when its file must be picked again; the card itself does that on click. */
  pickAgainMeta: ' · Choose again to open',
  /** Read per use: the desktop app saves directly rather than through browser downloads. */
  get pickAgainAction(): string {
    return savesGoStraightToDownloads() ? 'Open' : 'Choose File Again…';
  },
  reopenLabel: (name: string) => `Reopen ${name}`,
  pickAgainLabel: (name: string) =>
    savesGoStraightToDownloads() ? `Open ${name}` : `Choose ${name} again`,
} as const;
