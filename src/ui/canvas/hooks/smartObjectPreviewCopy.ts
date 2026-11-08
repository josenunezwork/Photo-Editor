/** Copy for editing a PSD Smart Object's retained raster preview. */
export const smartObjectPreviewCopy = {
  previewTitle: (name: string) => `${name} (preview)`,
  editingOriginal: 'You are editing the rendered preview. The original embedded source stays unchanged. Use Layer → Smart Object → Commit Contents to update the preview.',
  replacedOriginal: 'The rendered preview was replaced. The original embedded source stays unchanged.',
} as const;
