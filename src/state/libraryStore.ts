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

import { openProjectHub } from '@/lib/projectHub';
import { createId } from '@/model/Layer';
import {
  deleteProject as deleteProjectRecord,
  loadProjects,
  loadRecentAssets,
  MAX_LIBRARY_PROJECT_NOTES_CHARS,
  saveProject,
  saveRecentAsset,
} from '@/lib/library/libraryDb';
import { deleteProjectDocumentSnapshot } from '@/lib/library/projectDocuments';
import type {
  LibraryDocumentRef,
  LibraryProject,
  LibraryProjectSyncMeta,
  ProjectColorTag,
  RecentAsset,
} from '@/lib/library/types';

/**
 * A remote (cloud-backed) project the sync engine surfaced but that has no local
 * mirror on this device — rendered as a grayed "In cloud" card in the Projects
 * browser with Download / Delete-from-cloud actions. Deliberately a flat,
 * metadata-only summary (no document sources, no tile ids): the transport engine
 * owns the heavy artifacts, the store only caches what the grid renders.
 */
export interface RemoteProjectSummary {
  id: string;
  name: string;
  notes: string;
  colorTag: ProjectColorTag | null;
  updatedAt: number;
  documentCount: number;
  thumbnail: string | null;
}

/**
 * The wave-2 decoupling seam. The Projects-browser UI calls these methods; the
 * hosted sync engine (lazy, inside the hosted chunk) implements and registers
 * one via {@link registerProjectSyncBackend}. Standalone builds never register a
 * backend, so every seam-driven store path no-ops (see `getProjectSyncBackend`).
 */
export interface ProjectSyncBackend {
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
  /** Deletes a project's cloud row + objects (local copy, if any, is untouched). */
  deleteRemoteProject(remoteId: string): Promise<void>;
}

/**
 * Module-level singleton holding the registered {@link ProjectSyncBackend}, or
 * `null` in standalone builds / before the hosted engine mounts. Kept outside the
 * zustand state on purpose: it is a non-serializable service handle, not view
 * state, and the store must construct before the hosted chunk lazy-loads.
 */
let projectSyncBackend: ProjectSyncBackend | null = null;

/** Registers (or, with `null`, clears) the process-wide project sync backend. */
export function registerProjectSyncBackend(backend: ProjectSyncBackend | null): void {
  projectSyncBackend = backend;
}

/** Returns the registered sync backend, or `null` when none is wired up. */
export function getProjectSyncBackend(): ProjectSyncBackend | null {
  return projectSyncBackend;
}

interface LibraryState {
  /** True once {@link hydrateLibrary} has populated the cache from IndexedDB. */
  hydrated: boolean;
  /** Durable projects, newest-updated first (mirrors `loadProjects`). */
  projects: LibraryProject[];
  /** Recent-asset side-table records keyed by their deterministic id. */
  recentAssets: Record<string, RecentAsset>;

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
   * @deprecated IMP8 — removed in the wave-2 library lane. Mirror of
   * `hubSection === 'projects' && hubProjectId !== undefined` open state, kept so
   * un-migrated consumers (CanvasView, MenuBar, HomeDashboard, ProjectPanel,
   * ProjectCard, ProjectDetail, ProjectsBrowser) still compile.
   */
  browserOpen: boolean;
  /**
   * @deprecated IMP8 — removed in the wave-2 library lane. Mirror of `hubProjectId`.
   */
  browserProjectId: string | null;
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

  /** Populates the cache from IndexedDB. Idempotent; safe to call on every boot. */
  hydrateLibrary: () => Promise<void>;
  /** Creates, persists, and caches a new empty project; returns the record. */
  createProject: (name: string) => Promise<LibraryProject>;
  /** Renames a project (bumps `updatedAt`) and persists it. No-op if missing. */
  renameProject: (id: string, name: string) => Promise<void>;
  /** Deletes a project, cascading snapshot-backed document deletions. */
  deleteProject: (id: string) => Promise<void>;
  /** Appends a document ref to a project (bumps `updatedAt`) and persists it. */
  addDocumentToProject: (projectId: string, ref: LibraryDocumentRef) => Promise<void>;
  /** Removes a document ref, cascading its snapshot deletion when snapshot-backed. */
  removeDocumentFromProject: (projectId: string, documentId: string) => Promise<void>;
  /** Persists and caches a recent-asset side-table record under `id`. */
  putRecentAsset: (id: string, asset: RecentAsset) => Promise<void>;
  /** Synchronous cache read for a recent asset by id. */
  getRecentAsset: (id: string) => RecentAsset | undefined;

  /**
   * Sets a project's free-form notes (trimmed to the char cap), bumps `updatedAt`,
   * persists, and re-sorts. No-op if the project is missing.
   */
  setProjectNotes: (projectId: string, notes: string) => Promise<void>;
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

  /** Switches the active hub nav-rail section (also mirrors the deprecated `browserOpen`). */
  setHubSection: (section: 'projects' | 'recents' | 'start') => void;
  /**
   * Selects the Projects section's detail-view project (`null` returns to the
   * grid). Also mirrors the deprecated `browserProjectId`.
   */
  selectHubProject: (id: string | null) => void;

  /**
   * @deprecated IMP8 — removed in the wave-2 library lane. Delegates to
   * {@link import('@/lib/projectHub').openProjectHub} with the Projects section.
   */
  openProjectsBrowser: (projectId?: string) => void;
  /** @deprecated IMP8 — removed in the wave-2 library lane. Clears the `browserOpen` mirror. */
  closeProjectsBrowser: () => void;
  /**
   * @deprecated IMP8 — removed in the wave-2 library lane. Delegates to
   * {@link selectHubProject}.
   */
  selectBrowserProject: (id: string | null) => void;

  /** Replaces the cached remote-only project summaries (from `refresh()`). */
  setRemoteProjects: (list: RemoteProjectSummary[]) => void;
  /** Sets (or, with `null`, clears) a project's ephemeral sync busy label. */
  setSyncBusy: (projectId: string, label: string | null) => void;
}

/** Newest-updated-first ordering, matching the `loadProjects` sort. */
function sortByUpdatedDesc(projects: LibraryProject[]): LibraryProject[] {
  return [...projects].sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Inserts or replaces a project by id, keeping the newest-updated-first order. */
function upsertProject(projects: LibraryProject[], next: LibraryProject): LibraryProject[] {
  const without = projects.filter((project) => project.id !== next.id);
  return sortByUpdatedDesc([...without, next]);
}

/** Deletes every snapshot-backed document ref's durable tile snapshot. */
async function cascadeSnapshotDeletions(documents: readonly LibraryDocumentRef[]): Promise<void> {
  for (const document of documents) {
    if (document.source.kind === 'snapshot') {
      await deleteProjectDocumentSnapshot(document.source.tileDocumentId);
    }
  }
}

export const useLibraryStore = create<LibraryState>((set, get) => ({
  hydrated: false,
  projects: [],
  recentAssets: {},
  hubSection: 'projects',
  hubProjectId: null,
  browserOpen: false,
  browserProjectId: null,
  remoteProjects: [],
  syncBusy: {},

  hydrateLibrary: async () => {
    const [projects, recentAssets] = await Promise.all([loadProjects(), loadRecentAssets()]);
    const byId: Record<string, RecentAsset> = {};
    for (const asset of recentAssets) {
      byId[asset.id] = asset;
    }
    set({ hydrated: true, projects: sortByUpdatedDesc(projects), recentAssets: byId });
  },

  createProject: async (name) => {
    const now = Date.now();
    const project: LibraryProject = {
      id: createId('library-project'),
      name,
      createdAt: now,
      updatedAt: now,
      documents: [],
    };
    await saveProject(project);
    set((state) => ({ projects: upsertProject(state.projects, project) }));
    return project;
  },

  renameProject: async (id, name) => {
    const existing = get().projects.find((project) => project.id === id);
    if (!existing) {
      return;
    }
    const next: LibraryProject = { ...existing, name, updatedAt: Date.now() };
    await saveProject(next);
    set((state) => ({ projects: upsertProject(state.projects, next) }));
  },

  deleteProject: async (id) => {
    const existing = get().projects.find((project) => project.id === id);
    if (existing) {
      await cascadeSnapshotDeletions(existing.documents);
    }
    await deleteProjectRecord(id);
    set((state) => ({ projects: state.projects.filter((project) => project.id !== id) }));
  },

  addDocumentToProject: async (projectId, ref) => {
    const existing = get().projects.find((project) => project.id === projectId);
    if (!existing) {
      return;
    }
    const next: LibraryProject = {
      ...existing,
      updatedAt: Date.now(),
      documents: [...existing.documents, ref],
    };
    await saveProject(next);
    set((state) => ({ projects: upsertProject(state.projects, next) }));
  },

  removeDocumentFromProject: async (projectId, documentId) => {
    const existing = get().projects.find((project) => project.id === projectId);
    if (!existing) {
      return;
    }
    const removed = existing.documents.find((document) => document.id === documentId);
    if (!removed) {
      return;
    }
    await cascadeSnapshotDeletions([removed]);
    const next: LibraryProject = {
      ...existing,
      updatedAt: Date.now(),
      documents: existing.documents.filter((document) => document.id !== documentId),
    };
    await saveProject(next);
    set((state) => ({ projects: upsertProject(state.projects, next) }));
  },

  putRecentAsset: async (id, asset) => {
    const record: RecentAsset = { ...asset, id };
    await saveRecentAsset(record);
    set((state) => ({ recentAssets: { ...state.recentAssets, [id]: record } }));
  },

  getRecentAsset: (id) => get().recentAssets[id],

  setProjectNotes: async (projectId, notes) => {
    const existing = get().projects.find((project) => project.id === projectId);
    if (!existing) {
      return;
    }
    const next: LibraryProject = {
      ...existing,
      notes: notes.slice(0, MAX_LIBRARY_PROJECT_NOTES_CHARS),
      updatedAt: Date.now(),
    };
    await saveProject(next);
    set((state) => ({ projects: upsertProject(state.projects, next) }));
  },

  setProjectColor: async (projectId, colorTag) => {
    const existing = get().projects.find((project) => project.id === projectId);
    if (!existing) {
      return;
    }
    const next: LibraryProject = { ...existing, updatedAt: Date.now() };
    if (colorTag === null) {
      delete next.colorTag;
    } else {
      next.colorTag = colorTag;
    }
    await saveProject(next);
    set((state) => ({ projects: upsertProject(state.projects, next) }));
  },

  touchProjectOpened: async (projectId, documentId) => {
    const existing = get().projects.find((project) => project.id === projectId);
    if (!existing) {
      return;
    }
    const now = Date.now();
    const next: LibraryProject = {
      ...existing,
      lastOpenedAt: now,
      openCount: (existing.openCount ?? 0) + 1,
      documents: existing.documents.map((document) =>
        document.id === documentId
          ? { ...document, lastOpenedAt: now, openCount: (document.openCount ?? 0) + 1 }
          : document,
      ),
    };
    // Mirror in place: no re-sort (updatedAt is unchanged, so list order must not
    // churn just because a document was opened).
    set((state) => ({
      projects: state.projects.map((project) => (project.id === projectId ? next : project)),
    }));
    // Best-effort persist: an analytics write must never make opening a doc fail.
    try {
      await saveProject(next);
    } catch (error) {
      console.warn('Failed to persist project open-tracking analytics.', error);
    }
  },

  updateProjectSyncMeta: async (projectId, sync) => {
    const existing = get().projects.find((project) => project.id === projectId);
    if (!existing) {
      return;
    }
    const next: LibraryProject = { ...existing };
    if (sync === undefined) {
      delete next.sync;
    } else {
      next.sync = sync;
    }
    await saveProject(next);
    // No re-sort: updatedAt is unchanged, so preserve the list order in place.
    set((state) => ({
      projects: state.projects.map((project) => (project.id === projectId ? next : project)),
    }));
  },

  applyRemoteProjectMetadata: async (project) => {
    await saveProject(project);
    set((state) => ({ projects: upsertProject(state.projects, project) }));
  },

  setHubSection: (section) => {
    // Mirror the deprecated `browserOpen` from the section: the Projects section
    // IS the old Projects browser, so "browser open" ≡ "Projects section active".
    set({ hubSection: section, browserOpen: section === 'projects' });
  },

  selectHubProject: (id) => {
    set({ hubProjectId: id, browserProjectId: id });
  },

  openProjectsBrowser: (projectId) => {
    openProjectHub({ section: 'projects', projectId: projectId ?? null });
  },

  closeProjectsBrowser: () => {
    set({ browserOpen: false });
  },

  selectBrowserProject: (id) => {
    get().selectHubProject(id);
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
}));
