export const MENU_BAR_COPY = {
  earlierMenus: 'Show earlier menus',
  laterMenus: 'Show later menus',
  manageSavedSelections: 'Manage Saved Selections…',
  manageSavedSelectionsUnavailable: 'Open or create a document to manage stored selections',
} as const;

/** Disabled reasons for Layer > Transform (reset, flip, rotate 90°). */
export const LAYER_TRANSFORM_COPY = {
  needsDocument: 'Open or create a document first',
  needsLayer: 'Select a raster or text layer first',
  unlockLayer: 'Unlock the active layer first',
} as const;
