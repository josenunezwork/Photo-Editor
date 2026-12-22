export const MENU_BAR_COPY = {
  earlierMenus: 'Show earlier menus',
  laterMenus: 'Show later menus',
  manageSavedSelections: 'Manage Saved Selections…',
} as const;

/** Disabled reasons for Layer > Transform (reset, flip, rotate 90°). */
export const LAYER_TRANSFORM_COPY = {
  needsLayer: 'Select a raster or text layer first',
  unlockLayer: 'Unlock the active layer first',
} as const;
