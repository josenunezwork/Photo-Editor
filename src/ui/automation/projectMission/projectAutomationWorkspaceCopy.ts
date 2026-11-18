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
  title: 'Run Recipe',
  close: 'Close recipe runner',
  description: 'Choose a local recipe for these photos. Nothing is edited or queued until you review and run it.',
  opening: 'Choose a local recipe, review the selected photos, then run it on the device.',
  projectUnavailable: 'Project unavailable',
  queue: 'Queue Recipe',
  queueing: 'Queueing…',
  queueingStatus: 'Wait for the recipe to be queued before closing.',
  queued: 'Recipe Queued',
  submitted: 'Your recipe has been added to Jobs.',
  queuedDescription: 'See the status and results in Jobs.',
  queuedStatus: 'The recipe keeps running after you close this window.',
  queuedAnnouncement: 'Recipe queued.',
  next: 'Open Jobs to manage this run or see its results.',
  existing: 'Recipe Already Queued',
  existingStatus: (status: string) => `This request matched an existing recipe run. Its status at submission was ${status}.`,
  matchingStatus: (status: string) => `The matching recipe run is ${status}.`,
  preparing: 'Preparing the recipe run.',
  failed: 'Could not queue the recipe.',
  needsAttention: 'Check the recipe before trying again.',
  incomplete: 'Complete the required fields before queueing the recipe.',
  another: 'Choose Another Recipe',
};
