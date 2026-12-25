import { FALLBACK_TRACE_PREFIX } from '@/lib/automation/generalImage/layerProgramRepair';
import type { LayerProgramExecutionResult } from '@/lib/automation/generalImage/layerProgramRunner';
import type { LayerProgram, LayerRenderCache, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';

const patchLayers = (program: LayerProgram) => [...program.pre, ...program.post].filter(layer => layer.kind === 'patch');

/** The patch layers the paid image service paints. */
export function generativeLayerIds(program: LayerProgram): Set<string> {
  return new Set(patchLayers(program).filter(layer => 'generative' in layer.source).map(layer => layer.id));
}

/** The Sources, as JSON, that an image model painted, by the cache that hands their patches to later drafts. */
const paintedSources = new WeakMap<LayerRenderCache, Set<string>>();

export function noteModelPainted(cache: LayerRenderCache, source: Parameters<RunSourceFn>[0]): void {
  paintedSources.set(cache, (paintedSources.get(cache) ?? new Set<string>()).add(JSON.stringify(source)));
}

/**
 * The patches of a draft that an image model painted: the `paid` ones, and those of a Source that one painted. A small
 * repair inside a layer keeps no Source of its own, so it counts as soon as there is such a Source.
 */
export function modelPaintedLayerIds(
  cache: LayerRenderCache, program: LayerProgram, patches: LayerProgramExecutionResult['retainedPatches'], paid: ReadonlySet<string>,
): ReadonlySet<string> {
  const painted = paintedSources.get(cache);
  const made = new Set([...paid, ...patchLayers(program).filter(layer => painted?.has(JSON.stringify(layer.source))).map(layer => layer.id)]);
  return new Set(patches.map(patch => patch.layerId).filter(id => made.has(id) || (painted !== undefined && id.startsWith(FALLBACK_TRACE_PREFIX))));
}
