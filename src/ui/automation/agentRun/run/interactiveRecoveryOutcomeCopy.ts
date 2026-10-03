import type { InteractiveRecoveryOutcomeCode } from '@/ui/automation/agentRun/hooks/useInteractiveRecoveryOutcome';

export const INTERACTIVE_RECOVERY_OUTCOME_COPY = Object.freeze({
  title: 'Checkpoint Recovery',
  showSavedJob: 'Show Saved Job',
  dismiss: 'Dismiss',
  navigation: 'Open the saved job to review its current checkpoint and choose whether to try again.',
});

export const INTERACTIVE_RECOVERY_OUTCOME_DESCRIPTION: Readonly<Record<InteractiveRecoveryOutcomeCode, string>> = Object.freeze({
  'blocked-by-live-work':
    'The checkpoint could not be opened because another run or review was in progress. This recovery attempt made no document changes. Finish the review, or stop the run and wait for it to finish, then try again from Jobs.',
  'blocked-by-preparation':
    'The checkpoint could not be opened because another run was being prepared. This recovery attempt made no document changes. Wait for preparation to finish, then try again from Jobs.',
  'checkpoint-unconfirmed':
    'The saved checkpoint could not be verified, so it was not opened. This recovery attempt made no document changes. Open the saved job to see what is available.',
});
