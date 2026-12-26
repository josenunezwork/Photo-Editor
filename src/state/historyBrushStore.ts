import { create } from 'zustand';

import type { Compositor } from '@/engine/Compositor';
import type { Document } from '@/model/Document';

import type { Command } from './history';

/** The earlier pixels of one layer, on the pixel grid that layer has now. */
export interface HistoryBrushPixels {
  readonly layerId: string;
  /** A document of one plain layer that holds them, or null where the layer had no pixel yet. */
  readonly document: Document | null;
  /** They are see-through in places, so bringing them back can also clear. */
  readonly seeThrough: boolean;
}

/** The step of History a person marked for the brush to paint from. */
export interface HistoryBrushStep {
  readonly documentId: string;
  /** Null is the state History starts from. */
  readonly step: Command | null;
  readonly name: string;
}

/** What the History Brush paints with. All but `marked` is filled only while the tool is in hand; `historyBrushPixels.ts` keeps it. */
export const useHistoryBrushStore = create<{
  /** Why a press would paint nothing, in the words beside the pointer. */
  readonly refusal: string | null;
  readonly pixels: HistoryBrushPixels | null;
  /** One at a time. Null: the brush paints from the photo as it was opened. */
  readonly marked: HistoryBrushStep | null;
  /** Put here by the keeper, whose code a stroke must not wait for: reads the pixels again when they are gone. */
  readonly lookAgain: () => void;
}>(() => ({ refusal: null, pixels: null, marked: null, lookAgain: () => undefined }));

/** The earlier pixels for a stroke on this layer. A lost graphics context took them along, so they are read again. */
export function historyBrushPixelsFor(compositor: Compositor, layerId: string): HistoryBrushPixels | null {
  const { lookAgain, pixels } = useHistoryBrushStore.getState();
  const texture = pixels?.document?.layers[0];
  if (pixels?.layerId === layerId && (!texture || compositor.resources.getTexture(texture.id))) return pixels;
  lookAgain();
  return null;
}

export const useHistoryBrushRefusal = (): string | null => useHistoryBrushStore((state) => state.refusal);

export const historyBrushStepOf = (documentId: string | undefined, { marked } = useHistoryBrushStore.getState()): HistoryBrushStep | null => (
  marked?.documentId === documentId ? marked : null);

/** The marked step's name, for the hint that says where the brush paints from. */
export const useHistoryBrushStepName = (documentId: string | undefined): string | null => (
  useHistoryBrushStore((state) => historyBrushStepOf(documentId, state)?.name ?? null));
