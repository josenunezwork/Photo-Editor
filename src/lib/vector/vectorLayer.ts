import type { VectorContent, VectorShapeKind } from '@/model/VectorContent';

/**
 * UI-facing pure helpers for vector layers — the copy and gating rules shared by
 * the status bar, Layers panel, Adjust panel, and the Layer menu. Kept out of
 * `src/model/VectorContent.ts` so the model stays presentation-free.
 *
 * This module deliberately imports only the contract **types** from the model and
 * derives everything else itself, so it carries no dependency on model helpers
 * beyond the agreed contract.
 */

export type VectorLayerKind = 'shape' | 'path';

/** What a drawn shape's layer is called, before its number. */
export const SHAPE_LAYER_NAMES: Readonly<Record<VectorShapeKind, string>> = {
  rect: 'Rectangle', ellipse: 'Ellipse', line: 'Line', polygon: 'Polygon', star: 'Star',
};

const LONG_HEX = /^#[0-9a-f]{6}$/;
const SHORT_HEX = /^#[0-9a-f]{3}$/;

/**
 * Normalize a UI color to the `#rrggbb` the store validates against. The vector
 * store actions validate all-or-nothing and silently no-op on a color they cannot
 * parse, so an un-normalized swatch would drop an edit with no feedback.
 */
export function normalizeVectorHexColor(value: string, fallback: string): string {
  const trimmed = value.trim().toLowerCase();

  if (LONG_HEX.test(trimmed)) {
    return trimmed;
  }

  if (SHORT_HEX.test(trimmed)) {
    return '#' + trimmed.slice(1).split('').map((digit) => digit + digit).join('');
  }

  return fallback;
}

export function countVectorLayerAnchors(content: VectorContent): number {
  return content.shapes.reduce(
    (total, shape) => total + shape.path.subpaths.reduce((sum, subpath) => sum + subpath.anchors.length, 0),
    0,
  );
}

/**
 * A "path layer" is one whose every subpath is open — the Pen tool's product.
 * Anything with a closed subpath reads as a shape layer, which is what the Shape
 * tool always produces.
 */
export function vectorLayerKind(content: VectorContent): VectorLayerKind {
  const allOpen = content.shapes.every((shape) => shape.path.subpaths.every((subpath) => !subpath.closed));
  return allOpen ? 'path' : 'shape';
}

export function vectorLayerKindLabel(content: VectorContent): string {
  if (content.code) return content.code.kind === 'qr' ? 'QR code' : 'Barcode';
  return vectorLayerKind(content) === 'path' ? 'Path layer' : 'Shape layer';
}

/**
 * The disabled-reason helpers live in `adjustPanelState.ts`, beside the text
 * gates they are parallel to — see `vectorSectionDisabledReason`,
 * `rasterizeVectorLayerDisabledReason`, and `vectorPathToSelectionDisabledReason`.
 */

/** A `Select` option pair; structurally the primitive's own `SelectOption`. */
export interface VectorStyleOption {
  label: string;
  value: string;
}

