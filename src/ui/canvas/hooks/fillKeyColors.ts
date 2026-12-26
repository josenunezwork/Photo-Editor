import { useEditorStore } from '@/state/editorStore';
import { layersASwatchColors } from '@/state/swatchLayers';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { textPlacementCopy } from '@/ui/canvas/textEditCopy';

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
