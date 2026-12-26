import { insertionIndexAboveClippingRun } from '@/model/LayerClipping';
import { instantiateOpPresetNodes, opPresetInstanceKey, type OpPreset } from '@/engine/ops/presets';
import { shiftGuidesForCanvas } from '@/lib/shell/guides';
import { flipGuides, rotateGuides90 } from '@/lib/shell/guides';
import { flipLayoutFrames, normalizeLayoutFrames, rotateLayoutFrames90, shiftLayoutFramesForCanvas } from '@/model/LayoutFrame';
import { addAdjustments, rebaseAdjustmentAreas, remapAdjustmentAreas, unitRectMap, UNIT_FLIP_HORIZONTAL, UNIT_FLIP_VERTICAL, UNIT_TURN_CLOCKWISE, UNIT_TURN_COUNTERCLOCKWISE } from '@/model/AdjustmentArea';
import { bumpRevision, replaceLayers, type Document } from '@/model/Document';
import { createRasterLayer, createTextContent, findLayerById, type Layer, type TextContent } from '@/model/Layer';
import type { CanvasAnchor } from '@/model/EditorValueTypes';
import { AGENT_DOCUMENT_GRAPH_MAX_EDGE, AGENT_DOCUMENT_GRAPH_MAX_OFFSET, AGENT_DOCUMENT_GRAPH_MAX_ROTATION_DEGREES } from '@/lib/automation/agent/agentDocumentGraphLimits';
import { reorientLayerMask } from '@/lib/document/documentReorientation';
import { translateLayerQuad } from '@/lib/layer/layerQuad';

import type { AgentAddTextLayerV1 } from './agentRecipeActions';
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

export function buildAgentTextLayerV1(document: Document, action: AgentAddTextLayerV1, parentId: string | null): Layer {
  const base = createTextContent(document.width, document.height);
  const text: TextContent = {
    ...base,
    content: action.content,
    align: action.align ?? base.align,
    bold: action.bold ?? base.bold,
    italic: action.italic ?? base.italic,
    color: action.color ?? base.color,
    fontFamily: action.fontFamily ?? base.fontFamily,
    fontSize: action.fontSize ?? base.fontSize,
    // An explicit numeric weight takes precedence over the legacy bold toggle.
    fontWeight: action.fontWeight ?? (action.bold === undefined ? base.fontWeight : action.bold ? 700 : 400),
    fontStretch: action.fontStretch ?? base.fontStretch,
    letterSpacing: action.letterSpacing ?? base.letterSpacing,
    lineHeight: action.lineHeight ?? base.lineHeight,
  };
  const layer = createRasterLayer({ name: 'Agent text', width: document.width, height: document.height, parentId });
  layer.text = text;
  return layer;
}

export function buildAddTextLayerDocumentV1(document: Document, layer: Layer): Document {
  const layers = [...document.layers];
  const insertionIndex = insertionIndexAboveClippingRun(layers, document.activeLayerId, layer.parentId);
  layers.splice(insertionIndex, 0, layer);
  return unbumped(replaceLayers(document, layers, layer.id), document.revision);
}

/** Reject malformed graph output before it reaches a command/history boundary. */
export function isRepresentableAgentRecipeDocumentV1(document: Document): boolean {
  if (!Number.isSafeInteger(document.width) || !Number.isSafeInteger(document.height) || document.width < 1 || document.height < 1
    || document.width > AGENT_DOCUMENT_GRAPH_MAX_EDGE || document.height > AGENT_DOCUMENT_GRAPH_MAX_EDGE || document.layers.length > 256) return false;
  const ids = new Set<string>();
  for (const layer of document.layers) {
    if (!layer.id || ids.has(layer.id) || !Number.isFinite(layer.offset.x) || !Number.isFinite(layer.offset.y)
      || Math.abs(layer.offset.x) > AGENT_DOCUMENT_GRAPH_MAX_OFFSET || Math.abs(layer.offset.y) > AGENT_DOCUMENT_GRAPH_MAX_OFFSET
      || !Number.isFinite(layer.size.w) || !Number.isFinite(layer.size.h) || layer.size.w < 0 || layer.size.h < 0 || layer.size.w > AGENT_DOCUMENT_GRAPH_MAX_EDGE || layer.size.h > AGENT_DOCUMENT_GRAPH_MAX_EDGE
      || !Number.isFinite(layer.sourceSize.w) || !Number.isFinite(layer.sourceSize.h)
      || !Number.isFinite(layer.rotation) || Math.abs(layer.rotation) > AGENT_DOCUMENT_GRAPH_MAX_ROTATION_DEGREES * Math.PI / 180) return false;
    ids.add(layer.id);
  }
  for (const layer of document.layers) {
    const seen = new Set<string>([layer.id]);
    let parentId = layer.parentId;
    while (parentId !== null) {
      if (seen.has(parentId) || !ids.has(parentId)) return false;
      seen.add(parentId);
      parentId = findLayerById(document.layers, parentId)?.parentId ?? null;
    }
  }
  return true;
}

/** Convenience for legacy callers that historically returned a bumped document. */
export function bumpResizedCanvasDocumentV1(document: Document, width: number, height: number, anchor: CanvasAnchor): Document {
  const after = buildResizedCanvasDocumentV1(document, width, height, anchor);
  return after === document ? document : bumpRevision(after);
}
