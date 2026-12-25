import { hexToRgba, rgbaToLinearTuple } from '@/lib/color/color';
import { activeLayerOf, findLayerById, type Layer } from '@/model/Layer';

import { useEditorStore, type LayerResourceBridge } from './editorStore';

type Painter = Pick<LayerResourceBridge, 'applyCoverage' | 'applyCoverageRegion'>
  & Required<Pick<LayerResourceBridge, 'applySelectionCoverage' | 'applyGpuBrushDabs' | 'applyGpuCloneDabs'>>;

let past = false;
/** For a fill that works out the transparency it leaves by itself. */
export function paintPastTransparencyLock<T>(paint: () => T): T {
  const outer = past;
  past = true;
  try { return paint(); } finally { past = outer; }
}

/**
 * Lock Transparent Pixels, held in the one place every paint of a layer goes through: color changes, transparency does
 * not. What would erase paints the background color instead, as in Photoshop. `keep` runs a paint with alpha closed.
 */
export function paintWithinTransparencyLock(paint: Painter, keep: <T>(run: () => T) => T): Painter {
  const locked = (id: string, kind: string) => {
    const { document } = useEditorStore.getState();
    return !past && kind === 'layer' && document !== null && findLayerById(document.layers, id)?.transparencyLocked === true;
  };
  const instead = () => rgbaToLinearTuple(hexToRgba(useEditorStore.getState().backgroundColor));
  return {
    applyCoverage: (id, kind, w, h, coverage, color, opacity, erase, blend, effect) => (locked(id, kind)
      ? keep(() => paint.applyCoverage(id, kind, w, h, coverage, erase ? instead() : color, opacity, false, blend, effect))
      : paint.applyCoverage(id, kind, w, h, coverage, color, opacity, erase, blend, effect)),
    applyCoverageRegion: (id, kind, from, w, h, rect, coverage, color, opacity, erase, blend, effect) => (locked(id, kind)
      ? keep(() => paint.applyCoverageRegion(id, kind, from, w, h, rect, coverage, erase ? instead() : color, opacity, false, blend, effect))
      : paint.applyCoverageRegion(id, kind, from, w, h, rect, coverage, color, opacity, erase, blend, effect)),
    applySelectionCoverage: (id, kind, from, w, h, rect, coverage, color, erase, opacity) => (locked(id, kind)
      ? keep(() => paint.applySelectionCoverage(id, kind, from, w, h, rect, coverage, erase ? instead() : color, false, opacity))
      : paint.applySelectionCoverage(id, kind, from, w, h, rect, coverage, color, erase, opacity)),
    applyGpuBrushDabs: (id, kind, from, key, w, h, rect, dabs, restyle, color, opacity, erase, blend, effect, clip) => (locked(id, kind)
      ? keep(() => paint.applyGpuBrushDabs(id, kind, from, key, w, h, rect, dabs, restyle, erase ? instead() : color, opacity, false, blend, effect, clip))
      : paint.applyGpuBrushDabs(id, kind, from, key, w, h, rect, dabs, restyle, color, opacity, erase, blend, effect, clip)),
    applyGpuCloneDabs: (id, ...dabs) => (locked(id, 'layer') ? keep(() => paint.applyGpuCloneDabs(id, ...dabs)) : paint.applyGpuCloneDabs(id, ...dabs)),
  };
}

const holdsPixels = (layer: Layer) => layer.type === 'raster' && !layer.text && !layer.vector && !layer.smartObject;

export function transparencyLockRefusal(layer: Layer | null | undefined): string | undefined {
  return layer && holdsPixels(layer) ? undefined : 'Select a pixel layer first';
}

/** Locks or frees the transparent pixels of the selected pixel layers. One Undo step. */
export function toggleTransparencyLock(): void {
  const { commitDocumentChange, document, selectedLayerIds } = useEditorStore.getState();
  const active = activeLayerOf(document);
  if (!document || !active || transparencyLockRefusal(active)) return;
  const lock = !active.transparencyLocked;
  const chosen = selectedLayerIds.includes(active.id) ? selectedLayerIds : [active.id];
  commitDocumentChange(lock ? 'Lock transparent pixels' : 'Unlock transparent pixels', document, {
    ...document,
    layers: document.layers.map((layer) => (chosen.includes(layer.id) && holdsPixels(layer) ? { ...layer, transparencyLocked: lock || undefined } : layer)),
  });
}
