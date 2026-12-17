/**
 * Words for the live photo surface: hover outlines, click-to-mark on Move, and the cursor tag.
 * Kept separate from `askAreaCopy.ts` so parallel lanes do not collide on shared copy files.
 */
export const ASK_AREA_LIVE_COPY = Object.freeze({
  /** Same plain sentence the panel shows when Ask asks which product on the photo to keep. */
  cursorTagKeepProduct: 'Click the product you want to keep.',
  /** Accessible label for the faint hover outline drawn under a resting pointer in live mode. */
  hoverOutlineLabel: 'Object under pointer',
  /** Shortcut label for the Point chord once it toggles live hover outlines on or off. */
  toggleHoverOutlinesAction: 'Turn hover outlines on or off',
});
