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
  saveProject,
  saveRecentAsset,
} from '@/lib/library/libraryDb';
import { deleteProjectDocumentSnapshot } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef, LibraryProject, RecentAsset } from '@/lib/library/types';

interface LibraryState {
  /** True once {@link hydrateLibrary} has populated the cache from IndexedDB. */
  hydrated: boolean;
  /** Durable projects, newest-updated first (mirrors `loadProjects`). */
  projects: LibraryProject[];
  /** Recent-asset side-table records keyed by their deterministic id. */
  recentAssets: Record<string, RecentAsset>;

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
}));
