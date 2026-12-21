import { numberText } from '@/lib/shell/copyFormat';
import { BUTTON_SECONDARY_WRAPPING } from '@/ui/primitives/buttonStyles';

export const TASTE_COPY = Object.freeze({
  compare: 'Compare Two Treatments', compareExposure: 'Compare Exposure', compareWarmth: 'Compare Warmth',
  chooseProperty: 'Choose a Property to Compare', closeChooser: 'Close Property Choices',
  propertyMeaning: 'Compare one whole-photo property while keeping the other settings fixed. Keep remains a separate action.',
  comparisonUnavailable: 'Show an exact draft with whole-photo exposure or warmth and no protected appearance to compare treatments.',
  staleChoice: 'Ask has changed since these choices were opened. Close these choices and open them again to compare the current draft.',
  startUnconfirmed: 'The comparison could not be confirmed. Review the current Ask activity before trying again.',
  currentExposure: (value: number) => `Whole-photo exposure: ${numberText(value / 1000, 3)} EV`,
  currentWarmth: (value: number) => `Whole-photo warmth: ${numberText(value / 1000, 3)}`,
  warmth: 'Choose the Warmth', light: 'Choose the Light',
  description: 'Compare the treatments, then choose what feels closer',
  nativeViews: 'View a treatment on the photo',
  viewOnPhoto: (label: string) => `View ${label} on Photo`,
  viewMeaning: 'View A or B on the photo, then choose a preference. Viewing does not answer the question.',
  preferA: 'Prefer A', preferB: 'Prefer B', neither: 'Neither', similar: 'Too Similar',
  done: 'Done Comparing', stop: 'Stop', a: 'A', b: 'B',
  preparing: 'Preparing two treatments…', unavailable: 'This comparison is unavailable. Return to your current draft.',
  viewing: 'Showing the treatment on the photo…',
  previewUnavailable: 'A comparison preview could not be loaded. Use Done Comparing to return to your draft.',
  finished: 'You have answered three questions. Return to your choice or start another comparison.',
  noDifference: 'These settings do not produce a clear difference on this photo.',
  sourceUnavailable: 'The source comparison is no longer available.',
  answered: (count: number) => `${count} of 3 questions answered`,
  candidate: (label: string) => `View ${label}`,
  temperature: (value: number) => `Temperature adjustment: ${numberText(value / 1000, 3)}`,
  exposure: (value: number) => `Exposure adjustment: ${numberText(value / 1000, 3)} EV`,
});
export const TASTE_BUTTON = BUTTON_SECONDARY_WRAPPING;
