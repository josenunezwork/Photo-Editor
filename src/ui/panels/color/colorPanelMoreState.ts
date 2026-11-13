/**
 * The Essentials Color panel's "More" disclosure open state, remembered per device.
 *
 * A device preference like the inspector disclosures: it never enters a document, a project
 * file, or history. Storage that is missing, malformed, or throws reads as closed, and a refused
 * write keeps the in-memory state the person chose.
 */
export const COLOR_PANEL_MORE_STORAGE_KEY = 'gimpshop:colorPanelMoreOpen';

function browserStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadColorPanelMoreOpen(storage: Storage | null = browserStorage()): boolean {
  try {
    return storage?.getItem(COLOR_PANEL_MORE_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveColorPanelMoreOpen(open: boolean, storage: Storage | null = browserStorage()): void {
  try {
    storage?.setItem(COLOR_PANEL_MORE_STORAGE_KEY, open ? 'true' : 'false');
  } catch {
    // Best effort: the disclosure still follows the click for this session.
  }
}
