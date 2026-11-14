import { describe, expect, it } from 'vitest';
import { EDITOR_COMMAND_OUTCOMES_V1 } from '@/lib/automation/recipe/editorCommands';
import { editorCommandFeedback } from './automationPanelCopy';

describe('editor command feedback', () => {
  it.each(EDITOR_COMMAND_OUTCOMES_V1)('presents the closed outcome %s with its evidence level', (outcome) => {
    const feedback = editorCommandFeedback(outcome, 'Filter');
    expect(feedback.tone).toBe(outcome === 'unverified' || outcome === 'opened-ui' ? 'info' : 'success');
    expect(feedback.message).toContain('Filter');
  });
});
