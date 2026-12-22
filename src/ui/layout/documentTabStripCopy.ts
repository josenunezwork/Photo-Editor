import type { DocumentTabSummary } from '@/lib/document/documentTabs';

export const DOCUMENT_TAB_STRIP_COPY = {
  origin: (origin: DocumentTabSummary['origin']) => {
    if (!origin) return '';
    const source = origin.kind === 'recovered' ? 'Recovered' : origin.kind === 'project' ? 'Opened project' : 'Opened file';
    return source + (origin.name ? ': ' + origin.name : '');
  },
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
  newTabLimit: 'Close a document before opening another.',
  /** The tab's close button uses the File menu's name for the same action ("Close Document"). */
  closeTab: (unsaved: boolean) => (unsaved ? 'Close Document (unsaved changes)' : 'Close Document'),
  busyStatus: 'Changing open documents.',
  status: (memoryLabel: string) => memoryLabel,
  recording: 'Recording',
  recordingAction: 'Recording: show History to stop or cancel',
} as const;
