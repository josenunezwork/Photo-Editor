import type { ReadbackPixels } from '@/engine/Compositor';
import type { MarkRemovalPatch } from '@/lib/automation/agent/creativePartner/markRemovalPatch';
import { createRasterLayer } from '@/model/Layer';
import { createSelectionFromNormalizedMask } from '@/model/Selection';
import type { FillIdeaUse } from '@/ui/canvas/pixelOps/fillIdea';
import { applySelectionFill, prepareSelectionFill } from '@/ui/canvas/pixelOps/selectionFill';
import { createSelectionFillWorker } from '@/ui/canvas/pixelOps/selectionFillWorkerFactory';
import { runSelectionFillWorker } from '@/ui/canvas/pixelOps/selectionFillWorkerHost';

/**
 * The marked area filled the way Content-Aware Fill fills a selection, as a removal's patch: for a thing that cannot be
 * told from its ground. Only the area is written. Null when there is nothing around it to fill from, or when part of the
 * area is see-through: a patch lying over that would make it more solid.
 */
export async function fillMarkedAreaV1(
  photo: ReadbackPixels, area: Uint8Array, signal: AbortSignal, idea: FillIdeaUse = 'ask', createWorker: () => Worker = createSelectionFillWorker,
): Promise<MarkRemovalPatch | null> {
  const { width, height } = photo;
  const strength = new Float32Array(width * height);
  for (let i = 0; i < strength.length; i += 1) strength[i] = area[i]! / 255;
  const selection = createSelectionFromNormalizedMask(width, height, strength);
  const prepared = prepareSelectionFill(createRasterLayer({ name: '', width, height }), photo, selection, 'texture', undefined, undefined, { growSoftRim: false });
  if ('skip' in prepared) return null;
  const outcome = await runSelectionFillWorker(createWorker, prepared, { signal, idea });
  if (outcome.kind !== 'ok') return null;
  const { output: rgba, rect } = applySelectionFill(prepared, outcome.pixels);
  const core = new Uint8Array(rect.w * rect.h);
  for (let i = 0; i < core.length; i += 1) {
    if (prepared.coverage[i] === 0) rgba[i * 4 + 3] = 0;
    else if (rgba[i * 4 + 3] === 255) core[i] = 1;
    else return null;
  }
  return { x: rect.x, y: rect.y, width: rect.w, height: rect.h, rgba, core };
}
