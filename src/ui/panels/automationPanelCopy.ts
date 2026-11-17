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

export const LOCAL_METHOD_RUN_FAILURE = 'The saved method could not run.';
