import { countNoun } from '@/lib/shell/copyFormat';

export const PROJECT_AUTOMATION_SCOPE_COPY = {
  retained: 'Each processed photo is saved as an editable version in this project. Existing versions and original files stay available. A photo with no free version slots cannot be saved.',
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
  title: 'Apply Recipe',
  close: 'Close recipe setup',
  description: 'Choose a recipe and review it before applying it to these photos.',
  opening: 'Choose a local recipe, review the selected photos, then apply it on this device.',
  projectUnavailable: 'Project unavailable',
  queue: 'Queue Recipe',
  queueing: 'Queueing…',
  queueingStatus: 'Wait for the recipe to be queued before closing.',
  queued: 'Recipe Queued',
  submitted: 'Your recipe is queued.',
  queuedDescription: 'See the status and results in Activity.',
  queuedStatus: 'The recipe keeps running after you close this window.',
  queuedAnnouncement: 'Recipe queued.',
  next: 'Open Activity to see the progress and results.',
  viewActivity: 'View Activity',
  existing: 'Recipe Already Queued',
  existingStatus: (status: string) => `This request matched an existing recipe entry. Its status at submission was ${status}.`,
  matchingStatus: (status: string) => `The matching recipe is ${status}.`,
  preparing: 'Preparing the recipe.',
  failed: 'Could not queue the recipe.',
  needsAttention: 'Check the recipe before trying again.',
  incomplete: 'Complete the required fields before queueing the recipe.',
  another: 'Choose Another Recipe',
};
