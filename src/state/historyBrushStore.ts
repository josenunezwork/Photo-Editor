import { create } from 'zustand';

import type { Document } from '@/model/Document';

/** The earlier pixels of one layer, on the pixel grid that layer has now. */
export interface HistoryBrushPixels {
  readonly layerId: string;
  /** A document of one plain layer that holds them, or null where the layer had no pixel yet. */
  readonly document: Document | null;
  /** They are see-through in places, so bringing them back can also clear. */
  readonly seeThrough: boolean;
}

/** What the History Brush paints with. Filled only while the tool is in hand; `historyBrushPixels.ts` keeps it. */
export const useHistoryBrushStore = create<{
  /** Why a press would paint nothing, in the words beside the pointer. */
  readonly refusal: string | null;
  readonly pixels: HistoryBrushPixels | null;
}>(() => ({ refusal: null, pixels: null }));

export const useHistoryBrushRefusal = (): string | null => useHistoryBrushStore((state) => state.refusal);
