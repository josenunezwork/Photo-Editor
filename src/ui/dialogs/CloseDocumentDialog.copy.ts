/**
 * Save and Close is reserved for the exact writable file capability bound to
 * this tab, so every document that is not a `.gimpshop` opened through the File
 * System Access API — including all of Firefox and Safari — reaches this dialog
 * with no save action at all. The long sentence names the route the product
 * still has rather than leaving the refusal unexplained.
 */
export const CLOSE_DOCUMENT_DIALOG_COPY = {
  description: (title: string): string =>
    `Close “${title}”? Unsaved changes will be lost.`,
  descriptionWithoutSave: (title: string): string =>
    `Close “${title}”? Unsaved changes will be lost. This document has no file on this device to write back to, so Save and Close is unavailable — cancel and use Save Project As… to keep a project archive first.`,
  descriptionSwitchToSave: (title: string): string =>
    `Close “${title}”? Unsaved changes will be lost. Switch to this tab to recheck its opened file, then save and close it.`,
} as const;
