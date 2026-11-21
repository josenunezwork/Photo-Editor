import type { LibraryHydrationFailure } from '@/state/libraryStore';
import { countNoun } from '@/lib/shell/copyFormat';

export const PROJECTS_SECTION_COPY = Object.freeze({
  loading: 'Loading projects…',
  emptyTitle: 'No projects yet',
  newProject: 'New Project',
  createFirst: 'Create your first project',
  importFolder: 'Import Folder as Project…',
  importingFolder: 'Reading Folder…',
  importFolderHint: (maximum: number) => `Create a project from up to ${countNoun(maximum, 'supported file')} in a folder`,
  importFolderUnavailable: 'This browser cannot pick a folder. Create a project and choose Add Photos to import files.',
  importFolderEmpty: 'No supported photos or documents were found in that folder.',
  importFolderFailed: 'Could not read the selected folder. Try again.',
  showAll: 'Show All Projects',
  filteredEmpty: (tags: readonly string[]) => {
    const clause = tags.length === 1
      ? `the ${tags[0]} color tag`
      : `the ${tags.join(', ')} color tags`;
    return `No projects match ${clause}.`;
  },
  /** Unchanged title for the load-failure pane, whatever the cause. */
  loadErrorTitle: 'Projects could not be loaded',
  /**
   * What actually went wrong, and what the reader can do about it.
   *
   * The pane used to say "Check your browser storage, then try again" for every
   * failure, which is advice in only one of the three cases. The `unavailable`
   * sentence is the one this product already ships for the same condition
   * (`projectSnapshotModel.ts`), reused verbatim rather than reworded.
   */
  loadErrorBody: (cause: LibraryHydrationFailure): string => {
    switch (cause) {
      case 'unavailable':
        return 'Library storage is unavailable. Enable browser storage and try again.';
      case 'blocked':
        return 'Another GIMPshop Web tab has the library database open. Close that tab, then try again.';
      case 'unknown':
        return 'Check your browser storage, then try again.';
    }
  },
  loadErrorRetry: 'Try Again',
  /**
   * The toolbar count, of the set the pane actually shows.
   *
   * It used to print `projects.length` unconditionally, in the same row as the
   * colour chips that narrow the grid beneath it — "12 projects" over two cards,
   * or over "No projects match the red color tag." — and it excluded the cloud
   * cards the pane renders, so a signed-in user on a new device read "0 projects"
   * above five of them. The shipped "N projects" wording is returned verbatim
   * when nothing narrows the grid and no cloud cards render, so the default
   * offline experience reads exactly as it did.
   */
  projectCountLabel: (shown: number, total: number, cloud: number): string => {
    const base = shown === total
      ? countNoun(total, 'project')
      : `${shown.toString()} of ${countNoun(total, 'project')}`;
    return cloud > 0 ? `${base} · ${cloud.toString()} in cloud` : base;
  },
});

/**
 * Whether the load-failure pane offers Try Again.
 *
 * `unavailable` means this browser exposes no IndexedDB at all, so the retry
 * would call the same absent API and fail identically — a button that cannot
 * work is worse than no button. Every other cause can change between attempts.
 */
export function libraryLoadErrorCanRetry(cause: LibraryHydrationFailure): boolean {
  return cause !== 'unavailable';
}
