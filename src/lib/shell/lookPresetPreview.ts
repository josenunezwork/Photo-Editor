import {
  instantiateOpPresetNodes,
  opPresetInstanceKey,
  type LookPhotoAdaptation,
  type OpPreset,
} from '@/engine/ops/presets';
import { lookNodes, replaceLook } from '@/lib/effect/lookOnLayer';
import { isTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { addAdjustments } from '@/model/AdjustmentArea';
import type { Document } from '@/model/Document';
import { findLayerById, type Layer } from '@/model/Layer';

export interface LookPresetPreview {
  baseRevision: number;
  documentId: string;
  layerId: string;
  nodes: AdjustmentNode[];
  presetId: string;
  presetLabel: string;
  presetSignature: string;
  renderRevision: number;
  /** Set when shown from the Looks grid: it takes the place of the Look on the layer. */
  strength: number | undefined;
}

export interface LookPresetPreviewSummary {
  nodeCount: number;
  presetId: string;
  presetLabel: string;
}

export type LookPresetPreviewRequest =
  | { kind: 'show'; layerId: string; preset: OpPreset; /** 0..1, from the Looks grid: the preset takes the place of the Look on. Omitted: on top, in full. */ strength?: number }
  | { kind: 'hide'; layerId: string; presetId: string }
  | { kind: 'clear' };

function previewTarget(document: Document, layerId: string): Layer | null {
  if (document.activeLayerId !== layerId) {
    return null;
  }

  const layer = findLayerById(document.layers, layerId) ?? null;
  return layer?.type === 'group' ? null : layer;
}

function presetSignature(preset: OpPreset): string {
  try {
    return JSON.stringify([preset.label, preset.nodes]);
  } catch {
    return preset.id + ':' + preset.label + ':' + preset.nodes.length.toString();
  }
}

export function createLookPresetPreview(
  document: Document,
  layerId: string,
  preset: OpPreset,
  renderRevision: number,
  adaptation?: LookPhotoAdaptation | null,
  strength?: number,
): LookPresetPreview | null {
  if (!isTransientRenderRevision(renderRevision) || !previewTarget(document, layerId)) {
    return null;
  }

  const nodes = strength === undefined
    ? instantiateOpPresetNodes(preset, opPresetInstanceKey(document.id, document.revision, layerId, preset.id), adaptation)
    : lookNodes(document, layerId, preset, adaptation ?? null, strength);

  if (nodes.length === 0) {
    return null;
  }

  return {
    baseRevision: document.revision,
    documentId: document.id,
    layerId,
    nodes,
    presetId: preset.id,
    presetLabel: preset.label,
    presetSignature: presetSignature(preset),
    renderRevision,
    strength,
  };
}

export function lookPresetPreviewMatches(
  preview: LookPresetPreview | null,
  document: Document,
  layerId: string,
  preset: OpPreset,
  strength?: number,
): boolean {
  return preview !== null
    && preview.documentId === document.id
    && preview.baseRevision === document.revision
    && preview.layerId === layerId
    && preview.presetId === preset.id
    && preview.presetSignature === presetSignature(preset)
    && preview.strength === strength
    && isTransientRenderRevision(preview.renderRevision)
    && previewTarget(document, layerId) !== null;
}

export function lookPresetPreviewSummary(preview: LookPresetPreview): LookPresetPreviewSummary {
  return {
    nodeCount: preview.nodes.length,
    presetId: preview.presetId,
    presetLabel: preview.presetLabel,
  };
}

/** Derive a compositor-only document; stale metadata is a referential no-op. */
export function documentForLookPresetPreview(
  document: Document,
  preview: LookPresetPreview | null,
): Document {
  if (
    preview === null
    || preview.documentId !== document.id
    || preview.baseRevision !== document.revision
    || preview.nodes.length === 0
    || !isTransientRenderRevision(preview.renderRevision)
  ) {
    return document;
  }

  const target = previewTarget(document, preview.layerId);
  if (!target) {
    return document;
  }

  const added = preview.strength === undefined
    ? addAdjustments(document, target.id, preview.nodes)
    : replaceLook(document, target.id, preview.nodes, preview.presetLabel);
  return added.ok ? { ...added.document, revision: preview.renderRevision } : document;
}
