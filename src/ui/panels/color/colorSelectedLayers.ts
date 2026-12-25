import { useSyncExternalStore } from 'react';

import { layerHasLockedAncestry } from '@/lib/layer/layerTransform';
import { countNoun } from '@/lib/shell/copyFormat';
import { keepTextLinesInPlace } from '@/lib/text/textLinePlace';
import { partialTextRange, wholeTextStyle } from '@/lib/text/textRunFormatting';
import { pathFillPaints } from '@/lib/vector/vector';
import type { Document } from '@/model/Document';
import type { Layer, TextContent } from '@/model/Layer';
import { cloneVectorContent } from '@/model/VectorContent';
import { flushPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { maskPaintActive } from '@/state/slices/workspaceSlice';
import { layerWithReadableRefit } from '@/state/textStyleLayer';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { layersAtDocumentPoint } from '@/ui/canvas/hooks/gestureGeometry';
import { textPlacementCopy } from '@/ui/canvas/textEditCopy';

import { recolorTogether } from './recolorTogether';

type EditorState = ReturnType<typeof useEditorStore.getState>;
type TextActions = Pick<CanvasActions, 'focusInlineText' | 'hasInlineTextDraft' | 'showToast' | 'updateInlineTextStyle'> | null;

const HISTORY = 'Change color';
const canColor = (document: Document, layer: Layer) => Boolean(layer.text ?? layer.vector) && !layerHasLockedAncestry(document, layer);

/** The selected text and shape layers a swatch colors; none while the paint goes into a mask. */
export function layersASwatchColors(state: Pick<EditorState, 'activeEditTarget' | 'document' | 'quickMaskActive' | 'selectedLayerIds'>): readonly Layer[] {
  const { document, selectedLayerIds } = state;
  if (!document || maskPaintActive(state)) return [];
  const picked = new Set([...selectedLayerIds, document.activeLayerId]);
  return document.layers.filter(layer => picked.has(layer.id) && canColor(document, layer));
}

/** What pressing a swatch does, for its tooltip. */
export function swatchHint(layers: readonly Layer[], target: 'foreground' | 'background', marked: boolean): string {
  if (target === 'background') return 'Sets the background color';
  if (marked) return 'Colors the marked words';
  if (layers.length > 1) return `Colors the ${countNoun(layers.length, 'selected layer')}`;
  return layers[0] ? `Colors the selected ${layers[0].text ? 'text' : 'shape'}` : 'Sets the foreground color';
}

/**
 * The layer with every letter, or every shape's fill, in `color`. A shape that shows no fill changes its stroke: a line
 * keeps a fill switched on that can never paint, so its path is asked too.
 */
function layerInColor(layer: Layer, color: string): Layer {
  if (layer.text) {
    const patch = wholeTextStyle(layer.text, { color });
    const text: TextContent = { ...layer.text, ...patch };
    if (!text.runs) delete text.runs;
    // Letters without styles of their own stand on another line height, which must not move them.
    return layerWithReadableRefit(layer, { ...layer, text: 'runs' in patch ? keepTextLinesInPlace(layer.text, text) : text });
  }
  if (!layer.vector) return layer;
  const vector = cloneVectorContent(layer.vector);
  for (const { fill, path, stroke } of vector.shapes) {
    if ((fill.enabled || !stroke.enabled) && pathFillPaints(path)) {
      fill.color = color;
      fill.enabled = true;
      delete fill.gradient;
    } else {
      stroke.color = color;
      stroke.enabled = true;
    }
  }
  return { ...layer, vector };
}

function commitColor(document: Document, layers: readonly Layer[], color: string, actions: TextActions): void {
  const colored = new Map(layers.flatMap(layer => {
    const next = layerInColor(layer, color);
    return JSON.stringify([layer.text, layer.vector]) === JSON.stringify([next.text, next.vector]) ? [] : [[layer.id, next] as const];
  }));
  const store = useEditorStore.getState();
  if (colored.size > 1) {
    if (!recolorTogether(HISTORY, document, colored)) actions?.showToast('Could not color these layers. They are unchanged.', 'error');
    return;
  }
  for (const { id, text } of layers) {
    const vector = colored.get(id)?.vector;
    if (vector) store.updateVectorContent(id, vector, HISTORY);
    else if (text && colored.has(id)) store.setTextContent(id, wholeTextStyle(text, { color }));
  }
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

/** Colors what is selected: the open text or its marked letters, else every selected text and shape, in one History step. */
export function colorSelected(color: string, actions: TextActions): void {
  const open = useEditorStore.getState().document;
  if (open && actions?.hasInlineTextDraft?.(open.id)) {
    actions.updateInlineTextStyle?.({ color });
    actions.focusInlineText?.();
    return;
  }
  if (layersASwatchColors(useEditorStore.getState()).length === 0) return;
  flushPendingRasterCommit();
  const state = useEditorStore.getState();
  const { document } = state;
  const layers = layersASwatchColors(state);
  if (!document || layers.length === 0) return;
  const [only] = layers;
  const marked = layers.length === 1 ? markedInContentField(only) : null;
  if (marked && only?.text) {
    state.commitTextRunStyle(only.id, { ...marked, change: { kind: 'patch', style: { color } }, expectedDocument: document,
      expectedText: only.text, replacementEpoch: state.documentReplacementEpoch, revision: document.revision });
    return;
  }
  commitColor(document, layers, color, actions);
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
export function carrySwatch(color: string, actions: TextActions): void {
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
    if (under) commitColor(under.document, [under.layer], color, actions);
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
