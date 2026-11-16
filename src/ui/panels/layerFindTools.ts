export const LAYER_FIND_TOOLS_COPY = {
  reveal: 'Find',
  revealTooltip: 'Search and filter layers, and select the matches',
  hide: 'Hide Find Layers',
  hideTooltip: 'Hide layer search and filters. Clears any active search or filter.',
} as const;

export interface LayerFindToolsState {
  readonly filterActive: boolean;
  readonly revealed: boolean;
}

export function layerFindToolsShown({ filterActive, revealed }: LayerFindToolsState): boolean {
  return filterActive || revealed;
}

export const LAYER_FIND_TOOLS_STORAGE_KEY = 'gimpshop:layerFindToolsOpen';

export function loadLayerFindToolsOpen(): boolean {
  try { return localStorage.getItem(LAYER_FIND_TOOLS_STORAGE_KEY) === 'true'; }
  catch { return false; }
}

export function persistLayerFindToolsOpen(open: boolean): void {
  try { localStorage.setItem(LAYER_FIND_TOOLS_STORAGE_KEY, String(open)); }
  catch { /* The disclosure still works when browser storage is unavailable. */ }
}
