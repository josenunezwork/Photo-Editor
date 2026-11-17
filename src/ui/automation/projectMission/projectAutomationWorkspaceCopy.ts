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
  description: 'Choose a local recipe for these photos. Nothing is edited or queued until you review and run it.',
  opening: 'Choose a local recipe, review the selected photos, then run it on the device.',
  providerPlanning: 'Plan With AI…',
  providerDescription: 'Plan an edit with AI, or switch to a local recipe. Nothing is edited or queued from this screen.',
  another: 'Choose Another Recipe',
};
