import { useEditorStore } from '@/state/editorStore';
import { insertLayer } from '@/state/layerStateHelpers';
import { publishPointMove } from '@/lib/document/canvasPointMoves';
import { planDocumentGeometry } from '@/lib/document/documentGeometry';
import { buildResizedCanvasDocumentV1, hasCanvasSizedMaskV1 } from '@/lib/automation/agent/recipe/agentRecipeDocumentBuilders';
import { createRasterLayer, type Layer } from '@/model/Layer';
import type { CanvasAnchor } from '@/model/EditorValueTypes';
import type { ImageEngineFallbackCanvas } from '@/lib/automation/agent/creativePartner/imageEngineFallbackCopy';

export type AskCanvasExtensionSize = Readonly<{ width: number; height: number; anchor: CanvasAnchor }>;
export type AskCanvasExtensionResult = 'extended' | 'unavailable';

// The fill is a small edge strip the renderer stretches across the canvas: the new space carries the colours of the
// photo's own edges, while the layer stays a few hundred bytes instead of a full-size copy in History.
const STRIP_SAMPLES = 64;
const GROWTH = 1.25;
const OPPOSITE: Readonly<Record<'left' | 'right' | 'top' | 'bottom', CanvasAnchor>> = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };

/** The canvas an extension request asks for. Only grows; null when the photo already has that shape. */
export function askCanvasExtensionSize(width: number, height: number, canvas: ImageEngineFallbackCanvas): AskCanvasExtensionSize | null {
  if (!(width > 0 && height > 0)) return null;
  let aspect = canvas.aspect;
  if (!aspect && canvas.side === 'auto') aspect = width === height ? null : [1, 1];
  if (aspect) {
    const [aw, ah] = aspect;
    const grownWidth = Math.round(height * aw / ah), grownHeight = Math.round(width * ah / aw);
    if (grownWidth > width) return { width: grownWidth, height, anchor: 'center' };
    if (grownHeight > height) return { width, height: grownHeight, anchor: 'center' };
    return null;
  }
  if (canvas.side === 'left' || canvas.side === 'right') return { width: Math.round(width * GROWTH), height, anchor: OPPOSITE[canvas.side] };
  if (canvas.side === 'top' || canvas.side === 'bottom') return { width, height: Math.round(height * GROWTH), anchor: OPPOSITE[canvas.side] };
  return { width: Math.round(width * GROWTH), height, anchor: 'center' };
}

/**
 * Two edge strips of the photo, averaged across a narrow band: columns (left, right) when the canvas grows sideways,
 * rows (top, bottom) when it grows up or down. Returned as straight sRGB bytes for the strip layer.
 */
export function askCanvasEdgeStrip(pixels: Uint8Array, width: number, height: number, horizontal: boolean): Readonly<{ width: number; height: number; data: Uint8Array }> {
  const along = horizontal ? height : width, across = horizontal ? width : height;
  const samples = Math.max(1, Math.min(STRIP_SAMPLES, along));
  const band = Math.max(1, Math.min(across, Math.round(across * 0.01)));
  const data = new Uint8Array(samples * 2 * 4);
  for (let edge = 0; edge < 2; edge += 1) {
    for (let sample = 0; sample < samples; sample += 1) {
      const from = Math.floor(sample * along / samples), to = Math.max(from + 1, Math.floor((sample + 1) * along / samples));
      const sum = [0, 0, 0, 0];
      let count = 0;
      for (let a = from; a < to; a += 1) {
        for (let b = 0; b < band; b += 1) {
          const c = edge === 0 ? b : across - 1 - b;
          const x = horizontal ? c : a, y = horizontal ? a : c;
          const offset = (y * width + x) * 4;
          for (let channel = 0; channel < 4; channel += 1) sum[channel]! += pixels[offset + channel] ?? 0;
          count += 1;
        }
      }
      // Horizontal growth stores a 2-column strip (x = edge); vertical growth a 2-row strip (y = edge).
      const target = (horizontal ? sample * 2 + edge : edge * samples + sample) * 4;
      for (let channel = 0; channel < 4; channel += 1) data[target + channel] = Math.round(sum[channel]! / count);
    }
  }
  return horizontal ? { width: 2, height: samples, data } : { width: samples, height: 2, data };
}

/** The bottom visible raster that covers the whole canvas: the photo whose edges are sampled. */
function photoLayer(layers: readonly Layer[], width: number, height: number): Layer | null {
  return layers.find(layer => layer.type === 'raster' && layer.visible && !layer.quad && layer.rotation === 0 && layer.offset.x === 0
    && layer.offset.y === 0 && layer.size.w === width && layer.size.h === height) ?? null;
}

/**
 * Enlarges the canvas and lays an edge-coloured strip layer beneath the photo, as one History command with exact Undo.
 * It runs only from the person's own click. 'unavailable' leaves the document untouched (the caller then offers the
 * Canvas Size dialog).
 */
export function extendAskCanvas(canvas: ImageEngineFallbackCanvas): AskCanvasExtensionResult {
  const state = useEditorStore.getState();
  const before = state.document;
  const bridge = state.resourceBridge;
  if (!before || !bridge?.readLayerPixels || !bridge.installLayerPixelsChecked) return 'unavailable';
  // A mask or a free transform is sized to its layer, which the model-only resize does not re-plan.
  if (hasCanvasSizedMaskV1(before) || before.layers.some(layer => layer.quad)) return 'unavailable';
  const size = askCanvasExtensionSize(before.width, before.height, canvas);
  const photo = photoLayer(before.layers, before.width, before.height);
  if (!size || !photo || photo.sourceSize.w !== before.width || photo.sourceSize.h !== before.height) return 'unavailable';
  let readback: ReturnType<NonNullable<typeof bridge.readLayerPixels>>;
  try { readback = bridge.readLayerPixels(photo); } catch { return 'unavailable'; }
  if (!readback || readback.width !== before.width || readback.height !== before.height) return 'unavailable';
  const plan = planDocumentGeometry(before, { kind: 'resize-canvas', ...size });
  if (plan.kind !== 'planned') return 'unavailable';
  const strip = askCanvasEdgeStrip(readback.data, readback.width, readback.height, size.width > before.width);
  const fill = createRasterLayer({ name: 'Extended Edges', width: size.width, height: size.height, sourceSize: { w: strip.width, h: strip.height } });
  const resized = buildResizedCanvasDocumentV1(before, size.width, size.height, size.anchor);
  const inserted = insertLayer(resized, fill, 0);
  const after = { ...inserted, activeLayerId: before.activeLayerId, revision: before.revision };
  const install = () => {
    if (useEditorStore.getState().resourceBridge?.installLayerPixelsChecked?.(fill, strip.width, strip.height, strip.data) !== true) {
      throw new Error('The extended edges could not be installed.');
    }
  };
  const remove = () => useEditorStore.getState().resourceBridge?.disposeLayer(fill.id);
  try { install(); } catch { return 'unavailable'; }
  if (useEditorStore.getState().document !== before) { remove(); return 'unavailable'; }
  try {
    const witness = publishPointMove(plan, () => useEditorStore.getState().commitCompletedDocumentResourceCommand('Canvas size', before, after, install, remove, undefined,
      strip.data.byteLength, { selectedLayerIdsAfter: state.selectedLayerIds }));
    if (witness) return 'extended';
  } catch { /* the store refused the command; its resource is released below */ }
  if (useEditorStore.getState().document === before) remove();
  return 'unavailable';
}
