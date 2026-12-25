/** Words of the Pro dock itself; each panel has its own. */
export const PANEL_DOCK_COPY = {
  hide: 'Hide',
  foldOthers: 'Fold the Others',
  openAlone: 'Open Alone',
  reset: 'Reset Panels',
  open: (panel: string) => 'Open ' + panel,
  allFolded: 'Every panel is folded into the row below.',
  allHidden: 'Every panel is hidden.',
  moved: (panel: string, place: number, count: number) => `${panel} moved, ${place.toString()} of ${count.toString()}`,
} as const;
