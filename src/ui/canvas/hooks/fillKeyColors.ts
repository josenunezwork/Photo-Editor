import type { NewLayerOptions } from '@/model/EditorValueTypes';
import type { HistogramData } from '@/model/Histogram';
import { activeLayerOf, layerSourceSize } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { layerName } from '@/state/editorStateHelpers';
import { layersASwatchColors } from '@/state/swatchLayers';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import { textPlacementCopy } from '@/ui/canvas/textEditCopy';

const COPY = {
  layer: 'Color Fill',
  onItsOwn: 'The color is on a new layer. Nothing below it changed.',
} as const;

/**
 * The two fill keys on a text, a shape or a badge color it, as a swatch does: filling its pixels would color the box
 * round it. False when a photo layer or an area is in hand, which is filled.
 */
export function colorsWordsOrShapes(color: string, showToast: CanvasActions['showToast']): boolean {
  const state = useEditorStore.getState();
  const { document } = state;
  if (!document || document.selection?.bounds) return false;
  if (!layersASwatchColors(state).some(({ id, parentId }) => id === document.activeLayerId || parentId === document.activeLayerId)) return false;
  void import('@/ui/panels/color/colorSelectedLayers').then(({ colorSelected }) => {
    // Another layer or photo chosen since is not the one the key was pressed for.
    const now = useEditorStore.getState().document;
    if (now?.id === document.id && now.activeLayerId === document.activeLayerId) colorSelected(color, { showToast });
  }, () => showToast(textPlacementCopy.colorNotLoaded, 'error'));
  return true;
}

/** Every sample on one level of each channel, give or take one. */
const oneColor = ({ blue, green, red, sampleCount }: HistogramData): boolean => (
  [red, green, blue].every((levels) => levels.some((count, level) => count + (levels[level + 1] ?? 0) === sampleCount)));

/**
 * Whether a color over all of the active layer would cover a picture: nothing is selected, and the layer is neither
 * empty nor one plain color. Such a color goes on a layer of its own.
 */
export function fillCoversPicture(): boolean {
  const { activeEditTarget, document, resourceBridge: bridge } = useEditorStore.getState();
  const layer = activeLayerOf(document);
  if (!document || document.selection?.bounds || layer?.type !== 'raster' || layer.text || layer.vector) return false;
  if (activeEditTarget?.kind === 'mask' && activeEditTarget.layerId === layer.id) return false;
  const levels = bridge?.captureHistogram(layer);
  if (!levels?.sampleCount) return false;
  if (!oneColor(levels)) return true;
  // A flat drawing has one color too, and see-through parts round it.
  const box = bridge?.readLayerPixelBounds?.(layer), { h, w } = layerSourceSize(layer);
  return Boolean(box && (box.w < w || box.h < h));
}

/** A color over the whole photo on a layer of its own, above the active one: one Undo step, and nothing below it changes. */
export function addFillLayer(fill: NonNullable<NewLayerOptions['fill']>, step: string, look?: Pick<NewLayerOptions, 'blendMode' | 'opacity'>): void {
  const { addLayer, document } = useEditorStore.getState();
  if (document) addLayer({ ...look, fill, name: layerName(document, COPY.layer), step });
}

/** The fill keys over a picture. False where the layer itself takes the color. */
export function fillKeyAddsLayer(fill: 'background' | 'foreground', showToast: CanvasActions['showToast'] | undefined): boolean {
  if (!fillCoversPicture()) return false;
  const before = useEditorStore.getState();
  addFillLayer(fill, `Fill with ${fill} color`);
  showDocumentEditSuccess(showToast, COPY.onItsOwn, before);
  return true;
}
