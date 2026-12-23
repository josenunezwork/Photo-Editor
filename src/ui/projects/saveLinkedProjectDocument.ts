import { matchesProjectPhotoHead } from '@/lib/library/projectPhotoHead';
import { reserveProjectName } from '@/lib/library/projectNames';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { saveStorageFullPolicy, type NotificationAction } from '@/lib/platform/notifications';
import { OPEN_PROJECTS_FOR_STORAGE, STORAGE_FULL_OPERATION, StorageFullError, storageFullErrorFor } from '@/lib/platform/storageFullCopy';
import { openProjectHub, openProjectsForStorage } from '@/lib/shell/projectHub';
import type { Document } from '@/model/Document';
import { loadProjectStrict } from '@/lib/library/libraryDb';
import { createId } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { readLinkedProjectSaveAttempt, readProjectCollectionSave, recordLinkedProjectSaveAttempt } from './projectCollectionSaveState';
import { detachedProjectPhotos, getProjectDocumentLink, linkedProjectPhoto, projectDocumentMatchesOpenHead, projectDocumentsAtOpen,
  projectPhotoConflictOrigin, tellOf8BitProjectSave, useProjectDocumentLinkStore, type ProjectDocumentLink } from './projectDocumentLinkState';
import { isProjectPhotoConflictMessage, projectLinkedFailureMessage, projectPhotoConflictMessage, PROJECT_LINKED_COPY as COPY } from './projectLinkedCopy';
import { claimProjectVersionWorkLease, releaseProjectVersionWorkLease } from './projectVersionWorkLease';

type SavePorts = Pick<CanvasActions, 'captureLibrarySnapshot' | 'snapshotComposite' | 'showToast'>;
type CurrentSavePorts = SavePorts & Pick<CanvasActions, 'saveProject'> & Partial<Pick<CanvasActions, 'readProjectSaveDestination'>>;
export type LinkedProjectSaveAction = (document: Document, link: ProjectDocumentLink) => Promise<boolean>;

/** Room can be made in Projects; until then a file keeps the work. Both open what File and Projects already offer. */
function storageFullAction(documentId: string, linked: boolean): NotificationAction {
  return {
    label: OPEN_PROJECTS_FOR_STORAGE,
    run: openProjectsForStorage,
    second: {
      label: linked ? COPY.saveCopy : COPY.saveProjectAs,
      run: () => {
        const document = useEditorStore.getState().document;
        if (document?.id === documentId) useProjectDocumentLinkStore.setState({ fileCopyRequest: document });
      },
    },
  };
}

export function canSaveCurrentDocumentInHub(): boolean {
  const document = useEditorStore.getState().document;
  return !!document && (getProjectDocumentLink(document.id) !== undefined || detachedProjectPhotos.has(document.id));
}

export async function saveCurrentDocument(actions: CurrentSavePorts, editorReady?: () => boolean): Promise<boolean> {
  const document = useEditorStore.getState().document;
  const link = document && getProjectDocumentLink(document.id);
  if (document && link && await saveLinkedProjectDocument(document, link, actions, editorReady)) return true;
  if (document && detachedProjectPhotos.has(document.id)) {
    if (useEditorStore.getState().document === document) useProjectDocumentLinkStore.setState({ fileCopyRequest: document });
    return false;
  }
  if (link) return false;
  const destination = actions.readProjectSaveDestination?.().kind;
  if (!document || destination === 'opened-file' || destination === 'correspondence-review') return actions.saveProject();
  return saveStandaloneProjectDocument(document, actions, editorReady);
}

async function saveStandaloneProjectDocument(document: Document, actions: SavePorts, editorReady: () => boolean = () => true): Promise<boolean> {
  const tabId = useDocumentTabsStore.getState().activeTabId;
  const epoch = useEditorStore.getState().documentReplacementEpoch;
  const current = () => {
    const state = useEditorStore.getState();
    const tabs = useDocumentTabsStore.getState();
    return state.document === document && state.documentReplacementEpoch === epoch && tabs.activeTabId === tabId
      && !state.hubOpen && !state.effectDraft && !state.opacityDraft && !tabs.transitioning && !tabs.automationLease
      && !tabs.automationIsolation && !getProjectDocumentLink(document.id) && editorReady();
  };
  if (useEditorStore.getState().hubOpen) {
    actions.showToast(COPY.firstSaveFromEditor, 'info');
    return false;
  }
  if (!current()) {
    actions.showToast(COPY.finishEditing, 'info');
    return false;
  }
  const lease = claimProjectVersionWorkLease();
  if (lease === null) {
    actions.showToast(COPY.saveBusy, 'info');
    return false;
  }
  const title = document.name.trim() || 'Untitled';
  const reservation = reserveProjectName(title, useLibraryStore.getState().projects.map(project => project.name));
  recordLinkedProjectSaveAttempt(document, { state: 'saving' });
  try {
    const [{ discardFreshProjectDocumentSnapshotV1 }, linkage, { captureFittingLibraryThumbnail }] = await Promise.all([
      import('@/lib/library/projectDocuments'),
      import('./projectDocumentLinkage'),
      import('@/lib/library/thumbnailSizing'),
    ]);
    if (!current()) throw new Error(COPY.firstSaveChanged);
    const request = { documentId: document.id, expectedDocument: document, expectedRevision: document.revision };
    const thumbnail = await captureFittingLibraryThumbnail(async () => (await actions.snapshotComposite({ maxEdge: 192, ...request }))?.dataUrl ?? null);
    if (!current()) throw new Error(COPY.firstSaveChanged);
    if (!thumbnail) throw new Error(COPY.pictureRefused);
    const saved = await actions.captureLibrarySnapshot('editable', { ...request, ownedFresh: true });
    let committed = false;
    let quota: StorageFullError | null = null;
    try {
      if (!current()) throw new Error(COPY.firstSaveChanged);
      const ref: LibraryDocumentRef = {
        id: createId('library-doc-ref'), title, width: document.width, height: document.height, layerCount: document.layers.length,
        thumbnail, source: { kind: 'snapshot', tileDocumentId: saved.tileDocumentId, fidelity: saved.fidelity },
        addedAt: Date.now(), revisionAtAdd: document.revision, storageBytes: saved.estimatedBytes,
      };
      // Keep the tab's identity stable across the Library write and the first
      // link so a retry on this tab cannot create a second project.
      const token = useEditorStore.getState().acquireDocumentTransition();
      try {
        if (!current()) throw new Error(COPY.firstSaveChanged);
        const project = await useLibraryStore.getState().createProject(reservation.name, [ref], reservation);
        committed = true;
        const photo = project.documents[0];
        linkage.rememberProjectDocumentLink(document.id, linkage.projectDocumentLink(project.id, photo, document.revision, project.createdAt), false);
        linkage.recordProjectDocumentCommit(document, project, photo);
        actions.showToast(COPY.savedToProjects(project.name), 'success', {
          label: COPY.viewProject,
          run: () => openProjectHub({ section: 'projects', projectId: project.id }),
        });
        tellOf8BitProjectSave(document, actions.showToast);
        return true;
      } finally {
        useEditorStore.getState().releaseDocumentTransition(token);
      }
    } catch (error) {
      quota = error instanceof StorageFullError
        ? error
        : storageFullErrorFor(error, STORAGE_FULL_OPERATION.savePhoto, saved.estimatedBytes);
      throw quota ?? error;
    } finally {
      if (!committed) await discardFreshProjectDocumentSnapshotV1(saved).catch((cleanupError: unknown) => {
        if (!quota) throw cleanupError;
      });
    }
  } catch (error) {
    const reason = projectLinkedFailureMessage(error, COPY.firstSaveFailed);
    if (error instanceof StorageFullError) actions.showToast(reason, 'error', storageFullAction(document.id, false), undefined, saveStorageFullPolicy(document.id));
    else actions.showToast(reason, 'error');
    return false;
  } finally {
    recordLinkedProjectSaveAttempt(document, null);
    reservation.release();
    releaseProjectVersionWorkLease(lease);
  }
}

/** A failed Library read does not establish that the photo was removed. */
export async function readLinkedProjectSaveTarget(document: Document, link: ProjectDocumentLink, current: () => boolean) {
  const project = await loadProjectStrict(link.projectId);
  const ref = linkedProjectPhoto(project, link);
  if (!current() || getProjectDocumentLink(document.id) !== link) return null;
  if (project && ref) return { project, ref };
  const { forgetProjectDocumentLink } = await import('./projectDocumentLinkage');
  if (!current() || getProjectDocumentLink(document.id) !== link) return null;
  const projectName = project?.createdAt === link.projectCreatedAt ? project?.name : link.projectName;
  detachedProjectPhotos.set(document.id, { ...link, projectName: projectName ?? COPY.project });
  forgetProjectDocumentLink(document.id);
  return null;
}

/** Capture the active tab and photo before yielding to the Library writer. */
export async function saveLinkedProjectDocument(
  document: Document, link: ProjectDocumentLink, actions: SavePorts,
  editorReady: () => boolean = () => true,
): Promise<boolean> {
  if (readLinkedProjectSaveAttempt(document)?.state === 'saving') return false;
  const tabId = useDocumentTabsStore.getState().activeTabId;
  const epoch = useEditorStore.getState().documentReplacementEpoch;
  const ownsDocument = () => {
    const state = useEditorStore.getState();
    const tabs = useDocumentTabsStore.getState();
    return state.document === document && state.documentReplacementEpoch === epoch
      && tabs.activeTabId === tabId && !tabs.transitioning && !tabs.automationLease && !tabs.automationIsolation;
  };
  const current = () => {
    const state = useEditorStore.getState();
    return ownsDocument() && getProjectDocumentLink(document.id) === link
      && !state.hubOpen && !state.effectDraft && !state.opacityDraft && editorReady();
  };
  const fail = (reason: string, storageFull = false): false => {
    recordLinkedProjectSaveAttempt(document, { state: 'failed', reason });
    if (storageFull) actions.showToast(reason, 'error', storageFullAction(document.id, true), undefined, saveStorageFullPolicy(document.id));
    else if (!isProjectPhotoConflictMessage(reason)) actions.showToast(reason, 'error');
    return false;
  };
  if (!ownsDocument() || getProjectDocumentLink(document.id) !== link) return fail(COPY.changed);
  const lease = claimProjectVersionWorkLease();
  if (lease === null) return fail(COPY.saveBusy);
  let checkingTarget = true;
  try {
    recordLinkedProjectSaveAttempt(document, { state: 'saving' });
    const target = await readLinkedProjectSaveTarget(document, link, ownsDocument);
    checkingTarget = false;
    if (!target || target.ref.source.kind === 'placeholder') {
      if (detachedProjectPhotos.has(document.id)) return false;
      return fail(COPY.changed);
    }
    const { project, ref } = target;
    if (useEditorStore.getState().hubOpen) {
      actions.showToast(COPY.saveFromEditor(project.name), 'info');
      return false;
    }
    if (!current()) return fail(COPY.finishEditing);
    const { refreshProjectPhotoCache, saveProjectEdit } = await import('./saveProjectEdit');
    if (!current()) return fail(COPY.changed);
    const saved = readProjectCollectionSave(document, [project]);
    const mayBeClean = projectDocumentsAtOpen.has(document) || !!saved;
    if (mayBeClean && link.head && !matchesProjectPhotoHead(ref, link.head)) {
      refreshProjectPhotoCache(project);
      return fail(projectPhotoConflictMessage(projectPhotoConflictOrigin(project, ref, document)));
    }
    if (projectDocumentMatchesOpenHead(document, project, ref) || saved?.refId === ref.id) {
      recordLinkedProjectSaveAttempt(document, null);
      actions.showToast(COPY.alreadySavedIn(project.name), 'info');
      return true;
    }
    const [{ assessProjectSnapshotCapacity }, { editableSnapshotDecision }] = await Promise.all([
      import('@/lib/library/projectDocuments'), import('./projectSnapshotModel'),
    ]);
    if (!current()) return fail(COPY.changed);
    const capacity = await assessProjectSnapshotCapacity(document, 'editable');
    const decision = editableSnapshotDecision(capacity);
    if (!current()) return fail(COPY.changed);
    if (decision.kind !== 'capture-editable') return fail(decision.message, capacity.decision === 'blocked');
    await saveProjectEdit(project.id, ref, document, actions, 'editable', { assertMaySave: current });
    recordLinkedProjectSaveAttempt(document, null);
    return true;
  } catch (error) {
    const reason = projectLinkedFailureMessage(error);
    // The removal may have won while the editor was capturing the new head.
    if (!checkingTarget && reason === COPY.changed && current()) {
      await readLinkedProjectSaveTarget(document, link, current).catch(() => null);
      if (detachedProjectPhotos.has(document.id)) return false;
    }
    return fail(reason, error instanceof StorageFullError);
  } finally {
    if (readLinkedProjectSaveAttempt(document)?.state === 'saving') recordLinkedProjectSaveAttempt(document, null);
    releaseProjectVersionWorkLease(lease);
  }
}
