import type { Compositor } from '@/engine/Compositor';
import { leastCableScore, USUAL_CABLE_CERTAINTY } from '@/lib/cables/cableCertainty';
import { layerSourceSize } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { openFindCables } from '@/ui/canvas/findCablesState';
import {
  chooseFindOverlayTarget,
  layerPixelsAreEmpty,
  readLayerPixelsSrgb,
} from '@/ui/canvas/pixelOps/findOverlayLayer';
import { filterVisibleCables } from './cablePaths';
import { searchForCables } from './cableWorkerHost';
import { FIND_CABLES_COPY as COPY } from './findCablesCopy';

/**
 * Checks the open photo's active raster layer for cables and wires in a worker, applying the exact
 * same eligibility, empty-layer, selection, and layer-mask filters as `FindCables`.
 * Opens Find Cables and Wires pre-loaded when at least one visible cable passes default certainty.
 */
export async function probeAndOpenFindCables(
  compositor: Compositor | null,
  editIsActive: () => boolean,
  signal: AbortSignal,
): Promise<{ readonly count: number } | null> {
  if (!compositor || signal.aborted) return null;
  const target = chooseFindOverlayTarget(editIsActive, COPY);
  if (typeof target === 'string') return null;
  const { document, layer } = target;

  const pixels = await readLayerPixelsSrgb(compositor, layer, signal);
  if (!pixels || signal.aborted || layerPixelsAreEmpty(pixels)) return null;

  const { w, h } = layerSourceSize(layer);
  const search = await searchForCables(w, h, pixels.buffer, signal);
  if (!search || signal.aborted) return null;

  const live = useEditorStore.getState();
  if (live.document !== document || editIsActive()) return null;
  const threshold = leastCableScore(USUAL_CABLE_CERTAINTY);
  const visible = filterVisibleCables(search.finds, compositor, layer, document)
    .filter((find) => find.score >= threshold);
  if (visible.length === 0) return { count: 0 };

  openFindCables({ documentId: document.id, layerId: layer.id, search });
  return { count: visible.length };
}
