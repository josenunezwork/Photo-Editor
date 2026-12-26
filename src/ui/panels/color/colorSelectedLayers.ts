import { colorContrastRatio } from '@/lib/color/colorContrast';
import { inkThatReadsOn } from '@/lib/color/inkThatReads';
import { keepTextLinesInPlace } from '@/lib/text/textLinePlace';
import { wholeTextStyle, type partialTextRange } from '@/lib/text/textRunFormatting';
import { pathFillPaints } from '@/lib/vector/vector';
import { normalizeVectorHexColor } from '@/lib/vector/vectorLayer';
import type { Document } from '@/model/Document';
import type { Layer, TextContent } from '@/model/Layer';
import { shapeWithWords } from '@/model/shapeWithWords';
import { cloneVectorContent } from '@/model/VectorContent';
import { flushPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { canColor, layersASwatchColors } from '@/state/swatchLayers';
import { layerWithReadableRefit } from '@/state/textStyleLayer';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { recolorTogether } from './recolorTogether';

type TextActions = Pick<CanvasActions, 'focusInlineText' | 'hasInlineTextDraft' | 'showToast' | 'updateInlineTextStyle'> | null;

const HISTORY = 'Change color';
const CODE_INK_SHAPE_IDS: ReadonlySet<string> = new Set(['qr-eyes', 'qr-dots', 'code-bars', 'code-digits']);

/**
 * The layer with every letter, or every shape's fill, in `color`. A shape that shows no fill changes its stroke: a line
 * keeps a fill switched on that can never paint, so its path is asked too. For a QR/barcode layer, only ink shapes
 * take `color` and `vector.code.foreground` stays in sync so the background/quiet zone is never painted over.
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
  if (vector.code) {
    const ink = normalizeVectorHexColor(color, vector.code.foreground);
    vector.code.foreground = ink;
    for (const { id, fill, stroke } of vector.shapes) {
      if (!CODE_INK_SHAPE_IDS.has(id)) continue;
      if (fill.enabled) {
        fill.color = ink;
        delete fill.gradient;
      }
      if (stroke.enabled) {
        stroke.color = ink;
      }
    }
    return { ...layer, vector };
  }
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

/** The color of a badge's words once its shape takes `color`: inside a ring they wear the ring's, and on a ground they stay readable. */
function inkWith(color: string, shape: Layer, ink: string): string {
  const drawn = shape.vector!.shapes[0]!;
  if (drawn.fill.enabled && pathFillPaints(drawn.path)) return colorContrastRatio(color, ink) >= 2 ? ink : inkThatReadsOn(color);
  return ink.toLowerCase() === drawn.stroke.color.toLowerCase() ? color : ink;
}

/** What changes when `layers` take `color`. The words of a badge chosen as a whole go with its shape. */
function inColor(document: Document, layers: readonly Layer[], color: string): ReadonlyMap<string, Layer> {
  const { selectedLayerIds } = useEditorStore.getState();
  const colored = new Map<string, Layer>();
  const put = (layer: Layer, wanted: string) => {
    const next = layerInColor(layer, wanted);
    if (JSON.stringify([layer.text, layer.vector]) !== JSON.stringify([next.text, next.vector])) colored.set(layer.id, next);
  };
  for (const layer of layers) {
    put(layer, color);
    const whole = layer.vector && (layer.parentId === document.activeLayerId || selectedLayerIds.includes(layer.parentId ?? '')) ? shapeWithWords(document, layer) : null;
    // Words in several colors were colored one by one.
    if (whole?.text.text && !whole.text.text.runs && !layers.includes(whole.text) && canColor(document, whole.text)) put(whole.text, inkWith(color, layer, whole.text.text.color));
  }
  return colored;
}

function commitColor(document: Document, layers: readonly Layer[], color: string, actions: TextActions): void {
  const colored = inColor(document, layers, color);
  const store = useEditorStore.getState();
  if (colored.size > 1) {
    if (!recolorTogether(HISTORY, document, colored)) actions?.showToast('Could not color these layers. They are unchanged.', 'error');
    return;
  }
  for (const [id, { text, vector }] of colored) {
    const own = document.layers.find((layer) => layer.id === id)?.text;
    if (vector) store.updateVectorContent(id, vector, HISTORY);
    else if (own && text) store.setTextContent(id, wholeTextStyle(own, { color: text.color }));
  }
}

/** The badge in group `groupId` in another color, as one step. False when there is no memory for it. */
export function colorBadge(groupId: string, color: string): boolean {
  const { document } = useEditorStore.getState();
  const shape = document?.layers.find(({ parentId, vector }) => vector && parentId === groupId);
  if (!document || !shape) return true;
  const colored = inColor(document, [shape], color);
  return colored.size === 0 || recolorTogether(HISTORY, document, colored);
}

/**
 * Colors what is selected: the open text or its marked letters, else every selected text and shape, in one History step.
 * `markedIn` finds letters marked outside the photo.
 */
export function colorSelected(color: string, actions: TextActions, markedIn?: (text: Layer) => ReturnType<typeof partialTextRange>): void {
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
  const marked = layers.length === 1 && only ? markedIn?.(only) : null;
  if (marked && only?.text) {
    state.commitTextRunStyle(only.id, { ...marked, change: { kind: 'patch', style: { color } }, expectedDocument: document,
      expectedText: only.text, replacementEpoch: state.documentReplacementEpoch, revision: document.revision });
    return;
  }
  commitColor(document, layers, color, actions);
}

/** The one layer of a photo that a color was dropped on. */
export function colorLayer(documentId: string, layerId: string, color: string, actions: TextActions): void {
  const { document } = useEditorStore.getState();
  const layer = document?.id === documentId ? document.layers.find(({ id }) => id === layerId) : undefined;
  if (document && layer) commitColor(document, [layer], color, actions);
}
