import type { DocumentTabSummary } from '@/lib/document/documentTabs';

export const DOCUMENT_TAB_STRIP_COPY = {
  origin: (origin: DocumentTabSummary['origin']) => {
    if (!origin) return '';
    // A .gimpshop is a file here: "project" on this strip is the collection the photo belongs to.
    const source = origin.kind === 'recovered' ? 'Recovered' : 'Opened file';
    return source + (origin.name ? ': ' + origin.name : '');
  },
  /** The project a photo belongs to; the photo's own name there only when the tab shows another. */
  inProject: (projectName: string, photoName?: string) => photoName
    ? `“${photoName}” in “${projectName}”` : `In “${projectName}”`,
  /** Longest name a tab prints whole; a longer one keeps both ends (shortenName). The title attribute holds the full name. */
  nameMax: 24,
  /** A size of the open picture that a change made in another one has not reached. */
  behind: (from: string) => `Not up to date with ${from}`,
  behindAfter: (from: string) => `, not up to date with ${from}`,
  sizes: (titles: readonly string[]) => (titles.length > 3 ? `${titles.length.toString()} sizes` : titles.join(', ').replace(/, (?!.*, )/u, ' and ')),
  updateSizes: 'Update Sizes',
  updateFrom: (from: string) => `Update from ${from}`,
  updatesTo: (sizes: string) => `Brings what changed here to ${sizes}`,
  updatesFrom: (from: string, sizes: string) => `Brings what changed in ${from} to ${sizes}`,
  updating: 'Updating…',
  projects: 'Projects',
  backToProjects: 'Back to Projects',
  backToProject: (projectName: string) => `Back to “${projectName}”`,
  /** When the button reads “Projects” but opens one project: the name holds the word on screen and says which project. */
  backToProjectInProjects: (projectName: string) => `Back to “${projectName}” in Projects`,
  loadingStatus: 'Document tabs are loading',
  overflowHint: 'More open documents are available in this row.',
  previous: 'Show previous document tabs',
  next: 'Show more document tabs',
  /** The New button: one name for its accessible name and tooltip (the File menu's own words); at the cap the tooltip is `documentTabLimitMessage`. */
  newTabLabel: 'New Canvas',
  newTab: 'New Canvas',
  /** Read aloud after a keyboard move; on screen the tab shows where it went. */
  moved: (position: number, count: number) => `Moved to position ${position.toString()} of ${count.toString()}`,
  /** The tab's close button uses the File menu's name for the same action ("Close Photo"). */
  saving: 'Saving…',
  closeSaving: 'Close Photo when it is saved',
  closeTab: (unsaved: boolean) => (unsaved ? 'Close Photo (unsaved changes)' : 'Close Photo'),
  busyStatus: 'Changing open documents.',
  status: (memoryLabel: string) => memoryLabel,
  recording: 'Recording',
  recordingAction: 'Recording: show History to stop or cancel',
  stop: 'Stop',
  stopRecording: 'Stop Recording',
  stopRecordingHint: 'Stop recording and see the steps',
} as const;

/** A tab's right-click menu. "Close Photo" is the File menu's name for the same action. */
export const DOCUMENT_TAB_MENU_COPY = {
  label: (title: string) => 'Document menu for ' + title,
  close: 'Close Photo',
  closeOthers: 'Close Others',
  closeRight: 'Close to the Right',
  closeSaved: 'Close Saved',
  duplicate: 'Duplicate',
  showInProject: (projectName: string) => `Show in “${projectName}”`,
  noOthers: 'No other photos are open',
  noneRight: 'No photos to the right',
  noneSaved: 'Every open photo has unsaved changes',
  duplicateFailed: (title: string) => `Could not duplicate “${title}”. The original is unchanged.`,
} as const;
