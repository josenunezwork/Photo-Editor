import { APPLY_PROJECT_LOOK_LABEL, APPLY_PROJECT_LOOK_UNSAVED } from '@/ui/projects/projectMethodsRequest';

export const ASK_PROJECT_SAVE_COPY = Object.freeze({
  save: 'Save',
  saveToProject: (project: string) => `Save to “${project}”`,
  saveAndNext: 'Save & Next Photo',
  saveAndNextTooltip: 'Save this photo to the project and open the next photo',
  saving: 'Saving to project…',
  savingNext: 'Saving…',
  nextNotOpened: (title: string) => `Saved. The next photo, “${title}”, could not be opened.`,
  openNext: 'Open Next Photo',
  keptDirty: (project: string) => `Kept on this photo. Save it to “${project}” so the project shows it.`,
  meaning: (project: string) => `Save this photo’s kept edits in “${project}”. Earlier versions and the original file stay available; drafts are not saved.`,
  editableRequired: 'This photo cannot be saved as an editable version within the available storage. Export a project file to keep its layers and effects.',
  applyProjectLook: APPLY_PROJECT_LOOK_LABEL,
  saveBeforeApplyProjectLook: APPLY_PROJECT_LOOK_UNSAVED,
});
