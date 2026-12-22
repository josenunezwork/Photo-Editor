/** Rulers start hidden with no stored canvas-view preference, and Reset Workspace hides them;
 * a stored choice is still read as-is (rulers compete with the photo for a person using Ask).
 * Kept import-free: the editor store and the menu-side reset summary both read it. */
export const DEFAULT_SHOW_RULERS = false;
