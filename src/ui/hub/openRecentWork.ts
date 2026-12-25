/** Opens what a line of recent work stands for, from the hub or from Open Recent. Loaded on the first click, so the project opening code stays out of start-up. */
import { isLibraryThumbnailReference } from '@/lib/library/documentThumbnailStore';
import { holdLibraryThumbnailUrl, peekLibraryThumbnailUrl } from '@/lib/library/libraryThumbnailUrls';
import { isAnyLinkedSource, linkedFileHandle, readLinkedFile, type AnyLinkedSource } from '@/lib/library/linkedSource';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { clearHubOpenTransitionFrame, setHubOpenTransitionFrame } from '@/lib/shell/hubOpenTransition';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { openProjectPhotoTab } from '@/ui/projects/openProjectPhotoTab';
import { openProjectPhotoWithGuard } from '@/ui/projects/openProjectPhotoGuard';
import { linkedReadFailureMessage, PROJECT_DETAIL_COPY } from '@/ui/projects/projectDetailCopy';
import { projectDocumentLink, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { PROJECT_OPEN_SESSION_COPY } from '@/ui/projects/projectOpenSessionCopy';

import type { RecentPhotoWork } from '@/ui/dialogs/recent/recentWork';

type OpenActions = Pick<CanvasActions, 'canAddDocumentTab' | 'closeDocumentTab' | 'openFileByMode' | 'openLibrarySnapshotInTab' | 'showToast' | 'switchDocumentTab'>;

let opening = false;
/** One open at a time: a second click while a large photo is read would open it twice. */
async function alone(work: () => Promise<void>): Promise<void> {
  if (opening) return;
  opening = true;
  try { await work(); } finally { opening = false; }
}

class LinkedReadFailure extends Error {
  constructor(readonly reason: unknown, readonly kind: AnyLinkedSource['kind']) { super('The linked file could not be read.'); }
}

async function readLinked(source: AnyLinkedSource): Promise<File> {
  const read = await readLinkedFile(source, { prompt: true });
  if (read.ok) return read.file;
  throw new LinkedReadFailure('error' in read ? read.error : new DOMException('', 'NotAllowedError'), source.kind);
}

function failureText(error: unknown): string {
  return (error instanceof LinkedReadFailure ? linkedReadFailureMessage(error.reason, error.kind) : null) ?? PROJECT_DETAIL_COPY.openDocumentFailed;
}

/** The project photo with every edit: its open tab when it has one, else the saved photo, linked so Save goes back to it. */
export const openRecentPhoto = (work: RecentPhotoWork, actions: OpenActions) => alone(async () => {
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
  try {
    const result = await openProjectPhotoWithGuard({
      project,
      ref,
      closeTab: actions.closeDocumentTab,
      openRef: async (current) => {
        if (current.source.kind === 'snapshot') {
          const snapshot = await actions.openLibrarySnapshotInTab(current.source.tileDocumentId, current.title, { preserveHubOnOpen: true });
          return snapshot.opened ? { opened: true }
            : { opened: false, reason: snapshot.reason, failureReported: 'failureReported' in snapshot && snapshot.failureReported === true };
        }
        if (!isAnyLinkedSource(current.source)) return { opened: false, reason: PROJECT_DETAIL_COPY.openPixelsUnavailable };
        const file = await readLinked(current.source);
        return actions.openFileByMode(file, 'open', { preserveHubOnOpen: true, interactiveOpenFromHub: fromHub }, linkedFileHandle(current.source));
      },
      onConfirmedOpen: (confirmed, projectCreatedAt) => {
        const live = useEditorStore.getState().document;
        if (live) rememberProjectDocumentLink(live.id, projectDocumentLink(project.id, confirmed, live.revision, projectCreatedAt));
      },
    });
    opened = result.opened;
    if (result.opened) {
      void useLibraryStore.getState().touchProjectOpened(project.id, result.ref.id);
      leaveHub();
    } else if (result.reason && result.failureReported !== true) actions.showToast(result.reason, 'error');
  } catch (error) {
    actions.showToast(failureText(error), 'error');
  } finally {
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
    await actions.openFileByMode(await readLinked(source), 'open', { recordRecent: false }, linkedFileHandle(source));
  } catch (error) {
    actions.showToast(failureText(error), 'error');
  }
});

/** The saved project file: its tab when one shows it. */
export const openRecentSavedFile = (source: AnyLinkedSource, actions: OpenActions) => alone(async () => {
  try {
    await actions.openFileByMode(await readLinked(source), 'open', { goToOpenTab: true }, linkedFileHandle(source));
  } catch (error) {
    actions.showToast(failureText(error), 'error');
  }
});

export function originalSource(ref: LibraryDocumentRef): AnyLinkedSource | null {
  if (ref.originalHandle) return { kind: 'handle', handle: ref.originalHandle };
  return ref.originalFolder ? { kind: 'folder', ...ref.originalFolder } : null;
}
