export const TEXT_METRIC_ENTRY_COPY = {
  hint: 'Enter or leaving the field applies. Esc cancels.',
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
  /** Why a typed number became a different one; same wording as the dialogs' clamp notices. */
  clamped: (label: string, typed: number, kept: number) =>
    `${label} set to the ${kept.toLocaleString('en-US')} ${typed > kept ? 'maximum' : 'minimum'}.`,
} as const;

/** The figure in the field already says this much; it is spoken, not shown, so a commit never moves the rows below. */
export function textMetricMessageIsRoutine(message: string): boolean {
  return / (?:applied|is unchanged|entry canceled)\.$/.test(message);
}
