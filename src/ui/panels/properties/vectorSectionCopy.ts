import type { VectorAnchorRef } from '@/lib/vector/vectorPathEdit';

export const MULTI_SHAPE_VECTOR_SCOPE =
  'Fill and stroke controls edit the chosen appearance shape. Anchor controls edit the selected anchor independently.';

export const VECTOR_STYLE_COPY = {
  targetGroup: 'Appearance shape',
  ordinal: 'Shape',
  previous: 'Choose previous appearance shape',
  next: 'Choose next appearance shape',
  useAnchor: 'Use Selected Anchor’s Shape',
  chooseFirst: 'Choose First Shape',
  choose: 'Choose an appearance shape to inspect its fill and stroke.',
  chooseTooltip: 'Choose an appearance shape before changing its ordinal',
  empty: 'This vector layer has no shapes to style.',
  scope: MULTI_SHAPE_VECTOR_SCOPE,
  wholeLayer: 'Path to Selection and Rasterize apply to the whole vector layer.',
  wholeSelection: 'Convert the whole vector layer’s rendered alpha into a live selection',
  wholeRasterize: 'Keep the whole vector layer’s pixels and stop editing its vector geometry',
  stale: 'The appearance target changed. Choose a shape again before editing.',
  unavailable: 'The appearance edit is unavailable. Unlock the layer and return to manual editing.',
  preservation: 'This edit would normalize other vector fields, so it was refused to preserve the authored content.',
  unconfirmed: 'The native edit did not finish normally. Inspect the layer and History before choosing a shape again.',
  notConfirmed: 'The requested content and native History publication could not be confirmed. Choose a shape again.',
  fill: 'Fill',
  stroke: 'Stroke',
  gradient: 'Gradient',
  fillColor: 'Fill color',
  strokeColor: 'Stroke color',
  gradientKind: 'Gradient kind',
  gradientStart: 'Gradient start',
  gradientEnd: 'Gradient end',
  angle: 'Angle',
  gradientAngle: 'Gradient angle',
  width: 'Width',
  strokeWidth: 'Stroke width',
  strokeAlign: 'Stroke align',
  strokeCap: 'Stroke cap',
  strokeJoin: 'Stroke join',
  dash: 'Dash',
  strokeDash: 'Stroke dash',
  dashScope: 'Dash replaces the pattern with an even dash and gap. Gradient color controls edit only the first and last stops.',
  on: 'On',
  off: 'Off',
  enableFill: 'Enable vector fill',
  disableFill: 'Disable vector fill',
  enableStroke: 'Enable vector stroke',
  disableStroke: 'Disable vector stroke',
  editFillColor: 'Edit vector fill color',
  editStrokeColor: 'Edit vector stroke color',
  enableGradient: 'Enable vector gradient',
  disableGradient: 'Disable vector gradient',
  editGradientKind: 'Edit vector gradient kind',
  editGradientStart: 'Edit vector gradient start',
  editGradientEnd: 'Edit vector gradient end',
  editGradientAngle: 'Edit vector gradient angle',
  editStrokeWidth: 'Edit vector stroke width',
  editStrokeAlign: 'Edit vector stroke align',
  editStrokeCap: 'Edit vector stroke cap',
  editStrokeJoin: 'Edit vector stroke join',
  editStrokeDash: 'Edit vector stroke dash',
} as const;

export function vectorAppearancePosition(ordinal: number, total: number): string {
  return 'Appearance: Shape ' + (ordinal + 1).toString() + ' of ' + total.toString();
}

export function vectorStyleToggleTooltip(label: string, checked: boolean): string {
  return 'Turn ' + label.toLowerCase() + (checked ? ' off' : ' on');
}

export function vectorStyleToggleLabel(label: string, checked: boolean, reason: string | null): string {
  return label + (checked ? ' enabled' : ' disabled') + (reason ? '. ' + reason : '');
}

export function vectorStyleColorLabel(label: string, color: string): string {
  return label + ' ' + color.toUpperCase();
}

export const VECTOR_ANCHOR_NAVIGATION_HELP =
  'Use the Up and Down arrow keys, Home or End to choose an anchor. Tab to the arrow controls to nudge it.';

export function vectorAnchorRowLabel(ref: VectorAnchorRef, index: number, multiShape: boolean): string {
  if (!multiShape) return 'Anchor ' + (index + 1).toString();
  return 'Shape ' + (ref.shapeIndex + 1).toString()
    + ' · Subpath ' + (ref.subpathIndex + 1).toString()
    + ' · Anchor ' + (ref.anchorIndex + 1).toString();
}

export function vectorAnchorSelectLabel(
  ref: VectorAnchorRef,
  index: number,
  total: number,
  multiShape: boolean,
): string {
  if (!multiShape) return 'Select anchor ' + (index + 1).toString() + ' of ' + total.toString();
  return 'Select shape ' + (ref.shapeIndex + 1).toString()
    + ', subpath ' + (ref.subpathIndex + 1).toString()
    + ', anchor ' + (ref.anchorIndex + 1).toString()
    + ' (' + (index + 1).toString() + ' of ' + total.toString() + ')';
}
