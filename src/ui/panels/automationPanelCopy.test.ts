import { describe, expect, it } from 'vitest';
import { EDITOR_COMMAND_OUTCOMES_V1 } from '@/lib/automation/recipe/editorCommands';
import { AUTOMATION_FAILURE_COPY, LAYER_PROGRAM_RUN_FAILURE, LOCAL_METHOD_RUN_FAILURE, MATCHING_SAVED_PROJECT_AUTOMATION_JOB_TOAST, matchingSavedProjectAutomationJobResult, editorCommandFeedback } from './automationPanelCopy';

describe('editor command feedback', () => {
  it.each(EDITOR_COMMAND_OUTCOMES_V1)('presents the closed outcome %s with its evidence level', (outcome) => {
    const feedback = editorCommandFeedback(outcome, 'Filter');
    expect(feedback.tone).toBe(outcome === 'unverified' || outcome === 'opened-ui' ? 'info' : 'success');
    expect(feedback.message).toContain('Filter');
  });
});

describe('automation panel words', () => {
  it('keeps internal names out of what the person reads', () => {
    const lines = [
      ...Object.values(AUTOMATION_FAILURE_COPY),
      LAYER_PROGRAM_RUN_FAILURE,
      LOCAL_METHOD_RUN_FAILURE,
      MATCHING_SAVED_PROJECT_AUTOMATION_JOB_TOAST,
      matchingSavedProjectAutomationJobResult('job-1'),
      ...EDITOR_COMMAND_OUTCOMES_V1.map((o) => editorCommandFeedback(o, 'Filter').message),
    ];
    expect(lines.length).toBeGreaterThan(14);
    for (const line of lines) expect(line).not.toMatch(/JSON|editor state|role program|source pixels|\beditor command\b|\bdocument\b|saved method|\bprogram\b|\bverify\b|could not|\bcommand “/iu);
  });

  it('names the runs dialog Activity, never Jobs', () => {
    expect(matchingSavedProjectAutomationJobResult('job-1')).toBe('This run was already started (job-1). Open Activity to see how it’s going.');
    expect(MATCHING_SAVED_PROJECT_AUTOMATION_JOB_TOAST).toBe('This run was already started. Open Activity to see how it’s going.');
    expect(LOCAL_METHOD_RUN_FAILURE).toContain('selected photos and Activity,');
    expect(AUTOMATION_FAILURE_COPY.queue).toBe('We couldn’t confirm the batch was queued. Check Activity before sending it again.');
    for (const line of [LOCAL_METHOD_RUN_FAILURE, MATCHING_SAVED_PROJECT_AUTOMATION_JOB_TOAST, ...Object.values(AUTOMATION_FAILURE_COPY)]) expect(line).not.toMatch(/\bJobs\b/);
  });
});
