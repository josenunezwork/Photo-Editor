import { instantiateOpPresetNodes, opPresetInstanceKey, type OpPreset } from '@/engine/ops/presets';
import { shiftGuidesForCanvas } from '@/lib/shell/guides';
import { flipGuides, rotateGuides90 } from '@/lib/shell/guides';
import { flipLayoutFrames, normalizeLayoutFrames, rotateLayoutFrames90, shiftLayoutFramesForCanvas } from '@/model/LayoutFrame';
import { addAdjustments, rebaseAdjustmentAreas, remapAdjustmentAreas, unitRectMap, UNIT_FLIP_HORIZONTAL, UNIT_FLIP_VERTICAL, UNIT_TURN_CLOCKWISE, UNIT_TURN_COUNTERCLOCKWISE } from '@/model/AdjustmentArea';
import { type Document } from '@/model/Document';
import { type Layer } from '@/model/Layer';
import type { CanvasAnchor } from '@/model/EditorValueTypes';
import { reorientLayerMask } from '@/lib/document/documentReorientation';
import { translateLayerQuad } from '@/lib/layer/layerQuad';

import type { AgentDocumentGeometryOperationV1 } from './agentRecipeActions';
import type { LookPresetSnapshotV1 } from '@/lib/automation/project/lookPresetSnapshots';

const ANCHOR_FACTORS: Record<CanvasAnchor, readonly [number, number]> = {
  'top-left': [0, 0], top: [0.5, 0], 'top-right': [1, 0], left: [0, 0.5], center: [0.5, 0.5], right: [1, 0.5],
  'bottom-left': [0, 1], bottom: [0.5, 1], 'bottom-right': [1, 1],
};

function unbumped(document: Document, revision: number): Document {
  return { ...document, revision };
}

/**
 * Whether a look or a group has a mask. That mask is stored at the size of the canvas, and `buildResizedCanvasDocumentV1`
 * changes only the document, so the mask would be drawn stretched. Its callers refuse instead.
 */
export function hasCanvasSizedMaskV1(document: Document): boolean {
  return document.layers.some(layer => layer.type !== 'raster' && layer.hasMask);
}

/** Pure canonical resize used by both the legacy command and Agent transaction. */
export function buildResizedCanvasDocumentV1(document: Document, width: number, height: number, anchor: CanvasAnchor): Document {
  if (document.width === width && document.height === height) return document;
  const factors = ANCHOR_FACTORS[anchor];
  const offset = { x: Math.round((width - document.width) * factors[0]), y: Math.round((height - document.height) * factors[1]) };
  // A group's and an adjustment layer's areas stay on the picture while the canvas around it changes.
  const areas = (layer: Layer) => rebaseAdjustmentAreas(layer.effects, unitRectMap(offset.x, offset.y, document.width, document.height), unitRectMap(0, 0, width, height));
  return {
    ...document,
    width,
    height,
    guides: shiftGuidesForCanvas(document.guides, offset, { width, height }),
    annotations: document.annotations.flatMap((annotation) => {
      const x = annotation.x + offset.x;
      const y = annotation.y + offset.y;
      return x < 0 || y < 0 || x > width || y > height ? [] : [{ ...annotation, x, y }];
    }),
    layoutFrames: shiftLayoutFramesForCanvas(document.layoutFrames, offset, { w: width, h: height }),
    layers: document.layers.map((layer) => layer.type === 'group'
      ? { ...layer, sourceSize: { w: width, h: height }, size: { w: width, h: height }, effects: areas(layer) }
      : layer.type === 'adjustment'
        ? { ...layer, offset: { x: 0, y: 0 }, sourceSize: { w: width, h: height }, size: { w: width, h: height }, effects: areas(layer) }
        : {
          ...layer,
          offset: { x: layer.offset.x + offset.x, y: layer.offset.y + offset.y },
          ...(layer.quad ? { quad: translateLayerQuad(layer.quad, offset.x, offset.y) } : {}),
        }),
    selection: document.selection && document.selection.width === width && document.selection.height === height ? document.selection : null,
  };
}

/** Pure counterpart of the editor's native whole-document geometry commands. */
export function buildDocumentGeometryDocumentV1(document: Document, operation: AgentDocumentGeometryOperationV1): Document {
  if (operation === 'flip-horizontal' || operation === 'flip-vertical') {
    const horizontal = operation === 'flip-horizontal';
    return {
      ...document,
      guides: flipGuides(document.guides, horizontal ? 'horizontal' : 'vertical', { width: document.width, height: document.height }),
      layoutFrames: flipLayoutFrames(document.layoutFrames, horizontal ? 'horizontal' : 'vertical', { w: document.width, h: document.height }),
      layers: document.layers.map((layer) => reorientLayerMask(layer, {
        ...layer,
        offset: horizontal
          ? { ...layer.offset, x: document.width - layer.offset.x - layer.size.w }
          : { ...layer.offset, y: document.height - layer.offset.y - layer.size.h },
        rotation: -layer.rotation,
        effects: remapAdjustmentAreas(layer.effects, horizontal ? UNIT_FLIP_HORIZONTAL : UNIT_FLIP_VERTICAL),
      }, operation)),
    };
  }
  const clockwise = operation === 'rotate-90-cw';
  return {
    ...document,
    width: document.height,
    height: document.width,
    guides: rotateGuides90(document.guides, clockwise, { width: document.width, height: document.height }),
    layoutFrames: normalizeLayoutFrames(rotateLayoutFrames90(document.layoutFrames, clockwise, { w: document.width, h: document.height }), { w: document.height, h: document.width }),
    layers: document.layers.map((layer) => reorientLayerMask(layer, {
      ...layer,
      sourceSize: { w: layer.sourceSize.h, h: layer.sourceSize.w },
      size: { w: layer.size.h, h: layer.size.w },
      effects: remapAdjustmentAreas(layer.effects, clockwise ? UNIT_TURN_CLOCKWISE : UNIT_TURN_COUNTERCLOCKWISE),
      offset: clockwise
        ? { x: document.height - layer.offset.y - layer.size.h, y: layer.offset.x }
        : { x: layer.offset.y, y: document.width - layer.offset.x - layer.size.w },
    }, operation)),
  };
}

/** The store owns revision advancement; Agent commit APIs require this unbumped shape. */
export function buildPortableLookDocumentV1(document: Document, layer: Layer, snapshot: LookPresetSnapshotV1): Document | null {
  const preset: OpPreset = {
    id: snapshot.id,
    label: snapshot.label,
    // Snapshot materialization is descriptor-safe; preserve the audited values without JSON serialization.
    nodes: snapshot.nodes.map((node) => ({ type: node.type, params: node.params, opacity: node.opacity, enabled: node.enabled })),
  };
  const nodes = instantiateOpPresetNodes(preset, opPresetInstanceKey(document.id, document.revision, layer.id, preset.id));
  if (nodes.length === 0) return null;
  const added = addAdjustments(document, layer.id, nodes);
  return added.ok ? unbumped(added.document, document.revision) : null;
}
