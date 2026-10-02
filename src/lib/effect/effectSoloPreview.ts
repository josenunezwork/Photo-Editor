import { getOpDefinition, hasOp } from '@/engine/ops/registry';
import { isTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import { findLayerById, type Layer } from '@/model/Layer';

import { EFFECT_SOLO_UNAVAILABLE_LUT_COPY } from './effectSoloPreviewCopy';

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

export function effectSoloControlMeta(
  layer: Pick<Layer, 'effects' | 'name'>,
  nodeId: string | null,
  active: boolean,
): EffectSoloControlMeta {
  const matches = nodeId ? layer.effects.filter((effect) => effect.id === nodeId) : [];
  const node = matches.length === 1 ? matches[0] ?? null : null;
  if (nodeId && matches.length > 1) {
    return {
      ariaLabel: 'Solo preview unavailable because this effect id is duplicated',
      disabled: true,
      tooltip: 'This loaded stack contains duplicate effect ids · repair the stack before using Solo preview',
    };
  }

  if (node && !hasOp(node.type)) {
    return {
      ariaLabel: 'Solo preview unavailable for this unsupported effect',
      disabled: true,
      tooltip: 'This loaded effect is not supported by the current editor and cannot be soloed',
    };
  }

  if (!node) {
    return {
      ariaLabel: 'Select an effect to use Solo preview',
      disabled: true,
      tooltip: 'Select an effect to preview it without the rest of this layer effect stack',
    };
  }

  const label = getOpDefinition(node.type).label;
  const bypassedEnabledCount = layer.effects.filter((effect) => effect.id !== node.id && effect.enabled).length;

  if (active) {
    return {
      ariaLabel: 'Exit ' + label + ' solo preview',
      disabled: false,
      tooltip: 'Exit ' + label + ' solo preview · Esc restores the full effect stack',
    };
  }

  if (node.disabledReason === 'missing-lut-asset' && !node.enabled) {
    return {
      ...EFFECT_SOLO_UNAVAILABLE_LUT_COPY,
      disabled: true,
    };
  }

  if (node.enabled && bypassedEnabledCount === 0) {
    return {
      ariaLabel: label + ' is already the only active effect on ' + layer.name,
      disabled: true,
      tooltip: label + ' is already the only active effect on ' + layer.name,
    };
  }

  const bypassCopy = bypassedEnabledCount === 0
    ? ' without changing history'
    : ' and bypass ' + bypassedEnabledCount.toString() + ' other active '
      + (bypassedEnabledCount === 1 ? 'effect' : 'effects') + ' without changing history';

  return {
    ariaLabel: 'Solo preview ' + label + ' effect',
    disabled: false,
    tooltip: 'Solo ' + label + ' · temporarily ' + (node.enabled ? 'show it alone' : 'enable it') + bypassCopy,
  };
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
    nodeLabel: getOpDefinition(candidate.node.type).label,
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
