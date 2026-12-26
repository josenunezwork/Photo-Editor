import { mapBetweenFrames, type FrameCorners } from '@/lib/layer/layerSetTransform';
import { layerDocumentCorners } from '@/lib/layer/layerTransform';
import { strokeGrown, vectorPathMapped } from '@/lib/vector/shapeSourcePlan';
import { hasVectorCodeLogo, primeVectorCodeLogoAsync, renderVectorToPixels } from '@/lib/vector/vector';
import type { Document as EditorDocument } from '@/model/Document';
import { createId, findLayerById, layerSourceSize, type Layer } from '@/model/Layer';
import type { VectorContent } from '@/model/VectorContent';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import { shapeLayerAtScale } from '@/state/sharpLayerScale';

import type { CanvasInteraction } from './hooks/interactionTypes';

/** Pixels drawn for one on the screen: a line stays about as crisp as it will be, and a large photo costs no more than a small one. */
const PIXELS_PER_SCREEN_PIXEL = 1.5;

const cornersOf = (layer: Layer) => layerDocumentCorners(layer) as unknown as FrameCorners;

function contentAtSize(content: VectorContent, x: number, y: number): VectorContent {
  if (x === 1 && y === 1) return content;
  return { ...content, shapes: content.shapes.map((shape) => ({
    ...shape, stroke: strokeGrown(shape.stroke, Math.sqrt(x * y)), path: vectorPathMapped(shape.path, (point) => ({ x: point.x * x, y: point.y * y })),
  })) };
}

/**
 * The shapes a Free Transform drag is sizing, drawn at the size they have in each frame. Their own pixels would only be
 * stretched, and a line would be thicker one way than the other until the button is let go. Each goes to a stand-in layer
 * with an id of its own, so that what lies over it, its blend and its effects show as ever and the photo is not written to.
 */
export function createSizedShapesShown() {
  const standIns = new Map<string, { readonly id: string; readonly bridge: LayerResourceBridge }>();
  let last: { readonly from: EditorDocument; readonly to: EditorDocument } | null = null;
  const drop = (layerId: string) => {
    const standIn = standIns.get(layerId);
    standIns.delete(layerId);
    // A canvas that was replaced took its pixels along.
    if (standIn && useEditorStore.getState().resourceBridge === standIn.bridge) standIn.bridge.disposeLayer(standIn.id);
  };
  const clear = () => {
    last = null;
    for (const layerId of [...standIns.keys()]) drop(layerId);
  };

  /** The same size and paint as when the button is let go; null when the shape will only be stretched. */
  const drawn = (bridge: LayerResourceBridge, before: Layer, after: Layer, document: EditorDocument, inSet: boolean, zoom: number): Layer | null => {
    const map = inSet ? mapBetweenFrames(cornersOf(before), cornersOf(after)) : null;
    const next = map || !inSet ? shapeLayerAtScale(before, after, map, document, bridge)?.layer : null;
    if (!next?.vector) return null;
    const logoUrl = next.vector.code?.logo?.dataUrl;
    if (logoUrl && !hasVectorCodeLogo(logoUrl)) {
      void primeVectorCodeLogoAsync(logoUrl);
      return null;
    }
    const { w, h } = layerSourceSize(next);
    // Effects count in the layer's own pixels, so a shape that has some gets all of them.
    const share = next.effects.length + next.styles.length > 0 ? 1
      : Math.min(1, PIXELS_PER_SCREEN_PIXEL * zoom * (window.devicePixelRatio || 1) * next.size.w / w);
    const size = { w: Math.max(1, Math.round(w * share)), h: Math.max(1, Math.round(h * share)) };
    const vector = contentAtSize(next.vector, size.w / w, size.h / h);
    const pixels = renderVectorToPixels(vector, size.w, size.h);
    // A new one each time: pixels in place can only be written over by as many, and the size changes with every step.
    const layer: Layer = { ...next, id: createId('sized-shape'), sourceSize: size, vector };
    drop(after.id);
    if (bridge.installLayerPixelsChecked?.(layer, size.w, size.h, new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength)) !== true) return null;
    standIns.set(after.id, { id: layer.id, bridge });
    return layer;
  };

  return {
    clear,
    /** `document` with a stand-in for each shape being sized; the same document when there is none, or no room to draw one. */
    documentShown(document: EditorDocument, interaction: CanvasInteraction | null, zoom: number): EditorDocument {
      const bridge = useEditorStore.getState().resourceBridge;
      const sizing = interaction?.type === 'transform' && !interaction.distort && (interaction.mode === 'corner' || interaction.mode === 'edge') ? interaction : null;
      if (!sizing || !bridge) {
        clear();
        return document;
      }
      if (last?.from === document) return last.to;
      const shown = new Map<Layer, Layer>();
      for (const layer of document.layers) {
        const before = layer.vector ? findLayerById(sizing.before.layers, layer.id) : null;
        if (!before || before === layer || before.vector !== layer.vector) continue;
        let standIn: Layer | null = null;
        try {
          standIn = drawn(bridge, before, layer, sizing.before, Boolean(sizing.set), zoom);
        } catch { /* No room for it: the shape shows stretched until the button is let go. */ }
        if (standIn) shown.set(layer, standIn);
        else drop(layer.id);
      }
      const to = shown.size === 0 ? document : { ...document, layers: document.layers.map((layer) => shown.get(layer) ?? layer) };
      last = { from: document, to };
      return to;
    },
  };
}
