import type { PhotosImportResult } from '@/lib/platform/photosLibraryImport';
import { arrowText, countNoun } from '@/lib/shell/copyFormat';
import { SAMPLE_OPEN_FAILED } from '@/ui/canvas/editorActionErrorCopy';

/** Copy for the Project Hub's first-screen start path. */
export const START_SECTION_COPY = Object.freeze({
  imageSizes: 'Prepare Image Sizes…',
  imageSizesHint: 'Make exact-size copies with white padding',
  marketplace: 'Make Marketplace-Ready Images',
  /** The row's own name: it opens a dialog, so it carries the ellipsis its File menu twin has (MenuBar adds it to `marketplace`). */
  marketplaceAction: 'Make Marketplace-Ready Images…',
  marketplaceHint: 'Check product photos against marketplace image rules',
  heading: 'Start Creating',
  dropHeadline: 'Start with a photo',
  folderHeadline: 'Bring in a folder of photos',
  folderDescription: 'Each folder becomes a project you can look over and restyle together. To work on one photo with Ask beside it, open a photo instead.',
  openingPhoto: 'Opening your photo…',
  description: 'Ask for brighter light or a new look. Preview it, then Keep what you like.',
  manualDescription: 'Adjust light and color, crop, and build with layers.',
  dropFormats: 'Drop a photo anywhere, or several to start a project.',
  dropProjectRegion: 'New project from dropped photos',
  dropProjectAdding: (done: number, total: number, name: string) => `Adding ${done.toString()} of ${countNoun(total, 'photo')} to “${name}”…`,
  dropProjectRailLabel: 'Adding photos',
  dropProjectCount: (done: number, total: number) => `${done.toString()} of ${total.toString()}`,
  dropProjectGrid: (name: string) => `Photos being added to “${name}”`,
  dropProjectTileSkipped: 'Not added',
  dropProjectMore: (count: number) => `+${count.toString()} more`,
  dropProjectStopping: 'Stopping after the current photo…',
  dropProjectSaving: (name: string) => `Saving “${name}”…`,
  dropProjectStop: 'Stop and Keep Photos Added',
  dropProjectQueued: (count: number) => `${countNoun(count, 'drop')} queued`,
  dropProjectStopAll: 'Stop All',
  dropProjectStoppedEmpty: 'Stopped. No photos were added and no project was created.',
  dropProjectLimit: (limit: number, omitted: number) => `One project holds up to ${countNoun(limit, 'photo')}. ${countNoun(omitted, 'photo')} left out. Drop the rest separately to start another project.`,
  dropProjectAdded: (count: number, name: string) => `${countNoun(count, 'photo')} added to “${name}”.`,
  /** The read itself failed: the whole notice, with a next step. */
  dropProjectFailed: 'Could not make a project from these photos. Your files are unchanged. Try again, or use Import Folder…',
  /** The first sentence when a cause sentence follows it (storage full, a save that failed). */
  dropProjectFailedLead: 'Could not make a project from these photos.',
  /** Nothing could be read: how many files, why, and what to try instead. */
  dropProjectNoneRead: (count: number, reasons: readonly string[]) => {
    const why = reasons.length === 0 ? '' : ` (${reasons.slice(0, 2).join('; ')}${reasons.length > 2 ? ', …' : ''})`;
    const lead = count === 1 ? `This file could not be read${why}.` : `None of these ${countNoun(count, 'file')} could be read${why}.`;
    return [lead, 'Your files are unchanged.', 'Try photos in JPEG, PNG, WebP, HEIC or TIFF.'].join(' ');
  },
  openInTabs: 'Open in tabs instead',
  sampleHeading: 'Or Try a Sample',
  sampleDescription: 'Two illustrated scenes to explore.',
  sampleCitrus: 'Citrus still life',
  sampleLandscape: 'Evening hills',
  sampleOpen: (name: string) => `Open sample: ${name}`,
  sampleFailure: SAMPLE_OPEN_FAILED,
  sampleLoading: 'Opening sample…',
  recentProjects: 'Recent projects',
  projectsDescription: 'Projects keep your work organized on this device.',
  newProject: 'New Project…',
  importFolderAsProject: 'Import Folder…',
  importFolderHint: 'Make a project from a folder of photos',
  openFolderInTabs: 'Open Folder in Tabs',
  openFolderInTabsAria: 'Open folder in tabs',
  quickCanvas: 'Quick Canvas',
  quickCanvasSummary: '1600 × 1000',
  moreStartingOptions: 'More starting options',
});

/** "Import from Photos…" on the desktop app: the label and one short notice per outcome that needs one. */
export const PHOTOS_IMPORT_COPY = Object.freeze({
  label: 'Import from Photos…',
  tooltip: 'Choose photos from your Photos library',
  denied: `To import from Photos, allow access in ${arrowText(arrowText('System Settings', 'Privacy & Security'), 'Photos')}.`,
  tooLarge: 'Those photos are too large to import together. Choose fewer.',
  timeout: 'Photos took too long to answer. Try again.',
  failed: 'Could not import from Photos. Try again.',
  editorNotReady: 'The editor is still opening. Try again in a moment.',
});

/**
 * The notice for an Import from Photos outcome, or null when it needs none: an import shows its own
 * result, a cancelled pick is silent, and a refused one was never a person's click. `notTaken` is the
 * surface's own words for a pick it could not take.
 */
export function photosImportNotice(status: PhotosImportResult['status'], notTaken: string = PHOTOS_IMPORT_COPY.editorNotReady): string | null {
  switch (status) {
    case 'imported': case 'cancelled': case 'refused': return null;
    case 'not-taken': return notTaken;
    case 'denied': return PHOTOS_IMPORT_COPY.denied;
    case 'too-large': return PHOTOS_IMPORT_COPY.tooLarge;
    case 'timeout': return PHOTOS_IMPORT_COPY.timeout;
    case 'unavailable': case 'failed': return PHOTOS_IMPORT_COPY.failed;
  }
}
