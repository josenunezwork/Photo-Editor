import type { VectorContent, VectorShape } from '@/model/VectorContent';
import { countVectorAnchors, isVectorPathContent } from '@/model/VectorContent';

/**
 * UI-facing pure helpers for vector layers — the copy and gating rules shared by
 * the status bar, Layers panel, Properties panel, and the Layer menu. Kept out of
 * `src/model/VectorContent.ts` so the model stays presentation-free.
 */

export type VectorLayerKind = 'shape' | 'path';

export interface VectorLayerMetaTarget {
  locked: boolean;
  vector?: VectorContent;
}

/**
 * A "path layer" is one whose every subpath is open — the Pen tool's product.
 * Anything with a closed subpath reads as a shape layer, which is what the Shape
 * tool always produces.
 */
export function vectorLayerKind(content: VectorContent): VectorLayerKind {
  return isVectorPathContent(content) ? 'path' : 'shape';
}

export function vectorLayerKindLabel(content: VectorContent): string {
  return vectorLayerKind(content) === 'path' ? 'Path layer' : 'Shape layer';
}

/** "2 shapes · 9 anchors" — the Properties section summary and the status detail. */
export function vectorContentSummary(content: VectorContent): string {
  const shapes = content.shapes.length;
  const anchors = countVectorAnchors(content);

  return [
    shapes.toString() + ' ' + (shapes === 1 ? 'shape' : 'shapes'),
    anchors.toString() + ' ' + (anchors === 1 ? 'anchor' : 'anchors'),
  ].join(' · ');
}

/** v1 edits shape 0's style; the panel says so rather than pretending to be per-shape. */
export function primaryVectorShape(content: VectorContent): VectorShape | null {
  return content.shapes[0] ?? null;
}

export function rasterizeVectorLayerDisabledReason(layer: VectorLayerMetaTarget | null): string | null {
  if (!layer?.vector) {
    return 'Select a shape or path layer first';
  }

  if (layer.locked) {
    return 'Unlock the active vector layer first';
  }

  return null;
}

export function vectorPathToSelectionDisabledReason(layer: VectorLayerMetaTarget | null): string | null {
  return layer?.vector ? null : 'Select a shape or path layer first';
}

export function vectorStyleEditDisabledReason(layer: VectorLayerMetaTarget | null): string | null {
  if (!layer?.vector) {
    return 'Select a shape or path layer first';
  }

  if (layer.locked) {
    return 'Unlock the vector layer to edit its fill and stroke';
  }

  return null;
}
