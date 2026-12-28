export const SET_FRAMING_COPY = {
  existingBackground: 'Original plain',
  framed: 'Product centered with matching margins.',
  summary: (square: boolean, fill: number) => `${square ? 'Square' : 'Centered'} framing · ${fill}% product fill`,
  transparentFraming: 'center the transparent cutouts',
  plainBackgroundRequired: 'Use a plain background or ask for a background color before centering this photo.',
  outlineLost: 'Left as it was: the product is too close in color to its background to give it another one cleanly.',
  incompleteSubject: 'Open this photo and mark the complete product before centering it.',
} as const;
