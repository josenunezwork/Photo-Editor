import type { ProjectPhotoConflictOrigin } from '@/lib/library/projectPhotoHead';
import { StorageFullError } from '@/lib/platform/storageFullCopy';

export const PROJECT_LINKED_COPY = {
  alreadySaved: 'Already saved',
  alreadySavedIn: (name: string) => `Already saved in ${name}`,
  photoRemoved: (name: string) => `This photo is no longer in ${name}.`,
  saveFromEditor: (name: string) => `Return to the editor to save to ${name}.`,
  project: 'Project',
  saveMenu: 'Save',
  saveToProjects: 'Save to Projects',
  saveOpenedProjectFile: 'Save Project',
  saveProjectFile: 'Save Project File',
  viewProject: 'View Project',
  savedToProjects: (name: string) => `Saved “${name}” to Projects.`,
  savedIn8Bit: 'Projects keep 8 bits per channel, so this 16-bit photo was saved there in 8. Save Project As… keeps 16.',
  firstSaveFailed: 'Could not confirm the save. Your edits are still open. Check Projects before trying again.',
  firstSaveChanged: 'The photo changed before it could be saved to Projects. Try again.',
  firstSaveFromEditor: 'Return to the editor to save to Projects.',
  savedWithoutPicture: 'This device ran out of graphics memory, so the photo was saved without a preview picture. All its layers are saved. Save again later to add the picture.',
  layersUnreadable: 'The photo’s layers could not be read, so nothing was saved. Your edits are still open. Close other documents, then try again.',
  saveCopy: 'Save a Copy as File…',
  saveProjectAs: 'Save Project As…',
  saveTo: (name: string) => `Save to ${name}`,
  finishEditing: 'Finish the current editing action before saving to the project.',
  saveBusy: 'Another project save is in progress. Try again when it finishes.',
  edited: 'Edited', save: 'Save edit to project', saved: 'Edit saved to this photo in the project.',
  saveTitle: 'Save Edit to Project', editable: 'Editable version', rendered: 'Rendered version',
  renderedMeaning: 'A rendered version keeps the appearance in one layer. The original file stays available.',
  saveMeaning: 'Save a version of this photo. Existing versions and the original file stay available.',
  saving: 'Saving edit…', failed: 'The edit could not be saved. It remains in its editor tab. Try again.',
  unreadableProject: 'This edit was not saved. The project holds something this version of GIMPshop can’t read, and saving could lose it. Your edit is still open in this tab. To keep it, use File > Save a Copy as File… before you reload the page to update GIMPshop.',
  stalePhoto: 'This photo changed in another tab.',
  stalePhotoLocal: 'This photo changed in the project since you opened it.',
  conflictRecoveryUnavailable: 'Your edit is still in its editor tab.',
  /** Said beside Reload Latest and Save as New Version: a refused save loses nothing. */
  conflictEditsOpen: 'Your edits are still open in this tab. Nothing was saved over the other change.',
  reviewSaveConflict: 'Review Save Conflict',
  reloadLatest: 'Reload Latest', saveAsNewVersion: 'Save as New Version',
  reloadFailed: 'The latest photo could not be opened. Your editor tab is still available.',
  reloadMissing: 'The linked file is gone from its folder. Your editor tab is still available.',
  reloadNoAccess: 'GIMPshop no longer has access to the linked folder. Your editor tab is still available.',
  changed: 'The photo or project changed. Review it and try again.', full: 'This photo has no free version slots. Existing versions were kept.',
  exportTitle: 'Export edited versions or originals?', exportEdited: 'Export Edited Versions', exportOriginals: 'Export Originals',
  exportReadDenied: 'Permission to read the linked original was denied.',
  exportMeaning: 'Edited versions use the current editor appearance, including edits not yet saved to the project. Originals use the linked files where available.',
  cancel: 'Cancel', close: 'Close',
};

export function projectPhotoConflictMessage(origin: ProjectPhotoConflictOrigin): string {
  return origin === 'local' ? PROJECT_LINKED_COPY.stalePhotoLocal : PROJECT_LINKED_COPY.stalePhoto;
}

export function isProjectPhotoConflictMessage(message: string | null): boolean {
  return message === PROJECT_LINKED_COPY.stalePhoto || message === PROJECT_LINKED_COPY.stalePhotoLocal;
}

/** Matched by name, so that this copy never loads the Library database. */
export function isUnreadableProjectRefusal(error: unknown): boolean {
  return error instanceof Error && error.name === 'ProjectFromNewerVersionError';
}

/** Matched by name, so that this copy never loads the engine. */
function isPictureRefusal(error: unknown): error is Error {
  return error instanceof Error && error.name === 'AdjustmentAreaRefusedError';
}

export function projectLinkedFailureMessage(error: unknown, fallback = PROJECT_LINKED_COPY.failed): string {
  if (error instanceof StorageFullError) return error.message;
  if (isUnreadableProjectRefusal(error)) return PROJECT_LINKED_COPY.unreadableProject;
  if (isPictureRefusal(error)) return error.message;
  if (error instanceof Error && [
    PROJECT_LINKED_COPY.changed,
    PROJECT_LINKED_COPY.firstSaveChanged,
    PROJECT_LINKED_COPY.layersUnreadable,
    PROJECT_LINKED_COPY.full,
    PROJECT_LINKED_COPY.saveBusy,
    PROJECT_LINKED_COPY.finishEditing,
    PROJECT_LINKED_COPY.stalePhoto,
    PROJECT_LINKED_COPY.stalePhotoLocal,
  ].some(message => message === error.message)) {
    return error.message;
  }
  return fallback;
}
