/**
 * `useLibraryStore` — the small dedicated zustand slice for the IMP6 Home &
 * Library layer. Three wave-2 lanes (Home dashboard, the Pro Project panel, and
 * the Automation batch source) all need library state; keeping it here rather
 * than in the 5k-line {@link import('./editorStore').useEditorStore} means no
 * single lane monopolizes the editor store — which this round leaves entirely
 * untouched.
 *
 * The store is a *hydrated cache*, matching the repo's hand-rolled-module
 * convention (no zustand `persist` middleware): every write flows through the
 * {@link import('@/lib/library/libraryDb')} helpers first, and the in-memory
 * state mirrors what was durably persisted. Projects are kept newest-updated
 * first to match `loadProjects`. Recent assets are cached by their deterministic
 * id (see `recentAssetId`) for O(1) lookup by the Home recents cards.
 */

import { create } from 'zustand';

import { askToKeepProjectsAfterSave } from '@/lib/library/storagePersistence';
import { describeError, isQuotaExceededError, recordDiagnostic } from '@/lib/platform/errorLog';
import { renewWhenIdle } from '@/lib/platform/storageRoom';
import { createId } from '@/model/Layer';
import {
  appendProjectDocument,
  appendProjectDocuments,
  assertProductFamilyOverride,
  LibraryProjectMissingError,
  deleteProjectWithTileIntegrity,
  duplicateProjectWithTileIntegrity,
  createProjectSubsetWithTileIntegrity,
  appendProjectCollectionWithTileIntegrity,
  readProjectSubsetDestination,
  isLibraryStorageUnavailableError,
  LIBRARY_DB_MESSAGES,
  ProjectFromNewerVersionError,
  loadProjectStrict,
  loadProjectsStrict,
  loadPendingProjectSeriesCleanupV1,
  ProjectDeletionCleanupPendingError,
  retryPendingProjectSeriesCleanupV1,
  loadRecentAssetsStrict,
  MAX_LIBRARY_PROJECT_DECISIONS,
  MAX_LIBRARY_PROJECT_NOTES_CHARS,
  MAX_PROJECT_BRIEF_LINE_CHARS,
  MAX_PROJECT_BRIEF_LINES,
  MAX_PROJECT_DECISION_NOTE_CHARS,
  materializeRemotePendingProjectDocument,
  mutateProject,
  pushProjectDocumentVersion,
  pushProjectDocumentVersionIfCapacityV1,
  restoreProjectDocumentVersion,
  removeDeletedLooksWithoutProject,
  removeProjectDocumentWithTileIntegrity,
  removeProjectDocumentsWithTileIntegrity,
  replaceProjectWithTileIntegrity,
  saveProject,
  saveRecentAsset,
  type CapacitySafeVersionOptionsV1,
  type RestoreProjectDocumentVersionExpectationV1,
  type RestoreProjectDocumentVersionResultV1,
  type CapacitySafeVersionResultV1,
  type ProjectBatchRemovalResult,
  type ProjectDocumentRemovalGuard,
  type ProjectMutationResult,
  type VersionSaveEvictionOptionsV1,
} from '@/lib/library/libraryDb';
import type { ProjectDocumentVersionNextV1 } from '@/lib/library/libraryVersionActions';
import { subscribeLibraryChanges } from '@/lib/library/libraryNotifications';
import { addedPhotoMark, sameChangeValue, stepWithoutUndo, undoneProject, type ProjectChange, type ProjectChangeUndo, type ProjectStepWithoutUndo, type ProjectWriteStep } from '@/lib/library/projectChangeUndo';
import { loadProjectDocuments } from '@/lib/library/projectDocumentAccess';
import { shareUnchangedDocuments } from '@/lib/library/shareUnchangedDocuments';
import { markedProject, type ReviewMark, type ReviewMarkReceipt } from '@/lib/library/projectReviewMarks';
import { fittingProjectName, type ProjectNameReservation } from '@/lib/library/projectNames';
import { projectStartKey, setProjectPinned } from '@/lib/library/projectsHomePrefs';
import type {
  ClosedLibraryProject,
  LibraryDocumentRef,
  LibraryProductFamilyOverride,
  LibraryProject,
  LibraryProjectBriefV1,
  LibraryProjectDecisionV1,
  LibraryProjectFolderSource,
  LibraryProjectSyncMeta,
  ProjectColorTag,
  RecentAsset,
  SnapshotFidelity,
} from '@/lib/library/types';
import { clearProjectChanges, recordedWrite, recordNewest, recordProjectRemoval } from './projectUndoStack';

// ─────────────────────────────────────────────────────────────────────────────
// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Public outcomes and cull route          — Discriminated outcomes for collection, cull, and remote-project views.
//   2. Sync seam and hydration classification  — Process-wide Cloud-backup handle registration and IndexedDB error mapping.
//   3. Store state and action contract         — Hydrated LibraryState interface and account-bound sync-authority projection.
//   4. Cache ordering and cross-tab refresh    — Monotonic project sorting, mutation mirroring, and BroadcastChannel refresh.
//   5. Store actions and sync projection       — Zustand store wiring durable libraryDb transactions to the in-memory cache.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Public outcomes and cull route ────────────────────────────────────────

export interface DocumentProductFamilyUpdate {
  readonly refId: string;
  readonly productFamily: LibraryProductFamilyOverride | null;
}

export type ProjectSubsetCreationOutcome =
  | { status: 'created'; id: string; name: string; count: number; cached: boolean; recovered: boolean }
  | { status: 'refused'; reason: 'source-changed' | 'members-changed' | 'placeholder' | 'destination-exists' | 'invalid-request' }
  | { status: 'unconfirmed' };

export type ProjectCollectionAppendOutcome =
  | { status: 'added'; id: string; incarnation: string; createdAt: number; name: string; count: number;
      insertedIds: readonly string[]; cached: boolean; recovered: boolean }
  | Exclude<import('@/lib/library/organization-lazy/projectCollectionAppendActions').ProjectCollectionAppendResult, { status: 'added' }>;

/** Photos removed per storage transaction by `removeDocumentsFromProject`. */
export const REMOVE_DOCUMENTS_CHUNK_SIZE = 25;

export interface RemoveDocumentsBatchOptions {
  readonly guards?: ReadonlyMap<string, ProjectDocumentRemovalGuard> | ProjectDocumentRemovalGuard;
  readonly chunkSize?: number;
  readonly onProgress?: (done: number, total: number) => void;
  readonly shouldStop?: () => boolean;
}

export type RemoveDocumentsBatchResult = ProjectBatchRemovalResult & {
  readonly stopped?: boolean;
};

/**
 * Navigation or filter intent handoff when Cull closes back to ProjectDetail.
 * Ephemeral UI state consumed once by the project page; never persisted.
 */
export type CullExitAction =
  | { readonly projectId: string; readonly kind: 'reveal'; readonly photoId: string }
  | { readonly projectId: string; readonly kind: 'filter-flag'; readonly flag: 'pick' | 'reject' };

/**
 * CR9 § 3D — what the cull lightbox was opened *for*.
 *
 * The overlay has one job today (walk a project's documents) and gains a second
 * (walk one rollout job's results the next morning). Those are different rows,
 * different keys, and different buttons, so they are different requests rather
 * than one shape with optional fields: a `source` a reader must branch on cannot
 * be forgotten, while an optional `jobId` can.
 *
 * Both arms carry `initialIndex` deliberately. `CullMode` reads
 * `cullRequest?.initialIndex` directly, so a member without it would be a type
 * error in a file this change does not otherwise touch. In the `review` arm it
 * is the starting row of the review projection, never a project-order index —
 * the ordinal a person sees comes from the job item.
 */
export type CullRequest =
  | {
      readonly source: 'library';
      readonly projectId: string;
      readonly initialIndex: number;
      /**
       * The document ids the grid was showing, in the order it was showing them
       * — `visibleDocuments.map(ref => ref.id)` at the moment Cull was pressed.
       * REQUIRED, like `source` itself: the project row stores documents in
       * ingest order, so a caller that forgot an optional field would silently
       * reopen the old "walk the whole project backwards" behavior.
       * `orderCullDocuments` resolves the ids back to live refs.
       */
      readonly documentIds: readonly string[];
      readonly rememberPosition?: true;
      /** The photo to begin on, ahead of a remembered one: the photo that was selected when Cull was pressed. */
      readonly startPhotoId?: string;
    }
  | {
      readonly source: 'review';
      readonly projectId: string;
      readonly jobId: string;
      readonly initialIndex: number;
    };

/**
 * A remote (cloud-backed) project the sync engine surfaced but that has no local
 * mirror on this device — rendered as a grayed "In cloud" card in the Projects
 * browser with Download / Delete-from-cloud actions. Deliberately a flat,
 * metadata-only summary (no document sources, no tile ids): the transport engine
 * owns the heavy artifacts, the store only caches what the grid renders.
 */
interface RemoteProjectSummaryBase {
  id: string;
  name: string;
  notes: string;
  colorTag: ProjectColorTag | null;
  updatedAt: number;
}

export type RemoteProjectSummary =
  | (RemoteProjectSummaryBase & {
      readonly status: 'readable';
      documentCount: number;
      thumbnail: string | null;
    })
  | (RemoteProjectSummaryBase & {
      readonly status: 'unreadable';
      readonly reason: 'unreadable-documents';
    });

export type ProjectSourceRecoveryOutcome =
  | { status: 'confirmed'; tileDocumentId: string }
  | { status: 'uncertain'; tileDocumentId?: string }
  | { status: 'refused' }
  | { status: 'failed'; reason: string };

// ── 2. Sync seam and hydration classification ────────────────────────────────

/**
 * The wave-2 decoupling seam. The Projects-browser UI calls these methods; the
 * hosted sync engine (lazy, inside the hosted chunk) implements and registers
 * one via {@link registerProjectSyncBackend}. Standalone builds never register a
 * backend, so every seam-driven store path no-ops (see `getProjectSyncBackend`).
 */
export interface ProjectSyncBackend {
  /** True only after the server reports v2 and the legacy mutation barrier. */
  readonly canMutateCloud: boolean;
  /** Words for a project that cannot be backed up as it stands, or null; sends nothing. A backend without limits omits it. */
  backupRefusal?(project: LibraryProject): string | null;
  /** Pulls the remote project list into `remoteProjects` and reconciles metadata. */
  refresh(): Promise<void>;
  /** Opts a local project into Cloud backup and performs the first push. */
  enableBackup(projectId: string): Promise<void>;
  /** Turns backup off; `deleteRemote` also destroys the cloud row + objects. */
  disableBackup(projectId: string, opts: { deleteRemote: boolean }): Promise<void>;
  /** Pushes the current local project state to the cloud now. */
  backupNow(projectId: string): Promise<void>;
  /** Materializes a remote-only project as a local mirror. */
  downloadRemoteProject(remoteId: string): Promise<void>;
  /** Downloads a single placeholder document's artifact into the local project. */
  downloadRemoteDocument(projectId: string, documentId: string): Promise<void>;
  /** Reports attachment separately from cache publication for an explicit human recovery. */
  recoverRemoteDocument(projectId: string, documentId: string): Promise<ProjectSourceRecoveryOutcome>;
  /** Deletes a project's cloud row + objects (local copy, if any, is untouched). */
  deleteRemoteProject(remoteId: string): Promise<void>;
  /** Orders remote cleanup and exact-incarnation local deletion behind one owner. */
  deleteLocalAndCloudProject(projectId: string): Promise<void>;
  /** Synchronously prevents this engine from starting another request. */
  invalidateForAuthChange(): void;
}

/**
 * Module-level singleton holding the registered {@link ProjectSyncBackend}, or
 * `null` in standalone builds / before the hosted engine mounts. Kept outside the
 * zustand state on purpose: it is a non-serializable service handle, not view
 * state, and the store must construct before the hosted chunk lazy-loads.
 */
let projectSyncBackend: ProjectSyncBackend | null = null;

export interface ProjectSyncBootstrap {
  readonly accountId: string;
  retry(): void;
}

let projectSyncBootstrap: ProjectSyncBootstrap | null = null;

/** Registers (or, with `null`, clears) the process-wide project sync backend. */
export function registerProjectSyncBackend(backend: ProjectSyncBackend | null): void {
  projectSyncBackend = backend;
}

/** Returns the registered sync backend, or `null` when none is wired up. */
export function getProjectSyncBackend(): ProjectSyncBackend | null {
  return projectSyncBackend;
}

/** Registers the current account's finite Cloud-backup initialization retry. */
export function registerProjectSyncBootstrap(bootstrap: ProjectSyncBootstrap | null): () => void {
  projectSyncBootstrap = bootstrap;
  return () => {
    if (projectSyncBootstrap === bootstrap) projectSyncBootstrap = null;
  };
}

/** Returns a retry only when it is bound to the exact account being rendered. */
export function getProjectSyncBootstrap(accountId: string | null): ProjectSyncBootstrap | null {
  return projectSyncBootstrap?.accountId === accountId ? projectSyncBootstrap : null;
}

/**
 * Why a Library hydration failed, at the granularity the user can act on.
 *
 * - `unavailable` — this browser exposes no IndexedDB at all (private browsing,
 *   storage disabled). Permanent for this session: retrying calls the same
 *   absent API, so the surface offers no retry, exactly as `autosaveStatus`
 *   already models "no local database" as a state rather than a failure.
 * - `blocked` — another open connection (another GIMPshop Web tab) is holding
 *   the database against an upgrade. Retrying works once that tab is closed, so
 *   the surface names that action.
 * - `newer` — a newer version of the app has raised the database. Only a reload helps.
 * - `unknown` — anything else (a timeout, a DOMException from the open request,
 *   a store read that threw). Retrying is a reasonable next move.
 */
export type LibraryHydrationFailure = 'unavailable' | 'blocked' | 'newer' | 'unknown';

/**
 * Classifies a hydration rejection into the two causes that change what the user
 * should do, and nothing else.
 *
 * `unavailable` is asked of `libraryDb` rather than matched here: the strict
 * loaders guard before the envelope and raise their own per-operation sentence,
 * so matching only the envelope's `unavailable` constant would miss the very
 * case this classification exists for. `blocked` does come from the open path
 * and so matches exactly. Everything else — a timeout, a DOMException, and
 * `openFailed`, which the envelope emits only as a fallback behind the request's
 * own error — stays `unknown` rather than being guessed at.
 */
export function classifyLibraryHydrationFailure(error: unknown): LibraryHydrationFailure {
  if (isLibraryStorageUnavailableError(error)) {
    return 'unavailable';
  }
  if (error instanceof Error && error.message === LIBRARY_DB_MESSAGES.blocked) {
    return 'blocked';
  }
  return error instanceof ProjectFromNewerVersionError ? 'newer' : 'unknown';
}

// ── 3. Store state and action contract ───────────────────────────────────────

interface LibraryState {
  /** True once {@link hydrateLibrary} has populated the cache from IndexedDB. */
  hydrated: boolean;
  /** True until an explicit hub destination or the one-time hydrated landing consumes it. */
  hubAdaptiveLandingPending: boolean;
  /** Durable-cache boot state for surfaces that need an actionable failure path. */
  hydrationStatus: 'loading' | 'ready' | 'error';
  /**
   * Why the last hydration failed, or `null` when it did not fail. Surfaces read
   * this to say which storage failure they hit, and to stop offering a retry
   * that provably cannot work. See {@link classifyLibraryHydrationFailure}.
   */
  hydrationFailure: LibraryHydrationFailure | null;
  /** Durable projects, newest-updated first (mirrors `loadProjects`). */
  projects: LibraryProject[];
  /** Stored projects this build cannot read: listed by name so none goes missing without a word, never opened or written. */
  closedProjects: readonly ClosedLibraryProject[];
  /** Recent-asset side-table records keyed by their deterministic id. */
  recentAssets: Record<string, RecentAsset>;
  /** Durable cleanup journal projection; only explicit retry resumes its captured targets. */
  pendingProjectCleanup: readonly { operationId: string; projectId: string | null }[];
  projectCleanupStatus: 'idle' | 'retrying' | 'error';
  retryProjectCleanup: () => Promise<void>;

  /**
   * Ephemeral (NOT persisted) Project Hub view state. `hubSection` is the active
   * hub nav rail section; `hubProjectId` is the project whose detail view is shown
   * within the Projects section (`null` = the grid). Reset on reload — UI state,
   * not data. The hub's open/closed flag lives on {@link import('./editorStore').useEditorStore}
   * as `hubOpen` (the orthogonal, zenMode-style UI-mode flag).
   */
  hubSection: 'projects' | 'recents' | 'start';
  hubProjectId: string | null;
  /**
   * Ephemeral project-first automation workspace route. The modal is mounted at
   * AppShell level so it survives the transient document tabs used by a batch.
   */
  projectAutomationProjectId: string | null;
  /**
   * Ephemeral cull-overlay request: the project + filmstrip position the
   * immersive {@link import('@/ui/projects/CullMode').CullMode} lightbox opens on,
   * or `null` when the overlay is closed. Written by `openCull`/`closeCull`; read
   * by the propless overlay (which mounts as a full-bleed sibling of the hub inside
   * `#canvas-workspace`, matching `hubProjectId`'s convention). UI state, not data —
   * reset on reload.
   */
  cullRequest: CullRequest | null;
  /** Ephemeral exit handoff from Cull (e.g. reveal current photo or filter to picks/rejects). */
  cullExitAction: CullExitAction | null;
  /**
   * Ephemeral document-ref id to transiently flash in `ProjectDetail` after a
   * hub-search jump lands on a document row (rendered as `data-doc-search-hit`).
   * `null` = nothing flashing. Written only by the hub-search bar (via
   * {@link setHubSearchHit}); the project-detail lane only reads it.
   */
  hubSearchHitRefId: string | null;
  /**
   * Remote-only ("In cloud") project summaries surfaced by the sync engine.
   * Ephemeral cache of the last `refresh()`; never persisted (the cloud is the
   * source of truth for these).
   */
  remoteProjects: RemoteProjectSummary[];
  /**
   * Ephemeral per-project busy labels ("Backing up 2 of 5…"), keyed by project id.
   * Drives the `data-sync-state` "Backing up…" spinner; absent/undefined = idle.
   */
  syncBusy: Record<string, string | undefined>;
  /** Account whose joined Cloud-backup authority is projected below. */
  syncAuthorityAccountId: string | null;
  /** False while the current hosted account's exact sidecars are loading. */
  syncAuthorityReady: boolean;
  /** True after initialization settles unsuccessfully for the projected account. */
  syncAuthorityError: boolean;
  /** Exact sidecar join projected for rendering only; IndexedDB remains authority. */
  syncAuthorityByProjectId: Record<string, boolean | undefined>;

  /** Guarded hydration returns publication success and requires unchanged cache owners; refusal leaves boot status intact. */
  hydrateLibrary: (isCurrent?: () => boolean) => Promise<boolean | void>;
  /**
   * Creates, persists, and caches a new project; returns the record. `documents` are written in the
   * same save, so a project made from already-read photos is never seen empty or half filled.
   * `options.folderSource` (desktop folder import only) is saved in the same write as the project.
   */
  createProject: (
    name: string,
    documents?: readonly LibraryDocumentRef[],
    nameReservation?: ProjectNameReservation,
    options?: {
      readonly folderSource?: LibraryProjectFolderSource;
      /** A project started from a template has these from its first save. */
      readonly brief?: Omit<LibraryProjectBriefV1, 'updatedAt'>;
      readonly colorTag?: ProjectColorTag;
    },
  ) => Promise<LibraryProject>;
  /** Renames a project (bumps `updatedAt`) and persists it, recorded for `undoProjectChange`. No-op if missing. */
  renameProject: (id: string, name: string) => Promise<ProjectMutationResult>;
  /**
   * Duplicates a project: clones its name (+ " copy"), notes, standing brief,
   * decision ledger, color tag, and every document ref (fresh ref ids, but the
   * SAME sources — snapshot refs share `tileDocumentId`, handle refs share the
   * handle, so no pixels are copied). Sync meta is deliberately NOT cloned —
   * duplicates are Local-only and must never double-consume the cloud project
   * cap. Returns the new record, or `null` if the source project is missing.
   */
  duplicateProject: (projectId: string) => Promise<LibraryProject | null>;
  createProjectSubset: (request: import('@/lib/library/organization-lazy/projectSubsetActions').ProjectSubsetRequest) => Promise<ProjectSubsetCreationOutcome>;
  appendProjectCollection: (request: import('@/lib/library/organization-lazy/projectCollectionAppendActions').ProjectCollectionAppendRequest) => Promise<ProjectCollectionAppendOutcome>;
  /** Moves a project to Recently deleted without reclaiming any stored content. */
  deleteProject: (id: string, expectedIncarnation?: string) => Promise<void>;
  /** Restores a soft-deleted project; returns the durable result (`| void` keeps older test doubles valid). */
  restoreDeletedProject: (id: string) => Promise<ProjectMutationResult | void>;
  /** Archives or unarchives a project; returns the durable result (`| void` keeps older test doubles valid). */
  archiveProject: (id: string, archived: boolean) => Promise<ProjectMutationResult | void>;
  permanentlyDeleteProject: (id: string, expectedDeletedAt?: number) => Promise<void>;
  /** Withdraws what the Library's Undo would take back: the person dismissed it or went elsewhere. */
  clearLifecycleUndo: () => void;
  setProjectEditingSession: (id: string, session: NonNullable<LibraryProject['editingSession']>) => Promise<void>;
  /** Appends a document ref to a project (bumps `updatedAt`) and persists it; rejects when the project is gone. */
  addDocumentToProject: (projectId: string, ref: LibraryDocumentRef, whose?: 'not-the-person') => Promise<void>;
  /** Appends several refs in one write (imports); all or nothing; rejects when the project is gone. */
  addDocumentsToProject: (projectId: string, refs: readonly LibraryDocumentRef[]) => Promise<void>;
  /**
   * Removes a document ref and returns the native result after cache publication. `ownCopy`: a copy the app itself added
   * a moment ago and takes out again, which is no step of the person's.
   */
  removeDocumentFromProject: (projectId: string, documentId: string, guard?: ProjectDocumentRemovalGuard, ownCopy?: boolean) => Promise<ProjectMutationResult>;
  /** Removes document refs in bounded IDB transactions (25 per chunk) with identical tile-unreference and guard checks. */
  removeDocumentsFromProject: (
    projectId: string,
    documentIds: readonly string[],
    options?: RemoveDocumentsBatchOptions,
  ) => Promise<RemoveDocumentsBatchResult>;
  /**
   * Sets (or, with `null`, clears) a document ref's Lightroom star rating (an
   * integer 1–5), bumps `updatedAt`, and persists. Returns the native result
   * after cache publication; missing refs report no-op and missing projects report missing.
   * `receipt` is set only when the stored rating really changed; it is recorded for `undoProjectChange`.
   */
  setDocumentRating: (projectId: string, refId: string, rating: number | null) => Promise<SingleMarkResult>;
  /**
   * Sets (or, with `null`, clears) a document ref's cull flag (`pick`/`reject`),
   * bumps `updatedAt`, and persists. Returns the native result after cache publication,
   * with a `receipt` only when the stored flag really changed; it is recorded for `undoProjectChange`.
   */
  setDocumentFlag: (projectId: string, refId: string, flag: 'pick' | 'reject' | null) => Promise<SingleMarkResult>;
  /** Remembers (or, with `null`, clears) a photo's manual product-family assignment on this device. */
  setDocumentProductFamily: (
    projectId: string,
    refId: string,
    productFamily: LibraryProductFamilyOverride | null,
  ) => Promise<ProductFamilyResult>;
  /**
   * Remembers (or, with `null`, clears) manual product-family assignments for one
   * or more photos in one all-or-nothing project write. If any listed photo is
   * absent from the project, nothing is written and `no-op` is returned. The
   * receipt is recorded for `undoProjectChange`.
   */
  setDocumentsProductFamily: (
    projectId: string,
    updates: readonly DocumentProductFamilyUpdate[],
  ) => Promise<ProductFamilyResult>;
  /**
   * Rates or flags many photos in one transaction and one project write.
   * The receipt lists each photo that changed with its earlier value, and is recorded for Undo;
   * it is `null` when nothing changed or the project is gone.
   */
  setDocumentsMark: (projectId: string, refIds: readonly string[], mark: ReviewMark) =>
    Promise<{ result: ProjectMutationResult; receipt: ReviewMarkReceipt | null }>;
  /** Puts back one recorded change in one write, leaving photos that hold a newer value alone. `whole` writes nothing if any photo does. The caller holds the project's turn and retires the change. */
  undoProjectChange: (change: ProjectChange, whole?: boolean) => Promise<ProjectChangeUndo>;
  /**
   * Records a new saved version of a snapshot-backed document. The CALLER first
   * persists the new head snapshot via `saveProjectDocumentSnapshotDetailed`
   * (which surfaces `projectSnapshotBudgetError` on overflow — never swallow it)
   * and passes the resulting `{ tileDocumentId, estimatedBytes }`. This mutator
   * then archives the OUTGOING head into `versions[]`, repoints `source` to the
   * new snapshot, bumps `updatedAt`, and prunes beyond `MAX_DOCUMENT_VERSIONS`
   * (oldest `savedAt` first), cascading the evicted version tiles unless still
   * shared by a duplicate. No-op unless the ref exists with a `snapshot` source.
   *
   * Returns the durable `ProjectMutationResult` (AX21): a `no-op` or `missing`
   * result means the freshly saved tile is referenced by NOTHING — it becomes
   * an orphan and is later reaped by tile-integrity reconciliation — so a
   * caller recording a durable pointer to it must require `changed` and treat
   * anything else as a refused write rather than trusting the tile to survive.
   */
  pushDocumentVersion: (
    projectId: string,
    refId: string,
    next: ProjectDocumentVersionNextV1,
    options?: VersionSaveEvictionOptionsV1,
  ) => Promise<ProjectMutationResult>;
  /** Pins (“keep forever”) or unpins a saved document version so retention pruning never removes it. */
  setDocumentVersionPinned: (
    projectId: string,
    refId: string,
    versionId: string,
    pinned: boolean,
  ) => Promise<ProjectMutationResult>;
  /**
   * The capacity-safe sibling of `pushDocumentVersion`, for a caller saving a
   * *recovery precondition* rather than an ordinary version: it refuses at
   * `MAX_DOCUMENT_VERSIONS` instead of pruning oldest-first, and the check and the
   * write are one transaction. Mechanism and modes:
   * `pushProjectDocumentVersionIfCapacityV1` in `lib/library/libraryDb.ts`.
   *
   * It exposes only `CapacitySafeVersionResultV1`. `refused` names a full or
   * non-snapshot ref that still exists (a caller may retry after a slot is
   * freed); `unchanged` means the project or ref is simply gone. Nothing but
   * `changed` proves the captured tile is referenced by anything.
   */
  pushDocumentVersionIfCapacity: (
    projectId: string,
    refId: string,
    next: ProjectDocumentVersionNextV1,
    options?: CapacitySafeVersionOptionsV1,
  ) => Promise<CapacitySafeVersionResultV1>;
  /**
   * The same capacity-safe operation in one of its two rollout modes: the caller
   * supplies the version id it reserved before the edit and the expectation set that
   * must still hold at commit time, and anything that moved underneath refuses
   * without writing. The method above mints its own id and takes no expectations —
   * right for a one-shot interactive restore point, wrong for a rollout that needs
   * the road back to exist before the edit that needs it.
   */
  pushDocumentVersionModeV1: (
    projectId: string,
    refId: string,
    next: ProjectDocumentVersionNextV1,
    versionId: string,
    options: CapacitySafeVersionOptionsV1,
  ) => Promise<CapacitySafeVersionResultV1>;
  /**
   * Restores an archived version to head. Non-destructive: the outgoing head is
   * archived into the slot the restored version vacated (a head↔version swap), so
   * no tiles are deleted. Bumps `updatedAt`. No-op unless the ref exists with a
   * `snapshot` source and `versionId` names one of its versions.
   */
  restoreDocumentVersion: (projectId: string, refId: string, versionId: string,
    expected?: RestoreProjectDocumentVersionExpectationV1, assertMayRestore?: () => boolean) => Promise<RestoreProjectDocumentVersionResultV1>;
  /** Persists and caches a recent-asset side-table record under `id`. */
  putRecentAsset: (id: string, asset: RecentAsset) => Promise<void>;
  /** Synchronous cache read for a recent asset by id. */
  getRecentAsset: (id: string) => RecentAsset | undefined;

  /**
   * Sets a project's free-form notes (trimmed to the char cap), bumps `updatedAt`,
   * persists, and re-sorts. No-op if the project is missing.
   */
  setProjectNotes: (projectId: string, notes: string) => Promise<void>;
  /** Sets a bounded local-only brief without advancing the Cloud-content clock. */
  setProjectBrief: (
    projectId: string,
    brief: Omit<LibraryProjectBriefV1, 'updatedAt'>,
  ) => Promise<void>;
  /** Puts back fields a project backup held, as they were. Pass only fields the archive's own reader let through. */
  restoreProjectRecord: (projectId: string, record: Pick<LibraryProject, 'brief' | 'decisions'> | Readonly<Record<string, unknown>>) => Promise<void>;
  /** Appends an exact local-only instruction from the latest durable brief. */
  appendProjectBriefInstruction: (
    projectId: string,
    list: 'keep' | 'avoid',
    text: string,
  ) => Promise<'saved' | 'unchanged' | 'too-long' | 'full' | 'failed'>;
  /** Removes the local-only brief without advancing the Cloud-content clock. */
  clearProjectBrief: (projectId: string) => Promise<void>;
  /** Appends one local-only decision without advancing the Cloud-content clock. */
  appendProjectDecision: (
    projectId: string,
    decision: Pick<LibraryProjectDecisionV1, 'verdict' | 'note'>,
  ) => Promise<void>;
  /**
   * Sets (or, with `null`, clears) a project's color tag, bumps `updatedAt`, and
   * persists. No-op if the project is missing.
   */
  setProjectColor: (projectId: string, colorTag: ProjectColorTag | null) => Promise<void>;
  /**
   * Records that `documentId` in `projectId` was opened: bumps the project and the
   * matching ref's `lastOpenedAt`/`openCount`. Deliberately does NOT touch
   * `updatedAt` and does NOT reorder `projects` — opening a doc is not a content
   * mutation and must not churn the newest-updated-first list. Persists
   * best-effort (errors are swallowed so opening never fails on an analytics write).
   */
  touchProjectOpened: (projectId: string, documentId: string) => Promise<void>;
  /**
   * Replaces a project's cloud-backup bookkeeping. Persisted, but does NOT bump
   * `updatedAt` (sync state is device-local metadata, not a content mutation).
   * No-op if the project is missing.
   */
  updateProjectSyncMeta: (projectId: string, sync: LibraryProjectSyncMeta | undefined) => Promise<void>;
  /**
   * Upsert used by the sync engine when the remote copy wins: persists the given
   * project record verbatim, mirrors it into the cache, and re-sorts. Unlike the
   * other mutators this trusts the caller's `updatedAt` (last-write-wins arbiter).
   */
  applyRemoteProjectMetadata: (project: LibraryProject) => Promise<void>;
  /** Atomically materializes one still-pending cloud document from a fresh durable project row. */
  materializeRemotePendingDocument: (
    projectId: string,
    documentId: string,
    saved: { tileDocumentId: string; estimatedBytes: number; fidelity?: SnapshotFidelity },
    expectedIncarnation?: string,
    onAttached?: (tileDocumentId: string) => void,
  ) => Promise<ProjectMutationResult>;

  /** Switches the active hub nav-rail section. */
  setHubSection: (section: 'projects' | 'recents' | 'start') => void;
  /**
   * Selects the Projects section's detail-view project (`null` returns to the
   * grid).
   */
  selectHubProject: (id: string | null) => void;
  /** Opens the project-first automation workspace for a Library project. */
  openProjectAutomation: (projectId: string) => void;
  /** Closes the project-first automation workspace. */
  closeProjectAutomation: () => void;
  /**
   * Opens the immersive cull overlay on `projectId`, starting at `initialIndex`
   * within `documentIds` — the ids the grid was showing, in its own order.
   */
  openCull: (projectId: string, initialIndex: number, documentIds: readonly string[], rememberPosition?: true, startPhotoId?: string) => void;
  /**
   * CR9 § 3D — opens the same overlay on one rollout job's results.
   *
   * This is navigation intent and nothing else. It carries no grant, proves no
   * decision, and confers no restore authority: every Put Back still re-reads
   * the job item, rescans editor tabs, and compare-and-swaps against the live
   * Library head at the moment the labelled button is pressed.
   */
  openCullReview: (projectId: string, jobId: string, initialIndex: number) => void;
  /** Closes the cull overlay (clears `cullRequest`) and optionally queues a one-shot exit handoff. */
  closeCull: (exitAction?: CullExitAction) => void;
  /** Clears a consumed `cullExitAction`. */
  clearCullExitAction: () => void;
  /**
   * Sets (or, with `null`, clears) the transient hub-search hit ref id. The hub
   * search bar sets it when jumping to a document and clears it after the flash
   * so `ProjectDetail`'s `data-doc-search-hit` highlight is momentary.
   */
  setHubSearchHit: (refId: string | null) => void;

  /** Replaces the cached remote-only project summaries (from `refresh()`). */
  setRemoteProjects: (list: RemoteProjectSummary[]) => void;
  /** Sets (or, with `null`, clears) a project's ephemeral sync busy label. */
  setSyncBusy: (projectId: string, label: string | null) => void;
  setSyncAuthorityProjection: (
    accountId: string,
    enabledProjectIds: readonly string[],
    disabledProjectIds?: readonly string[],
  ) => void;
  beginSyncAuthorityProjection: (accountId: string) => void;
  failSyncAuthorityProjection: (accountId: string) => void;
  setProjectSyncAuthority: (accountId: string, projectId: string, enabled: boolean | undefined) => void;
  clearSyncAuthorityProjection: () => void;
  applySyncProjectPostimage: (project: LibraryProject, reorder?: boolean) => void;
}

export type ProjectSyncAuthorityProjection = 'unknown' | 'enabled' | 'local-only';

/** Canonical account-bound projection used by UI and local-only admission gates. */
export function projectSyncAuthorityProjection(
  state: Readonly<Pick<LibraryState,
    'syncAuthorityAccountId' | 'syncAuthorityByProjectId' | 'syncAuthorityReady'>>,
  projectId: string,
  expectedAccountId?: string | null,
): ProjectSyncAuthorityProjection {
  if (!state.syncAuthorityReady
    || (expectedAccountId !== undefined && state.syncAuthorityAccountId !== expectedAccountId)) return 'unknown';
  return state.syncAuthorityByProjectId[projectId] === true ? 'enabled' : 'local-only';
}

/**
 * What this device keeps beside a project outside the library, removed when the person deletes the project for
 * good: Review's Holds and Not This One's set-asides (`projectMethodReviewHolds.ts`, by id and creation time), and
 * the watched folder's re-shot answers, written-file names and last visit (`away/reshot.ts`, `away/keptFiles.ts`,
 * `away/since.ts`, by id), the grid's view and the looks a restored backup brought (`projectBackupLooks.ts`, by id), and its pin and
 * the look it was started with (`projectsHomePrefs.ts`). Exact keys only, so no other project's data is touched. Never throws.
 */
export function removeProjectDeviceLeftovers(project: Pick<LibraryProject, 'id' | 'createdAt'>): void {
  const scoped = `${project.id}:${project.createdAt}`;
  for (const key of [
    `gimpshop.projectMethodReview.holds.v1:${scoped}`, `gimpshop.projectMethodReview.asides.v1:${scoped}`,
    `gimpshop.reshot.v1:${project.id}`, `gimpshop.keptFiles.v1:${project.id}`, `gimpshop.projectLeftAt.v1:${project.id}`,
    `gimpshop.projectBackupLooks.v1:${project.id}`, `gimpshop.projectGrid.v1:${project.id}`,
    projectStartKey(project),
  ]) {
    try { globalThis.localStorage?.removeItem(key); } catch { /* Storage refused: the keys hold no pictures. */ }
  }
  setProjectPinned(project, false);
}

// ── 4. Cache ordering and cross-tab refresh ──────────────────────────────────

/** Newest-updated-first ordering, matching the `loadProjects` sort. */
function sortByUpdatedDesc(projects: LibraryProject[]): LibraryProject[] {
  return [...projects].sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Inserts or replaces a project by id, keeping the newest-updated-first order. */
function upsertProject(projects: LibraryProject[], next: LibraryProject): LibraryProject[] {
  const without = projects.filter((project) => project.id !== next.id);
  return sortByUpdatedDesc([...without, next]);
}

/** The side table as read, plus any record cached after `before` was captured: a save that landed mid-read. */
function mergeHydratedRecentAssets(
  stored: Record<string, RecentAsset>,
  before: Record<string, RecentAsset>,
  current: Record<string, RecentAsset>,
): Record<string, RecentAsset> {
  if (before === current) return stored;
  const merged = { ...stored };
  for (const [id, asset] of Object.entries(current)) {
    const read = stored[id];
    if (asset !== before[id] && (!read || asset.updatedAt >= read.updatedAt)) merged[id] = asset;
  }
  return merged;
}

/** The start's own read, while it lasts. */
let startReading: Promise<void> | null = null;

/** Resolves when the page has shown itself and has nothing else to do; at once where the browser cannot tell. */
const afterTheStart = () => new Promise<void>(resolve => {
  if (typeof requestIdleCallback !== 'function') setTimeout(resolve);
  else setTimeout(() => requestIdleCallback(() => resolve(), { timeout: 8_000 }), 2_000);
});

function mergeHydratedProjects(stored: LibraryProject[], before: LibraryProject[], current: LibraryProject[]): LibraryProject[] {
  if (before === current) return sortByUpdatedDesc(stored);
  const byId = new Map(stored.map(project => [project.id, project]));
  const baseline = new Map(before.map(project => [project.id, project]));
  for (const project of current) {
    const read = byId.get(project.id);
    if (project !== baseline.get(project.id) && (!read || project.updatedAt >= read.updatedAt)) {
      byId.set(project.id, project);
    }
  }
  return sortByUpdatedDesc([...byId.values()]);
}

/** Keeps edit ordering monotonic even when rapid callers captured the same clock tick. */
function bumpedUpdatedAt(project: LibraryProject, now: number): number {
  return Math.max(now, project.updatedAt + 1);
}

/**
 * Rewrites one photo in a single project write and bumps `updatedAt`. Nothing is
 * written when the photo is gone or `update` returns `null` for it.
 */
function mutateProjectDocument(
  projectId: string,
  refId: string,
  now: number,
  update: (document: LibraryDocumentRef) => LibraryDocumentRef | null,
  step: ProjectWriteStep,
): Promise<ProjectMutationResult> {
  return mutateProject(projectId, (project) => {
    const target = project.documents.find((document) => document.id === refId);
    if (!target || update(target) === null) return null;
    return {
      ...project,
      updatedAt: bumpedUpdatedAt(project, now),
      documents: project.documents.map((document) => (document.id === refId ? update(document) ?? document : document)),
    };
  }, step);
}

/** For `recordedWrite`: what the person just did cannot be taken back, and Undo says so. */
const cannotUndo = (cannot: ProjectStepWithoutUndo, photoIds?: readonly string[]) => (written: { readonly status: string; readonly project?: LibraryProject }): ProjectChange | null =>
  written.status === 'changed' && written.project ? stepWithoutUndo(written.project, cannot, photoIds) : null;

/** Photos put into the project; the parts of one import become one step. */
const addedStep = (refs: readonly LibraryDocumentRef[]) => (written: ProjectMutationResult): ProjectChange | null => written.status === 'changed'
  ? { projectId: written.project.id, createdAt: written.project.createdAt, field: 'added', changes: refs.map(ref => ({ id: ref.id, before: null, after: addedPhotoMark(ref) })) } : null;

/** Photos copied into another project: the page they came from says so, for that is where the person pressed. */
function recordCopiedOut(projects: readonly LibraryProject[], { sourceProjectId, members }: { readonly sourceProjectId: string; readonly members: readonly { readonly sourceId: string }[] }): void {
  const source = projects.find(project => project.id === sourceProjectId);
  if (source) recordNewest(stepWithoutUndo(source, 'copied-out', members.map(member => member.sourceId)));
}

/** The step of one value of the project itself; null when it stayed the same. */
const ownStep = (field: 'name' | 'notes' | 'colorTag' | 'archivedAt' | 'deletedAt', before: string | number | null, after: string | number | null) => (written: ProjectMutationResult): ProjectChange | null =>
  written.status === 'changed' && before !== after ? { projectId: written.project.id, createdAt: written.project.createdAt, field, changes: [{ id: written.project.id, before, after }] } : null;

/**
 * A single rating or flag write, plus the Undo receipt when the stored value
 * really changed. The store always sets `receipt`; it is optional only so test
 * doubles typed as a bare `ProjectMutationResult` still fit (read `receipt ?? null`).
 */
export type SingleMarkResult = ProjectMutationResult & { receipt?: ReviewMarkReceipt | null };

/** A grouping write, plus its Undo receipt when a stored grouping really changed. Optional for the same reason. */
export type ProductFamilyResult = ProjectMutationResult & { receipt?: ProjectChange | null };

/** The one-photo receipt `undoProjectChange` restores; `before` is read from the write's own preimage. */
function singleMarkReceipt(
  projectId: string,
  refId: string,
  result: ProjectMutationResult,
  field: ReviewMarkReceipt['field'],
  before: number | 'pick' | 'reject' | null,
  after: number | 'pick' | 'reject' | null,
): ReviewMarkReceipt | null {
  if (result.status !== 'changed' || before === after) return null;
  return { projectId, createdAt: result.project.createdAt, field, changes: [{ id: refId, before, after }] };
}

/**
 * Deleting is how a person makes room, so a full store may not refuse it while the app still holds
 * grid previews it can render again, or photos Undo took out: they go, and the delete is tried once more.
 */
async function deleteWithPreviewRoom<T>(remove: () => Promise<T>): Promise<T> {
  try { return await remove(); }
  catch (error) {
    if (!isQuotaExceededError(error)) throw error;
    const { clearGridDerivatives, releaseTakenOutPhotos } = await import('@/lib/library/projectDocuments');
    if (await clearGridDerivatives() + await releaseTakenOutPhotos() === 0) throw error;
    return remove();
  }
}

/** Mirrors the durable result of `mutateProject` into the hydrated cache. */
function applyProjectMutation(
  projects: LibraryProject[],
  projectId: string,
  result: ProjectMutationResult,
  reorder: boolean,
  /** The write cannot link a photo to another file (see `shareUnchangedDocuments`). */
  handlesKept = false,
): LibraryProject[] {
  if (result.status === 'missing') {
    return projects.filter((project) => project.id !== projectId);
  }
  const cached = projects.find((project) => project.id === result.project.id);
  const next = cached && cached.createdAt === result.project.createdAt
    ? { ...result.project, documents: shareUnchangedDocuments(cached.documents, result.project.documents, handlesKept) }
    : result.project;
  if (reorder) {
    return upsertProject(projects, next);
  }
  return cached
    ? projects.map((project) => (project.id === next.id ? next : project))
    : [...projects, next];
}

// Prevent a read begun before a committed deletion from resurrecting its cache row.
let projectDeletionRevision = 0;

/** Refresh only the project cache. Editor tabs and Hub interaction state have their own owners. */
export function subscribeLibraryProjectRefresh(): () => void {
  const pending = new Set<string>();
  let refreshAll = false;
  let active = true;
  let reading = false;
  let hints = 0;
  let timer: number | undefined;

  const schedule = () => {
    if (!active || reading || timer !== undefined || (!refreshAll && !pending.size)) return;
    timer = window.setTimeout(() => { timer = undefined; void refresh(); }, 100);
  };
  const refresh = async () => {
    reading = true;
    const all = refreshAll || !useLibraryStore.getState().hydrated;
    const ids = [...pending];
    refreshAll = false;
    pending.clear();
    const before = useLibraryStore.getState().projects;
    const hintsAtStart = hints;
    let failed = false;
    try {
      let closed: readonly ClosedLibraryProject[] | null = null;
      const projects = all ? await loadProjectsStrict(rows => { closed = rows; }) : [
        ...before.filter(project => !ids.includes(project.id)),
        ...(await Promise.all(ids.map(loadProjectStrict))).filter(project => project !== null),
      ];
      if (!active) return;
      if (useLibraryStore.getState().projects === before) {
        useLibraryStore.setState({ projects: sortByUpdatedDesc(projects), ...(closed ? { closedProjects: closed } : {}) });
      } else {
        // A local write or hydration won the race. Read again from the new cache baseline.
        refreshAll ||= all;
        for (const id of ids) pending.add(id);
      }
    } catch {
      // Leave the last usable cache in place and keep what was asked for, so the
      // next hint or return to the tab reads it again. Dropping it would leave
      // these projects stale until a peer happened to write them once more.
      failed = true;
      refreshAll ||= all;
      for (const id of ids) pending.add(id);
    } finally {
      reading = false;
      // A failed read waits for a new hint instead of retrying storage every 100 ms.
      if (!failed || hints !== hintsAtStart) schedule();
    }
  };
  const unsubscribe = subscribeLibraryChanges(change => {
    hints += 1;
    if (!change) refreshAll = true;
    else if (change.kind === 'project-changed' || change.kind === 'photo-head-changed') pending.add(change.projectId);
    schedule();
  });
  return () => {
    active = false;
    if (timer !== undefined) window.clearTimeout(timer);
    unsubscribe();
  };
}

/**
 * Re-reads one cached project from storage after a write that bypassed the store, such as an import
 * setting a sideways photo record upright, so the grid shows the stored size and thumbnail without a
 * reload. Only a stored row newer than the cached one replaces it: a store write that landed during the
 * read keeps its own newer row, and a project no longer cached (deleted, or never hydrated) is never
 * added back. A failed read leaves the cache as it was. Resolves true when the cached row changed.
 */
export async function refreshCachedProjectFromStorage(projectId: string): Promise<boolean> {
  if (!useLibraryStore.getState().projects.some((project) => project.id === projectId)) return false;
  let stored = null as LibraryProject | null;
  try {
    stored = await loadProjectStrict(projectId);
  } catch (error) {
    recordDiagnostic({ kind: 'error', message: `Library project refresh failed: ${describeError(error)}` });
    return false;
  }
  if (!stored) return false;
  const fresh = stored;
  let changed = false;
  useLibraryStore.setState((state) => {
    const cached = state.projects.find((project) => project.id === projectId);
    if (!cached || fresh.updatedAt <= cached.updatedAt) return {};
    changed = true;
    return { projects: state.projects.map((project) => (project.id === projectId ? fresh : project)) };
  });
  return changed;
}

// ── 5. Store actions and sync projection ─────────────────────────────────────

export const useLibraryStore = create<LibraryState>((set, get) => ({
  hydrated: false,
  hubAdaptiveLandingPending: true,
  hydrationStatus: 'loading',
  hydrationFailure: null,
  projects: [],
  closedProjects: [],
  recentAssets: {},
  pendingProjectCleanup: [],
  projectCleanupStatus: 'idle',
  hubSection: 'projects',
  hubProjectId: null,
  projectAutomationProjectId: null,
  cullRequest: null,
  cullExitAction: null,
  hubSearchHitRefId: null,
  remoteProjects: [],
  syncBusy: {},
  syncAuthorityAccountId: null,
  syncAuthorityReady: true,
  syncAuthorityError: false,
  syncAuthorityByProjectId: {},

  hydrateLibrary: async (isCurrent) => {
    if (isCurrent && !isCurrent()) return false;
    // The start is reading the Library already: a second read of every project would only hold it up.
    if (startReading) {
      await startReading;
      return isCurrent ? isCurrent() && get().hydrated : undefined;
    }
    let startRead = () => {};
    if (!isCurrent) startReading = new Promise<void>(resolve => { startRead = resolve; });
    const cacheOwner = isCurrent ? (() => {
      const state = get();
      return { projects: new WeakRef(state.projects), recentAssets: new WeakRef(state.recentAssets) };
    })() : null;
    const cleanupAtStart = get().pendingProjectCleanup;
    const recentAssetsAtStart = get().recentAssets;
    let projectsAtStart = get().projects;
    let deletionsAtStart = projectDeletionRevision;
    if (!isCurrent) set({ hydrationStatus: 'loading', hydrationFailure: null });
    let closedProjects: readonly ClosedLibraryProject[] = [];
    const noteClosed = (rows: readonly ClosedLibraryProject[]) => { closedProjects = rows; };
    try {
      const [stored, recentAssets, pendingProjectCleanup] = await Promise.all([
        loadProjectsStrict(noteClosed), loadRecentAssetsStrict(), loadPendingProjectSeriesCleanupV1(),
      ]);
      let projects = stored;
      // A lifecycle change can remove a row absent from the boot cache. Re-read before merging.
      while (!isCurrent && projectDeletionRevision !== deletionsAtStart) {
        projectsAtStart = get().projects;
        deletionsAtStart = projectDeletionRevision;
        projects = await loadProjectsStrict(noteClosed);
      }
      const byId: Record<string, RecentAsset> = {};
      for (const asset of recentAssets) {
        byId[asset.id] = asset;
      }
      let published = false;
      set((state) => {
        if (isCurrent && (!isCurrent() || !cacheOwner || cacheOwner.projects.deref() !== state.projects
          || cacheOwner.recentAssets.deref() !== state.recentAssets || projectDeletionRevision !== deletionsAtStart)) return {};
        published = true;
        return {
          hydrated: true,
          hydrationStatus: 'ready',
          hydrationFailure: null,
          projects: mergeHydratedProjects(projects, projectsAtStart, state.projects),
          closedProjects,
          recentAssets: mergeHydratedRecentAssets(byId, recentAssetsAtStart, state.recentAssets),
          // A deletion/retry can settle while hydration reads an older journal.
          pendingProjectCleanup: state.pendingProjectCleanup === cleanupAtStart
            ? pendingProjectCleanup : state.pendingProjectCleanup,
        };
      });
      if (!published) return false;
      // A failure leaves the rows for the next start.
      void removeDeletedLooksWithoutProject().catch(() => undefined);
      // Tile DB unavailability must not turn successful metadata hydration into
      // a false Library error. Maintenance is deliberately nonblocking.
      // It reads every project and every stored picture's name, so it waits until the projects are on screen.
      void afterTheStart().then(loadProjectDocuments).then(({ reconcileProjectDocumentTileIntegrity }) => (
        reconcileProjectDocumentTileIntegrity()
      )).finally(renewWhenIdle).catch((error: unknown) => {
        recordDiagnostic({
          kind: 'notification',
          message: 'Project snapshot integrity maintenance was deferred: ' + describeError(error),
        });
      });
      if (isCurrent) return true;
    } catch (error) {
      if (isCurrent) return false;
      // IndexedDB can be unavailable (private browsing, a corrupt browser
      // profile, quota recovery) or held open by another tab. Keep the hub
      // usable, and record WHICH of those it was: the pane can then say what
      // happened, and withhold a retry that provably cannot succeed instead of
      // leaving a permanent blank pane behind a button that does nothing.
      set({
        hydrated: false,
        hydrationStatus: 'error',
        hydrationFailure: classifyLibraryHydrationFailure(error),
      });
    } finally {
      if (!isCurrent) { startReading = null; startRead(); }
    }
  },

  createProject: async (name, documents = [], nameReservation, options) => {
    const now = Date.now();
    const project = await saveProject({
      id: createId('library-project'),
      name: fittingProjectName(name),
      createdAt: now,
      updatedAt: now,
      documents: [...documents],
      ...(options?.folderSource ? { folderSource: { ...options.folderSource } } : {}),
      ...(options?.brief ? { brief: { ...options.brief, updatedAt: now } } : {}),
      ...(options?.colorTag ? { colorTag: options.colorTag } : {}),
    }, nameReservation);
    set((state) => ({ projects: upsertProject(state.projects, project) }));
    recordNewest(stepWithoutUndo(project, 'created'));
    askToKeepProjectsAfterSave();
    return project;
  },

  renameProject: async (id, name) => {
    const now = Date.now();
    let before = name;
    const { result } = await recordedWrite(id, step => mutateProject(id, (project) => {
      before = project.name;
      return { ...project, name, updatedAt: bumpedUpdatedAt(project, now) };
    }, step), written => ownStep('name', before, name)(written));
    set((state) => ({ projects: applyProjectMutation(state.projects, id, result, true) }));
    return result;
  },

  duplicateProject: async (projectId) => {
    const now = Date.now();
    const duplicate = await duplicateProjectWithTileIntegrity(projectId, (existing) => {
      const next: LibraryProject = {
        id: createId('library-project'),
        name: fittingProjectName(existing.name, ' copy'),
        createdAt: now,
        updatedAt: now,
        documents: existing.documents.map((document) => ({ ...document, id: createId('library-doc-ref') })),
      };
      if (existing.notes !== undefined) next.notes = existing.notes;
      if (existing.brief !== undefined) next.brief = existing.brief;
      if (existing.decisions !== undefined) next.decisions = existing.decisions;
      if (existing.colorTag !== undefined) next.colorTag = existing.colorTag;
      if (existing.productSheet !== undefined) next.productSheet = existing.productSheet;
      return next;
    }, now);
    if (!duplicate) return null;
    set((state) => ({ projects: upsertProject(state.projects, duplicate) }));
    recordNewest(stepWithoutUndo(duplicate, 'copied'));
    askToKeepProjectsAfterSave();
    return duplicate;
  },

  createProjectSubset: async (request) => {
    const { destinationId, destinationIncarnation } = request;
    let project: LibraryProject;
    let recovered = false;
    try {
      const result = await createProjectSubsetWithTileIntegrity(request);
      if (result.status === 'refused') return result;
      project = result.project;
    } catch {
      // A rejected write may have committed. Read only the preallocated identity.
      try {
        const found = await readProjectSubsetDestination(destinationId, destinationIncarnation);
        if (!found) return { status: 'unconfirmed' };
        project = found; recovered = true;
      } catch { return { status: 'unconfirmed' }; }
    }
    recordCopiedOut(get().projects, request);
    let cached = true;
    try { set(state => ({ projects: upsertProject(state.projects, project) })); }
    catch { cached = false; }
    askToKeepProjectsAfterSave();
    return { status: 'created', id: project.id, name: project.name.slice(0, 256), count: project.documents.length, cached, recovered };
  },

  appendProjectCollection: async (request) => {
    const incarnation = request.destination.incarnation;
    const insertedIds = request.members.map(member => member.destinationId);
    const cacheOwner = (() => {
      const prior = get().projects.find(project => project.id === request.destination.id);
      return prior ? new WeakRef(prior) : null;
    })();
    let result: import('@/lib/library/organization-lazy/projectCollectionAppendActions').ProjectCollectionAppendResult;
    try { result = await appendProjectCollectionWithTileIntegrity(request); }
    catch { return { status: 'unconfirmed' }; }
    if (result.status !== 'added') return result;
    const project = result.project;
    recordCopiedOut(get().projects, request);
    let cached = true;
    try {
      set(state => {
        const current = state.projects.find(candidate => candidate.id === project.id);
        // Recovery can await native handle identity; a newer cache owner must keep its fields.
        if (cacheOwner ? !current || current !== cacheOwner.deref() : current !== undefined) {
          cached = false; return {};
        }
        return { projects: upsertProject(state.projects, project) };
      });
    }
    catch { cached = false; }
    askToKeepProjectsAfterSave();
    return { status: 'added', id: project.id, incarnation, createdAt: project.createdAt,
      name: project.name.slice(0, 256), count: insertedIds.length, insertedIds, cached, recovered: result.recovered };
  },

  deleteProject: async (id, expectedIncarnation) => {
    const deletedAt = Date.now();
    // Shown inside the write: leaving the deleted project's page drops the order, and this step belongs to the list after it.
    await recordedWrite(id, async step => {
      const result = await deleteWithPreviewRoom(() => mutateProject(id, project => project.deletedAt !== undefined ? null : ({ ...project, deletedAt }), step, expectedIncarnation));
      if (result.status !== 'changed') {
        // Nothing was deleted here, but the row this read is the durable one: another tab
        // may already have trashed or destroyed the project this cache still shows as live.
        if (result.status === 'missing') projectDeletionRevision += 1;
        set(state => ({ projects: applyProjectMutation(state.projects, id, result, true) }));
        return result;
      }
      projectDeletionRevision += 1;
      void import('@/lib/library/projectPhotoPrepStore').then(({ deleteProjectPrep }) => deleteProjectPrep(id, result.project.createdAt)).catch(() => undefined);
      set(state => ({
        projects: applyProjectMutation(state.projects, id, result, true),
        cullRequest: state.cullRequest?.projectId === id ? null : state.cullRequest,
        hubProjectId: state.hubProjectId === id ? null : state.hubProjectId,
        projectAutomationProjectId: state.projectAutomationProjectId === id ? null : state.projectAutomationProjectId,
      }));
      return result;
    }, ownStep('deletedAt', null, deletedAt));
  },

  setProjectEditingSession: async (id, session) => {
    const result = await mutateProject(id, project => ({ ...project, editingSession: session }), 'not-the-person', undefined, false);
    set(state => ({ projects: applyProjectMutation(state.projects, id, result, true) }));
  },

  restoreDeletedProject: async id => {
    let before = null as number | null;
    const { result } = await recordedWrite(id, step => mutateProject(id, project => {
      if (project.deletedAt === undefined) return null;
      before = project.deletedAt;
      const next = { ...project };
      delete next.deletedAt;
      return next;
    }, step), written => ownStep('deletedAt', before, null)(written));
    projectDeletionRevision += 1;
    set(state => ({ projects: applyProjectMutation(state.projects, id, result, true) }));
    return result;
  },

  archiveProject: async (id, archived) => {
    let before = null as number | null;
    const at = archived ? Date.now() : null;
    // Shown inside the write, as in `deleteProject`.
    const { result } = await recordedWrite(id, async step => {
      const result = await mutateProject(id, project => {
        if (project.deletedAt !== undefined || (archived ? project.archivedAt !== undefined : project.archivedAt === undefined)) return null;
        before = project.archivedAt ?? null;
        const next = { ...project };
        if (at !== null) next.archivedAt = at;
        else delete next.archivedAt;
        return next;
      }, step);
      projectDeletionRevision += 1;
      const changed = result.status === 'changed';
      // A no-op Unarchive of a live project keeps it open; a project gone or in Recently deleted never stays open.
      const clearOpen = result.status !== 'no-op' || archived || result.project.deletedAt !== undefined;
      set(state => ({ projects: applyProjectMutation(state.projects, id, result, true),
        hubProjectId: clearOpen && state.hubProjectId === id ? null : state.hubProjectId,
        ...(changed && archived ? {
          cullRequest: state.cullRequest?.projectId === id ? null : state.cullRequest,
          projectAutomationProjectId: state.projectAutomationProjectId === id ? null : state.projectAutomationProjectId,
        } : {}) }));
      return result;
    }, written => ownStep('archivedAt', before, at)(written));
    return result;
  },

  permanentlyDeleteProject: async (id, expectedDeletedAt) => {
    // Storage answers "nothing to delete" for a project it cannot fully read; the person hears why instead.
    if (get().projects.some(project => project.id === id && project.unreadablePhotos)) throw new ProjectFromNewerVersionError();
    let pending: { operationId: string; projectId: string } | null = null;
    let deleted: LibraryProject | null = null;
    try {
      deleted = await deleteWithPreviewRoom(() => deleteProjectWithTileIntegrity(id, Date.now(), undefined, true, expectedDeletedAt));
    } catch (error) {
      // Only this typed post-commit outcome proves the project is already gone.
      // Ordinary persistence failures retain the project and reject to its dialog.
      if (!(error instanceof ProjectDeletionCleanupPendingError)) throw error;
      pending = { operationId: error.operationId, projectId: error.project.id };
      deleted = error.project;
    }
    if (deleted === null) return;
    // Photos taken out of it by Undo are in no project's list; another window's Redo for them then says it is too late.
    await loadProjectDocuments().then(({ releaseTakenOutPhotos }) => releaseTakenOutPhotos()).catch(() => undefined);
    // Only here, the person's own permanent delete: never at the soft delete, which can be restored.
    removeProjectDeviceLeftovers(deleted);
    clearProjectChanges(id);
    recordNewest(stepWithoutUndo(deleted, 'deleted-for-good'));
    const cleanup = pending;
    projectDeletionRevision += 1;
    set((state) => ({
      projects: state.projects.filter((project) => project.id !== id),
      pendingProjectCleanup: cleanup
        ? [...state.pendingProjectCleanup.filter((entry) => entry.operationId !== cleanup.operationId), cleanup]
        : state.pendingProjectCleanup,
      cullRequest: state.cullRequest?.projectId === id ? null : state.cullRequest,
      hubProjectId: state.hubProjectId === id ? null : state.hubProjectId,
      projectAutomationProjectId: state.projectAutomationProjectId === id
        ? null
        : state.projectAutomationProjectId,
    }));
  },

  retryProjectCleanup: async () => {
    const current = get();
    if (current.projectCleanupStatus === 'retrying' || current.pendingProjectCleanup.length === 0) return;
    const operationIds = current.pendingProjectCleanup.map((entry) => entry.operationId);
    set({ projectCleanupStatus: 'retrying' });
    try {
      const result = await retryPendingProjectSeriesCleanupV1(operationIds);
      const pendingProjectCleanup = await loadPendingProjectSeriesCleanupV1();
      set((state) => ({
        // Preserve cleanup created by a different deletion while this read was pending.
        pendingProjectCleanup: [...new Map([
          ...pendingProjectCleanup,
          ...state.pendingProjectCleanup.filter((entry) => !operationIds.includes(entry.operationId)),
        ].map((entry) => [entry.operationId, entry])).values()],
        projectCleanupStatus: result.failures.length > 0 ? 'error' : 'idle',
      }));
    } catch {
      // Keep the inspected journal projection visible when storage cannot be read.
      set({ projectCleanupStatus: 'error' });
    }
  },

  addDocumentToProject: async (projectId, ref, whose) => {
    const now = Date.now();
    const { result } = await recordedWrite(projectId, step => appendProjectDocument(projectId, ref, now, whose ?? step), whose ? () => null : addedStep([ref]));
    set((state) => ({ projects: applyProjectMutation(state.projects, projectId, result, true) }));
    // Resolving would tell the caller a photo was added that was not: the
    // project is gone, or in Recently deleted.
    if (result.status !== 'changed') throw new LibraryProjectMissingError();
    askToKeepProjectsAfterSave();
  },

  addDocumentsToProject: async (projectId, refs) => {
    if (refs.length === 0) return;
    const { result } = await recordedWrite(projectId, step => appendProjectDocuments(projectId, refs, Date.now(), step), addedStep(refs));
    set((state) => ({ projects: applyProjectMutation(state.projects, projectId, result, true) }));
    if (result.status !== 'changed') throw new LibraryProjectMissingError();
    askToKeepProjectsAfterSave();
  },

  removeDocumentFromProject: async (projectId, documentId, guard, ownCopy = false) => {
    const now = Date.now();
    const result = await removeProjectDocumentWithTileIntegrity(projectId, documentId, now, now, guard);
    set((state) => ({ projects: applyProjectMutation(state.projects, projectId, result, true) }));
    if (result.status === 'changed' && !ownCopy) recordProjectRemoval(result.project, [documentId]);
    return result;
  },

  removeDocumentsFromProject: async (projectId, documentIds, options) => {
    const uniqueIds = [...new Set(documentIds)];
    const chunkSize = Math.max(1, Math.floor(options?.chunkSize ?? REMOVE_DOCUMENTS_CHUNK_SIZE));
    const removedIds: string[] = [];
    let latestProject: LibraryProject | null = get().projects.find((candidate) => candidate.id === projectId) ?? null;
    if (uniqueIds.length === 0) {
      return latestProject
        ? { status: 'no-op', project: latestProject, removedIds }
        : { status: 'missing', removedIds };
    }
    let stopped = false;
    let processed = 0;
    for (let offset = 0; offset < uniqueIds.length; offset += chunkSize) {
      if (options?.shouldStop?.()) {
        stopped = true;
        break;
      }
      const chunk = uniqueIds.slice(offset, offset + chunkSize);
      const now = Date.now();
      const result = await removeProjectDocumentsWithTileIntegrity(projectId, chunk, now, now, options?.guards);
      set((state) => ({ projects: applyProjectMutation(state.projects, projectId, result, true) }));
      processed += chunk.length;
      if (result.status === 'missing') {
        options?.onProgress?.(processed, uniqueIds.length);
        return { status: 'missing', removedIds };
      }
      latestProject = result.project;
      if (result.removedIds.length > 0) removedIds.push(...result.removedIds);
      recordProjectRemoval(result.project, result.removedIds);
      options?.onProgress?.(processed, uniqueIds.length);
    }
    if (!latestProject) {
      return { status: 'missing', removedIds, ...(stopped ? { stopped: true } : {}) };
    }
    return {
      status: removedIds.length > 0 ? 'changed' : 'no-op',
      project: latestProject,
      removedIds,
      ...(stopped ? { stopped: true } : {}),
    };
  },

  setDocumentRating: async (projectId, refId, rating) => {
    let before = null as number | null;
    const { result, change: receipt } = await recordedWrite(projectId, step => mutateProjectDocument(projectId, refId, Date.now(), (document) => {
      before = document.rating ?? null;
      const updated: LibraryDocumentRef = { ...document };
      if (rating === null) delete updated.rating;
      else updated.rating = rating;
      return updated;
    }, step), (written) => singleMarkReceipt(projectId, refId, written, 'rating', before, rating));
    set((state) => ({ projects: applyProjectMutation(state.projects, projectId, result, true, true) }));
    return { ...result, receipt };
  },

  setDocumentFlag: async (projectId, refId, flag) => {
    let before = null as 'pick' | 'reject' | null;
    const { result, change: receipt } = await recordedWrite(projectId, step => mutateProjectDocument(projectId, refId, Date.now(), (document) => {
      before = document.flag ?? null;
      const updated: LibraryDocumentRef = { ...document };
      if (flag === null) delete updated.flag;
      else updated.flag = flag;
      return updated;
    }, step), (written) => singleMarkReceipt(projectId, refId, written, 'flag', before, flag));
    set((state) => ({ projects: applyProjectMutation(state.projects, projectId, result, true, true) }));
    return { ...result, receipt };
  },

  setDocumentProductFamily: async (projectId, refId, productFamily) =>
    get().setDocumentsProductFamily(projectId, [{ refId, productFamily }]),

  setDocumentsProductFamily: async (projectId, updates) => {
    if (!Array.isArray(updates)) {
      throw new Error('Cannot store a malformed product family override.');
    }
    const snapshots = new Map<string, LibraryProductFamilyOverride | null>();
    for (const entry of updates) {
      if (!entry || typeof entry !== 'object') {
        throw new Error('Cannot store a malformed product family override.');
      }
      if (entry.productFamily !== null) {
        assertProductFamilyOverride(entry.productFamily);
      }
      if (typeof entry.refId !== 'string' || entry.refId.length === 0 || snapshots.has(entry.refId)) {
        throw new Error('Cannot store a malformed product family override.');
      }
      snapshots.set(
        entry.refId,
        entry.productFamily === null
          ? null
          : entry.productFamily.kind === 'loose'
            ? { kind: 'loose' }
            : { kind: 'family', id: entry.productFamily.id, label: entry.productFamily.label },
      );
    }
    const now = Date.now();
    let changes: ProjectChange['changes'] = [];
    const { result, change: receipt } = await recordedWrite(projectId, step => mutateProject(projectId, (project) => {
      const current = new Map(project.documents.map((document) => [document.id, document.productFamily ?? null]));
      if (snapshots.size === 0 || [...snapshots.keys()].some((id) => !current.has(id))) return null;
      changes = [...snapshots].map(([id, after]) => ({ id, before: current.get(id) ?? null, after }))
        .filter(({ before, after }) => !sameChangeValue(before, after));
      return {
        ...project,
        updatedAt: bumpedUpdatedAt(project, now),
        documents: project.documents.map((document) => {
          if (!snapshots.has(document.id)) {
            return document;
          }
          const snapshot = snapshots.get(document.id) ?? null;
          const updated: LibraryDocumentRef = { ...document };
          if (snapshot === null) {
            delete updated.productFamily;
          } else {
            updated.productFamily = snapshot;
          }
          return updated;
        }),
      };
    }, step), (written): ProjectChange | null => written.status === 'changed' && changes.length > 0
      ? { projectId, createdAt: written.project.createdAt, field: 'productFamily', changes } : null);
    set((state) => ({ projects: applyProjectMutation(state.projects, projectId, result, false) }));
    return { ...result, receipt };
  },

  setDocumentsMark: async (projectId, refIds, mark) => {
    let replaced = null as ReviewMarkReceipt | null;
    const { result, change: receipt } = await recordedWrite(projectId, step => mutateProject(projectId, (project) => {
      const marked = markedProject(project, refIds, mark, Date.now());
      replaced = marked?.receipt ?? null;
      return marked?.project ?? null;
    }, step), (written) => written.status === 'changed' ? replaced : null);
    set((state) => ({ projects: applyProjectMutation(state.projects, projectId, result, true, true) }));
    return { result, receipt };
  },

  undoProjectChange: async (change, whole) => {
    let outcome: ProjectChangeUndo = { status: 'gone', restored: 0, changedSince: 0, missing: 0 };
    if (change.field === 'added') {
      const added = await (await import('@/lib/library/addedPhotosUndo')).undoAddedPhotos(change);
      const { result } = added;
      if (result) set((state) => ({ projects: applyProjectMutation(state.projects, change.projectId, result, true) }));
      return added.outcome;
    }
    const result = await mutateProject(change.projectId, (project) => {
      const undone = undoneProject(project, change, Date.now(), whole);
      outcome = undone.outcome;
      return undone.project;
    }, 'not-the-person');
    if (change.field === 'archivedAt' || change.field === 'deletedAt') projectDeletionRevision += 1;
    set((state) => ({ projects: applyProjectMutation(state.projects, change.projectId, result, true, true) }));
    return outcome;
  },

  pushDocumentVersion: async (projectId, refId, next, options) => {
    const now = Date.now();
    const versionId = createId('library-doc-version');
    const { result } = await recordedWrite(projectId, () => pushProjectDocumentVersion(projectId, refId, next, versionId, now, options), cannotUndo('version', [refId]));
    set((state) => ({ projects: applyProjectMutation(state.projects, projectId, result, true) }));
    if (result.status === 'changed') askToKeepProjectsAfterSave();
    return result;
  },

  setDocumentVersionPinned: async (projectId, refId, versionId, pinned) => {
    const { result } = await recordedWrite(projectId, step => mutateProjectDocument(projectId, refId, Date.now(), (document) => {
      const target = document.versions?.find((version) => version.id === versionId);
      if (!document.versions || !target || Boolean(target.pinned) === pinned) return null;
      return {
        ...document,
        versions: document.versions.map((version) => {
          if (version.id !== versionId) return version;
          const updated = { ...version };
          if (pinned) updated.pinned = true;
          else delete updated.pinned;
          return updated;
        }),
      };
    }, step), cannotUndo('pin', [refId]));
    set((state) => ({ projects: applyProjectMutation(state.projects, projectId, result, true) }));
    return result;
  },

  pushDocumentVersionIfCapacity: async (projectId, refId, next, options) => {
    const now = Date.now();
    const versionId = createId('library-doc-version');
    const { result } = await recordedWrite(projectId, () => pushProjectDocumentVersionIfCapacityV1(projectId, refId, next, versionId, now, options), cannotUndo('version', [refId]));
    // A refusal changed nothing durable, so it must change nothing in the
    // cache either: reconciling a refusal against `applyProjectMutation`
    // would need a project object this result deliberately does not carry.
    if (result.status === 'changed') {
      set((state) => ({
        projects: applyProjectMutation(state.projects, projectId, result, true),
      }));
      askToKeepProjectsAfterSave();
    }
    return result;
  },

  pushDocumentVersionModeV1: async (projectId, refId, next, versionId, options) => {
    const now = Date.now();
    const result = await pushProjectDocumentVersionIfCapacityV1(projectId, refId, next, versionId, now, options);
    // Same rule as the method above: a refusal changed nothing durable, so it
    // must change nothing in the cache either.
    if (result.status === 'changed') {
      set((state) => ({ projects: applyProjectMutation(state.projects, projectId, result, true) }));
    }
    return result;
  },

  restoreDocumentVersion: async (projectId, refId, versionId, expected, assertMayRestore) => {
    const now = Date.now();
    const archivedHeadId = createId('library-doc-version');
    let restoredThumbnail: string | undefined;
    if (typeof document !== 'undefined') {
      const target = get().projects
        .find((project) => project.id === projectId)
        ?.documents.find((candidate) => candidate.id === refId)
        ?.versions?.find((version) => version.id === versionId);
      const tileDocumentId = expected?.expectedVersionTileDocumentId ?? target?.tileDocumentId;
      if (tileDocumentId) {
        try {
          const [{ loadProjectDocumentFittedComposite }, { pixelsToLibraryThumbnail }] = await Promise.all([
            loadProjectDocuments(),
            import('@/lib/library/thumbnailSizing'),
          ]);
          const fitted = await loadProjectDocumentFittedComposite(tileDocumentId, 192);
          const rendered = pixelsToLibraryThumbnail(fitted?.pixels ?? null);
          if (rendered !== null) {
            restoredThumbnail = rendered;
          }
        } catch {
          // Thumbnail regeneration is best-effort and never blocks restoring a version.
        }
      }
    }
    const { result } = await recordedWrite(projectId, () => expected
      ? restoreProjectDocumentVersion(projectId, refId, versionId, archivedHeadId, now, expected, assertMayRestore, restoredThumbnail)
      : restoreProjectDocumentVersion(projectId, refId, versionId, archivedHeadId, now, undefined, undefined, restoredThumbnail), cannotUndo('version-restored', [refId]));
    if (result.status !== 'conflict') {
      set((state) => ({ projects: applyProjectMutation(state.projects, projectId, result, true) }));
    }
    return result;
  },

  putRecentAsset: async (id, asset) => {
    const record: RecentAsset = { ...asset, id };
    await saveRecentAsset(record);
    set((state) => ({ recentAssets: { ...state.recentAssets, [id]: record } }));
  },

  getRecentAsset: (id) => get().recentAssets[id],

  setProjectNotes: async (projectId, notes) => {
    const now = Date.now();
    const boundedNotes = notes.slice(0, MAX_LIBRARY_PROJECT_NOTES_CHARS);
    let before = null as string | null;
    const { result } = await recordedWrite(projectId, step => mutateProject(projectId, (project) => {
      before = project.notes ?? null;
      return { ...project, notes: boundedNotes, updatedAt: bumpedUpdatedAt(project, now) };
    }, step), written => ownStep('notes', before, boundedNotes)(written));
    set((state) => ({ projects: applyProjectMutation(state.projects, projectId, result, true) }));
  },

  setProjectBrief: async (projectId, brief) => {
    const now = Date.now();
    const { result } = await recordedWrite(projectId, step => mutateProject(projectId, (project) => {
      const briefUpdatedAt = Math.max(
        now,
        (project.brief?.updatedAt ?? 0) + 1,
      );
      return {
        ...project,
        brief: {
          objective: brief.objective,
          keep: [...brief.keep],
          avoid: [...brief.avoid],
          successChecks: [...brief.successChecks],
          updatedAt: briefUpdatedAt,
        },
      };
    }, step), cannotUndo('brief'));
    set((state) => ({ projects: applyProjectMutation(state.projects, projectId, result, false) }));
  },

  restoreProjectRecord: async (projectId, record) => {
    const result = await mutateProject(projectId, (project) => ({ ...project, ...record }), 'not-the-person');
    if (result.status === 'missing') throw new Error('The project is no longer in the Library.');
    set((state) => ({ projects: applyProjectMutation(state.projects, projectId, result, false) }));
  },

  appendProjectBriefInstruction: async (projectId, list, text) => {
    const line = text.trim();
    if (!line || line.length > MAX_PROJECT_BRIEF_LINE_CHARS) return 'too-long';
    const now = Date.now();
    try {
      const { result } = await recordedWrite(projectId, step => mutateProject(projectId, (project) => {
        const brief = project.brief ?? {
          objective: '', keep: [], avoid: [], successChecks: [], updatedAt: 0,
        };
        const lines = brief[list];
        if (lines.includes(line)) return null;
        if (lines.length >= MAX_PROJECT_BRIEF_LINES) return null;
        return {
          ...project,
          brief: {
            ...brief,
            [list]: [...lines, line],
            updatedAt: Math.max(now, brief.updatedAt + 1),
          },
        };
      }, step), cannotUndo('brief'));
      set((state) => ({ projects: applyProjectMutation(state.projects, projectId, result, false) }));
      if (result.status === 'missing') return 'failed';
      if (result.status === 'changed') return 'saved';
      return result.project.brief?.[list].includes(line) ? 'unchanged' : 'full';
    } catch {
      return 'failed';
    }
  },

  clearProjectBrief: async (projectId) => {
    const { result } = await recordedWrite(projectId, step => mutateProject(projectId, (project) => {
      if (project.brief === undefined) return null;
      const next: LibraryProject = { ...project };
      delete next.brief;
      return next;
    }, step), cannotUndo('brief'));
    set((state) => ({ projects: applyProjectMutation(state.projects, projectId, result, false) }));
  },

  appendProjectDecision: async (projectId, decision) => {
    const now = Date.now();
    const id = createId('library-project-decision');
    const { result } = await recordedWrite(projectId, step => mutateProject(projectId, (project) => {
      const lastAt = project.decisions?.[project.decisions.length - 1]?.at ?? 0;
      const at = Math.max(now, lastAt + 1);
      const decisions: readonly LibraryProjectDecisionV1[] = [
        ...(project.decisions ?? []),
        { id, at, verdict: decision.verdict, note: decision.note.slice(0, MAX_PROJECT_DECISION_NOTE_CHARS) },
      ].slice(-MAX_LIBRARY_PROJECT_DECISIONS);
      return { ...project, decisions };
    }, step), cannotUndo('decision'));
    set((state) => ({ projects: applyProjectMutation(state.projects, projectId, result, false) }));
  },

  setProjectColor: async (projectId, colorTag) => {
    const now = Date.now();
    let before = null as ProjectColorTag | null;
    const { result } = await recordedWrite(projectId, step => mutateProject(projectId, (project) => {
      before = project.colorTag ?? null;
      const next: LibraryProject = { ...project, updatedAt: bumpedUpdatedAt(project, now) };
      if (colorTag === null) {
        delete next.colorTag;
      } else {
        next.colorTag = colorTag;
      }
      return next;
    }, step), written => ownStep('colorTag', before, colorTag)(written));
    set((state) => ({ projects: applyProjectMutation(state.projects, projectId, result, true) }));
  },

  touchProjectOpened: async (projectId, documentId) => {
    const now = Date.now();
    // Best-effort persist: an analytics write must never make opening a doc fail.
    try {
      const result = await mutateProject(projectId, (project) => ({
        ...project,
        lastOpenedAt: now,
        openCount: (project.openCount ?? 0) + 1,
        documents: project.documents.map((document) =>
          document.id === documentId
            ? { ...document, lastOpenedAt: now, openCount: (document.openCount ?? 0) + 1 }
            : document,
        ),
      }), 'not-the-person');
      // Mirror in place: no re-sort (updatedAt is unchanged, so list order must
      // not churn just because a document was opened).
      set((state) => ({ projects: applyProjectMutation(state.projects, projectId, result, false) }));
    } catch (error) {
      recordDiagnostic({
        kind: 'notification',
        message: 'Failed to persist project open-tracking analytics: ' + describeError(error),
      });
    }
  },

  updateProjectSyncMeta: async (projectId, sync) => {
    const result = await mutateProject(projectId, (project) => {
      const next: LibraryProject = { ...project };
      if (sync === undefined) {
        delete next.sync;
      } else {
        next.sync = sync;
      }
      return next;
    }, 'not-the-person');
    // No re-sort: updatedAt is unchanged, so preserve the list order in place.
    set((state) => ({ projects: applyProjectMutation(state.projects, projectId, result, false) }));
  },

  applyRemoteProjectMetadata: async (project) => {
    const saved = await replaceProjectWithTileIntegrity(project, 'project-replace');
    set((state) => ({ projects: upsertProject(state.projects, saved) }));
  },

  materializeRemotePendingDocument: async (projectId, documentId, saved, expectedIncarnation, onAttached) => {
    const result = await materializeRemotePendingProjectDocument(projectId, documentId, saved, expectedIncarnation);
    // Durable attachment transfers tile ownership before cache listeners can throw.
    if (result.status === 'changed') onAttached?.(saved.tileDocumentId);
    set((state) => ({ projects: applyProjectMutation(state.projects, projectId, result, false) }));
    return result;
  },

  // Moving to another section or into a project withdraws the lifecycle Undo offer, so a
  // later Cmd+Z there cannot reach back to a project archived or deleted on the list.
  setHubSection: (section) => {
    set({ hubSection: section, hubAdaptiveLandingPending: false });
  },

  selectHubProject: (id) => {
    set({ hubProjectId: id });
  },

  clearLifecycleUndo: () => {
    clearProjectChanges();
  },

  openProjectAutomation: (projectId) => {
    set({ projectAutomationProjectId: projectId });
  },

  closeProjectAutomation: () => {
    set({ projectAutomationProjectId: null });
  },

  openCull: (projectId, initialIndex, documentIds, rememberPosition, startPhotoId) => {
    set({
      cullRequest: { source: 'library', projectId, initialIndex, documentIds, ...(rememberPosition ? { rememberPosition } : {}), ...(startPhotoId ? { startPhotoId } : {}) },
      cullExitAction: null,
    });
  },

  openCullReview: (projectId, jobId, initialIndex) => {
    set({ cullRequest: { source: 'review', projectId, jobId, initialIndex }, cullExitAction: null });
  },

  closeCull: (exitAction) => {
    set({ cullRequest: null, cullExitAction: exitAction ?? null });
  },

  clearCullExitAction: () => {
    set({ cullExitAction: null });
  },

  setHubSearchHit: (refId) => {
    set({ hubSearchHitRefId: refId });
  },

  setRemoteProjects: (list) => {
    set({ remoteProjects: list });
  },

  setSyncBusy: (projectId, label) => {
    set((state) => {
      const nextBusy = { ...state.syncBusy };
      if (label === null) {
        delete nextBusy[projectId];
      } else {
        nextBusy[projectId] = label;
      }
      return { syncBusy: nextBusy };
    });
  },

  setSyncAuthorityProjection: (accountId, enabledProjectIds, disabledProjectIds = []) => {
    const byProjectId: Record<string, boolean> = {};
    for (const projectId of enabledProjectIds) byProjectId[projectId] = true;
    for (const projectId of disabledProjectIds) byProjectId[projectId] = false;
    set({
      syncAuthorityAccountId: accountId,
      syncAuthorityReady: true,
      syncAuthorityError: false,
      syncAuthorityByProjectId: byProjectId,
    });
  },

  beginSyncAuthorityProjection: (accountId) => {
    set({
      syncAuthorityAccountId: accountId,
      syncAuthorityReady: false,
      syncAuthorityError: false,
      syncAuthorityByProjectId: {},
    });
  },

  failSyncAuthorityProjection: (accountId) => {
    set((state) => state.syncAuthorityAccountId === accountId && !state.syncAuthorityReady
      ? { syncAuthorityError: true }
      : {});
  },

  setProjectSyncAuthority: (accountId, projectId, enabled) => {
    set((state) => {
      const byProjectId = state.syncAuthorityAccountId === accountId
        ? { ...state.syncAuthorityByProjectId }
        : {};
      if (enabled === undefined) delete byProjectId[projectId];
      else byProjectId[projectId] = enabled;
      return { syncAuthorityAccountId: accountId, syncAuthorityByProjectId: byProjectId };
    });
  },

  clearSyncAuthorityProjection: () => {
    set({
      syncAuthorityAccountId: null,
      syncAuthorityReady: true,
      syncAuthorityError: false,
      syncAuthorityByProjectId: {},
    });
  },

  applySyncProjectPostimage: (project, reorder = false) => {
    set((state) => ({
      projects: reorder ? upsertProject(state.projects, project) : (
        state.projects.some((candidate) => candidate.id === project.id)
          ? state.projects.map((candidate) => candidate.id === project.id ? project : candidate)
          : [...state.projects, project]
      ),
    }));
  },
}));

// One place for every way between a project's page, the list and the other sections: what was done before goes out of the
// order, so Cmd+Z only ever takes back what was done in this visit. Opening a photo in the editor does not leave its project.
useLibraryStore.subscribe((next, previous) => {
  if (next.hubProjectId !== previous.hubProjectId || next.hubSection !== previous.hubSection) clearProjectChanges();
});
