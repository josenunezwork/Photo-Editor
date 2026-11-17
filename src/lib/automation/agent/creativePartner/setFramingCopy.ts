export const SET_FRAMING_COPY = {
  existingBackground: 'Original plain',
  framed: 'Product centered with matching margins.',
  summary: (square: boolean, fill: number) => `${square ? 'Square' : 'Centered'} framing · ${fill}% product fill`,
  transparentFraming: 'center the transparent cutouts',
  plainBackgroundRequired: 'Use a plain background or ask for a background colour before centering this photo.',
  incompleteSubject: 'Open this photo and mark the complete product before centering it.',
} as const;
