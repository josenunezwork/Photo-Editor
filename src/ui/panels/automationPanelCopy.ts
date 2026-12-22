import type { EditorCommandOutcomeV1 } from '@/lib/automation/recipe/editorCommands';

export function editorCommandFeedback(outcome: EditorCommandOutcomeV1, title: string): { message: string; tone: 'info' | 'success' } {
  const messages: Record<EditorCommandOutcomeV1, string> = {
    completed: `Done: “${title}”.`,
    invoked: `Applied “${title}”.`,
    'opened-ui': `Opened the controls for “${title}”.`,
    unverified: `Couldn’t confirm “${title}” finished. Take a look at your photo before trying again.`,
  };
  return { message: messages[outcome], tone: outcome === 'unverified' || outcome === 'opened-ui' ? 'info' : 'success' };
}

export function matchingSavedProjectAutomationJobResult(jobId: string): string {
  return `This run was already started (${jobId}). Open Activity to see how it’s going.`;
}

export const MATCHING_SAVED_PROJECT_AUTOMATION_JOB_TOAST =
  'This run was already started. Open Activity to see how it’s going.';

export const LOCAL_METHOD_RUN_FAILURE = 'The saved look couldn’t run. Check the selected photos and Activity, then try again.';
export const LAYER_PROGRAM_RUN_FAILURE = 'The layer steps couldn’t run. Check the steps and the photo, then try again.';

export const AUTOMATION_FAILURE_COPY = {
  recipe: 'The recipe couldn’t finish. Check your photo and History, then try again.',
  batch: 'The batch couldn’t finish. Check the results and your downloads, then run it again.',
  queue: 'We couldn’t confirm the batch was queued. Check Activity before sending it again.',
  variants: 'The variants couldn’t finish. Check the results and downloads, then try again.',
  editorCommand: 'That command couldn’t finish. Check your photo and History, then try again.',
  agentCommand: 'That command couldn’t finish. Check your photo and any results, then try again.',
  taskPack: 'The task pack couldn’t finish. Check the results, then start it again.',
  mockEdit: 'The test edit couldn’t finish. Check the open photo and History, then try again.',
  mockCheck: 'The test request couldn’t finish. Check the selected photo and try again.',
  brief: 'The brief couldn’t be read. Your text is still here. Fix it or start from the example.',
} as const;

/** Shown instead of Saved or Deleted when the browser refused to store the custom recipe list. */
export function customRecipeStorageFailure(action: 'save' | 'delete', name: string): string {
  return `Couldn’t ${action} “${name}”. The browser refused to store the change, so storage may be full or turned off. Free some space, then try again.`;
}
