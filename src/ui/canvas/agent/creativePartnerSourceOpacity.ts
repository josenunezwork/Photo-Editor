import type { Compositor, LayerResourceResidencyWitnessV1 } from '@/engine/Compositor';
import { creativeSourcePixelsAreOpaqueV1 } from '@/lib/automation/agent/creative/regions/regionalCandidateAdmission';
import { CREATIVE_MAX_SOURCE_PIXELS_V1 } from '@/lib/automation/agent/creative/regions/regionalPreservationBudget';

/** Inspect raw layers in bounded carriers: a composite could hide invalid source alpha. */
export async function creativePartnerRawSourceIsOpaqueV1(input: Readonly<{
  renderer: Pick<Compositor, 'captureDrawableTiles' | 'layerResourceWitnessMatches'>
    & Partial<Pick<Compositor, 'isLayerResourceOpaqueGpu'>>;
  witness: LayerResourceResidencyWitnessV1; layerId: string; width: number; height: number;
  isCurrent: () => boolean;
}>): Promise<boolean> {
  const { renderer, witness, layerId, width, height } = input;
  const current = () => input.isCurrent() && renderer.layerResourceWitnessMatches(witness);
  try {
    if (![width, height, width * height].every(value => Number.isSafeInteger(value) && value > 0) || !current()) return false;
    if (width * height > CREATIVE_MAX_SOURCE_PIXELS_V1 && typeof renderer.isLayerResourceOpaqueGpu === 'function') {
      return (await renderer.isLayerResourceOpaqueGpu(layerId, witness, current)) && current();
    }
    let deadline = performance.now() + 8;
    for (let y = 0; y < height; y += 1024) for (let x = 0; x < width; x += 1024) {
      if (!current()) return false;
      const rect = { x, y, width: Math.min(1024, width - x), height: Math.min(1024, height - y) };
      const tiles = renderer.captureDrawableTiles(layerId, 'layer', layerId, [rect]);
      const tile = tiles[0];
      if (!current() || tiles.length !== 1 || !tile || tile.x !== x || tile.y !== y
        || tile.width !== rect.width || tile.height !== rect.height || tile.glY !== height - y - rect.height
        || tile.role !== 'resource-color' || (tile.storage !== 'rgba8' && tile.storage !== 'rgba16f-float32')
        || !creativeSourcePixelsAreOpaqueV1({ version: 1, role: 'resource-color', origin: 'webgl-lower-left',
          width: tile.width, height: tile.height, storage: tile.storage, data: tile.data } as Parameters<typeof creativeSourcePixelsAreOpaqueV1>[0])) return false;
      if (performance.now() >= deadline) {
        await new Promise<void>(resolve => setTimeout(resolve, 0));
        if (!current()) return false;
        deadline = performance.now() + 8;
      }
    }
    return current();
  } catch { return false; }
}
