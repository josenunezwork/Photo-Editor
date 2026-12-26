import { useSyncExternalStore } from 'react';

import { countNoun } from '@/lib/shell/copyFormat';
import { partialTextRange } from '@/lib/text/textRunFormatting';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { flushPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { canColor, layersASwatchColors } from '@/state/swatchLayers';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { layersAtDocumentPoint } from '@/ui/canvas/hooks/gestureGeometry';
import { textPlacementCopy } from '@/ui/canvas/textEditCopy';

// What the panel's swatches need at once. The code that colors layers loads with the first color put on one.

/** What pressing a swatch does, for its tooltip. */
export function swatchHint(layers: readonly Layer[], target: 'foreground' | 'background', marked: boolean): string {
  if (target === 'background') return 'Sets the background color';
  if (marked) return 'Colors the marked words';
  if (layers.length > 1) return `Colors the ${countNoun(layers.length, 'selected layer')}`;
  return layers[0] ? `Colors the selected ${layers[0].text ? 'text' : 'shape'}` : 'Sets the foreground color';
}

/** The letters marked in the Properties panel's content field, which keeps them marked while a swatch is pressed. */
function markedInContentField(layer: Layer | undefined) {
  const field = globalThis.document.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${textPlacementCopy.layerContent}"]`);
  return field && layer?.text?.content === field.value
    ? partialTextRange(field.value, { start: field.selectionStart, end: field.selectionEnd }) : null;
}

const onMarks = (changed: () => void) => {
  globalThis.document.addEventListener('selectionchange', changed);
  return () => globalThis.document.removeEventListener('selectionchange', changed);
};

/** Whether letters of the one selected text are marked in the content field, for the hint. */
export function useMarkedInContentField(layers: readonly Layer[]): boolean {
  return useSyncExternalStore(onMarks, () => layers.length === 1 && markedInContentField(layers[0]) !== null);
}

/** Runs `use` with the code that colors layers. Without a connection it may not be there yet, and a layer keeps its color. */
function withColoring(actions: CanvasActions | null, use: (coloring: typeof import('./colorSelectedLayers')) => void, wanted = () => true): void {
  void import('./colorSelectedLayers').then(use, () => { if (wanted()) actions?.showToast(textPlacementCopy.colorNotLoaded, 'error'); });
}

/** A pressed swatch colors what is selected; where that is a photo it only sets the paint's color. */
export function pressSwatchOnLayers(color: string, actions: CanvasActions | null): void {
  withColoring(actions, ({ colorSelected }) => colorSelected(color, actions, markedInContentField),
    () => layersASwatchColors(useEditorStore.getState()).length > 0);
}

/** The text or shape on top at this place of the window, when it can be colored. */
function colorableAt({ clientX, clientY, target }: DragEvent): { document: Document; layer: Layer } | null {
  const canvas = target instanceof Element ? target.closest('section[data-effect-comparison-active]') : null;
  const { document, hubOpen, viewport } = useEditorStore.getState();
  if (!canvas || !document || hubOpen) return null;
  const box = canvas.getBoundingClientRect();
  const point = { x: (clientX - box.left - viewport.panX) / viewport.zoom, y: (clientY - box.top - viewport.panY) / viewport.zoom };
  const [layer] = layersAtDocumentPoint(document, point, viewport.zoom);
  return layer && canColor(document, layer) ? { document, layer } : null;
}

/** From a swatch's drag start to its end, a drop on a text or shape on the photo gives that one the color. */
export function carrySwatch(color: string, actions: CanvasActions | null): void {
  const { document } = useEditorStore.getState();
  // The open text must be finished first; its draft could not follow a change made beside it.
  if (!document || actions?.hasInlineTextDraft?.(document.id)) return;
  const over = (event: DragEvent) => {
    if (!colorableAt(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  };
  const drop = (event: DragEvent) => {
    if (!colorableAt(event)) return;
    event.preventDefault();
    flushPendingRasterCommit();
    const under = colorableAt(event);
    if (under) withColoring(actions, ({ colorLayer }) => colorLayer(under.document.id, under.layer.id, color, actions));
  };
  const end = () => {
    window.removeEventListener('dragover', over);
    window.removeEventListener('drop', drop);
    window.removeEventListener('dragend', end);
  };
  window.addEventListener('dragover', over);
  window.addEventListener('drop', drop);
  window.addEventListener('dragend', end);
}
