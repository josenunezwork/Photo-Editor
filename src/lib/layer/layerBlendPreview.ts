import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { BlendMode } from '@/model/types';

/**
 * Sentinel held by preview controllers before their first transient render.
 * The first revision returned by `nextTransientRenderRevision` is -2 because
 * the compositor reserves -1 for ordinary cache invalidation.
 */
export const INITIAL_TRANSIENT_RENDER_REVISION = -1;

export interface LayerBlendPreview {
  documentId: string;
  baseRevision: number;
  layerId: string;
  layerIds?: readonly string[];
  source?: WeakRef<Document>;
  blendMode: BlendMode;
  renderRevision: number;
}

export function isTransientRenderRevision(revision: number): boolean {
  return Number.isSafeInteger(revision) && revision <= -2;
}

/**
 * The revision for a view that ignores live-preview ticks: every tick of one drag reads the same, so a
 * selector built on it does not re-render its panel on each pointer move.
 */
export function heldRenderRevision(revision: number): number {
  return isTransientRenderRevision(revision) ? -2 : revision;
}

function previewTarget(
  document: Document,
  layerIds: readonly string[],
  blendMode: BlendMode,
): Layer[] | null {
  const ids = new Set(layerIds);
  if (!document.activeLayerId || !ids.has(document.activeLayerId)
    || layerIds.length === 0 || ids.size !== layerIds.length) {
    return null;
  }
  const targets = document.layers.filter((layer) => ids.has(layer.id));
  if (targets.length !== ids.size || targets.some((layer) => layer.type === 'adjustment'
    || (blendMode === 'pass-through' && layer.type !== 'group'))) {
    return null;
  }
  const changed = targets.filter((layer) => layer.blendMode !== blendMode);
  return changed.length > 0 ? changed : null;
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

export function createLayerBlendPreview(
  document: Document,
  layerId: string | readonly string[],
  blendMode: BlendMode,
  renderRevision: number,
): LayerBlendPreview | null {
  if (
    !isTransientRenderRevision(renderRevision)
    || !previewTarget(document, typeof layerId === 'string' ? [layerId] : layerId, blendMode)
  ) {
    return null;
  }

  return {
    documentId: document.id,
    baseRevision: document.revision,
    layerId: typeof layerId === 'string' ? layerId : document.activeLayerId!,
    ...(typeof layerId === 'string' ? {} : { layerIds: [...layerId], source: new WeakRef(document) }),
    blendMode,
    renderRevision,
  };
}

export function layerBlendPreviewMatches(
  preview: LayerBlendPreview | null,
  document: Document,
  layerId: string | readonly string[],
  blendMode: BlendMode,
): boolean {
  return preview !== null
    && preview.documentId === document.id
    && preview.baseRevision === document.revision
    && (typeof layerId === 'string'
      ? preview.layerId === layerId && preview.layerIds === undefined
      : preview.source?.deref() === document && preview.layerIds?.length === layerId.length
        && preview.layerIds.every((id, index) => id === layerId[index]))
    && preview.blendMode === blendMode
    && isTransientRenderRevision(preview.renderRevision)
    && previewTarget(document, typeof layerId === 'string' ? [layerId] : layerId, blendMode) !== null;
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
    || (preview.source !== undefined && preview.source.deref() !== document)
    || !isTransientRenderRevision(preview.renderRevision)
  ) {
    return document;
  }

  const targets = previewTarget(document, preview.layerIds ?? [preview.layerId], preview.blendMode);
  if (!targets) {
    return document;
  }

  const targetIds = new Set(targets.map((layer) => layer.id));
  const layers = document.layers.map((layer) => targetIds.has(layer.id)
    ? { ...layer, blendMode: preview.blendMode } : layer);

  return {
    ...document,
    layers,
    revision: preview.renderRevision,
  };
}
