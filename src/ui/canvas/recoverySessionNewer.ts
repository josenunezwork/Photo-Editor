import type { LibraryProject } from '@/lib/library/types';
import { isTiledRecoverySession, recoveryCheckpointNewerThanSave, type StoredSession } from '@/lib/platform/sessionRecovery';

import { resolveRecoveryProjectLink } from './recoveryProjectLink';

/** Per offered copy, read from the Library as it is now; filled by `resolveRecoveryCopiesNewerThanSave`. */
const linkedPhotoStillSaved = new WeakMap<StoredSession, boolean>();

function projectLinkOf(session: StoredSession): unknown {
  return isTiledRecoverySession(session) ? session.projectLink : undefined;
}

/**
 * Whether a recovery copy holds edits newer than the saved photo. A copy of a project photo says so
 * while that photo still exists (a copy only survives when it differs from the save, whichever session
 * saved it) and never once the project or photo is gone. An unlinked copy keeps its recorded save time.
 * A linked copy not yet resolved claims nothing.
 */
export function recoveryCopyNewerThanSave(session: StoredSession): boolean {
  if (projectLinkOf(session) === undefined) return recoveryCheckpointNewerThanSave(session);
  return linkedPhotoStillSaved.get(session) ?? false;
}

async function libraryProjectLoader(): Promise<(id: string) => Promise<LibraryProject | null>> {
  // The Library store loads lazily to stay out of the canvas chunk, as on restore.
  const { useLibraryStore } = await import('@/state/libraryStore');
  if (!useLibraryStore.getState().hydrated) await useLibraryStore.getState().hydrateLibrary();
  return async (id) => {
    const state = useLibraryStore.getState();
    return state.hydrated ? state.projects.find((project) => project.id === id) ?? null : null;
  };
}

/** Checks each linked copy's project photo against the Library. Never throws; an unreadable Library claims nothing. */
export async function resolveRecoveryCopiesNewerThanSave(
  sessions: readonly StoredSession[],
  loadProject?: (id: string) => Promise<LibraryProject | null>,
): Promise<void> {
  const linked = sessions.filter((session) => projectLinkOf(session) !== undefined);
  if (linked.length === 0) return;
  let load = loadProject;
  if (!load) {
    try { load = await libraryProjectLoader(); } catch { load = async () => null; }
  }
  const loader = load;
  await Promise.all(linked.map(async (session) => {
    let exists = false;
    try { exists = (await resolveRecoveryProjectLink(projectLinkOf(session), loader)) !== null; } catch { exists = false; }
    linkedPhotoStillSaved.set(session, exists);
  }));
}
