export const TASTE_COPY = Object.freeze({
  warmth: 'Choose the Warmth', light: 'Choose the Light',
  description: 'Compare the treatments, then choose what feels closer',
  preferA: 'Prefer A', preferB: 'Prefer B', neither: 'Neither', similar: 'Too Similar',
  done: 'Done Comparing', stop: 'Stop', a: 'A', b: 'B',
  preparing: 'Preparing two treatments…', unavailable: 'This comparison is unavailable. Return to your current draft.',
  finished: 'You have answered three questions. Return to your choice or start another comparison.',
  noDifference: 'These settings do not produce a clear difference on this photo.',
  sourceUnavailable: 'The source comparison is no longer available.',
  answered: (count: number) => `${count} of 3 questions answered`,
  candidate: (label: string) => `View ${label}`,
  temperature: (value: number) => `Temperature adjustment: ${value / 1000}`,
  exposure: (value: number) => `Exposure adjustment: ${(value / 1000).toFixed(2)} EV`,
});
export const TASTE_BUTTON = 'focus-ring min-h-11 rounded border border-control px-3 py-2 text-[12px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50';
