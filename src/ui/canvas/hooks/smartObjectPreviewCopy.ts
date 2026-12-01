/** Copy for editing a PSD Smart Object's retained raster preview. */
export const smartObjectPreviewCopy = {
  previewTitle: (name: string) => `${name} (preview)`,
  editingOriginal: 'You are editing the rendered preview. The original embedded source stays unchanged. Use Layer → Smart Object → Commit Contents to update the preview.',
  replacedOriginal: 'The rendered preview was replaced. The original embedded source stays unchanged.',
  commitMenu: 'Commit Contents…',
  commitTitle: 'Commit Smart Object Contents',
  commitBody: 'The parent receives a flattened image and the contents tab closes. To keep the separate layers and adjustments, cancel and save this tab as a GIMPshop project first.',
  commitConfirm: 'Flatten and Commit',
  changed: 'The contents tab changed. Open Commit Contents again.',
  conflictTitle: 'Smart Object Contents Changed',
  conflictBody: (name: string) => `The source or mask for “${name}” changed after you opened this tab. Your edits are still here. Keep editing or view the parent document.`,
  conflictKeepEditing: 'Keep Editing',
  conflictViewParent: 'View Parent',
} as const;
