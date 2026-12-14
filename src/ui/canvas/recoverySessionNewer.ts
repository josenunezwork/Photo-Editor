import { matchesProjectPhotoHead } from '@/lib/library/projectPhotoHead';
import type { LibraryProject } from '@/lib/library/types';
import { isTiledRecoverySession, recoveryCheckpointNewerThanSave, type StoredSession } from '@/lib/platform/sessionRecovery';
import { linkedProjectPhoto } from '@/ui/projects/projectDocumentLinkState';

import { resolveRecoveryProjectLink } from './recoveryProjectLink';

type ProjectLoader = (id: string) => Promise<LibraryProject | null>;

/** Per offered copy, read from the Library as it is now; filled by `resolveRecoveryCopiesNewerThanSave`. */
const linkedPhotoStillSaved = new WeakMap<StoredSession, boolean>();

function projectLinkOf(session: StoredSession): unknown {
  return isTiledRecoverySession(session) ? session.projectLink : undefined;
}

/**
 * Whether a recovery copy holds edits newer than the saved photo. A copy of a project photo says so
 * while that photo still exists and is still the version the copy was based on (its recorded head;
 * a copy only survives when it differs from the save, whichever session saved it). It says nothing
 * once the project or photo is gone, once the saved photo moved ahead (saved again later, replaced),
 * or when the copy recorded no base version. An unlinked copy keeps its recorded save time.
 * A linked copy not yet resolved claims nothing.
 */
export function recoveryCopyNewerThanSave(session: StoredSession): boolean {
  if (projectLinkOf(session) === undefined) return recoveryCheckpointNewerThanSave(session);
  return linkedPhotoStillSaved.get(session) ?? false;
}

/** Reads projects from the hydrated Library store, the cache Save reads; unhydrated reads as absent. */
function storeLoader(useLibraryStore: typeof import('@/state/libraryStore').useLibraryStore): ProjectLoader {
  return async (id) => {
    const state = useLibraryStore.getState();
    return state.hydrated ? state.projects.find((project) => project.id === id) ?? null : null;
  };
}

async function libraryProjectLoader(isCurrent?: () => boolean): Promise<ProjectLoader> {
  // The Library store loads lazily to stay out of the canvas chunk, as on restore.
  const { useLibraryStore } = await import('@/state/libraryStore');
  // A request that is no longer current never hydrates; hydration itself re-checks before publishing.
  if (isCurrent && !isCurrent()) return async () => null;
  if (!useLibraryStore.getState().hydrated) await useLibraryStore.getState().hydrateLibrary(isCurrent);
  return storeLoader(useLibraryStore);
}

async function copyNewerThanPhoto(session: StoredSession, loadProject: ProjectLoader): Promise<boolean> {
  try {
    let project = null as LibraryProject | null;
    const loader: ProjectLoader = async (id) => (project = await loadProject(id));
    const link = await resolveRecoveryProjectLink(projectLinkOf(session), loader);
    // The copy is newer only than the photo version it was based on; a photo that moved ahead is newer itself.
    return !!link?.head && matchesProjectPhotoHead(linkedProjectPhoto(project, link), link.head);
  } catch {
    return false;
  }
}

async function resolveLinked(linked: readonly StoredSession[], loader: ProjectLoader): Promise<Map<StoredSession, boolean>> {
  const values = await Promise.all(linked.map(async (session) => [session, await copyNewerThanPhoto(session, loader)] as const));
  return new Map(values);
}

/**
 * Checks each linked copy's project photo against the Library. Never throws; an unreadable Library
 * claims nothing. `isCurrent` fences the Library hydration to a live request.
 */
export async function resolveRecoveryCopiesNewerThanSave(
  sessions: readonly StoredSession[],
  loadProject?: ProjectLoader,
  isCurrent?: () => boolean,
): Promise<void> {
  const linked = sessions.filter((session) => projectLinkOf(session) !== undefined);
  if (linked.length === 0) return;
  let load = loadProject;
  if (!load) {
    try { load = await libraryProjectLoader(isCurrent); } catch { load = async () => null; }
  }
  for (const [session, newer] of await resolveLinked(linked, load)) linkedPhotoStillSaved.set(session, newer);
}

/**
 * Follows the Library while a notice shows these copies: when its projects change, re-checks each
 * linked copy and calls `onChange` if any line changed. Never hydrates. Returns the stop function.
 */
export function watchRecoveryCopiesNewerThanSave(sessions: readonly StoredSession[], onChange: () => void): () => void {
  const linked = sessions.filter((session) => projectLinkOf(session) !== undefined);
  if (linked.length === 0) return () => {};
  let stopped = false;
  let generation = 0;
  let unsubscribe = () => {};
  void import('@/state/libraryStore').then(({ useLibraryStore }) => {
    if (stopped) return;
    const loader = storeLoader(useLibraryStore);
    unsubscribe = useLibraryStore.subscribe((state, previous) => {
      if (state.projects === previous.projects && state.hydrated === previous.hydrated) return;
      const mine = ++generation;
      void resolveLinked(linked, loader).then((values) => {
        if (stopped || mine !== generation) return;
        let changed = false;
        for (const [session, newer] of values) {
          if ((linkedPhotoStillSaved.get(session) ?? false) !== newer) changed = true;
          linkedPhotoStillSaved.set(session, newer);
        }
        if (changed) onChange();
      });
    });
  }, () => {});
  return () => { stopped = true; unsubscribe(); };
}
