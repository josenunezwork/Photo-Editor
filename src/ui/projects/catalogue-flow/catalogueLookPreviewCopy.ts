/** The before/after preview beside the look's title: its accessible name, the resting tab, and the slider's spoken value. */
export const CATALOGUE_LOOK_PREVIEW_COPY = {
  label: 'Preview of the look, before and after',
  before: 'Before',
  after: 'After',
  /** `percent` is how far Before has been wiped across; near either end it reads as a plain word. */
  valueText: (percent: number) => percent < 5 ? 'After' : percent > 95 ? 'Before' : `Before ${Math.round(percent)}% across`,
} as const;
