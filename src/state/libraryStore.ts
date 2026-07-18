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

import { createId } from '@/model/Layer';
import {
  deleteProject as deleteProjectRecord,
  loadProjects,
  loadRecentAssets,
  MAX_DOCUMENT_VERSIONS,
  MAX_LIBRARY_PROJECT_NOTES_CHARS,
  saveProject,
  saveRecentAsset,
} from '@/lib/library/libraryDb';
import { deleteProjectDocumentSnapshot } from '@/lib/library/projectDocuments';
import type {
  LibraryDocumentRef,
  LibraryDocumentVersion,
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
   * Ephemeral cull-overlay request: the project + filmstrip position the
   * immersive {@link import('@/ui/projects/CullMode').CullMode} lightbox opens on,
   * or `null` when the overlay is closed. Written by `openCull`/`closeCull`; read
   * by the propless overlay (which mounts as a full-bleed sibling of the hub inside
   * `#canvas-workspace`, matching `hubProjectId`'s convention). UI state, not data —
   * reset on reload.
   */
  cullRequest: { projectId: string; initialIndex: number } | null;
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

  /** Populates the cache from IndexedDB. Idempotent; safe to call on every boot. */
  hydrateLibrary: () => Promise<void>;
  /** Creates, persists, and caches a new empty project; returns the record. */
  createProject: (name: string) => Promise<LibraryProject>;
  /** Renames a project (bumps `updatedAt`) and persists it. No-op if missing. */
  renameProject: (id: string, name: string) => Promise<void>;
  /**
   * Duplicates a project: clones its name (+ " copy"), notes, color tag, and
   * every document ref (fresh ref ids, but the SAME sources — snapshot refs
   * share `tileDocumentId`, handle refs share the handle, so no pixels are
   * copied). Sync meta is deliberately NOT cloned — duplicates are Local-only
   * and must never double-consume the cloud project cap. Returns the new record,
   * or `null` if the source project is missing.
   */
  duplicateProject: (projectId: string) => Promise<LibraryProject | null>;
  /** Deletes a project, cascading snapshot-backed document deletions. */
  deleteProject: (id: string) => Promise<void>;
  /** Appends a document ref to a project (bumps `updatedAt`) and persists it. */
  addDocumentToProject: (projectId: string, ref: LibraryDocumentRef) => Promise<void>;
  /** Removes a document ref, cascading its snapshot deletion when snapshot-backed. */
  removeDocumentFromProject: (projectId: string, documentId: string) => Promise<void>;
  /**
   * Sets (or, with `null`, clears) a document ref's Lightroom star rating (an
   * integer 1–5), bumps `updatedAt`, and persists. No-op if the project or ref
   * is missing.
   */
  setDocumentRating: (projectId: string, refId: string, rating: number | null) => Promise<void>;
  /**
   * Sets (or, with `null`, clears) a document ref's cull flag (`pick`/`reject`),
   * bumps `updatedAt`, and persists. No-op if the project or ref is missing.
   */
  setDocumentFlag: (projectId: string, refId: string, flag: 'pick' | 'reject' | null) => Promise<void>;
  /**
   * Records a new saved version of a snapshot-backed document. The CALLER first
   * persists the new head snapshot via `saveProjectDocumentSnapshotDetailed`
   * (which surfaces `projectSnapshotBudgetError` on overflow — never swallow it)
   * and passes the resulting `{ tileDocumentId, estimatedBytes }`. This mutator
   * then archives the OUTGOING head into `versions[]`, repoints `source` to the
   * new snapshot, bumps `updatedAt`, and prunes beyond `MAX_DOCUMENT_VERSIONS`
   * (oldest `savedAt` first), cascading the evicted version tiles unless still
   * shared by a duplicate. No-op unless the ref exists with a `snapshot` source.
   */
  pushDocumentVersion: (
    projectId: string,
    refId: string,
    next: { tileDocumentId: string; estimatedBytes: number },
  ) => Promise<void>;
  /**
   * Restores an archived version to head. Non-destructive: the outgoing head is
   * archived into the slot the restored version vacated (a head↔version swap), so
   * no tiles are deleted. Bumps `updatedAt`. No-op unless the ref exists with a
   * `snapshot` source and `versionId` names one of its versions.
   */
  restoreDocumentVersion: (projectId: string, refId: string, versionId: string) => Promise<void>;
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

  /** Switches the active hub nav-rail section. */
  setHubSection: (section: 'projects' | 'recents' | 'start') => void;
  /**
   * Selects the Projects section's detail-view project (`null` returns to the
   * grid).
   */
  selectHubProject: (id: string | null) => void;
  /** Opens the immersive cull overlay on `projectId`, starting at `initialIndex`. */
  openCull: (projectId: string, initialIndex: number) => void;
  /** Closes the cull overlay (clears `cullRequest`). */
  closeCull: () => void;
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

/**
 * Collects every durable tile id referenced by any of the given refs — both the
 * live `snapshot` head AND each archived `versions[]` entry (version pixels live
 * in the same durable tile database). Used to build the "must survive" set for
 * the delete cascade so a duplicated project sharing a tile keeps its pixels.
 */
function collectSnapshotTileIds(documents: readonly LibraryDocumentRef[]): Set<string> {
  const ids = new Set<string>();
  for (const document of documents) {
    if (document.source.kind === 'snapshot') {
      ids.add(document.source.tileDocumentId);
    }
    for (const version of document.versions ?? []) {
      ids.add(version.tileDocumentId);
    }
  }
  return ids;
}

/**
 * Deletes each snapshot-backed document ref's durable tile snapshot — EXCEPT
 * where its `tileDocumentId` is still referenced by a retained ref elsewhere.
 * `duplicateProject` shares one tile across multiple refs (no pixel copy), so a
 * blind delete would orphan the survivors' pixels; `retainedTileIds` is the set
 * of tile ids that must survive, built by the caller from every project/ref that
 * is NOT being deleted (an in-memory scan — cheap at library scale).
 */
async function cascadeSnapshotDeletions(
  documents: readonly LibraryDocumentRef[],
  retainedTileIds: ReadonlySet<string>,
): Promise<void> {
  for (const document of documents) {
    if (document.source.kind === 'snapshot' && !retainedTileIds.has(document.source.tileDocumentId)) {
      await deleteProjectDocumentSnapshot(document.source.tileDocumentId);
    }
    // Version pixels are full tile copies in the same durable database; reclaim
    // them too, or they orphan in `gimpshop-library-tiles` forever.
    for (const version of document.versions ?? []) {
      if (!retainedTileIds.has(version.tileDocumentId)) {
        await deleteProjectDocumentSnapshot(version.tileDocumentId);
      }
    }
  }
}

export const useLibraryStore = create<LibraryState>((set, get) => ({
  hydrated: false,
  projects: [],
  recentAssets: {},
  hubSection: 'projects',
  hubProjectId: null,
  cullRequest: null,
  hubSearchHitRefId: null,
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

  duplicateProject: async (projectId) => {
    const existing = get().projects.find((project) => project.id === projectId);
    if (!existing) {
      return null;
    }
    const now = Date.now();
    const duplicate: LibraryProject = {
      id: createId('library-project'),
      name: `${existing.name} copy`,
      createdAt: now,
      updatedAt: now,
      // Fresh ref ids, SAME sources: snapshot refs share the immutable
      // tileDocumentId and handle refs share the handle — no pixel copy.
      documents: existing.documents.map((document) => ({
        ...document,
        id: createId('library-doc-ref'),
      })),
    };
    if (existing.notes !== undefined) {
      duplicate.notes = existing.notes;
    }
    if (existing.colorTag !== undefined) {
      duplicate.colorTag = existing.colorTag;
    }
    // `sync` is deliberately NOT copied: the duplicate is Local-only so it never
    // double-consumes the 100-project cloud cap.
    await saveProject(duplicate);
    set((state) => ({ projects: upsertProject(state.projects, duplicate) }));
    return duplicate;
  },

  deleteProject: async (id) => {
    const existing = get().projects.find((project) => project.id === id);
    if (existing) {
      // Retained: every ref in every OTHER project — a duplicated project may
      // share this one's tile ids, and those survivors must keep their pixels.
      const retained = collectSnapshotTileIds(
        get().projects
          .filter((project) => project.id !== id)
          .flatMap((project) => project.documents),
      );
      await cascadeSnapshotDeletions(existing.documents, retained);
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
    // Retained: every ref that survives this removal — sibling refs in this
    // project plus all refs in every other project (duplicates may share tiles).
    const retained = collectSnapshotTileIds(
      get().projects.flatMap((project) =>
        project.id === projectId
          ? project.documents.filter((document) => document.id !== documentId)
          : project.documents,
      ),
    );
    await cascadeSnapshotDeletions([removed], retained);
    const next: LibraryProject = {
      ...existing,
      updatedAt: Date.now(),
      documents: existing.documents.filter((document) => document.id !== documentId),
    };
    await saveProject(next);
    set((state) => ({ projects: upsertProject(state.projects, next) }));
  },

  setDocumentRating: async (projectId, refId, rating) => {
    const existing = get().projects.find((project) => project.id === projectId);
    if (!existing) {
      return;
    }
    if (!existing.documents.some((document) => document.id === refId)) {
      return;
    }
    const next: LibraryProject = {
      ...existing,
      updatedAt: Date.now(),
      documents: existing.documents.map((document) => {
        if (document.id !== refId) {
          return document;
        }
        const updated: LibraryDocumentRef = { ...document };
        if (rating === null) {
          delete updated.rating;
        } else {
          updated.rating = rating;
        }
        return updated;
      }),
    };
    await saveProject(next);
    set((state) => ({ projects: upsertProject(state.projects, next) }));
  },

  setDocumentFlag: async (projectId, refId, flag) => {
    const existing = get().projects.find((project) => project.id === projectId);
    if (!existing) {
      return;
    }
    if (!existing.documents.some((document) => document.id === refId)) {
      return;
    }
    const next: LibraryProject = {
      ...existing,
      updatedAt: Date.now(),
      documents: existing.documents.map((document) => {
        if (document.id !== refId) {
          return document;
        }
        const updated: LibraryDocumentRef = { ...document };
        if (flag === null) {
          delete updated.flag;
        } else {
          updated.flag = flag;
        }
        return updated;
      }),
    };
    await saveProject(next);
    set((state) => ({ projects: upsertProject(state.projects, next) }));
  },

  pushDocumentVersion: async (projectId, refId, next) => {
    const existing = get().projects.find((project) => project.id === projectId);
    if (!existing) {
      return;
    }
    const ref = existing.documents.find((document) => document.id === refId);
    // Only a snapshot-backed head can be archived — versions need a tile id.
    if (!ref || ref.source.kind !== 'snapshot') {
      return;
    }

    const now = Date.now();
    const archivedHead: LibraryDocumentVersion = {
      id: createId('library-doc-version'),
      tileDocumentId: ref.source.tileDocumentId,
      savedAt: now,
      estimatedBytes: ref.storageBytes ?? 0,
      revisionAtSave: ref.revisionAtAdd ?? 0,
    };

    // Keep only the newest MAX_DOCUMENT_VERSIONS by savedAt (oldest evicted
    // first, ties broken on id for determinism — mirrors `saveRecentAsset`).
    const combined = [...(ref.versions ?? []), archivedHead].sort(
      (a, b) => (a.savedAt - b.savedAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
    const evicted = combined.slice(0, Math.max(0, combined.length - MAX_DOCUMENT_VERSIONS));
    const retainedVersions = combined.slice(evicted.length);

    const updatedRef: LibraryDocumentRef = {
      ...ref,
      source: { kind: 'snapshot', tileDocumentId: next.tileDocumentId },
      storageBytes: next.estimatedBytes,
      versions: retainedVersions,
    };
    const nextProject: LibraryProject = {
      ...existing,
      updatedAt: now,
      documents: existing.documents.map((document) => (document.id === refId ? updatedRef : document)),
    };
    await saveProject(nextProject);
    set((state) => ({ projects: upsertProject(state.projects, nextProject) }));

    // Reclaim the evicted version tiles — but never one still referenced by a
    // surviving ref/version anywhere (a duplicated project may share it). The
    // retained set is scanned AFTER the write, so it reflects the pruned state.
    if (evicted.length > 0) {
      const retained = collectSnapshotTileIds(get().projects.flatMap((project) => project.documents));
      for (const version of evicted) {
        if (!retained.has(version.tileDocumentId)) {
          await deleteProjectDocumentSnapshot(version.tileDocumentId);
        }
      }
    }
  },

  restoreDocumentVersion: async (projectId, refId, versionId) => {
    const existing = get().projects.find((project) => project.id === projectId);
    if (!existing) {
      return;
    }
    const ref = existing.documents.find((document) => document.id === refId);
    if (!ref || ref.source.kind !== 'snapshot') {
      return;
    }
    const versions = ref.versions ?? [];
    const target = versions.find((version) => version.id === versionId);
    if (!target) {
      return;
    }

    const now = Date.now();
    // The outgoing head takes the restored version's slot, so the swap is
    // reversible and no tiles are deleted (restore is non-destructive).
    const archivedHead: LibraryDocumentVersion = {
      id: createId('library-doc-version'),
      tileDocumentId: ref.source.tileDocumentId,
      savedAt: now,
      estimatedBytes: ref.storageBytes ?? 0,
      revisionAtSave: ref.revisionAtAdd ?? 0,
    };
    const nextVersions = versions.map((version) => (version.id === versionId ? archivedHead : version));

    const updatedRef: LibraryDocumentRef = {
      ...ref,
      source: { kind: 'snapshot', tileDocumentId: target.tileDocumentId },
      storageBytes: target.estimatedBytes,
      revisionAtAdd: target.revisionAtSave,
      versions: nextVersions,
    };
    const nextProject: LibraryProject = {
      ...existing,
      updatedAt: now,
      documents: existing.documents.map((document) => (document.id === refId ? updatedRef : document)),
    };
    await saveProject(nextProject);
    set((state) => ({ projects: upsertProject(state.projects, nextProject) }));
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
    set({ hubSection: section });
  },

  selectHubProject: (id) => {
    set({ hubProjectId: id });
  },

  openCull: (projectId, initialIndex) => {
    set({ cullRequest: { projectId, initialIndex } });
  },

  closeCull: () => {
    set({ cullRequest: null });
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
}));
