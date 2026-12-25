import type { Document as EditorDocument } from '@/model/Document';
import type { ToolId } from '@/model/EditorValueTypes';
import { activeLayerOf, type Layer } from '@/model/Layer';

import type { CanvasThing } from './canvasContextMenu';
import { layersAtDocumentPoint, movePressAt, nearestGuideAtPoint } from './hooks/gestureGeometry';

interface CanvasThingRequest {
  readonly document: EditorDocument;
  readonly point: { readonly x: number; readonly y: number };
  readonly tool: ToolId;
  readonly autoSelect: 'off' | 'layer' | 'group';
  readonly selectedLayerIds: readonly string[];
  /** A mask is being painted, or a crop or transform is open: the current layer stays the current layer. */
  readonly keepLayer: boolean;
  /** Guides answer the pointer here, as they would answer a press. */
  readonly guidesLive: boolean;
  readonly zoom: number;
}

function layerKind(document: EditorDocument, layer: Layer): Exclude<CanvasThing['kind'], 'guide' | 'selection' | 'layers' | 'canvas'> {
  if (layer.type !== 'raster') return layer.type === 'group' ? 'group' : 'adjustment';
  if (layer.text) return 'text';
  if (layer.vector) return 'shape';
  return document.layers.length === 1 ? 'photo' : 'layer';
}

/**
 * What a right-click is about, and the layers under it. The rows run commands that act on the current layer, so a
 * layer named here is either current already or comes back as `activate`. Only the tools whose press picks a layer up
 * change the current one: with a brush in hand a right-click must not send the next stroke to another layer.
 */
export function canvasThingAt(request: CanvasThingRequest): { readonly thing: CanvasThing; readonly layerIds: string[]; readonly activate: string | null } {
  const { document, point, selectedLayerIds } = request;
  const current = activeLayerOf(document);
  // The Free Transform frame reaches past the photo and lies over a selection: a right-click there is about the framed layer.
  const framed = request.tool === 'transform' && current !== null;
  const inside = point.x >= 0 && point.y >= 0 && point.x < document.width && point.y < document.height;
  if (!inside && !framed) return { thing: { kind: 'canvas' }, layerIds: [], activate: null };
  const hits = inside ? layersAtDocumentPoint(document, point, request.zoom) : [];
  const found = (thing: CanvasThing, activate: string | null = null) => ({ thing, layerIds: hits.map((layer) => layer.id), activate });

  const guide = request.guidesLive ? nearestGuideAtPoint(document.guides, point, request.zoom) : null;
  if (guide) return found({ kind: 'guide', guideId: guide.id });

  const { selection } = document;
  if (!framed && selection && (selection.data[Math.floor(point.y) * selection.width + Math.floor(point.x)] ?? 0) >= 0.5) return found({ kind: 'selection' });
  if (!framed && hits.length === 0) return found({ kind: 'canvas' });

  let target = current;
  if (!request.keepLayer && request.tool === 'move' && request.autoSelect !== 'off') {
    // Asked as if no layer were picked: a press may reach a picked layer through a locked one, but a menu names what is seen.
    const press = movePressAt({ ...document, activeLayerId: null }, point, request.autoSelect, [], request.zoom);
    target = press.lockedOnTop ?? press.target ?? hits[0] ?? current;
  } else if (!request.keepLayer && request.tool === 'text') {
    target = hits.find((layer) => layer.text) ?? current;
  }
  if (!target) return found({ kind: 'canvas' });
  const activate = target.id === current?.id ? null : target.id;
  if (selectedLayerIds.length > 1 && selectedLayerIds.includes(target.id)) return found({ kind: 'layers' }, activate);
  return found({ kind: layerKind(document, target), layerId: target.id }, activate);
}
