import { countNoun } from '@/lib/shell/copyFormat';

export const DEMONSTRATION_RANGE_COPY = Object.freeze({
  title: 'Selected Steps',
  choose: 'Choose a starting step to review the complete range before checking it.',
  count: (count: number) => `${countNoun(count, 'selected step')} · oldest to newest`,
  unchecked: 'These steps have not been checked. Checking will replace the current review with fresh evidence.',
  uncheckedFirst: 'These steps have not been checked. Check them before choosing a direction.',
  checked: 'These are the steps in the current checked review.',
  attempted: 'These are the steps from the last time you checked. See how that went below before choosing another range.',
  checking: 'Checking these steps with fresh evidence…',
  check: 'Check Selected Steps',
  return: 'Return to Checked Steps',
  different: 'Your checked review and note remain below. Return to its steps or check the new selection before using a direction.',
  differentAttempt: 'Go back to the previous selection to see how its check went, or check this new range.',
  noteTitle: 'Previous Note',
  noteSource: (count: number) => `Written for ${countNoun(count, 'step')} · oldest to newest`,
  noteMeaning: 'Reuse only these words for the new checked review. Use This Direction remains a separate choice.',
  noteWaiting: 'These words are retained. Reuse them only after a successful check, with its steps selected and its new note empty.',
  useNote: 'Use Previous Note',
  directionUnavailable: 'Check the selected steps or return to the checked range before using this direction.',
});
