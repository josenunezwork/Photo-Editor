import { TextureRefusedError } from '@/engine/gl/textureRefusedError';
import { activeLayerOf, layerSourceSize } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { ActiveLayerSample, CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { downsamplePreviewRgba } from './filterDialogPreviewParams';

/** The largest picture of the layer read back at once. */
const READ_MAX_EDGE = 3072;

type Samplers = Pick<CanvasActions, 'sampleActiveLayerPixels' | 'sampleActiveLayerPixelsAsync'>;

/** 'no room' when the graphics card refused the reduced picture; null when there is none to be had. */
export type LayerSampleAnswer = ActiveLayerSample | 'no room' | null;

function noRoom(error: unknown): 'no room' {
  if (error instanceof TextureRefusedError) return 'no room';
  throw error;
}

function readNow(actions: Samplers, edge: number): LayerSampleAnswer {
  try {
    return actions.sampleActiveLayerPixels?.(edge) ?? null;
  } catch (error) {
    return noRoom(error);
  }
}

/**
 * The active layer reduced to `edge`: a promise of it wherever the graphics card can average, so that the window goes on
 * meanwhile. Elsewhere the page waits here: the card then takes one point per pixel it returns, and a large photo read
 * straight at a small size turns to grit that no filter made. It is read at half its size, where a point is the mean of
 * the four pixels it covers, and averaged down from there.
 */
export function sampleActiveLayer(actions: Samplers | null, edge: number, signal: AbortSignal): LayerSampleAnswer | Promise<LayerSampleAnswer> {
  if (!actions) return null;
  const coming = actions.sampleActiveLayerPixelsAsync?.(edge, signal);
  if (coming) return coming.catch(noRoom);
  const layer = activeLayerOf(useEditorStore.getState().document);
  const source = layer ? layerSourceSize(layer) : null;
  const half = source ? Math.min(READ_MAX_EDGE, Math.ceil(Math.max(source.w, source.h) / 2)) : 0;
  const larger = half > edge ? readNow(actions, half) : null;
  if (larger && larger !== 'no room') return { ...larger, pixels: downsamplePreviewRgba(larger.pixels, edge) };
  return readNow(actions, edge);
}

/** The same where a picture that cannot be had leaves the one already shown. */
export async function sampleActiveLayerOrNull(actions: Samplers | null, edge: number, signal: AbortSignal): Promise<ActiveLayerSample | null> {
  const sampled = await sampleActiveLayer(actions, edge, signal);
  return sampled === 'no room' ? null : sampled;
}
