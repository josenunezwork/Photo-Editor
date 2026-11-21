export const ASK_PROJECT_SAVE_COPY = Object.freeze({
  save: 'Save to Project',
  saveToProject: (project: string) => `Save to “${project}”`,
  saveAndNext: 'Save & Next Photo',
  saveAndNextTooltip: 'Save this photo to the project and open the next photo',
  saving: 'Saving to project…',
  keptDirty: (project: string) => `Kept in this tab — save to update “${project}”.`,
  meaning: (project: string) => `Save this photo’s kept edits in “${project}”. Earlier versions and the original file stay available; drafts are not saved.`,
  editableRequired: 'This photo cannot be saved as an editable version within the available storage. Export a project file to keep its layers and effects.',
});
