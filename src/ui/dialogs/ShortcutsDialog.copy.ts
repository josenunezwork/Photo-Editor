export const TRANSFORM_SHORTCUT_HELP = {
  finishDrag: { action: 'Apply Free Transform', shortcut: 'Release drag' },
  enter: 'Apply a crop or path, or finish Free Transform',
  escape: 'Cancel a crop, path, lasso, or active transform drag',
};

export const SHORTCUT_SHEET_COPY = {
  noneHere: (query: string, screen: string) => `No ${screen} shortcuts match “${query}”.`,
  showElsewhere: (count: number, screen: string) => `Show ${count.toString()} in ${screen}`,
} as const;
