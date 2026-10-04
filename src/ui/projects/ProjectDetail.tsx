import { Suspense, forwardRef, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { PROJECT_BUSY_REFUSAL, PROJECT_PLACEHOLDER_REFUSAL, refusedProjectControlName } from '@/ui/projects/refusedProjectControlCopy';

import * as Popover from '@radix-ui/react-popover';
import { ArrowLeft, ChevronDown, ChevronRight, Copy, Download, ExternalLink, Eye, FilePlus2, Flag, FolderPlus, HardDrive, History, ImageIcon, ImagePlus, Package, RotateCcw, Sparkles, Star, Trash2, Upload, X } from 'lucide-react';

import { downloadBlob, uint8ArrayToArrayBuffer } from '@/lib/export/encode';
import type { Document as EditorDocument } from '@/model/Document';
import {
  DIRECTORY_SCAN_MAX_DEPTH,
  DIRECTORY_SCAN_MAX_FILES,
  ensureReadPermission,
  listOpenableFilesInDirectory,
  pickDirectory,
  pickOpenFiles,
  supportsDirectoryPicker,
  supportsFileSystemAccess,
  getHandleFromDataTransferItem,
} from '@/lib/platform/fsAccess';
import type { IngestSource } from '@/lib/library/bulkIngest';
import {
  projectExportTone,
  summarizeProjectExport,
} from '@/lib/library/batchExport';
import { MAX_LIBRARY_PROJECT_NOTES_CHARS } from '@/lib/library/libraryDb';
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import { assessProjectSnapshotCapacity, loadProjectDocumentSnapshot, projectDocumentToFile, snapshotBytesForRefs } from '@/lib/library/projectDocuments';
import {
  editsSinceAdded,
  formatMegapixels,
  formatProjectBytes,
  projectRollup,
} from '@/lib/library/projectStats';
import { formatRecentRelativeTime } from '@/lib/library/recentAssetView';
import {
  estimateBrowserStorage,
  storageMeterMeta,
  type BrowserStorageEstimate,
} from '@/lib/library/storageUsage';
import type {
  LibraryDocumentRef,
  LibraryDocumentVersion,
  LibraryProject,
} from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { getProjectSyncBackend, projectSyncAuthorityProjection, useLibraryStore } from '@/state/libraryStore';
import { useCanvasActions, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useHostedAccess } from '@/ui/hosted/HostedAccessGate';
import { ConfirmDialog, Dialog, Select, Tooltip } from '@/ui/primitives';
import { DIALOG_ACTION_HEIGHT_CLASS } from '@/ui/primitives/dialogLayout';
import { INGEST_STOP_LABEL, type CardIngestPhase, type CardIngestProgress } from './ProjectCard';

import { addCurrentDocument } from './addCurrentDocument';
import {
  documentFlag,
  documentRating,
  sortDocuments,
  type DocumentSortOrder,
} from './browserModel';
import { useProjectPhotoQuery } from './useProjectPhotoQuery';
import { ProjectPhotoFilterBar } from './ProjectPhotoFilterBar';
import { projectPhotoHitNeedsReset } from './projectPhotoQueryModel';
import { PROJECT_PHOTO_QUERY_COPY, projectPhotoRemoveRejectsBody, projectPhotoShownCount } from './projectPhotoQueryCopy';
import { PROJECT_COLOR_HEX, PROJECT_COLOR_TAGS } from './projectColor';
import { CloudBackupSection, PlaceholderDownloadButton } from './SyncControls';
import { CLOUD_BACKUP_CHECKING } from './syncCopy';
import { retainedCloudCopyState } from './syncModel';
import { PROJECT_CLEANUP_COPY } from './projectCleanupCopy';
import { PROJECT_CONTEXT_RETURN_COPY } from './projectContextReturnCopy';
import { projectDeleteConfirmationBody } from './projectDeleteCopy';
import {
  DROP_SOURCE_READ_FAILED,
  PROJECT_INGEST_BUSY,
  PROJECT_INGEST_PREPARING,
  PROJECT_INGEST_PREPARING_STOP_TOOLTIP,
  PROJECT_INGEST_STOPPED_BEFORE_ADDING,
  PROJECT_INGEST_STOP_TOOLTIP,
  PROJECT_INGEST_STOPPING,
  addFolderTooltip,
  folderScanLimitNotice,
  folderScanWasTruncated,
  projectIngestAdding,
} from './folderScanCopy';
import { ProjectArchiveResultDialog } from './ProjectArchiveResultDialog';
import { ProjectRejectRemovalResultDialog } from './ProjectRejectRemovalResultDialog';
import { ProjectSnapshotFallbackDialog } from './ProjectSnapshotFallbackDialog';
import { ProjectDocumentOpenStatus } from './ProjectDocumentOpenStatus';
import { ProjectOpenSessionActions, ProjectOpenSessionStatus } from './ProjectOpenSessionActions';
import { useProjectOpenSessionWorkflow } from './useProjectOpenSessionWorkflow';
import { PROJECT_OPEN_SESSION_COPY } from './projectOpenSessionCopy';
import { ProjectTileCullStatus } from './ProjectTileCullStatus';
import { useProjectTileCullWorkflow } from './useProjectTileCullWorkflow';
import { useProjectDocumentOpenWorkflow } from './useProjectDocumentOpenWorkflow';
import { useProjectRenameWorkflow } from './useProjectRenameWorkflow';
import { ProjectRenameOutcome } from './ProjectRenameDialog';
import { PROJECT_RENAME_COPY } from './projectRenameCopy';
import { useProjectBatchExportWorkflow } from './useProjectBatchExportWorkflow';
import { ProjectBatchExportStatus } from './ProjectBatchExportStatus';
import { PROJECT_BATCH_EXPORT_COPY } from './projectBatchExportCopy';
import { ProjectDocumentSelectionInspector } from './ProjectDocumentSelectionInspector';
import { useProjectDocumentSelection, type ProjectSelectionExport } from './useProjectDocumentSelection';
import { ProjectDocumentSelectionToolbar } from './ProjectDocumentSelectionToolbar';
import { useProjectSubsetWorkflow } from './useProjectSubsetWorkflow';
import { useProjectCollectionAppendWorkflow } from './useProjectCollectionAppendWorkflow';
import { PROJECT_COLLECTION_APPEND_COPY } from './projectCollectionAppendCopy';
import { useProjectSnapshotOpenWorkflow } from './useProjectSnapshotOpenWorkflow';
import { useProjectVersionReviewWorkflow } from './useProjectVersionReviewWorkflow';
import { PROJECT_VERSION_REVIEW_COPY } from './projectVersionReviewCopy';
import type { VersionReviewTarget } from '@/ui/projects/version-review-lazy/versionReviewModel';
import { PROJECT_SNAPSHOT_OPEN_COPY } from './projectSnapshotOpenCopy';
import { useProjectSourceRecoveryWorkflow } from './useProjectSourceRecoveryWorkflow';
import { PROJECT_SOURCE_RECOVERY_COPY } from './projectSourceRecoveryCopy';
import { PROJECT_SUBSET_COPY } from './projectSubsetCopy';
import { getProjectVersionInspectionRequest, subscribeProjectVersionInspectionRequest, consumeProjectVersionInspectionRequest } from './projectVersionInspectionRequest';
import { PROJECT_VERSION_SAVE_COPY } from './projectVersionSaveCopy';
import { ProjectDocumentSelectionResults } from './ProjectDocumentSelectionResults';
import { ProjectVersionRestoreDialog, type ProjectVersionRestoreTarget, type ProjectVersionRestoreOutcome, type ProjectVersionViewOutcome } from './ProjectVersionRestoreDialog';
import { removeRejectedDocumentsSequentially, type RejectRemovalResult } from './rejectRemovalResultModel';
import { getProjectDocumentLink, rememberProjectDocumentLink } from './projectDocumentLinkage';
import { PROJECT_DETAIL_COPY, PROJECT_DOCUMENT_SELECTION_COPY, projectVersionDescription, versionHistoryLabel } from './projectDetailCopy';
import {
  discardProjectNotesDraft,
  editProjectNotesDraft,
  flushProjectNotesDraft,
  getProjectNotesDraft,
  retryProjectNotesDraft,
  subscribeProjectNotesDraft,
} from './projectNotesDraftSession';
import { editableSnapshotDecision, pendingSnapshotMatches } from './projectSnapshotModel';
import type { ArchiveResultItem } from './projectArchiveResultModel';
import {
  photoQueryBatchExportLabel,
  buildMetadataRows,
  captureLine,
  photoQueryCullTooltip,
  documentSourceBadge,
  flagBadge,
  notesDefaultOpen,
  ratingLabel,
  shouldShowNotesCounter,
  shouldShowSourceBadge,
} from './detailModel';
import { countNoun } from '@/lib/shell/copyFormat';
import type { ProjectImportResultPublisher } from './useProjectImportResults';
import { PROJECT_IMPORT_RESULT_COPY } from './projectImportResultCopy';
import { projectImportFeedback, type ProjectImportResultTicket, type ProjectImportRoute } from './projectImportResultModel';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Lazy Brief and Disabled Controls — Brief loading failure and disabled-action wrappers guard optional project actions.
//   2. Project Constants and Visibility — Copy, color, cull, automation, and snapshot-link helpers share project semantics.
//   3. Project Detail Workspace Closure — Store mutations, ingest, snapshots, culling, dialogs, notes, and JSX share project state.
//   4. Ingest and Filename Helpers       — Drop-source resolution and safe archive names stay next to their workspace callers.
//   5. Summary Primitive                 — Compact project statistics retain the local detail-view presentation contract.
// Search for "── N." to jump. Readers that parse this file as text: ProjectDetail.test.ts.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Lazy Brief and Disabled Controls ───────────────────────────────────────

function AgentProjectBriefLoadFailure(_props: Readonly<{
  consentCopy: string;
  project: Pick<LibraryProject, 'brief' | 'decisions' | 'id' | 'name'>;
}>) {
  return (
    <p
      className="border-t border-danger bg-danger-surface px-3 py-2 text-[11px] leading-4 text-primary"
      role="alert"
    >
      {PROJECT_BRIEF_LOAD_FAILURE_COPY}
    </p>
  );
}

const AgentProjectBriefEditor = lazy(() =>
  import('@/ui/projects/agentProjectBriefEditorLazyEntry')
    .then((module) => module.loadAgentProjectBriefEditorV1())
    .catch(() => ({ default: AgentProjectBriefLoadFailure })),
);

function ProjectContextLoadFailure() {
  return <p role="alert" className="p-3 text-[12px] text-primary">{PROJECT_CONTEXT_RETURN_COPY.unavailable}</p>;
}
const ProjectContextReturnMount = lazy(() => import('@/ui/projects/projectContextReturnMountLazyEntry')
  .then(module => module.loadProjectContextReturnMountV1())
  .catch(() => ({ default: ProjectContextLoadFailure })));

/** Keep unavailable project actions in the Tab order and explain their prerequisite. */
const DisabledProjectAction = forwardRef<HTMLSpanElement, {
  ariaLabel: string;
  children: ReactNode;
  className: string;
  dataAttributes: Record<`data-${string}`, string | boolean | undefined>;
}>(function DisabledProjectAction({
  ariaLabel,
  children,
  className,
  dataAttributes,
}, ref) {
  return (
    <span
      aria-disabled="true"
      aria-label={ariaLabel}
      className={className + ' cursor-not-allowed opacity-40 hover:bg-transparent hover:text-secondary'}
      ref={ref}
      role="button"
      tabIndex={0}
      {...dataAttributes}
    >
      {children}
    </span>
  );
});

// ── 2. Project Constants and Visibility ───────────────────────────────────────

/**
 * Documents-grid sort options (`data-doc-sort`) in brief order (Added default).
 * "Captured" orders by EXIF capture time oldest-first, so a shoot reads in the
 * order it was taken; documents with no capture metadata fall to the end.
 */
const DOCUMENT_SORT_OPTIONS: { value: DocumentSortOrder; label: string }[] = [
  { value: 'added', label: 'Added' },
  { value: 'capture', label: 'Captured' },
  { value: 'rating', label: 'Rating' },
  { value: 'title', label: 'Title' },
];

export const EMPTY_PROJECT_PRIMARY_MESSAGE = 'Add Files, Add Folder, or drop supported images here.';
export const EMPTY_PROJECT_SECONDARY_MESSAGE = 'You can also use Add Current Document.';
export const AUTOMATE_PROJECT_INGEST_BUSY_REASON = 'Finish adding files before automating this project.';
export const PROJECT_AUTOMATION_LAUNCH_LABEL = 'AI & Automation';
export const PROJECT_AUTOMATION_LAUNCH_ACCESSIBLE_NAME = 'Open AI and automation for this project';
export const PROJECT_AUTOMATION_LAUNCH_TOOLTIP = 'Choose an AI treatment, planning-only project request, local region treatment, or reusable recipe';
export const PROJECT_BRIEF_CONSENT_COPY = 'The brief becomes part of the visible Agent Run goal text. It leaves this device only after you approve the run’s exact preview.';
export const PROJECT_BRIEF_LOAD_FAILURE_COPY = 'The standing brief editor is not available offline. Reconnect and reload GIMPshop Web to edit it.';

/**
 * Project automation snapshots the selected project documents for its review
 * flow. Keep its entry point closed while bulk ingest can still add documents,
 * otherwise that snapshot could omit late-arriving files.
 */
export function canAutomateProject(documentCount: number, ingestBusy: boolean): boolean {
  return documentCount > 0 && !ingestBusy;
}

/** Unrated controls stay discoverable on touch devices while retaining fine-pointer hover disclosure. */
export function cullControlsVisibilityClass(rating: number | null): string {
  return rating === null
    ? 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(pointer:coarse)]:opacity-100'
    : '';
}

/**
 * Mirror ProjectPanel's exact-snapshot linkage after the editor has accepted
 * the hydrated tab. Handle-source and failed snapshot opens deliberately leave
 * no linkage, so Save Version stays scoped to durable snapshot heads only.
 */
export function rememberHubSnapshotOpenLink(
  projectId: string,
  ref: LibraryDocumentRef,
  openedDocumentId: string | undefined,
  rememberLink: typeof rememberProjectDocumentLink = rememberProjectDocumentLink,
): void {
  if (ref.source.kind === 'snapshot' && openedDocumentId) {
    rememberLink(openedDocumentId, { projectId, refId: ref.id });
  }
}

export interface ProjectDetailCardIngest {
  readonly hasRequest: (projectId: string) => boolean;
  readonly current: {
    readonly projectId: string;
    readonly phase: CardIngestPhase;
    readonly progress: CardIngestProgress | null;
    readonly stop: () => void;
  } | null;
}

interface ProjectDetailProps {
  cardIngest?: ProjectDetailCardIngest;
  importResults?: ProjectImportResultPublisher;
  project: LibraryProject;
  /** Returns to the projects grid (`selectHubProject(null)`). */
  onBack: () => void;
  /** Reports a committed deletion before the parent restores grid focus. */
  onDeleted?: (result: ProjectDetailDeletionResult) => void;
  /**
   * Notifies the parent section whether a confirm dialog owned by this view is
   * open. Retained from the overlay era for API stability; the hub shell owns Esc
   * now, so the flag is informational (each dialog owns its own Esc via Radix).
   */
  onDialogOpenChange: (open: boolean) => void;
}

/** Identity passed to the grid only after this project's deletion committed. */
export interface ProjectDetailDeletionResult {
  deletedProjectId: string;
}

interface AddCurrentRequest {
  document: EditorDocument;
  phase: 'assessing' | 'capturing';
  projectId: string;
  revision: number;
}

interface DetailIngestOwner {
  controller: AbortController;
  phase: 'preparing' | 'adding';
  projectId: string;
  resultTicket: ProjectImportResultTicket | null;
  scanLimitReached: boolean;
}

/**
 * `ProjectDetail` — the interior of the Projects hub section shown when a project
 * is selected (`hubProjectId`). Free in both editions. It renders the project
 * header (inline title, color swatches, delete), an autosaved Notes textarea, a
 * Metadata row, an honest local Analytics strip, and the documents grid with
 * per-tile Open / Remove / Export. Split behind its own `lazy()` boundary in
 * {@link ProjectsSection} (it pulls in SyncControls + detailModel).
 *
 * All heavy state lives in {@link useLibraryStore}; snapshot capture and file
 * re-open reuse the pre-existing {@link CanvasActions} and library lib modules.
 */
// ── 3. Project Detail Workspace Closure ───────────────────────────────────────

export function ProjectDetail({ project, cardIngest, importResults, onBack, onDeleted, onDialogOpenChange }: ProjectDetailProps) {
  const setProjectNotes = useLibraryStore((state) => state.setProjectNotes);
  const setProjectColor = useLibraryStore((state) => state.setProjectColor);
  const deleteProject = useLibraryStore((state) => state.deleteProject);
  const addDocumentToProject = useLibraryStore((state) => state.addDocumentToProject);
  const removeDocumentFromProject = useLibraryStore((state) => state.removeDocumentFromProject);
  const openCull = useLibraryStore((state) => state.openCull);
  const closeCull = useLibraryStore((state) => state.closeCull);
  const openProjectAutomation = useLibraryStore((state) => state.openProjectAutomation);
  const searchHitRefId = useLibraryStore((state) => state.hubSearchHitRefId);
  const restoreDocumentVersion = useLibraryStore((state) => state.restoreDocumentVersion);
  const touchProjectOpened = useLibraryStore((state) => state.touchProjectOpened);

  const actions = useCanvasActions();
  const activeDocument = useEditorStore((state) => state.document);
  const activeTabTitle = useDocumentTabsStore((state) => (
    state.activeTabId === null ? null : state.tabs.find((tab) => tab.id === state.activeTabId)?.title ?? null
  ));
  const hosted = useHostedAccess();

  const rename = useProjectRenameWorkflow('detail', project.id, project.name);
  const shownProjectIdRef = useRef<string | null>(null);
  const suppressTitleBlurRef = useRef(false);
  const notesSession = useSyncExternalStore(
    useCallback((listener) => subscribeProjectNotesDraft(project.id, listener), [project.id]),
    useCallback(() => getProjectNotesDraft(project.id), [project.id]),
  );
  const notesDraft = notesSession?.notes ?? project.notes ?? '';
  const notesInputRef = useRef<HTMLTextAreaElement>(null);
  // The optional Agent graph is on-demand and intentionally absent from the
  // offline precache. Keep it unmounted until the operator opens this row so
  // cold-offline Project Detail remains fully usable.
  const [briefOpen, setBriefOpen] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  // An unsaved session draft opens Notes on return even when the stored note is empty.
  const [notesOpen, setNotesOpen] = useState(() => getProjectNotesDraft(project.id) !== null || notesDefaultOpen(project.notes));
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<LibraryDocumentRef | null>(null);
  // Cloud-delete state for the delete-project dialog (item 4). Default ON so a
  // backed-up project's cloud copy is removed alongside the local one unless the
  // user opts to keep it. `deleteError` surfaces a failed remote delete inline.
  const [alsoDeleteCloud, setAlsoDeleteCloud] = useState(true);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  // True while the Cloud-backup section's disable dialog is open (Esc-guard coord).
  const [cloudDialogOpen, setCloudDialogOpen] = useState(false);
  // Single in-flight flag: snapshotting, reopening, and export read the compositor
  // / IndexedDB and must not overlap. Disables every document action while any runs.
  const [working, setWorkingState] = useState(false);
  const documentWorkRef = useRef(false);
  const selectionTriggerRef = useRef<HTMLButtonElement>(null);
  const setWorking = useCallback((value: boolean) => {
    documentWorkRef.current = value;
    setWorkingState(value);
  }, []);
  const documentOpenWorkflow = useProjectDocumentOpenWorkflow(project.id);
  // Reserve Add Current before its asynchronous capacity check; the phase keeps
  // an already-started capture busy while a stale preflight can be discarded.
  const addCurrentRequestRef = useRef<AddCurrentRequest | null>(null);

  const [sizeBytes, setSizeBytes] = useState<number | null>(null);
  const [storage, setStorage] = useState<BrowserStorageEstimate | null>(null);

  // --- Ephemeral culling view state (never persisted) ---
  const [docSort, setDocSort] = useState<DocumentSortOrder>('added');
  const photoQuery = useProjectPhotoQuery(project.id, project.documents, docSort);
  const [removeRejectsOpen, setRemoveRejectsOpen] = useState(false);
  const [rejectRemovalResult, setRejectRemovalResult] = useState<RejectRemovalResult | null>(null);
  // --- IMP9 bulk ingest (pillar 1) + portable export (pillar 5) ---
  // The owner reserves picker/scan/drop preparation before its first await.
  // Only that owner may start or clear the later file-boundary ingest.
  const ingestOwnerRef = useRef<DetailIngestOwner | null>(null);
  const [localIngestPhase, setIngestPhase] = useState<'preparing' | 'adding' | 'stopping' | null>(null);
  const [localIngestProgress, setIngestProgress] = useState<{ done: number; total: number } | null>(null);
  const borrowedIngest = ingestOwnerRef.current?.projectId === project.id
    ? null
    : cardIngest?.current?.projectId === project.id ? cardIngest.current : null;
  const ingestPhase = borrowedIngest ? borrowedIngest.phase : localIngestPhase;
  const ingestProgress = borrowedIngest ? borrowedIngest.progress : localIngestProgress;
  // Stop aborts a prepared batch at file boundaries and discards unfinished
  // source preparation before it can begin writing.
  const [dragActive, setDragActive] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const archiveBuildAttemptRef = useRef(0);
  const [archiveExportResult, setArchiveExportResult] = useState<{
    bytes: Uint8Array;
    excluded: ArchiveResultItem[];
    includedCount: number;
    projectId: string;
    requestStatus: 'ready' | 'requested' | 'failed';
  } | null>(null);
  // Hidden multi-file <input> — the Safari/Firefox fallback for "Add files…"
  // (no File System Access picker), routing plain File objects to the snapshot path.
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const filePickerProjectEpochRef = useRef(0);
  const filePickerIntentRef = useRef<{ projectEpoch: number; projectId: string } | null>(null);
  const detailTitleRef = useRef<HTMLInputElement | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<ProjectVersionRestoreTarget | null>(null);
  const [versionsPopover, setVersionsPopover] = useState<{ projectId: string; refId: string } | null>(null);
  const versionsTriggerRef = useRef<HTMLButtonElement | null>(null);
  const restoreVisitRef = useRef<{ target: ProjectVersionRestoreTarget; trigger: HTMLButtonElement | null;
    active: boolean; focusOwner?: Element | null; reviewTarget?: VersionReviewTarget } | null>(null);
  const [flattenedAddPending, setFlattenedAddPending] = useState<{
    document: EditorDocument;
    documentId: string;
    projectId: string;
    revision: number;
  } | null>(null);

  const rollup = useMemo(() => projectRollup(project), [project]);
  const metadataRows = useMemo(() => buildMetadataRows(project), [project]);

  const visibleDocuments = photoQuery.visibleDocuments;
  const batchExport = useProjectBatchExportWorkflow('detail', project.id);
  const selection = useProjectDocumentSelection(project.id, project.documents, {
    claim: () => {
      if (documentWorkRef.current) return false;
      setWorking(true);
      return true;
    },
    release: () => setWorking(false),
    busy: () => documentWorkRef.current,
  });
  const subset = useProjectSubsetWorkflow(project.id, selection.reserveWork);
  const SubsetDialog = subset.DialogComponent;
  const collectionAppend = useProjectCollectionAppendWorkflow(project.id, selection.reserveWork);
  const CollectionAppendBody = collectionAppend.Body;
  const snapshotProjectId = project.id;
  const snapshotOpen = useProjectSnapshotOpenWorkflow(snapshotProjectId, {
    reserve: selection.reserveWork,
    open: target => actions && target.tileDocumentId
      ? actions.openLibrarySnapshotInTab(target.tileDocumentId, target.title, { preserveHubOnOpen: true })
      : Promise.resolve({ opened: false, reason: PROJECT_SNAPSHOT_OPEN_COPY.refused }),
    linked: async (target, documentId) => {
      rememberProjectDocumentLink(documentId, { projectId: snapshotProjectId, refId: target.id });
      await useLibraryStore.getState().touchProjectOpened(snapshotProjectId, target.id);
    },
  });
  const SnapshotOpenBody = snapshotOpen.view?.Body;
  const sourceRecoveryTriggerRef = useRef<HTMLButtonElement>(null);
  const sourceRecovery = useProjectSourceRecoveryWorkflow(project.id, hosted.userId, hosted.enabled && Boolean(hosted.grant), selection.reserveWork,
    (documentId, tileDocumentId) => {
      if (documentWorkRef.current || !selection.isCurrentView()) return;
      const currentProject = useLibraryStore.getState().projects.find(candidate => candidate.id === project.id);
      const ref = currentProject?.documents.find(candidate => candidate.id === documentId);
      if (currentProject && ref?.source.kind === 'snapshot' && ref.source.tileDocumentId === tileDocumentId) {
        void handleOpenDocument(ref, currentProject);
      }
    });
  const SourceRecoveryBody = sourceRecovery.presentation?.Body;
  const inspectionRequest = useSyncExternalStore(subscribeProjectVersionInspectionRequest, getProjectVersionInspectionRequest);
  const [versionInspectionNotice, setVersionInspectionNotice] = useState<string | null>(null);
  const isCurrentSelectionView = selection.isCurrentView;
  const visibleSelectedCount = visibleDocuments.filter(ref => selection.ids.has(ref.id)).length;
  useLayoutEffect(() => {
    const projectId = project.id;
    restoreVisitRef.current = null;
    versionsTriggerRef.current = null;
    setRestoreTarget(null); setVersionsPopover(null); setVersionInspectionNotice(null);
    const unsubscribe = useLibraryStore.subscribe((next, previous) => {
      if (next.hubSection === 'projects' && next.hubProjectId === projectId && next.cullRequest === null && next.projectAutomationProjectId === null
        && previous.hubSection === 'projects' && previous.hubProjectId === projectId && previous.cullRequest === null && previous.projectAutomationProjectId === null) return;
      restoreVisitRef.current = null;
      versionsTriggerRef.current = null;
      setRestoreTarget(null); setVersionsPopover(null); setVersionInspectionNotice(null);
    });
    return () => { restoreVisitRef.current = null; versionsTriggerRef.current = null; unsubscribe(); };
  }, [project.id]);
  useLayoutEffect(() => {
    const visit = restoreVisitRef.current;
    if (!visit || visit.active || restoreTarget !== null || working) return;
    restoreVisitRef.current = null;
    if (!('focusOwner' in visit) || !isCurrentSelectionView() || !visit.trigger?.isConnected || visit.trigger.disabled) return;
    const document = visit.trigger.ownerDocument;
    if (document.activeElement === visit.focusOwner || document.activeElement === document.body) visit.trigger.focus();
  }, [restoreTarget, working, isCurrentSelectionView]);
  const versionReview = useProjectVersionReviewWorkflow(project.id, {
    reserve: selection.reserveWork,
    open: resolved => { void handleOpenVersionCopy(resolved.ref, resolved.version, resolved.description, resolved.project); },
    restore: (resolved, target) => beginRestoreVersion(resolved.ref, resolved.version, resolved.description, target),
  });
  const VersionReviewBody = versionReview.view?.Body;
  const versionInspectionBlocked = versionReview.view !== null || snapshotOpen.view !== null || sourceRecovery.presentation !== null || subset.view !== null || collectionAppend.view !== null || ingestPhase !== null || exportBusy || deleteOpen
    || removeTarget !== null || cloudDialogOpen || removeRejectsOpen || archiveExportResult !== null
    || rejectRemovalResult !== null || selection.removal !== null;
  const tileCull = useProjectTileCullWorkflow({
    projectId: project.id, shown: visibleDocuments, query: photoQuery.query, sort: docSort, reset: photoQuery.resetVersion,
    modal: versionInspectionBlocked || restoreTarget !== null || flattenedAddPending !== null || versionsPopover !== null,
    busy: working, reserve: selection.reserveWork, isCurrentView: selection.isCurrentView, filterRef: photoQuery.titleInputRef,
  });
  const openSessionBlocked = working || versionInspectionBlocked || restoreTarget !== null
    || flattenedAddPending !== null || versionsPopover !== null;
  const openSession = useProjectOpenSessionWorkflow({
    project, liveDocument: activeDocument, actions, blocked: openSessionBlocked,
    reserve: selection.reserveWork, isCurrentView: selection.isCurrentView,
  });
  const clearPhotoQuery = photoQuery.clear;
  useLayoutEffect(() => {
    if (!inspectionRequest || inspectionRequest.projectId !== project.id) return;
    if (!consumeProjectVersionInspectionRequest(inspectionRequest)) return;
    if (!isCurrentSelectionView()) return;
    if (documentWorkRef.current || restoreVisitRef.current?.active || versionInspectionBlocked) {
      setVersionInspectionNotice(PROJECT_VERSION_SAVE_COPY.busy); return;
    }
    const currentProject = useLibraryStore.getState().projects.find(candidate => candidate.id === project.id);
    const currentRef = currentProject?.documents.find(candidate => candidate.id === inspectionRequest.refId);
    if (currentProject !== project || currentRef?.source.kind !== 'snapshot') {
      setVersionInspectionNotice(PROJECT_VERSION_SAVE_COPY.unavailable); return;
    }
    clearPhotoQuery();
    setVersionsPopover({ projectId: project.id, refId: inspectionRequest.refId });
    setVersionInspectionNotice(PROJECT_VERSION_SAVE_COPY.shown);
  }, [inspectionRequest, project, isCurrentSelectionView, clearPhotoQuery, versionInspectionBlocked]);

  // A Hub hit clears obstructing discovery criteria before the existing next-frame reveal.
  useEffect(() => {
    if (searchHitRefId === null) {
      return undefined;
    }
    const scrollToHit = () => {
      window.document
        .querySelector(`[data-project-doc-tile="${searchHitRefId}"]`)
        ?.scrollIntoView({ block: 'center' });
    };
    if (!projectPhotoHitNeedsReset(project.documents, photoQuery.query, searchHitRefId)) {
      scrollToHit();
      return undefined;
    }
    photoQuery.clear();
    const frame = window.requestAnimationFrame(scrollToHit);
    return () => window.cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- The hit owns one reveal; later query or metadata changes during its flash must not clear the user's new criteria.
  }, [searchHitRefId]);

  // Reject-flagged documents drive the "Remove rejects" batch action + its count.
  const rejectDocuments = useMemo(
    () => project.documents.filter((ref) => documentFlag(ref) === 'reject'),
    [project.documents],
  );

  // --- Notes autosave (one retained draft and serialized writer per project) ---
  const reportNotesFailure = useCallback((error: unknown) => {
    actions?.showToast(error instanceof Error ? error.message : PROJECT_DETAIL_COPY.notesSaveFailedToast, 'error');
  }, [actions]);

  const handleNotesChange = (value: string) => {
    const clamped = value.slice(0, MAX_LIBRARY_PROJECT_NOTES_CHARS);
    editProjectNotesDraft(project.id, clamped, setProjectNotes, reportNotesFailure);
  };

  useLayoutEffect(() => {
    shownProjectIdRef.current = project.id;
    filePickerProjectEpochRef.current += 1;
    setRemoveTarget(null);
    setFlattenedAddPending(null);
    setIngestPhase(null);
    setIngestProgress(null);
    if (addCurrentRequestRef.current?.phase === 'assessing' && addCurrentRequestRef.current.projectId !== project.id) {
      addCurrentRequestRef.current = null;
      setWorking(false);
    }
    return () => {
      shownProjectIdRef.current = null;
      filePickerProjectEpochRef.current += 1;
      filePickerIntentRef.current = null;
      archiveBuildAttemptRef.current += 1;
      const owner = ingestOwnerRef.current;
      if (owner?.projectId === project.id) {
        owner.controller.abort();
        ingestOwnerRef.current = null;
      }
    };
  }, [project.id, setWorking]);

  useLayoutEffect(() => {
    const request = addCurrentRequestRef.current;
    if (request?.phase === 'assessing' && (request.document !== activeDocument || request.revision !== activeDocument?.revision)) {
      addCurrentRequestRef.current = null;
      setWorking(false);
    }
  }, [activeDocument, activeDocument?.revision, setWorking]);

  // Re-seed disclosure state for the shown project. Notes text comes directly
  // from the project-keyed session; cleanup flushes only the outgoing project.
  useEffect(() => {
    const retainedNotes = getProjectNotesDraft(project.id);
    setBriefOpen(false);
    setContextOpen(false);
    setNotesOpen(retainedNotes !== null || notesDefaultOpen(project.notes));
    setDocSort('added');
    setRemoveRejectsOpen(false);
    setRestoreTarget(null);
    // Cull is now global store state (a full-bleed sibling of the hub); close any
    // open overlay so it never lingers when switching into a different project.
    closeCull();
    setDragActive(false);
    setExportBusy(false);
    setArchiveExportResult(null);
    return () => {
      flushProjectNotesDraft(project.id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Keyed on the project id only: re-seeding on every `project` identity change, such as a re-sort after this surface's own save, would clobber typing.
  }, [project.id]);

  // A card or hub-search result replaces the grid with this detail pane. Give
  // its title entry focus after commit when no connected control already owns
  // focus; a returning dialog or Jobs launcher keeps its focus instead.
  useEffect(() => {
    const projectId = project.id;
    const frame = window.requestAnimationFrame(() => {
      const title = detailTitleRef.current;
      if (!title?.isConnected || shownProjectIdRef.current !== projectId || title.closest('[inert]')) return;
      const document = title.ownerDocument;
      const active = document.activeElement;
      if (active?.isConnected && active !== document.body && active !== document.documentElement) return;
      title.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [project.id]);

  // Notify the parent when any dialog owned by this view is open (Esc-guard coord).
  useEffect(() => {
    onDialogOpenChange(deleteOpen || removeTarget !== null || cloudDialogOpen || removeRejectsOpen || restoreTarget !== null || archiveExportResult !== null || rejectRemovalResult !== null || selection.removal !== null || subset.view !== null || collectionAppend.view !== null || sourceRecovery.presentation !== null || snapshotOpen.view !== null || versionReview.view !== null);
  }, [archiveExportResult, deleteOpen, removeTarget, cloudDialogOpen, removeRejectsOpen, rejectRemovalResult, restoreTarget, selection.removal, subset.view, collectionAppend.view, sourceRecovery.presentation, snapshotOpen.view, versionReview.view, onDialogOpenChange]);
  useEffect(() => () => onDialogOpenChange(false), [onDialogOpenChange]);

  // --- Analytics: "Size on this device" (async) + device-storage meter ---
  useEffect(() => {
    let cancelled = false;
    setSizeBytes(null);
    // Sum snapshot residency bytes (tile-store `estimatedBytes`) and combine with
    // the exact metadata figure the library budget enforces. `null` (tile DB
    // unavailable) renders as an em dash rather than a misleading zero.
    void snapshotBytesForRefs(project.documents).then((snap) => {
      if (cancelled) {
        return;
      }
      setSizeBytes(snap === null ? null : snap + rollup.metadataBytes);
    });
    return () => {
      cancelled = true;
    };
  }, [project.documents, rollup.metadataBytes]);

  useEffect(() => {
    let cancelled = false;
    void estimateBrowserStorage().then((estimate) => {
      if (!cancelled) {
        setStorage(estimate);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [project.id, project.documents]);

  const canAddCurrent = Boolean(actions && activeDocument) && !working;
  const accountBoundAuthority = useLibraryStore((state) => (
    projectSyncAuthorityProjection(state, project.id, hosted.userId)
  ));
  const accountBoundDisabled = useLibraryStore((state) => (
    state.syncAuthorityReady && state.syncAuthorityAccountId === hosted.userId
    && state.syncAuthorityByProjectId[project.id] === false
  ));
  const pendingCloudDelete = retainedCloudCopyState(project, accountBoundDisabled)
    === 'delete-pending';
  const cloudAuthorityUnknown = Boolean(
    hosted.enabled && hosted.grant && accountBoundAuthority === 'unknown',
  );

  const commitTitle = () => {
    if (suppressTitleBlurRef.current) {
      suppressTitleBlurRef.current = false;
      return;
    }
    rename.submit();
  };

  // The delete dialog offers the cloud checkbox only for a backed-up project on a
  // hosted, signed-in build (item 4). Standalone / local-only projects keep the
  // plain ConfirmDialog with no cloud copy referenced anywhere.
  const showCloudDeleteOption = Boolean(
      hosted.enabled &&
      hosted.grant &&
      ((accountBoundAuthority === 'enabled' && getProjectSyncBackend()?.canMutateCloud)
        || pendingCloudDelete || cloudAuthorityUnknown),
  );

  const openDeleteDialog = () => {
    setAlsoDeleteCloud(true);
    setDeleteError(null);
    setDeleteBusy(false);
    setDeleteOpen(true);
  };

  const confirmDelete = async () => {
    if (deleteBusy) return;
    if (cloudAuthorityUnknown) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      // Remote deletion still precedes local deletion when explicitly selected.
      if (pendingCloudDelete || (showCloudDeleteOption && alsoDeleteCloud)) {
        const backend = getProjectSyncBackend();
        if (!backend) throw new Error('Cloud backup is unavailable.');
        await backend.deleteLocalAndCloudProject(project.id);
      } else {
        // A committed local deletion resolves even when its cleanup remains pending.
        await deleteProject(project.id);
      }
      discardProjectNotesDraft(project.id);
      setDeleteOpen(false);
      onDeleted?.({ deletedProjectId: project.id });
      onBack();
    } catch (error) {
      const message = error instanceof Error ? error.message : PROJECT_CLEANUP_COPY.deleteFailed;
      setDeleteError(message);
      // The shared confirmation catches rejection itself; the custom cloud
      // dialog renders deleteError and must never leak a rejected click promise.
      if (!showCloudDeleteOption) throw new Error(message);
    } finally {
      setDeleteBusy(false);
    }
  };

  const confirmRemoveDocument = async () => {
    const target = removeTarget;
    const projectId = project.id;
    if (!target) return;
    if (documentWorkRef.current) throw new Error(PROJECT_DOCUMENT_SELECTION_COPY.busy);
    setWorking(true);
    try { await removeDocumentFromProject(projectId, target.id); }
    finally { setWorking(false); }
  };

  const captureCurrentSnapshot = async (
    fidelity: 'editable' | 'flattened',
    document: EditorDocument,
    projectId: string,
    projectName: string,
    canvasActions: CanvasActions,
  ) => {
    await addCurrentDocument({ projectId, document, actions: canvasActions, addDocumentToProject, fidelity });
    canvasActions.showToast(`Added “${document.name.trim() || 'Untitled'}” to ${projectName}.`, 'success');
  };

  const saveCurrentSnapshot = async (fidelity: 'editable' | 'flattened') => {
    if (!actions || !activeDocument || documentWorkRef.current) return;
    setWorking(true);
    try {
      await captureCurrentSnapshot(fidelity, activeDocument, project.id, project.name, actions);
    } catch (error) {
      actions.showToast(error instanceof Error ? error.message : 'Could not add the document.', 'error');
    } finally {
      setWorking(false);
    }
  };

  const activeDocumentName = activeTabTitle?.trim() || activeDocument?.name.trim() || 'Untitled';

  const handleAddCurrent = async () => {
    if (!activeDocument || !actions || documentWorkRef.current || addCurrentRequestRef.current) return;
    const request: AddCurrentRequest = {
      document: activeDocument,
      phase: 'assessing',
      projectId: project.id,
      revision: activeDocument.revision,
    };
    addCurrentRequestRef.current = request;
    setWorking(true);
    try {
      const choice = editableSnapshotDecision(await assessProjectSnapshotCapacity(request.document, 'editable'));
      if (
        addCurrentRequestRef.current !== request
        || shownProjectIdRef.current !== request.projectId
        || useEditorStore.getState().document !== request.document
        || request.document.revision !== request.revision
      ) return;
      if (choice.kind === 'capture-editable') {
        request.phase = 'capturing';
        await captureCurrentSnapshot('editable', request.document, request.projectId, project.name, actions);
      } else if (choice.kind === 'confirm-flattened') {
        setFlattenedAddPending({ document: request.document, documentId: request.document.id, projectId: request.projectId, revision: request.revision });
      } else {
        actions.showToast(choice.message, 'error');
      }
    } catch (error) {
      if (request.phase === 'capturing' || (addCurrentRequestRef.current === request && shownProjectIdRef.current === request.projectId)) {
        actions.showToast(error instanceof Error ? error.message : 'Could not add the document.', 'error');
      }
    } finally {
      if (addCurrentRequestRef.current === request) {
        addCurrentRequestRef.current = null;
        if (shownProjectIdRef.current !== null) setWorking(false);
      }
    }
  };

  // Reconstruct a document ref into a File. Snapshot refs rebuild their composite
  // from the durable tile database; handle refs re-request read permission then
  // read the original file losslessly (mirrors ProjectPanel.resolveDocumentFile).
  const resolveDocumentFile = async (ref: LibraryDocumentRef): Promise<File | null> => {
    if (ref.source.kind === 'handle') {
      const granted = await ensureReadPermission(ref.source.handle);
      if (!granted) {
        throw new Error('Permission to read the file was denied.');
      }
      return ref.source.handle.getFile();
    }
    return projectDocumentToFile(ref);
  };

  const handleOpenDocument = async (ref: LibraryDocumentRef, requestedProject = project) => {
    if (!actions || documentWorkRef.current || ref.source.kind === 'placeholder') {
      return;
    }
    const attempt = documentOpenWorkflow.begin(requestedProject, ref);
    if (!attempt) return;
    setWorking(true);
    try {
      if (!actions.canAddDocumentTab) {
        if (documentOpenWorkflow.report(attempt, 'refused', PROJECT_DETAIL_COPY.openTabLimit)) {
          actions.showToast(PROJECT_DETAIL_COPY.openTabLimit, 'error');
        }
        return;
      }
      if (ref.source.kind === 'snapshot') {
        const opened = await actions.openLibrarySnapshotInTab(ref.source.tileDocumentId, ref.title, { preserveHubOnOpen: true });
        if (!opened.opened) {
          const currentView = documentOpenWorkflow.report(attempt, 'refused', opened.reason);
          if (currentView && (!Object.hasOwn(opened, 'failureReported') || opened.failureReported !== true)) {
            actions.showToast(opened.reason, 'error');
          }
          return;
        }
        // `openLibrarySnapshotInTab` has now completed, so the active editor
        // document is the exact hydrated snapshot. Record the same linkage the
        // Pro ProjectPanel uses to make Save Version available for this head.
        rememberHubSnapshotOpenLink(requestedProject.id, ref, useEditorStore.getState().document?.id);
      } else {
        const file = await resolveDocumentFile(ref);
        if (!file) {
          if (documentOpenWorkflow.report(attempt, 'refused', PROJECT_DETAIL_COPY.openPixelsUnavailable)) {
            actions.showToast(PROJECT_DETAIL_COPY.openPixelsUnavailable, 'error');
          }
          return;
        }
        const opened = await actions.openFileByMode(file, 'open', { preserveHubOnOpen: true });
        if (!opened.opened) {
          documentOpenWorkflow.report(attempt, 'not-opened');
          return;
        }
      }
      void touchProjectOpened(requestedProject.id, ref.id);
      documentOpenWorkflow.opened(attempt);
    } catch (error) {
      const message = error instanceof Error ? error.message : PROJECT_DETAIL_COPY.openDocumentFailed;
      if (documentOpenWorkflow.report(attempt, 'refused', message)) actions.showToast(message, 'error');
    } finally {
      if (documentOpenWorkflow.finish(attempt)) setWorking(false);
    }
  };

  // Open a saved version as a NON-DESTRUCTIVE copy in a new tab. Reuses the exact
  // rehydration path `handleOpenDocument` walks, but against a synthetic snapshot
  // ref that points at the version's own tile copy — the real ref is never
  // touched (no `touchProjectOpened`, no head swap). Respects the 8-tab cap with
  // the same cap-aware messaging.
  const handleOpenVersionCopy = async (
    ref: LibraryDocumentRef,
    version: LibraryDocumentVersion,
    description: string,
    requestedProject = project,
  ) => {
    if (!actions || documentWorkRef.current) {
      return;
    }
    const attempt = documentOpenWorkflow.begin(requestedProject, ref, version, description);
    if (!attempt) return;
    setWorking(true);
    try {
      if (!actions.canAddDocumentTab) {
        if (documentOpenWorkflow.report(attempt, 'refused', PROJECT_DETAIL_COPY.openTabLimit)) {
          actions.showToast(PROJECT_DETAIL_COPY.openTabLimit, 'error');
        }
        return;
      }
      const opened = await actions.openLibrarySnapshotInTab(version.tileDocumentId, version.title ?? ref.title, { preserveHubOnOpen: true });
      if (!opened.opened) {
        const currentView = documentOpenWorkflow.report(attempt, 'refused', opened.reason);
        if (currentView && (!Object.hasOwn(opened, 'failureReported') || opened.failureReported !== true)) {
          actions.showToast(opened.reason, 'error');
        }
        return;
      }
      documentOpenWorkflow.opened(attempt);
    } catch (error) {
      const message = error instanceof Error ? error.message : PROJECT_DETAIL_COPY.openVersionFailed;
      if (documentOpenWorkflow.report(attempt, 'refused', message)) actions.showToast(message, 'error');
    } finally {
      if (documentOpenWorkflow.finish(attempt)) setWorking(false);
    }
  };

  const retryOpenDocument = () => {
    if (documentWorkRef.current || !actions) return;
    const target = documentOpenWorkflow.resolveRetry();
    if (!target) return;
    if (target.version) {
      if (!target.versionDescription) return;
      void handleOpenVersionCopy(target.ref, target.version, target.versionDescription, target.project);
    } else {
      void handleOpenDocument(target.ref, target.project);
    }
  };

  const beginRestoreVersion = (ref: LibraryDocumentRef, version: LibraryDocumentVersion, description: string, reviewTarget?: VersionReviewTarget) => {
    if (documentWorkRef.current || restoreVisitRef.current?.active || !selection.isCurrentView()) return;
    const target: ProjectVersionRestoreTarget = { projectId: project.id, ref: { id: ref.id, title: ref.title }, version: { id: version.id }, description };
    restoreVisitRef.current = { target, trigger: versionsTriggerRef.current, active: true, ...(reviewTarget ? { reviewTarget } : {}) };
    setVersionsPopover(null);
    setRestoreTarget(target);
  };
  const closeRestoreVersion = (target: ProjectVersionRestoreTarget, focusOwner?: Element | null) => {
    const visit = restoreVisitRef.current;
    if (!visit?.active || visit.target !== target) return;
    visit.active = false;
    if (focusOwner !== undefined) visit.focusOwner = focusOwner;
    setRestoreTarget(current => current === target ? null : current);
  };
  const confirmRestoreVersion = async (target: ProjectVersionRestoreTarget): Promise<ProjectVersionRestoreOutcome> => {
    const visit = restoreVisitRef.current;
    if (!visit?.active || visit.target !== target) return { status: 'retired' };
    if (visit.reviewTarget && !versionReview.isSourceCurrent(visit.reviewTarget)) return { status: 'not-restored' };
    const request = selection.reserveWork();
    if (!request) return { status: 'busy' };
    const projectId = target.projectId;
    try {
      const result = await restoreDocumentVersion(projectId, target.ref.id, target.version.id);
      if (!request.current() || restoreVisitRef.current !== visit || !visit.active) return { status: 'retired' };
      return { status: result.status === 'changed' ? 'changed' : 'not-restored' };
    } catch (error) {
      if (!request.current() || restoreVisitRef.current !== visit || !visit.active) return { status: 'retired' };
      return { status: 'unconfirmed', ...(error instanceof Error ? { reason: error.message.slice(0, 1024) } : {}) };
    } finally { request.finish(); }
  };
  const viewRestoreVersions = (target: ProjectVersionRestoreTarget): ProjectVersionViewOutcome => {
    const visit = restoreVisitRef.current;
    if (!visit?.active || visit.target !== target || target.projectId !== project.id || !selection.isCurrentView()) return 'unavailable';
    if (documentWorkRef.current) return 'busy';
    const ref = useLibraryStore.getState().projects.find(entry => entry.id === target.projectId)?.documents.find(entry => entry.id === target.ref.id);
    if (ref?.source.kind !== 'snapshot') return 'unavailable';
    photoQuery.clear();
    setVersionsPopover({ projectId: target.projectId, refId: target.ref.id });
    closeRestoreVersion(target);
    return 'shown';
  };

  const handleExportDocument = async (ref: LibraryDocumentRef) => {
    if (!actions || documentWorkRef.current || ref.source.kind === 'placeholder') {
      return;
    }
    setWorking(true);
    try {
      // Handle-aware resolution so a linked-file ref exports its original bytes;
      // snapshot refs rebuild + encode a PNG via `projectDocumentToFile`.
      const file = await resolveDocumentFile(ref);
      if (!file) {
        actions.showToast('This document’s pixels are no longer available.', 'error');
        return;
      }
      downloadBlob(file, file.name);
    } catch (error) {
      actions.showToast(error instanceof Error ? error.message : 'Export failed.', 'error');
    } finally {
      setWorking(false);
    }
  };

  // Batch export of the currently-filtered set — `runProjectExport` verbatim with
  // the same handle-aware resolver + download deps as the per-document export.
  const handleBatchExport = async () => {
    if (!actions || documentWorkRef.current || visibleDocuments.length === 0) {
      return;
    }
    const request = selection.reserveWork();
    if (!request) return;
    try {
      const result = await batchExport.run(project, photoQueryBatchExportLabel(photoQuery.query), visibleDocuments, {
        resolveFile: resolveDocumentFile,
        download: (file, fileName) => downloadBlob(file, fileName),
      }, request);
      if (result?.termination === 'completed' && request.current() && result.current()) {
        actions.showToast(summarizeProjectExport(result.summary), projectExportTone(result.summary));
      }
    } finally {
      request.finish();
    }
  };

  // Remove every reject-flagged document in sequence so snapshot cleanup runs
  // per ref. The confirmation remains open while this runs; failures are
  // aggregated so a partial result can be reviewed and retried safely.
  const confirmRemoveRejects = async () => {
    const request = selection.reserveWork();
    if (!request) throw new Error(PROJECT_DOCUMENT_SELECTION_COPY.busy);
    const projectId = project.id;
    const targets = [...rejectDocuments];
    let projectMissing = false;
    try {
      const result = await removeRejectedDocumentsSequentially(targets, async documentId => {
        if (projectMissing || !request.current()) throw new Error(PROJECT_DOCUMENT_SELECTION_COPY.stopped);
        const outcome = await removeDocumentFromProject(projectId, documentId);
        if (outcome.status === 'missing') projectMissing = true;
        if (outcome.status !== 'changed') throw new Error(PROJECT_DOCUMENT_SELECTION_COPY.removalUnconfirmed);
      });
      if (request.current()) setRejectRemovalResult(result);
    } finally { request.finish(); }
  };

  const captureSelectedDocuments = () => {
    const currentProject = useLibraryStore.getState().projects.find(entry => entry.id === project.id);
    return selection.capture(sortDocuments(currentProject?.documents ?? [], docSort));
  };
  const selectedExport: ProjectSelectionExport = (refs, request, progress) => batchExport.run(
    project, PROJECT_BATCH_EXPORT_COPY.selected, refs,
    { resolveFile: resolveDocumentFile, download: (file, fileName) => downloadBlob(file, fileName) }, request, progress,
  );
  const retrySelectedAvailable = (selection.result?.operation.kind !== 'export' || actions !== null)
    && (selection.result?.outcomes.some(outcome => outcome.status === 'unconfirmed'
      && project.documents.some(ref => ref.id === outcome.target.id)) ?? false);

  // --- IMP9 pillar 1: CPU-only bulk ingest (no tabs, one aggregate toast) ---
  const isCurrentIngest = useCallback((owner: DetailIngestOwner) => (
    ingestOwnerRef.current === owner && shownProjectIdRef.current === owner.projectId
  ), []);

  const releaseIngest = useCallback((owner: DetailIngestOwner) => {
    if (ingestOwnerRef.current !== owner) return;
    ingestOwnerRef.current = null;
    if (shownProjectIdRef.current === owner.projectId) {
      setIngestPhase(null);
      setIngestProgress(null);
    }
  }, []);

  const beginIngest = useCallback((route: ProjectImportRoute): DetailIngestOwner | null => {
    if (ingestOwnerRef.current || shownProjectIdRef.current !== project.id || cardIngest?.hasRequest(project.id)) return null;
    const owner: DetailIngestOwner = {
      controller: new AbortController(),
      phase: 'preparing',
      projectId: project.id,
      resultTicket: importResults?.capture(project.id, route) ?? null,
      scanLimitReached: false,
    };
    ingestOwnerRef.current = owner;
    setIngestPhase('preparing');
    setIngestProgress(null);
    return owner;
  }, [cardIngest, importResults, project.id]);

  const stopIngest = () => {
    if (shownProjectIdRef.current !== project.id) return;
    if (borrowedIngest) {
      borrowedIngest.stop();
      return;
    }
    const owner = ingestOwnerRef.current;
    if (!owner || owner.controller.signal.aborted) return;
    owner.controller.abort();
    if (owner.phase === 'preparing') {
      if (isCurrentIngest(owner)) importResults?.publish(owner.resultTicket, { kind: 'incomplete', resolvedTotal: null,
        stopped: true, reason: PROJECT_IMPORT_RESULT_COPY.beforeAdding, scanLimitReached: owner.scanLimitReached });
      releaseIngest(owner);
      projectImportFeedback(() => actions?.showToast(PROJECT_INGEST_STOPPED_BEFORE_ADDING, 'info'));
    } else {
      setIngestPhase('stopping');
    }
  };

  // Every entry point hands its reserved owner here after resolving sources.
  // The heavy ingest module remains lazy and Stop retains file-boundary writes.
  const runIngest = useCallback(async (owner: DetailIngestOwner, sources: IngestSource[]) => {
    if (!isCurrentIngest(owner) || owner.controller.signal.aborted || sources.length === 0) {
      releaseIngest(owner);
      return;
    }
    try {
      const { ingestFilesToProject, ingestSummaryToast } = await import('@/lib/library/bulkIngest');
      if (!isCurrentIngest(owner) || owner.controller.signal.aborted) return;
      owner.phase = 'adding';
      setIngestPhase('adding');
      setIngestProgress({ done: 0, total: sources.length });
      const summary = await ingestFilesToProject(
        sources,
        owner.projectId,
        { addDocumentToProject },
        {
          onProgress: (done, total) => {
            if (isCurrentIngest(owner)) setIngestProgress({ done, total });
          },
          signal: owner.controller.signal,
        },
      );
      if (isCurrentIngest(owner)) {
        importResults?.publish(owner.resultTicket, { kind: 'returned', summary, sources, scanLimitReached: owner.scanLimitReached });
        projectImportFeedback(() => actions?.showToast(ingestSummaryToast(summary), summary.added > 0 ? 'success' : 'info'));
      }
    } catch (error) {
      if (isCurrentIngest(owner)) {
        importResults?.publish(owner.resultTicket, { kind: 'incomplete', resolvedTotal: sources.length,
          stopped: owner.controller.signal.aborted, reason: PROJECT_IMPORT_RESULT_COPY.importFailed, scanLimitReached: owner.scanLimitReached });
        projectImportFeedback(() => actions?.showToast(error instanceof Error ? error.message : 'Could not add the files.', 'error'));
      }
    } finally {
      releaseIngest(owner);
    }
  }, [actions, addDocumentToProject, importResults, isCurrentIngest, releaseIngest]);

  // "Add files…": the File System Access multi-file picker (capturing a handle per
  // file so Chromium stores cheap handle refs) with the hidden <input multiple>
  // fallback for Safari/Firefox (snapshot path).
  const handleAddFiles = useCallback(async () => {
    if (ingestOwnerRef.current || shownProjectIdRef.current !== project.id || cardIngest?.hasRequest(project.id)) return;
    if (supportsFileSystemAccess()) {
      const owner = beginIngest('files');
      if (!owner) return;
      try {
        const picked = await pickOpenFiles();
        if (picked && picked.length > 0 && isCurrentIngest(owner) && !owner.controller.signal.aborted) {
          await runIngest(owner, picked.map((entry) => ({ file: entry.file, handle: entry.handle })));
        }
      } catch (error) {
        if (isCurrentIngest(owner) && !owner.controller.signal.aborted) {
          importResults?.publish(owner.resultTicket, { kind: 'incomplete', resolvedTotal: null, stopped: false,
            reason: PROJECT_IMPORT_RESULT_COPY.preparationFailed, scanLimitReached: owner.scanLimitReached });
          projectImportFeedback(() => actions?.showToast(error instanceof Error ? error.message : 'Could not add the files.', 'error'));
        }
      } finally {
        releaseIngest(owner);
      }
      return;
    }
    if (fileInputRef.current) {
      filePickerIntentRef.current = {
        projectEpoch: filePickerProjectEpochRef.current,
        projectId: project.id,
      };
      fileInputRef.current.click();
    }
  }, [actions, beginIngest, cardIngest, importResults, isCurrentIngest, project.id, releaseIngest, runIngest]);

  // "Add folder…": Chromium-only (the button is disabled with an honest tooltip
  // elsewhere). Enumerates the picked directory with the ingest-name predicate,
  // capped at depth 2 / 200 files, capturing each file's re-grantable handle.
  const handleAddFolder = useCallback(async () => {
    if (!supportsDirectoryPicker()) return;
    const owner = beginIngest('folder');
    if (!owner) return;
    try {
      const directory = await pickDirectory();
      if (!directory || !isCurrentIngest(owner) || owner.controller.signal.aborted) return;
      const { isIngestableFileName } = await import('@/lib/library/bulkIngest');
      if (!isCurrentIngest(owner) || owner.controller.signal.aborted) return;
      const entries = await listOpenableFilesInDirectory(directory, isIngestableFileName, {
        maxDepth: DIRECTORY_SCAN_MAX_DEPTH,
        maxFiles: DIRECTORY_SCAN_MAX_FILES,
      });
      if (!isCurrentIngest(owner) || owner.controller.signal.aborted) return;
      if (entries.length === 0) {
        importResults?.publish(owner.resultTicket, { kind: 'incomplete', resolvedTotal: 0, stopped: false,
          reason: PROJECT_IMPORT_RESULT_COPY.noSources, scanLimitReached: false });
        projectImportFeedback(() => actions?.showToast('No supported images found in that folder.', 'info'));
        return;
      }
      // The walk stops at the cap without enumerating what is past it, so the
      // ingest summary cannot report those files even as skipped. Say so here.
      if (folderScanWasTruncated(entries.length)) {
        owner.scanLimitReached = true;
        projectImportFeedback(() => actions?.showToast(folderScanLimitNotice('ingest'), 'info'));
      }
      await runIngest(owner, entries.map((entry) => ({ file: entry.file, handle: entry.handle })));
    } catch (error) {
      if (isCurrentIngest(owner) && !owner.controller.signal.aborted) {
        importResults?.publish(owner.resultTicket, { kind: 'incomplete', resolvedTotal: null, stopped: false,
          reason: PROJECT_IMPORT_RESULT_COPY.preparationFailed, scanLimitReached: owner.scanLimitReached });
        projectImportFeedback(() => actions?.showToast(error instanceof Error ? error.message : 'Could not add the folder.', 'error'));
      }
    } finally {
      releaseIngest(owner);
    }
  }, [actions, beginIngest, importResults, isCurrentIngest, releaseIngest, runIngest]);

  // Whole-pane drop: resolve a re-grantable handle per item synchronously (the
  // DataTransfer is neutered once the handler returns), then ingest handle sources
  // on Chromium or plain-File snapshot sources on Safari/Firefox.
  const handleIngestDrop = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      // The pane sits inside #canvas-workspace, whose own onDrop opens files as
      // tabs — without this, an ingest drop is double-handled by both.
      event.stopPropagation();
      setDragActive(false);
      if (ingestOwnerRef.current || shownProjectIdRef.current !== project.id || cardIngest?.hasRequest(project.id)) {
        actions?.showToast(PROJECT_INGEST_BUSY, 'info');
        return;
      }
      const files = Array.from(event.dataTransfer.files ?? []);
      const handlePromises = Array.from(event.dataTransfer.items ?? [])
        .filter((item) => item.kind === 'file')
        .map((item) => getHandleFromDataTransferItem(item));
      const hasFilePayload = files.length > 0 || handlePromises.length > 0;
      const owner = beginIngest('detail-drop');
      if (!owner) {
        actions?.showToast(PROJECT_INGEST_BUSY, 'info');
        return;
      }
      void resolveDropSources(files, handlePromises).then(
        ({ sources, truncated }) => {
          if (!isCurrentIngest(owner) || owner.controller.signal.aborted) return;
          if (sources.length === 0) {
            try {
              if (hasFilePayload) {
                importResults?.publish(owner.resultTicket, { kind: 'incomplete', resolvedTotal: 0, stopped: false,
                  reason: PROJECT_IMPORT_RESULT_COPY.noSources, scanLimitReached: truncated });
                projectImportFeedback(() => actions?.showToast(PROJECT_DETAIL_COPY.emptyDrop, 'info'));
              }
            } finally {
              releaseIngest(owner);
            }
            return;
          }
          if (truncated) {
            owner.scanLimitReached = true;
            projectImportFeedback(() => actions?.showToast(folderScanLimitNotice('ingest'), 'info'));
          }
          void runIngest(owner, sources);
        },
        () => {
          if (isCurrentIngest(owner) && !owner.controller.signal.aborted) {
            importResults?.publish(owner.resultTicket, { kind: 'incomplete', resolvedTotal: null, stopped: false,
              reason: PROJECT_IMPORT_RESULT_COPY.preparationFailed, scanLimitReached: owner.scanLimitReached });
            projectImportFeedback(() => actions?.showToast(DROP_SOURCE_READ_FAILED, 'error'));
          }
          releaseIngest(owner);
        },
      );
    },
    [actions, beginIngest, cardIngest, importResults, isCurrentIngest, project.id, releaseIngest, runIngest],
  );

  // Hidden-input fallback change handler: no handles, so every file takes the
  // durable snapshot path. Resets the input so re-picking the same file re-fires.
  const handleFileInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const intent = filePickerIntentRef.current;
    filePickerIntentRef.current = null;
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    if (
      files.length > 0
      && intent?.projectId === project.id
      && intent.projectEpoch === filePickerProjectEpochRef.current
      && shownProjectIdRef.current === intent.projectId
      && event.currentTarget === fileInputRef.current
    ) {
      const owner = beginIngest('files');
      if (owner) {
        void runIngest(owner, files.map((file) => ({ file })));
      } else {
        actions?.showToast(PROJECT_INGEST_BUSY, 'info');
      }
    }
  };

  // --- IMP9 pillar 5: portable one-file .gimpshoproj export ---
  // Dynamic-imports the codec, feeds it the snapshot loader + a handle resolver
  // that returns null on denial (so the doc is excluded, not thrown), downloads
  // the archive, and reports any placeholder documents skipped for living on
  // another device.
  const handleExportProject = useCallback(async () => {
    if (exportBusy || project.documents.length === 0) {
      return;
    }
    const attempt = ++archiveBuildAttemptRef.current;
    setExportBusy(true);
    try {
      const { buildProjectArchiveWithManifest } = await import('@/lib/project/projectArchive');
      const { bytes, manifest } = await buildProjectArchiveWithManifest(project, {
        loadSnapshot: (tileDocumentId) => loadProjectDocumentSnapshot(tileDocumentId),
        resolveHandleFile: async (ref) => {
          if (ref.source.kind !== 'handle') {
            return null;
          }
          const granted = await ensureReadPermission(ref.source.handle);
          return granted ? ref.source.handle.getFile() : null;
        },
      });
      if (shownProjectIdRef.current !== project.id || archiveBuildAttemptRef.current !== attempt) return;
      if (manifest.documents.length === 0 || manifest.excluded.length > 0) {
        setArchiveExportResult({
          bytes,
          excluded: manifest.excluded,
          includedCount: manifest.documents.length,
          projectId: project.id,
          requestStatus: 'ready',
        });
        return;
      }
      downloadBlob(new Blob([uint8ArrayToArrayBuffer(bytes)], { type: 'application/x-gimpshop-project' }), `${sanitizeProjectFileName(project.name)}.gimpshoproj`);
      actions?.showToast(PROJECT_DETAIL_COPY.archiveDownloadRequested(project.name), 'info');
    } catch (error) {
      if (shownProjectIdRef.current === project.id && archiveBuildAttemptRef.current === attempt) {
        actions?.showToast(error instanceof Error ? error.message : 'Export failed.', 'error');
      }
    } finally {
      if (archiveBuildAttemptRef.current === attempt) setExportBusy(false);
    }
  }, [actions, exportBusy, project]);

  const downloadPartialArchive = useCallback(() => {
    if (!archiveExportResult || archiveExportResult.projectId !== project.id) return;
    try {
      downloadBlob(
        new Blob([uint8ArrayToArrayBuffer(archiveExportResult.bytes)], { type: 'application/x-gimpshop-project' }),
        `${sanitizeProjectFileName(project.name)}.gimpshoproj`,
      );
      setArchiveExportResult((current) => current === archiveExportResult
        ? { ...current, requestStatus: 'requested' }
        : current);
    } catch {
      setArchiveExportResult((current) => current === archiveExportResult
        ? { ...current, requestStatus: 'failed' }
        : current);
    }
  }, [archiveExportResult, project.id, project.name]);

  const meter = storage ? storageMeterMeta(storage.usageBytes, storage.quotaBytes) : null;
  const notesLength = notesDraft.length;
  const BriefChevron = briefOpen ? ChevronDown : ChevronRight;
  const NotesChevron = notesOpen ? ChevronDown : ChevronRight;
  const filterActive = photoQuery.active;
  const canPickFolder = supportsDirectoryPicker();
  const ingestBusy = ingestPhase !== null;

  return (
    <div
      className="relative min-h-0 flex-1 overflow-y-auto p-4"
      data-project-detail={project.id}
      data-project-ingest-drop="true"
      onPointerDownCapture={tileCull.cancelFocus}
      ref={tileCull.paneRef}
      onDragLeave={(event) => {
        if (event.currentTarget === event.target) {
          setDragActive(false);
        }
      }}
      onDragOver={(event) => {
        event.preventDefault();
        if (ingestOwnerRef.current || shownProjectIdRef.current !== project.id || cardIngest?.hasRequest(project.id)) {
          setDragActive(false);
        } else if (!dragActive) {
          setDragActive(true);
        }
      }}
      onDrop={handleIngestDrop}
    >
      {/* Hidden multi-file input — Safari/Firefox fallback for "Add files…". */}
      <input
        accept=".png,.jpg,.jpeg,.webp,.psd,.psb,.ora,.gimpshop"
        className="hidden"
        key={project.id}
        multiple
        onChange={handleFileInputChange}
        ref={fileInputRef}
        type="file"
      />
      {/* Whole-pane drop affordance — a non-interactive (pointer-events-none)
          dashed accent overlay shown while dragging over the pane. It carries the
          onPointerDown stopPropagation seal (a no-op while non-interactive, but it
          keeps the #canvas-workspace overlay convention explicit). */}
      {dragActive && !ingestBusy ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-2 z-40 grid place-items-center rounded-lg border-2 border-dashed border-accent bg-accent-veil"
          data-project-ingest-affordance="true"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <span className="flex items-center gap-2 rounded bg-panel-raised px-3 py-1.5 text-[12px] font-medium text-primary shadow-lg">
            <Upload aria-hidden="true" className="h-4 w-4 text-accent" />
            Drop to add to {project.name}
          </span>
        </div>
      ) : null}
      {/* Header: Back, inline title, compact color chips, Delete — one row.
          (IMP10 D1) Documents lead this view now; the color swatches compact into
          the header using the ProjectsSection h-4 w-4 chip idiom. */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          aria-label="Back to all projects"
          className="focus-ring inline-flex h-7 items-center gap-1.5 rounded border border-border bg-panel-raised px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-hover"
          data-project-detail-back="true"
          onClick={onBack}
          type="button"
        >
          <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
          All projects
        </button>
        <input
          aria-label="Project title"
          aria-describedby={rename.view && rename.view.phase !== 'draft' ? 'project-detail-rename-outcome' : undefined}
          aria-busy={rename.busy}
          className="focus-ring h-8 min-w-0 flex-1 rounded border border-transparent bg-transparent px-2 text-[15px] font-semibold text-primary hover:border-border focus:border-border focus:bg-input"
          data-project-detail-title="true"
          onBlur={commitTitle}
          onChange={(event) => {
            rename.changeName(project.id, project.name, event.currentTarget.value);
          }}
          onFocus={() => {
            suppressTitleBlurRef.current = false;
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
              if (event.key === 'Escape') event.stopPropagation();
              return;
            }
            if (event.key === 'Enter') {
              event.preventDefault();
              event.currentTarget.blur();
            } else if (event.key === 'Escape') {
              // An editable draft owns Escape and its following blur. Pending
              // and uncertain requests keep their text until explicit recovery.
              event.preventDefault();
              event.stopPropagation();
              suppressTitleBlurRef.current = true;
              if (!rename.readOnly) {
                rename.cancelDraft();
                event.currentTarget.blur();
              }
            }
          }}
          ref={detailTitleRef}
          readOnly={rename.readOnly}
          value={rename.view?.name ?? project.name}
        />
        {/* Compact color chips (h-4 w-4), matching ProjectsSection's filter dots.
            Every "Set project color …" aria-label + data-project-color attr is
            preserved so projects-browser's aria-pressed assertion survives. */}
        <div className="flex flex-wrap items-center gap-1" data-project-color-row="true" role="group" aria-label="Project color">
          {PROJECT_COLOR_TAGS.map((tag) => (
            <button
              aria-label={`Set project color ${tag}`}
              aria-pressed={project.colorTag === tag}
              className={
                'focus-ring grid h-6 w-6 place-items-center rounded-full transition-transform duration-150 ease-pro hover:scale-110 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10 '
              }
              data-project-color={tag}
              key={tag}
              onClick={() => {
                void setProjectColor(project.id, tag).catch(() => {
                  actions?.showToast(PROJECT_DETAIL_COPY.colorSaveFailed(project.name), 'error');
                });
              }}
              type="button"
            >
              <span
                aria-hidden="true"
                className={
                  'h-4 w-4 rounded-full border ' +
                  (project.colorTag === tag ? 'border-primary ring-2 ring-accent' : 'border-border')
                }
                style={{ backgroundColor: PROJECT_COLOR_HEX[tag] }}
              />
            </button>
          ))}
          <button
            aria-label="Set project color none"
            aria-pressed={!project.colorTag}
            className={
              'focus-ring grid h-6 w-6 place-items-center rounded-full transition-transform duration-150 ease-pro hover:scale-110 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10 '
            }
            data-project-color-none="true"
            onClick={() => {
              void setProjectColor(project.id, null).catch(() => {
                actions?.showToast(PROJECT_DETAIL_COPY.colorSaveFailed(project.name), 'error');
              });
            }}
            type="button"
          >
            <span
              aria-hidden="true"
              className={
                'grid h-4 w-4 place-items-center rounded-full border text-muted ' +
                (!project.colorTag ? 'border-primary ring-2 ring-accent' : 'border-border')
              }
            >
              <X aria-hidden="true" className="h-2.5 w-2.5" />
            </span>
          </button>
        </div>
        <button
          aria-label="Delete project"
          className="focus-ring inline-flex h-7 w-7 items-center justify-center rounded border border-transparent text-secondary transition-colors duration-150 ease-pro hover:border-danger hover:bg-danger-surface hover:text-danger"
          data-project-detail-delete="true"
          onClick={openDeleteDialog}
          type="button"
        >
          <Trash2 aria-hidden="true" className="h-4 w-4" />
        </button>
      </div>

      {rename.view && rename.view.phase !== 'draft' ? <div className="mt-3 space-y-2">
        <ProjectRenameOutcome id="project-detail-rename-outcome" workflow={rename} />
        {rename.readOnly && !rename.busy ? <button
          className="focus-ring min-h-[32px] rounded border border-border bg-panel-raised px-3 py-1.5 text-[12px] text-primary hover:bg-hover [@media(pointer:coarse)]:min-h-[44px]"
          onClick={rename.close} type="button">{PROJECT_RENAME_COPY.close}</button> : null}
      </div> : null}

      {/* Documents grid — leads the view (IMP10 D1) so photos are the subject */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[12px] font-semibold text-primary">Documents</h3>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {project.documents.length > 0 ? (
            <Tooltip content={ingestBusy ? AUTOMATE_PROJECT_INGEST_BUSY_REASON : PROJECT_AUTOMATION_LAUNCH_TOOLTIP} side="left">
              {canAutomateProject(project.documents.length, ingestBusy) ? <button
                aria-label={PROJECT_AUTOMATION_LAUNCH_ACCESSIBLE_NAME}
                className="focus-ring inline-flex h-11 items-center gap-1.5 rounded border border-accent-muted bg-accent-muted px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-action hover:ring-1 hover:ring-inset hover:ring-action-border hover:text-white sm:h-9 [@media(pointer:coarse)]:h-11"
                data-project-automation-open="true"
                onClick={() => {
                  if (ingestOwnerRef.current || shownProjectIdRef.current !== project.id || cardIngest?.hasRequest(project.id)) return;
                  openProjectAutomation(project.id);
                }}
                type="button"
              >
                <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
                {PROJECT_AUTOMATION_LAUNCH_LABEL}
              </button> : <DisabledProjectAction
                ariaLabel={`${PROJECT_AUTOMATION_LAUNCH_ACCESSIBLE_NAME} unavailable: ${AUTOMATE_PROJECT_INGEST_BUSY_REASON}`}
                className="focus-ring inline-flex h-11 items-center gap-1.5 rounded border border-accent-muted bg-accent-muted px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro sm:h-9 [@media(pointer:coarse)]:h-11"
                dataAttributes={{ 'data-project-automation-open': 'true' }}
              >
                <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
                {PROJECT_AUTOMATION_LAUNCH_LABEL}
              </DisabledProjectAction>}
            </Tooltip>
          ) : null}
          {visibleDocuments.length > 0 ? (
            <Tooltip content={photoQueryCullTooltip(photoQuery.query, visibleDocuments.length)} side="left">
              <button
                aria-label="Cull documents"
                className="focus-ring inline-flex h-7 items-center gap-1.5 rounded border border-border bg-input px-2.5 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                data-cull-open="true"
                onClick={() => { if (visibleDocuments.length > 0) openCull(project.id, 0, visibleDocuments.map((ref) => ref.id)); }}
                type="button"
              >
                <Eye aria-hidden="true" className="h-3.5 w-3.5" />
                Cull
              </button>
            </Tooltip>
          ) : null}
          {/* IMP9 pillar 1: bulk ingest without opening tabs. */}
          <Tooltip content={ingestBusy ? 'Finish adding files before adding more.' : 'Add image files to this project'} side="left">
            {ingestBusy ? <DisabledProjectAction
              ariaLabel="Add files"
              className="focus-ring inline-flex h-7 items-center gap-1.5 rounded border border-border bg-input px-2.5 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro"
              dataAttributes={{ 'data-project-ingest-add-files': 'true' }}
            >
              <FilePlus2 aria-hidden="true" className="h-3.5 w-3.5" />
              Add files…
            </DisabledProjectAction> : <button
              className="focus-ring inline-flex h-7 items-center gap-1.5 rounded border border-border bg-input px-2.5 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
              data-project-ingest-add-files="true"
              onClick={() => void handleAddFiles()}
              type="button"
            >
              <FilePlus2 aria-hidden="true" className="h-3.5 w-3.5" />
              Add files…
            </button>}
          </Tooltip>
          <Tooltip content={ingestBusy ? 'Finish adding files before adding a folder.' : canPickFolder ? addFolderTooltip() : 'Folder import needs a Chromium browser'} side="left">
            {ingestBusy || !canPickFolder ? <DisabledProjectAction
              ariaLabel="Add folder"
              className="focus-ring inline-flex h-7 items-center gap-1.5 rounded border border-border bg-input px-2.5 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro"
              dataAttributes={{ 'data-project-ingest-add-folder': 'true' }}
            >
              <FolderPlus aria-hidden="true" className="h-3.5 w-3.5" />
              Add folder…
            </DisabledProjectAction> : <button
              className="focus-ring inline-flex h-7 items-center gap-1.5 rounded border border-border bg-input px-2.5 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
              data-project-ingest-add-folder="true"
              onClick={() => void handleAddFolder()}
              type="button"
            >
              <FolderPlus aria-hidden="true" className="h-3.5 w-3.5" />
              Add folder…
            </button>}
          </Tooltip>
          {/* IMP9 pillar 5: one-file portable project export. */}
          <Tooltip content={exportBusy ? 'Finish exporting this project before starting another export.' : project.documents.length === 0 ? 'Add a document before exporting this project.' : 'Export this project as a portable .gimpshoproj file'} side="left">
            {exportBusy || project.documents.length === 0 ? <DisabledProjectAction
              ariaLabel="Export project"
              className="focus-ring inline-flex h-7 items-center gap-1.5 rounded border border-border bg-input px-2.5 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro"
              dataAttributes={{ 'data-project-export-archive': 'true' }}
            >
              <Package aria-hidden="true" className="h-3.5 w-3.5" />
              {exportBusy ? 'Exporting…' : 'Export project…'}
            </DisabledProjectAction> : <button
              aria-label="Export project"
              className="focus-ring inline-flex h-7 items-center gap-1.5 rounded border border-border bg-input px-2.5 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
              data-project-export-archive="true"
              onClick={() => void handleExportProject()}
              type="button"
            >
              <Package aria-hidden="true" className="h-3.5 w-3.5" />
              {exportBusy ? 'Exporting…' : 'Export project…'}
            </button>}
          </Tooltip>
          <Tooltip content={working ? PROJECT_BUSY_REFUSAL : canAddCurrent ? PROJECT_DETAIL_COPY.addCurrentTooltip(activeDocumentName) : 'Open or create a document before adding it'} side="left">
            {!canAddCurrent ? <DisabledProjectAction
              ariaLabel={refusedProjectControlName(PROJECT_DETAIL_COPY.addCurrentLabel(activeDocumentName), working ? PROJECT_BUSY_REFUSAL : null)}
              className="focus-ring inline-flex h-7 items-center gap-1.5 rounded border border-accent-muted bg-accent-muted px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro"
              dataAttributes={{ 'data-project-add-current': 'true' }}
            >
              <ImagePlus aria-hidden="true" className="h-3.5 w-3.5" />
              {PROJECT_DETAIL_COPY.addCurrentLabel(activeDocumentName)}
            </DisabledProjectAction> : <button
              aria-label={PROJECT_DETAIL_COPY.addCurrentLabel(activeDocumentName)}
              className="focus-ring inline-flex h-7 items-center gap-1.5 rounded border border-accent-muted bg-accent-muted px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-action hover:ring-1 hover:ring-inset hover:ring-action-border hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
              data-project-add-current="true"
              onClick={() => void handleAddCurrent()}
              type="button"
            >
              <ImagePlus aria-hidden="true" className="h-3.5 w-3.5" />
              {PROJECT_DETAIL_COPY.addCurrentLabel(activeDocumentName)}
            </button>}
          </Tooltip>
        </div>
      </div>

      <section className="mt-5 overflow-hidden rounded border border-border bg-input" data-project-context-section="true">
        <button type="button" aria-expanded={contextOpen} aria-controls="project-context-return"
          className="focus-ring flex min-h-11 w-full items-center gap-2 bg-panel-raised px-3 py-2 text-left text-[12px] text-primary hover:bg-hover"
          onClick={() => setContextOpen(open => !open)}>{PROJECT_CONTEXT_RETURN_COPY.title}</button>
        {contextOpen && <div id="project-context-return"><Suspense fallback={<p role="status" className="p-3 text-[12px] text-secondary">{PROJECT_CONTEXT_RETURN_COPY.loading}</p>}>
          <ProjectContextReturnMount key={project.id} project={project} onNavigateToAsk={() => useEditorStore.getState().leaveHubForAsk()} />
        </Suspense></div>}
      </section>

      {/* One import owner carries preparation, adding and file-boundary Stop. */}
      {ingestPhase ? (
        <div className="mt-2 flex items-center gap-2">
          <p
            className="flex items-center gap-1.5 text-[11px] text-secondary"
            data-ingest-progress="true"
            role="status"
          >
            <Upload aria-hidden="true" className="h-3.5 w-3.5 text-accent" />
            {ingestPhase === 'preparing'
              ? PROJECT_INGEST_PREPARING
              : ingestPhase === 'stopping'
                ? PROJECT_INGEST_STOPPING
                : ingestProgress
                  ? projectIngestAdding(ingestProgress.done, ingestProgress.total)
                  : PROJECT_INGEST_PREPARING}
          </p>
          <button
            className={`focus-ring inline-flex ${DIALOG_ACTION_HEIGHT_CLASS} items-center rounded border border-border bg-input px-2.5 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-wait disabled:opacity-50`}
            data-ingest-stop="true"
            disabled={ingestPhase === 'stopping'}
            onClick={stopIngest}
            title={ingestPhase === 'preparing' ? PROJECT_INGEST_PREPARING_STOP_TOOLTIP : PROJECT_INGEST_STOP_TOOLTIP}
            type="button"
          >
            {INGEST_STOP_LABEL}
          </button>
        </div>
      ) : null}

      {/* Discovery and sort share one projection for every shown-document action. */}
      {project.documents.length > 0 ? (
        <div>
          <ProjectPhotoFilterBar key={project.id} query={photoQuery.query} active={photoQuery.active} expanded={photoQuery.expanded}
            dateError={photoQuery.dateError} cameraOptions={photoQuery.cameraOptions} shown={visibleDocuments.length}
            total={project.documents.length} titleInputRef={photoQuery.titleInputRef}
            onChange={patch => { tileCull.cancelFocus(); photoQuery.change(patch); }}
            onClear={() => { tileCull.cancelFocus(); photoQuery.clear(); }} onExpandedChange={photoQuery.setExpanded} resetVersion={photoQuery.resetVersion} />
          <div className="mt-2 flex items-center justify-end gap-1.5" data-doc-sort="true">
            <span className="text-[10px] uppercase tracking-wide text-muted">Sort</span>
            <Select
              className="h-6 [@media(pointer:coarse)]:min-h-11"
              label="Sort documents"
              onChange={(value) => { tileCull.cancelFocus(); setDocSort(value as DocumentSortOrder); }}
              options={DOCUMENT_SORT_OPTIONS}
              value={docSort}
            />
          </div>
        </div>
      ) : null}

      {/* The batch bar exports the projection; reject removal always names its whole-project scope. */}
      {filterActive ? (
        <div
          className="mt-2 flex flex-wrap items-center gap-2 rounded border border-border bg-input px-2.5 py-1.5"
          data-doc-batch-bar="true"
        >
          <span className="numeric text-[11px] text-muted" data-doc-batch-count="true">
            {projectPhotoShownCount(visibleDocuments.length, project.documents.length)}
          </span>
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <button
              aria-label={photoQueryBatchExportLabel(photoQuery.query)}
              className="focus-ring inline-flex h-6 items-center gap-1.5 rounded border border-border bg-panel-raised px-2 text-[11px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 [@media(pointer:coarse)]:min-h-11"
              data-doc-batch-export="true"
              disabled={working || visibleDocuments.length === 0}
              onClick={() => void handleBatchExport()}
              type="button"
            >
              <Download aria-hidden="true" className="h-3 w-3" />
              {photoQueryBatchExportLabel(photoQuery.query)}
            </button>
            {photoQuery.query.flag === 'reject' ? (
              <button
                aria-label={PROJECT_PHOTO_QUERY_COPY.removeRejectsScope}
                className="focus-ring inline-flex h-6 items-center gap-1.5 rounded border border-transparent px-2 text-[11px] font-medium text-secondary transition-colors duration-150 ease-pro hover:border-danger hover:bg-danger-surface hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 [@media(pointer:coarse)]:min-h-11"
                data-doc-batch-remove-rejects="true"
                disabled={working || rejectDocuments.length === 0}
                onClick={() => setRemoveRejectsOpen(true)}
                type="button"
              >
                <Trash2 aria-hidden="true" className="h-3 w-3" />
                {PROJECT_PHOTO_QUERY_COPY.removeRejects}
              </button>
            ) : null}
          </div>
          {photoQuery.query.flag === 'reject' ? <p className="w-full text-[11px] text-secondary">
            {PROJECT_PHOTO_QUERY_COPY.removeRejectsHelp}
          </p> : null}
        </div>
      ) : null}

      {hosted.enabled && hosted.grant ? <button
        ref={sourceRecoveryTriggerRef}
        className="focus-ring mt-3 min-h-8 rounded border border-border bg-input px-3 text-[12px] text-primary hover:bg-hover aria-disabled:opacity-40"
        aria-disabled={working || versionInspectionBlocked || restoreTarget !== null || !getProjectSyncBackend()}
        onClick={event => {
          if (!documentWorkRef.current && !versionInspectionBlocked && restoreTarget === null) sourceRecovery.begin(event.currentTarget);
        }} type="button">{PROJECT_SOURCE_RECOVERY_COPY.launch}</button> : null}
      {sourceRecovery.presentation ? <Dialog open title={PROJECT_SOURCE_RECOVERY_COPY.title}
        onOpenChange={open => { if (!open) sourceRecovery.close(); }} surfaceWidthClass="w-[min(640px,calc(100vw-24px))]">
        {SourceRecoveryBody && sourceRecovery.presentation.controller
          ? <SourceRecoveryBody controller={sourceRecovery.presentation.controller} />
          : <div className="space-y-3 py-3">
            <p role="status" className="text-[12px] text-primary">{sourceRecovery.presentation.loading ? PROJECT_SOURCE_RECOVERY_COPY.loading : PROJECT_SOURCE_RECOVERY_COPY.loadFailed}</p>
            {!sourceRecovery.presentation.loading ? <button className="focus-ring min-h-8 rounded border border-border bg-input px-3 text-[12px] text-primary hover:bg-hover"
              onClick={sourceRecovery.retry} type="button">{PROJECT_SOURCE_RECOVERY_COPY.retryLoad}</button> : null}
          </div>}
        <button className="focus-ring min-h-8 rounded border border-border bg-input px-3 text-[12px] text-primary hover:bg-hover"
          onClick={sourceRecovery.close} type="button">{PROJECT_SOURCE_RECOVERY_COPY.close}</button>
      </Dialog> : null}

      <ProjectDocumentSelectionToolbar
        onAddToProject={opener => {
          if (documentWorkRef.current || !selection.isCurrentView() || versionInspectionBlocked || restoreTarget !== null
            || flattenedAddPending !== null || versionsPopover !== null) return;
          const ids = captureSelectedDocuments().map(ref => ref.id);
          const captured = new Set(ids);
          for (const id of selection.ids) if (!captured.has(id)) ids.push(id);
          collectionAppend.begin(ids, selection.ids.size - visibleSelectedCount, opener);
        }}
        onOpenSelected={opener => {
          if (!actions || documentWorkRef.current || !selection.isCurrentView() || versionInspectionBlocked || restoreTarget !== null) return;
          const ids = captureSelectedDocuments().map(ref => ref.id);
          const captured = new Set(ids);
          for (const id of selection.ids) if (!captured.has(id)) ids.push(id);
          snapshotOpen.begin(ids, selection.ids.size - visibleSelectedCount, opener);
        }}
        inspecting={selection.inspecting} inspectionId={selection.inspectionId} inspectionTriggerRef={selection.inspectionTriggerRef}
        onInspect={selection.toggleInspection}
        onCreateProject={opener => {
          if (documentWorkRef.current || !selection.isCurrentView()) return;
          const ids = captureSelectedDocuments().map(ref => ref.id);
          const captured = new Set(ids);
          for (const id of selection.ids) if (!captured.has(id)) ids.push(id);
          subset.begin(ids, selection.ids.size - visibleSelectedCount, opener);
        }}
        enabled={selection.enabled} total={selection.ids.size} hidden={selection.ids.size - visibleSelectedCount}
        busy={working} canExport={actions !== null} triggerRef={selectionTriggerRef} isCurrentView={selection.isCurrentView}
        onToggle={selection.toggleMode} onSelectShown={() => selection.selectShown(visibleDocuments)} onClear={selection.clear}
        onReveal={photoQuery.clear}
        onCull={() => {
          if (documentWorkRef.current) return;
          const refs = captureSelectedDocuments();
          if (refs.length) openCull(project.id, 0, refs.map(ref => ref.id));
        }}
        onExport={() => { if (actions) selection.run({ kind: 'export' }, captureSelectedDocuments(), selectedExport); }}
        onRemove={() => selection.run({ kind: 'remove' }, captureSelectedDocuments())}
        onRating={value => selection.run({ kind: 'rating', value }, captureSelectedDocuments())}
        onFlag={value => selection.run({ kind: 'flag', value }, captureSelectedDocuments())}
      />
      {snapshotOpen.view ? <Dialog open title={PROJECT_SNAPSHOT_OPEN_COPY.title} description={PROJECT_SNAPSHOT_OPEN_COPY.description}
        surfaceWidthClass="w-[min(560px,calc(100vw-24px))]" onOpenChange={open => { if (!open) snapshotOpen.close(); }}>
        <p role="status" aria-atomic="true" className="py-2 text-[12px] text-secondary">{snapshotOpen.view.message}</p>
        {SnapshotOpenBody ? <SnapshotOpenBody view={snapshotOpen.view}
          start={() => { if (snapshotOpen.view) void snapshotOpen.start(snapshotOpen.view); }}
          stop={() => { if (snapshotOpen.view) snapshotOpen.stop(snapshotOpen.view); }}
          continueEditing={() => { if (snapshotOpen.view) snapshotOpen.continueEditing(snapshotOpen.view); }} /> : null}
        <button className="focus-ring mt-3 min-h-9 rounded border border-border bg-input px-3 py-2 text-[12px] text-primary hover:bg-hover"
          onClick={snapshotOpen.close} type="button">{PROJECT_SNAPSHOT_OPEN_COPY.close}</button>
      </Dialog> : null}
      {subset.view ? SubsetDialog ? <SubsetDialog workflow={subset} /> : <Dialog open title={PROJECT_SUBSET_COPY.title}
        onOpenChange={open => { if (!open && subset.view) subset.close(subset.view); }}>
        <p className="py-3 text-[12px] text-primary" role="status">{subset.view.phase === 'loading' ? PROJECT_SUBSET_COPY.loading : subset.view.message}</p>
        <button className="focus-ring min-h-8 rounded border border-border bg-input px-3 text-[12px] text-primary hover:bg-hover"
          onClick={() => { if (subset.view) subset.close(subset.view); }} type="button">{PROJECT_SUBSET_COPY.return}</button>
      </Dialog> : null}
      {collectionAppend.view ? <Dialog open title={PROJECT_COLLECTION_APPEND_COPY.title} description={PROJECT_COLLECTION_APPEND_COPY.description}
        surfaceWidthClass="w-[min(560px,calc(100vw-24px))]"
        dismissable={collectionAppend.view.phase !== 'pending' && collectionAppend.view.phase !== 'opening' && collectionAppend.view.phase !== 'refreshing'}
        showCloseButton={collectionAppend.view.phase !== 'pending' && collectionAppend.view.phase !== 'opening' && collectionAppend.view.phase !== 'refreshing'}
        onOpenChange={open => { if (!open && collectionAppend.view) collectionAppend.close(collectionAppend.view); }}>
        <p className="mt-3 text-[12px] text-secondary">{PROJECT_COLLECTION_APPEND_COPY.scope(collectionAppend.view.count, collectionAppend.view.hidden)}</p>
        {CollectionAppendBody ? <CollectionAppendBody workflow={collectionAppend} /> : null}
        <div role="status" aria-live="polite" aria-atomic="true" className="py-3 text-[12px] leading-5 text-primary [overflow-wrap:anywhere]">
          {collectionAppend.view.message}
          {collectionAppend.view.outcome?.status === 'added' && !collectionAppend.view.outcome.cached ? <p>{PROJECT_COLLECTION_APPEND_COPY.cacheFailed}</p> : null}
        </div>
        <button className="focus-ring min-h-9 rounded border border-border bg-input px-3 text-[12px] text-primary hover:bg-hover disabled:opacity-50"
          disabled={collectionAppend.view.phase === 'pending' || collectionAppend.view.phase === 'opening' || collectionAppend.view.phase === 'refreshing'}
          onClick={() => { if (collectionAppend.view) collectionAppend.close(collectionAppend.view); }} type="button">{PROJECT_COLLECTION_APPEND_COPY.close}</button>
      </Dialog> : null}
      {versionInspectionNotice ? <p role="status" className="mt-3 text-[12px] text-secondary">{versionInspectionNotice}</p> : null}
      {versionReview.notice ? <p role="status" className="mt-3 text-[12px] text-secondary">{versionReview.notice}</p> : null}
      {selection.inspecting ? <ProjectDocumentSelectionInspector id={selection.inspectionId} documents={project.documents}
        selected={selection.ids} shown={visibleDocuments} sort={docSort} busy={working}
        triggerRef={selection.inspectionTriggerRef} isCurrentView={selection.isCurrentView} onExclude={selection.exclude} /> : null}
      <ProjectBatchExportStatus view={batchExport.view} onStop={batchExport.stop} />
      <ProjectDocumentSelectionResults result={selection.result} removal={selection.removal} progress={selection.progress}
        busy={working} retryAvailable={retrySelectedAvailable} triggerRef={selectionTriggerRef} isCurrentView={selection.isCurrentView}
        onRetry={() => { if (selection.result?.operation.kind !== 'export' || actions) selection.retry(selectedExport); }}
        onDismiss={selection.dismiss} onConfirm={selection.confirmRemoval} onClose={selection.closeRemoval} />

      <ProjectDocumentOpenStatus
        busy={working}
        onDismiss={documentOpenWorkflow.dismiss}
        onRetry={retryOpenDocument}
        status={documentOpenWorkflow.status}
      />

      <ProjectTileCullStatus outcome={tileCull.outcome} onDismiss={tileCull.dismiss} />
      <ProjectOpenSessionStatus status={openSession.status} onDismiss={openSession.dismiss} />

      {project.documents.length === 0 ? (
        <div
          className="mt-2 rounded border border-dashed border-border bg-input px-3 py-6 text-center text-[12px] text-muted"
          data-project-documents-empty="true"
        >
          <p>{EMPTY_PROJECT_PRIMARY_MESSAGE}</p>
          <p className="mt-1 text-[11px]">{EMPTY_PROJECT_SECONDARY_MESSAGE}</p>
        </div>
      ) : visibleDocuments.length === 0 ? (
        <div className="mt-2 rounded border border-dashed border-border bg-input px-3 py-4 text-[12px] text-secondary" data-doc-filter-empty="true">
          <p>{PROJECT_PHOTO_QUERY_COPY.empty}</p>
          <button className="focus-ring mt-2 inline-flex h-8 items-center rounded border border-border bg-panel-raised px-2.5 text-primary transition-colors duration-150 ease-pro hover:bg-hover [@media(pointer:coarse)]:min-h-11"
            onClick={() => { photoQuery.titleInputRef.current?.focus(); photoQuery.clear(); }} type="button">
            {PROJECT_PHOTO_QUERY_COPY.clear}
          </button>
        </div>
      ) : (
        <div
          className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-3 max-sm:grid-cols-1"
          data-project-doc-grid="true"
        >
          {visibleDocuments.map((ref) => {
            const isPlaceholder = ref.source.kind === 'placeholder';
            // Revision counts belong only to the exact project/ref captured by this live document.
            const activeLink = activeDocument ? getProjectDocumentLink(activeDocument.id) : undefined;
            const matchesActive = activeLink?.projectId === project.id && activeLink.refId === ref.id;
            const edits = editsSinceAdded(ref, matchesActive ? activeDocument?.revision : undefined);
            const rating = documentRating(ref);
            const flag = documentFlag(ref);
            const flagLabel = flagBadge(ref);
            // EXIF capture facts, read locally at ingest; null for non-photos and
            // every record written before the parser existed.
            const captured = captureLine(ref);
            // Versions require a snapshot-backed head (handle/placeholder refs have
            // no tile to copy). Rendered newest-first in the popover.
            const isSnapshot = ref.source.kind === 'snapshot';
            const versions = [...(ref.versions ?? [])].sort((a, b) => b.savedAt - a.savedAt);
            const versionsOpen = versionsPopover?.projectId === project.id && versionsPopover.refId === ref.id;

            return (
              <div
                className={
                  'group flex flex-col overflow-hidden rounded border bg-panel-raised '
                  + (searchHitRefId === ref.id
                    ? 'border-accent ring-2 ring-accent'
                    : 'border-border')
                }
                data-doc-search-hit={searchHitRefId === ref.id ? 'true' : undefined}
                data-project-doc-tile={ref.id}
                data-project-doc-rating={(rating ?? 0).toString()}
                data-project-doc-flag={flag ?? 'none'}
                key={ref.id}
              >
                {selection.enabled ? <label className="flex min-h-7 cursor-pointer items-center gap-2 border-b border-border px-2 py-1 text-[11px] text-secondary [@media(pointer:coarse)]:min-h-11">
                  <input aria-label={PROJECT_DOCUMENT_SELECTION_COPY.checkbox(ref.title)} checked={selection.ids.has(ref.id)}
                    className="focus-ring h-4 w-4 shrink-0 accent-accent" disabled={working}
                    onChange={() => selection.toggle(ref.id)} type="checkbox" />
                  <span className="min-w-0 break-words">{PROJECT_DOCUMENT_SELECTION_COPY.checkbox(ref.title)}</span>
                </label> : null}
                <div className="relative aspect-[4/3] w-full overflow-hidden bg-input">
                  {isBoundedLocalLibraryThumbnail(ref.thumbnail) ? (
                    <img
                      alt=""
                      className="h-full w-full object-cover"
                      data-project-doc-thumbnail={ref.id}
                      src={ref.thumbnail}
                    />
                  ) : (
                    <div className="grid h-full w-full place-items-center text-muted">
                      <ImageIcon aria-hidden="true" className="h-7 w-7" />
                    </div>
                  )}
                  {/* (D2) Source badge only for the notable provenances — File and
                      On another device; snapshot tiles carry none. */}
                  {shouldShowSourceBadge(ref) ? (
                    <span
                      className="absolute left-1.5 top-1.5 rounded bg-black/55 px-1.5 py-0.5 text-[9px] font-medium text-white"
                      data-project-doc-badge={ref.source.kind}
                    >
                      {ref.source.kind === 'placeholder' && ref.source.reason === 'remote-pending' ? PROJECT_SOURCE_RECOVERY_COPY.cloudBadge : documentSourceBadge(ref)}
                    </span>
                  ) : null}
                  {ref.source.kind === 'snapshot' ? (
                    <span
                      className="absolute bottom-1.5 right-1.5 rounded bg-black/55 px-1.5 py-0.5 text-[9px] font-medium text-white"
                      data-project-doc-fidelity={ref.source.fidelity ?? 'legacy'}
                    >
                      {ref.source.fidelity === 'editable' ? 'Editable' : ref.source.fidelity === 'flattened' ? 'Flattened' : 'Legacy snapshot'}
                    </span>
                  ) : null}
                  {/* ARIA 1.2 prohibits aria-label on a roleless span (role=generic),
                      so Chromium discarded the "Flagged …" name these badges carried.
                      The word itself stays in the accessible tree, and the flag toggle
                      below already announces the state as its own name. */}
                  {flagLabel ? (
                    <span
                      className={
                        'absolute right-1.5 top-1.5 rounded border px-1.5 py-0.5 text-[9px] font-semibold text-primary ' +
                        (flag === 'pick'
                          ? 'border-accent bg-accent-surface'
                          : 'border-danger bg-danger-surface')
                      }
                      data-project-doc-flag-badge={flag ?? 'none'}
                    >
                      {flagLabel}
                    </span>
                  ) : null}
                  {/* Same prohibition: the curated "N stars" name never reached the
                      tree, while the run of ★ glyphs it was meant to replace did.
                      Text content is exposed on any host, so the sentence moves to
                      an sr-only sibling and the glyphs become decoration — the
                      shipped idiom, and the first time this name actually speaks. */}
                  {rating !== null ? (
                    <span
                      className="numeric absolute bottom-1.5 left-1.5 rounded bg-black/55 px-1.5 py-0.5 text-[9px] font-medium text-amber-300"
                      data-project-doc-rating-badge={rating.toString()}
                    >
                      <span aria-hidden="true">{'★'.repeat(rating)}</span>
                      <span className="sr-only">{ratingLabel(ref)}</span>
                    </span>
                  ) : null}
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5 p-2.5">
                  <span className="truncate text-[12px] font-medium text-primary" data-project-doc-title={ref.id}>
                    {ref.title}
                  </span>
                  <span className="numeric text-[10px] text-muted">
                    {ref.width.toString()}×{ref.height.toString()} ·{' '}
                    {countNoun(ref.layerCount, 'layer')}
                  </span>
                  {captured ? (
                    <span className="numeric truncate text-[10px] text-muted" data-project-doc-captured={ref.id}>
                      Captured {captured.value}
                    </span>
                  ) : null}
                  {captured?.camera ? (
                    <span className="truncate text-[10px] text-muted" data-project-doc-camera={ref.id}>
                      {captured.camera}
                    </span>
                  ) : null}
                  {typeof ref.lastOpenedAt === 'number' ? (
                    <span className="text-[10px] text-muted">Opened {formatRecentRelativeTime(ref.lastOpenedAt)}</span>
                  ) : null}
                  {edits !== null && edits > 0 ? (
                    <span className="text-[10px] text-muted" data-project-doc-edits={ref.id}>
                      {`${countNoun(edits, 'edit')} since added`}
                    </span>
                  ) : null}
                  {/* Compact culling controls: five rating stars + a flag toggle.
                      In normal flow (not absolutely positioned) so no pointer-capture
                      seal is needed; real-click e2e lands in wave 3.
                      (D3) On an unrated tile the row is transparent until hover /
                      keyboard focus enters the tile — DOM stays present so keyboard
                      and Playwright actionability are unaffected; rated tiles always
                      show their stars. */}
                  <div
                    aria-label={`Rate ${ref.title}`}
                    className={
                      'mt-1.5 flex items-center gap-0.5 transition-opacity duration-150 ease-pro '
                      + cullControlsVisibilityClass(rating)
                    }
                    data-project-doc-cull-controls={ref.id}
                    role="group"
                  >
                    {[1, 2, 3, 4, 5].map((star) => {
                      const filled = rating !== null && star <= rating;
                      return (
                        <button
                          aria-label={`Rate ${ref.title} ${star === 1 ? '1 star' : `${star.toString()} stars`}`}
                          aria-pressed={filled}
                          className="focus-ring inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted transition-colors duration-150 ease-pro hover:text-warn disabled:cursor-not-allowed disabled:opacity-40 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10"
                          data-project-doc-rating-star={star.toString()}
                          disabled={working}
                          key={star}
                          onClick={event => tileCull.rate(ref.id, star, event)}
                          type="button"
                        >
                          <Star
                            aria-hidden="true"
                            className={'h-3.5 w-3.5 ' + (filled ? 'fill-warn text-warn' : '')}
                          />
                        </button>
                      );
                    })}
                    <Tooltip content={working ? PROJECT_BUSY_REFUSAL : 'Flag as pick, reject, or none'} side="top">
                      <button
                        aria-label={refusedProjectControlName(`Flag ${ref.title}: ${flag ?? 'none'}`, working ? PROJECT_BUSY_REFUSAL : null)}
                        className={
                          'focus-ring ml-auto inline-flex h-5 w-5 shrink-0 items-center justify-center rounded transition-colors duration-150 ease-pro disabled:cursor-not-allowed disabled:opacity-40 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10 ' +
                          (flag === 'pick'
                            ? 'text-accent hover:text-accent-hover'
                            : flag === 'reject'
                              ? 'text-danger hover:brightness-110'
                              : 'text-muted hover:text-primary')
                        }
                        data-project-doc-flag-toggle={ref.id}
                        disabled={working}
                        onClick={event => tileCull.flag(ref.id, event)}
                        type="button"
                      >
                        <Flag
                          aria-hidden="true"
                          className={'h-3.5 w-3.5 ' + (flag ? 'fill-current' : '')}
                        />
                      </button>
                    </Tooltip>
                  </div>
                  <ProjectOpenSessionActions refId={ref.id} title={ref.title} sessions={openSession.sessions.get(ref.id) ?? []}
                    blocked={openSessionBlocked || actions === null} workflow={openSession} />
                  <div className="mt-1.5 flex flex-wrap items-center gap-1">
                    <Tooltip content={ref.source.kind === 'placeholder' ? (ref.source.reason === 'remote-pending' ? PROJECT_SOURCE_RECOVERY_COPY.cloudCopy : PROJECT_SOURCE_RECOVERY_COPY.remoteHandle) : PROJECT_OPEN_SESSION_COPY.savedSourceTooltip} side="top">
                      <button
                        aria-label={refusedProjectControlName(PROJECT_OPEN_SESSION_COPY.savedSourceLabel(ref.title), working ? PROJECT_BUSY_REFUSAL : (isPlaceholder ? PROJECT_PLACEHOLDER_REFUSAL : null))}
                        className="focus-ring inline-flex min-h-6 items-center justify-center gap-1 rounded border border-transparent px-1 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:border-border hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                        data-project-doc-open={ref.id}
                        disabled={working || isPlaceholder}
                        onClick={() => void handleOpenDocument(ref)}
                        type="button"
                      >
                        <ExternalLink aria-hidden="true" className="h-3 w-3" />
                        <span>{PROJECT_OPEN_SESSION_COPY.savedSource}</span>
                      </button>
                    </Tooltip>
                    {ref.source.kind === 'placeholder' ? (
                      <PlaceholderDownloadButton documentId={ref.id} projectId={project.id} title={ref.title}
                        source={ref.source} busy={working || versionInspectionBlocked || restoreTarget !== null}
                        onRecover={(opener, documentId) => sourceRecovery.begin(sourceRecoveryTriggerRef.current ?? opener, documentId)} />
                    ) : null}
                    {!isPlaceholder ? (
                      <Tooltip content={working ? PROJECT_BUSY_REFUSAL : 'Export this document'} side="top">
                        <button
                          aria-label={refusedProjectControlName(`Export ${ref.title}`, working ? PROJECT_BUSY_REFUSAL : null)}
                          className="focus-ring inline-flex h-6 w-6 items-center justify-center rounded border border-transparent text-secondary transition-colors duration-150 ease-pro hover:border-border hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                          data-project-doc-export={ref.id}
                          disabled={working}
                          onClick={() => void handleExportDocument(ref)}
                          type="button"
                        >
                          <Download aria-hidden="true" className="h-3 w-3" />
                        </button>
                      </Tooltip>
                    ) : null}
                    {isSnapshot ? (
                      <Popover.Root open={versionsOpen}
                        onOpenChange={open => {
                          if (open) {
                            if (!documentWorkRef.current && selection.isCurrentView()) setVersionsPopover({ projectId: project.id, refId: ref.id });
                          } else setVersionsPopover(current => current?.projectId === project.id && current.refId === ref.id ? null : current);
                        }}>
                        <Tooltip content={working ? PROJECT_BUSY_REFUSAL : 'Version history'} side="top">
                          <Popover.Trigger asChild>
                            <button
                              aria-disabled={working}
                              aria-label={refusedProjectControlName(`Versions of ${ref.title} (${versions.length.toString()})`, working ? PROJECT_BUSY_REFUSAL : null)}
                              className="focus-ring inline-flex h-6 items-center gap-1 rounded border border-transparent px-1.5 text-secondary transition-colors duration-150 ease-pro hover:border-border hover:bg-hover hover:text-primary aria-disabled:cursor-not-allowed aria-disabled:opacity-40"
                              data-doc-versions={ref.id}
                              onClick={event => { versionsTriggerRef.current = event.currentTarget; }}
                              ref={element => {
                                if (versionsOpen) versionsTriggerRef.current = element;
                              }}
                              type="button"
                            >
                              <History aria-hidden="true" className="h-3 w-3" />
                              <span className="numeric text-[10px] font-medium">{versions.length.toString()}</span>
                            </button>
                          </Popover.Trigger>
                        </Tooltip>
                        <Popover.Portal>
                          <Popover.Content
                            align="end"
                            aria-label={versionHistoryLabel(ref.title)}
                            className="z-50 max-h-[70vh] w-[248px] max-w-[calc(100vw-2rem)] overflow-y-auto rounded border border-border bg-panel-raised p-2 text-[12px] text-primary shadow-xl shadow-black/30"
                            data-doc-versions-popover={ref.id}
                            onCloseAutoFocus={event => { if (restoreVisitRef.current?.active || versionReview.view !== null) event.preventDefault(); }}
                            onPointerDown={(event) => event.stopPropagation()}
                            sideOffset={6}
                          >
                            <div className="mb-1.5 flex items-center gap-1.5 px-0.5 text-[11px] font-semibold text-secondary">
                              <History aria-hidden="true" className="h-3.5 w-3.5" />
                              Versions
                            </div>
                            {versions.length > 0 ? <button
                              className="focus-ring mb-2 min-h-8 w-full rounded border border-border bg-input px-2 text-left text-[12px] text-primary hover:bg-hover disabled:opacity-50"
                              data-doc-versions-review={ref.id} disabled={working || versionInspectionBlocked || restoreTarget !== null}
                              onClick={() => {
                                if (versionInspectionBlocked || restoreTarget !== null || !selection.isCurrentView()) return;
                                if (versionReview.begin(ref.id, versionsTriggerRef.current)) setVersionsPopover(null);
                              }} type="button">{PROJECT_VERSION_REVIEW_COPY.launch}</button> : null}
                            {versions.length === 0 ? (
                              <p
                                className="rounded border border-dashed border-border bg-input px-2 py-2.5 text-[11px] leading-4 text-muted"
                                data-doc-versions-empty={ref.id}
                              >
                                No saved versions yet. Use “Save version” in the Project panel while this document is open.
                              </p>
                            ) : (
                              <ul className="flex flex-col gap-1">
                                {versions.map((version, index) => {
                                  const description = projectVersionDescription(version, index + 1, versions.length);
                                  return (
                                    <li
                                      className="flex items-center gap-2 rounded border border-border bg-input px-2 py-1.5"
                                      data-doc-version={version.id}
                                      key={version.id}
                                    >
                                      <span className="flex min-w-0 flex-1 flex-col">
                                        <span className="break-words text-[11px] leading-4 text-primary">
                                          {description}
                                        </span>
                                        <span className="numeric text-[10px] text-muted">
                                          {formatProjectBytes(version.estimatedBytes)}
                                        </span>
                                        <span className="text-[9px] text-muted" data-doc-version-fidelity={version.fidelity ?? 'legacy'}>
                                          {version.fidelity === 'editable' ? 'Editable' : version.fidelity === 'flattened' ? 'Flattened' : 'Legacy snapshot'}
                                        </span>
                                      </span>
                                      <Tooltip content={working ? PROJECT_BUSY_REFUSAL : 'Open a copy in a new tab'} side="top">
                                        <button
                                          aria-label={refusedProjectControlName(PROJECT_DETAIL_COPY.openVersionCopy(description), working ? PROJECT_BUSY_REFUSAL : null)}
                                          className="focus-ring inline-flex h-6 w-6 items-center justify-center rounded border border-transparent text-secondary transition-colors duration-150 ease-pro hover:border-border hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                                          data-doc-version-open={version.id}
                                          disabled={working}
                                          onClick={() => void handleOpenVersionCopy(ref, version, description)}
                                          type="button"
                                        >
                                          <Copy aria-hidden="true" className="h-3 w-3" />
                                        </button>
                                      </Tooltip>
                                      <Tooltip content={working ? PROJECT_BUSY_REFUSAL : 'Restore this version'} side="top">
                                        <button
                                          aria-label={refusedProjectControlName(PROJECT_DETAIL_COPY.restoreVersion(description), working ? PROJECT_BUSY_REFUSAL : null)}
                                          className="focus-ring inline-flex h-6 w-6 items-center justify-center rounded border border-transparent text-secondary transition-colors duration-150 ease-pro hover:border-border hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                                          data-doc-version-restore={version.id}
                                          disabled={working}
                                          onClick={() => beginRestoreVersion(ref, version, description)}
                                          type="button"
                                        >
                                          <RotateCcw aria-hidden="true" className="h-3 w-3" />
                                        </button>
                                      </Tooltip>
                                    </li>
                                  );
                                })}
                              </ul>
                            )}
                            <p className="mt-1.5 px-0.5 text-[10px] leading-4 text-muted" data-doc-versions-footer={ref.id}>
                              Versions are stored on this device only.
                            </p>
                          </Popover.Content>
                        </Popover.Portal>
                      </Popover.Root>
                    ) : null}
                    <Tooltip content={working ? PROJECT_BUSY_REFUSAL : 'Remove from project'} side="top">
                      <button
                        aria-label={refusedProjectControlName(`Remove ${ref.title} from project`, working ? PROJECT_BUSY_REFUSAL : null)}
                        className="focus-ring ml-auto inline-flex h-6 w-6 items-center justify-center rounded border border-transparent text-secondary transition-colors duration-150 ease-pro hover:border-danger hover:bg-danger-surface hover:text-danger disabled:cursor-not-allowed disabled:opacity-40"
                        data-project-doc-remove={ref.id}
                        disabled={working}
                        onClick={() => setRemoveTarget(ref)}
                        type="button"
                      >
                        <X aria-hidden="true" className="h-3 w-3" />
                      </button>
                    </Tooltip>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Compact metadata + analytics strip — one honest, local ("On this device")
          row of small stats plus the device-storage meter (IMP10 D1). */}
      <section aria-label="On this device" className="mt-5" data-project-analytics="true">
        <h3 className="mb-2 text-[11px] font-medium text-secondary">On this device</h3>
        <div
          className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded border border-border bg-input px-3 py-2"
          data-project-metadata="true"
        >
          <CompactStat label="Documents" value={rollup.documentCount.toString()} />
          <CompactStat label="Layers" value={rollup.layerCount.toString()} />
          <CompactStat label="Megapixels" value={formatMegapixels(rollup.totalPixels)} />
          <CompactStat label="Size here" value={sizeBytes === null ? '—' : formatProjectBytes(sizeBytes)} />
          {metadataRows.map((row) => (
            <CompactStat key={row.key} label={row.label} tooltip={row.tooltip} value={row.value} />
          ))}
        </div>
        {/* A focusable roleless div is role=generic, where aria-label is
            prohibited — so this tab stop announced nothing. `group` is a role
            that may carry a name, which is the whole point of stopping here. */}
        {meter ? (
          <div
            aria-label={meter.ariaLabel}
            className="mt-2 flex items-center gap-2 rounded border border-border bg-input px-2.5 py-1.5"
            data-project-storage-meter="true"
            role="group"
            tabIndex={0}
          >
            <HardDrive aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
            <span className="shrink-0 text-[10px] text-muted">Device storage</span>
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-border">
              <div
                className={
                  'h-full rounded-full ' +
                  (meter.percent >= 90 ? 'bg-danger' : meter.percent >= 70 ? 'bg-accent-hover' : 'bg-accent')
                }
                style={{ width: meter.percent.toString() + '%' }}
              />
            </div>
            <span className="numeric shrink-0 text-[10px] text-muted">
              {meter.usageLabel} / {meter.quotaLabel}
            </span>
          </div>
        ) : null}
      </section>

      {/* Cloud backup — hosted + signed-in only; renders null otherwise. */}
      <CloudBackupSection onDialogOpenChange={setCloudDialogOpen} project={project} />


      <div className="mt-5 overflow-hidden rounded border border-border bg-input" data-project-brief-section="true">
        <button
          aria-controls="project-brief-editor"
          aria-expanded={briefOpen}
          className="focus-ring flex min-h-11 w-full items-center gap-2 bg-panel-raised px-3 py-1.5 text-left transition-colors duration-150 ease-pro hover:bg-hover"
          data-project-brief-toggle="true"
          onClick={() => setBriefOpen((open) => !open)}
          type="button"
        >
          <BriefChevron aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
          <span className="min-w-0 flex-1 text-[11px] font-semibold text-primary">
            Standing Project Brief
          </span>
          <span className="text-[10px] text-muted">
            {project.brief ? 'Brief set' : project.decisions?.length ? 'Decisions only' : 'Not set'}
          </span>
        </button>
        {briefOpen ? (
          <Suspense
            fallback={(
              <p
                className="border-t border-border px-3 py-2 text-[11px] text-secondary"
                role="status"
              >
                Loading standing project brief…
              </p>
            )}
          >
            <AgentProjectBriefEditor
              consentCopy={PROJECT_BRIEF_CONSENT_COPY}
              key={project.id}
              project={project}
            />
          </Suspense>
        ) : null}
      </div>

      <div className="mt-5 overflow-hidden rounded border border-border bg-input" data-project-notes-section="true">
        <button
          aria-controls="project-notes-input"
          aria-expanded={notesOpen}
          className="focus-ring flex w-full items-center gap-2 bg-panel-raised px-3 py-1.5 text-left transition-colors duration-150 ease-pro hover:bg-hover"
          data-project-notes-toggle="true"
          onClick={() => setNotesOpen((open) => !open)}
          type="button"
        >
          <NotesChevron aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
          <span className="min-w-0 flex-1 text-[11px] font-semibold text-primary">Notes</span>
          {notesSession?.status === 'failed' ? (
            <span className="rounded border border-danger bg-danger-surface px-1.5 py-0.5 text-[10px] text-secondary">
              {PROJECT_DETAIL_COPY.notesHeaderFailed}
            </span>
          ) : null}
          {shouldShowNotesCounter(notesLength) ? (
            <span className="numeric text-[10px] text-muted" data-project-notes-counter="true">
              {notesLength.toString()} / {MAX_LIBRARY_PROJECT_NOTES_CHARS.toString()}
            </span>
          ) : null}
        </button>
        {notesOpen ? (
          <div className="p-2.5">
            <textarea
              aria-label="Project notes"
              aria-describedby={notesSession ? 'project-notes-status' : undefined}
              className="focus-ring min-h-[72px] w-full resize-y rounded border border-border bg-input px-2.5 py-2 text-[12px] leading-5 text-primary placeholder:text-muted"
              data-project-notes="true"
              id="project-notes-input"
              maxLength={MAX_LIBRARY_PROJECT_NOTES_CHARS}
              onBlur={() => flushProjectNotesDraft(project.id)}
              onChange={(event) => handleNotesChange(event.currentTarget.value)}
              placeholder="Add notes about this project…"
              ref={notesInputRef}
              value={notesDraft}
            />
            {notesSession ? (
              <div
                aria-live="polite"
                className={`mt-2 flex flex-wrap items-center gap-2 rounded border px-2.5 py-2 text-[11px] text-secondary ${notesSession.status === 'failed' ? 'border-danger bg-danger-surface' : 'border-border bg-panel'}`}
                data-project-notes-status={notesSession.status}
                id="project-notes-status"
                role="status"
              >
                <span className="min-w-0 flex-1">
                  {notesSession.status === 'failed'
                    ? PROJECT_DETAIL_COPY.notesFailed
                    : notesSession.status === 'saving'
                      ? PROJECT_DETAIL_COPY.notesSaving
                      : PROJECT_DETAIL_COPY.notesQueued}
                </span>
                {notesSession.status === 'failed' ? (
                  <button
                    className="focus-ring min-h-7 rounded border border-control bg-input px-2 text-[11px] text-primary transition-colors duration-150 ease-pro hover:bg-hover [@media(pointer:coarse)]:min-h-11"
                    onClick={() => {
                      notesInputRef.current?.focus();
                      retryProjectNotesDraft(project.id, setProjectNotes, reportNotesFailure);
                    }}
                    type="button"
                  >
                    {PROJECT_DETAIL_COPY.notesRetry}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {showCloudDeleteOption ? (
        <Dialog
          description={projectDeleteConfirmationBody(project)}
          descriptionClassName="rounded border border-border bg-input px-3 py-2 text-[12px] leading-5 text-secondary"
          dismissable={!deleteBusy}
          onOpenChange={(open) => {
            if (!deleteBusy) {
              setDeleteOpen(open);
            }
          }}
          open={deleteOpen}
          role="alertdialog"
          showCloseButton={!deleteBusy}
          title="Delete Project"
        >
          <label className="mt-3 flex cursor-pointer items-start gap-2 text-[11px] leading-4 text-secondary">
            <input
              checked={pendingCloudDelete || alsoDeleteCloud}
              className="mt-0.5"
              data-project-delete-cloud="true"
              disabled={deleteBusy || pendingCloudDelete || cloudAuthorityUnknown}
              onChange={(event) => setAlsoDeleteCloud(event.currentTarget.checked)}
              type="checkbox"
            />
            {cloudAuthorityUnknown
              ? CLOUD_BACKUP_CHECKING
              : pendingCloudDelete
              ? PROJECT_CLEANUP_COPY.pendingCloudDelete
              : 'Also delete the cloud backup. Leave unchecked to keep an “In cloud” copy in your account.'}
          </label>
          {deleteError ? (
            <p className="mt-3 rounded border border-danger bg-danger-surface px-2 py-1.5 text-[11px] leading-4 text-primary" data-project-delete-error="true" role="alert">
              {deleteError}
            </p>
          ) : null}
          <div className="mt-4 flex justify-end gap-2">
            <button
              className="focus-ring h-8 rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:opacity-40"
              disabled={deleteBusy}
              onClick={() => setDeleteOpen(false)}
              type="button"
            >
              Cancel
            </button>
            <button
              className="focus-ring-danger h-8 rounded border border-danger bg-danger-action ring-1 ring-inset ring-danger px-3 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-danger-action-hover disabled:cursor-not-allowed disabled:opacity-50"
              disabled={deleteBusy || cloudAuthorityUnknown}
              onClick={() => void confirmDelete()}
              type="button"
            >
              {deleteBusy ? 'Deleting…' : 'Delete Project'}
            </button>
          </div>
        </Dialog>
      ) : (
        <ConfirmDialog
          body={projectDeleteConfirmationBody(project)}
          confirmLabel="Delete Project"
          onConfirm={confirmDelete}
          onOpenChange={setDeleteOpen}
          open={deleteOpen}
          title="Delete Project"
        />
      )}

      {removeTarget ? (
        <ConfirmDialog
          body={
            'Remove “' +
            removeTarget.title +
            '” from ' +
            project.name +
            '? ' +
            (removeTarget.source.kind === 'snapshot'
              ? 'Its stored snapshot will be deleted.'
              : 'The reference is removed; your file stays on your device.')
          }
          confirmLabel="Remove Document"
          key={`${project.id}:${removeTarget.id}`}
          onConfirm={confirmRemoveDocument}
          onOpenChange={(open) => {
            if (!open && shownProjectIdRef.current === project.id) {
              setRemoveTarget((current) => current?.id === removeTarget.id ? null : current);
            }
          }}
          open
          title="Remove Document"
        />
      ) : null}

      {rejectRemovalResult ? (
        <ProjectRejectRemovalResultDialog
          onOpenChange={(open) => {
            if (!open) {
              setRejectRemovalResult(null);
            }
          }}
          open
          result={rejectRemovalResult}
        />
      ) : null}

      {versionReview.view ? <Dialog description={PROJECT_VERSION_REVIEW_COPY.description}
        initialFocusRef={versionReview.closeRef} onOpenChange={open => { if (!open) versionReview.close(); }} open
        surfaceWidthClass="w-[min(900px,calc(100vw-2rem))]" title={PROJECT_VERSION_REVIEW_COPY.title}>
        {VersionReviewBody ? <VersionReviewBody target={versionReview.view.target} current={versionReview.view.current}
          prepare={versionReview.view.prepare} openCopy={versionReview.view.openCopy} restore={versionReview.view.restore} />
          : <p className="mt-3 text-[12px] leading-5 text-secondary" role={versionReview.view.failed ? 'alert' : 'status'}>
            {versionReview.view.failed ? PROJECT_VERSION_REVIEW_COPY.unavailable : PROJECT_VERSION_REVIEW_COPY.loading}
          </p>}
        <div className="sticky bottom-0 -mx-4 -mb-4 mt-4 flex justify-end border-t border-border bg-panel px-4 py-3">
          <button className={'focus-ring rounded border border-border bg-input px-3 text-[12px] text-primary hover:bg-hover ' + DIALOG_ACTION_HEIGHT_CLASS}
            onClick={versionReview.close} ref={versionReview.closeRef} type="button">{PROJECT_VERSION_REVIEW_COPY.close}</button>
        </div>
      </Dialog> : null}

      {restoreTarget ? <ProjectVersionRestoreDialog target={restoreTarget} restore={confirmRestoreVersion}
        close={closeRestoreVersion} viewVersions={viewRestoreVersions} /> : null}

      <ConfirmDialog
        body={projectPhotoRemoveRejectsBody(project.name, rejectDocuments.length)}
        confirmLabel={PROJECT_PHOTO_QUERY_COPY.removeRejects}
        onConfirm={confirmRemoveRejects}
        onOpenChange={setRemoveRejectsOpen}
        open={removeRejectsOpen}
        title={PROJECT_PHOTO_QUERY_COPY.removeRejects}
      />

      {archiveExportResult?.projectId === project.id ? (
        <ProjectArchiveResultDialog
          actionLabel={archiveExportResult.requestStatus === 'ready'
            ? PROJECT_DETAIL_COPY.archiveDownloadAction
            : archiveExportResult.requestStatus === 'failed'
              ? PROJECT_DETAIL_COPY.archiveDownloadRetry
              : PROJECT_DETAIL_COPY.archiveDownloadAgain}
          excluded={archiveExportResult.excluded}
          includedCount={archiveExportResult.includedCount}
          onAction={downloadPartialArchive}
          onOpenChange={(open) => {
            if (!open) {
              setArchiveExportResult(null);
            }
          }}
          open
          requestStatus={archiveExportResult.requestStatus}
          title={archiveExportResult.includedCount === 0 ? 'Archive Not Downloaded' : 'Partial Archive'}
        />
      ) : null}

      <ProjectSnapshotFallbackDialog
        onConfirm={() => {
          const pending = flattenedAddPending;
          setFlattenedAddPending(null);
          if (!pending || pending.projectId !== project.id) return;
          if (pending.document !== activeDocument || !pendingSnapshotMatches(pending, activeDocument)) {
            actions?.showToast('The active document changed before the flattened snapshot was confirmed. Review the document and try again.', 'error');
            return;
          }
          void saveCurrentSnapshot('flattened');
        }}
        onOpenChange={(open) => {
          if (!open) setFlattenedAddPending(null);
        }}
        open={flattenedAddPending !== null}
      />

    </div>
  );
}

/** Dropped ingest sources, plus whether a dropped folder hit the scan cap. */
export interface ResolvedDropSources {
  sources: IngestSource[];
  /**
   * True when at least one dropped directory filled its scan cap, so the files
   * past it were never enumerated and the ingest summary cannot mention them.
   */
  truncated: boolean;
}

/**
 * Turns dropped files + their (async) handle promises into ingest sources. On
 * Chromium at least one `getAsFileSystemHandle()` resolves: build handle sources
 * from files and enumerate any dropped directories (bounded by
 * `DIRECTORY_SCAN_MAX_DEPTH` / `DIRECTORY_SCAN_MAX_FILES`). On Safari/Firefox
 * every handle is null, so fall back to plain-File snapshot sources. Stale file
 * handles are skipped rather than aborting the batch.
 */
// ── 4. Ingest and Filename Helpers ────────────────────────────────────────────

async function resolveDropSources(
  files: File[],
  handlePromises: Array<Promise<FileSystemFileHandle | FileSystemDirectoryHandle | null>>,
): Promise<ResolvedDropSources> {
  const handles = await Promise.all(handlePromises);
  const fileHandles = handles.filter(
    (handle): handle is FileSystemFileHandle => handle?.kind === 'file',
  );
  const dirHandles = handles.filter(
    (handle): handle is FileSystemDirectoryHandle => handle?.kind === 'directory',
  );

  if (fileHandles.length === 0 && dirHandles.length === 0) {
    // No File System Access handles (Safari/Firefox) → snapshot path per file.
    return { sources: files.map((file) => ({ file })), truncated: false };
  }

  const sources: IngestSource[] = [];
  let truncated = false;

  for (const handle of fileHandles) {
    try {
      sources.push({ file: await handle.getFile(), handle });
    } catch {
      // Handle went stale (moved/denied) — skip it, keep the rest of the batch.
    }
  }

  if (dirHandles.length > 0) {
    const { isIngestableFileName } = await import('@/lib/library/bulkIngest');
    for (const dir of dirHandles) {
      const entries = await listOpenableFilesInDirectory(dir, isIngestableFileName, {
        maxDepth: DIRECTORY_SCAN_MAX_DEPTH,
        maxFiles: DIRECTORY_SCAN_MAX_FILES,
      });
      truncated = truncated || folderScanWasTruncated(entries.length);
      for (const entry of entries) {
        sources.push({ file: entry.file, handle: entry.handle });
      }
    }
  }

  return { sources, truncated };
}

/** Local mirror of gimpshop's `sanitizeFileName` — avoids pulling the heavy parser into this chunk. */
function sanitizeProjectFileName(name: string): string {
  const cleaned = name.trim().replace(/[^a-z0-9._ -]/gi, '_').replace(/\s+/g, ' ');
  return cleaned.length > 0 ? cleaned : 'Untitled';
}

/**
 * One inline stat in the compact metadata + analytics strip (IMP10 D1). A tiny
 * uppercase label over a numeric value; timestamp stats pass a `tooltip` so the
 * absolute date is reachable on hover / keyboard focus (matching the old
 * per-row Metadata behaviour).
 */
// ── 5. Summary Primitive ──────────────────────────────────────────────────────

function CompactStat({ label, tooltip, value }: { label: string; tooltip?: string; value: string }) {
  const valueNode = tooltip ? (
    <Tooltip content={tooltip}>
      <span className="numeric text-[12px] font-semibold text-primary" tabIndex={0}>
        {value}
      </span>
    </Tooltip>
  ) : (
    <span className="numeric text-[12px] font-semibold text-primary">{value}</span>
  );
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[9px] uppercase tracking-wide text-muted">{label}</span>
      {valueNode}
    </div>
  );
}
