import type { EditorCommandOutcomeV1 } from '@/lib/automation/recipe/editorCommands';

export function editorCommandFeedback(outcome: EditorCommandOutcomeV1, title: string): { message: string; tone: 'info' | 'success' } {
  const messages: Record<EditorCommandOutcomeV1, string> = {
    completed: `Completed editor command “${title}”.`,
    invoked: `Changed editor state with “${title}”.`,
    'opened-ui': `Opened controls for “${title}”.`,
    unverified: `Could not verify completion of “${title}”. Review the editor before retrying.`,
  };
  return { message: messages[outcome], tone: outcome === 'unverified' || outcome === 'opened-ui' ? 'info' : 'success' };
}

export function matchingSavedProjectAutomationJobResult(jobId: string): string {
  return `Matching saved project automation job ${jobId} found. Open Jobs for its current status and results.`;
}

export const MATCHING_SAVED_PROJECT_AUTOMATION_JOB_TOAST =
  'Matching saved project automation job found. Open Jobs for its current status and results.';

export const LOCAL_METHOD_RUN_FAILURE = 'The saved method could not run. Review the selected photos and check Jobs before trying again.';
export const LAYER_PROGRAM_RUN_FAILURE = 'The layer program could not run. Check the role program JSON and source pixels before trying again.';

export const AUTOMATION_FAILURE_COPY = {
  recipe: 'The recipe could not finish. Review the document and History before trying again.',
  batch: 'The batch could not finish. Check the results and your downloads before running it again.',
  queue: 'The editor could not confirm the batch was queued. Check Jobs before submitting it again.',
  variants: 'The variants could not finish. Check the results and downloads before trying again.',
  editorCommand: 'The editor command could not finish. Check the document and History before trying again.',
  agentCommand: 'The command could not finish. Review the editor and any results before trying again.',
  taskPack: 'The task pack could not finish. Check the results before starting it again.',
  mockEdit: 'The test edit could not finish. Check the open photo and History before trying again.',
  mockCheck: 'The test request could not finish. Review the selected photo and try again.',
  brief: 'The creative brief could not be read. Your text is still here. Fix the JSON or start from the example.',
} as const;
