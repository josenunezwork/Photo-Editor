import type { ProjectColorTag } from '@/lib/library/types';
import type { ProjectSortOrder } from '@/ui/projects/browserModel';
import type { HubProjectRollupKind } from './projectsSectionCopy';

/**
 * Where the person was in the Projects list, kept for this tab's module lifetime only so a visit
 * to another hub section or project detail returns to the same sort, colours, status chips and
 * place. Nothing here is written to browser storage: a reload starts again at the default sort,
 * every colour, every status and the top (see
 * `docs/adr/0194-session-only-continuity-for-the-projects-list.md`).
 */
export interface ProjectHubBrowseState {
  readonly sortOrder: ProjectSortOrder;
  /** True once the person picks a sort in this tab, so the waiting default does not overwrite it. */
  readonly sortOrderChosen: boolean;
  readonly colorTags: readonly ProjectColorTag[];
  readonly statusKinds: readonly HubProjectRollupKind[];
  /** The first card showing in the list, and how far its top sat from the list's top edge. */
  readonly anchor: ProjectHubAnchor | null;
  /** Used when the anchor's project is no longer in the list. */
  readonly scrollTop: number;
}

export interface ProjectHubAnchor {
  readonly projectId: string;
  /** A project recreated under the same id is a different project and never an anchor. */
  readonly createdAt: number;
  readonly offset: number;
}

const DEFAULT_STATE: ProjectHubBrowseState = {
  sortOrder: 'updated',
  sortOrderChosen: false,
  colorTags: [],
  statusKinds: [],
  anchor: null,
  scrollTop: 0,
};

let state: ProjectHubBrowseState = DEFAULT_STATE;

export function readProjectHubBrowseState(): ProjectHubBrowseState {
  return state;
}

export function rememberProjectHubBrowseState(patch: Partial<ProjectHubBrowseState>): void {
  state = {
    ...state,
    ...patch,
    ...(patch.colorTags ? { colorTags: [...patch.colorTags] } : {}),
    ...(patch.statusKinds ? { statusKinds: [...patch.statusKinds] } : {}),
  };
}

export function resetProjectHubBrowseState(): void {
  state = DEFAULT_STATE;
}

/** The first card whose bottom edge is still below the top of the list, in list order. */
export function projectHubTopAnchor(
  cards: Iterable<Readonly<{ projectId: string; createdAt: number; top: number; bottom: number }>>,
  listTop: number,
): ProjectHubAnchor | null {
  for (const card of cards) {
    if (card.bottom > listTop) return { projectId: card.projectId, createdAt: card.createdAt, offset: card.top - listTop };
  }
  return null;
}

/** The anchor's project id, only while that same project is still in the list. */
export function projectHubAnchorProject(
  anchor: ProjectHubAnchor | null,
  projects: readonly Readonly<{ id: string; createdAt: number }>[],
): string | null {
  if (!anchor) return null;
  return projects.some((project) => project.id === anchor.projectId && project.createdAt === anchor.createdAt)
    ? anchor.projectId
    : null;
}

/**
 * The scroll position that puts the anchor back at its offset, or the saved position when the
 * anchor is gone; never outside what the list can scroll now.
 */
export function projectHubRestoreScrollTop(
  bookmark: Pick<ProjectHubBrowseState, 'anchor' | 'scrollTop'>,
  layout: Readonly<{ anchorContentTop: number | null; scrollHeight: number; clientHeight: number }>,
): number {
  const wanted = bookmark.anchor && layout.anchorContentTop !== null
    ? layout.anchorContentTop - bookmark.anchor.offset
    : bookmark.scrollTop;
  const max = Math.max(0, layout.scrollHeight - layout.clientHeight);
  return Number.isFinite(wanted) ? Math.min(max, Math.max(0, wanted)) : 0;
}
