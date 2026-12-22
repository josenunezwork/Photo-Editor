import { savesGoStraightToDownloads } from '@/ui/canvas/hooks/projectSaveCopy';

export const RECENTS_SECTION_COPY = {
  emptyTitle: 'No recent files yet',
  emptyDescription: 'Photos and projects you open, save or export appear here.',
  startAction: 'Choose Photos…',
  /** Photos opened from a project are not listed here, so the empty page leads back to where they are. */
  projectsAction: 'Go to Projects',
  activityHeading: 'Files',
  /** Start's short row of the newest files, and its way to the whole list. */
  startHeading: 'Recent',
  showAll: 'Show All',
  showAllLabel: 'Show All Recent Files',
  /** Start's row when there are projects and no recent files. */
  startProjectsHeading: 'Recent projects',
  showAllProjectsLabel: 'Show All Projects',
  openProjectLabel: (name: string) => `Open ${name}`,
  /** Under a card whose file must be chosen again; the card itself does that on click. */
  pickAgainNote: 'Choose again to open',
  reopenLabel: (name: string) => `Reopen ${name}`,
  /** Read per use: the desktop app saves directly rather than through browser downloads. */
  pickAgainLabel: (name: string) =>
    savesGoStraightToDownloads() ? `Open ${name}` : `Choose ${name} again`,
} as const;
