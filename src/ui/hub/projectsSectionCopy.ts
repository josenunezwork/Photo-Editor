import type { LibraryHydrationFailure } from '@/state/libraryStore';

export const PROJECTS_SECTION_COPY = Object.freeze({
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
