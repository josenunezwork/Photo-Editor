export const CLIPBOARD_COPY = {
  failed: 'The clipboard action could not finish.',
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
