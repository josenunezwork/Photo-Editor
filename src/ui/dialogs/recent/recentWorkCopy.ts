import { savesGoStraightToDownloads } from '@/ui/canvas/hooks/projectSaveCopy';

export const RECENT_WORK_COPY = {
  emptyTitle: 'Nothing here yet',
  emptyDescription: 'What you work on appears here, newest first. Drop a photo anywhere to begin.',
  startAction: 'Choose Photos…',
  projectsAction: 'Go to Projects',
  activityHeading: 'Last worked on',
  /** Start's short row of the newest files, and its way to the whole list. */
  startHeading: 'Recent',
  showAll: 'Show All',
  showAllLabel: 'Show All Recent Files',
  /** Start's row when there are projects and no recent files. */
  startProjectsHeading: 'Recent projects',
  showAllProjectsLabel: 'Show All Projects',
  openProjectLabel: (name: string) => `Open ${name}`,
  openLabel: (name: string) => `Open ${name}`,
  /** What a row's own button says at its end. */
  open: 'Open',
  restore: 'Restore',
  reopen: 'Reopen',
  pickAgain: 'Choose…',
  /** The hub's search gives the state under a piece of work a line of its own. */
  originalOf: (name: string) => `The original of ${name}`,
  savedVersionOf: (name: string) => `The saved version of ${name}`,
  /** Where a piece of work lives. */
  inProject: (name: string) => `In project ${name}`,
  onComputer: 'On this computer',
  inBrowser: 'This browser only',
  unsaved: 'Unsaved',
  openNow: 'Open now',
  restoreLabel: (name: string) => `Restore unsaved work on ${name}`,
  /** A card's second way in: the state its work was made from. */
  openOriginal: 'Open the original',
  openSaved: 'Open the saved version',
  openFailed: 'Couldn’t open this. Try again.',
  /** Under a card whose file must be chosen again; the card itself does that on click. */
  pickAgainNote: 'Choose again to open',
  reopenLabel: (name: string) => `Reopen ${name}`,
  /** Read per use: the desktop app saves directly rather than through browser downloads. */
  pickAgainLabel: (name: string) =>
    savesGoStraightToDownloads() ? `Open ${name}` : `Choose ${name} again`,
} as const;
