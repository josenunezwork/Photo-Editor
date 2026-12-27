/** The moods of the Sky window. Apart from what draws them, because the list of commands with values names them too. */
export type SkyMoodId = 'clear' | 'soft' | 'golden' | 'evening' | 'dramatic';

export const SKY_MOOD_OPTIONS: ReadonlyArray<{ readonly id: SkyMoodId; readonly label: string }> = [
  { id: 'clear', label: 'Clear' },
  { id: 'soft', label: 'Soft' },
  { id: 'golden', label: 'Golden' },
  { id: 'evening', label: 'Evening' },
  { id: 'dramatic', label: 'Dramatic' },
];
