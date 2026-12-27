export const MENU_BAR_COPY = {
  earlierMenus: 'Show earlier menus',
  laterMenus: 'Show later menus',
  /** Layer ▸ Arrange when no other layer shares the active one's place in the stack. */
  nothingToArrange: 'There is no other layer to move past',
  manageSavedSelections: 'Manage Saved Selections…',
  /** Image, Layer, Select or Filter when its code could not be fetched; opening the menu asks again. */
  menuDidNotLoad: 'This menu did not load. Open it again to retry.',
  commandDidNotLoad: 'This command did not load. Try again.',
} as const;

/** Disabled reasons for Layer > Transform (reset, flip, rotate 90°). */
export const LAYER_TRANSFORM_COPY = {
  needsLayer: 'Select a raster or text layer first',
  unlockLayer: 'Unlock the active layer first',
  unlockGroup: 'Unlock the group this layer is in first',
} as const;
