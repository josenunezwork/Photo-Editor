/**
 * When a project puts another version of a photo in front (an Undo, a version brought back, another window), every open
 * copy of that photo follows. This is the one place that does it. The step a Keep left on top of the tab's History is
 * taken back; any other copy gets the project's version as one History step, through Revert to Saved.
 *
 * A copy that holds anything of its own (`openPhotoOwnWork.ts`) is never touched: the editor's notice says that the photo changed.
 */
import { linkedProjectPhoto, getProjectDocumentLink, projectPhotoIsStale, useProjectDocumentLinkStore } from './projectDocumentLinkState';
import { projectPhotoHead } from '@/lib/library/projectPhotoHead';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { subscribeCanvasDraftPresence } from '@/lib/shell/canvasDraftPresence';
import type { Document } from '@/model/Document';
import { DocumentIdentityWeakMap } from '@/model/selectionMask8';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { peekPublishedCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { findOwnWork, keepOnTop, readTab, type OpenProjectPhoto } from './openPhotoOwnWork';
import { documentIsBeingWritten } from './projectCollectionSaveState';
import { projectDocumentLink, recordProjectDocumentCommit, rememberProjectDocumentLink } from './projectDocumentLinkage';

/** A copy that could not follow to a version stops trying and keeps the notice, which offers Reload Latest. */
const tried = new DocumentIdentityWeakMap<{ readonly head: string; readonly times: number }>();
const MAX_TRIES = 3;
const headKey = (photo: LibraryDocumentRef) => JSON.stringify(projectPhotoHead(photo) ?? null);

function triesOf(document: Document, photo: LibraryDocumentRef): number {
  const before = tried.get(document);
  return before?.head === headKey(photo) ? before.times : 0;
}

function countTry({ document, photo }: OpenProjectPhoto): void {
  tried.set(document, { head: headKey(photo), times: triesOf(document, photo) + 1 });
}

function behindCopy(tabId: string, trying = false): OpenProjectPhoto | null {
  const { document } = readTab(tabId);
  const link = document && getProjectDocumentLink(document.id);
  const project = link && useLibraryStore.getState().projects.find(item => item.id === link.projectId);
  const photo = link && linkedProjectPhoto(project, link);
  return document && project && photo && projectPhotoIsStale(document, project, photo) && !documentIsBeingWritten(document.id)
    && (trying || triesOf(document, photo) < MAX_TRIES) ? { tabId, document, project, photo } : null;
}

function editorIsFree(): boolean {
  const tabs = useDocumentTabsStore.getState();
  return !tabs.transitioning && !tabs.busy && !tabs.automationIsolation && !tabs.automationLease;
}

const mayFollow = (copy: OpenProjectPhoto) => findOwnWork(copy) === null;

async function follow(copy: OpenProjectPhoto, quiet: boolean): Promise<void> {
  const actions = peekPublishedCanvasActions();
  if (!actions || !editorIsFree() || !mayFollow(copy)) return;
  if (useDocumentTabsStore.getState().activeTabId !== copy.tabId) await actions.switchDocumentTab(copy.tabId);
  const current = behindCopy(copy.tabId);
  // Asked again: only now does the canvas show this photo, with the crop box or path that waited for it.
  if (useDocumentTabsStore.getState().activeTabId !== copy.tabId || !current || !editorIsFree() || !mayFollow(current)) return;
  const keep = keepOnTop(current);
  if (keep) {
    countTry(current);
    const undo = useEditorStore.getState().undoExpectedCommand(keep, { refusePendingEdits: true });
    const settled = undo.code === 'hydrating' ? await undo.settled : undo;
    const { document } = useEditorStore.getState();
    if (settled.code === 'undone' && document?.id === current.document.id) recordProjectDocumentCommit(document, current.project, current.photo, 'restore');
  }
  const next = behindCopy(copy.tabId);
  if (!next || keepOnTop(next) || !mayFollow(next)) return;
  countTry(next);
  await actions.revertToSaved?.({ projectId: next.project.id, photoId: next.photo.id, quiet,
    holdsOwnWork: () => { const now = behindCopy(copy.tabId, true); return !now || !mayFollow(now); },
    link: (document, project, photo) => {
      rememberProjectDocumentLink(document.id, projectDocumentLink(project.id, photo, document.revision, project.createdAt), false);
    } });
}

let last: Promise<void> = Promise.resolve();

/**
 * Lets open copies follow, one after another; it never rejects. With `photoIds` (what the person just undid or brought
 * back) copies in other tabs follow at once and the tab on screen comes back. Without, only the photo on screen does.
 */
export function followProjectPhotos(projectId?: string, photoIds?: ReadonlySet<string>): Promise<void> {
  const run = async () => {
    const home = useDocumentTabsStore.getState().activeTabId;
    const wanted = photoIds
      ? useDocumentTabsStore.getState().tabs.map(tab => tab.id)
      : home !== null && !useEditorStore.getState().hubOpen ? [home] : [];
    for (const tabId of wanted) {
      const copy = behindCopy(tabId);
      if (copy && (!photoIds || copy.project.id === projectId && photoIds.has(copy.photo.id))) await follow(copy, photoIds !== undefined).catch(() => undefined);
    }
    if (photoIds && home !== null && useDocumentTabsStore.getState().activeTabId !== home) {
      await peekPublishedCanvasActions()?.switchDocumentTab(home).catch(() => undefined);
    }
  };
  last = last.then(run, run);
  return last;
}

/** Called once, with the first link: the photo on screen follows whatever moved its version, as soon as nothing else is under way. */
export function observeOpenPhotosFollowProject(): void {
  let queued = false;
  const look = () => {
    if (queued) return;
    const { activeTabId } = useDocumentTabsStore.getState();
    const copy = activeTabId === null || useEditorStore.getState().hubOpen ? null : behindCopy(activeTabId);
    if (!copy || !mayFollow(copy) || !editorIsFree() || !peekPublishedCanvasActions()) return;
    queued = true;
    useProjectDocumentLinkStore.setState({ followingId: copy.document.id });
    // The writer of this version still has its own record to make for the tab it saved from.
    setTimeout(() => {
      void followProjectPhotos().finally(() => {
        queued = false;
        useProjectDocumentLinkStore.setState({ followingId: null });
      });
    }, 0);
  };
  useLibraryStore.subscribe((state, before) => { if (state.projects !== before.projects) look(); });
  useDocumentTabsStore.subscribe(look);
  useEditorStore.subscribe((state, before) => { if (state.hubOpen !== before.hubOpen || state.document?.id !== before.document?.id) look(); });
  useProjectDocumentLinkStore.subscribe(look);
  subscribeCanvasDraftPresence(look);
  look();
}
