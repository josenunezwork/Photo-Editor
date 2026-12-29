/**
 * When the person puts another version of a photo in front (Undo of a Keep, a version brought back, Back to Original),
 * every open copy of that photo follows. This is the one place that does it. The step a Keep left on top of the tab's
 * History is taken back; any other copy gets the project's version as one History step, through Revert to Saved.
 *
 * Call it only from that press. Nothing may watch the project and follow by itself: a version put in front by the
 * automation or by another window is nobody's action on the open photo, so the editor's notice offers Reload Latest.
 * A copy that holds anything of its own (`openPhotoOwnWork.ts`) is never touched either, and shows the same notice.
 */
import { linkedProjectPhoto, getProjectDocumentLink, projectPhotoIsStale, useProjectDocumentLinkStore } from './projectDocumentLinkState';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { peekPublishedCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { findOwnWork, keepOnTop, readTab, type OpenProjectPhoto } from './openPhotoOwnWork';
import { documentIsBeingWritten } from './projectCollectionSaveState';
import { projectDocumentLink, recordProjectDocumentCommit, rememberProjectDocumentLink } from './projectDocumentLinkage';

function behindCopy(tabId: string): OpenProjectPhoto | null {
  const { document } = readTab(tabId);
  const link = document && getProjectDocumentLink(document.id);
  const project = link && useLibraryStore.getState().projects.find(item => item.id === link.projectId);
  const photo = link && linkedProjectPhoto(project, link);
  return document && project && photo && projectPhotoIsStale(document, project, photo) && !documentIsBeingWritten(document.id)
    ? { tabId, document, project, photo } : null;
}

function editorIsFree(): boolean {
  const tabs = useDocumentTabsStore.getState();
  return !tabs.transitioning && !tabs.busy && !tabs.automationIsolation && !tabs.automationLease;
}

const mayFollow = (copy: OpenProjectPhoto) => findOwnWork(copy) === null;

async function follow(copy: OpenProjectPhoto): Promise<void> {
  const actions = peekPublishedCanvasActions();
  if (!actions || !editorIsFree() || !mayFollow(copy)) return;
  // The notice would ask the person to choose what they just chose.
  useProjectDocumentLinkStore.setState({ followingId: copy.document.id });
  if (useDocumentTabsStore.getState().activeTabId !== copy.tabId) await actions.switchDocumentTab(copy.tabId);
  const current = behindCopy(copy.tabId);
  // Asked again: only now does the canvas show this photo, with the crop box or path that waited for it.
  if (useDocumentTabsStore.getState().activeTabId !== copy.tabId || !current || !editorIsFree() || !mayFollow(current)) return;
  const keep = keepOnTop(current);
  if (keep) {
    const undo = useEditorStore.getState().undoExpectedCommand(keep, { refusePendingEdits: true });
    const settled = undo.code === 'hydrating' ? await undo.settled : undo;
    const { document } = useEditorStore.getState();
    if (settled.code === 'undone' && document?.id === current.document.id) recordProjectDocumentCommit(document, current.project, current.photo, 'restore');
  }
  const next = behindCopy(copy.tabId);
  if (!next || keepOnTop(next) || !mayFollow(next)) return;
  await actions.revertToSaved?.({ projectId: next.project.id, photoId: next.photo.id,
    holdsOwnWork: () => { const now = behindCopy(copy.tabId); return !now || !mayFollow(now); },
    link: (document, project, photo) => {
      rememberProjectDocumentLink(document.id, projectDocumentLink(project.id, photo, document.revision, project.createdAt), false);
    } });
}

let last: Promise<void> = Promise.resolve();

/**
 * Lets the open copies of the photos the person just undid or brought back follow, one after another, and shows the tab
 * that was on screen again. It never rejects.
 */
export function followProjectPhotos(projectId: string, photoIds: ReadonlySet<string>): Promise<void> {
  const run = async () => {
    const { activeTabId: home, tabs } = useDocumentTabsStore.getState();
    for (const { id } of tabs) {
      const copy = behindCopy(id);
      if (copy && copy.project.id === projectId && photoIds.has(copy.photo.id)) {
        await follow(copy).catch(() => undefined);
        useProjectDocumentLinkStore.setState({ followingId: null });
      }
    }
    if (home !== null && useDocumentTabsStore.getState().activeTabId !== home) {
      await peekPublishedCanvasActions()?.switchDocumentTab(home).catch(() => undefined);
    }
  };
  last = last.then(run, run);
  return last;
}
