import { APP_NAME, APP_SHORT_NAME } from '@/lib/brand';
import type { LibraryHydrationFailure } from '@/state/libraryStore';
import { countNoun, countText } from '@/lib/shell/copyFormat';
import { savesGoStraightToDownloads } from '@/ui/canvas/hooks/projectSaveCopy';
import { snapshotStorageUnavailableMessage } from '@/ui/projects/projectSnapshotModel';
import type { HubProjectStatusKind } from './hubProjectStatus';

/** Action-needing hub statuses shown as rollup filter chips and ranked first by "Needs you first". */
export const HUB_PROJECT_ROLLUP_KINDS = [
  'running',
  'stopped',
  'review',
  'new-photos',
  'stale-look',
  'exported',
] as const satisfies readonly HubProjectStatusKind[];

/** The rollup kinds that ask something of the person; "Exported" is a filter chip only, never a reason to sort first. */
export const HUB_PROJECT_ACTION_KINDS = HUB_PROJECT_ROLLUP_KINDS.filter(kind => kind !== 'exported');

export type HubProjectRollupKind = typeof HUB_PROJECT_ROLLUP_KINDS[number];

const STATUS_CHIP_LABELS: Readonly<Record<HubProjectRollupKind, string>> = {
  running: 'Running',
  stopped: 'Stopped',
  review: 'To review',
  'new-photos': 'New photos',
  'stale-look': 'Look out of date',
  exported: 'Exported',
};

export const PROJECTS_SECTION_COPY = Object.freeze({
  title: 'Projects',
  loading: 'Loading projects…',
  loadingLong: 'Still reading your projects on this device.',
  emptyTitle: 'No projects yet',
  emptyDescription: 'Drop a folder of photos here to edit them as a set.',
  newProject: 'New Project…',
  createFirst: 'New Project…',
  findEmpty: (text: string) => `No projects are named “${text.trim()}”.`,
  importFolderPrimary: 'Import Folder…',
  importFolder: 'Import Folder…',
  importingFolder: 'Reading Folder…',
  importFolderHint: (maximum: number) => `Create a project from up to ${countNoun(maximum, 'photo')} in a folder`,
  importFolderUnavailable: 'This browser can’t open a folder. Create a project and choose Add Photos to import files.',
  importFolderEmpty: 'No supported photos were found in that folder.',
  importFolderFailed: 'The folder could not be read. Your files are unchanged. Check that you can access the folder and try again.',
  importFolderDenied: 'Permission to read that folder was refused. Check its permissions in Finder and try again.',
  importFolderGrantsDamaged: 'The saved list of linked folders is damaged. Choose the folder again.',
  importStoppedOnLeave: (projectName: string | undefined, added: number): string => {
    const target = projectName ? ` into “${projectName}”` : '';
    return added > 0
      ? `Import${target} stopped when you left Projects: ${countNoun(added, 'photo')} added.`
      : `Import${target} stopped when you left Projects, before any photos were added.`;
  },
  dropHint: 'Drop photos here to start a project, or onto a project to add to it.',
  sortNeedsYou: 'Needs you first',
  sortProjects: 'Sort projects',
  sortedBy: (order: string) => `Sort projects: ${order}`,
  sortUpdated: 'Last edited',
  sortOpened: 'Last opened',
  sortName: 'Name',
  projectGridName: 'Projects',
  sortCreated: 'Date created',
  sortCount: 'Most photos',
  sortSize: 'Stored size',
  statusFilterGroup: 'Filter projects by status',
  statusChipLabel: (kind: HubProjectRollupKind): string => STATUS_CHIP_LABELS[kind],
  showAll: 'Show All Projects',
  filteredEmpty: (tags: readonly string[], statuses: readonly HubProjectRollupKind[] = []) => {
    const clauses: string[] = [];
    if (statuses.length > 0) {
      const names = statuses.map((kind) => STATUS_CHIP_LABELS[kind]);
      clauses.push(names.length === 1 ? `the ${names[0]} status` : `the ${names.join(', ')} statuses`);
    }
    if (tags.length > 0) {
      clauses.push(tags.length === 1 ? `the ${tags[0]} color label` : `the ${tags.join(', ')} color labels`);
    }
    if (clauses.length === 0) return 'No projects match the current filters.';
    return `No projects match ${clauses.join(' and ')}.`;
  },
  /** Unchanged title for the load-failure pane, whatever the cause. */
  loadErrorTitle: 'Projects could not be loaded',
  /**
   * What actually went wrong, and what the reader can do about it.
   *
   * The pane used to say "Check your browser storage, then try again" for every
   * failure, which is advice in only one of the three cases. The `unavailable`
   * sentence is the one this product already ships for the same condition
   * (`projectSnapshotModel.ts`), shared rather than reworded, desktop and web wording included.
   */
  loadErrorBody: (cause: LibraryHydrationFailure): string => {
    switch (cause) {
      case 'unavailable':
        return snapshotStorageUnavailableMessage();
      case 'blocked':
        return `Another ${APP_NAME} tab has the library database open. Close that tab, then try again.`;
      case 'newer':
        return `A newer version of ${APP_SHORT_NAME} has opened them in this browser. Reload the page to update.`;
      case 'unknown':
        return `Reload the page, then choose Try Again. If that fails too, quit ${savesGoStraightToDownloads() ? APP_SHORT_NAME : 'your browser'} and open it again.`;
    }
  },
  /**
   * The line above the cause, or `null` for `unavailable`: when the browser refuses storage outright nobody can know
   * whether projects are saved, so the pane must not say they are.
   */
  loadErrorStillSaved: (cause: LibraryHydrationFailure): string | null =>
    cause === 'unavailable' ? null : 'Your projects are still saved on this device.',
  loadErrorRetry: 'Try Again',
  /**
   * The toolbar count, of the set the pane actually shows.
   *
   * It used to print `projects.length` unconditionally, in the same row as the
   * colour chips that narrow the grid beneath it — "12 projects" over two cards,
   * or over "No projects match the red color tag." — and it excluded the cloud
   * cards the pane renders, so a signed-in user on a new device read "0 projects"
   * above five of them. The bar sits beside the rail's own "Projects" item and
   * the page title, so it carries the numbers alone ("30", "12 of 30").
   */
  projectCountLabel: (shown: number, total: number, cloud: number): string => {
    const base = shown === total ? countText(total) : `${countText(shown)} of ${countText(total)}`;
    return cloud > 0 ? `${base} · ${countText(cloud)} in cloud` : base;
  },
  /** The top bar shows `projectCountLabel`'s bare numbers; a screen reader still hears the words ("30 projects", "12 of 30 projects", "30 projects · 5 in cloud"). */
  projectCountSpoken: (label: string): string => {
    const match = /^([\d,]+)(?: of ([\d,]+))?((?: · .*)?)$/.exec(label);
    if (!match) return label;
    const total = Number((match[2] ?? match[1]!).replaceAll(',', ''));
    const head = match[2] === undefined ? countNoun(total, 'project') : `${match[1]!} of ${countNoun(total, 'project')}`;
    return `${head}${match[3]!}`;
  },
});

/**
 * Whether the load-failure pane offers Try Again.
 *
 * `unavailable` means this browser exposes no IndexedDB at all, so the retry
 * would call the same absent API and fail identically — a button that cannot
 * work is worse than no button. After `newer` only a reload helps. Every other cause can change between attempts.
 */
export function libraryLoadErrorCanRetry(cause: LibraryHydrationFailure): boolean {
  return cause !== 'unavailable' && cause !== 'newer';
}
