/** Replies for changing a hand-built look by typing; one plain line, each change named before → after. */
export const HAND_BUILT_LOOK_WORDS_COPY = {
  /** Change parts, joined with ", " and sentence-cased by the caller. */
  background: (from: string, to: string) => `background ${from} → ${to}`,
  margin: (from: number, to: number) => `margin ${from}% → ${to}%`,
  size: (from: string, to: string) => `size ${from} → ${to}`,
  sizeValue: (width: number, height: number) => `${width} × ${height} px`,
  originalSize: (width: number, height: number) => `original (${width} × ${height} px)`,
  shadow: (from: string, to: string) => `shadow ${from} → ${to}`,
  shadowKeep: "photo's own",
  shadowRemove: 'none',
  shadowAdd: 'soft',
  logos: (from: string, to: string) => `corner logos ${from} → ${to}`,
  logosKeep: 'kept',
  logosRemove: 'removed',
  logosReplace: 'replaced',
  /** Notes after the changes, each a sentence of its own. */
  marginMost: 'Margin stops at 45%, the most it goes.',
  marginLeast: 'Margin stops at 5%, the least it goes.',
  marginAlreadyMost: 'Margin is already 45%, the most it goes.',
  marginAlreadyLeast: 'Margin is already 5%, the least it goes.',
  marginPixels: 'Margin is a share of the picture, not pixels; try "margin 20%".',
  lightestGrey: 'That is already the lightest gray.',
  darkestGrey: 'That is already the darkest gray.',
  transparent: 'A see-through background is not possible: the look needs a solid color such as white.',
  sizeEdge: 'Each side can be from 1 to 16,384 px.',
  sizeArea: 'That size is too large to make on this device.',
  photoSizeUnknown: "The photos' own size is not known yet.",
  replaceLogos: 'Replacing logos needs a logo file; Change… has that.',
  notUnderstood: (words: string) => `Did not understand “${words}”.`,
  /** After a change was applied: only the words that were not used, never "did not understand". */
  skipped: (words: string) => `Skipped “${words}”.`,
  /** Before anything is changed: what was not followed, and what a second press would do. `press`: the button to press again. */
  halfFollowed: (words: string, rest: string, press: string) => `Did not understand “${words}”, so nothing has changed. Press ${press} again for the rest: ${rest}.`,
  /** The read-back line: one short part per change, joined by a middle dot. */
  understoodJoin: ' · ',
  understoodBackground: (colour: string) => `${colour} background`,
  understoodMoreRoom: 'more room',
  understoodLessRoom: 'less room',
  understoodShadowAdd: 'soft shadow',
  understoodShadowRemove: 'no shadow',
  understoodShadowKeep: "photo's own shadow",
  understoodOriginalSize: 'original size',
  understoodLogosRemove: 'corner logos removed',
  understoodLogosKeep: 'corner logos kept',
  nothingChanged: 'Nothing to change: the look already has that.',
  whatCanChange: 'You can change the background, room, shadow, size or corner logos.',
  undo: 'Went back to the look before the last change.',
  /** Example requests offered after a refusal; each one is understood as written. */
  suggestWhite: 'white background',
  suggestLightGrey: 'light gray background',
  suggestMoreRoom: 'a bit more room',
  suggestLessRoom: 'a bit less room',
  suggestShadowOn: 'soft shadow',
  suggestShadowOff: 'no soft shadow',
  suggestSquare: 'square 2000',
} as const;

/** Names for the background colours a person is likely to say; anything else is shown as its hex code. */
export const HAND_BUILT_LOOK_COLOUR_NAMES: Readonly<Record<string, string>> = {
  '#ffffff': 'white', '#f2f2f2': 'light gray', '#e6e6e6': 'pale gray', '#d9d9d9': 'gray', '#bfbfbf': 'mid gray',
  '#808080': 'dark gray', '#4d4d4d': 'charcoal', '#000000': 'black', '#faf9f6': 'off-white', '#fffff0': 'ivory',
  '#f5f0e1': 'cream', '#f5f5dc': 'beige', '#c0c0c0': 'silver',
};
