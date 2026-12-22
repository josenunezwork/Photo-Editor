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
  projects: 'Projects',
  backToProjects: 'Back to Projects',
  backToProject: (projectName: string) => `Back to “${projectName}”`,
  loadingStatus: 'Document tabs are loading',
  overflowHint: 'More open documents are available in this row.',
  previous: 'Show previous document tabs',
  next: 'Show more document tabs',
  /** The New button: one name for its accessible name and tooltip (the File menu's own words); at the cap the tooltip says what to do. */
  newTabLabel: 'New Canvas',
  newTab: 'New Canvas',
  /** Read aloud after a keyboard move; on screen the tab shows where it went. */
  moved: (position: number, count: number) => `Moved to position ${position.toString()} of ${count.toString()}`,
  newTabLimit: 'Close a document before opening another.',
  /** The tab's close button uses the File menu's name for the same action ("Close Document"). */
  closeTab: (unsaved: boolean) => (unsaved ? 'Close Document (unsaved changes)' : 'Close Document'),
  busyStatus: 'Changing open documents.',
  status: (memoryLabel: string) => memoryLabel,
  recording: 'Recording',
  recordingAction: 'Recording: show History to stop or cancel',
} as const;
