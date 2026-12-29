/**
 * When a project puts another version of a photo in front (an Undo, a version brought back, another window), every open
 * copy of that photo follows. This is the one place that does it. The step a Keep left on top of the tab's History is
 * taken back; any other copy gets the project's version as one History step, through Revert to Saved.
 *
 * A copy with changes the project does not hold is never touched: the editor's notice says that the photo changed.
 */
import { linkedProjectPhoto, getProjectDocumentLink, projectPhotoIsStale, useProjectDocumentLinkStore } from './projectDocumentLinkState';
import { projectPhotoHead } from '@/lib/library/projectPhotoHead';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { Document } from '@/model/Document';
import { DocumentIdentityWeakMap } from '@/model/selectionMask8';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { hasPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';
import { useLibraryStore } from '@/state/libraryStore';
import { peekPublishedCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { documentIsBeingWritten, documentShowsUnsaved, readProjectCollectionSaveReceipt } from './projectCollectionSaveState';
import { projectDocumentLink, recordProjectDocumentCommit, rememberProjectDocumentLink } from './projectDocumentLinkage';

/** The project version each Keep on an open photo stored, by the step it left in that tab's History. */
const keptVersions = new WeakMap<Command, string>();

export function rememberOpenPhotoKeep(command: Command | null, kept: LibraryDocumentRef): void {
  if (command && kept.source.kind === 'snapshot') keptVersions.set(command, kept.source.tileDocumentId);
}

interface BehindCopy {
  readonly tabId: string;
  readonly document: Document;
  readonly project: LibraryProject;
  readonly photo: LibraryDocumentRef;
}

/** A copy that could not follow to a version stops trying and keeps the notice, which offers Reload Latest. */
const tried = new DocumentIdentityWeakMap<{ readonly head: string; readonly times: number }>();
const MAX_TRIES = 3;
const headKey = (photo: LibraryDocumentRef) => JSON.stringify(projectPhotoHead(photo) ?? null);

function triesOf(document: Document, photo: LibraryDocumentRef): number {
  const before = tried.get(document);
  return before?.head === headKey(photo) ? before.times : 0;
}

function readTab(tabId: string) {
  const tabs = useDocumentTabsStore.getState();
  const editor = useEditorStore.getState();
  if (tabs.activeTabId === tabId) return { document: editor.document, dirty: editor.dirty, history: editor.history };
  const tab = tabs.tabs.find(item => item.id === tabId);
  return { document: tab?.session?.document ?? null, dirty: tab?.dirty ?? false, history: tab?.session?.history };
}

function behindCopy(tabId: string): BehindCopy | null {
  const { document } = readTab(tabId);
  const link = document && getProjectDocumentLink(document.id);
  const project = link && useLibraryStore.getState().projects.find(item => item.id === link.projectId);
  const photo = link && linkedProjectPhoto(project, link);
  return document && project && photo && projectPhotoIsStale(document, project, photo) && !documentIsBeingWritten(document.id)
    && triesOf(document, photo) < MAX_TRIES ? { tabId, document, project, photo } : null;
}

/** True unless the project still holds exactly this picture, or nothing was done to it since it was opened. */
export function openCopyHoldsUnsavedWork({ tabId, document, project, photo }: BehindCopy): boolean {
  const receipt = readProjectCollectionSaveReceipt(document, project.id, photo.id);
  if (receipt?.fidelity === 'editable' && !receipt.leftMaskOut
    && photo.versions?.some(version => version.tileDocumentId === receipt.tileDocumentId)) return false;
  const { dirty, history } = readTab(tabId);
  // Steps taken back are work too: a new step would drop them.
  return (history?.redoStack.length ?? 0) > 0
    || documentShowsUnsaved(dirty, document, useDocumentTabsStore.getState().savedDocumentByTabId.has(tabId), useLibraryStore.getState().projects);
}

function editorIsFree(): boolean {
  const tabs = useDocumentTabsStore.getState();
  const editor = useEditorStore.getState();
  return !tabs.transitioning && !tabs.busy && !tabs.automationIsolation && !tabs.automationLease
    && !hasPendingRasterCommit() && !editor.effectDraft && !editor.opacityDraft;
}

/** The Keep whose version the project no longer shows, while it is still the newest step of the tab. */
function keepOnTop({ tabId, document }: BehindCopy): Command | null {
  const command = readTab(tabId).history?.undoStack.at(-1);
  const kept = command && keptVersions.get(command);
  return kept && kept === getProjectDocumentLink(document.id)?.head?.tileDocumentId ? command : null;
}

const mayFollow = (copy: BehindCopy) => keepOnTop(copy) !== null || !openCopyHoldsUnsavedWork(copy);

async function follow(copy: BehindCopy, quiet: boolean): Promise<void> {
  if (!mayFollow(copy)) return;
  const keep = keepOnTop(copy);
  const actions = peekPublishedCanvasActions();
  if (!actions || !editorIsFree()) return;
  if (useDocumentTabsStore.getState().activeTabId !== copy.tabId) await actions.switchDocumentTab(copy.tabId);
  const current = behindCopy(copy.tabId);
  if (useDocumentTabsStore.getState().activeTabId !== copy.tabId || !current || !editorIsFree()) return;
  if (keep && keepOnTop(current) === keep) {
    const undo = useEditorStore.getState().undoExpectedCommand(keep, { refusePendingEdits: true });
    const settled = undo.code === 'hydrating' ? await undo.settled : undo;
    const { document } = useEditorStore.getState();
    if (settled.code === 'undone' && document?.id === current.document.id) {
      recordProjectDocumentCommit(document, current.project, current.photo, 'restore');
      const left = behindCopy(copy.tabId);
      if (!left || openCopyHoldsUnsavedWork(left)) return;
    }
  }
  const next = behindCopy(copy.tabId);
  if (!next || openCopyHoldsUnsavedWork(next)) return;
  tried.set(next.document, { head: headKey(next.photo), times: triesOf(next.document, next.photo) + 1 });
  await actions.revertToSaved?.({ projectId: next.project.id, photoId: next.photo.id, quiet,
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
  look();
}
