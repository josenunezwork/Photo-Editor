import { countVectorLayerAnchors, type VectorStyleOption } from '@/lib/vector/vectorLayer';
import { VECTOR_STROKE_DEFAULT_CAP, type VectorContent, type VectorStroke } from '@/model/VectorContent';

/**
 * The Adjust panel's stroke and gradient option lists.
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
 * is. `vectorStrokeDashFor` is what writes back; an imported pattern the field cannot express survives untouched until
 * the user actually edits it.
 */
export function vectorStrokeDashLength(stroke: { dash?: { pattern: number[]; offset: number } }): number {
  return stroke.dash?.pattern[0] ?? 0;
}

/** What round and square ends add to a dash, taken from the gap beside it. */
const capLength = ({ cap, width }: Pick<VectorStroke, 'cap' | 'width'>) => ((cap ?? VECTOR_STROKE_DEFAULT_CAP) === 'butt' ? 0 : width);

/**
 * The dash the panel's Dash field writes for a stroke: a gap one dash long is left to see, so round and square ends,
 * which reach into it, get their room on top. `undefined` at 0 turns a dashed stroke back into a solid one, since an
 * all-zero pattern is refused by the parser rather than quietly meaning "solid".
 */
export function vectorStrokeDashFor(length: number, stroke: Pick<VectorStroke, 'cap' | 'width'>): { pattern: number[]; offset: number } | undefined {
  return Number.isFinite(length) && length > 0 ? { pattern: [length, length + capLength(stroke)], offset: 0 } : undefined;
}

/** Whether the one Dash field says all there is to a dash: its own, or the plain even one it wrote before. */
export function isPanelDash({ cap, dash, width }: Pick<VectorStroke, 'cap' | 'dash' | 'width'>): boolean {
  if (!dash) return true;
  const [on, off] = dash.pattern;
  if (dash.offset !== 0 || on === undefined || dash.pattern.length > 2) return false;
  return off === undefined || off === on || Math.abs(off - on - capLength({ cap, width })) < 0.01;
}

/** Changes a stroke's width or ends and keeps the gaps of a panel dash as long as its dashes. */
export function restyleStroke(stroke: VectorStroke, change: Partial<Pick<VectorStroke, 'cap' | 'width'>>): void {
  const own = stroke.dash && isPanelDash(stroke);
  Object.assign(stroke, change);
  if (own) stroke.dash = vectorStrokeDashFor(stroke.dash!.pattern[0]!, stroke);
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
