

export const CHANNEL_MIXER_EDITOR_COPY = {
  title: 'Edit Channel Mix',
  description: 'Set all nine mix values and Monochrome together. Nothing changes until you choose Apply Channel Mix, which adds one Undo step.',
  settingsHelp: 'There is no image preview here. Strength, on/off and other settings stay as they are.',
  monochromeHelp: 'Monochrome uses the Red output row for all three channels. The Green and Blue rows are kept for when Monochrome is off.',
  boundsHelp: 'New values go from −2 to 2. An original value outside that range, such as 2.5, can stay as it is. Values are used exactly as typed.',
  totalsHelp: 'Row totals add up the values; they do not predict brightness.',
  monochrome: 'Monochrome',
  modeOriginal: (enabled: boolean) => 'Original Monochrome: ' + (enabled ? 'on' : 'off'),
  outputs: { red: 'Red output', green: 'Green output', blue: 'Blue output' },
  inputs: ['Red input', 'Green input', 'Blue input'],
  grayscale: 'Grayscale recipe',
  retained: 'Kept for color output',
  original: 'Original',
  candidate: 'New',
  rowSummary: 'Output Row Review',
  fieldLabel: (output: string, input: string) => output + ' from ' + input.toLowerCase(),
  originalValue: (value: number) => 'Original: ' + (Object.is(value, -0) ? '−0' : String(value)),
  rowValues: (values: readonly number[]) => values.map((value) => Object.is(value, -0) ? '−0' : String(value)).join(' / '),
  rowTotal: (values: readonly number[]) => {
    const total = values.reduce((sum, value) => sum + value, 0);
    return 'Row total: ' + (Number.isFinite(total) ? String(total) : 'not finite');
  },
  invalidRow: 'Some values are unfinished or out of range',
  invalid: 'Enter a number from −2 to 2 in every field, or keep its original value.',
  composing: 'Finish typing before applying.',
  longDraft: 'This value is too long. Shorten it or reset the row; Esc kept your text.',
  reset: 'Reset Output Row',
  resetLabel: (output: string) => 'Reset Output Row: ' + output,
  restore: 'Restore Original',
  apply: 'Apply Channel Mix',
  cancel: 'Cancel',
  close: 'Close',
  unavailable: 'Close this and open it again to keep editing.',
} as const;
