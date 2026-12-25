export const LAYER_DRAG_OUT_COPY = {
  out: (name: string) => 'Copied “' + name + '” out as a PNG.',
  early: (name: string) => 'The PNG of “' + name + '” was not ready yet. Drag it out again.',
  several: 'Drag one layer or one group out at a time.',
  adjustment: 'An adjustment has no picture of its own to drag out.',
} as const;
