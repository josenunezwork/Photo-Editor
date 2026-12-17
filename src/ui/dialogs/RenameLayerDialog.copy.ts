export const RENAME_LAYER_DIALOG_COPY = {
  blank: 'Enter a name to rename the layer.',
  /** The disabled Rename's tooltip and accessible description. */
  unchanged: 'The name is unchanged.',
  currentName: (name: string): string => `Current name: “${name}”`,
} as const;
