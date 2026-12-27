/** Opens what a line of recent work stands for, from the hub or from Open Recent. Loaded on the first click, so the project opening code stays out of start-up. */
import { isLibraryThumbnailReference } from '@/lib/library/documentThumbnailStore';
import { holdLibraryThumbnailUrl, peekLibraryThumbnailUrl } from '@/lib/library/libraryThumbnailUrls';
import { readLinkedFileToOpen } from '@/lib/library/linkedFileToOpen';
import { isAnyLinkedSource, linkedSourceName, type AnyLinkedSource } from '@/lib/library/linkedSource';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { beginOpening } from '@/lib/platform/openingWait';
import { clearHubOpenTransitionFrame, setHubOpenTransitionFrame } from '@/lib/shell/hubOpenTransition';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { openLinkedProjectPhoto } from '@/ui/canvas/openLinkedProjectPhoto';
import { openProjectPhotoTab } from '@/ui/projects/openProjectPhotoTab';
import { openProjectPhotoWithGuard } from '@/ui/projects/openProjectPhotoGuard';
import { PROJECT_DETAIL_COPY } from '@/ui/projects/projectDetailCopy';
import { projectDocumentLink, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { PROJECT_OPEN_SESSION_COPY } from '@/ui/projects/projectOpenSessionCopy';

import type { RecentPhotoWork } from '@/ui/dialogs/recent/recentWork';
import type { RecentWorkActions as OpenActions } from '@/ui/dialogs/recent/recentWorkHubParts';

let opening = false;
/** One open at a time: a second click while a large photo is read would open it twice. */
async function alone(work: () => Promise<void>): Promise<void> {
  if (opening) return;
  opening = true;
  try { await work(); } finally { opening = false; }
}

/** The project photo with every edit: its open tab when it has one, else the saved photo, linked so Save goes back to it. */
export const openRecentPhoto = (work: Pick<RecentPhotoWork, 'project' | 'ref'>, actions: OpenActions) => alone(async () => {
  const { project, ref } = work;
  // Over an open photo the picture would be laid where that photo stands.
  const fromHub = useEditorStore.getState().hubOpen;
  const leaveHub = () => useEditorStore.getState().setHubOpen(false);
  const openTab = openProjectPhotoTab(project, ref.id, actions);
  if (openTab) {
    const result = await openTab.show();
    if (result.shown) leaveHub();
    else if (result.busy) actions.showToast(PROJECT_OPEN_SESSION_COPY.busy, 'refused');
    return;
  }
  if (!actions.canAddDocumentTab) {
    actions.showToast(PROJECT_DETAIL_COPY.openTabLimit, 'refused');
    return;
  }
  const stored = isLibraryThumbnailReference(ref.thumbnail) ? ref.thumbnail : null;
  const picture = stored ? peekLibraryThumbnailUrl(stored) : ref.thumbnail;
  // The frame outlives the card that loaded it.
  const release = stored && picture ? holdLibraryThumbnailUrl(stored) : null;
  if (picture && fromHub) setHubOpenTransitionFrame({ src: picture, width: 0, height: 0 });
  let opened = false;
  // A kept copy, or another file chosen in place of a lost one, opens on its own: Save must not put it back as this photo.
  let onItsOwn = false;
  const opening = beginOpening(ref.title);
  try {
    const result = await opening.race(openProjectPhotoWithGuard({
      project,
      ref,
      closeTab: actions.closeDocumentTab,
      openRef: async (current) => {
        if (opening.signal.aborted) return { opened: false };
        if (current.source.kind === 'snapshot') {
          const snapshot = await actions.openLibrarySnapshotInTab(current.source.tileDocumentId, current.title, { preserveHubOnOpen: true });
          if (snapshot.opened) opening.keep();
          return snapshot.opened ? { opened: true }
            : { opened: false, reason: snapshot.reason, failureReported: 'failureReported' in snapshot && snapshot.failureReported === true };
        }
        if (!isAnyLinkedSource(current.source)) return { opened: false, reason: PROJECT_DETAIL_COPY.openPixelsUnavailable };
        const result = await openLinkedProjectPhoto(current, current.source, actions, { preserveHubOnOpen: true, interactiveOpenFromHub: fromHub });
        onItsOwn = result.onItsOwn;
        if (result.opened) opening.keep();
        return result;
      },
      onConfirmedOpen: (confirmed, projectCreatedAt) => {
        if (onItsOwn) return;
        const live = useEditorStore.getState().document;
        if (live) rememberProjectDocumentLink(live.id, projectDocumentLink(project.id, confirmed, live.revision, projectCreatedAt));
      },
    }));
    opened = result.opened;
    if (result.opened) {
      if (!onItsOwn) void useLibraryStore.getState().touchProjectOpened(project.id, result.ref.id);
      leaveHub();
    } else if (result.reason && result.failureReported !== true) actions.showToast(result.reason, 'error');
  } catch {
    if (!opening.signal.aborted) actions.showToast(PROJECT_DETAIL_COPY.openDocumentFailed, 'error');
  } finally {
    opening.end();
    if (!opened) clearHubOpenTransitionFrame();
    release?.();
  }
});

/**
 * The untouched file in a tab of its own, never the tab holding the edits. It is not recorded as recent: looking at the
 * original must not put it back on the list beside the work made from it.
 */
export const openRecentOriginal = (source: AnyLinkedSource, actions: OpenActions) => alone(async () => {
  try {
    const read = await readLinkedFileToOpen(source, linkedSourceName({ source }) ?? '');
    if (read.kind === 'file') await actions.openFileByMode(read.file, 'open', { recordRecent: false, checkOpenRasterAppearance: true }, read.handle);
  } catch {
    actions.showToast(PROJECT_DETAIL_COPY.openDocumentFailed, 'error');
  }
});

/** The saved project file: its tab when one shows it. */
export const openRecentSavedFile = (source: AnyLinkedSource, actions: OpenActions) => alone(async () => {
  try {
    const read = await readLinkedFileToOpen(source, linkedSourceName({ source }) ?? '');
    if (read.kind === 'file') await actions.openFileByMode(read.file, 'open', { goToOpenTab: true }, read.handle);
  } catch {
    actions.showToast(PROJECT_DETAIL_COPY.openDocumentFailed, 'error');
  }
});

export function originalSource(ref: LibraryDocumentRef): AnyLinkedSource | null {
  if (ref.originalHandle) return { kind: 'handle', handle: ref.originalHandle };
  return ref.originalFolder ? { kind: 'folder', ...ref.originalFolder } : null;
}
