import type { VectorContent, VectorShapeKind } from '@/model/VectorContent';

/**
 * UI-facing pure helpers for vector layers — the copy and gating rules shared by
 * the status bar, Layers panel, Properties panel, and the Layer menu. Kept out of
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
  return vectorLayerKind(content) === 'path' ? 'Path layer' : 'Shape layer';
}

/** "2 shapes · 9 anchors" — the Properties section summary and the status detail. */
export function vectorContentSummary(content: VectorContent): string {
  const shapes = content.shapes.length;
  const anchors = countVectorLayerAnchors(content);

  return [
    shapes.toString() + ' ' + (shapes === 1 ? 'shape' : 'shapes'),
    anchors.toString() + ' ' + (anchors === 1 ? 'anchor' : 'anchors'),
  ].join(' · ');
}

/**
 * The disabled-reason helpers live in `propertiesPanelState.ts`, beside the text
 * gates they are parallel to — see `vectorSectionDisabledReason`,
 * `rasterizeVectorLayerDisabledReason`, and `vectorPathToSelectionDisabledReason`.
 */

/** A `Select` option pair; structurally the primitive's own `SelectOption`. */
export interface VectorStyleOption {
  label: string;
  value: string;
}

/**
 * The Properties panel's stroke and gradient option lists.
 *
 * Every list leads with the field's **default**, so the first entry is what an
 * archive written before DT6b renders as — the panel and the parser agree on
 * what "unset" means instead of each carrying its own idea.
 */
export function vectorStrokeAlignOptions(): VectorStyleOption[] {
  return [
    { label: 'Center', value: 'center' },
    { label: 'Inside', value: 'inside' },
    { label: 'Outside', value: 'outside' },
  ];
}

export function vectorStrokeCapOptions(): VectorStyleOption[] {
  return [
    { label: 'Round', value: 'round' },
    { label: 'Butt', value: 'butt' },
    { label: 'Square', value: 'square' },
  ];
}

export function vectorStrokeJoinOptions(): VectorStyleOption[] {
  return [
    { label: 'Round', value: 'round' },
    { label: 'Miter', value: 'miter' },
    { label: 'Bevel', value: 'bevel' },
  ];
}

export function vectorGradientKindOptions(): VectorStyleOption[] {
  return [
    { label: 'Linear', value: 'linear' },
    { label: 'Radial', value: 'radial' },
  ];
}

/**
 * The dash **period** the panel's single Dash field shows: the first entry of
 * the pattern, or 0 for a solid stroke.
 *
 * The model carries an arbitrary 1..16-entry pattern, and this reads only its
 * head — so the field reports the length of the dash it is about to edit, never
 * a summary that would claim a multi-entry pattern is something simpler than it
 * is. `vectorStrokeDashFor` is what writes back, and it writes an even on/off
 * pair; an imported pattern the field cannot express survives untouched until
 * the user actually edits it.
 */
export function vectorStrokeDashLength(stroke: { dash?: { pattern: number[]; offset: number } }): number {
  return stroke.dash?.pattern[0] ?? 0;
}

/**
 * Build the dash the panel's Dash field writes: an equal on/off pair of the
 * given length, or `undefined` at 0 — which is how the panel turns a dashed
 * stroke back into a solid one, since an all-zero pattern is refused by the
 * parser rather than quietly meaning "solid".
 */
export function vectorStrokeDashFor(length: number): { pattern: number[]; offset: number } | undefined {
  return Number.isFinite(length) && length > 0 ? { pattern: [length, length], offset: 0 } : undefined;
}
