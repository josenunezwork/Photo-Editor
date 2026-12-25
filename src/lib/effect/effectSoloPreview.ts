import { hasOp } from '@/engine/ops/registry';
import { effectName } from '@/lib/effect/effectName';
import { isTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import { findLayerById, type Layer } from '@/model/Layer';


export interface EffectSoloTarget {
  documentId: string;
  layerId: string;
  nodeId: string;
}

export interface EffectSoloPreview extends EffectSoloTarget {
  baseRevision: number;
  bypassedEnabledCount: number;
  nodeLabel: string;
  renderRevision: number;
  targetWasEnabled: boolean;
  totalNodeCount: number;
}

export interface EffectSoloPreviewSummary {
  bypassedEnabledCount: number;
  layerId: string;
  nodeId: string;
  nodeLabel: string;
  targetWasEnabled: boolean;
  totalNodeCount: number;
}

export interface EffectSoloControlMeta {
  ariaLabel: string;
  disabled: boolean;
  tooltip: string;
}

interface SoloCandidate {
  bypassedEnabledCount: number;
  layer: Layer;
  node: AdjustmentNode;
}

function soloCandidate(document: Document, target: EffectSoloTarget): SoloCandidate | null {
  if (target.documentId !== document.id || target.layerId !== document.activeLayerId) {
    return null;
  }

  const layer = findLayerById(document.layers, target.layerId) ?? null;
  if (!layer) {
    return null;
  }

  const matches = layer.effects.filter((effect) => effect.id === target.nodeId);
  const node = matches.length === 1 ? matches[0] ?? null : null;
  if (!node || !hasOp(node.type)) {
    return null;
  }

  return {
    bypassedEnabledCount: layer.effects.filter((effect) => effect.id !== node.id && effect.enabled).length,
    layer,
    node,
  };
}

export function effectSoloTargetAvailable(document: Document, target: EffectSoloTarget): boolean {
  const candidate = soloCandidate(document, target);
  return candidate !== null && (!candidate.node.enabled || candidate.bypassedEnabledCount > 0);
}

export function effectSoloOwnsEscape(key: string, target: EffectSoloTarget | null): boolean {
  return key === 'Escape' && target !== null;
}

export function createEffectSoloPreview(
  document: Document,
  target: EffectSoloTarget,
  renderRevision: number,
): EffectSoloPreview | null {
  const candidate = soloCandidate(document, target);
  if (
    !candidate
    || !isTransientRenderRevision(renderRevision)
    || (candidate.node.enabled && candidate.bypassedEnabledCount === 0)
  ) {
    return null;
  }

  return {
    ...target,
    baseRevision: document.revision,
    bypassedEnabledCount: candidate.bypassedEnabledCount,
    nodeLabel: effectName(candidate.node),
    renderRevision,
    targetWasEnabled: candidate.node.enabled,
    totalNodeCount: candidate.layer.effects.length,
  };
}

export function effectSoloPreviewMatches(
  preview: EffectSoloPreview | null,
  document: Document,
  target: EffectSoloTarget,
): boolean {
  return preview !== null
    && preview.documentId === target.documentId
    && preview.layerId === target.layerId
    && preview.nodeId === target.nodeId
    && preview.baseRevision === document.revision
    && isTransientRenderRevision(preview.renderRevision)
    && effectSoloTargetAvailable(document, target);
}

export function effectSoloPreviewSummary(preview: EffectSoloPreview): EffectSoloPreviewSummary {
  return {
    bypassedEnabledCount: preview.bypassedEnabledCount,
    layerId: preview.layerId,
    nodeId: preview.nodeId,
    nodeLabel: preview.nodeLabel,
    targetWasEnabled: preview.targetWasEnabled,
    totalNodeCount: preview.totalNodeCount,
  };
}

/** Derive a compositor-only single-node stack; stale metadata is a referential no-op. */
export function documentForEffectSoloPreview(
  document: Document,
  preview: EffectSoloPreview | null,
): Document {
  if (
    preview === null
    || preview.documentId !== document.id
    || preview.baseRevision !== document.revision
    || !isTransientRenderRevision(preview.renderRevision)
  ) {
    return document;
  }

  const target: EffectSoloTarget = {
    documentId: preview.documentId,
    layerId: preview.layerId,
    nodeId: preview.nodeId,
  };
  const candidate = soloCandidate(document, target);
  if (!candidate || (candidate.node.enabled && candidate.bypassedEnabledCount === 0)) {
    return document;
  }

  const targetIndex = document.layers.indexOf(candidate.layer);
  const effects = candidate.layer.effects.map((effect) => {
    const enabled = effect.id === preview.nodeId;
    return effect.enabled === enabled ? effect : { ...effect, enabled };
  });
  const layers = [...document.layers];
  layers[targetIndex] = { ...candidate.layer, effects };

  return {
    ...document,
    layers,
    revision: preview.renderRevision,
  };
}
