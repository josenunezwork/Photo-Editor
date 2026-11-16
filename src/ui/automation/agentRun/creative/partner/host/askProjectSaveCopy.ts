export const ASK_PROJECT_SAVE_COPY = Object.freeze({
  save: 'Save Version to Project',
  saveCopy: 'Save Editable Copy to Project',
  copyMeaning: (project: string) => `Save this photo’s kept edits as a separate editable copy in “${project}”. Your linked original stays as it is.`,
  copyTitle: (title: string) => `${title} (edited)`,
  copySaved: 'Editable copy saved in the project. Your linked original is unchanged.',
  saving: 'Saving version…',
  meaning: (project: string) => `Save this photo’s kept edits in “${project}” to continue later. Drafts are not saved.`,
  saved: 'Editable version saved in the project. Earlier versions are retained.',
  failed: 'This version could not be saved. Your open photo is unchanged; try again.',
  changed: 'The photo or project changed while saving. Review it, then save again.',
  full: 'This photo’s version storage is full. Review its saved versions in the project before saving another.',
  editableRequired: 'This photo cannot be saved as an editable version within the available storage. Export a project file to keep its layers and effects.',
});
