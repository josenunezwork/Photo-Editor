export const TEXT_LAYER_DIALOG_COPY = {
  fallbackSubtitle: 'Place editable type on a new layer',
  fontSizeInputLabel: 'Font size in pixels',
  letterSpacingInputLabel: 'Letter spacing in pixels',
  /** Visible row label for letter spacing; short enough for the 72px label column. */
  letterSpacingRowLabel: 'Spacing',
  lineHeightInputLabel: 'Line height',
  previewLabel: 'Text style preview',
  previewPlaceholder: 'New text',
  /**
   * Why a typed number became a different one: "Size set to the 400 px maximum."
   * Same wording as the size dialogs' clamp notice; kept here so this dialog
   * does not pull in their chunk for one sentence.
   */
  clampNotice: (field: string, typed: number, committed: number, unit = ''): string =>
    field + ' set to the ' + committed.toLocaleString('en-US') + (unit ? ' ' + unit : '')
      + (typed > committed ? ' maximum.' : ' minimum.'),
  /** The reason Add Text Layer is unavailable, or null when it is available. */
  missingReason: (hasName: boolean, hasText: boolean): string | null => hasName && hasText ? null
    : hasName ? 'Enter some text to create the layer.'
      : hasText ? 'Enter a name to create the layer.' : 'Enter a name and some text to create the layer.',
} as const;
