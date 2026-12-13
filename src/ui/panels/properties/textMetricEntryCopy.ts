export const TEXT_METRIC_ENTRY_COPY = {
  hint: 'Press Enter or leave the field to apply. Escape cancels.',
  shortHint: 'Enter applies · Esc cancels',
  invalid: 'Enter a number.',
  tooLong: 'Too long. Use at most 32 characters.',
  unsettled: 'Finish the text content edit before changing its metrics.',
  unavailable: 'This setting is not available right now.',
  retired: 'The text changed, so this entry was dropped.',
  unconfirmed: 'Could not confirm the change. Check the text and History before editing again.',
  applied: (label: string) => `${label} applied.`,
  unchanged: (label: string) => `${label} is unchanged.`,
  cancelled: (label: string) => `${label} entry canceled.`,
} as const;
