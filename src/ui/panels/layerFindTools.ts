/**
 * Search, the counter-and-filter row and Select/Add Matches organise a long stack; for a short one they are one step
 * away behind Find Layers. At this many layers, or while a search or filter is active, they always show.
 */
export const LAYER_FIND_TOOLS_THRESHOLD = 8;

export const LAYER_FIND_TOOLS_COPY = {
  reveal: 'Find Layers',
  revealTooltip: 'Search and filter layers, and select the matches',
  hide: 'Hide Find Layers',
  hideTooltip: 'Hide layer search and filters. Clears any active search or filter.',
} as const;

export interface LayerFindToolsState {
  readonly layerCount: number;
  readonly filterActive: boolean;
  readonly revealed: boolean;
}

/** Whether the stack is short enough that the find tools wait behind Find Layers. */
export function layerFindToolsCollapsible(layerCount: number): boolean {
  return layerCount < LAYER_FIND_TOOLS_THRESHOLD;
}

export function layerFindToolsShown({ layerCount, filterActive, revealed }: LayerFindToolsState): boolean {
  return filterActive || revealed || !layerFindToolsCollapsible(layerCount);
}
