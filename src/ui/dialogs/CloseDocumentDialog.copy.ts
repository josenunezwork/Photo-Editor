/**
 * Save and Close is reserved for the exact writable file capability bound to
 * this tab, so every document that is not a `.gimpshop` opened through the File
 * System Access API — including all of Firefox and Safari — reaches this dialog
 * with no save action at all. Its explanation names the route the product still
 * has rather than leaving the refusal unexplained; it was one 31-word sentence
 * and is now two short ones with every fact kept: there is no file on this
 * device to write back to, so Save and Close is unavailable, and Save Project
 * As keeps a copy first.
 */
export const CLOSE_DOCUMENT_DIALOG_COPY = {
  description: (title: string): string =>
    `Close “${title}”? Unsaved changes will be lost.`,
  noFile: 'Save and Close is unavailable: no file on this device.',
  saveProjectAs: 'Cancel and use Save Project As… to keep a copy.',
  switchToSave: 'Switch to this tab to recheck its opened file, then save and close it.',
} as const;
