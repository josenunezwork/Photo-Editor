import type { Compositor, ReadbackPixels } from '@/engine/Compositor';
import { planDocumentGeometryResources } from '@/engine/documentGeometryResources';
import { planDocumentGeometry } from '@/lib/document/documentGeometry';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { readCompositeStrips } from '@/ui/canvas/readCompositeStrips';

/** The photo with everything that was done to it, but without the words and drawn shapes on it: they stay on top of the repairs. */
export interface SeenPhoto {
  /** The open document, and the same one with only the layers of the photo. */
  readonly document: Document;
  readonly seen: Document;
  /** The topmost layer of the photo that lies in no group. */
  readonly top: Layer;
}

/** Null when there is nothing but words and shapes. */
export function photoAsSeen(document: Document): SeenPhoto | null {
  const byId = new Map(document.layers.map((layer) => [layer.id, layer]));
  const outermost = (layer: Layer): Layer => {
    let at = layer;
    for (let left = byId.size; at.parentId && left > 0; left -= 1) at = byId.get(at.parentId) ?? { ...at, parentId: null };
    return at;
  };
  const roots = document.layers.filter(({ parentId }) => parentId === null);
  const isWords = (root: Layer): boolean => {
    const own = document.layers.filter((layer) => layer.type === 'raster' && outermost(layer).id === root.id);
    return own.length > 0 && own.every((layer) => layer.text ?? layer.vector);
  };
  const top = roots.filter((root) => root.visible && root.opacity > 0 && !isWords(root)).at(-1);
  if (!top) return null;
  const above = new Set(roots.slice(roots.indexOf(top) + 1).map(({ id }) => id));
  return { document, top, seen: above.size ? { ...document, layers: document.layers.filter((layer) => !above.has(outermost(layer).id)) } : document };
}

export const readSmall = (compositor: Compositor, { seen }: SeenPhoto, edge: number, signal: AbortSignal): Promise<ReadbackPixels | null> => readPixelOnlyDocumentOutput(
  'editor-composite-readback', seen, (target) => compositor.captureCompositeSampleAsync(target, edge, signal, undefined, true));

export const readWhole = (compositor: Compositor, { seen }: SeenPhoto, signal: AbortSignal): Promise<ReadbackPixels | null> => readPixelOnlyDocumentOutput(
  'editor-composite-readback', seen, (target) => readCompositeStrips(compositor, target, signal));

/** Whether cropping the canvas only moves its layers. A canvas mask would have to be cut as well, which this window does not do. */
export function cropMovesOnlyLayers(document: Document): boolean {
  const plan = planDocumentGeometry(document, { kind: 'crop', x: 0, y: 0, width: Math.max(1, document.width - 1), height: Math.max(1, document.height - 1) });
  return plan.kind === 'planned' && planDocumentGeometryResources(plan).beforePlan.length === 0;
}
