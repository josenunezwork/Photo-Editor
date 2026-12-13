export const TEXT_LAYER_DIALOG_COPY = {
  fontSizeInputLabel: 'Font size in pixels',
  letterSpacingInputLabel: 'Letter spacing in pixels',
  /** Visible row label for letter spacing; short enough for the 72px label column. */
  letterSpacingRowLabel: 'Spacing',
  lineHeightInputLabel: 'Line height',
  /** The reason Add Text Layer is unavailable, or null when it is available. */
  missingReason: (hasName: boolean, hasText: boolean): string | null => hasName && hasText ? null
    : hasName ? 'Enter some text to create the layer.'
      : hasText ? 'Enter a name to create the layer.' : 'Enter a name and some text to create the layer.',
} as const;
