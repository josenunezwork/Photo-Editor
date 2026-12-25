import { layerMovedToOffset } from '@/lib/layer/layerQuad';
import { sourceSelectionToDocument, sourceToDocumentPoint } from '@/lib/layer/layerTransform';
import type { PointTextPlacementOperation } from '@/lib/text/pointTextSourcePlan';
import { centeredTextPosition, textToSelection, type TextCenterAxis } from '@/lib/text/textSelection';
import { updateLayer, type Document } from '@/model/Document';
import { findLayerById, layerSourceSize, type Layer } from '@/model/Layer';
import type { SelectionCombineMode } from '@/model/Selection';
import type { EditorState } from './editorStore';
import { normalizeTextUpdate, TEXT_CENTER_LABELS, TEXT_SELECTION_LABELS } from './textStateHelpers';

/** What the store lends these actions: its state, and the commands that write one History step. */
interface TextLayerInkPorts {
  readonly get: () => EditorState;
  runDocumentCommand(label: string, buildNext: (document: Document) => Document): void;
  runTextDocumentCommand(
    label: string, layerId: string, buildNext: (document: Document) => Document,
    options?: { preserveTextSourceSize?: boolean },
  ): unknown;
  /** True when the point-text path took the move, or refused it with its own notice. */
  runPointTextPlacement(
    document: Document, layer: Layer, label: string,
    target: Readonly<{ x: number; y: number; w: number; h: number }>, operation: PointTextPlacementOperation,
  ): boolean;
}

/** Text to selection: the drawn letters, not the text box, become the selection. */
export function selectTextLayerInk(get: () => EditorState, layerId: string | undefined, mode: SelectionCombineMode): void {
  const document = get().document;
  const targetId = layerId ?? document?.activeLayerId ?? null;
  const layer = findLayerById(document?.layers, targetId) ?? null;

  if (!document || !targetId || !layer?.text) {
    return;
  }

  const sourceSize = layerSourceSize(layer);
  const localSelection = textToSelection(layer.text, sourceSize.w, sourceSize.h);
  const selection = sourceSelectionToDocument(localSelection, layer, document);

  if (!selection.bounds) {
    return;
  }

  get().applySelection(selection, mode, TEXT_SELECTION_LABELS[mode]);
}

/** Center text in the canvas by its drawn letters. */
export function centerTextLayerOnCanvas(
  { get, runDocumentCommand, runTextDocumentCommand, runPointTextPlacement }: TextLayerInkPorts,
  layerId: string | undefined, axis: TextCenterAxis,
): void {
  const document = get().document;
  const targetId = layerId ?? document?.activeLayerId ?? null;
  const layer = findLayerById(document?.layers, targetId) ?? null;

  if (!document || !targetId || !layer?.text || layer.locked) {
    return;
  }

  if (runPointTextPlacement(document, layer, TEXT_CENTER_LABELS[axis],
    { x: 0, y: 0, w: document.width, h: document.height },
    axis === 'horizontal' ? 'center-horizontal' : axis === 'vertical' ? 'center-vertical' : 'center-both')) return;
  const sourceSize = layerSourceSize(layer);
  // Tightly-sized unmasked unrotated text layers (such as styled point text) would lose their
  // glyphs if text.x/y moved past sourceSize; center them by translating layer.offset instead.
  if (!layer.hasMask && layer.rotation === 0 && (sourceSize.w < document.width || sourceSize.h < document.height)) {
    const localSelection = textToSelection(layer.text, sourceSize.w, sourceSize.h);
    if (!localSelection.bounds) {
      return;
    }
    const { x, y, w, h } = localSelection.bounds;
    const corners = [
      sourceToDocumentPoint(layer, { x, y }),
      sourceToDocumentPoint(layer, { x: x + w, y }),
      sourceToDocumentPoint(layer, { x: x + w, y: y + h }),
      sourceToDocumentPoint(layer, { x, y: y + h }),
    ];
    const xs = corners.map((corner) => corner.x);
    const ys = corners.map((corner) => corner.y);
    const inkCenterX = (Math.min(...xs) + Math.max(...xs)) / 2;
    const inkCenterY = (Math.min(...ys) + Math.max(...ys)) / 2;
    const dx = axis === 'vertical' ? 0 : document.width / 2 - inkCenterX;
    const dy = axis === 'horizontal' ? 0 : document.height / 2 - inkCenterY;
    if (dx === 0 && dy === 0) {
      return;
    }
    const nextOffset = { x: layer.offset.x + dx, y: layer.offset.y + dy };
    runDocumentCommand(
      TEXT_CENTER_LABELS[axis],
      (currentDocument) => updateLayer(currentDocument, targetId, (current) => (
        current.text && !current.locked ? layerMovedToOffset(current, nextOffset) : current
      )),
    );
    return;
  }
  const selection = textToSelection(layer.text, document.width, document.height);

  if (!selection.bounds) {
    return;
  }

  const patch = centeredTextPosition(layer.text, document.width, document.height, selection.bounds, axis);

  runTextDocumentCommand(
    TEXT_CENTER_LABELS[axis], targetId,
    (currentDocument) => updateLayer(currentDocument, targetId, (current) => (
      current.text && !current.locked
        ? { ...current, text: normalizeTextUpdate(current.text, patch, currentDocument.width, currentDocument.height) }
        : current
    )),
    { preserveTextSourceSize: true },
  );
}
