import { savesGoStraightToDownloads } from '@/ui/canvas/hooks/projectSaveCopy';

export const RECENT_WORK_COPY = {
  emptyTitle: 'Nothing here yet',
  emptyDescription: 'What you work on appears here, newest first. Drop a photo anywhere to begin.',
  startAction: 'Choose Photos…',
  projectsAction: 'Go to Projects',
  /** Recents' own headings: how long ago the pieces under each were worked on. */
  headings: { today: 'Today', yesterday: 'Yesterday', week: 'Last 7 days', earlier: 'Earlier' },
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
  /** Where a piece of work lives. */
  inProject: (name: string) => `In project ${name}`,
  /** A photo saved on its own: its project has its name, so naming it says nothing. */
  inProjects: 'In Projects',
  onComputer: 'On this computer',
  get inBrowser() { return savesGoStraightToDownloads() ? 'Only in this app' : 'This browser only'; },
  unsaved: 'Unsaved changes',
  openNow: 'Open now',
  restoreLabel: (name: string) => `Restore unsaved work on ${name}`,
  /** A card's second way in: the state its work was made from. */
  openOriginal: 'Open the original',
  openSaved: 'Open the saved version',
  removeFromRecents: 'Remove from Recents',
  removeLabel: (name: string) => `Remove ${name} from Recents`,
  removeFailed: (name: string) => `Couldn’t remove ${name} from Recents. Try again.`,
  openFailed: 'Couldn’t open this. Try again.',
  /** Under a card whose file must be chosen again; the card itself does that on click. */
  pickAgainNote: 'Choose again to open',
  reopenLabel: (name: string) => `Reopen ${name}`,
  /** Read per use: the desktop app saves directly rather than through browser downloads. */
  pickAgainLabel: (name: string) =>
    savesGoStraightToDownloads() ? `Open ${name}` : `Choose ${name} again`,
} as const;
