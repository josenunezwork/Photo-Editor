import { loadProjectStrict } from '@/lib/library/libraryDb';
import { matchesProjectPhotoHead, projectPhotoHead } from '@/lib/library/projectPhotoHead';
import { acquireOpeningProjectPhotoPresence } from '@/lib/library/projectPhotoOpenLock';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useLibraryStore } from '@/state/libraryStore';
import { PROJECT_DETAIL_COPY } from './projectDetailCopy';

export interface OpenProjectPhotoAttemptResult {
  readonly opened: boolean;
  readonly reason?: string;
  readonly failureReported?: boolean;
}

export interface OpenProjectPhotoGuardResult {
  readonly opened: boolean;
  readonly ref: LibraryDocumentRef;
  readonly projectCreatedAt: number;
  readonly reason?: string;
  readonly failureReported?: boolean;
}

function publishFreshProjectIfNewer(fresh: LibraryProject): void {
  useLibraryStore.setState(state => ({
    projects: state.projects.map(entry => (
      entry.id === fresh.id && entry.createdAt === fresh.createdAt && entry.updatedAt <= fresh.updatedAt
        ? fresh
        : entry
    )),
  }));
}

/**
 * Coordinates opening a project photo with cross-tab replacements:
 * 1. Announces presence BEFORE reading pixels so any later replacement is refused
 *    and any in-flight replacement finishes before we read.
 * 2. Refreshes the target head from IndexedDB before reading, so a replacement
 *    that won the write gate opens its current head instead of the old one.
 * 3. Confirms after reading that the opened head is still current; if a
 *    replacement still won (e.g. without Web Locks), closes the stale tab and
 *    reloads once, or refuses plainly with `PROJECT_DETAIL_COPY.openReplacedWhileOpening`.
 */
export async function openProjectPhotoWithGuard(options: {
  readonly project: LibraryProject;
  readonly ref: LibraryDocumentRef;
  readonly openRef: (activeRef: LibraryDocumentRef) => Promise<OpenProjectPhotoAttemptResult>;
  readonly closeTab?: (tabId: string) => Promise<void>;
  readonly onConfirmedOpen: (activeRef: LibraryDocumentRef, projectCreatedAt: number) => void;
}): Promise<OpenProjectPhotoGuardResult> {
  const { project, ref, openRef, closeTab, onConfirmedOpen } = options;
  const releaseOpening = await acquireOpeningProjectPhotoPresence(project.id, ref.id);
  try {
    let activeRef = ref;
    let sawPersistedProject = false;
    let activeProjectCreatedAt = project.createdAt;

    const loadCurrentRef = async (): Promise<{
      readonly foundProject: boolean;
      readonly valid: boolean;
      readonly ref: LibraryDocumentRef | null;
      readonly project: LibraryProject | null;
    }> => {
      const fresh = await loadProjectStrict(project.id).catch(() => null);
      if (!fresh) {
        return { foundProject: false, valid: !sawPersistedProject, ref: null, project: null };
      }
      sawPersistedProject = true;
      if (fresh.createdAt !== project.createdAt || fresh.deletedAt !== undefined) {
        return { foundProject: true, valid: false, ref: null, project: fresh };
      }
      const liveRef = fresh.documents.find(doc => doc.id === ref.id) ?? null;
      if (!liveRef || liveRef.source.kind === 'placeholder') {
        return { foundProject: true, valid: false, ref: null, project: fresh };
      }
      publishFreshProjectIfNewer(fresh);
      return { foundProject: true, valid: true, ref: liveRef, project: fresh };
    };

    const preCheck = await loadCurrentRef();
    if (!preCheck.valid) {
      return {
        opened: false,
        ref: activeRef,
        projectCreatedAt: activeProjectCreatedAt,
        reason: PROJECT_DETAIL_COPY.openReplacedWhileOpening,
      };
    }
    if (preCheck.ref && preCheck.project) {
      activeRef = preCheck.ref;
      activeProjectCreatedAt = preCheck.project.createdAt;
    }

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const activeHead = projectPhotoHead(activeRef);
      const priorTabIds = new Set(useDocumentTabsStore.getState().tabs.map(tab => tab.id));

      const openResult = await openRef(activeRef);
      if (!openResult.opened) {
        return {
          opened: false,
          ref: activeRef,
          projectCreatedAt: activeProjectCreatedAt,
          reason: openResult.reason,
          failureReported: openResult.failureReported,
        };
      }

      const postCheck = await loadCurrentRef();
      const headMatches = !postCheck.foundProject
        ? postCheck.valid
        : Boolean(postCheck.valid && postCheck.ref && activeHead && matchesProjectPhotoHead(postCheck.ref, activeHead));

      if (headMatches) {
        onConfirmedOpen(activeRef, postCheck.project?.createdAt ?? activeProjectCreatedAt);
        return {
          opened: true,
          ref: activeRef,
          projectCreatedAt: postCheck.project?.createdAt ?? activeProjectCreatedAt,
        };
      }

      // A replacement won the race while this photo was opening: close the stale
      // tab immediately so the editor never shows the old head as current.
      const openedTabId = useDocumentTabsStore.getState().activeTabId;
      if (openedTabId && !priorTabIds.has(openedTabId) && closeTab) {
        await closeTab(openedTabId).catch(() => undefined);
      }

      if (attempt === 0 && postCheck.valid && postCheck.ref && postCheck.project) {
        activeRef = postCheck.ref;
        activeProjectCreatedAt = postCheck.project.createdAt;
        continue;
      }

      return {
        opened: false,
        ref: activeRef,
        projectCreatedAt: activeProjectCreatedAt,
        reason: PROJECT_DETAIL_COPY.openReplacedWhileOpening,
      };
    }

    return {
      opened: false,
      ref: activeRef,
      projectCreatedAt: activeProjectCreatedAt,
      reason: PROJECT_DETAIL_COPY.openReplacedWhileOpening,
    };
  } finally {
    releaseOpening();
  }
}
