export const TEXT_METRIC_ENTRY_COPY = {
  hint: 'Press Enter without modifiers or leave a field to apply its value. Escape without modifiers cancels the current entry.',
  shortHint: 'Enter applies · Esc cancels',
  invalid: 'Enter a complete finite number before applying this value.',
  tooLong: 'This entry is too long. Use a number with at most 32 characters.',
  unsettled: 'Finish the text content edit before changing its metrics.',
  unavailable: 'This text metric is unavailable in the current editing context.',
  retired: 'The editing context changed. This metric entry was discarded.',
  unconfirmed: 'The metric edit could not be confirmed. Inspect the text and History before editing again.',
  applied: (label: string) => `${label} applied.`,
  unchanged: (label: string) => `${label} is unchanged.`,
  cancelled: (label: string) => `${label} entry canceled.`,
} as const;
