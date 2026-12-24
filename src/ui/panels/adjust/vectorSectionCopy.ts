import { DELETE_VECTOR_ANCHOR_BLOCKED, type VectorAnchorRef } from '@/lib/vector/vectorPathEdit';

export const MULTI_SHAPE_VECTOR_SCOPE =
  'Fill and stroke controls edit the chosen appearance shape. Anchor controls edit the selected anchor independently.';

export const VECTOR_STYLE_COPY = {
  targetGroup: 'Appearance shape',
  ordinal: 'Shape',
  previous: 'Choose previous appearance shape',
  next: 'Choose next appearance shape',
  useAnchor: 'Use Selected Anchor’s Shape',
  chooseFirst: 'Choose First Shape',
  choose: 'Choose an appearance shape to see its fill and stroke.',
  chooseTooltip: 'Choose an appearance shape before changing its ordinal',
  empty: 'This vector layer has no shapes to style.',
  scope: MULTI_SHAPE_VECTOR_SCOPE,
  wholeLayer: 'To Selection and Rasterize apply to the whole vector layer.',
  toSelection: 'To Selection',
  rasterize: 'Rasterize',
  makeSmooth: 'Make smooth',
  makeCorner: 'Make corner',
  deleteAnchor: 'Delete anchor',
  wholeSelection: 'Select the inside of this layer’s closed paths',
  wholeRasterize: 'Keep the whole vector layer’s pixels and stop editing its vector geometry',
  stale: 'The appearance target changed. Choose a shape again before editing.',
  unavailable: 'This shape cannot be edited. Unlock the layer and try again.',
  preservation: 'This edit would also change other parts of the shape, so it was not made.',
  unconfirmed: 'The edit did not finish. Check the layer and History before choosing a shape again.',
  notConfirmed: 'Could not confirm the edit. Check the layer and History before choosing a shape again.',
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
  align: 'Align',
  cap: 'Cap',
  join: 'Join',
  strokeAlign: 'Stroke align',
  strokeCap: 'Stroke cap',
  strokeJoin: 'Stroke join',
  cornerRadius: 'Corner radius',
  corners: 'Corners',
  editCornerRadius: 'Edit corner radius',
  dash: 'Dash',
  strokeDash: 'Stroke dash',
  /** Shown only for a pattern the one Dash field cannot express. */
  dashScope: 'This dash has a custom pattern. Changing Dash replaces it with an even one.',
  /** Shown only for a gradient with colors between its ends. */
  gradientScope: 'This gradient has more colors. Only the first and last can be changed here.',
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
  heads: 'Arrowheads',
  editHeads: 'Edit arrowheads',
  deleteAnchorBlocked: DELETE_VECTOR_ANCHOR_BLOCKED,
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
  if (!multiShape) return (index + 1).toString();
  return 'Shape ' + (ref.shapeIndex + 1).toString()
    + ' · Path ' + (ref.subpathIndex + 1).toString()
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
    + ', path ' + (ref.subpathIndex + 1).toString()
    + ', anchor ' + (ref.anchorIndex + 1).toString()
    + ' (' + (index + 1).toString() + ' of ' + total.toString() + ')';
}
