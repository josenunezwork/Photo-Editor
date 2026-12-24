export const LAYER_FIND_COPY = {
  reveal: 'Find',
  revealTooltip: 'Find layers',
  hide: 'Close Find',
  hideTooltip: 'Close Find and clear its filters',
} as const;

/** Handled by the panel itself, and only while focus is inside Layers. */
export const LAYER_FIND_SHORTCUT = 'Cmd+F';

export interface LayerFindState {
  readonly filterActive: boolean;
  readonly revealed: boolean;
}

export function layerFindShown({ filterActive, revealed }: LayerFindState): boolean {
  return filterActive || revealed;
}

export const LAYER_FIND_STORAGE_KEY = 'gimpshop:layerFindToolsOpen';

export function loadLayerFindOpen(): boolean {
  try { return localStorage.getItem(LAYER_FIND_STORAGE_KEY) === 'true'; }
  catch { return false; }
}

export function persistLayerFindOpen(open: boolean): void {
  try { localStorage.setItem(LAYER_FIND_STORAGE_KEY, String(open)); }
  catch { /* The disclosure still works when browser storage is unavailable. */ }
}
