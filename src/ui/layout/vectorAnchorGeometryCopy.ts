export const VECTOR_ANCHOR_GEOMETRY_COPY = {
  launch: 'Edit Anchor…',
  tooltip: 'Edit the position of the selected anchor or one of its handles, in layer pixels',
  unavailable: 'Select an unlocked anchor with Direct Selection to edit its position',
  loading: 'Opening anchor controls…',
  failed: 'Could not open. Direct Selection still works.',
  retired: 'The anchor changed while this was open. Close it and select the anchor again.',
  unconfirmed: 'Could not confirm the change. Check the layer and History before trying again.',
  applied: 'Anchor moved. You can undo it; each Apply adds its own Undo step.',
  appliedHandle: 'Handle moved. You can undo it; each Apply adds its own Undo step.',
  unchanged: 'Nothing to change.',
  invalid: 'Enter a number from −1,000,000 to 1,000,000 px.',
  preservation: 'This would also change other parts of the shape or go past the size limits, so nothing was changed.',
  title: 'Edit Anchor',
  bounds: 'Fractions and negative values are allowed, from −1,000,000 to 1,000,000 px.',
  explanation: 'Positions are measured before the layer’s scale, rotation and perspective. Nothing changes until you choose Apply or press Enter; typing, clicking away, switching point or closing leaves the shape as it is.',
  target: 'Point to edit',
  anchor: 'Anchor',
  incoming: 'Incoming Handle',
  outgoing: 'Outgoing Handle',
  absent: 'This anchor has no handle here yet. Use Convert anchor in the Adjust panel first.',
  aligned: 'Keep opposite tangent aligned',
  tangent: 'Aligning keeps the opposite handle’s length. A handle placed on the anchor leaves the opposite handle as it is.',
  x: 'X position (px)',
  y: 'Y position (px)',
  apply: 'Apply',
  moveAnchor: 'Move anchor',
  moveHandle: 'Move handle',
  reset: 'Reset Draft',
  done: 'Done',
  cancel: 'Cancel Loading',
  dismiss: 'Dismiss',
  close: 'Close anchor editor',
  source: (name: string) => 'Layer “' + name + '”',
  address: (shape: number, subpath: number, anchor: number) => 'Shape ' + (shape + 1).toString()
    + ' · Subpath ' + (subpath + 1).toString() + ' · Anchor ' + (anchor + 1).toString(),
} as const;

/** Fields show positions to two decimals; dragged points are stored at sub-pixel precision. */
export function shownGeometryCoordinate(value: number): string {
  return (Math.round(value * 100) / 100).toString();
}
