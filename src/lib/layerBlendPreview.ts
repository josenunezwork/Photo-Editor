import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { BlendMode } from '@/model/types';

/**
 * Sentinel held by preview controllers before their first transient render.
 * The first revision returned by `nextLayerBlendPreviewRevision` is -2 because
 * the compositor reserves -1 for ordinary cache invalidation.
 */
export const INITIAL_TRANSIENT_RENDER_REVISION = -1;
export const INITIAL_LAYER_BLEND_PREVIEW_REVISION = INITIAL_TRANSIENT_RENDER_REVISION;

export interface LayerBlendPreview {
  documentId: string;
  baseRevision: number;
  layerId: string;
  blendMode: BlendMode;
  renderRevision: number;
}

export function isTransientRenderRevision(revision: number): boolean {
  return Number.isSafeInteger(revision) && revision <= -2;
}

function previewTarget(
  document: Document,
  layerId: string,
  blendMode: BlendMode,
): Layer | null {
  if (document.activeLayerId !== layerId) {
    return null;
  }

  const layer = document.layers.find((candidate) => candidate.id === layerId);
  if (
    !layer
    || layer.type === 'adjustment'
    || layer.blendMode === blendMode
    || (blendMode === 'pass-through' && layer.type !== 'group')
  ) {
    return null;
  }

  return layer;
}

/**
 * Returns strictly decreasing, safe negative revisions for transient renders.
 * Invalid input or exhaustion resets the sequence to its first emitted value.
 */
export function nextTransientRenderRevision(currentRevision: number): number {
  if (
    !Number.isSafeInteger(currentRevision)
    || currentRevision >= INITIAL_TRANSIENT_RENDER_REVISION
    || currentRevision === Number.MIN_SAFE_INTEGER
  ) {
    return -2;
  }

  return currentRevision - 1;
}

export const nextLayerBlendPreviewRevision = nextTransientRenderRevision;

export function createLayerBlendPreview(
  document: Document,
  layerId: string,
  blendMode: BlendMode,
  renderRevision: number,
): LayerBlendPreview | null {
  if (
    !isTransientRenderRevision(renderRevision)
    || !previewTarget(document, layerId, blendMode)
  ) {
    return null;
  }

  return {
    documentId: document.id,
    baseRevision: document.revision,
    layerId,
    blendMode,
    renderRevision,
  };
}

export function layerBlendPreviewMatches(
  preview: LayerBlendPreview | null,
  document: Document,
  layerId: string,
  blendMode: BlendMode,
): boolean {
  return preview !== null
    && preview.documentId === document.id
    && preview.baseRevision === document.revision
    && preview.layerId === layerId
    && preview.blendMode === blendMode
    && isTransientRenderRevision(preview.renderRevision)
    && previewTarget(document, layerId, blendMode) !== null;
}

/**
 * Derives a compositor-only document while preserving every canonical object.
 * Invalid or stale preview metadata is a referential no-op.
 */
export function documentForLayerBlendPreview(
  document: Document,
  preview: LayerBlendPreview | null,
): Document {
  if (
    preview === null
    || preview.documentId !== document.id
    || preview.baseRevision !== document.revision
    || !isTransientRenderRevision(preview.renderRevision)
  ) {
    return document;
  }

  const target = previewTarget(document, preview.layerId, preview.blendMode);
  if (!target) {
    return document;
  }

  const targetIndex = document.layers.indexOf(target);
  const layers = [...document.layers];
  layers[targetIndex] = { ...target, blendMode: preview.blendMode };

  return {
    ...document,
    layers,
    revision: preview.renderRevision,
  };
}
