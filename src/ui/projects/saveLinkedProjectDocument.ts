import { matchesProjectPhotoHead } from '@/lib/library/projectPhotoHead';
import { errorMessage } from '@/lib/platform/errors';
import type { Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { readLinkedProjectSaveAttempt, readProjectCollectionSave, recordLinkedProjectSaveAttempt } from './projectCollectionSaveState';
import { detachedProjectPhotos, getProjectDocumentLink, linkedProjectPhoto, projectDocumentMatchesOpenHead, projectDocumentsAtOpen,
  projectPhotoConflictOrigin, useProjectDocumentLinkStore, type ProjectDocumentLink } from './projectDocumentLinkState';
import { isProjectPhotoConflictMessage, projectPhotoConflictMessage, PROJECT_LINKED_COPY as COPY } from './projectLinkedCopy';
import { claimProjectVersionWorkLease, releaseProjectVersionWorkLease } from './projectVersionWorkLease';

type SavePorts = Pick<CanvasActions, 'captureLibrarySnapshot' | 'snapshotComposite' | 'showToast'>;
export type LinkedProjectSaveAction = (document: Document, link: ProjectDocumentLink) => Promise<boolean>;

export function canSaveCurrentDocumentInHub(): boolean {
  const document = useEditorStore.getState().document;
  return !!document && (getProjectDocumentLink(document.id) !== undefined || detachedProjectPhotos.has(document.id));
}

export async function saveCurrentDocument(actions: SavePorts & Pick<CanvasActions, 'saveProject'>, editorReady?: () => boolean): Promise<boolean> {
  const document = useEditorStore.getState().document;
  const link = document && getProjectDocumentLink(document.id);
  if (document && link && await saveLinkedProjectDocument(document, link, actions, editorReady)) return true;
  if (document && detachedProjectPhotos.has(document.id)) {
    if (useEditorStore.getState().document === document) useProjectDocumentLinkStore.setState({ fileCopyRequest: document });
    return false;
  }
  return link ? false : actions.saveProject();
}

/** A failed Library read does not establish that the photo was removed. */
export async function readLinkedProjectSaveTarget(document: Document, link: ProjectDocumentLink, current: () => boolean) {
  const { loadProjectStrict } = await import('@/lib/library/libraryDb');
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
  const fail = (reason: string): false => {
    recordLinkedProjectSaveAttempt(document, { state: 'failed', reason });
    if (!isProjectPhotoConflictMessage(reason)) actions.showToast(reason, 'error');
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
    const decision = editableSnapshotDecision(await assessProjectSnapshotCapacity(document, 'editable'));
    if (!current()) return fail(COPY.changed);
    if (decision.kind !== 'capture-editable') return fail(decision.message);
    await saveProjectEdit(project.id, ref, document, actions, 'editable', { assertMaySave: current });
    recordLinkedProjectSaveAttempt(document, null);
    return true;
  } catch (error) {
    const reason = errorMessage(error, COPY.failed);
    // The removal may have won while the editor was capturing the new head.
    if (!checkingTarget && reason === COPY.changed && current()) {
      await readLinkedProjectSaveTarget(document, link, current).catch(() => null);
      if (detachedProjectPhotos.has(document.id)) return false;
    }
    return fail(reason);
  } finally {
    if (readLinkedProjectSaveAttempt(document)?.state === 'saving') recordLinkedProjectSaveAttempt(document, null);
    releaseProjectVersionWorkLease(lease);
  }
}
