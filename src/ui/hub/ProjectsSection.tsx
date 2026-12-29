import { ListMotion } from '@/ui/primitives/layoutMotion';
import { ProgressFill } from '@/ui/primitives/ProgressFill';
import { SkeletonSheen } from '@/ui/primitives/SkeletonSheen';
import { ProjectPageWait } from '@/ui/projects/ProjectWait';
import { ProjectDeletionNotice, ProjectLifecycleNavigation, ProjectLifecycleList } from '@/ui/projects/ProjectLifecycleArea';
import { beginFolderReading } from '@/lib/library/photosArriving';
import { projectsInView, type ProjectLifecycleView } from '@/lib/library/projectLifecycle';
import { projectCreationRequestCount, subscribeProjectCreationRequests, takeProjectCreationRequest } from '@/ui/projects/projectCreationRequest';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { BrandKitsButton } from './BrandKitsButton';
import { HubStorageButton } from './HubStorageButton';
import { BRING_BACK_COMMAND, showSafetyCopies } from '@/lib/shell/safetyCopiesOpen';
import { GHOST, ICON_GHOST, PRIMARY, SECONDARY, TEXT_LINK } from '@/ui/projects/projectButtonStyles';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { Suspense, memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';

import { Cloud, Copy, Pin } from 'lucide-react';

import {
  PROJECT_DIRECTORY_SCAN_MAX_DEPTH,
  getHandleFromDataTransferItem,
  scanOpenableFilesInDirectory,
  supportsDirectoryPicker,
  type UnreadableDirectoryFile,
} from '@/lib/platform/fsAccess';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { registerUnloadGuard } from '@/lib/platform/unloadGuard';
import { hasForeignImageExtension } from '@/lib/image/foreignImageFormat';
import { isRasterImageFileName } from '@/lib/image/openableImageFile';
import { hasProjectFileExtension } from '@/lib/project/projectFileKinds';
import type { IngestSource, IngestSummary } from '@/lib/library/bulkIngest';
import { LIBRARY_PROJECT_DOCUMENT_LIMIT_MESSAGE, MAX_LIBRARY_PROJECT_DOCUMENTS } from '@/lib/library/libraryDb';
import type { AuthoritativeSavedProjectDocumentSnapshot } from '@/lib/library/projectDocuments';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import {
  browserStoragePersisted,
  LIBRARY_STORAGE_COPY,
  requestBrowserStoragePersistence,
} from '@/lib/library/storageUsage';
import { onProjectsKeptAfterSave } from '@/lib/library/storagePersistence';
import { pinnedFirst, projectIsPinned, readProjectPins, readProjectsView, setProjectPinned, subscribeProjectPins, writeProjectsView } from '@/lib/library/projectsHomePrefs';
import { foldSearchText } from '@/lib/library/searchFold';
import type { LibraryDocumentRef, LibraryProject, ProjectColorTag } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { refreshCachedProjectFromStorage, useLibraryStore } from '@/state/libraryStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { SortOrder } from '@/ui/icons/glyphs/extra-slim-hub';
import { ImportFolder } from '@/ui/icons/glyphs/file';
import { NewGroup } from '@/ui/icons/glyphs/layer';
import { Tooltip } from '@/ui/primitives';
import { Dropdown } from '@/ui/primitives/Dropdown';
import { rememberDialogOpener } from '@/ui/primitives/useDialogFocusRestore';
import { ProjectCard, PROJECT_COLOR_HEX, type CardIngestPhase, type CardIngestProgress, type ProjectCardMenuExtra } from '@/ui/projects/ProjectCard';
import type { ProjectDetailCardIngest } from '@/ui/projects/ProjectDetail';
import { PROJECT_CARD_COPY, projectColorOptionLabel } from '@/ui/projects/projectCardCopy';
import { useProjectDuplicateWorkflow } from '@/ui/projects/useProjectDuplicateWorkflow';
import { ProjectDuplicateDialog } from '@/ui/projects/ProjectDuplicateDialog';
import { useProjectCreationWorkflow } from '@/ui/projects/useProjectCreationWorkflow';
import { useProjectsHome } from '@/ui/projects/useProjectsHome';
import { ProjectCreateDialog } from '@/ui/projects/ProjectCreateDialog';
import { PROJECT_CREATE_COPY } from '@/ui/projects/projectCreateCopy';
import { usedProjectColorTags } from '@/ui/projects/projectColor';
import { BrowserRefreshButton, RemoteProjectActions } from '@/ui/projects/SyncControls';
import { CLOUD_PROJECT_CONTENT_UNAVAILABLE_LABEL } from '@/ui/projects/syncCopy';
import { filterProjectsByColor, sortProjects, type ProjectSortOrder } from '@/ui/projects/browserModel';
import { DROP_SOURCE_READ_FAILED, PROJECT_FOLDER_SCAN_MAX_FILES, folderScanDepthNotice, folderScanLimitNotice, folderScanUnreadableSubfoldersNotice, folderScanWasTruncated } from '@/ui/projects/folderScanCopy';
import {
  HUB_PROJECT_ACTION_KINDS,
  HUB_PROJECT_ROLLUP_KINDS,
  PROJECTS_SECTION_COPY,
  libraryLoadErrorCanRetry,
  type HubProjectRollupKind,
} from './projectsSectionCopy';
import { countNoun, countText } from '@/lib/shell/copyFormat';
import { inferGridColumnsFromContainer, nextGridIndex } from '@/lib/shell/gridRoving';
import { useProjectImportResults } from '@/ui/projects/useProjectImportResults';
import type { ProjectShowPhotosRequest } from '@/ui/projects/useProjectNewPhotos';
import { ProjectImportResultNotice } from '@/ui/projects/ProjectImportResultNotice';
import { isCleanImportResult, PROJECT_IMPORT_RESULT_COPY } from '@/ui/projects/projectImportResultCopy';
import { HubEmptyState, type HubEmptyAction } from './HubEmptyState';
import { HubSampleProject } from './HubSampleProject';
import { useProjectWaitingInputs } from '@/ui/projects/useProjectWaiting';
import {
  ProjectStatusProbes,
  useHubProjectStatuses,
  type HubProjectStatus,
  type HubProjectStatusSummary,
} from './hubProjectStatus';
import { projectWaitingCullQuery, projectWaitingMethodsFlow, type ProjectWaitingDestination } from '@/ui/projects/projectWaitingModel';
import { rememberProjectMethodsFlow } from '@/ui/projects/projectMethodsRequest';
import { PROJECT_GRID_SIZES } from '@/ui/projects/projectGridViewState';
import { CLOSED_PROJECTS_COPY, unreadablePhotosRefusal } from '@/ui/projects/unreadable-photos/unreadablePhotosCopy';
import type { ProjectPhotoQuery } from '@/ui/projects/projectPhotoQueryModel';
import { clearPendingDropProjects, dropProjectFolderSource, getPendingDropProjectCount, joinFolderNotes, processNextDropProject, reserveDropProjectName, subscribeDropProjectRequest, type DropPreviews, type DropProjectRequest } from './hubDropProject';
import { dropIngestSources, DROP_STAGING_PROJECT_ID, DROP_PREVIEW_LIMIT, createDropPreviews } from './hubDropPreviews';
import { pickFolderAsProject } from './pickFolderAsProject';
import { START_SECTION_COPY } from './startSectionCopy';
import { ProjectsLoading } from './ProjectsLoading';
import { useReportHubProjectsCount } from './hubProjectsCountContext';
import { projectHubAnchorProject, projectHubRestoreScrollTop, projectHubTopAnchor, readProjectHubBrowseState, rememberProjectHubBrowseState } from './projectHubBrowseState';
import { SpokenProgress } from '@/ui/projects/ProgressStatus';
import { type PreSkippedImportFile, type ProjectImportResultTicket, type ProjectImportSettlement } from '@/ui/projects/projectImportResultModel';
import { mergePreSkippedSummary, projectImportFeedback } from '@/ui/projects/projectImportResult';
import { Spot } from '@/ui/primitives/Spot';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Status, sort and drop helpers — Colour-filter reconciliation, status rollups, sort order and file-drop landing.
//   2. Projects section component — The lazy detail boundary and the Projects browser: grid, ingest, creation and detail.
// Search for "── N." to jump. Readers that parse this file as text: ProjectsSection.test.ts, ../../../scripts/vite.config.chunk-policy.test.ts.

// ── 1. Status, sort and drop helpers ─────────────────────────────────────────
/** Up to this many projects the page still says what a drop does, and one color label needs no filter. */
const FEW_PROJECTS = 3;
/** Ties the load-failure card to its own heading, so `role="group"` has a name. */
const LOAD_ERROR_TITLE_ID = 'projects-load-error-title';

/** Drop color selections whose tags no longer exist in the current Library. */
export function reconcileProjectColorFilter(
  selected: ReadonlySet<ProjectColorTag>,
  available: readonly ProjectColorTag[],
): ReadonlySet<ProjectColorTag> {
  const valid = new Set(available);
  const next = new Set([...selected].filter((tag) => valid.has(tag)));
  return next.size === selected.size ? selected : next;
}

/**
 * The card to receive focus after a committed deletion. The next grid item wins,
 * then the previous one; no survivor leaves focus for the empty-state action.
 */
export function projectDeletionFocusTarget(
  visibleProjectIds: readonly string[],
  deletedProjectId: string,
): string | null {
  const index = visibleProjectIds.indexOf(deletedProjectId);
  if (index === -1) return null;
  return visibleProjectIds[index + 1] ?? visibleProjectIds[index - 1] ?? null;
}

const ROLLUP_RANK: Readonly<Record<HubProjectRollupKind, number>> = {
  running: 0,
  stopped: 1,
  review: 2,
  'new-photos': 3,
  'stale-look': 4,
  exported: 5,
};

/** Status dot tones match the card strip (`ProjectCard`) using Graphite tokens. */
const STATUS_DOT_CLASS: Readonly<Record<HubProjectRollupKind, string>> = {
  running: 'bg-accent',
  stopped: 'bg-warn',
  review: 'bg-accent',
  'new-photos': 'bg-muted',
  'stale-look': 'bg-warn',
  exported: 'bg-muted',
};

function isRollupKind(kind: HubProjectStatus['kind']): kind is HubProjectRollupKind {
  return kind in ROLLUP_RANK;
}

/** True when at least one active project carries an action-needing hub status. */
export function hasWaitingProjectStatus(summary: HubProjectStatusSummary): boolean {
  return HUB_PROJECT_ACTION_KINDS.some((kind) => summary[kind] > 0);
}

/** Defaults to "Needs you first" only when something is waiting and the person has not chosen a sort. */
export function effectiveProjectSortOrder(
  chosen: ProjectSortOrder | null,
  summary: HubProjectStatusSummary,
): ProjectSortOrder {
  return chosen ?? (hasWaitingProjectStatus(summary) ? 'needs-you' : 'updated');
}

/** Priority rank per project id for `sortProjects(..., 'needs-you', rank)`, ignoring stale incarnations. */
export function projectStatusRankMap(
  projects: readonly Pick<LibraryProject, 'id' | 'createdAt'>[],
  statuses: readonly HubProjectStatus[],
): Map<string, number> {
  const createdById = new Map(projects.map((project) => [project.id, project.createdAt] as const));
  const ranks = new Map<string, number>();
  for (const status of statuses) {
    if (createdById.get(status.projectId) !== status.projectCreatedAt) continue;
    if (isRollupKind(status.kind)) ranks.set(status.projectId, ROLLUP_RANK[status.kind]);
  }
  return ranks;
}

/** Keeps projects whose current hub status kind is in `selected`; an empty set returns every project. */
export function filterProjectsByStatus(
  projects: readonly LibraryProject[],
  statuses: readonly HubProjectStatus[],
  selected: ReadonlySet<HubProjectRollupKind>,
): LibraryProject[] {
  if (selected.size === 0) return [...projects];
  const byId = new Map(statuses.map((status) => [status.projectId, status] as const));
  return projects.filter((project) => {
    const status = byId.get(project.id);
    if (!status || status.projectCreatedAt !== project.createdAt) return false;
    return isRollupKind(status.kind) && selected.has(status.kind);
  });
}

/** More projects than one screen of tiles shows: from here the list gets its own search field. */
const FIND_FROM_PROJECTS = 8;
/**
 * The hub sort menu's rows (`data-project-sort`). "Needs you first" sits ahead
 * of Last edited so typeahead from Last edited still jumps forward to Name.
 */
const PROJECT_SORT_OPTIONS: { value: ProjectSortOrder; label: string }[] = [
  { value: 'needs-you', label: PROJECTS_SECTION_COPY.sortNeedsYou },
  { value: 'updated', label: PROJECTS_SECTION_COPY.sortUpdated },
  { value: 'opened', label: PROJECTS_SECTION_COPY.sortOpened },
  { value: 'name', label: PROJECTS_SECTION_COPY.sortName },
  { value: 'created', label: PROJECTS_SECTION_COPY.sortCreated },
  { value: 'count', label: PROJECTS_SECTION_COPY.sortCount },
  { value: 'size', label: PROJECTS_SECTION_COPY.sortSize },
];

interface CardIngestRequest {
  projectId: string;
  controller: AbortController;
  phase: CardIngestPhase;
  resultTicket: ProjectImportResultTicket | null;
  scanLimitReached: boolean;
  detached?: boolean;
}

interface CardIngestState {
  phase: CardIngestPhase;
  progress: CardIngestProgress | null;
}

/** The project a hub drop makes, from reading its photos to landing on its project grid. */
interface DropLanding {
  /** Guards the notice against a stale action, such as a toast from an earlier drop. */
  readonly id: number;
  /** `null` until the photos are read and the project is saved with them. */
  readonly projectId: string | null;
  readonly name: string;
  readonly total: number;
  readonly done: number;
  readonly omitted: number;
  readonly added: number;
  /** A saved project transitions from `returned` to `landed` once committed to the store. */
  readonly phase: 'adding' | 'stopping' | 'saving' | 'returned' | 'landed';
  readonly stop: () => void;
  readonly openInTabs: () => void;
  /** One per drawn photo (the first {@link DROP_PREVIEW_LIMIT}), in drop order; drawn on the landing grid until the project opens. */
  readonly tiles: readonly DropLandingTile[];
  /** Drop positions the import read but did not add (unreadable, refused, or a repeat). */
  readonly skipped: ReadonlySet<number>;
}

interface DropLandingTile {
  readonly name: string;
  /** The dropped file itself, until its stored thumbnail exists; `null` for a file the browser cannot draw. */
  readonly preview: string | null;
  readonly thumbnail: string | null;
}

type DropTileState = 'waiting' | 'read' | 'skipped';

/** The project grid's default tile, so the landing's tiles keep their size and place when the project opens. */
const DROP_TILE_SIZE = PROJECT_GRID_SIZES[1];

function fileTitle(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

/** One landing tile, shaped like a project grid tile. Memoised: progress re-renders the grid on every photo. */
const DropLandingTileView = memo(function DropLandingTileView({ name, src, state }: { name: string; src: string | null; state: DropTileState }) {
  const lit = state === 'read';
  return (
    <li className="flex min-w-0 flex-col rounded-lg" data-hub-drop-tile={state}>
      <div className="relative w-full overflow-hidden rounded-lg bg-panel p-1" style={{ height: DROP_TILE_SIZE.height }}>
        {src ? (
          <img alt="" className="h-full w-full object-contain transition-[opacity,filter] duration-[var(--motion-slow)] ease-pro motion-reduce:transition-none"
            decoding="async" draggable={false} loading="lazy" src={src}
            style={{ opacity: lit ? 1 : 0.4, filter: lit ? 'none' : 'saturate(0.5)' }} />
        ) : (
          <div aria-hidden="true" className="relative h-full w-full overflow-hidden rounded bg-panel-raised" data-hub-drop-tile-skeleton="true">
            {state === 'waiting' ? <SkeletonSheen /> : null}
          </div>
        )}
      </div>
      <div className="mt-2 flex h-7 min-w-0 flex-col px-1.5">
        <span className="truncate text-[12px] font-medium leading-[15px] text-primary" title={fileTitle(name)}>{fileTitle(name)}</span>
        <span className="h-3 truncate text-[11px] leading-3 text-muted">{state === 'skipped' ? START_SECTION_COPY.dropProjectTileSkipped : ''}</span>
      </div>
    </li>
  );
});

/**
 * The new project's photos while their import runs. Each tile shows the dropped file at once, dimmed
 * until the import has read it (the first `done` photos, as the import reads in drop order), and takes
 * the stored thumbnail in the same box once that exists. A photo the import read but did not add stays
 * dimmed and says so. When every photo fits, tiles sit in the order the project opens in (newest
 * added first, which is the reverse of drop order), so nothing moves at the handoff; a larger drop
 * draws its first photos in drop order, where the import is working, and counts the rest.
 */
function DropLandingGrid({ landing }: { landing: DropLanding }) {
  const allShown = landing.tiles.length === landing.total;
  const positions = landing.tiles.map((_, index) => index);
  if (allShown) positions.reverse();
  const more = landing.total - landing.tiles.length;
  return (
    <section aria-label={START_SECTION_COPY.dropProjectGrid(landing.name)} className="flex flex-col" data-hub-drop-grid="true">
      <h2 className="flex items-baseline gap-2 text-[13px] font-medium text-primary">
        <span className="truncate">{landing.name}</span>
        <span className="numeric shrink-0 text-[11px] font-normal text-secondary">{countNoun(landing.total, 'photo')}</span>
      </h2>
      <ul className="mt-1.5 grid items-start gap-2" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(${DROP_TILE_SIZE.width.toString()}px, 100%), 1fr))` }}>
        {positions.map((index) => {
          const tile = landing.tiles[index]!;
          const state: DropTileState = landing.skipped.has(index) ? 'skipped' : index < landing.done ? 'read' : 'waiting';
          return <DropLandingTileView key={index} name={tile.name} src={tile.thumbnail ?? tile.preview} state={state} />;
        })}
        {more > 0 ? (
          <li className="flex min-w-0 flex-col" data-hub-drop-more={more}>
            <div className="numeric grid w-full place-items-center rounded-lg bg-panel text-[13px] text-secondary" style={{ height: DROP_TILE_SIZE.height }}>
              {START_SECTION_COPY.dropProjectMore(more)}
            </div>
          </li>
        ) : null}
      </ul>
    </section>
  );
}

/** A rail filled to the share of photos read, with the count beside it. */
function DropLandingRail({ done, total }: { done: number; total: number }) {
  const fraction = total > 0 ? Math.min(1, done / total) : 0;
  return (
    <span aria-hidden="true" className="flex min-w-0 max-w-[420px] flex-1 items-center gap-3">
      <span className="relative h-[3px] min-w-16 flex-1 overflow-hidden rounded-full bg-control-track"
        data-done={done} data-hub-drop-rail="true" data-total={total}>
        <ProgressFill percent={fraction * 100} />
      </span>
      <span className="numeric shrink-0 text-secondary">{START_SECTION_COPY.dropProjectCount(done, total)}</span>
    </span>
  );
}

function dropLandingStatus(landing: DropLanding): string {
  switch (landing.phase) {
    case 'adding': return START_SECTION_COPY.dropProjectAdding(landing.done, landing.total, landing.name);
    case 'stopping': return START_SECTION_COPY.dropProjectStopping;
    case 'saving': return START_SECTION_COPY.dropProjectSaving(landing.name);
    default: return START_SECTION_COPY.dropProjectAdded(landing.added, landing.name);
  }
}

/**
 * The notice when a drop read no photo at all: the storage stop keeps its own reason, anything else
 * says how many files could not be read and why, instead of an "Added 0 · Skipped N" tally.
 */
function dropProjectNothingReadNotice(summary: IngestSummary): string {
  if (summary.storageFull) return `${START_SECTION_COPY.dropProjectFailedLead} ${summary.storageFull}`;
  const reasons: string[] = [];
  for (const { reason } of summary.skipped) if (!reasons.includes(reason)) reasons.push(reason);
  return START_SECTION_COPY.dropProjectNoneRead(summary.skipped.length || summary.total, reasons);
}

/**
 * Local mirror of bulkIngest's private `classifyFileName` extension set (and
 * CanvasView's `isOpenableFileName`). Used to filter directory expansions and the
 * Safari/Firefox plain-`File` fallback before handing sources to `bulkIngest`, so
 * folders and non-image drops never spawn skip toasts. The lane contract forbids
 * editing bulkIngest/fsAccess, hence this small hub-side copy rather than an export.
 */
function isIngestableFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    hasProjectFileExtension(lower)
    || lower.endsWith('.ora')
    || lower.endsWith('.psd')
    || lower.endsWith('.psb')
    || isRasterImageFileName(lower)
    || hasForeignImageExtension(lower)
  );
}

/** True when a drag payload carries files (vs. an internal element/text drag). */
function dataTransferHasFiles(event: DragEvent<HTMLElement>): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files');
}

// ── 2. Projects section component ────────────────────────────────────────────
/**
 * `ProjectDetail` pulls in `SyncControls` + `detailModel` (and, when hosted, the
 * sync backend seam) — none of which the landing grid needs. Split behind its own
 * boundary so opening the Projects browser does not fetch detail-only work.
 */
const ClosedProjects = retryableSurface(async () => ({ default: (await import('@/ui/projects/unreadable-photos/ClosedProjects')).ClosedProjects }), CLOSED_PROJECTS_COPY.title, 'inline');
const SafetyCopies = retryableSurface(async () => ({ default: (await import('@/ui/projects/safety-copies-lazy/SafetyCopies')).SafetyCopies }), 'Safety Copies', 'inline');
const ProjectDetailLazy = retryableSurface(async () =>
  ({ default: (await import('@/ui/projects/ProjectDetail')).ProjectDetail }),
  'Project Details', 'inline');

/** More cards than most windows show at once. */
const FIRST_CARDS = 24;

/**
 * The cards to draw. A list opened at its top draws the first screen of them, and the rest one frame later: a year of
 * projects takes as long to appear as a week's. A list opened further down needs every card for its place.
 */
function useDrawnProjects(visible: readonly LibraryProject[]): readonly LibraryProject[] {
  const [first, setFirst] = useState(() => readProjectHubBrowseState().scrollTop === 0);
  const more = first && visible.length > FIRST_CARDS;
  useEffect(() => {
    if (!more) return undefined;
    let next: ReturnType<typeof setTimeout> | undefined;
    const frame = requestAnimationFrame(() => { next = setTimeout(() => setFirst(false)); });
    return () => { cancelAnimationFrame(frame); clearTimeout(next); };
  }, [more]);
  return more ? visible.slice(0, FIRST_CARDS) : visible;
}

/**
 * `ProjectsSection` — the Projects pane of the IMP8 Project Hub. It is the IMP7
 * `ProjectsBrowser` body (card grid, filter, New project, refresh, remote-only
 * "In cloud" cards, and the on-select detail view) lifted out of its old
 * absolutely-positioned overlay: the hub shell now owns the full-bleed layout, the
 * leave affordance, and Esc, so the overlay chrome (inset/z-cover wrapper, close
 * button, own Esc handler, `#projects-browser` region) is gone. Every
 * `data-project-*` attribute is preserved byte-identical for the e2e contract.
 *
 * Reads/writes the shared hub state on {@link useLibraryStore} (`hubProjectId` /
 * `selectHubProject`); it is propless so it drops straight into the hub's
 * `projectsSlot`. The Hub resolves its initial destination before mounting this
 * browser; detail still waits for a project to be opened.
 */
export function ProjectsSection() {
  const hydrated = useLibraryStore((state) => state.hydrated);
  const hydrationStatus = useLibraryStore((state) => state.hydrationStatus);
  const hydrationFailure = useLibraryStore((state) => state.hydrationFailure);
  const allProjects = useLibraryStore((state) => state.projects);
  const projects = useMemo(() => projectsInView(allProjects, 'active'), [allProjects]);
  const closedProjects = useLibraryStore((state) => state.closedProjects);
  const { jobsByProject, lookLabels, refreshLooks } = useProjectWaitingInputs(projects);
  const { statuses, summary } = useHubProjectStatuses();
  const [requestedLifecycleView, setLifecycleView] = useState<ProjectLifecycleView>('active');
  const remoteProjects = useLibraryStore((state) => state.remoteProjects);
  const hubProjectId = useLibraryStore((state) => state.hubProjectId);
  const archivedSearchId = allProjects.find(project => project.id === hubProjectId
    && project.archivedAt !== undefined && project.deletedAt === undefined)?.id;
  const lifecycleView = archivedSearchId ? 'archived' : requestedLifecycleView;
  const lifecycleViewRef = useRef(lifecycleView);
  lifecycleViewRef.current = lifecycleView;
  useEffect(() => { if (archivedSearchId) setLifecycleView('archived'); }, [archivedSearchId]);
  const hydrateLibrary = useLibraryStore((state) => state.hydrateLibrary);
  const selectHubProject = useLibraryStore((state) => state.selectHubProject);
  const [cullEntry, setCullEntry] = useState<{ projectId: string; query: ProjectPhotoQuery } | null>(null);
  const openProject = (projectId: string, destination?: ProjectWaitingDestination) => {
    const query = destination ? projectWaitingCullQuery(destination) : null;
    setCullEntry(query ? { projectId, query } : null);
    if (destination) {
      const methods = projectWaitingMethodsFlow(destination);
      if (methods) rememberProjectMethodsFlow(projectId, methods);
    }
    selectHubProject(projectId);
  };
  const addDocumentToProject = useLibraryStore((state) => state.addDocumentToProject);
  const addDocumentsToProject = useLibraryStore((state) => state.addDocumentsToProject);
  const actions = useCanvasActions();
  // The desktop shell's own folder picker counts, whatever the browser engine offers.
  const hasDirectoryPicker = supportsDirectoryPicker() || getPlatformHost().folders !== null;
  const canImportFolder = Boolean(actions) && hasDirectoryPicker;
  const [importingFolder, setImportingFolder] = useState(false);
  const duplicate = useProjectDuplicateWorkflow();
  const creationFocusProject = useRef<string | null>(null);
  const creation = useProjectCreationWorkflow('hub', id => { creationFocusProject.current = id; });
  const creationRequests = useSyncExternalStore(subscribeProjectCreationRequests, projectCreationRequestCount);
  useEffect(() => {
    if (!hydrated) return;
    // Strict Mode replays mount effects; consume the gesture only after that replay.
    const frame = requestAnimationFrame(() => {
      // An empty screen that leads with Import Folder… has no New Project button; its lead button stands in.
      const fallbackOpener = document.querySelector<HTMLButtonElement>('[data-project-create-first], [data-project-create]')
        ?? document.querySelector<HTMLButtonElement>('[data-projects-empty] button');
      if (!fallbackOpener) return;
      const request = takeProjectCreationRequest();
      if (!request) return;
      const opener = request.opener?.isConnected
        && !request.opener.matches(':disabled')
        && !request.opener.closest('[hidden], [inert]')
        ? request.opener
        : fallbackOpener;
      creation.begin(opener);
    });
    return () => cancelAnimationFrame(frame);
  }, [hydrated, creation, creationRequests]);
  const importResults = useProjectImportResults();
  // A long list: found by name, pinned first, shown as tiles or rows, archived several at a time (`home-lazy/`).
  const pins = useSyncExternalStore(subscribeProjectPins, readProjectPins);
  const [chosenView, setChosenView] = useState(readProjectsView);
  const [find, setFind] = useState('');
  const [selecting, setSelecting] = useState<ReadonlySet<string> | null>(null);
  const selectAnchor = useRef<string | null>(null);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [setupFrom, setSetupFrom] = useState<LibraryProject | null>(null);
  // A search in use keeps its field: archiving most of a list must not leave the rest hidden with nothing to say why.
  const longList = projects.length > FEW_PROJECTS || find !== '';
  const { home, failed: homeFailed } = useProjectsHome(longList || templatesOpen || setupFrom !== null);
  const { capture: captureImportResult, publish: publishImportResult } = importResults;

  // Session only: the sort order, color filter, status chips and place in the list come back after
  // a visit to another hub section or project detail, from a module-level bookmark that is never
  // written to browser storage (see ADR 0194).
  const [chosenSortOrder, setChosenSortOrder] = useState<ProjectSortOrder | null>(() => {
    const saved = readProjectHubBrowseState();
    return saved.sortOrderChosen ? saved.sortOrder : null;
  });
  const [colorFilter, setColorFilter] = useState<ReadonlySet<ProjectColorTag>>(() => new Set(readProjectHubBrowseState().colorTags));
  const [statusFilter, setStatusFilter] = useState<ReadonlySet<HubProjectRollupKind>>(() => new Set(readProjectHubBrowseState().statusKinds));
  const listScrollRef = useRef<HTMLDivElement>(null);
  // Set once this showing of the list has been put back in place; nothing is bookmarked before that.
  const listRestoredRef = useRef(false);
  // The inner dialogs (`ProjectDetail`'s delete/remove confirms, a remote card's
  // cloud-delete) report their open state through these setters. The hub shell now
  // owns Esc, so nothing local consumes the flags today; they are retained from the
  // overlay era so a future hub-level Esc guard can stand down while a dialog shows.
  const [, setDetailDialogOpen] = useState(false);
  const [, setCloudDialogOpen] = useState(false);

  // Each card reserves its own request before handle or directory resolution.
  // Only that request may publish progress or clear the card's Stop control.
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [ingestState, setIngestState] = useState<Record<string, CardIngestState>>({});
  const dragDepthRef = useRef<Map<string, number>>(new Map());
  /** Photos the open project's page is asked to lead to once; the page takes the request when it lands. */
  const [showPhotos, setShowPhotos] = useState<ProjectShowPhotosRequest | null>(null);
  const ingestOwnersRef = useRef<Map<string, CardIngestRequest>>(new Map());
  const [dropLanding, setDropLanding] = useState<DropLanding | null>(null);
  const queuedDrops = useSyncExternalStore(subscribeDropProjectRequest, getPendingDropProjectCount);
  const dropLandingSequenceRef = useRef(0);
  // Whether the browser has agreed to keep this origin's storage (`null` = the
  // API is absent, so there is nothing to ask). The Library described itself as
  // "durable" over an origin the app had never once asked the browser to keep —
  // Chromium may clear it under storage pressure and Safari expires it after a
  // period without interaction. `persistOutcome` carries only the transition.
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [persistOutcome, setPersistOutcome] = useState('');
  const persistRequestInFlightRef = useRef(false);
  const focusAfterFailedLandingRef = useRef(false);
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => { isMountedRef.current = false; };
  }, []);
  // Keep the grid entry that opened the detail view so returning with the Back
  // button (or Esc) resumes the user's keyboard position rather than restarting
  // at the hub rail. Search jumps use the same selected id, so they get the same
  // predictable return target when that card is present in the current filter.
  const returnFocusProjectIdRef = useRef<string | null>(null);
  const returnFocusEmptyActionRef = useRef(false);
  const sectionRootRef = useRef<HTMLDivElement>(null);

  const isCurrentIngest = (request: CardIngestRequest) =>
    ingestOwnersRef.current.get(request.projectId) === request
    && useLibraryStore.getState().projects.some((candidate) => candidate.id === request.projectId);

  const releaseIngest = (request: CardIngestRequest) => {
    if (ingestOwnersRef.current.get(request.projectId) !== request) return;
    ingestOwnersRef.current.delete(request.projectId);
    setIngestState((current) => {
      if (ingestOwnersRef.current.has(request.projectId)) return current;
      const next = { ...current };
      delete next[request.projectId];
      return next;
    });
  };

  const stopIngest = (projectId: string) => {
    const request = ingestOwnersRef.current.get(projectId);
    if (!request || request.controller.signal.aborted) return;
    request.controller.abort();
    if (request.phase === 'preparing') {
      const published = isCurrentIngest(request) && publishImportResult(request.resultTicket, { kind: 'incomplete', resolvedTotal: null,
        stopped: true, reason: PROJECT_IMPORT_RESULT_COPY.beforeAdding, scanLimitReached: request.scanLimitReached });
      releaseIngest(request);
      if (!published) projectImportFeedback(() => actions?.showToast(PROJECT_CARD_COPY.importStoppedBeforeAdding, 'info'));
    } else {
      request.phase = 'stopping';
      setIngestState((current) => {
        if (ingestOwnersRef.current.get(projectId) !== request) return current;
        const existing = current[projectId];
        return existing ? { ...current, [projectId]: { ...existing, phase: 'stopping' } } : current;
      });
    }
  };

  useLayoutEffect(() => {
    const presentIds = new Set(projects.map((project) => project.id));
    const removedIds: string[] = [];
    for (const [projectId, request] of ingestOwnersRef.current) {
      if (presentIds.has(projectId)) continue;
      request.controller.abort();
      ingestOwnersRef.current.delete(projectId);
      removedIds.push(projectId);
    }
    if (removedIds.length > 0) {
      setIngestState((current) => {
        const next = { ...current };
        for (const projectId of removedIds) {
          if (!ingestOwnersRef.current.has(projectId)) delete next[projectId];
        }
        return next;
      });
    }
  }, [projects]);

  useLayoutEffect(() => () => {
    for (const request of ingestOwnersRef.current.values()) {
      request.detached = true;
      request.controller.abort();
    }
    ingestOwnersRef.current.clear();
  }, []);

  const handleCardDragEnter = (projectId: string, event: DragEvent<HTMLDivElement>) => {
    if (!dataTransferHasFiles(event)) {
      return;
    }
    event.preventDefault();
    const depth = (dragDepthRef.current.get(projectId) ?? 0) + 1;
    dragDepthRef.current.set(projectId, depth);
    setDropTargetId(projectId);
  };

  const handleCardDragOver = (projectId: string, event: DragEvent<HTMLDivElement>) => {
    // Only claim the drag (and thus allow a drop) for file payloads — plain card
    // clicks never enter here, so this cannot interfere with card-open.
    if (!dataTransferHasFiles(event)) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    if (dropTargetId !== projectId) {
      setDropTargetId(projectId);
    }
  };

  const handleCardDragLeave = (projectId: string, event: DragEvent<HTMLDivElement>) => {
    if (!dataTransferHasFiles(event)) {
      return;
    }
    const depth = (dragDepthRef.current.get(projectId) ?? 1) - 1;
    if (depth <= 0) {
      dragDepthRef.current.delete(projectId);
      setDropTargetId((current) => (current === projectId ? null : current));
    } else {
      dragDepthRef.current.set(projectId, depth);
    }
  };

  const handleCardDrop = (projectId: string, event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    // The grid sits inside #canvas-workspace, whose own onDrop opens files as
    // tabs — without this, a card drop is double-handled by both.
    event.stopPropagation();
    dragDepthRef.current.delete(projectId);
    setDropTargetId((current) => (current === projectId ? null : current));
    // Read files + start getAsFileSystemHandle() synchronously — the DataTransfer
    // and its items are invalidated the moment this handler returns (CanvasView
    // onDrop discipline).
    const files = Array.from(event.dataTransfer.files ?? []);
    const fileItems = Array.from(event.dataTransfer.items ?? []).filter((item) => item.kind === 'file');

    if (files.length === 0 && fileItems.length === 0) {
      return;
    }

    const unreadable = unreadablePhotosRefusal(allProjects.find(candidate => candidate.id === projectId));
    if (unreadable) {
      actions?.showToast(unreadable, 'info');
      return;
    }
    if (ingestOwnersRef.current.has(projectId)) {
      actions?.showToast(PROJECT_CARD_COPY.importBusy, 'info');
      return;
    }
    const request: CardIngestRequest = {
      projectId,
      controller: new AbortController(),
      phase: 'preparing',
      resultTicket: captureImportResult(projectId, 'card-drop'),
      scanLimitReached: false,
    };
    ingestOwnersRef.current.set(projectId, request);
    setIngestState((current) => ingestOwnersRef.current.get(projectId) === request
      ? { ...current, [projectId]: { phase: 'preparing', progress: null } }
      : current);
    try {
      const handlePromises = fileItems.map((item) => getHandleFromDataTransferItem(item));
      void runIngest(request, files, handlePromises);
    } catch {
      const published = isCurrentIngest(request) && publishImportResult(request.resultTicket, { kind: 'incomplete', resolvedTotal: null,
        stopped: false, reason: PROJECT_IMPORT_RESULT_COPY.preparationFailed, scanLimitReached: request.scanLimitReached });
      releaseIngest(request);
      if (!published) projectImportFeedback(() => actions?.showToast(DROP_SOURCE_READ_FAILED, 'error'));
    }
  };

  /**
   * Resolves a card drop into {@link IngestSource}s and streams them onto the
   * project via the lazily-imported `bulkIngest` module — the drag-drop-onto-
   * projects surface the IMP7 rejection blocked and the cpu-decode survey now
   * unlocks (bulkIngest decodes on the CPU only, never touching the GL compositor).
   * Chromium drops resolve re-grantable handles within the project scan cap;
   * Safari/Firefox fall back to the plain `File` objects, which
   * bulkIngest persists via its snapshot path. One aggregate toast, grid stays put.
   */
  const runIngest = async (
    request: CardIngestRequest,
    files: File[],
    handlePromises: Array<Promise<FileSystemFileHandle | FileSystemDirectoryHandle | null>>,
  ): Promise<void> => {
    const sources: IngestSource[] = [];
    const handledNames = new Set<string>();
    const handledFileIndices = new Set<number>();
    const written: { id: string; fileName?: string }[] = [];
    const unreadableFiles: UnreadableDirectoryFile[] = [];
    // Said with the one summary at the end; toasts of their own only when no result can show.
    const folderNotes: string[] = [];
    const publish = (settlement: ProjectImportSettlement): boolean => {
      const published = publishImportResult(request.resultTicket, { ...settlement, folderNotes });
      if (!published) for (const note of folderNotes) projectImportFeedback(() => actions?.showToast(note, 'info'));
      return published;
    };
    const skippedImages: PreSkippedImportFile[] = [];
    let scanned = 0;
    let skippedDirectoriesAtMaxDepth = 0;
    let unreadableDirectories = 0;
    let resolvingSources = true;
    const readingOver = beginFolderReading();
    let detachedReported = false;
    // Unmount detaches an in-flight card drop before aborting it, so the person still learns where it stopped.
    const reportDetached = (added: number) => {
      if (!request.detached || detachedReported) return;
      detachedReported = true;
      const projectName = request.resultTicket?.projectName.text
        ?? useLibraryStore.getState().projects.find((candidate) => candidate.id === request.projectId)?.name;
      projectImportFeedback(() => actions?.showToast(
        PROJECTS_SECTION_COPY.importStoppedOnLeave(projectName, added),
        'info',
      ));
    };
    const abortIfStale = () => {
      if (!isCurrentIngest(request) || request.controller.signal.aborted) {
        reportDetached(0);
        return true;
      }
      return false;
    };
    try {
      if (handlePromises.length > 0) {
        const handles = await Promise.all(handlePromises);
        if (abortIfStale()) return;
        let skippedFolderImageReason: ((name: string) => string | null) | null = null;
        if (handles.some((handle) => handle?.kind === 'directory')) {
          ({ skippedFolderImageReason } = await import('@/lib/library/bulkIngestSummary'));
          if (abortIfStale()) return;
        }
        const acceptFolderFile = (name: string): boolean => {
          if (isIngestableFileName(name)) return true;
          const reason = skippedFolderImageReason?.(name) ?? null;
          if (reason) skippedImages.push({ name, reason });
          return false;
        };
        const alignedFiles = handles.length === files.length;
        for (let index = 0; index < handles.length; index += 1) {
          if (abortIfStale()) return;
          const handle = handles[index];
          if (!handle) continue;
          if (handle.kind === 'file') {
            try {
              const file = await handle.getFile();
              if (abortIfStale()) return;
              sources.push({ file, handle });
              handledNames.add(handle.name);
              if (alignedFiles) handledFileIndices.add(index);
            } catch (error) {
              if (abortIfStale()) return;
              // Unreadable handle — let the plain-File fallback cover it if present; otherwise record the failure.
              if (!files.some((file) => file.name === handle.name)) {
                unreadableFiles.push({ name: handle.name, path: handle.name, error });
              }
            }
          } else if (handle.kind === 'directory') {
            if (alignedFiles) handledFileIndices.add(index);
            if (handle.name) handledNames.add(handle.name);
            const scan = await scanOpenableFilesInDirectory(handle, acceptFolderFile, {
              maxDepth: PROJECT_DIRECTORY_SCAN_MAX_DEPTH,
              maxFiles: PROJECT_FOLDER_SCAN_MAX_FILES,
              signal: request.controller.signal,
              onProgress: (found) => {
                const done = scanned + found;
                setIngestState((current) => ingestOwnersRef.current.get(request.projectId) === request
                  ? { ...current, [request.projectId]: { phase: 'preparing', progress: { done, total: null } } }
                  : current);
              },
            }).catch(() => null);
            if (abortIfStale()) return;
            if (scan === null) {
              const published = publish({ kind: 'incomplete', resolvedTotal: null, stopped: false,
                reason: PROJECT_IMPORT_RESULT_COPY.preparationFailed, scanLimitReached: request.scanLimitReached });
              if (!published) projectImportFeedback(() => actions?.showToast(DROP_SOURCE_READ_FAILED, 'error'));
              return;
            }
            const { entries } = scan;
            skippedDirectoriesAtMaxDepth += scan.skippedDirectoriesAtMaxDepth;
            unreadableDirectories += scan.unreadableDirectories;
            unreadableFiles.push(...scan.unreadableFiles);
            // The walk stops at the cap without enumerating what is past it, so
            // the ingest summary cannot report those files even as skipped.
            if (folderScanWasTruncated(entries.length, PROJECT_FOLDER_SCAN_MAX_FILES)) {
              request.scanLimitReached = true;
              folderNotes.push(folderScanLimitNotice('ingest', PROJECT_FOLDER_SCAN_MAX_FILES));
            }
            scanned += entries.length;
            for (const entry of entries) {
              // Nested folder entries are not top-level DataTransfer files; adding their basenames to
              // `handledNames` would skip a co-dropped loose file that shares the same filename.
              sources.push({ file: entry.file, handle: entry.handle });
            }
          }
        }
      }

      // Safari/Firefox (no handle API) and any file a handle did not already cover.
      // Pass all remaining dropped files to `ingestFilesToProject` so unsupported files
      // (such as camera RAW) are reported consistently with `ProjectDetail.tsx`.
      for (let index = 0; index < files.length; index += 1) {
        const file = files[index]!;
        if (!handledFileIndices.has(index) && !handledNames.has(file.name)) {
          sources.push({ file });
        }
      }

      if (abortIfStale()) return;
      if (skippedDirectoriesAtMaxDepth > 0) {
        folderNotes.push(folderScanDepthNotice(skippedDirectoriesAtMaxDepth, PROJECT_DIRECTORY_SCAN_MAX_DEPTH));
      }
      if (unreadableDirectories > 0) {
        folderNotes.push(folderScanUnreadableSubfoldersNotice(unreadableDirectories));
      }
      const unreadablePreSkipped: PreSkippedImportFile[] = unreadableFiles.length > 0
        ? await (async () => {
          const { classifyError } = await import('@/lib/library/bulkIngestSummary');
          return unreadableFiles.map((entry) => ({ name: entry.name, reason: classifyError(entry.error) }));
        })()
        : [];
      const preSkipped: PreSkippedImportFile[] = [...unreadablePreSkipped, ...skippedImages];
      if (abortIfStale()) return;
      if (sources.length === 0 && preSkipped.length === 0) {
        const published = publish({ kind: 'incomplete', resolvedTotal: 0, stopped: false,
          reason: PROJECT_IMPORT_RESULT_COPY.noSources, scanLimitReached: request.scanLimitReached });
        if (!published) projectImportFeedback(() => actions?.showToast(PROJECT_CARD_COPY.importUnsupported, 'error'));
        return;
      }

      resolvingSources = false;
      const { ingestFilesToProject, ingestSummaryToast } = await import('@/lib/library/bulkIngest');
      if (abortIfStale()) return;
      let rawSummary: IngestSummary;
      if (sources.length > 0) {
        request.phase = 'adding';
        setIngestState((current) => ingestOwnersRef.current.get(request.projectId) === request
          ? { ...current, [request.projectId]: { phase: 'adding', progress: { done: 0, total: sources.length } } }
          : current);
        const existingDocuments = useLibraryStore.getState().projects.find((candidate) => candidate.id === request.projectId)?.documents;
        readingOver();
        rawSummary = await ingestFilesToProject(
          sources,
          request.projectId,
          { addDocumentToProject, addDocumentsToProject },
          {
            existingDocuments,
            onProgress: (done, total) => {
              if (!isCurrentIngest(request)) return;
              setIngestState((current) => ingestOwnersRef.current.get(request.projectId) === request
                ? { ...current, [request.projectId]: { phase: request.phase, progress: { done, total } } }
                : current);
            },
            onWritten: (entries) => {
              for (const entry of entries) written.push({ id: entry.ref.id, ...(entry.fileName ? { fileName: entry.fileName } : {}) });
            },
            signal: request.controller.signal,
          },
        );
      } else {
        rawSummary = { added: 0, skipped: [], total: 0, stopped: false };
      }
      const summary = mergePreSkippedSummary(rawSummary, preSkipped);
      // A photo already in the project, or one read before a stop or full storage, may have had its stored record set upright, which no store write mirrors.
      if ((summary.alreadyInProject ?? 0) > 0 || summary.stopped) void refreshCachedProjectFromStorage(request.projectId);

      if (isCurrentIngest(request)) {
        const published = publish({
          kind: 'returned', summary, sources,
          ...(preSkipped.length > 0 ? { preSkippedCount: preSkipped.length } : {}),
          scanLimitReached: request.scanLimitReached,
          ...(written.length > 0 && summary.added > 0 ? { written } : {}),
        });
        if (!published) {
          projectImportFeedback(() => actions?.showToast(
            ingestSummaryToast(summary, request.resultTicket?.projectName.text),
            summary.stopped ? 'info' : summary.added > 0 ? 'success' : 'error',
          ));
        }
      } else if (request.detached) {
        reportDetached(summary.added);
      }
    } catch {
      if (isCurrentIngest(request)) {
        const published = publish({ kind: 'incomplete', resolvedTotal: resolvingSources ? null : sources.length,
          stopped: request.controller.signal.aborted, reason: resolvingSources ? PROJECT_IMPORT_RESULT_COPY.preparationFailed : PROJECT_IMPORT_RESULT_COPY.importFailed,
          scanLimitReached: request.scanLimitReached });
        if (!request.controller.signal.aborted && !published) projectImportFeedback(() => actions?.showToast(resolvingSources ? DROP_SOURCE_READ_FAILED : PROJECT_CARD_COPY.importFailed, 'error'));
      } else if (request.detached) {
        reportDetached(written.length);
      }
    } finally {
      readingOver();
      releaseIngest(request);
    }
  };

  const importFolder = async (): Promise<void> => {
    if (!actions || !canImportFolder || importingFolder) return;
    setImportingFolder(true);
    try {
      await pickFolderAsProject(actions);
    } finally {
      setImportingFolder(false);
    }
  };

  // Stage sources before publishing the new project so a failed import or a
  // switch to tabs during staging leaves no empty project behind.
  const startDropProject = async (drop: DropProjectRequest) => {
    // A granted folder's files hold no bytes until the import reads them: grey tiles until each stored thumbnail.
    const previews = drop.folderSource ? createDropPreviews(drop.files, null) : createDropPreviews(drop.files);
    try {
      await landDrop(drop, previews);
    } finally {
      previews.releaseAll();
    }
  };
  const landDrop = async (drop: DropProjectRequest, previews: DropPreviews) => {
    void ProjectDetailLazy.preload();
    const landingId = ++dropLandingSequenceRef.current;
    const reservation = reserveDropProjectName({
      folderName: drop.folderName,
      now: new Date(),
      existingNames: useLibraryStore.getState().projects.map((project) => project.name),
    });
    const controller = new AbortController();
    let publishedId: string | null = null;
    let switchedToTabs = false;
    const clearLanding = () => setDropLanding((current) => (current?.id === landingId ? null : current));
    const landingFailed = () => {
      focusAfterFailedLandingRef.current = true;
      clearLanding();
    };
    const openInTabs = () => {
      if (switchedToTabs) return;
      switchedToTabs = true;
      controller.abort();
      previews.releaseAll();
      if (publishedId !== null && useAgentWorkspaceStore.getState().hubAskProjectId === publishedId) {
        useAgentWorkspaceStore.getState().retireHubProjectAsk();
      }
      clearLanding();
      drop.openInTabs();
    };
    const stop = () => {
      controller.abort();
      setDropLanding((current) => (current?.id === landingId && current.phase === 'adding'
        ? { ...current, phase: 'stopping' }
        : current));
    };
    const folderNotes = drop.folderScan?.notes ?? [];
    const withNotes = (message: string) => joinFolderNotes(message, folderNotes);
    const toastAction = { label: START_SECTION_COPY.openInTabs, run: openInTabs };
    setDropLanding({
      id: landingId, projectId: null, name: reservation.name, total: drop.files.length, done: 0,
      omitted: drop.omitted ?? 0, added: 0, phase: 'adding', stop, openInTabs,
      tiles: drop.files.slice(0, DROP_PREVIEW_LIMIT).map((file, index) => ({ name: file.name, preview: previews.urls[index] ?? null, thumbnail: null })),
      skipped: new Set<number>(),
    });
    // A written photo's stored thumbnail replaces the dropped file on its tile, which frees the file's URL.
    const showStoredThumbnails = (written: readonly { ref: LibraryDocumentRef; fileName?: string }[]) => {
      const stored = written.flatMap((entry) => {
        const index = entry.fileName === undefined ? -1 : previews.claim(entry.fileName);
        return index >= 0 && index < DROP_PREVIEW_LIMIT && entry.ref.thumbnail ? [[index, entry.ref.thumbnail] as const] : [];
      });
      if (stored.length === 0) return;
      setDropLanding((current) => {
        if (current?.id !== landingId) return current;
        const tiles = [...current.tiles];
        for (const [index, thumbnail] of stored) tiles[index] = { ...tiles[index]!, preview: null, thumbnail };
        return { ...current, tiles };
      });
      for (const [index] of stored) previews.release(index);
    };

    const staged: LibraryDocumentRef[] = [];
    // Pixels saved for photos without a file handle; reclaimed if the project is never saved.
    const receipts: AuthoritativeSavedProjectDocumentSnapshot[] = [];
    const sources: IngestSource[] = dropIngestSources(drop);
    const folderSource = dropProjectFolderSource(drop);
    let bulkIngest: typeof import('@/lib/library/bulkIngest') | null = null;
    const abandon = async () => {
      reservation.release();
      if (bulkIngest && receipts.length > 0) await bulkIngest.discardIngestedSnapshots(receipts.splice(0));
    };
    let summary: IngestSummary;
    try {
      bulkIngest = await import('@/lib/library/bulkIngest');
      // The project id is not known yet: the import writes into the staging list instead. The list
      // refuses what one project could not hold, so the import stops with its own sentence and
      // reclaims the pixels of the photos past the limit.
      const stage = async (_projectId: string, refs: readonly LibraryDocumentRef[]) => {
        if (staged.length + refs.length > MAX_LIBRARY_PROJECT_DOCUMENTS) throw new Error(LIBRARY_PROJECT_DOCUMENT_LIMIT_MESSAGE);
        staged.push(...refs);
      };
      summary = await bulkIngest.ingestFilesToProject(sources, DROP_STAGING_PROJECT_ID, {
        addDocumentToProject: (projectId, ref) => stage(projectId, [ref]),
        addDocumentsToProject: stage,
      }, {
        signal: controller.signal,
        onProgress: (done, _total, added) => setDropLanding((current) => (current?.id === landingId && current.phase === 'adding'
          ? { ...current, done, ...(added ? {} : { skipped: new Set([...current.skipped, done - 1]) }) }
          : current)),
        onWritten: (written) => {
          for (const entry of written) if (entry.receipt) receipts.push(entry.receipt);
          showStoredThumbnails(written);
        },
      });
    } catch {
      await abandon();
      if (switchedToTabs) return;
      landingFailed();
      projectImportFeedback(() => actions?.showToast(START_SECTION_COPY.dropProjectFailed, 'error', toastAction));
      return;
    }
    // Chose tabs while the photos were being read: no project, and no pixels kept for it.
    if (switchedToTabs) {
      await abandon();
      return;
    }
    const dropPreSkipped = drop.preSkipped ?? [];
    summary = mergePreSkippedSummary(summary, dropPreSkipped);
    if (staged.length === 0) {
      await abandon();
      landingFailed();
      if ((controller.signal.aborted || summary.stopped) && !summary.storageFull) {
        projectImportFeedback(() => actions?.showToast(START_SECTION_COPY.dropProjectStoppedEmpty, 'info', toastAction));
      } else {
        projectImportFeedback(() => actions?.showToast(withNotes(dropProjectNothingReadNotice(summary)), 'error', toastAction));
      }
      return;
    }

    setDropLanding((current) => (current?.id === landingId ? { ...current, phase: 'saving' } : current));
    let project: LibraryProject;
    try {
      project = folderSource
        ? await useLibraryStore.getState().createProject(reservation.name, staged, reservation, { folderSource })
        : await useLibraryStore.getState().createProject(reservation.name, staged, reservation);
    } catch (error) {
      const cause = await bulkIngest.ingestSaveFailureSentence(error, new TextEncoder().encode(JSON.stringify(staged)).byteLength);
      await abandon();
      landingFailed();
      projectImportFeedback(() => actions?.showToast(cause ? `${START_SECTION_COPY.dropProjectFailedLead} ${cause}` : START_SECTION_COPY.dropProjectFailed, 'error', toastAction));
      return;
    }
    reservation.release();
    publishedId = project.id;
    const added = staged.length;
    const savedNotice = START_SECTION_COPY.dropProjectAdded(added, project.name);
    // The person chose tabs during the save itself: the project is complete, so it stays, but they
    // are not taken to it.
    if (switchedToTabs) {
      projectImportFeedback(() => actions?.showToast(withNotes(savedNotice), 'success'));
      return;
    }

    // Every staged photo was saved, so the import's own count is the project's count.
    const scanLimitReached = drop.folderScan?.limitReached ?? false;
    const partial = added < summary.total || summary.skipped.length > 0 || summary.stopped || scanLimitReached || folderNotes.length > 0;
    let reviewable = false;
    if (partial) {
      const route = drop.folderScan ? 'folder' : 'detail-drop';
      reviewable = publishImportResult(captureImportResult(project.id, route), {
        kind: 'returned', summary, sources,
        ...(dropPreSkipped.length > 0 ? { preSkippedCount: dropPreSkipped.length } : {}),
        scanLimitReached, folderNotes,
      });
    }
    const navigation = useLibraryStore.getState();
    const stillOnProjects = useEditorStore.getState().hubOpen && navigation.hubSection === 'projects'
      && navigation.hubProjectId === null && lifecycleViewRef.current === 'active';
    // A queued drop takes over the banner. A person elsewhere stays there, with the save reported by toast.
    if (getPendingDropProjectCount() > 0 || !stillOnProjects) {
      clearLanding();
      const message = partial ? bulkIngest.ingestSummaryToast(summary, project.name, reviewable) : savedNotice;
      projectImportFeedback(() => actions?.showToast(withNotes(message), partial ? 'info' : 'success', toastAction));
      return;
    }
    // The project page opens with the summary standing on it (with Open in Tabs), so a toast would say it twice.
    if (partial && !reviewable) projectImportFeedback(() => actions?.showToast(withNotes(bulkIngest.ingestSummaryToast(summary)), 'info', toastAction));
    else if (!partial) projectImportFeedback(() => actions?.showToast(savedNotice, 'success', toastAction));
    setShowPhotos({ projectId: project.id, ids: staged.map(ref => ref.id) });
    navigation.selectHubProject(project.id);
    setDropLanding((current) => (current?.id === landingId
      ? { ...current, projectId: project.id, name: project.name, added, phase: 'returned' }
      : current));
  };
  const startDropProjectRef = useRef(startDropProject);
  useLayoutEffect(() => { startDropProjectRef.current = startDropProject; });
  // The drop can land while this section is still loading the Library, so the
  // request waits in `hubDropProject` until the projects are known.
  useEffect(() => {
    if (!hydrated) return;
    const take = () => { void processNextDropProject(startDropProjectRef.current); };
    const unsubscribe = subscribeDropProjectRequest(take);
    take();
    return unsubscribe;
  }, [hydrated]);
  // Transitions the drop banner to `landed` once the saved project commits to the store,
  // leaving the full-width project grid ready without auto-selecting tiles or opening Ask.
  useEffect(() => {
    if (dropLanding?.phase !== 'returned') return;
    const project = allProjects.find((candidate) => candidate.id === dropLanding.projectId);
    if (!project) return;
    setDropLanding({ ...dropLanding, phase: 'landed' });
  }, [allProjects, dropLanding]);
  useEffect(() => {
    if (dropLanding?.phase === 'landed' && dropLanding.projectId !== null && hubProjectId !== dropLanding.projectId) setDropLanding(null);
  }, [dropLanding, hubProjectId]);

  useEffect(() => {
    if (hydrationStatus === 'loading' && !hydrated) {
      void hydrateLibrary();
    }
  }, [hydrated, hydrationStatus, hydrateLibrary]);

  // Read only. `requestBrowserStoragePersistence` is never called from an effect:
  // Firefox raises a permission prompt, and a prompt on hub load would be worse
  // than the sentence this replaces.
  useEffect(() => {
    let cancelled = false;
    void browserStoragePersisted().then((value) => {
      if (!cancelled) {
        // Never let a stale initial `false` overwrite a grant received while the read was in flight.
        setPersisted((current) => (current === true ? true : value));
      }
    });
    const unsubscribe = onProjectsKeptAfterSave(() => setPersisted(true));
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  // The color-filter row renders only tags actually in use (plus "All" only when
  // ≥1 tag is used) — no dead swatches for colors no project carries.
  const usedColorTags = usedProjectColorTags(projects);
  useEffect(() => {
    // Before the Library is read every tag looks unused, which would drop a filter being restored.
    if (hydrated) setColorFilter((current) => reconcileProjectColorFilter(current, usedColorTags));
  }, [hydrated, usedColorTags]);
  // Status and color filters narrow only the rendered view (AND between groups);
  // probes and project actions always read the full active `projects` list.
  const sortOrder = effectiveProjectSortOrder(chosenSortOrder, summary);
  const statusRank = useMemo(() => projectStatusRankMap(projects, statuses), [projects, statuses]);
  const findOffered = projects.length > FIND_FROM_PROJECTS || find !== '';
  const nameFound = useMemo(() => {
    const words = foldSearchText(find).split(' ').filter(Boolean);
    return (name: string) => words.every(word => foldSearchText(name).includes(word));
  }, [find]);
  const visibleProjects = useMemo(
    () => pinnedFirst(filterProjectsByStatus(
      filterProjectsByColor(sortProjects(projects, sortOrder, statusRank), colorFilter),
      statuses,
      statusFilter,
    ), pins).filter(project => nameFound(project.name)),
    [projects, sortOrder, statusRank, colorFilter, statuses, statusFilter, pins, nameFound],
  );
  const drawnProjects = useDrawnProjects(visibleProjects);
  const colorFilterActive = colorFilter.size > 0;
  // One label among a few projects is already plain on its card; a row holding a single dot only pushed the cards down.
  const showColorFilter = usedColorTags.length > 1 || (usedColorTags.length === 1 && (projects.length > FEW_PROJECTS || colorFilterActive));
  const statusFilterActive = statusFilter.size > 0;
  const visibleRollupKinds = HUB_PROJECT_ROLLUP_KINDS.filter((kind) => summary[kind] > 0 || statusFilter.has(kind));
  const selectedProject = hubProjectId
    ? projects.find((project) => project.id === hubProjectId) ?? null
    : null;

  const listShown = hydrated && hydrationStatus !== 'error' && !selectedProject && lifecycleView === 'active';
  const listCardBoxes = function* (list: HTMLElement) {
    const createdAt = new Map(visibleProjects.map((project) => [project.id, project.createdAt]));
    for (const wrap of list.querySelectorAll<HTMLElement>('[data-project-card-wrap]')) {
      const projectId = wrap.dataset.projectCardWrap;
      const created = projectId === undefined ? undefined : createdAt.get(projectId);
      if (projectId === undefined || created === undefined) continue;
      const box = wrap.getBoundingClientRect();
      yield { projectId, createdAt: created, top: box.top, bottom: box.bottom };
    }
  };
  /** Bookmarks the first card showing. A list that is hidden or not yet restored has no place to record. */
  const captureListPlace = () => {
    const list = listScrollRef.current;
    if (!listRestoredRef.current || !list?.isConnected || list.clientHeight === 0) return;
    rememberProjectHubBrowseState({
      scrollTop: list.scrollTop,
      anchor: projectHubTopAnchor(listCardBoxes(list), list.getBoundingClientRect().top),
    });
  };
  /** Scrolls only; it never focuses or selects, so a detail return or a search target keeps the last word. */
  const restoreListPlace = () => {
    const list = listScrollRef.current;
    if (!list || list.clientHeight === 0) return;
    const bookmark = readProjectHubBrowseState();
    const anchorId = projectHubAnchorProject(bookmark.anchor, visibleProjects);
    let anchorContentTop: number | null = null;
    if (anchorId !== null) {
      const listTop = list.getBoundingClientRect().top;
      for (const box of listCardBoxes(list)) {
        if (box.projectId !== anchorId) continue;
        anchorContentTop = box.top - listTop + list.scrollTop;
        break;
      }
    }
    const top = projectHubRestoreScrollTop(bookmark, { anchorContentTop, scrollHeight: list.scrollHeight, clientHeight: list.clientHeight });
    if (list.scrollTop !== top) list.scrollTop = top;
  };
  const listPlaceRef = useRef({ capture: captureListPlace, restore: restoreListPlace });
  useLayoutEffect(() => { listPlaceRef.current = { capture: captureListPlace, restore: restoreListPlace }; });
  useLayoutEffect(() => {
    rememberProjectHubBrowseState({
      sortOrder: chosenSortOrder ?? 'updated',
      sortOrderChosen: chosenSortOrder !== null,
      colorTags: [...colorFilter],
      statusKinds: [...statusFilter],
    });
    listPlaceRef.current.capture();
  }, [chosenSortOrder, colorFilter, statusFilter]);
  // One attempt per showing of the list, once the Library is read and the cards are laid out.
  useLayoutEffect(() => {
    if (!listShown) return;
    listPlaceRef.current.restore();
    listRestoredRef.current = true;
    return () => {
      listPlaceRef.current.capture();
      listRestoredRef.current = false;
    };
  }, [listShown]);
  const selectedIngestOwner = selectedProject ? ingestOwnersRef.current.get(selectedProject.id) : undefined;
  const selectedIngestState = selectedProject ? ingestState[selectedProject.id] : undefined;
  const cardIngest: ProjectDetailCardIngest = {
    hasRequest: (projectId) => ingestOwnersRef.current.has(projectId),
    current: selectedIngestOwner && selectedIngestState ? {
      projectId: selectedIngestOwner.projectId,
      phase: selectedIngestState.phase,
      progress: selectedIngestState.progress,
      stop: () => {
        if (!isCurrentIngest(selectedIngestOwner)
          || useLibraryStore.getState().hubProjectId !== selectedIngestOwner.projectId) return;
        stopIngest(selectedIngestOwner.projectId);
      },
    } : null,
  };

  useEffect(() => {
    if (creationFocusProject.current !== hubProjectId) creationFocusProject.current = null;
    if (hubProjectId !== null) {
      returnFocusProjectIdRef.current = hubProjectId;
      return;
    }

    if (!returnFocusProjectIdRef.current && !returnFocusEmptyActionRef.current) return;
    const sectionRoot = sectionRootRef.current;
    const frame = window.requestAnimationFrame(() => {
      const projectId = returnFocusProjectIdRef.current;
      const target = projectId
        ? Array.from(window.document.querySelectorAll<HTMLButtonElement>('[data-project-card]'))
          .find((element) => element.dataset.projectCard === projectId)
        : window.document.querySelector<HTMLButtonElement>('[data-project-create-first], [data-project-create]');
      if (projectId !== null && !target) {
        returnFocusProjectIdRef.current = null;
        returnFocusEmptyActionRef.current = false;
        if (!sectionRoot || sectionRootRef.current !== sectionRoot || !sectionRoot.isConnected) return;
        if (!sectionRoot.querySelector('[data-project-grid], [data-project-filter-empty], [data-projects-empty], [data-project-create]')) return;
        const currentLibrary = useLibraryStore.getState();
        if (!useEditorStore.getState().hubOpen
          || currentLibrary.hubSection !== 'projects'
          || currentLibrary.hubProjectId !== null
          || currentLibrary.projects !== allProjects
          || currentLibrary.remoteProjects !== remoteProjects
          || !currentLibrary.projects.some((project) => project.id === projectId)) return;
        const ownerDocument = sectionRoot.ownerDocument;
        const ownerWindow = ownerDocument.defaultView;
        if (!ownerWindow || ownerDocument.visibilityState !== 'visible' || !ownerDocument.hasFocus()) return;
        if (sectionRoot.closest('[hidden], [inert], [aria-hidden="true"]') || sectionRoot.getClientRects().length === 0) return;
        const rootStyle = ownerWindow.getComputedStyle(sectionRoot);
        if (rootStyle.display === 'none' || rootStyle.visibility === 'hidden' || rootStyle.visibility === 'collapse') return;
        const activeElement = ownerDocument.activeElement;
        if (activeElement?.isConnected && activeElement !== ownerDocument.body && activeElement !== ownerDocument.documentElement) return;
        const eligible = (element: HTMLButtonElement) => {
          if (!element.isConnected || !sectionRoot.contains(element) || element.ownerDocument !== ownerDocument || element.disabled) return false;
          if (element.closest('[hidden], [inert], [aria-hidden="true"]') || element.getClientRects().length === 0) return false;
          const style = ownerWindow.getComputedStyle(element);
          return style.display !== 'none' && style.visibility !== 'hidden' && style.visibility !== 'collapse';
        };
        const fallback = [
          ...sectionRoot.querySelectorAll<HTMLButtonElement>('button[data-project-card]'),
          ...sectionRoot.querySelectorAll<HTMLButtonElement>('button[data-project-filter-reset]'),
          ...sectionRoot.querySelectorAll<HTMLButtonElement>('button[data-project-create-first], button[data-project-create]'),
        ].find(eligible);
        if (fallback) {
          try {
            fallback.focus();
          } catch {
            // A refused native focus attempt consumes this return claim.
          }
        }
        return;
      }
      target?.focus();
      if (target === window.document.activeElement) {
        returnFocusProjectIdRef.current = null;
        returnFocusEmptyActionRef.current = false;
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [hubProjectId, allProjects, projects, remoteProjects, visibleProjects]);

  const handleDeleted = ({ deletedProjectId }: { deletedProjectId: string }) => {
    const target = projectDeletionFocusTarget(visibleProjects.map((project) => project.id), deletedProjectId);
    returnFocusProjectIdRef.current = target;
    returnFocusEmptyActionRef.current = target === null;
  };

  const toggleColorFilter = (tag: ProjectColorTag) => {
    setColorFilter((current) => {
      const next = new Set(current);
      if (next.has(tag)) {
        next.delete(tag);
      } else {
        next.add(tag);
      }
      return next;
    });
  };

  // A filter control that is focused when pressed may remove itself ("Show all", a pressed chip at 0).
  // The claim names it; the next commit hands focus to a control that stays, unless focus moved on.
  const filterFocusClaimRef = useRef<HTMLElement | null>(null);
  const claimFilterFocus = (control: HTMLElement) => {
    filterFocusClaimRef.current = control.ownerDocument.activeElement === control ? control : null;
  };
  useLayoutEffect(() => {
    const claimed = filterFocusClaimRef.current;
    if (!claimed) return;
    filterFocusClaimRef.current = null;
    if (claimed.isConnected) return;
    const sectionRoot = sectionRootRef.current;
    if (!sectionRoot?.isConnected) return;
    const ownerDocument = sectionRoot.ownerDocument;
    const activeElement = ownerDocument.activeElement;
    if (activeElement?.isConnected && activeElement !== ownerDocument.body && activeElement !== ownerDocument.documentElement) return;
    const target = [
      'button[data-project-status-chip]',
      'button[data-project-color-chip]',
      'button[data-project-card]',
      '[data-project-sort] button',
    ].map((selector) => sectionRoot.querySelector<HTMLButtonElement>(`${selector}:not(:disabled)`))
      .find((element) => element !== null);
    target?.focus();
  });

  const toggleStatusFilter = (kind: HubProjectRollupKind) => {
    setStatusFilter((current) => {
      const next = new Set(current);
      if (next.has(kind)) {
        next.delete(kind);
      } else {
        next.add(kind);
      }
      return next;
    });
  };

  const clearAllFilters = () => {
    setColorFilter(new Set());
    setStatusFilter(new Set());
    setFind('');
  };

  // Roving 2D keyboard navigation across project cards: one Tab stop for the grid,
  // while Arrow keys, Home, and End move across rows and columns.
  const projectGridRef = useRef<HTMLDivElement>(null);
  const [activeProjectCardId, setActiveProjectCardId] = useState<string | null>(null);
  const rovingProjectId = visibleProjects.some((project) => project.id === activeProjectCardId)
    ? activeProjectCardId
    : visibleProjects[0]?.id ?? null;

  const handleProjectCardKeyDown = (projectId: string, event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) {
      return;
    }
    const currentIndex = visibleProjects.findIndex((candidate) => candidate.id === projectId);
    if (currentIndex < 0) return;
    const columns = inferGridColumnsFromContainer(projectGridRef.current, ':scope > [data-project-card-wrap]', 1);
    const nextIndex = nextGridIndex(event.key, currentIndex, visibleProjects.length, columns);
    if (nextIndex === null) return;
    event.preventDefault();
    const nextProject = visibleProjects[nextIndex];
    if (!nextProject) return;
    setActiveProjectCardId(nextProject.id);
    const target = Array.from(projectGridRef.current?.querySelectorAll<HTMLButtonElement>('button[data-project-card]') ?? [])
      .find((card) => card.dataset.projectCard === nextProject.id);
    target?.focus();
  };

  // A first project is published only once its photos are read, so an import in flight is not an
  // empty Library: its progress strip stands alone instead of beside "No projects yet".
  const landingInFlight = dropLanding?.phase === 'adding' || dropLanding?.phase === 'stopping' || dropLanding?.phase === 'saving';
  const ingestUnloadGuarded = Object.keys(ingestState).length > 0 || landingInFlight || importingFolder;
  useEffect(() => (ingestUnloadGuarded ? registerUnloadGuard(() => true) : undefined), [ingestUnloadGuarded]);
  const asList = longList && chosenView === 'list' && !homeFailed;
  const stopSelecting = () => {
    setSelecting(null);
    selectAnchor.current = null;
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active === null || active === document.body) document.querySelector<HTMLElement>('[data-projects-select], button[data-project-card][tabindex="0"], [data-project-create]')?.focus();
    });
  };
  /** Shift extends from the last one pressed, over what the list shows now. */
  const toggleSelected = (projectId: string, range: boolean) => {
    const next = new Set(selecting);
    const ids = visibleProjects.map((project) => project.id);
    const from = range && selectAnchor.current !== null ? ids.indexOf(selectAnchor.current) : -1;
    const to = ids.indexOf(projectId);
    if (from >= 0 && to >= 0) for (const id of ids.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(id);
    else if (next.has(projectId)) next.delete(projectId);
    else next.add(projectId);
    selectAnchor.current = projectId;
    setSelecting(next);
  };
  const cardExtras = (project: LibraryProject): ProjectCardMenuExtra[] => {
    const pinned = projectIsPinned(pins, project);
    return [
      ...(longList || pinned ? [{ key: 'pin', icon: Pin, label: pinned ? PROJECT_CARD_COPY.unpin : PROJECT_CARD_COPY.pin,
        onSelect: () => { if (!setProjectPinned(project, !pinned)) actions?.showToast(PROJECT_CARD_COPY.pinFailed, 'error'); } }] : []),
      { key: 'duplicate-setup', icon: Copy, label: PROJECT_CARD_COPY.duplicateSetup, opensDialog: true,
        onSelect: (opener) => { rememberDialogOpener(opener); setSetupFrom(project); } },
    ];
  };
  const hasNothing = projects.length === 0 && remoteProjects.length === 0 && closedProjects.length === 0 && !landingInFlight;
  const importFolderButton = (
    <Tooltip content={canImportFolder ? PROJECTS_SECTION_COPY.importFolderHint(PROJECT_FOLDER_SCAN_MAX_FILES) : PROJECTS_SECTION_COPY.importFolderUnavailable} side="bottom"><button aria-busy={importingFolder || undefined} aria-disabled={!canImportFolder || importingFolder || undefined}
      className={PRIMARY}
      data-project-import-folder="true"
      onClick={() => void importFolder()}
      type="button">
      <ImportFolder className="h-4 w-4" />
      {importingFolder ? PROJECTS_SECTION_COPY.importingFolder : PROJECTS_SECTION_COPY.importFolder}
    </button></Tooltip>
  );
  const createEmptyAction = (label: string): HubEmptyAction => ({
    'aria-busy': creation.pending,
    'data-project-create-first': 'true',
    disabled: creation.busy,
    icon: NewGroup,
    label: creation.pending ? PROJECT_CREATE_COPY.creating : label,
    onClick: event => creation.begin(event.currentTarget),
    title: creation.busy ? PROJECT_CREATE_COPY.creating : undefined,
  });
  // The photos landing take the page over, so the button that chose them is gone; a failure gives focus to its successor.
  useLayoutEffect(() => {
    if (dropLanding !== null || !focusAfterFailedLandingRef.current) return;
    focusAfterFailedLandingRef.current = false;
    const sectionRoot = sectionRootRef.current;
    const active = sectionRoot?.ownerDocument.activeElement;
    if (!sectionRoot || active && active !== sectionRoot.ownerDocument.body) return;
    sectionRoot.querySelector<HTMLButtonElement>('[data-project-import-folder-first], [data-project-import-folder], [data-project-create]:not(:disabled)')?.focus();
  }, [dropLanding]);
  const keepOnDevice = () => {
    if (persistRequestInFlightRef.current) return;
    persistRequestInFlightRef.current = true;
    setPersistOutcome('');
    void requestBrowserStoragePersistence()
      .then((granted) => {
        if (!isMountedRef.current) return;
        setPersisted(granted);
        setPersistOutcome(granted ? LIBRARY_STORAGE_COPY.keepGranted : LIBRARY_STORAGE_COPY.keepRefused);
      })
      .catch(() => {
        if (!isMountedRef.current) return;
        setPersisted(false);
        setPersistOutcome(LIBRARY_STORAGE_COPY.keepRefused);
      })
      .finally(() => {
        persistRequestInFlightRef.current = false;
      });
  };
  // The section title and count live in ProjectHub's top bar. This row holds only the scope switch
  // (once archived or deleted projects exist) and the right-aligned Active grid actions.
  const projectsReady = !(hydrationStatus === 'loading' && !hydrated) && hydrationStatus !== 'error';
  const showProjectActions = projectsReady && !hasNothing && lifecycleView === 'active';
  const lifecycleCounts = { archived: projectsInView(allProjects, 'archived').length, deleted: projectsInView(allProjects, 'deleted').length };
  const showLifecycleNav = projectsReady && (lifecycleView !== 'active' || lifecycleCounts.archived > 0 || lifecycleCounts.deleted > 0);
  const lifecycleCount = lifecycleView === 'active' ? 0 : lifecycleCounts[lifecycleView];
  // The first import runs with no project yet: a lone 0 beside the title would say nothing.
  const projectsHeaderCount = !selectedProject && showProjectActions && projects.length + remoteProjects.length > 0
    ? PROJECTS_SECTION_COPY.projectCountLabel(visibleProjects.length, projects.length, remoteProjects.length)
    // Archived and Recently deleted count their own rows; an empty one says so in its pane.
    : !selectedProject && projectsReady && lifecycleView !== 'active' && lifecycleCount > 0
      ? PROJECTS_SECTION_COPY.projectCountLabel(lifecycleCount, lifecycleCount, 0)
      : null;
  useReportHubProjectsCount(projectsHeaderCount);
  const sortName = PROJECT_SORT_OPTIONS.find(option => option.value === sortOrder)?.label ?? '';
  const showLifecycleView = (view: ProjectLifecycleView) => {
    if (archivedSearchId) selectHubProject(null);
    lifecycleViewRef.current = view;
    setLifecycleView(view);
  };
  const pageHeader = showProjectActions || showLifecycleNav ? (
    <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2" data-projects-header="true">
      {/* The scope switch only earns its place once something is archived or deleted (or is being viewed). */}
      {showLifecycleNav ? <ProjectLifecycleNavigation counts={lifecycleCounts} view={lifecycleView} onChange={showLifecycleView} /> : null}
      {/* On the actions' own row: with a few projects its left side is empty, and a row of its own pushed the cards down. */}
      {showProjectActions && !landingInFlight && projects.length <= FEW_PROJECTS ? (
        <p className="min-w-0 text-[12px] text-secondary" data-hub-drop-hint="true">
          {PROJECTS_SECTION_COPY.dropHint}
        </p>
      ) : null}
      {showProjectActions ? (
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {longList && home ? <home.ProjectsHomeControls find={findOffered ? find : null} onFind={setFind}
            onSelect={() => setSelecting(new Set())} onView={view => { writeProjectsView(view); setChosenView(view); }} view={chosenView} /> : null}
          <div className="flex items-center gap-1">
            {projects.length + remoteProjects.length > 1 ? <span className="inline-flex" data-project-sort={sortOrder}>
              <Dropdown align="end" triggerTooltip={<><span className="block">{PROJECTS_SECTION_COPY.sortProjects}</span><span className="block text-secondary">{sortName}</span></>}
                items={PROJECT_SORT_OPTIONS.map(({ value, label }) => ({ label, checked: value === sortOrder, onSelect: () => setChosenSortOrder(value) }))}
                trigger={<button aria-label={PROJECTS_SECTION_COPY.sortedBy(sortName)} className={ICON_GHOST} type="button"><SortOrder className="h-4 w-4" /></button>} />
            </span> : null}
            <BrandKitsButton />
            {/* Keep on This Device is offered only on `false`: on `true` there is nothing to ask for, and on `null` the
                API is absent so the request would fail silently. */}
            <HubStorageButton onKeep={persisted === false ? keepOnDevice : null} onOpenProject={openProject}
              onShowDeleted={() => showLifecycleView('deleted')} onSortBySize={() => setChosenSortOrder('size')} projects={allProjects} />
            <BrowserRefreshButton />
            <button aria-busy={creation.pending} aria-label={creation.pending ? PROJECT_CREATE_COPY.creating : undefined} className={SECONDARY}
              data-project-create="true" disabled={creation.busy} onClick={event => creation.begin(event.currentTarget)} type="button">
              <NewGroup aria-hidden="true" className="h-3.5 w-3.5" />
              {PROJECTS_SECTION_COPY.newProject}
            </button>
          </div>
          {importFolderButton}
        </div>
      ) : null}
      {/* Mounted at rest and empty (`sr-only`); becomes visible in the header wrap row once an outcome arrives. */}
      {showProjectActions ? (
        <span
          aria-live="polite"
          className={persistOutcome ? 'basis-full text-[11px] text-secondary' : 'sr-only'}
          data-project-storage-announcement
          role="status"
        >
          {persistOutcome}
        </span>
      ) : null}
    </header>
  ) : null;
  // `hydrationFailure` is null on every non-error status; the pane below renders
  // only for `error`, where an unclassified failure reads as `unknown`.
  const loadErrorCause = hydrationFailure ?? 'unknown';
  const canRetryLoad = libraryLoadErrorCanRetry(loadErrorCause);
  const importResultReview = importResults.review;
  const ImportResultBody = importResultReview?.Body;
  const shownImportResults = selectedProject ? importResults.reports.filter(entry =>
    entry.projectId === selectedProject.id && entry.projectCreatedAt === selectedProject.createdAt) : importResults.reports;
  const reviewedImportResult = shownImportResults.find(entry => entry.id === importResultReview?.id);
  const landingInView = dropLanding && (dropLanding.projectId === null ? !selectedProject : selectedProject?.id === dropLanding.projectId)
    ? dropLanding : null;
  const landingWithReport = landingInView && (landingInView.phase === 'returned' || landingInView.phase === 'landed') && shownImportResults.length > 0;
  const openDroppedInTabs = landingInView ? (
    <button className="focus-ring inline-flex h-7 items-center rounded px-1 text-[12px] text-primary underline underline-offset-2 hover:decoration-2 [@media(pointer:coarse)]:min-h-11"
      data-hub-drop-open-tabs="true" onClick={landingInView.openInTabs} type="button">{START_SECTION_COPY.openInTabs}</button>
  ) : null;

  const showImportedPhotos = (projectId: string, ids: readonly string[]) => {
    setShowPhotos({ projectId, ids });
    if (hubProjectId !== projectId) selectHubProject(projectId);
  };
  const importNotices = (
    <>
      <ProjectImportResultNotice workflow={{ ...importResults, reports: shownImportResults }} onShowPhotos={showImportedPhotos}
        extraAction={landingWithReport ? openDroppedInTabs : undefined} />
      {landingInView && !landingWithReport ? (
        <section aria-label={START_SECTION_COPY.dropProjectRegion} data-hub-drop-project={landingInView.phase}
          className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-4 py-1.5 text-[12px]">
          {landingInView.phase === 'adding' ? (
            <>
              <span className="shrink-0 text-primary">{START_SECTION_COPY.dropProjectRailLabel}</span>
              <DropLandingRail done={landingInView.done} total={landingInView.total} />
            </>
          ) : null}
          {/* While photos are added the rail draws the count, so the sentence is only spoken. A queued drop is a new step. */}
          {landingInView.phase === 'adding' ? null : <p aria-hidden="true" className="min-w-0 flex-1 text-primary">{dropLandingStatus(landingInView)}</p>}
          <SpokenProgress phase={`${landingInView.phase}:${landingInView.name}`}
            text={dropLandingStatus(landingInView)} done={landingInView.done} total={landingInView.total} />
          {landingInView.phase === 'adding' || landingInView.phase === 'stopping' ? (
            <button className={GHOST}
              disabled={landingInView.phase === 'stopping'} onClick={landingInView.stop} type="button">{START_SECTION_COPY.dropProjectStop}</button>
          ) : null}
          {landingInView.projectId === null && queuedDrops > 0 ? (
            <>
              <span className="text-secondary" role="status">{START_SECTION_COPY.dropProjectQueued(queuedDrops)}</span>
              <button className={GHOST}
                onClick={() => {
                  if (landingInView.phase === 'adding') landingInView.stop();
                  clearPendingDropProjects();
                }} type="button">{START_SECTION_COPY.dropProjectStopAll}</button>
            </>
          ) : null}
          {openDroppedInTabs}
          {landingInView.omitted > 0 ? (
            <p className="basis-full text-secondary">{START_SECTION_COPY.dropProjectLimit(MAX_LIBRARY_PROJECT_DOCUMENTS, landingInView.omitted)}</p>
          ) : null}
        </section>
      ) : null}
    </>
  );

  return (
    <div className="relative flex min-h-0 flex-1 flex-col" ref={sectionRootRef} tabIndex={-1}>
      <ProjectStatusProbes jobsByProject={jobsByProject} lookLabels={lookLabels} projects={projects} />
      <ProjectDeletionNotice floating />
      {!selectedProject ? selecting && home && lifecycleView === 'active' ? <home.ProjectSelectBar actions={actions} isBusy={id => ingestOwnersRef.current.has(id)}
        onDone={stopSelecting} onSelected={setSelecting} selected={selecting} shownIds={visibleProjects.map(project => project.id)} /> : pageHeader : null}
      {!selectedProject && hydrationStatus === 'ready' ? <Suspense fallback={null}><SafetyCopies /></Suspense> : null}
      {!selectedProject ? importNotices : null}
      {ImportResultBody && importResultReview && reviewedImportResult ? <ImportResultBody key={`${reviewedImportResult.id}-${importResultReview.mode ?? 'result'}`}
        result={reviewedImportResult} reports={shownImportResults} review={importResultReview}
        workflow={importResults} /> : null}
      {hydrationStatus === 'loading' && !hydrated ? (
        <ProjectsLoading />
      ) : hydrationStatus === 'error' ? (
        <div
          className="grid min-h-0 flex-1 place-items-center p-4"
          data-projects-load-error="true"
          data-projects-load-error-cause={loadErrorCause}
        >
          {/* Without a retry button this card holds no focusable child, so it
              takes the tab stop itself — the reader must be able to reach the
              explanation by keyboard. `group` is a role that may carry a name. */}
          <div
            aria-labelledby={LOAD_ERROR_TITLE_ID}
            className="max-w-sm rounded-panel bg-panel-raised p-5 text-center"
            role="group"
            tabIndex={canRetryLoad ? undefined : 0}
          >
            <p className="text-[13px] font-medium text-primary" id={LOAD_ERROR_TITLE_ID}>
              {PROJECTS_SECTION_COPY.loadErrorTitle}
            </p>
            {PROJECTS_SECTION_COPY.loadErrorStillSaved(loadErrorCause) ? (
              <p className="mt-1 text-[12px] text-secondary">
                {PROJECTS_SECTION_COPY.loadErrorStillSaved(loadErrorCause)}
              </p>
            ) : null}
            <p className="mt-1 text-[12px] text-secondary">
              {PROJECTS_SECTION_COPY.loadErrorBody(loadErrorCause)}
            </p>
            {canRetryLoad ? (
              <button
                className={`${SECONDARY} mt-4`}
                data-projects-retry="true"
                onClick={() => void hydrateLibrary()}
                type="button"
              >
                {PROJECTS_SECTION_COPY.loadErrorRetry}
              </button>
            ) : null}
          </div>
        </div>
      ) : !selectedProject && lifecycleView !== 'active' ? (
        <ProjectLifecycleList key={lifecycleView} onNavigateView={showLifecycleView} searchHitId={archivedSearchId} view={lifecycleView} />
      ) : selectedProject ? (
        <Suspense fallback={<ProjectPageWait />}>
          <ProjectDetailLazy
            cardIngest={cardIngest}
            focusAfterCreation={creationFocusProject.current === selectedProject.id}
            importNotice={importNotices}
            importStatus={shownImportResults.length > 0 || (landingInView && !landingWithReport) ? {
              needsLook: shownImportResults.length > 0 && !isCleanImportResult(shownImportResults[shownImportResults.length - 1]!),
              landing: landingInView && !landingWithReport && landingInView.phase !== 'returned' && landingInView.phase !== 'landed'
                ? dropLandingStatus(landingInView) : null,
            } : null}
            showPhotos={showPhotos}
            onShowPhotosTaken={() => setShowPhotos(null)}
            importResults={{ capture: captureImportResult, publish: publishImportResult }}
            initialCullQuery={cullEntry?.projectId === selectedProject.id ? cullEntry.query : undefined}
            onBack={() => { setCullEntry(null); selectHubProject(null); }}
            onDeleted={handleDeleted}
            onDialogOpenChange={setDetailDialogOpen}
            project={selectedProject}
            waitingInputs={{ jobs: jobsByProject.get(selectedProject.id), looks: lookLabels?.get(selectedProject.id) }}
            onLooksChanged={refreshLooks}
          />
        </Suspense>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-8" data-activity-clearance="true" data-project-list-scroll="true"
          onScroll={() => listPlaceRef.current.capture()} ref={listScrollRef}>
          <div className="flex min-h-full flex-col">
          {!hasNothing && (visibleRollupKinds.length > 0 || statusFilterActive || showColorFilter) ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pb-3" data-project-filter-row="true">
              {visibleRollupKinds.length > 0 || statusFilterActive ? (
                <div
                  aria-label={PROJECTS_SECTION_COPY.statusFilterGroup}
                  className="flex flex-wrap items-center gap-1.5"
                  data-project-status-filter="true"
                  role="group"
                >
                  {visibleRollupKinds.map((kind) => {
                    const count = summary[kind];
                    const active = statusFilter.has(kind);
                    return (
                      <button
                        aria-pressed={active}
                        className={
                          'btn btn-ghost focus-ring mo-press inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-[12px] font-medium [@media(pointer:coarse)]:h-10 transition-colors duration-150 ease-pro ' +
                          (active
                            ? 'bg-accent-surface-strong text-primary'
                            : 'bg-transparent text-secondary hover:bg-button-fill hover:text-primary')
                        }
                        data-project-status-chip={kind}
                        key={kind}
                        onClick={(event) => { claimFilterFocus(event.currentTarget); toggleStatusFilter(kind); }}
                        type="button"
                      >
                        <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${STATUS_DOT_CLASS[kind]}`} />
                        <span>{PROJECTS_SECTION_COPY.statusChipLabel(kind)}</span>{' '}
                        <span className={`numeric text-[11px] ${active ? 'text-primary' : 'text-muted'}`}>{countText(count)}</span>
                      </button>
                    );
                  })}
                </div>
              ) : null}
              {showColorFilter && (visibleRollupKinds.length > 0 || statusFilterActive) ? (
                <span aria-hidden="true" className="h-4 w-px shrink-0 bg-hairline" data-project-filter-divider="true" />
              ) : null}
              {showColorFilter ? (
                <div
                  aria-label="Filter projects by color"
                  className="flex items-center gap-1"
                  data-project-color-filter="true"
                  role="group"
                >
                  {usedColorTags.map((tag) => {
                    const active = colorFilter.has(tag);
                    return (
                      <Tooltip content={projectColorOptionLabel(tag)} key={tag} side="bottom">
                        <button
                          aria-label={`Filter by ${tag}`}
                          aria-pressed={active}
                          className={
                            'focus-ring grid h-6 w-6 place-items-center rounded-full transition-transform duration-150 ease-pro hover:scale-110 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10 '
                          }
                          data-project-color-chip={tag}
                          onClick={() => toggleColorFilter(tag)}
                          type="button"
                        >
                          <span
                            aria-hidden="true"
                            className={
                              'h-4 w-4 rounded-full ' +
                              (active ? 'ring-2 ring-accent ring-offset-1 ring-offset-app' : 'ring-1 ring-inset ring-hairline')
                            }
                            style={{ backgroundColor: PROJECT_COLOR_HEX[tag] }}
                          />
                        </button>
                      </Tooltip>
                    );
                  })}
                </div>
              ) : null}
              {/* With nothing left to show, the empty message below carries the one Show All Projects. */}
              {(statusFilterActive || colorFilterActive) && visibleProjects.length > 0 ? (
                <button
                  className={TEXT_LINK}
                  data-project-status-reset="true"
                  onClick={(event) => { claimFilterFocus(event.currentTarget); clearAllFilters(); }}
                  type="button"
                >
                  {PROJECTS_SECTION_COPY.showAll}
                </button>
              ) : null}
            </div>
          ) : null}

          <div className={hasNothing ? 'flex min-h-0 flex-1 flex-col py-2' : 'min-h-0 flex-1 py-2'}>
            {hasNothing ? (
              <HubEmptyState
                description={PROJECTS_SECTION_COPY.emptyDescription}
                extraActions={<>
                  {hasDirectoryPicker ? (
                    <button className={GHOST} data-project-create-template="true" disabled={creation.busy} onClick={event => creation.begin(event.currentTarget)} type="button">
                      <NewGroup aria-hidden="true" className="h-3.5 w-3.5" />
                      {PROJECTS_SECTION_COPY.newProject}
                    </button>
                  ) : null}
                  <HubSampleProject beforeRequest={() => selectHubProject(null)} variant="button" />
                  {hasDirectoryPicker ? <button className={GHOST} onClick={() => showSafetyCopies('bring-back')} type="button">{BRING_BACK_COMMAND}</button> : null}
                </>}
                spot="projectFolder"
                primary={hasDirectoryPicker
                  ? {
                      'aria-busy': importingFolder || undefined,
                      'aria-disabled': !canImportFolder || importingFolder || undefined,
                      'data-project-import-folder-first': 'true',
                      icon: ImportFolder,
                      label: importingFolder ? PROJECTS_SECTION_COPY.importingFolder : PROJECTS_SECTION_COPY.importFolderPrimary,
                      onClick: () => void importFolder(),
                      title: PROJECTS_SECTION_COPY.importFolderHint(PROJECT_FOLDER_SCAN_MAX_FILES),
                    }
                  : createEmptyAction(PROJECTS_SECTION_COPY.createFirst)}
                title={PROJECTS_SECTION_COPY.emptyTitle}
                wrapperProps={{ 'data-projects-empty': 'true' }}
              />
            ) : (
              <div className="flex flex-col gap-5">
              {landingInFlight && landingInView ? <DropLandingGrid landing={landingInView} /> : null}
              {asList && !home ? null : visibleProjects.length > 0 ? (
                <div>
                {asList && home ? <home.ProjectListHeader onSort={setChosenSortOrder} sort={sortOrder} /> : null}
                <div
                  aria-label={PROJECTS_SECTION_COPY.projectGridName}
                  className={asList ? 'flex flex-col' : 'grid gap-x-5 gap-y-6'}
                  data-project-grid="true"
                  ref={projectGridRef}
                  role="list"
                  style={asList ? undefined : { gridTemplateColumns: 'repeat(auto-fill, minmax(184px, 1fr))' }}
                >
                  <ListMotion of={projectGridRef} order={drawnProjects.map((project) => project.id)} />
                  {drawnProjects.map((project) => (
                    <ProjectCard
                      duplicateBusy={duplicate.busy}
                      dropActive={dropTargetId === project.id}
                      ingestPhase={ingestState[project.id]?.phase ?? null}
                      ingestProgress={ingestState[project.id]?.progress ?? null}
                      key={project.id}
                      onCardDragEnter={(event) => handleCardDragEnter(project.id, event)}
                      onCardDragLeave={(event) => handleCardDragLeave(project.id, event)}
                      onCardDragOver={(event) => handleCardDragOver(project.id, event)}
                      onCardDrop={(event) => handleCardDrop(project.id, event)}
                      onCardFocus={() => setActiveProjectCardId(project.id)}
                      onCardKeyDown={(event) => handleProjectCardKeyDown(project.id, event)}
                      onOpen={openProject}
                      onOpenIntent={ProjectDetailLazy.preload}
                      onDuplicate={duplicate.begin}
                      onStopIngest={
                        ingestState[project.id]
                          ? () => stopIngest(project.id)
                          : undefined
                      }
                      hubStatus
                      menuExtras={cardExtras(project)}
                      pinned={projectIsPinned(pins, project)}
                      row={asList && home ? marks => <home.ProjectRowBody marks={marks} project={project} /> : undefined}
                      selection={selecting ? { on: selecting.has(project.id), onToggle: range => toggleSelected(project.id, range) } : undefined}
                      project={project}
                      rovingActive={project.id === rovingProjectId}
                      sortedBy={sortOrder}
                      waitingInputs={{ jobs: jobsByProject.get(project.id), looks: lookLabels?.get(project.id) }}
                    />
                  ))}
                </div>
                </div>
              ) : projects.length > 0 ? (
                <div className="flex flex-col items-center p-6 text-center text-[12px] text-secondary" data-project-filter-empty="true">
                  <Spot name="searchMiss" />
                  <p className="mt-3">{find ? PROJECTS_SECTION_COPY.findEmpty(find) : colorFilterActive || statusFilterActive
                    ? PROJECTS_SECTION_COPY.filteredEmpty(
                      usedColorTags.filter((tag) => colorFilter.has(tag)),
                      HUB_PROJECT_ROLLUP_KINDS.filter((kind) => statusFilter.has(kind)),
                    )
                    : PROJECTS_SECTION_COPY.filteredEmpty([], [])}</p>
                  <button
                    className={`${SECONDARY} mt-3`}
                    data-project-filter-reset="true"
                    onClick={(event) => { claimFilterFocus(event.currentTarget); clearAllFilters(); }}
                    type="button"
                  >
                    {PROJECTS_SECTION_COPY.showAll}
                  </button>
                </div>
              ) : null}

              {closedProjects.some(closed => nameFound(closed.name ?? CLOSED_PROJECTS_COPY.untitled)) ? <Suspense fallback={null}>
                <ClosedProjects projects={closedProjects.filter(closed => nameFound(closed.name ?? CLOSED_PROJECTS_COPY.untitled))} />
              </Suspense> : null}

              {remoteProjects.some(remote => nameFound(remote.name)) ? (
                <section aria-label="Projects in the cloud" data-remote-project-section="true">
                  <h2 className={`${DIALOG_SECTION_LABEL_CLASS} mb-2`}>
                    In cloud
                  </h2>
                  <div
                    role="list"
                    className="grid gap-x-5 gap-y-6"
                    style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(184px, 1fr))' }}
                  >
                    {remoteProjects.filter(remote => nameFound(remote.name)).map((remote) => (
                      <div
                        className="flex flex-col"
                        data-remote-project-card={remote.id}
                        key={remote.id}
                        role="listitem"
                      >
                        <div className="relative aspect-[4/3] w-full overflow-hidden rounded-floating bg-inset">
                          {remote.status === 'readable' && remote.thumbnail ? (
                            <img alt="" className="h-full w-full object-cover" src={remote.thumbnail} />
                          ) : (
                            <div className="grid h-full w-full place-items-center text-muted">
                              <Cloud aria-hidden="true" className="h-8 w-8" />
                            </div>
                          )}
                        </div>
                        <div className="flex min-w-0 flex-col gap-1 px-1 pb-2 pt-2">
                          <div className="flex items-start gap-1.5">
                            {remote.colorTag ? (
                              <span
                                aria-label={`Color label ${remote.colorTag}`}
                                className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full"
                                role="img"
                                style={{ backgroundColor: PROJECT_COLOR_HEX[remote.colorTag] }}
                              />
                            ) : null}
                            <span className="line-clamp-2 min-w-0 break-words text-[13px] font-medium leading-[18px] text-primary" title={remote.name}>{remote.name}</span>
                          </div>
                          <div className="numeric flex items-center justify-between gap-2 text-[11px] text-secondary">
                            <span>{remote.status === 'readable'
                              ? countNoun(remote.documentCount, 'document')
                              : CLOUD_PROJECT_CONTENT_UNAVAILABLE_LABEL}</span>
                          </div>
                          <RemoteProjectActions
                            onDialogOpenChange={setCloudDialogOpen}
                            remote={remote}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}
            </div>
            )}
          </div>
          </div>
        </div>
      )}

      {duplicate.view ? <ProjectDuplicateDialog view={duplicate.view} close={duplicate.close} openCopy={duplicate.openCopy} /> : null}

      {creation.view ? <ProjectCreateDialog nameId="project-create-name" workflow={creation}
        onImportFolder={canImportFolder && !importingFolder ? () => void importFolder() : undefined} onManageTemplates={() => setTemplatesOpen(true)} /> : null}
      {templatesOpen && home ? <home.TemplatesDialog onClose={() => setTemplatesOpen(false)} onUse={start => {
        setTemplatesOpen(false);
        const opener = document.querySelector<HTMLButtonElement>('[data-project-create-first], [data-project-create], [data-project-create-template]');
        if (opener) creation.begin(opener, start);
      }} /> : null}
      {setupFrom && home ? <home.ProjectSetupDialog mode="project" onClose={() => setSetupFrom(null)}
        onCreated={project => { setSetupFrom(null); creationFocusProject.current = project.id; selectHubProject(project.id); }} onSaved={() => undefined} project={setupFrom} /> : null}
    </div>
  );
}
