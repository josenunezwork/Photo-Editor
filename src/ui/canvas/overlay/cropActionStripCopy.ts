export const cropActionStripCopy = {
  custom: 'Custom',
  customWidth: 'Custom aspect width',
  customHeight: 'Custom aspect height',
  straighten: 'Straighten',
  straightenField: 'Straighten angle in degrees',
  vertical: 'Vertical',
  verticalHint: 'Tilt leaning walls or buildings upright. Double-click to reset.',
  resetAngle: 'Double-click to reset to 0°',
  auto: 'Auto',
  autoHint: 'Level the photo by a horizon or upright lines, or frame a scanned print by its edges',
  draw: 'Draw Horizon',
  drawShort: 'Horizon',
  drawHint: 'Drag along a line that should be level or upright',
  revealAll: 'Reveal All',
  revealAllHint: 'Bring back the parts cropped off earlier',
  drawing: 'Drag along a line that should be level or upright. Esc stops drawing.',
  constrain: 'Avoid empty corners',
  /** Ends in the Draw Horizon button. */
  autoUnsure: 'Not sure what is level in this photo.',
  autoLevel: 'This photo already looks level.',
  autoProposed: 'Angle proposed on this device. Check the photo before applying.',
  /** Ends in the Reset vertical button. Keeps the phrase scripts/score/level.ts reads for Auto proposals. */
  autoUpright: 'Angle proposed on this device. Leaning lines set upright.',
  /** Ends in the Draw Horizon button. */
  autoFailed: 'Could not read this photo.',
  /** Ends in the Whole Photo button. */
  autoFramed: 'Framed by the edges of the print. Check its corners.',
  wholePhoto: 'Whole Photo',
  resetUpright: 'Reset vertical',
  /** Spoken after a line that ends in a button, by the button. */
  autoOffer: { horizon: 'Draw Horizon can set the angle.', whole: 'Whole Photo opens the frame again.', upright: 'Reset vertical sets vertical back to 0°.' },
  preview: 'Crop preview',
  idleLabel: 'Crop settings',
  idle: 'Drag on the photo to draw a crop, or choose a ratio above.',
  x: 'Crop X position in pixels',
  y: 'Crop Y position in pixels',
  width: 'Crop width in pixels',
  height: 'Crop height in pixels',
  unit: 'px',
  /** Field names in the clamp sentence: "Width set to the 2,000 px maximum." */
  xField: 'X',
  yField: 'Y',
  widthField: 'Width',
  heightField: 'Height',
  /** A typed number the box cannot hold: "Width must be 1 px or more." The crop is left as it was. */
  belowMinimum: (field: string, minimum: number) => `${field} must be ${minimum} px or more.`,
  liveHint: 'Drag outside the frame to turn · Arrows nudge · Enter or a double-click applies · Esc cancels',
  /** Goes before the hint while the box keeps a ratio. */
  locked: (ratio: string) => `Locked to ${ratio}`,
  analysing: 'Looking for a horizon…',
  apply: 'Apply crop',
  applyText: 'Apply',
  applyHint: 'Apply crop (Enter)',
  /** Apply's tooltip while the box is still the whole, unturned photo. */
  applyIdle: 'Nothing to crop yet',
  more: 'More crop settings',
  cancel: 'Cancel crop',
  cancelText: 'Cancel',
  cancelHint: 'Cancel crop (Esc)',
  finishFields: 'Fill in every field to apply the crop.',
  /** After Enter in a size field that was just typed in. */
  frameSet: 'Frame set. Press Enter again to crop.',
} as const;
