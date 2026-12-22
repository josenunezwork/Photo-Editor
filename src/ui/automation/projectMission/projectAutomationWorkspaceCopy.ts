import { countNoun } from '@/lib/shell/copyFormat';

export const PROJECT_AUTOMATION_SCOPE_COPY = {
  retained: 'Each photo the steps change is saved as an editable version in this project. A photo that stays the same or needs a check gets no new version. Existing versions and original files stay available. A photo with no free version slots cannot be saved.',
  scope: (selected: number, total: number) => selected > 0 ? `Selected photos only: ${countNoun(total, 'photo')}.` : `Entire project: ${countNoun(total, 'photo')}.`,
};

export function projectAutomationDiscardLocalWorkCopy(options: {
  intent: boolean;
  localCleanup: boolean;
}): { body: string; confirmLabel: string; title: string } {
  if (options.intent && options.localCleanup) return {
    body: 'This discards the current local Project Intent draft, plan, reviewer work, treatment regions, proposals, and reviewed result. Nothing is queued or approved. Content already sent cannot be retracted.',
    confirmLabel: 'Discard Local Work',
    title: 'Discard Local Work?',
  };
  if (options.intent) return {
    body: 'This discards the current local Project Intent draft, plan, and reviewer work. Nothing is queued or approved. Content already sent for planning cannot be retracted.',
    confirmLabel: 'Discard Project Intent Work',
    title: 'Discard Project Intent Work?',
  };
  return {
    body: 'This discards the current local treatment regions, proposals, and reviewed result. Downloaded copies are unchanged. Content already sent for an optional suggestion cannot be retracted.',
    confirmLabel: 'Discard Local Work',
    title: 'Discard Local Work?',
  };
}

export const PROJECT_AUTOMATION_LOCAL_COPY = {
  title: 'Apply Recorded Steps',
  close: 'Close Apply Recorded Steps',
  description: 'Choose recorded steps and review them before applying them to these photos.',
  opening: 'Choose recorded steps, review the selected photos, then apply them on this device.',
  projectUnavailable: 'Project unavailable',
  queue: 'Add to Queue',
  queueing: 'Adding to Queue…',
  queueingStatus: 'Wait for the recorded steps to be queued before closing.',
  queued: 'Added to Queue',
  submitted: 'Your recorded steps are queued.',
  queuedDescription: 'See the status and results in Activity.',
  queuedStatus: 'The recorded steps keep running after you close this window.',
  queuedAnnouncement: 'Recorded steps queued.',
  next: 'Open Activity to see the progress and results.',
  viewActivity: 'View Activity',
  existing: 'Already in the Queue',
  existingStatus: (status: string) => `These recorded steps were already in Activity. Their status when you added them was ${status}.`,
  matchingStatus: (status: string) => `The matching recorded steps are ${status}.`,
  preparing: 'Preparing the recorded steps.',
  failed: 'Could not queue the recorded steps.',
  needsAttention: 'Check the recorded steps before trying again.',
  incomplete: 'Complete the required fields before adding to the queue.',
  another: 'Choose Other Recorded Steps',
};
