/**
 * Words for the live photo surface: hover outlines, click-to-mark on Move, and the cursor tag.
 * Kept separate from `askAreaCopy.ts` so parallel lanes do not collide on shared copy files.
 */
export const ASK_AREA_LIVE_COPY = Object.freeze({
  /** Same plain sentence the panel shows when Ask asks which product on the photo to keep. */
  cursorTagKeepProduct: 'Click the product you want to keep.',
  /** Accessible label for the faint hover outline drawn under a resting pointer in live mode. */
  hoverOutlineLabel: 'Object under pointer',
  /** The row of little cut-outs above the words: the photo's things, ready to tap. */
  things: 'Things in this photo',
  thingTooltip: 'Click to mark it, Shift-click to add it',
  thingMarkedTooltip: 'Marked. Click to take it away',
  /** What a screen reader says for a little cut-out: what it is, as far as the finder knows, and where it stands. */
  thingPerson: 'Person or pet',
  thingOther: 'This thing',
  /** By row, then by column. */
  thingPlaces: ['at the top left', 'at the top', 'at the top right', 'on the left', 'in the middle', 'on the right', 'at the bottom left', 'at the bottom', 'at the bottom right'],
  /** Shortcut label for the Point chord once it toggles live hover outlines on or off. */
  toggleHoverOutlinesAction: 'Turn hover outlines on or off',
});
