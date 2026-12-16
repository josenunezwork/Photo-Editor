import type { DemonstrationRefusalV1, DemonstrationValueV1 } from '@/lib/automation/agent/creativePartner/demonstration/demonstrationSpanClassifier';
import type { CreativeAssignmentRefusalV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { DemonstrationFailureV1 } from '@/automationRuntime/creativePartner/demonstrationOutcome';
import { countNoun, numberText } from '@/lib/shell/copyFormat';

export const FOLLOW_THIS_EDIT_COPY = Object.freeze({
  title: 'Follow This Edit',
  open: 'Follow This Edit…',
  historyTitle: 'Choose Your Manual Edit',
  historyInstruction: 'Choose the first manual step since your last kept result or accepted direction. Review every included step, then choose Check Selected Steps. Up to eight recent steps can be included.',
  noHistory: 'Make a supported adjustment in the editor, then choose its recent History steps here.',
  recheck: 'Recheck Selected Steps',
  selectedSteps: (count: number) => `Selected range · ${countNoun(count, 'step')}`,
  recheckDescription: 'Check this same range again with fresh evidence. If it is still supported, review its values before choosing a direction.',
  waitingForCheck: 'Waiting for the current check to settle before checking this range again…',
  historyStart: (count: number, label: string) => `Start with “${label}” · ${countNoun(count, 'step')}`,
  description: 'Review the values you changed. Your manual edit stays in the photo.',
  explanation: 'Optional note for this review',
  placeholder: 'Describe what you want to remember about this edit',
  before: 'Before', after: 'After',
  propose: 'Use This Direction', cancel: 'Cancel', stop: 'Stop',
  preparing: 'Preparing a direction from your edit…',
  proposed: 'Your direction is ready in Ask. Your manual edit remains applied.',
  stopped: 'Demonstration stopped. Your manual edit remains applied.',
  unchanged: 'These steps return to the same values. There is no new change to demonstrate.',
  noReplay: 'This uses the final values as a direction. It does not apply your edit twice or save a preference.',
  steps: (count: number) => countNoun(count, 'History step'),
  value: (value: DemonstrationValueV1) => value.kind === 'exposure'
    ? `Exposure ${numberText(value.exposureMilliEv / 1000, 3)} EV`
    : `Temperature ${numberText(value.temperaturePermille / 1000, 3)}`,
});
const DEMONSTRATION_REFUSAL_COPY: Readonly<Record<DemonstrationRefusalV1, string>> = Object.freeze({
  'invalid-selection': 'Choose one to eight recent settled history steps.',
  busy: 'Finish the current edit before choosing a demonstration.',
  'stale-source': 'The photo or History changed. Choose the edit again.',
  'missing-provenance': 'These steps do not have the exact local evidence needed for a reusable direction. Your edit remains applied.',
  'foreign-edit': 'Choose a change to an adjustment owned by this Ask request. Your other edits remain applied.',
  'unsupported-span': 'This span includes changes that cannot become a reusable direction. Continue in the editor or choose a supported adjustment change.',
  'unsupported-value': 'These values are outside the supported exposure or temperature direction. Your edit remains applied.',
});
const ASSIGNMENT_REFUSAL_COPY: Readonly<Record<CreativeAssignmentRefusalV1, string>> = Object.freeze({
  'invalid-input': 'This direction no longer has valid request input. Your manual edit remains applied.',
  unsupported: 'This request cannot use the selected edit as a direction. Your manual edit remains applied.',
  'mark-removal-not-isolated': 'This request couldn’t isolate the mark. Your manual edit remains applied.',
  'mask-hides-photo': 'This request cannot change a photo whose mask hides part of it. Your manual edit remains applied.',
  'turn-hides-backdrop': 'This request cannot turn a photo with a see-through background and add that look at once. Your manual edit remains applied.',
  'needs-source': 'Open or create a document before preparing this direction.',
  'needs-target': 'This request needs a current target before it can use the edit as a direction.',
  'needs-clarification': 'This request needs clarification before it can use the edit as a direction.',
  'stale-source': 'The photo or History changed. Choose the edit again.',
  'stale-attempt': 'This request attempt is no longer current. Your manual edit remains applied.',
  'stale-frame': 'The checked request preview is no longer current. Your manual edit remains applied.',
  'stale-region': 'The request’s area is no longer current. Your manual edit remains applied.',
  'stale-context': 'The request’s context changed. Your manual edit remains applied.',
  'ownership-changed': 'The request’s ownership changed. Your manual edit remains applied.',
  'proof-unavailable': 'The request could not verify this direction. Your manual edit remains applied.',
  capacity: 'This device cannot prepare this direction with the available resources. Your manual edit remains applied.',
  'clause-budget': 'This request has reached its clause limit. Your manual edit remains applied.',
  cancelled: 'This request was stopped. Your manual edit remains applied.',
  busy: 'Finish the current request step before preparing this direction.',
  'permission-required': 'This request needs permission before it can use the edit as a direction.',
  'allowance-exhausted': 'This request has no remaining limits for this direction. Your manual edit remains applied.',
  'provider-unavailable': 'The AI service for this request isn’t available right now. Your manual edit remains applied.',
  'recovery-required': 'This request needs recovery before it can use another edit. Your manual edit remains applied.',
  'publication-refused': 'This request cannot publish this direction. Your manual edit remains applied.',
  'invalid-plan': 'This request couldn’t be turned into a checked edit. Your manual edit remains applied.',
  'internal-failure': 'Something went wrong while preparing this direction. Your manual edit remains applied.',
});
/** Origin is explicit because assignment outcomes and local interpretation failures have different recovery paths. */
export const FOLLOW_THIS_EDIT_FAILURE_COPY = (failure: DemonstrationFailureV1): string => failure.origin === 'assignment'
  ? ASSIGNMENT_REFUSAL_COPY[failure.reason] : DEMONSTRATION_REFUSAL_COPY[failure.reason];
/** Kept for classifier-only callers; Follow This Edit surfaces use the origin-aware function. */
export const FOLLOW_THIS_EDIT_REFUSAL_COPY = DEMONSTRATION_REFUSAL_COPY;
