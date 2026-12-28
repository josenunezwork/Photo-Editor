import { cloneParamValue, splitOpVersionedParams, stableParamHash } from '@/engine/ops/registry';
import { BLOOD_BLOTCHES_PARAM } from '@/engine/ops/smoothSkin';
import { startSpecs, type PhotoSize } from '@/lib/effect/patternSize';
import { isSeedLocked } from '@/lib/effect/seedLock';
import {
  INITIAL_TRANSIENT_RENDER_REVISION,
  isTransientRenderRevision,
  nextTransientRenderRevision,
} from '@/lib/layer/layerBlendPreview';
import {
  pruneUnreferencedLutAssets,
  updateLayer,
  type Document,
} from '@/model/Document';
import { adjustmentUnavailable, type AdjustmentNode, type AdjustmentParamValue } from '@/model/AdjustmentNode';
import type { EffectDropPosition } from '@/model/EditorValueTypes';
import {
  activeLayerOf,
  createId,
  findLayerById,
  layerStyleDefaultParams,
  type Layer,
  type LayerStyle,
} from '@/model/Layer';

export function updateEffect(
  document: Document,
  layerId: string,
  nodeId: string,
  updater: (node: Layer['effects'][number]) => Layer['effects'][number],
): Document {
  return updateLayer(document, layerId, (layer) => {
    let changed = false;
    const effects = layer.effects.map((effect) => {
      if (effect.id !== nodeId) {
        return effect;
      }

      changed = true;
      return updater(effect);
    });

    return changed ? { ...layer, effects } : layer;
  });
}

/**
 * Monotonically decreasing cursor of transient (negative) render revisions.
 * Live-preview ticks (slider/scrub drags) stamp one of these onto the document
 * so the compositor still re-renders each frame (unique revision) while UI that
 * only cares about committed state — e.g. the layer-thumbnail readback — can cheaply
 * detect the transient revision and skip its synchronous GPU work until commit.
 */
let transientRevisionCursor = INITIAL_TRANSIENT_RENDER_REVISION;

export function withTransientRevision(document: Document): Document {
  transientRevisionCursor = nextTransientRenderRevision(transientRevisionCursor);
  return { ...document, revision: transientRevisionCursor };
}

/** Restore a real (positive, monotonic) revision after transient preview ticks. */
export function committedRevisionAfterPreview(after: Document, before: Document): Document {
  return isTransientRenderRevision(after.revision)
    ? { ...after, revision: before.revision + 1 }
    : after;
}

export function setEffectParamValue(
  document: Document,
  layerId: string,
  nodeId: string,
  paramName: string,
  value: AdjustmentParamValue,
): Document {
  return pruneUnreferencedLutAssets(updateEffect(document, layerId, nodeId, (node) => ({
    ...node,
    params: {
      ...node.params,
      [paramName]: value,
    },
  })));
}

export function setEffectOpacityValue(
  document: Document,
  layerId: string,
  nodeId: string,
  value: number,
): Document {
  const clamped = Math.min(1, Math.max(0, value));
  return updateEffect(document, layerId, nodeId, (node) => ({
    ...node,
    opacity: clamped,
  }));
}

export function removeEffect(document: Document, layerId: string, nodeId: string): Document {
  return pruneUnreferencedLutAssets(updateLayer(document, layerId, (layer) => ({ ...layer, effects: layer.effects.filter((effect) => effect.id !== nodeId) })));
}

/** The parameters Reset gives this node: where a new one starts on this photo. */
function effectResetParams(node: AdjustmentNode, photo: PhotoSize): AdjustmentNode['params'] {
  const params: AdjustmentNode['params'] = {};

  for (const spec of startSpecs(node.type, photo)) {
    // A locked seed is the one value Reset keeps: the person pinned it so the look stays reproducible.
    params[spec.name] = spec.name === 'seed' && isSeedLocked(node.id) && typeof node.params.seed === 'number'
      ? node.params.seed : cloneParamValue(spec.defaultValue);
  }
  // Reset returns the settings, not an older rule or per-photo fitted map: hidden versioned settings and detected blotches stay.
  Object.assign(params, splitOpVersionedParams(node.type, node.params).versioned);
  if (node.type === 'smooth-skin' && BLOOD_BLOTCHES_PARAM in node.params) {
    params[BLOOD_BLOTCHES_PARAM] = cloneParamValue(node.params[BLOOD_BLOTCHES_PARAM]!);
  }
  return params;
}

/** Whether Reset would leave this node as it is; the Reset button and the reset itself ask the same question. */
export function effectAtDefaults(node: AdjustmentNode, photo: PhotoSize): boolean {
  const params = effectResetParams(node, photo);
  return (node.opacity ?? 1) === 1
    && Object.keys(node.params).length === Object.keys(params).length
    && stableParamHash(node.params) === stableParamHash(params);
}

export function resetEffectParamsValue(document: Document, layerId: string, nodeId: string): Document {
  const node = findLayerEffect(document, layerId, nodeId);

  if (!node || effectAtDefaults(node, document)) {
    return document;
  }

  const params = effectResetParams(node, document);

  return pruneUnreferencedLutAssets(updateEffect(document, layerId, nodeId, (effect) => ({ ...effect, opacity: 1, params })));
}

export function resetLayerStyleParamsValue(document: Document, layerId: string, styleId: string): Document {
  const layer = findLayerById(document.layers, layerId);
  const style = layer?.styles.find((candidate) => candidate.id === styleId);

  if (!layer || !style) {
    return document;
  }

  const defaults = layerStyleDefaultParams(style.type);
  const defaultKeys = Object.keys(defaults);
  const paramsAtDefault =
    Object.keys(style.params).length === defaultKeys.length &&
    defaultKeys.every((key) => style.params[key] === defaults[key]);

  if (paramsAtDefault) {
    return document;
  }

  return updateLayer(document, layerId, (current) => ({
    ...current,
    styles: current.styles.map((candidate) => (
      candidate.id === styleId ? { ...candidate, params: defaults } : candidate
    )),
  }));
}

function cloneEffectNode(node: AdjustmentNode): AdjustmentNode {
  return {
    ...node,
    id: createId('node'),
    params: JSON.parse(JSON.stringify(node.params)) as AdjustmentNode['params'],
  };
}

export function duplicateEffectNode(
  document: Document,
  layerId: string,
  nodeId: string,
): { document: Document; node: AdjustmentNode } | null {
  const layer = findLayerById(document.layers, layerId);
  const nodeIndex = layer?.effects.findIndex((effect) => effect.id === nodeId) ?? -1;

  if (!layer || nodeIndex < 0) {
    return null;
  }

  const sourceNode = layer.effects[nodeIndex];

  if (!sourceNode) {
    return null;
  }

  const duplicate = cloneEffectNode(sourceNode);
  const nextDocument = updateLayer(document, layerId, (current) => {
    const effects = [...current.effects];
    effects.splice(nodeIndex + 1, 0, duplicate);
    return { ...current, effects };
  });

  return { document: nextDocument, node: duplicate };
}

export function setEffectStackEnabledValue(document: Document, layerId: string, enabled: boolean): Document {
  const layer = findLayerById(document.layers, layerId);

  if (!layer || layer.effects.length === 0 || layer.effects.every((effect) => effect.enabled === enabled)) {
    return document;
  }
  if (enabled && layer.effects.every(adjustmentUnavailable)) {
    return document;
  }

  return updateLayer(document, layerId, (current) => ({
    ...current,
    effects: current.effects.map((effect) => (
      effect.enabled === enabled || (enabled && adjustmentUnavailable(effect))
        ? effect
        : { ...effect, enabled }
    )),
  }));
}

function cloneLayerStyle(style: LayerStyle): LayerStyle {
  return {
    ...style,
    id: createId('style'),
    params: JSON.parse(JSON.stringify(style.params)) as LayerStyle['params'],
  };
}

export function duplicateLayerStyleInActiveLayer(
  document: Document,
  styleId: string,
): { document: Document; style: LayerStyle } | null {
  const layer = activeLayerOf(document);
  const styleIndex = layer?.styles.findIndex((style) => style.id === styleId) ?? -1;

  if (!layer || layer.type === 'group' || styleIndex < 0) {
    return null;
  }

  const sourceStyle = layer.styles[styleIndex];

  if (!sourceStyle) {
    return null;
  }

  const duplicate = cloneLayerStyle(sourceStyle);
  const nextDocument = updateLayer(document, layer.id, (current) => {
    const styles = [...current.styles];
    styles.splice(styleIndex + 1, 0, duplicate);
    return { ...current, styles };
  });

  return { document: nextDocument, style: duplicate };
}

export function setLayerStylesEnabledValue(document: Document, layerId: string, enabled: boolean): Document {
  const layer = findLayerById(document.layers, layerId);

  if (!layer || layer.styles.length === 0 || layer.styles.every((style) => style.enabled === enabled)) {
    return document;
  }

  return updateLayer(document, layerId, (current) => ({
    ...current,
    styles: current.styles.map((style) => style.enabled === enabled ? style : { ...style, enabled }),
  }));
}

function reorderInsertIndex(
  fromIndex: number,
  toIndex: number,
  position: EffectDropPosition | undefined,
): number {
  if (!position) {
    return toIndex;
  }

  const insertIndex = position === 'below' ? toIndex + 1 : toIndex;
  return fromIndex < insertIndex ? insertIndex - 1 : insertIndex;
}

export function reorderLayerStyle(
  document: Document,
  layerId: string,
  styleId: string,
  targetStyleId: string,
  position?: EffectDropPosition,
): Document {
  if (styleId === targetStyleId) {
    return document;
  }

  const layer = findLayerById(document.layers, layerId);
  const fromIndex = layer?.styles.findIndex((style) => style.id === styleId) ?? -1;
  const toIndex = layer?.styles.findIndex((style) => style.id === targetStyleId) ?? -1;

  if (!layer || fromIndex < 0 || toIndex < 0) {
    return document;
  }

  const insertIndex = reorderInsertIndex(fromIndex, toIndex, position);

  if (insertIndex === fromIndex) {
    return document;
  }

  const styles = [...layer.styles];
  const [style] = styles.splice(fromIndex, 1);

  if (!style) {
    return document;
  }

  styles.splice(insertIndex, 0, style);
  return updateLayer(document, layerId, (current) => ({ ...current, styles }));
}

export function reorderEffect(
  document: Document,
  layerId: string,
  nodeId: string,
  targetNodeId: string,
  position?: EffectDropPosition,
): Document {
  if (nodeId === targetNodeId) {
    return document;
  }

  const layer = findLayerById(document.layers, layerId);
  const fromIndex = layer?.effects.findIndex((effect) => effect.id === nodeId) ?? -1;
  const toIndex = layer?.effects.findIndex((effect) => effect.id === targetNodeId) ?? -1;

  if (!layer || fromIndex < 0 || toIndex < 0) {
    return document;
  }

  const insertIndex = reorderInsertIndex(fromIndex, toIndex, position);

  if (insertIndex === fromIndex) {
    return document;
  }

  const effects = [...layer.effects];
  const [effect] = effects.splice(fromIndex, 1);

  if (!effect) {
    return document;
  }

  effects.splice(insertIndex, 0, effect);
  return updateLayer(document, layerId, (current) => ({ ...current, effects }));
}

export function findLayerEffect(document: Document, layerId: string, nodeId: string) {
  return findLayerById(document.layers, layerId)?.effects.find((effect) => effect.id === nodeId) ?? null;
}
