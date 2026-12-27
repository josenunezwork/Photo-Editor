export const CLIPBOARD_COPY = {
  failed: 'The clipboard did not answer. Try again.',
  focus: 'Click inside the editor and try again.',
  permission: 'Check your browser’s clipboard permission and try again.',
  readUnavailable: 'This browser cannot read the clipboard. Try pasting in a browser that supports clipboard access.',
  writeUnavailable: 'This browser cannot write to the clipboard. Try copying in a browser that supports clipboard access.',
  noImage: 'There is no image on the clipboard. Copy an image, then paste again.',
  noColors: 'No color found in the clipboard. Copy a HEX or CSS color such as #ff8000 or rgb(255, 128, 0).',
  translucentColor: 'Colors with transparency cannot be pasted here. Copy an opaque color and try again.',
  invalidColor: 'That isn’t a HEX color. Use one like #1a2b3c.',
  invalidPalette: 'The palette has no HEX colors. Choose or add a color and try again.',
  empty: 'There is no text to copy.',
} as const;

/** Cmd/Ctrl+V reads the clipboard through the browser's own paste event, which needs no permission. */
export const CLIPBOARD_PASTE_COPY = {
  blocked: (shortcut: string) => `Your browser blocked the clipboard. Press ${shortcut} to paste, or allow clipboard access for this site.`,
  unavailable: (shortcut: string) => `This browser cannot paste from the menu. Press ${shortcut} instead.`,
  scaled: (percent: number) => `Pasted at ${percent.toString()}% to fit the photo.`,
} as const;
