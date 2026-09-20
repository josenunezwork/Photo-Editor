/** Copy owned by Project Detail for exact capture identity and color-write feedback. */
export const PROJECT_DETAIL_COPY = {
  addCurrentLabel: (title: string): string => `Add “${title}”`,
  addCurrentTooltip: (title: string): string => `Add “${title}” to this project`,
  colorSaveFailed: (projectName: string): string => `Could not save the color for “${projectName}”.`,
} as const;
