export const TRANSFORM_SHORTCUT_HELP = {
  finishDrag: { action: 'Apply Free Transform', shortcut: 'Release drag' },
  enter: 'Apply a crop or path, or finish Free Transform',
  escape: 'Cancel a crop, path, lasso, or active transform drag',
};

export const SHORTCUT_SHEET_COPY = {
  noneHere: (query: string, screen: string) => `No ${screen} shortcuts match “${query}”.`,
  showElsewhere: (count: number, screen: string) => `Show ${count.toString()} in ${screen}`,
  /** Beside matches on this screen: only the keys this screen does not list. */
  showMoreElsewhere: (count: number, screen: string) => `Show ${count.toString()} more in ${screen}`,
  /** Where a word with no key of its own leads: the command may exist without one. */
  searchAll: (query: string) => `Search all commands for “${query}”`,
} as const;
