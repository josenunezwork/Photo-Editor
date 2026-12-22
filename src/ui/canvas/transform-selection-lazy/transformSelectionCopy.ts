export const TRANSFORM_SELECTION_COPY = {
  title: 'Transform selection',
  history: 'Transform selection',
  instructions: 'Transform the selection outline. Drag inside to move, a handle to scale, outside to turn; arrow keys move it. Enter applies, Escape cancels.',
  outside: 'The outline is off the photo. Move it back to apply.',
  width: { label: 'W', notice: 'Width', name: 'Selection width in pixels' },
  height: { label: 'H', notice: 'Height', name: 'Selection height in pixels' },
  angle: { label: 'Angle', notice: 'Angle', name: 'Selection angle in degrees' },
  cancel: 'Cancel',
  apply: 'Apply',
} as const;
