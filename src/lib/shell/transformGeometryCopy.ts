export const transformGeometryCopy = {
  mode: 'Transform mode',
  x: 'Layer X position',
  y: 'Layer Y position',
  angle: 'Layer rotation degrees',
  /** The options bar's quarter turns and flips; the names match the Inspector's buttons for the same actions. */
  turnGroup: 'Rotate and flip',
  rotateLeft: { label: 'Rotate layer left 90 degrees', tooltip: 'Rotate left 90°' },
  rotateRight: { label: 'Rotate layer right 90 degrees', tooltip: 'Rotate right 90°' },
  flipHorizontal: { label: 'Flip layer horizontal', tooltip: 'Flip horizontal' },
  flipVertical: { label: 'Flip layer vertical', tooltip: 'Flip vertical' },
  widthPixels: 'Layer width in pixels',
  heightPixels: 'Layer height in pixels',
  scalePercent: 'Layer scale percent',
  scalePercentHint: 'Scale both dimensions; 100% is the source width',
  cornerDisclosure: 'Corners',
  scale: 'Scale',
  distort: 'Distort',
  perspectiveActive: 'Perspective active. Edit each corner in document pixels.',
  linked: 'Link width and height',
  width: 'Layer width',
  height: 'Layer height',
  corners: ['Top left', 'Top right', 'Bottom right', 'Bottom left'],
  widthName: 'Width',
  heightName: 'Height',
  scaleName: 'Scale',
  lockedReason: 'Unlock the layer to move, size or turn it.',
  groupLockedReason: 'Unlock the group this layer is in first.',
  notNumber: 'Type a number, or a sum like 120+15.',
  resetHelp: 'Drag to change · double-click to reset',
  resetAll: 'Reset position, size and rotation',
  resetAllDone: 'Already at its original position and size',
  /** In place of the Inspector's fields: this layer has nothing for them to act on. */
  noTransform: 'An adjustment layer has nothing to move, size or turn.',
  /** A group or several selected layers, moved by their one shared frame. */
  set: {
    x: 'Layers X position',
    y: 'Layers Y position',
    width: 'Layers width',
    height: 'Layers height',
    widthPixels: 'Width of all the layers together',
    heightPixels: 'Height of all the layers together',
    angle: 'Layers rotation degrees',
    rotateLeft: { label: 'Rotate layers left 90 degrees', tooltip: 'Rotate left 90°' },
    rotateRight: { label: 'Rotate layers right 90 degrees', tooltip: 'Rotate right 90°' },
    flipHorizontal: { label: 'Flip layers horizontal', tooltip: 'Flip horizontal' },
    flipVertical: { label: 'Flip layers vertical', tooltip: 'Flip vertical' },
    nothing: 'There is nothing here to transform.',
    allFixed: 'Every layer here is locked or hidden.',
    /** Which layers a drag leaves where they are; empty when all of them move. */
    skipped: (locked: number, hidden: number): string => {
      if (locked + hidden === 0) return '';
      const parts = [locked > 0 ? locked + ' locked' : '', hidden > 0 ? hidden + ' hidden' : ''].filter(Boolean).join(' and ');
      return parts + (locked + hidden === 1 ? ' layer stays put' : ' layers stay put');
    },
  },
  notPixelReason: (type: 'group' | 'adjustment') => 'This is ' + (type === 'group' ? 'a group layer' : 'an adjustment layer') + '. These fields work on pixel layers.',
  belowMin: (name: string, min: number, unit: 'px' | '%') => name + ' must be at least ' + min + (unit === 'px' ? ' px' : '%') + '.',
  invalidCorner: 'Corners must form a valid four-sided shape.',
  finishEditFirst: 'Finish the current edit first.',
  layerChanged: 'The layer changed while you typed. Enter the value again.',
};

/** Why none of a group or selection can be transformed, or null when some layer in it can. */
export function layerSetFixedReason(target: { readonly members: readonly unknown[]; readonly locked: number; readonly hidden: number }): string | null {
  if (target.members.length > 0) return null;
  return target.locked + target.hidden > 0 ? transformGeometryCopy.set.allFixed : transformGeometryCopy.set.nothing;
}
