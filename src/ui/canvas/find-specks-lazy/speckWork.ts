/** Finding specks on a layer and filling them: what the rings on the photo and a program's values both do. */
import type { Compositor } from '@/engine/Compositor';
import type { SpeckArea, SpeckFind } from '@/lib/specks/findSpecks';
import { planSpeckPatches } from '@/lib/specks/speckPatches';
import { layerSourceSize, type Layer } from '@/model/Layer';
import { layerPixelsAreEmpty, readLayerPixelsSrgb, type FindOverlayTarget } from '@/ui/canvas/pixelOps/findOverlayLayer';
import { healReadableLayer } from '@/ui/canvas/pixelOps/healTurnedLayer';

import type { CleanedPatch } from './commitCleanedSpecks';
import { FIND_SPECKS_COPY as COPY } from './findSpecksCopy';
import { areaIsInReach, speckIsInReach } from './speckRings';
import { fillSpecks, searchForSpecks } from './speckWorkerHost';

/** Lets the page paint and take input between two pieces of work. */
const breathe = () => new Promise<void>((next) => { window.setTimeout(next, 0); });

/** Specks a layer mask hides are nobody's concern. */
function hideMasked(finds: readonly SpeckFind[], compositor: Compositor, layer: Layer): readonly SpeckFind[] {
  const sample = layer.hasMask && layer.maskEnabled ? compositor.captureEffectiveMaskSample(layer, 1024) : null;
  if (!sample) return finds;
  const { w, h } = layerSourceSize(layer);
  return finds.filter(({ x, y }) => {
    const u = Math.min(sample.width - 1, Math.floor((x / w) * sample.width)), v = Math.min(sample.height - 1, Math.floor((y / h) * sample.height));
    return sample.data[(v * sample.width + u) * 4]! >= 128;
  });
}

/** The specks a person could clean here, in reading order. Says why there is no answer, or null when stopped. */
export async function lookForSpecks(compositor: Compositor | null, { document, layer }: FindOverlayTarget, signal: AbortSignal):
Promise<{ readonly finds: readonly SpeckFind[]; readonly busyAreas: readonly SpeckArea[] } | string | null> {
  const pixels = compositor && await readLayerPixelsSrgb(compositor, layer, signal);
  if (signal.aborted) return null;
  if (!compositor || !pixels) return COPY.unreadable;
  // "No specks found" on an empty work layer would pass for an answer about the photo under it.
  if (layerPixelsAreEmpty(pixels)) return COPY.empty;
  const { w: width, h: height } = layerSourceSize(layer), selection = document.selection ?? null;
  const search = await searchForSpecks(width, height, pixels.buffer, signal);
  if (!search) return null;
  const inReach = search.finds.filter((find) => speckIsInReach(find, layer, document, selection));
  // Reading order, so the arrow keys go across the photo and not from the plainest to the faintest.
  const rowHeight = Math.max(1, height / 12);
  return {
    finds: [...hideMasked(inReach, compositor, layer)].sort((a, b) => Math.floor(a.y / rowHeight) - Math.floor(b.y / rowHeight) || a.x - b.x),
    busyAreas: search.busyAreas.filter((area) => areaIsInReach(area, layer, selection)),
  };
}

/** The pixels that take the place of `kept`, none of them copied from `finds`. Says why there are none, or null when stopped. */
export async function fillFoundSpecks(
  compositor: Compositor, layer: Layer, kept: readonly SpeckFind[], finds: readonly SpeckFind[], signal: AbortSignal, onProgress?: (fraction: number) => void,
): Promise<{ readonly patches: readonly CleanedPatch[]; readonly cleaned: readonly SpeckFind[] } | string | null> {
  const size = layerSourceSize(layer), readable = healReadableLayer(layer), jobs = [];
  for (const plan of planSpeckPatches(kept, size.w, size.h)) {
    const pixels = compositor.readLayerRegionPixelsSrgb(readable, plan.surround);
    if (!pixels) return COPY.unreadable;
    jobs.push({ plan, surround: pixels.data });
    if (jobs.length % 16 === 0) await breathe();
    if (signal.aborted) return null;
  }
  const filled = await fillSpecks(jobs, finds, signal, onProgress);
  if (!filled) return null;
  const patches = jobs.flatMap(({ plan, surround }, index): CleanedPatch[] => {
    const after = filled[index];
    if (!after) return [];
    const { rect, surround: from } = plan;
    const before = new Uint8Array(rect.w * rect.h * 4);
    for (let y = 0; y < rect.h; y += 1) {
      const start = ((rect.y - from.y + y) * from.w + rect.x - from.x) * 4;
      before.set(surround.subarray(start, start + rect.w * 4), y * rect.w * 4);
    }
    return [{ plan, before, after }];
  });
  if (patches.length === 0) return COPY.notCleaned;
  // A mark with nothing opaque round it had to stay; only what went is counted.
  const cleaned = kept.filter(({ x, y }) => patches.some(({ plan: { rect } }) => x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h));
  return { patches, cleaned };
}
