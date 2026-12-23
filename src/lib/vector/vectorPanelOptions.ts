import { countVectorLayerAnchors, type VectorStyleOption } from '@/lib/vector/vectorLayer';
import type { VectorContent } from '@/model/VectorContent';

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

/** "2 shapes · 9 anchors" — the Properties section summary and the status detail. */
export function vectorContentSummary(content: VectorContent): string {
  const shapes = content.shapes.length;
  const anchors = countVectorLayerAnchors(content);

  return [
    shapes.toString() + ' ' + (shapes === 1 ? 'shape' : 'shapes'),
    anchors.toString() + ' ' + (anchors === 1 ? 'anchor' : 'anchors'),
  ].join(' · ');
}
