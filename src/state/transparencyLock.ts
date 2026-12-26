import { hexToRgba, rgbaToLinearTuple } from '@/lib/color/color';
import { activeLayerOf, findLayerById, type Layer } from '@/model/Layer';

import { useEditorStore, type LayerResourceBridge } from './editorStore';

type BasePainter = Pick<LayerResourceBridge, 'applyCoverage' | 'applyCoverageRegion'>
  & Required<Pick<LayerResourceBridge, 'applySelectionCoverage' | 'applyGpuBrushDabs' | 'applyGpuCloneDabs'>>;
type ExtraPainter = Partial<Pick<LayerResourceBridge, 'applyImage' | 'applyGradient' | 'applyImageRegion' | 'applyDisplacementWarp'>>;

/** Whether a paint is held whatever the document says; null asks the layer it goes to. */
let held: boolean | null = null;
function paintHeld<T>(hold: boolean, paint: () => T): T {
  const outer = held;
  held = hold;
  try { return paint(); } finally { held = outer; }
}
/** For a fill that works out the transparency it leaves by itself. */
export const paintPastTransparencyLock = <T>(paint: () => T): T => paintHeld(false, paint);
/** For a picture of `layer` under an id the document does not hold: it takes paint as the layer would. */
export const paintAsOnLayer = <T>(layer: Layer, paint: () => T): T => paintHeld(layer.transparencyLocked === true, paint);

/**
 * Lock Transparent Pixels, held in the one place every paint of a layer goes through: color changes, transparency does
 * not. What would erase paints the background color instead, as in Photoshop. `keep` runs a paint with alpha closed.
 */
export function paintWithinTransparencyLock<P extends BasePainter & ExtraPainter>(paint: P, keep: <T>(run: () => T) => T): P {
  const locked = (id: string, kind: string) => {
    const { document } = useEditorStore.getState();
    return kind === 'layer' && (held ?? (document !== null && findLayerById(document.layers, id)?.transparencyLocked === true));
  };
  const instead = () => rgbaToLinearTuple(hexToRgba(useEditorStore.getState().backgroundColor));
  const { applyImage, applyGradient, applyImageRegion, applyDisplacementWarp } = paint;
  return {
    ...paint,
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
    ...(applyImage ? { applyImage: (id, kind, w, h, pixels, opacity, replace, encoding) => (locked(id, kind)
      ? keep(() => applyImage(id, kind, w, h, pixels, opacity, replace, encoding))
      : applyImage(id, kind, w, h, pixels, opacity, replace, encoding)) } : {}),
    ...(applyGradient ? { applyGradient: (id, kind, w, h, spec, opacity, selection) => (locked(id, kind)
      ? keep(() => applyGradient(id, kind, w, h, spec, opacity, selection))
      : applyGradient(id, kind, w, h, spec, opacity, selection)) } : {}),
    ...(applyImageRegion ? { applyImageRegion: (id, kind, sourceId, w, h, rect, pixels, opacity, replace, encoding) => (locked(id, kind)
      ? keep(() => applyImageRegion(id, kind, sourceId, w, h, rect, pixels, opacity, replace, encoding))
      : applyImageRegion(id, kind, sourceId, w, h, rect, pixels, opacity, replace, encoding)) } : {}),
    ...(applyDisplacementWarp ? { applyDisplacementWarp: (id, backupId, gw, gh, displacement, dirty) => (locked(id, 'layer')
      ? keep(() => applyDisplacementWarp(id, backupId, gw, gh, displacement, dirty))
      : applyDisplacementWarp(id, backupId, gw, gh, displacement, dirty)) } : {}),
  };
}

const holdsPixels = (layer: Layer) => layer.type === 'raster' && !layer.text && !layer.vector && !layer.smartObject;

export function transparencyLockRefusal(layer: Layer | null | undefined): string | undefined {
  return layer && holdsPixels(layer) ? undefined : 'Select a pixel layer first';
}

/** One Undo step. */
function setTransparencyLock(layerIds: readonly string[], lock: boolean): void {
  const { commitDocumentChange, document } = useEditorStore.getState();
  const changes = (layer: Layer) => layerIds.includes(layer.id) && holdsPixels(layer) && (layer.transparencyLocked === true) !== lock;
  if (!document?.layers.some(changes)) return;
  commitDocumentChange(lock ? 'Lock transparent pixels' : 'Unlock transparent pixels', document, {
    ...document,
    layers: document.layers.map((layer) => (changes(layer) ? { ...layer, transparencyLocked: lock || undefined } : layer)),
  });
}

/** Locks or frees the transparent pixels of the selected pixel layers. */
export function toggleTransparencyLock(): void {
  const { document, selectedLayerIds } = useEditorStore.getState();
  const active = activeLayerOf(document);
  if (!active || transparencyLockRefusal(active)) return;
  setTransparencyLock(selectedLayerIds.includes(active.id) ? selectedLayerIds : [active.id], !active.transparencyLocked);
}

export function unlockTransparentPixels(layerId: string): void {
  setTransparencyLock([layerId], false);
}
