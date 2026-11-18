import { errorMessage } from '@/lib/platform/errors';
import type { Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { readLinkedProjectSaveAttempt, recordLinkedProjectSaveAttempt } from './projectCollectionSaveState';
import { getProjectDocumentLink, type ProjectDocumentLink } from './projectDocumentLinkState';
import { isProjectPhotoConflictMessage, PROJECT_LINKED_COPY as COPY } from './projectLinkedCopy';
import { claimProjectVersionWorkLease, releaseProjectVersionWorkLease } from './projectVersionWorkLease';

type SavePorts = Pick<CanvasActions, 'captureLibrarySnapshot' | 'snapshotComposite' | 'showToast'>;
export type LinkedProjectSaveAction = (document: Document, link: ProjectDocumentLink) => Promise<boolean>;

export function saveCurrentDocument(actions: SavePorts & Pick<CanvasActions, 'saveProject'>, editorReady?: () => boolean): Promise<boolean> {
  const document = useEditorStore.getState().document;
  const link = document && getProjectDocumentLink(document.id);
  return document && link ? saveLinkedProjectDocument(document, link, actions, editorReady) : actions.saveProject();
}

/** Capture the active tab and photo before yielding to the Library writer. */
export async function saveLinkedProjectDocument(
  document: Document, link: ProjectDocumentLink, actions: SavePorts,
  editorReady: () => boolean = () => true,
): Promise<boolean> {
  if (readLinkedProjectSaveAttempt(document)?.state === 'saving') return false;
  const tabId = useDocumentTabsStore.getState().activeTabId;
  const epoch = useEditorStore.getState().documentReplacementEpoch;
  const current = () => {
    const state = useEditorStore.getState();
    const tabs = useDocumentTabsStore.getState();
    return state.document === document && state.documentReplacementEpoch === epoch
      && !state.hubOpen && !state.effectDraft && !state.opacityDraft
      && tabs.activeTabId === tabId && !tabs.transitioning && !tabs.automationLease
      && !tabs.automationIsolation && getProjectDocumentLink(document.id) === link && editorReady();
  };
  const fail = (reason: string): false => {
    recordLinkedProjectSaveAttempt(document, { state: 'failed', reason });
    if (!isProjectPhotoConflictMessage(reason)) actions.showToast(reason, 'error');
    return false;
  };
  if (!current()) return fail(COPY.finishEditing);
  const project = useLibraryStore.getState().projects.find(item => item.id === link.projectId && item.deletedAt === undefined);
  const ref = project?.documents.find(item => item.id === link.refId);
  if (!project || !ref || ref.source.kind === 'placeholder') return fail(COPY.changed);
  const lease = claimProjectVersionWorkLease();
  if (lease === null) return fail(COPY.saveBusy);
  try {
    recordLinkedProjectSaveAttempt(document, { state: 'saving' });
    const [{ saveProjectEdit }, { assessProjectSnapshotCapacity }, { editableSnapshotDecision }] = await Promise.all([
      import('./saveProjectEdit'), import('@/lib/library/projectDocuments'), import('./projectSnapshotModel'),
    ]);
    if (!current()) return fail(COPY.changed);
    const decision = editableSnapshotDecision(await assessProjectSnapshotCapacity(document, 'editable'));
    if (!current()) return fail(COPY.changed);
    if (decision.kind !== 'capture-editable') return fail(decision.message);
    await saveProjectEdit(project.id, ref, document, actions, 'editable', { assertMaySave: current });
    recordLinkedProjectSaveAttempt(document, null);
    return true;
  } catch (error) {
    return fail(errorMessage(error, COPY.failed));
  } finally {
    releaseProjectVersionWorkLease(lease);
  }
}
