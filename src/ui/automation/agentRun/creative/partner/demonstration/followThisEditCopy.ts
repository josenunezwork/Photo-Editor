import type { DemonstrationRefusalV1, DemonstrationValueV1 } from '@/lib/automation/agent/creativePartner/demonstration/demonstrationSpanClassifier';

export const FOLLOW_THIS_EDIT_COPY = Object.freeze({
  title: 'Follow This Edit',
  description: 'Review the values you changed. Your manual edit stays in the photo.',
  explanation: 'What should this edit guide?',
  placeholder: 'Describe what you want to carry forward',
  before: 'Before', after: 'After',
  propose: 'Use This Direction', cancel: 'Cancel', stop: 'Stop',
  preparing: 'Preparing a direction from your edit…',
  proposed: 'Your direction is ready in Ask. Your manual edit remains applied.',
  stopped: 'Demonstration stopped. Your manual edit remains applied.',
  unchanged: 'These steps return to the same values. There is no new change to demonstrate.',
  noReplay: 'This uses the final values as a direction. It does not apply your edit twice or save a preference.',
  steps: (count: number) => `${count} ${count === 1 ? 'history step' : 'history steps'}`,
  value: (value: DemonstrationValueV1) => value.kind === 'exposure'
    ? `Exposure ${(value.exposureMilliEv / 1000).toFixed(3)} EV`
    : `Temperature ${(value.temperaturePermille / 1000).toFixed(3)}`,
});
export const FOLLOW_THIS_EDIT_REFUSAL_COPY: Readonly<Record<DemonstrationRefusalV1, string>> = Object.freeze({
  'invalid-selection': 'Choose one to eight recent settled history steps.',
  busy: 'Finish the current edit before choosing a demonstration.',
  'stale-source': 'The photo or History changed. Choose the edit again.',
  'missing-provenance': 'These steps do not have the exact local evidence needed for a reusable direction. Your edit remains applied.',
  'foreign-edit': 'Choose a change to an adjustment owned by this Ask assignment. Your other edits remain applied.',
  'unsupported-span': 'This span includes changes that cannot become a reusable direction. Continue in the editor or choose a supported adjustment change.',
  'unsupported-value': 'These values are outside the supported exposure or temperature direction. Your edit remains applied.',
});
