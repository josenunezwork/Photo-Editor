/** Finding cables on a layer and taking them out: what the lines on the photo and a program's values both do. */
import type { Compositor } from '@/engine/Compositor';
import type { CableFind } from '@/lib/cables/findCables';
import type { CableHealPatch } from '@/lib/cables/removeCables';
import { layerSourceSize, type Layer } from '@/model/Layer';
import { eraseCoverageForTarget } from '@/ui/canvas/pixelOps/coverage';
import { layerPixelsAreEmpty, readLayerPixelsSrgb, type FindOverlayTarget } from '@/ui/canvas/pixelOps/findOverlayLayer';

import { filterVisibleCables, FIND_CABLES_COPY as COPY } from './cablePaths';
import { removeFoundCables, searchForCables, type CableSelectionMaskTransfer } from './cableWorkerHost';

function buildSelectionMask(layer: Layer, selection: FindOverlayTarget['document']['selection']): CableSelectionMaskTransfer | null {
  if (!selection?.bounds) return null;
  const { w, h } = layerSourceSize(layer), cov = eraseCoverageForTarget({ layer, kind: 'layer', width: w, height: h, offset: { x: 0, y: 0 } }, selection);
  if (!cov) return { rect: { x: 0, y: 0, w: 1, h: 1 }, alpha: new Uint8Array(1).buffer };
  return { rect: cov.rect, alpha: (cov.bytes ? new Uint8Array(cov.bytes) : new Uint8Array(cov.rect.w * cov.rect.h).fill(255)).buffer };
}

const isChanged = (cable: CableFind, patches: readonly CableHealPatch[]): boolean => cable.points.some((pt) => patches.some(({ rect, mask }) => {
  const lx = Math.round(pt.x) - rect.x, ly = Math.round(pt.y) - rect.y;
  for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
    if (lx + dx >= 0 && ly + dy >= 0 && lx + dx < rect.w && ly + dy < rect.h && mask[(ly + dy) * rect.w + lx + dx]) return true;
  }
  return false;
}));

/** The cables a person could see here. Says why there is no answer, or null when stopped. */
export async function lookForCables(compositor: Compositor | null, { document, layer }: FindOverlayTarget, signal: AbortSignal): Promise<readonly CableFind[] | string | null> {
  const pixels = compositor && await readLayerPixelsSrgb(compositor, layer, signal);
  if (signal.aborted) return null;
  if (!compositor || !pixels) return COPY.unreadable;
  if (layerPixelsAreEmpty(pixels)) return COPY.empty;
  const { w, h } = layerSourceSize(layer), search = await searchForCables(w, h, pixels.buffer, signal);
  return search && !signal.aborted ? filterVisibleCables(search.finds, compositor, layer, document) : null;
}

/** The pixels that take the place of `kept`, inside the selection where there is one. Says why there are none, or null when stopped. */
export async function healFoundCables(
  compositor: Compositor, { document, layer }: FindOverlayTarget, kept: readonly CableFind[], signal: AbortSignal, onProgress: (fraction: number) => void = () => undefined,
): Promise<{ readonly patches: readonly CableHealPatch[]; readonly removed: readonly CableFind[] } | string | null> {
  const size = layerSourceSize(layer), pixels = await readLayerPixelsSrgb(compositor, layer, signal);
  if (signal.aborted) return null;
  if (!pixels) return COPY.unreadable;
  const patches = await removeFoundCables(size.w, size.h, pixels.buffer, kept, buildSelectionMask(layer, document.selection), signal, onProgress);
  if (!patches || signal.aborted) return null;
  return patches.length === 0 ? COPY.notRemoved : { patches, removed: kept.filter((cable) => isChanged(cable, patches)) };
}
