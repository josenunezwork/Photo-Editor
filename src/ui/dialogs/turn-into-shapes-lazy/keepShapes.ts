import { admitDocumentByteGrowth, type DocumentByteAdmissionVerdict } from '@/lib/document/documentByteAdmission';
import { sourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { colorName } from '@/lib/shell/colorName';
import { countNoun } from '@/lib/shell/copyFormat';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { planNewShapeLayer, vectorPathMapped } from '@/lib/vector/shapeSourcePlan';
import type { TraceResult } from '@/lib/vector/traceTypes';
import { replaceLayers, type Document } from '@/model/Document';
import { createGroupLayer, createId, createRasterLayer, layerSourceSize, type Layer } from '@/model/Layer';
import { insertionIndexAboveClippingRun } from '@/model/LayerClipping';
import type { Point } from '@/model/types';
import type { VectorContent } from '@/model/VectorContent';
import { layerName } from '@/state/editorStateHelpers';
import { useEditorStore } from '@/state/editorStore';
import { expandAncestorGroups } from '@/state/layerStateHelpers';
import { createSourceLayerPixels } from '@/state/sourceLayerPixels';

import type { PictureToTrace } from './pictureToTrace';
import { TURN_INTO_SHAPES_COPY as COPY } from './turnIntoShapesCopy';

type Traced = Pick<PictureToTrace, 'document' | 'layer'>;

/** The shapes where they lie on the photo: a layer can be moved, scaled and turned. */
function onPhoto({ shapes }: VectorContent, { document, layer }: Traced, { height, width }: TraceResult): VectorContent {
  const whole = layer ? layerSourceSize(layer) : { h: document.height, w: document.width };
  const tidy = (value: number) => Math.round(value * 100) / 100 || 0;
  const at = ({ x, y }: Point): Point => {
    const own = { x: (x * whole.w) / width, y: (y * whole.h) / height }, spot = layer ? sourceToDocumentPoint(layer, own) : own;
    return { x: tidy(spot.x), y: tidy(spot.y) };
  };
  return { shapes: shapes.map((shape) => ({ ...shape, id: createId('shape'), path: vectorPathMapped(shape.path, at) })) };
}

export interface ShapesPlan {
  readonly after: Document;
  /** From the bottom up; the color with the largest area lies lowest. */
  readonly layers: readonly Layer[];
  readonly verdict: DocumentByteAdmissionVerdict;
}

/** A group with a shape layer for each color, in the place of what was traced, which stays in the photo, hidden. */
export function planShapes(traced: Traced, result: TraceResult, maxTextureSize: number): ShapesPlan {
  const { document, layer } = traced, { history } = useEditorStore.getState();
  const photo = { height: document.height, width: document.width }, parentId = layer?.parentId ?? null;
  // What the layer does to the photo under it, its shapes do as well.
  const group = createGroupLayer({ ...photo, name: layerName(document, 'Shapes'), parentId, ...(layer ? { opacity: layer.opacity, ...(layer.blendMode === 'normal' ? {} : { blendMode: layer.blendMode }) } : {}) });
  const hidden = expandAncestorGroups(document.layers.map((other) => (
    other.visible && (layer ? other.id === layer.id : other.parentId === null) ? { ...other, visible: false } : other)), parentId);
  const at = layer ? insertionIndexAboveClippingRun(hidden, layer.id, parentId) : hidden.length;
  const planOf = (layers: readonly Layer[]): ShapesPlan => {
    const after = replaceLayers(document, [...hidden.slice(0, at), group, ...layers, ...hidden.slice(at)], group.id);
    return { after, layers, verdict: admitDocumentByteGrowth({ afterDocument: after, beforeDocument: document, history, historyBytes: history.estimatedMemoryBytes }) };
  };
  const drawn = (name: string, content: VectorContent) => planNewShapeLayer(createRasterLayer({ ...photo, name, parentId: group.id }), content, maxTextureSize);
  const names = new Map<string, number>();
  const nameOf = (color: string) => {
    const name = colorName(color), count = (names.get(name) ?? 0) + 1;
    names.set(name, count);
    return count === 1 ? name : `${name} ${String(count)}`;
  };
  const colors = result.layers.map(({ color, content }) => ({ color, content: onPhoto(content, traced, result) }));
  const apart = planOf(colors.map(({ color, content }) => drawn(nameOf(color), content)));
  if (apart.verdict.admitted || colors.length < 2) return apart;
  // Each layer is as large as the photo. Where there is no memory for that, one has all the colors, in the same order.
  return planOf([drawn(countNoun(colors.length, 'color'), { shapes: colors.flatMap(({ content }) => content.shapes) })]);
}

/** Puts the shapes on the photo as one step of History. Returns why it did not. */
export async function keepShapes(traced: Traced, result: TraceResult, signal: AbortSignal, onProgress: (share: number) => void): Promise<string | null> {
  const before = traced.document, { commitCompletedDocumentResourceCommand, document, resourceBridge: bridge } = useEditorStore.getState();
  if (document !== before || !bridge) return COPY.changed;
  const { after, layers, verdict } = planShapes(traced, result, bridge.maxTextureSize ?? 0);
  if (!verdict.admitted) return verdict.refusal.message;

  const { renderVectorLayerPixels } = createSourceLayerPixels(() => useEditorStore.getState().resourceBridge);
  const drop = () => { for (const { id } of layers) useEditorStore.getState().resourceBridge?.disposeLayer(id); };
  const draw = () => {
    try { layers.forEach(renderVectorLayerPixels); } catch (error) { drop(); throw error; }
  };
  try {
    for (const [index, one] of layers.entries()) {
      renderVectorLayerPixels(one);
      onProgress((index + 1) / layers.length);
      // The window stays alive between two of them.
      await new Promise((next) => { window.setTimeout(next); });
      if (signal.aborted || useEditorStore.getState().document !== before) break;
    }
    if (signal.aborted || useEditorStore.getState().document !== before
      || !commitCompletedDocumentResourceCommand('Turn into shapes', before, after, draw, drop)) {
      drop();
      return COPY.changed;
    }
  } catch {
    drop();
    return COPY.failed;
  }
  const port = shopReadyPort();
  port?.markDirty();
  if (layers.length < result.layers.length) port?.notify(COPY.oneLayer, 'info');
  return null;
}
