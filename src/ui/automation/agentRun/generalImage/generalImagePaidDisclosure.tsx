import { generalImagePaidHoldSummary } from './generalImageCopy';

/**
 * Single source-of-truth table declaring every UI entry point that can dispatch paid image work.
 * Both UI components (via `GeneralImagePaidHoldDisclosure`) and the disclosure policy test read this table.
 */
export const GENERAL_IMAGE_PAID_ENTRY_POINTS = Object.freeze([
  { id: 'start', controllerMethods: ['start'], component: 'GeneralImageActionBar.tsx', countMode: 'selected' },
  { id: 'send-card', controllerMethods: ['start'], component: 'GeneralImageSendCard.tsx', countMode: 'selected' },
  { id: 'retry', controllerMethods: ['start'], component: 'GeneralImageActionBar.tsx', countMode: 'selected' },
  { id: 'failure-retry', controllerMethods: ['start'], component: 'GeneralImageTaskPanel.tsx', countMode: 'selected' },
  { id: 'let-it-see', controllerMethods: ['start'], component: 'GeneralImageTaskPanel.tsx', countMode: 'selected' },
  { id: 'start-again', controllerMethods: ['continueAssignment', 'start'], component: 'GeneralImageTaskPanel.tsx', countMode: 'single' },
  { id: 'make-three', controllerMethods: ['continueWithThreeOptions'], component: 'GeneralImageTaskPanel.tsx', countMode: 'three' },
  { id: 'try-more', controllerMethods: ['tryThreeMore'], component: 'GeneralImageCandidateFilmstrip.tsx', countMode: 'three' },
  { id: 'retry-option', controllerMethods: ['retryFailedOption'], component: 'GeneralImageFailedOptions.tsx', countMode: 'single' },
  { id: 'continue', controllerMethods: ['continueAssignment'], component: 'GeneralImageActionBar.tsx', countMode: 'single' },
  { id: 'proceed', controllerMethods: ['proceed'], component: 'GeneralImageActionBar.tsx', countMode: 'single' },
  { id: 'send', controllerMethods: ['correct', 'steer', 'resume', 'send'], component: 'GeneralImageActionBar.tsx', countMode: 'single' },
  { id: 'answer', controllerMethods: ['answer'], component: 'GeneralImageActionBar.tsx', countMode: 'single' },
  { id: 'question-answer', controllerMethods: ['answer', 'authorizeWholePhoto'], component: 'GeneralImageTaskPanel.tsx', countMode: 'single' },
  { id: 'followup-chips', controllerMethods: ['send'], component: 'GeneralImageFollowups.tsx', countMode: 'single' },
  { id: 'canvas-correction', controllerMethods: ['correct', 'steer'], component: 'GeneralImageRetry.tsx', countMode: 'single' },
] as const);

export type GeneralImagePaidEntryPointId = typeof GENERAL_IMAGE_PAID_ENTRY_POINTS[number]['id'];

/** Every controller / followup method that can initiate a paid image dispatch. */
export const GENERAL_IMAGE_PAID_CONTROLLER_METHODS = Object.freeze([
  'start',
  'answer',
  'authorizeWholePhoto',
  'correct',
  'steer',
  'resume',
  'proceed',
  'continueAssignment',
  'continueWithThreeOptions',
  'tryThreeMore',
  'retryFailedOption',
  'send',
] as const);

export { generalImagePaidHoldSummary };

/** Shared adjacent hold disclosure rendered beside every control that can start paid image work. */
export function GeneralImagePaidHoldDisclosure({
  entry,
  summary,
  inline = false,
  className,
}: Readonly<{
  entry: GeneralImagePaidEntryPointId;
  summary: string | null | undefined;
  inline?: boolean;
  className?: string;
}>) {
  if (!summary) return null;
  const resolvedClass = className ?? (inline
    ? 'whitespace-nowrap text-[11px] leading-4 text-secondary'
    : 'text-[11px] leading-4 text-secondary');
  return inline
    ? <span data-general-image-paid-hold={entry} className={resolvedClass}>{summary}</span>
    : <p data-general-image-paid-hold={entry} className={resolvedClass}>{summary}</p>;
}
