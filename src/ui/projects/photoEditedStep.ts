import { stepWithoutUndo, type ProjectChange } from '@/lib/library/projectChangeUndo';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import type { useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';
import { useLibraryStore } from '@/state/libraryStore';
import { newestProjectChange, recordNewest, retireProjectChange } from '@/state/projectUndoStack';
import { getProjectDocumentLink, useProjectDocumentLinkStore } from './projectDocumentLinkState';

type EditorState = ReturnType<typeof useEditorStore.getState>;

/** Per open photo: the step its edits made in its project's order, and the History step they began after. */
const edited = new Map<string, { readonly step: ProjectChange; readonly after: Command | undefined }>();

/**
 * An edit to an open photo is the last thing done in its project while that project's page waits behind the editor.
 * Its own History takes it back, so the project's order holds a step that says so. It goes once the photo is undone to
 * where the edits began.
 */
export function followPhotoEdits(state: EditorState, previous: EditorState): void {
  const id = state.document?.id;
  if (id === undefined || id !== previous.document?.id || state.history === previous.history) return;
  const now = state.history.undoStack.at(-1), before = previous.history.undoStack.at(-1);
  if (now === before) return;
  const { transitioning, automationIsolation, automationLease } = useDocumentTabsStore.getState();
  if (transitioning || automationIsolation || automationLease) return;
  const link = getProjectDocumentLink(id);
  const library = useLibraryStore.getState();
  const project = link && library.hubProjectId === link.projectId ? library.projects.find(item => item.id === link.projectId) : undefined;
  if (!link || !project) return;
  const own = edited.get(id);
  if (own && own.after === now) {
    edited.delete(id);
    retireProjectChange(own.step);
    return;
  }
  if (state.history.undoStack.length < previous.history.undoStack.length) return;
  // The step a photo gets while it follows its project belongs to what the person just did there, which has its own Undo.
  if (useProjectDocumentLinkStore.getState().followingId === id) return;
  if (own && newestProjectChange(project.id, project.createdAt) === own.step) return;
  edited.set(id, { step: recordNewest(stepWithoutUndo(project, 'edited', [link.refId])), after: before });
}
