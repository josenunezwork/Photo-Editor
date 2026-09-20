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
