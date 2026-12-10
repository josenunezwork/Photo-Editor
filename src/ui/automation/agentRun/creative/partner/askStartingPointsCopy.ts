/** Copy for Ask's empty state: the starting-point grid, its chips and the blank-canvas line. */
export const ASK_STARTING_POINTS_COPY = Object.freeze({
  intro: 'Say what you’d like, or start here. Nothing changes until you choose Keep.',
  areaIntro: 'Say what you’d like for your selected area, or start here. Nothing changes until you choose Keep.',
  // A blank canvas has nothing for a look to change, so the panel says what Ask can do there instead.
  blankIntro: 'Say what you’d like. Nothing changes until you choose Keep.',
  blankLine: 'Starting points appear once the canvas has a photo on it.',
  moreStartingPoints: 'More starting points',
  fewerStartingPoints: 'Fewer starting points',
  // Read with every look tile: hovering or focusing one shows its draft on the photo; Keep is still the only write.
  tileDescription: 'Shows a draft on your photo. Nothing changes until Keep.',
  // Over a look tile under a fine pointer, while the full canvas previews that look.
  tilePreviewCaption: 'Preview · click to draft',
});
